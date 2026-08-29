// server.js — ShopFlow: messaging automation for local service businesses
require('dotenv').config();
const express = require('express');
const path = require('path');
const { db, normalizePhone, renderTemplate } = require('./db');
const { startScheduler } = require('./scheduler');
const { simulated } = require('./sms');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true })); // Twilio webhooks post form-encoded

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || '';
const PASSWORD = process.env.DASHBOARD_PASSWORD || 'changeme';
const SINGLE_SHOP_MODE = (process.env.SINGLE_SHOP_MODE ?? 'true').toLowerCase() === 'true';

app.get('/api/config', (req, res) => {
  res.json({ singleShopMode: SINGLE_SHOP_MODE });
});

// ---------- auth (basic auth for everything except Twilio webhooks) ----------
app.use((req, res, next) => {
  if (req.path.startsWith('/webhooks/')) return next();
  const header = req.headers.authorization || '';
  const [, encoded] = header.split(' ');
  const decoded = encoded ? Buffer.from(encoded, 'base64').toString() : ':';
  const pass = decoded.split(':').slice(1).join(':');
  if (pass === PASSWORD) return next();
  res.set('WWW-Authenticate', 'Basic realm="ShopFlow"');
  res.status(401).send('Login required');
});

app.use(express.static(path.join(__dirname, 'public')));

// ---------- clients ----------
app.get('/api/clients', (req, res) => {
  const rows = db.prepare('SELECT * FROM clients ORDER BY business_name').all();
  if (SINGLE_SHOP_MODE) return res.json(rows.slice(0, 1));
  res.json(rows);
});

app.post('/api/clients', (req, res) => {
  if (SINGLE_SHOP_MODE && db.prepare('SELECT COUNT(*) AS count FROM clients').get().count > 0) {
    return res.status(403).json({ error: 'Single-shop mode is enabled. This deployment is configured for one shop only.' });
  }

  const { business_name, owner_name, twilio_number, messaging_service_sid,
          review_link, booking_link, timezone } = req.body;
  if (!business_name) return res.status(400).json({ error: 'business_name required' });
  const info = db.prepare(
    `INSERT INTO clients (business_name, owner_name, twilio_number, messaging_service_sid,
                          review_link, booking_link, timezone)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(business_name, owner_name || '', twilio_number || '', messaging_service_sid || '',
        review_link || '', booking_link || '', timezone || 'America/Chicago');
  const clientId = info.lastInsertRowid;

  // Every new client gets a ready-to-edit post-service automation
  const auto = db.prepare(
    `INSERT INTO automations (client_id, name, trigger) VALUES (?, 'Post-service follow-up', 'service_completed')`
  ).run(clientId);
  const steps = db.prepare(
    `INSERT INTO automation_steps (automation_id, step_order, delay_minutes, body) VALUES (?, ?, ?, ?)`
  );
  steps.run(auto.lastInsertRowid, 1, 60,
    `{business_name}: Hi {first_name}, thanks for trusting us with {vehicle} today! If anything doesn't look right, just reply here. Reply STOP to opt out.`);
  steps.run(auto.lastInsertRowid, 2, 60 * 24 * 2,
    `{business_name}: Hi {first_name}, if you were happy with the work on {vehicle}, a quick Google review helps us a ton: {review_link} Reply STOP to opt out.`);
  steps.run(auto.lastInsertRowid, 3, 60 * 24 * 180,
    `{business_name}: Hi {first_name}, it's been a while since your last visit. If {vehicle} needs anything, we'd love to see you back. Reply STOP to opt out.`);

  res.json({ id: clientId });
});

app.put('/api/clients/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM clients WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const f = { ...c, ...req.body };
  db.prepare(
    `UPDATE clients SET business_name=?, owner_name=?, twilio_number=?, messaging_service_sid=?,
       review_link=?, booking_link=?, timezone=?, quiet_start=?, quiet_end=? WHERE id=?`
  ).run(f.business_name, f.owner_name, f.twilio_number, f.messaging_service_sid,
        f.review_link, f.booking_link, f.timezone, f.quiet_start, f.quiet_end, req.params.id);
  res.json({ ok: true });
});

