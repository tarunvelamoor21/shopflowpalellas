// db.js — SQLite database (uses Node's built-in sqlite, no native compilation needed)
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'shopflow.db');
require('fs').mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_name TEXT NOT NULL,
  owner_name TEXT DEFAULT '',
  twilio_number TEXT DEFAULT '',            -- E.164, e.g. +18476549719
  messaging_service_sid TEXT DEFAULT '',    -- this client's own Twilio Messaging Service SID (MG...)
  review_link TEXT DEFAULT '',              -- Google review short link
  booking_link TEXT DEFAULT '',
  timezone TEXT DEFAULT 'America/Chicago',
  quiet_start INTEGER DEFAULT 20,           -- no sends at/after this hour (8 PM)
  quiet_end INTEGER DEFAULT 9,              -- no sends before this hour (9 AM)
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  first_name TEXT DEFAULT '',
  last_name TEXT DEFAULT '',
  phone TEXT NOT NULL,                      -- E.164
  email TEXT DEFAULT '',
  tags TEXT DEFAULT '',                     -- comma separated: "repeat,insurance-job"
  vehicle TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  opted_out INTEGER DEFAULT 0,
  consent_source TEXT DEFAULT 'in-person',
  last_service_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(client_id, phone)
);

CREATE TABLE IF NOT EXISTS automations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'service_completed',
  trigger_value TEXT DEFAULT '',
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS automation_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  automation_id INTEGER NOT NULL,
  step_order INTEGER NOT NULL,
  delay_minutes INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  contact_id INTEGER NOT NULL,
  service_type TEXT DEFAULT '',
  completed_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  tag_filter TEXT DEFAULT '',
  status TEXT DEFAULT 'draft',
  scheduled_at TEXT,
  recipient_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  contact_id INTEGER,
  campaign_id INTEGER,
  automation_id INTEGER,
  direction TEXT NOT NULL DEFAULT 'outbound',
  body TEXT NOT NULL,
  status TEXT DEFAULT 'queued',
  scheduled_at TEXT DEFAULT (datetime('now')),
  sent_at TEXT,
  twilio_sid TEXT,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_queue ON messages(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_contacts_client ON contacts(client_id);
CREATE INDEX IF NOT EXISTS idx_messages_contact ON messages(contact_id, created_at);
`);

// --- migration: add messaging_service_sid to databases created before this column existed ---
try {
  const cols = db.prepare('PRAGMA table_info(clients)').all().map(c => c.name);
  if (!cols.includes('messaging_service_sid')) {
    db.exec(`ALTER TABLE clients ADD COLUMN messaging_service_sid TEXT DEFAULT ''`);
    console.log('Migration: added messaging_service_sid column to clients');
  }
} catch (e) {
  console.error('Migration check failed:', e.message);
}

// Rename this deployment's previous Palella's branding at startup.
const oldNameMatches = db.prepare(
  `SELECT id, business_name FROM clients WHERE lower(business_name) LIKE '%palella%'`
).all();
if (oldNameMatches.length) {
  const rename = db.prepare(`UPDATE clients SET business_name=? WHERE id=?`);
  for (const client of oldNameMatches) {
    rename.run('OK1 Automotive', client.id);
  }
  console.log(`Migration: renamed ${oldNameMatches.length} Palella's client record(s) to OK1 Automotive`);
}

// ---------- helpers ----------

function normalizePhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  digits = digits.replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return null;
}

function renderTemplate(body, contact, client) {
  return body
    .replace(/{first_name}/g, contact?.first_name || 'there')
    .replace(/{last_name}/g, contact?.last_name || '')
    .replace(/{business_name}/g, client?.business_name || '')
    .replace(/{review_link}/g, client?.review_link || '')
    .replace(/{booking_link}/g, client?.booking_link || '')
    .replace(/{vehicle}/g, contact?.vehicle || 'your vehicle');
}

// Adjust a Date so it lands inside the client's allowed sending window (TCPA quiet hours).
function respectQuietHours(date, client) {
  const tz = client.timezone || 'America/Chicago';
  const hourIn = d => parseInt(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: tz }).format(d), 10);

  const qs = client.quiet_start ?? 20, qe = client.quiet_end ?? 9;
  if (hourIn(date) >= qe && hourIn(date) < qs) return date; // already inside window

  const bumped = new Date(date);
  for (let i = 0; i < 48; i++) {           // step forward at most 48 hours
    if (hourIn(bumped) >= qe && hourIn(bumped) < qs) return bumped;
    bumped.setHours(bumped.getHours() + 1, 5, 0, 0);
  }
  return bumped;
}

module.exports = { db, normalizePhone, renderTemplate, respectQuietHours };
