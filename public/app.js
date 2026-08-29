// ShopFlow dashboard
let clients = [], clientId = null, currentView = 'dashboard', activeThread = null;

const $ = s => document.querySelector(s);
const main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { alert(data.error || 'Something went wrong'); throw new Error(data.error); }
  return data;
}

// ---------- modal ----------
function openModal(html) { $('#modalBox').innerHTML = html; $('#modalBackdrop').hidden = false; }
function closeModal() { $('#modalBackdrop').hidden = true; }
$('#modalBackdrop').addEventListener('click', e => { if (e.target.id === 'modalBackdrop') closeModal(); });

// ---------- clients ----------
async function loadClients() {
  const config = await api('/api/config');
  clients = await api('/api/clients');
  const sel = $('#clientSelect');
  const addBtn = $('#newClientBtn');
  const clientLabel = $('.client-label');
  const singleMode = Boolean(config.singleShopMode);

  if (singleMode) {
    sel.style.display = 'none';
    if (clients.length) {
      clientId = clients[0].id;
      clientLabel.textContent = clients[0].business_name || 'Business';
      addBtn.style.display = 'none';
    } else {
      addBtn.style.display = '';
    }
    return;
  }

  sel.style.display = '';
  addBtn.style.display = '';
  sel.innerHTML = clients.map(c => `<option value="${c.id}">${esc(c.business_name)}</option>`).join('') ||
    '<option value="">No clients yet</option>';
  if (!clientId && clients.length) clientId = clients[0].id;
  if (clientId) sel.value = clientId;

  sel.innerHTML = clients.map(c => `<option value="${c.id}">${esc(c.business_name)}</option>`).join('') ||
    '<option value="">No clients yet</option>';
  if (!clientId && clients.length) clientId = clients[0].id;
  if (clientId) sel.value = clientId;
}
$('#clientSelect').addEventListener('change', e => { clientId = +e.target.value; render(); });

$('#newClientBtn').addEventListener('click', () => {
  openModal(`
    <h2>Add a client</h2>
    <div class="field"><label>Business name</label><input id="m_bn" placeholder="Palella's Auto Body"></div>
    <div class="field"><label>Owner name</label><input id="m_on" placeholder="Dan"></div>
    <div class="field"><label>Twilio phone number</label><input id="m_tn" placeholder="+18475551234">
      <div class="hint">Leave blank for now if you haven't bought their number yet.</div></div>
    <div class="field"><label>Messaging Service SID</label><input id="m_ms" placeholder="MG...">
      <div class="hint">This client's own Twilio Messaging Service (tied to their approved A2P campaign).</div></div>
    <div class="field"><label>Google review link</label><input id="m_rl" placeholder="https://g.page/r/..."></div>
    <div class="modal-actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" id="m_save">Add client</button>
    </div>`);
  $('#m_save').onclick = async () => {
    const r = await api('/api/clients', { method: 'POST', body: JSON.stringify({
      business_name: $('#m_bn').value, owner_name: $('#m_on').value,
      twilio_number: $('#m_tn').value.trim(), messaging_service_sid: $('#m_ms').value.trim(),
      review_link: $('#m_rl').value.trim() }) });
    clientId = r.id; closeModal(); await loadClients(); render();
  };
});

// ---------- nav ----------
document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('#nav button').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); currentView = b.dataset.view; render();
}));

function render() {
  if (!clientId) {
    main.innerHTML = `<div class="empty"><strong>Add your first client to get started</strong>Use the “+ Add client” button in the sidebar.</div>`;
    return;
  }
  ({ dashboard: viewDashboard, checkout: viewCheckout, contacts: viewContacts,
     campaigns: viewCampaigns, inbox: viewInbox, automations: viewAutomations,
     settings: viewSettings }[currentView])();
}

