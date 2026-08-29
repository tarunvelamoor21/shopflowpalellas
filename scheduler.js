// scheduler.js — runs every 20 seconds inside the server process.
// 1) Launches campaigns whose scheduled time has arrived (queues one message per recipient)
// 2) Sends queued messages that are due, throttled to ~1 msg/second
const { db, renderTemplate, respectQuietHours } = require('./db');
const { sendSMS } = require('./sms');

const BATCH_SIZE = 15;

async function launchDueCampaigns() {
  const due = db.prepare(
    `SELECT * FROM campaigns WHERE status='scheduled' AND scheduled_at <= datetime('now')`
  ).all();

  for (const c of due) {
    const client = db.prepare('SELECT * FROM clients WHERE id=?').get(c.client_id);
    let contacts = db.prepare(
      'SELECT * FROM contacts WHERE client_id=? AND opted_out=0'
    ).all(c.client_id);
    if (c.tag_filter) {
      const tag = c.tag_filter.toLowerCase().trim();
      contacts = contacts.filter(x => (x.tags || '').toLowerCase().split(',').map(t => t.trim()).includes(tag));
    }
    const insert = db.prepare(
      `INSERT INTO messages (client_id, contact_id, campaign_id, body, status, scheduled_at)
       VALUES (?, ?, ?, ?, 'queued', datetime('now'))`
    );
    for (const contact of contacts) {
      insert.run(c.client_id, contact.id, c.id, renderTemplate(c.body, contact, client));
    }
    db.prepare('UPDATE campaigns SET status=?, recipient_count=? WHERE id=?')
      .run('sending', contacts.length, c.id);
    console.log(`Campaign "${c.name}" launched: ${contacts.length} recipients queued`);
  }
}

async function processQueue(baseUrl) {
  const due = db.prepare(
    `SELECT m.*, c.phone, c.opted_out
     FROM messages m JOIN contacts c ON c.id = m.contact_id
     WHERE m.status='queued' AND m.scheduled_at <= datetime('now')
     ORDER BY m.scheduled_at LIMIT ?`
  ).all(BATCH_SIZE);

  for (const msg of due) {
    const client = db.prepare('SELECT * FROM clients WHERE id=?').get(msg.client_id);

    if (msg.opted_out) {
      db.prepare(`UPDATE messages SET status='canceled', error='contact opted out' WHERE id=?`).run(msg.id);
      continue;
    }

    // Quiet hours: if outside the allowed window, push the message forward.
    const now = new Date();
    const adjusted = respectQuietHours(now, client);
    if (adjusted.getTime() - now.getTime() > 60000) {
      db.prepare('UPDATE messages SET scheduled_at=? WHERE id=?')
        .run(adjusted.toISOString().replace('T', ' ').slice(0, 19), msg.id);
      continue;
    }

    try {
      const result = await sendSMS({
        to: msg.phone,
        from: client.twilio_number,
        messagingServiceSid: client.messaging_service_sid,  // per-client, not global
        body: msg.body,
        statusCallback: baseUrl ? `${baseUrl}/webhooks/status` : undefined,
      });
      db.prepare(`UPDATE messages SET status='sent', sent_at=datetime('now'), twilio_sid=? WHERE id=?`)
        .run(result.sid, msg.id);
    } catch (err) {
      console.error(`Send failed (message ${msg.id}):`, err.message);
      db.prepare(`UPDATE messages SET status='failed', error=? WHERE id=?`).run(err.message, msg.id);
    }
    await new Promise(r => setTimeout(r, 1100)); // throttle ~1 msg/sec
  }

  // Mark campaigns complete
  const sending = db.prepare(`SELECT id FROM campaigns WHERE status='sending'`).all();
  for (const c of sending) {
    const remaining = db.prepare(
      `SELECT COUNT(*) AS n FROM messages WHERE campaign_id=? AND status='queued'`
    ).get(c.id);
    if (remaining.n === 0) db.prepare(`UPDATE campaigns SET status='sent' WHERE id=?`).run(c.id);
  }
}

function startScheduler(baseUrl) {
  const tick = async () => {
    try {
      await launchDueCampaigns();
      await processQueue(baseUrl);
    } catch (e) { console.error('Scheduler error:', e); }
  };
  tick();
  setInterval(tick, 20000);
  console.log('Scheduler running (20s interval)');
}

module.exports = { startScheduler };