// ---------- contacts ----------
app.get('/api/clients/:id/contacts', (req, res) => {
  res.json(db.prepare('SELECT * FROM contacts WHERE client_id=? ORDER BY created_at DESC').all(req.params.id));
});

app.post('/api/clients/:id/contacts', (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: 'Invalid phone number' });
  try {
    const info = db.prepare(
      `INSERT INTO contacts (client_id, first_name, last_name, phone, email, tags, vehicle, notes, consent_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.params.id, req.body.first_name || '', req.body.last_name || '', phone,
      req.body.email || '', req.body.tags || '', req.body.vehicle || '', req.body.notes || '',
      req.body.consent_source || 'in-person');
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: "That phone number is already in this client's contacts" });
  }
});

app.post('/api/clients/:id/contacts/import', (req, res) => {
  const rows = req.body.contacts || [];
  let added = 0, skipped = 0;
  const insert = db.prepare(
    `INSERT INTO contacts (client_id, first_name, last_name, phone, email, tags, vehicle, consent_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'import')`
  );
  for (const r of rows) {
    const phone = normalizePhone(r.phone);
    if (!phone) { skipped++; continue; }
    try { insert.run(req.params.id, r.first_name || '', r.last_name || '', phone, r.email || '', r.tags || '', r.vehicle || ''); added++; }
    catch { skipped++; }
  }
  res.json({ added, skipped });
});

app.put('/api/contacts/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM contacts WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  const f = { ...c, ...req.body };
  if (req.body.phone) {
    const p = normalizePhone(req.body.phone);
    if (!p) return res.status(400).json({ error: 'Invalid phone' });
    f.phone = p;
  }
  db.prepare(`UPDATE contacts SET first_name=?, last_name=?, phone=?, email=?, tags=?, vehicle=?, notes=?, opted_out=? WHERE id=?`)
    .run(f.first_name, f.last_name, f.phone, f.email, f.tags, f.vehicle, f.notes, f.opted_out ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/contacts/:id', (req, res) => {
  db.prepare('DELETE FROM contacts WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- service completion (the core trigger) ----------
app.post('/api/clients/:id/service-complete', (req, res) => {
  const clientId = req.params.id;
  const client = db.prepare('SELECT * FROM clients WHERE id=?').get(clientId);
  const contact = db.prepare('SELECT * FROM contacts WHERE id=? AND client_id=?').get(req.body.contact_id, clientId);
  if (!contact) return res.status(404).json({ error: 'Contact not found' });

  db.prepare(`INSERT INTO service_events (client_id, contact_id, service_type) VALUES (?, ?, ?)`)
    .run(clientId, contact.id, req.body.service_type || '');
  db.prepare(`UPDATE contacts SET last_service_at=datetime('now') WHERE id=?`).run(contact.id);

  const automations = db.prepare(
    `SELECT * FROM automations WHERE client_id=? AND trigger='service_completed' AND active=1`
  ).all(clientId);

  let queued = 0;
  for (const auto of automations) {
    const steps = db.prepare('SELECT * FROM automation_steps WHERE automation_id=? ORDER BY step_order').all(auto.id);
    let cumulative = 0;
    for (const step of steps) {
      cumulative += step.delay_minutes;
      db.prepare(
        `INSERT INTO messages (client_id, contact_id, automation_id, body, status, scheduled_at)
         VALUES (?, ?, ?, ?, 'queued', datetime('now', '+' || ? || ' minutes'))`
      ).run(clientId, contact.id, auto.id, renderTemplate(step.body, contact, client), cumulative);
      queued++;
    }
  }
  res.json({ ok: true, queued });
});

// ---------- automations ----------
app.get('/api/clients/:id/automations', (req, res) => {
  const autos = db.prepare('SELECT * FROM automations WHERE client_id=?').all(req.params.id);
  for (const a of autos) {
    a.steps = db.prepare('SELECT * FROM automation_steps WHERE automation_id=? ORDER BY step_order').all(a.id);
  }
  res.json(autos);
});

app.post('/api/clients/:id/automations', (req, res) => {
  const info = db.prepare(`INSERT INTO automations (client_id, name, trigger, trigger_value) VALUES (?, ?, ?, ?)`)
    .run(req.params.id, req.body.name || 'New automation', req.body.trigger || 'service_completed', req.body.trigger_value || '');
  res.json({ id: info.lastInsertRowid });
});

app.put('/api/automations/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM automations WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE automations SET name=?, active=? WHERE id=?')
    .run(req.body.name ?? a.name, req.body.active ?? a.active, req.params.id);
  if (Array.isArray(req.body.steps)) {
    db.prepare('DELETE FROM automation_steps WHERE automation_id=?').run(req.params.id);
    const ins = db.prepare('INSERT INTO automation_steps (automation_id, step_order, delay_minutes, body) VALUES (?, ?, ?, ?)');
    req.body.steps.forEach((s, i) => ins.run(req.params.id, i + 1, s.delay_minutes || 0, s.body || ''));
  }
  res.json({ ok: true });
});

app.delete('/api/automations/:id', (req, res) => {
  db.prepare('DELETE FROM automation_steps WHERE automation_id=?').run(req.params.id);
  db.prepare('DELETE FROM automations WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- campaigns (mass messaging) ----------
app.get('/api/clients/:id/campaigns', (req, res) => {
  res.json(db.prepare('SELECT * FROM campaigns WHERE client_id=? ORDER BY created_at DESC').all(req.params.id));
});

app.post('/api/clients/:id/campaigns', (req, res) => {
  const { name, body, tag_filter, send_now, scheduled_at } = req.body;
  if (!name || !body) return res.status(400).json({ error: 'name and body required' });
  const status = send_now ? 'scheduled' : (scheduled_at ? 'scheduled' : 'draft');
  const when = send_now ? new Date().toISOString().replace('T', ' ').slice(0, 19) : scheduled_at;
  const info = db.prepare(
    `INSERT INTO campaigns (client_id, name, body, tag_filter, status, scheduled_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(req.params.id, name, body, tag_filter || '', status, when || null);
  res.json({ id: info.lastInsertRowid, status });
});

app.get('/api/clients/:id/campaigns/preview', (req, res) => {
  let contacts = db.prepare('SELECT * FROM contacts WHERE client_id=? AND opted_out=0').all(req.params.id);
  const tag = (req.query.tag || '').toLowerCase().trim();
  if (tag) contacts = contacts.filter(x => (x.tags || '').toLowerCase().split(',').map(t => t.trim()).includes(tag));
  res.json({ count: contacts.length });
});

app.delete('/api/campaigns/:id', (req, res) => {
  db.prepare(`UPDATE messages SET status='canceled' WHERE campaign_id=? AND status='queued'`).run(req.params.id);
  db.prepare('DELETE FROM campaigns WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- inbox / conversations ----------
app.get('/api/clients/:id/inbox', (req, res) => {
  const rows = db.prepare(`
    SELECT m.contact_id, c.first_name, c.last_name, c.phone, c.opted_out,
           MAX(m.created_at) AS last_at,
           (SELECT body FROM messages WHERE contact_id=m.contact_id ORDER BY created_at DESC LIMIT 1) AS last_body,
           (SELECT direction FROM messages WHERE contact_id=m.contact_id ORDER BY created_at DESC LIMIT 1) AS last_direction
    FROM messages m JOIN contacts c ON c.id=m.contact_id
    WHERE m.client_id=? GROUP BY m.contact_id ORDER BY last_at DESC LIMIT 100`).all(req.params.id);
  res.json(rows);
});

app.get('/api/contacts/:id/thread', (req, res) => {
  res.json(db.prepare('SELECT * FROM messages WHERE contact_id=? ORDER BY created_at').all(req.params.id));
});

app.post('/api/contacts/:id/send', (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'not found' });
  if (contact.opted_out) return res.status(400).json({ error: 'Contact has opted out' });
  db.prepare(
    `INSERT INTO messages (client_id, contact_id, body, status, scheduled_at) VALUES (?, ?, ?, 'queued', datetime('now'))`
  ).run(contact.client_id, contact.id, req.body.body);
  res.json({ ok: true });
});

// ---------- dashboard stats ----------
app.get('/api/clients/:id/stats', (req, res) => {
  const id = req.params.id;
  const g = (q, ...p) => db.prepare(q).get(...p);
  res.json({
    contacts: g('SELECT COUNT(*) n FROM contacts WHERE client_id=?', id).n,
    opted_out: g('SELECT COUNT(*) n FROM contacts WHERE client_id=? AND opted_out=1', id).n,
    sent_30d: g(`SELECT COUNT(*) n FROM messages WHERE client_id=? AND direction='outbound' AND status IN ('sent','delivered') AND sent_at >= datetime('now','-30 days')`, id).n,
    replies_30d: g(`SELECT COUNT(*) n FROM messages WHERE client_id=? AND direction='inbound' AND created_at >= datetime('now','-30 days')`, id).n,
    queued: g(`SELECT COUNT(*) n FROM messages WHERE client_id=? AND status='queued'`, id).n,
    services_30d: g(`SELECT COUNT(*) n FROM service_events WHERE client_id=? AND completed_at >= datetime('now','-30 days')`, id).n,
    simulated,
  });
});

// ---------- Twilio webhooks (no auth; Twilio posts here) ----------
app.post('/webhooks/sms', (req, res) => {
  const { From, To, Body } = req.body;
  const client = db.prepare('SELECT * FROM clients WHERE twilio_number=?').get(To);
  res.type('text/xml');
  if (!client) return res.send('<Response></Response>');

  let contact = db.prepare('SELECT * FROM contacts WHERE client_id=? AND phone=?').get(client.id, From);
  if (!contact) {
    const info = db.prepare(
      `INSERT INTO contacts (client_id, phone, consent_source, notes) VALUES (?, ?, 'inbound-text', 'Created from inbound text')`
    ).run(client.id, From);
    contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(info.lastInsertRowid);
  }

  db.prepare(
    `INSERT INTO messages (client_id, contact_id, direction, body, status) VALUES (?, ?, 'inbound', ?, 'received')`
  ).run(client.id, contact.id, Body || '');

  const text = (Body || '').trim().toUpperCase();
  const escapeXml = s => String(s).replace(/[<>&'"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&apos;','"':'&quot;'}[c]));
  const reply = body => {
    db.prepare(
      `INSERT INTO messages (client_id, contact_id, direction, body, status, sent_at)
       VALUES (?, ?, 'outbound', ?, 'sent', datetime('now'))`
    ).run(client.id, contact.id, body);
    return res.send(`<Response><Message>${escapeXml(body)}</Message></Response>`);
  };

  if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'].includes(text)) {
    db.prepare('UPDATE contacts SET opted_out=1 WHERE id=?').run(contact.id);
    db.prepare(`UPDATE messages SET status='canceled' WHERE contact_id=? AND status='queued'`).run(contact.id);
    return res.send('<Response></Response>'); // Twilio sends the mandatory STOP confirmation itself
  }

  if (['START', 'UNSTOP', 'YES'].includes(text)) {
    db.prepare('UPDATE contacts SET opted_out=0 WHERE id=?').run(contact.id);
    return reply(`${client.business_name}: You're now opted in to receive text updates about your vehicle service. Reply HELP for help, STOP to unsubscribe. Msg&data rates may apply.`);
  }

  if (['HELP', 'INFO'].includes(text)) {
    return reply(`${client.business_name}: For help, call us at ${client.twilio_number || 'our shop'}. Reply STOP to unsubscribe. Msg&data rates may apply.`);
  }

  res.send('<Response></Response>');
});

app.post('/webhooks/status', (req, res) => {
  const { MessageSid, MessageStatus } = req.body;
  if (MessageSid && ['delivered', 'failed', 'undelivered'].includes(MessageStatus)) {
    db.prepare('UPDATE messages SET status=? WHERE twilio_sid=?')
      .run(MessageStatus === 'delivered' ? 'delivered' : 'failed', MessageSid);
  }
  res.sendStatus(200);
});

app.listen(PORT, () => {
  console.log(`ShopFlow running on http://localhost:${PORT}`);
  console.log(simulated
    ? 'SIMULATION MODE: no Twilio credentials found — messages will be logged, not sent.'
    : 'Twilio connected — live sending enabled.');
  startScheduler(BASE_URL);
});