// ---------- dashboard ----------
async function viewDashboard() {
  const s = await api(`/api/clients/${clientId}/stats`);
  $('#simBadge').hidden = !s.simulated;
  main.innerHTML = `
    <div class="view-head"><h1>Dashboard</h1></div>
    <div class="cards">
      <div class="card"><div class="num">${s.contacts}</div><div class="lbl">Contacts</div></div>
      <div class="card"><div class="num">${s.services_30d}</div><div class="lbl">Check-outs, 30 days</div></div>
      <div class="card"><div class="num">${s.sent_30d}</div><div class="lbl">Texts sent, 30 days</div></div>
      <div class="card"><div class="num">${s.replies_30d}</div><div class="lbl">Replies, 30 days</div></div>
      <div class="card"><div class="num">${s.queued}</div><div class="lbl">Queued to send</div></div>
      <div class="card"><div class="num">${s.opted_out}</div><div class="lbl">Opted out</div></div>
    </div>
    <div class="panel">
      <h2>How this works</h2>
      <p style="line-height:1.6; color:#33485A">When a customer's job is done, open <strong>Service check-out</strong>, find them, and hit one button. ShopFlow sends the thank-you text an hour later, the review request two days later, and a win-back message six months out — automatically. Use <strong>Campaigns</strong> for one-time blasts (holiday hours, promotions) and <strong>Inbox</strong> to see and answer replies.</p>
    </div>`;
}

// ---------- check-out ----------
async function viewCheckout() {
  const contacts = await api(`/api/clients/${clientId}/contacts`);
  main.innerHTML = `
    <div class="view-head"><h1>Service check-out</h1></div>
    <div class="checkout-hero">
      <h2>Customer picking up? Check them out here.</h2>
      <p>One click queues the whole follow-up sequence: thank-you text, review request, and a win-back reminder months later.</p>
      <div class="checkout-search">
        <input id="co_search" placeholder="Search by name or phone…" autocomplete="off">
        <button class="btn" id="co_new">+ New customer</button>
      </div>
    </div>
    <div class="checkout-results" id="co_results"></div>`;

  const results = $('#co_results');
  const draw = q => {
    q = q.toLowerCase();
    const list = contacts.filter(c =>
      !q || `${c.first_name} ${c.last_name}`.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 8);
    results.innerHTML = list.map(c => `
      <div class="checkout-result" data-id="${c.id}">
        <div><strong>${esc(c.first_name)} ${esc(c.last_name)}</strong>
          <div class="hint">${esc(c.phone)}${c.vehicle ? ' · ' + esc(c.vehicle) : ''}${c.opted_out ? ' · <span class="pill failed">opted out</span>' : ''}</div>
        </div>
        <button class="btn small" ${c.opted_out ? 'disabled' : ''}>Check out</button>
      </div>`).join('') || `<div class="empty">No matching customers. Add them with “+ New customer”.</div>`;
    results.querySelectorAll('.checkout-result button:not([disabled])').forEach(btn =>
      btn.addEventListener('click', async e => {
        const id = +e.target.closest('.checkout-result').dataset.id;
        const r = await api(`/api/clients/${clientId}/service-complete`, {
          method: 'POST', body: JSON.stringify({ contact_id: id }) });
        e.target.textContent = `✓ ${r.queued} texts queued`;
        e.target.disabled = true;
      }));
  };
  draw('');
  $('#co_search').addEventListener('input', e => draw(e.target.value));
  $('#co_new').addEventListener('click', () => contactModal(() => viewCheckout()));
}

