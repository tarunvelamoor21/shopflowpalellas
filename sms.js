// sms.js — sends SMS through Twilio. If no credentials are set, runs in
// SIMULATION MODE: messages are marked "sent" and logged to the console so you
// can test the whole system for free before going live.
require('dotenv').config();

const SID = process.env.TWILIO_ACCOUNT_SID;
const TOKEN = process.env.TWILIO_AUTH_TOKEN;

const simulated = !SID || !TOKEN;
const client = simulated ? null : require('twilio')(SID, TOKEN);

// messagingServiceSid is per-client (stored on the client record), NOT a global env var.
// This is what lets each client send through their own approved A2P campaign.
async function sendSMS({ to, from, messagingServiceSid, body, statusCallback }) {
  if (simulated) {
    console.log(`[SIMULATION] SMS to ${to} from ${messagingServiceSid || from || 'default'}: ${body}`);
    return { sid: 'SIM' + Date.now(), simulated: true };
  }
  const opts = { to, body };
  if (messagingServiceSid) opts.messagingServiceSid = messagingServiceSid;
  else opts.from = from;
  if (statusCallback) opts.statusCallback = statusCallback;
  return client.messages.create(opts);
}

module.exports = { sendSMS, simulated };
