# ShopFlow v1.1 — Upgrade & Deploy Instructions

## What changed and why

**1. Messaging Service SID moved from `.env` to per-client settings.**
Previously one global `TWILIO_MESSAGING_SERVICE_SID` was shared by every client. That works with one client, but the moment you add a second shop, their texts would try to send through the first client's Messaging Service — meaning through the wrong approved A2P campaign. Each client now stores their own SID in their Settings page.

**2. START and HELP now actually auto-reply.**
Your A2P campaign registration declares an opt-in message and a help message. The old code updated the database silently but never texted anything back. Now it replies with exactly the messages you registered, and logs them in the Inbox.

**3. Modal overlay fix** (the stuck white box) is included.

**4. Automatic database migration.**
On first start, the app checks whether your existing database has the new column and adds it if missing. Your existing clients, contacts, and message history are preserved — nothing is wiped.

## Part 1: Update your code

Replace these six files in your local repo with the versions in this package:

```
db.js
sms.js
scheduler.js
server.js
public/index.html
public/style.css
public/app.js
```

(That's seven files — every file except `package.json`, which only had a version bump.)

Also add `.gitignore` if you don't have one. It must include `.env` and `data/` so you never commit credentials or your database.

## Part 2: Update your .env

**Remove this line entirely** — it's no longer used:

```
TWILIO_MESSAGING_SERVICE_SID=...
```

**Add this line:**

```
DB_PATH=
```

Leave `DB_PATH` blank for local development. You'll set it on Railway in Part 4.

Your local `.env` should now look like:

```
DASHBOARD_PASSWORD=your_password
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_rotated_token
BASE_URL=
PORT=3000
DB_PATH=
```

## Part 3: Test locally before deploying

```bash
npm install
npm start
```

Open http://localhost:3000 and check:

1. The stuck white overlay is gone and buttons are clickable
2. Go to **Settings** — there's now a "Messaging Service SID" field
3. Paste your Messaging Service SID (from Twilio console) into it and save
4. If you have an existing database, confirm your clients and contacts are all still there
5. Check the terminal — you should see `Twilio connected — live sending enabled.` (not "SIMULATION MODE") if your credentials are set

## Part 4: Deploy to Railway

**4.1 — Push to GitHub**

```bash
git add .
git commit -m "Per-client messaging service, START/HELP auto-replies, modal fix"
git push
```

**4.2 — Create the Railway project**

1. Go to railway.app, sign in with GitHub
2. New Project → Deploy from GitHub repo → select `shopflow`
3. Railway detects Node.js and builds automatically

**4.3 — Add a persistent volume (do this before anything else)**

Railway → your service → Settings → Volumes → New Volume, mount path:

```
/app/data
```

Without this, your database is wiped on every redeploy — every contact, message, and automation gone. This is not optional.

**4.4 — Add environment variables**

Railway → Variables. Add each one:

```
DASHBOARD_PASSWORD    your_password
TWILIO_ACCOUNT_SID    ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN     your_rotated_token
DB_PATH               /app/data/shopflow.db
PORT                  3000
```

Do NOT add `TWILIO_MESSAGING_SERVICE_SID` — that now lives in each client's Settings page.

**4.5 — Generate your public URL**

Railway → Settings → Networking → Generate Domain. You'll get something like:

```
https://shopflow-production-a1b2.up.railway.app
```

**4.6 — Add BASE_URL and redeploy**

Add one more variable using the URL from the previous step:

```
BASE_URL    https://shopflow-production-a1b2.up.railway.app
```

Railway redeploys automatically when variables change. Check the deploy logs for `Twilio connected — live sending enabled.`

**4.7 — Log in and configure the client**

Visit your Railway URL, log in with your dashboard password, then:

1. Add Palella's as a client (or confirm it's there)
2. Settings → Twilio phone number: `+18476549719`
3. Settings → Messaging Service SID: `MG97734460b07914a28e433f34fb08fd48`
4. Settings → Google review link: paste their real review link
5. Save

The phone number must match Twilio exactly, in E.164 format, or inbound replies won't route to this client.

## Part 5: Point Twilio's webhook at your live app

In the Twilio Console → Messaging → Services → **Palellas** → Integration (or "Inbound Settings"):

- **Incoming Messages**: Send a webhook
- **Request URL**: `https://your-railway-url.up.railway.app/webhooks/sms`
- **HTTP Method**: POST

Save.

Because the number is attached to a Messaging Service, set the webhook on the **Messaging Service**, not on the phone number itself — the Messaging Service overrides number-level settings.

## Part 6: Test with your own phone before any real customer

1. Dashboard → Contacts → New contact → enter your own name and mobile number
2. Dashboard → Service check-out → find yourself → click Check out
3. Wait about an hour for the first automation message (or temporarily set the first step's delay to 0 in Automations to test immediately)
4. Confirm the text arrives on your phone with the right shop name and wording
5. Reply `HELP` to it — you should get the help auto-reply back
6. Reply `STOP` — you should get Twilio's opt-out confirmation, and your contact should show "opted out" in the dashboard
7. Reply `START` — you should get the opt-in message and be re-subscribed

If all seven work, you're ready for real customers.

## Part 7: Onboarding future clients (no code changes)

For each new shop:

1. Buy them a local Twilio number
2. Register a new A2P campaign for them, create their own Messaging Service, add their number to its Sender Pool
3. Point that Messaging Service's webhook at the same `https://your-railway-url/webhooks/sms`
4. In ShopFlow: **+ Add client**, then fill in their phone number and their Messaging Service SID in Settings
5. Import their contacts, edit their automation wording, train their front desk

No redeploy, no code edits. The app routes each client's messages through their own Messaging Service automatically.

## Troubleshooting

**Messages stuck in "queued"** — check Railway logs. Usually the client has no Messaging Service SID or phone number saved in Settings.

**Error 30034** — the number isn't attached to an approved A2P campaign, or the SID in Settings points at the wrong Messaging Service.

**Replies not appearing in the Inbox** — the webhook URL isn't set on the Messaging Service, or the phone number in that client's Settings doesn't exactly match the Twilio number (must be `+18476549719`, not `847-654-9719`).

**Database empty after a redeploy** — the volume isn't mounted at `/app/data`, or `DB_PATH` isn't set to `/app/data/shopflow.db`.

**"Simulation mode" badge in production** — `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` aren't set in Railway's variables.