// ---------- contacts ----------
function contactModal(onSave, existing) {
  const c = existing || {};
  openModal(`
    <h2>${existing ? 'Edit contact' : 'New contact'}</h2>
    <div class="row2">
      <div class="field"><label>First name</label><input id="c_fn" value="${esc(c.first_name)}"></div>
      <div class="field"><label>Last name</label><input id="c_ln" value="${esc(c.last_name)}"></div>
    </div>
    <div class="field"><label>Phone</label><input id="c_ph" value="${esc(c.phone)}" placeholder="(847) 555-1234"></div>
    <div class="row2">
      <div class="field"><label>Vehicle / job</label><input id="c_vh" value="${esc(c.vehicle)}" placeholder="2019 Silverado"></div>
      <div class="field"><label>Tags</label><input id="c_tg" value="${esc(c.tags)}" placeholder="repeat, insurance"></div>
    </div>
    <div class="field"><label>Notes</label><textarea id="c_nt">${esc(c.notes)}</textarea></div>
    ${existing ? `<div class="field"><label><input type="checkbox" id="c_oo" style="width:auto" ${c.opted_out ? 'checked' : ''}> Opted out of texts</label></div>` : ''}
    <div class="modal-actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" id="c_save">Save</button>
    </div>`);
  $('#c_save').onclick = async () => {
    const body = { first_name: $('#c_fn').value, last_name: $('#c_ln').value, phone: $('#c_ph').value,
      vehicle: $('#c_vh').value, tags: $('#c_tg').value, notes: $('#c_nt').value };
    if (existing) { body.opted_out = $('#c_oo').checked ? 1 : 0;
      await api(`/api/contacts/${existing.id}`, { method: 'PUT', body: JSON.stringify(body) }); }
    else await api(`/api/clients/${clientId}/contacts`, { method: 'POST', body: JSON.stringify(body) });
    closeModal(); onSave();
  };
}

async function viewContacts() {
  const contacts = await api(`/api/clients/${clientId}/contacts`);
  main.innerHTML = `
    <div class="view-head"><h1>Contacts</h1>
      <div style="display:flex; gap:8px">
        <button class="btn outline" id="ct_import">Import CSV</button>
        <button class="btn" id="ct_new">+ New contact</button>
      </div>
    </div>
    <div class="panel" style="padding:0">
      <table><thead><tr><th>Name</th><th>Phone</th><th>Vehicle</th><th>Tags</th><th>Last service</th><th></th></tr></thead>
      <tbody>${contacts.map(c => `
        <tr>
          <td><strong>${esc(c.first_name)} ${esc(c.last_name)}</strong>${c.opted_out ? ' <span class="pill failed">opted out</span>' : ''}</td>
          <td>${esc(c.phone)}</td>
          <td>${esc(c.vehicle)}</td>
          <td>${(c.tags || '').split(',').filter(Boolean).map(t => `<span class="tag">${esc(t.trim())}</span>`).join('')}</td>
          <td>${c.last_service_at ? esc(c.last_service_at.slice(0, 10)) : '—'}</td>
          <td><button class="btn outline small" data-edit="${c.id}">Edit</button></td>
        </tr>`).join('') || '<tr><td colspan="6"><div class="empty">No contacts yet.</div></td></tr>'}
      </tbody></table>
    </div>`;
  $('#ct_new').onclick = () => contactModal(viewContacts);
  main.querySelectorAll('[data-edit]').forEach(b => b.onclick = () =>
    contactModal(viewContacts, contacts.find(c => c.id === +b.dataset.edit)));
  $('#ct_import').onclick = () => {
    openModal(`
      <h2>Import contacts from CSV</h2>
      <p class="hint" style="margin-bottom:10px">Columns (in this order): first_name, last_name, phone, email, tags, vehicle. A header row is fine — it gets skipped automatically.</p>
      <input type="file" id="csv_file" accept=".csv">
      <div class="modal-actions">
        <button class="btn outline" onclick="closeModal()">Cancel</button>
        <button class="btn" id="csv_go">Import</button>
      </div>`);
    $('#csv_go').onclick = async () => {
      const file = $('#csv_file').files[0];
      if (!file) return alert('Choose a CSV file first');
      const text = await file.text();
      const rows = text.split(/\r?\n/).filter(Boolean).map(line => {
        const cols = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')) || [];
        return { first_name: cols[0], last_name: cols[1], phone: cols[2], email: cols[3], tags: cols[4], vehicle: cols[5] };
      }).filter(r => r.phone && !/phone/i.test(r.phone));
      const res = await api(`/api/clients/${clientId}/contacts/import`, { method: 'POST', body: JSON.stringify({ contacts: rows }) });
      alert(`Imported ${res.added} contacts (${res.skipped} skipped — bad numbers or duplicates)`);
      closeModal(); viewContacts();
    };
  };
}

// ---------- campaigns ----------
async function viewCampaigns() {
  const camps = await api(`/api/clients/${clientId}/campaigns`);
  main.innerHTML = `
    <div class="view-head"><h1>Campaigns</h1><button class="btn" id="cp_new">+ New campaign</button></div>
    <div class="panel" style="padding:0">
      <table><thead><tr><th>Name</th><th>Status</th><th>Recipients</th><th>Scheduled</th><th></th></tr></thead>
      <tbody>${camps.map(c => `
        <tr><td><strong>${esc(c.name)}</strong><div class="hint">${esc(c.body.slice(0, 80))}${c.body.length > 80 ? '…' : ''}</div></td>
        <td><span class="pill ${c.status}">${c.status}</span></td>
        <td>${c.recipient_count || '—'}</td>
        <td>${c.scheduled_at ? esc(c.scheduled_at.slice(0, 16)) : '—'}</td>
        <td>${c.status !== 'sent' ? `<button class="btn danger small" data-del="${c.id}">Delete</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="5"><div class="empty">No campaigns yet.</div></td></tr>'}
      </tbody></table>
    </div>`;
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (confirm('Delete this campaign? Queued messages will be canceled.')) {
      await api(`/api/campaigns/${b.dataset.del}`, { method: 'DELETE' }); viewCampaigns();
    }
  });
  $('#cp_new').onclick = () => {
    openModal(`
      <h2>New campaign</h2>
      <div class="field"><label>Name (internal)</label><input id="cp_name" placeholder="July 4th closed hours"></div>
      <div class="field"><label>Message</label><textarea id="cp_body" placeholder="{business_name}: Hi {first_name}, we're closed July 4th…"></textarea>
        <div class="hint">Placeholders: {first_name} {business_name} {review_link} {booking_link} {vehicle}. Every marketing blast should include “Reply STOP to opt out.”</div></div>
      <div class="field"><label>Only send to contacts with tag (optional)</label><input id="cp_tag" placeholder="repeat">
        <div class="hint" id="cp_count">Leave empty to send to everyone who hasn't opted out.</div></div>
      <div class="field"><label>Schedule for later (optional)</label><input type="datetime-local" id="cp_when"></div>
      <div class="modal-actions">
        <button class="btn outline" onclick="closeModal()">Cancel</button>
        <button class="btn outline" id="cp_draft">Save as draft</button>
        <button class="btn" id="cp_send">Send</button>
      </div>`);
    const updateCount = async () => {
      const r = await api(`/api/clients/${clientId}/campaigns/preview?tag=${encodeURIComponent($('#cp_tag').value)}`);
      $('#cp_count').textContent = `${r.count} contacts will receive this.`;
    };
    updateCount(); $('#cp_tag').addEventListener('input', updateCount);
    const save = async send_now => {
      const when = $('#cp_when').value;
      await api(`/api/clients/${clientId}/campaigns`, { method: 'POST', body: JSON.stringify({
        name: $('#cp_name').value, body: $('#cp_body').value, tag_filter: $('#cp_tag').value,
        send_now: send_now && !when, scheduled_at: when ? when.replace('T', ' ') + ':00' : null }) });
      closeModal(); viewCampaigns();
    };
    $('#cp_draft').onclick = () => save(false);
    $('#cp_send').onclick = () => save(true);
  };
}

// ---------- inbox ----------
async function viewInbox() {
  const threads = await api(`/api/clients/${clientId}/inbox`);
  main.innerHTML = `
    <div class="view-head"><h1>Inbox</h1></div>
    <div class="inbox-grid">
      <div class="panel thread-list" style="padding:6px">${threads.map(t => `
        <div class="thread-item" data-id="${t.contact_id}">
          <div class="who">${esc(t.first_name || t.phone)} ${esc(t.last_name || '')}</div>
          <div class="preview">${t.last_direction === 'inbound' ? '← ' : ''}${esc(t.last_body || '')}</div>
        </div>`).join('') || '<div class="empty">No conversations yet.</div>'}
      </div>
      <div class="panel" id="thread_pane"><div class="empty"><strong>Pick a conversation</strong>Replies from customers show up here.</div></div>
    </div>`;
  main.querySelectorAll('.thread-item').forEach(el => el.onclick = async () => {
    main.querySelectorAll('.thread-item').forEach(x => x.classList.remove('active'));
    el.classList.add('active');
    activeThread = +el.dataset.id;
    const msgs = await api(`/api/contacts/${activeThread}/thread`);
    $('#thread_pane').innerHTML = `
      <div class="bubbles">${msgs.map(m => `
        <div class="bubble ${m.direction === 'inbound' ? 'in' : 'out'}">${esc(m.body)}
          <div class="meta">${esc((m.sent_at || m.created_at).slice(5, 16))} · ${m.status}</div>
        </div>`).join('')}</div>
      <div class="reply-bar"><input id="rp_body" placeholder="Type a reply…"><button class="btn" id="rp_send">Send</button></div>`;
    const pane = $('#thread_pane .bubbles'); pane.scrollTop = pane.scrollHeight;
    $('#rp_send').onclick = async () => {
      const body = $('#rp_body').value.trim();
      if (!body) return;
      await api(`/api/contacts/${activeThread}/send`, { method: 'POST', body: JSON.stringify({ body }) });
      el.click();
    };
    $('#rp_body').addEventListener('keydown', e => { if (e.key === 'Enter') $('#rp_send').click(); });
  });
}

// ---------- automations ----------
async function viewAutomations() {
  const autos = await api(`/api/clients/${clientId}/automations`);
  main.innerHTML = `
    <div class="view-head"><h1>Automations</h1></div>
    ${autos.map(a => `
      <div class="panel" data-auto="${a.id}">
        <div class="view-head" style="margin-bottom:12px">
          <h2 style="margin:0">${esc(a.name)} <span class="pill ${a.active ? 'sent' : 'draft'}">${a.active ? 'active' : 'paused'}</span></h2>
          <div style="display:flex; gap:8px">
            <button class="btn outline small" data-toggle="${a.id}" data-state="${a.active}">${a.active ? 'Pause' : 'Activate'}</button>
            <button class="btn small" data-save="${a.id}">Save changes</button>
          </div>
        </div>
        <p class="hint" style="margin-bottom:12px">Runs when a customer is checked out. Delays are counted from check-out time. Sends automatically respect quiet hours.</p>
        <div class="steps">${a.steps.map((s, i) => `
          <div class="step">
            <div class="step-head"><span>Message ${i + 1}</span>
              <span>Send <input type="number" class="delay" value="${s.delay_minutes >= 1440 ? s.delay_minutes / 1440 : s.delay_minutes / 60}" style="width:70px; display:inline; padding:4px 8px">
              <select class="delay-unit" style="width:auto; display:inline; padding:4px 8px">
                <option value="60" ${s.delay_minutes < 1440 ? 'selected' : ''}>hours</option>
                <option value="1440" ${s.delay_minutes >= 1440 ? 'selected' : ''}>days</option>
              </select> after ${i === 0 ? 'check-out' : 'previous message'}</span>
            </div>
            <textarea class="step-body">${esc(s.body)}</textarea>
          </div>`).join('')}
        </div>
        <button class="btn outline small" data-addstep="${a.id}">+ Add message</button>
      </div>`).join('')}`;

  main.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    await api(`/api/automations/${b.dataset.toggle}`, { method: 'PUT',
      body: JSON.stringify({ active: b.dataset.state === '1' ? 0 : 1 }) });
    viewAutomations();
  });
  main.querySelectorAll('[data-addstep]').forEach(b => b.onclick = () => {
    const steps = b.previousElementSibling;
    const div = document.createElement('div');
    div.className = 'step';
    div.innerHTML = `<div class="step-head"><span>New message</span>
      <span>Send <input type="number" class="delay" value="1" style="width:70px; display:inline; padding:4px 8px">
      <select class="delay-unit" style="width:auto; display:inline; padding:4px 8px"><option value="60">hours</option><option value="1440" selected>days</option></select>
      after previous message</span></div>
      <textarea class="step-body">{business_name}: Hi {first_name}, …  Reply STOP to opt out.</textarea>`;
    steps.appendChild(div);
  });
  main.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const panel = b.closest('.panel');
    const steps = [...panel.querySelectorAll('.step')].map(s => ({
      delay_minutes: Math.round(parseFloat(s.querySelector('.delay').value || 0) * parseInt(s.querySelector('.delay-unit').value)),
      body: s.querySelector('.step-body').value,
    }));
    await api(`/api/automations/${b.dataset.save}`, { method: 'PUT', body: JSON.stringify({ steps }) });
    b.textContent = '✓ Saved';
    setTimeout(() => (b.textContent = 'Save changes'), 1500);
  });
}

// ---------- settings ----------
async function viewSettings() {
  const c = clients.find(x => x.id === clientId);
  main.innerHTML = `
    <div class="view-head"><h1>Client settings</h1></div>
    <div class="panel">
      <div class="row2">
        <div class="field"><label>Business name</label><input id="s_bn" value="${esc(c.business_name)}"></div>
        <div class="field"><label>Owner name</label><input id="s_on" value="${esc(c.owner_name)}"></div>
      </div>
      <div class="field"><label>Twilio phone number (E.164)</label><input id="s_tn" value="${esc(c.twilio_number)}" placeholder="+18476549719">
        <div class="hint">The number customers see. Must match exactly, or inbound replies won't route to this client.</div></div>
      <div class="field"><label>Messaging Service SID</label><input id="s_ms" value="${esc(c.messaging_service_sid)}" placeholder="MG...">
        <div class="hint">This client's own Twilio Messaging Service, tied to their approved A2P campaign. Each client needs their own.</div></div>
      <div class="row2">
        <div class="field"><label>Google review link</label><input id="s_rl" value="${esc(c.review_link)}"></div>
        <div class="field"><label>Booking link</label><input id="s_bl" value="${esc(c.booking_link)}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Quiet hours start (24h)</label><input type="number" id="s_qs" value="${c.quiet_start}" min="0" max="23">
          <div class="hint">No texts at/after this hour</div></div>
        <div class="field"><label>Quiet hours end (24h)</label><input type="number" id="s_qe" value="${c.quiet_end}" min="0" max="23">
          <div class="hint">No texts before this hour</div></div>
      </div>
      <button class="btn" id="s_save">Save settings</button>
    </div>`;
  $('#s_save').onclick = async () => {
    await api(`/api/clients/${clientId}`, { method: 'PUT', body: JSON.stringify({
      business_name: $('#s_bn').value, owner_name: $('#s_on').value, twilio_number: $('#s_tn').value.trim(),
      messaging_service_sid: $('#s_ms').value.trim(),
      review_link: $('#s_rl').value.trim(), booking_link: $('#s_bl').value.trim(),
      quiet_start: +$('#s_qs').value, quiet_end: +$('#s_qe').value }) });
    await loadClients();
    $('#s_save').textContent = '✓ Saved';
    setTimeout(() => ($('#s_save').textContent = 'Save settings'), 1500);
  };
}

// ---------- boot ----------
(async () => { await loadClients(); render(); })();
