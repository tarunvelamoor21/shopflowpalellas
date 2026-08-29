# ShopFlow Deployment Guide — One Shop Per Deployment

## Overview
ShopFlow is now configured for **single-shop deployments**. Each shop runs on its own isolated instance with:
- Separate database (SQLite)
- Separate Twilio credentials & Messaging Service
- Separate dashboard password
- Separate business name & settings

---

## Quick Start: Deploy Your First Shop

### Step 1: Prepare the Folder

1. Copy this entire folder to your deployment host (e.g., Railway, Render, VPS)
2. Ensure Node.js 16+ is installed

### Step 2: Create `.env` File

Create a `.env` file in the root folder with these values:

```env
# Dashboard login password (username is ignored, password only)
DASHBOARD_PASSWORD=your_secure_password_here

# Twilio credentials — get from https://console.twilio.com
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxxxxxxxxxx

# Public URL of this deployment (used for SMS webhooks)
# Example: https://shop1-shopflow.railway.app or https://yourdomain.com
BASE_URL=https://your-public-url.com

# Port (most hosts set this automatically)
PORT=3000

# Single-shop mode (always true for per-shop deployments)
SINGLE_SHOP_MODE=true

# Database path
# Locally: leave blank or use ./shopflow.db
# Railway: /app/data/shopflow.db (requires persistent volume)
# Most hosts: ./shopflow.db or /app/data/shopflow.db
DB_PATH=
```

### Step 3: Install & Start

```bash
npm install
npm start
```

The server will start on the configured PORT. You should see:
```
ShopFlow running on http://localhost:3000
Twilio connected — live sending enabled.
Scheduler running (20s interval)
```

### Step 4: Log In & Configure Your Shop

1. Open the app in your browser
2. Log in with any username, password from `.env`
3. Go to **Settings** tab
4. Fill in:
   - Business name
   - Owner name
   - Google review link (optional)
   - Twilio phone number (your shop's SMS number)
   - **Messaging Service SID** (from Twilio — this is critical)

### Step 5: Add Your First Customer

Go to **Service check-out** and click **+ New customer** to add contacts.

---

## For Multiple Shops: Deployment Per Shop

### Create Shop 2, 3, etc.

Repeat the above steps for each shop:

1. **Copy the folder** to a new deployment
2. **Create unique `.env`** with:
   - Different `DASHBOARD_PASSWORD`
   - Same or different Twilio credentials (if you share credentials across shops)
   - Different `BASE_URL` (unique domain/path per shop)
3. **Create Twilio Messaging Service SID** for this shop (in Twilio console)
4. **npm start** on the new host

### Example: Multiple Shops on Railway

```
Shop 1: shopflow-aa-body.railway.app → .env with PASSWORD=shop1pwd
Shop 2: shopflow-joes-auto.railway.app → .env with PASSWORD=shop2pwd
Shop 3: shopflow-acme-repair.railway.app → .env with PASSWORD=shop3pwd
```

Each runs independently with its own database, Twilio config, and dashboard.

---

## Hosting Recommendations

### Railway (Recommended for Quick Start)

1. Push repo to GitHub
2. Create new Railway project
3. Connect GitHub repo
4. Add environment variables in Railway settings:
   ```
   DASHBOARD_PASSWORD=...
   TWILIO_ACCOUNT_SID=...
   TWILIO_AUTH_TOKEN=...
   BASE_URL=https://[project-name].railway.app
   SINGLE_SHOP_MODE=true
   DB_PATH=/app/data/shopflow.db
   ```
5. Add persistent volume:
   - Mount path: `/app/data`
   - Size: 1GB (plenty for SQLite)
6. Deploy

### Render

1. Create new Web Service
2. Connect GitHub repo
3. Set environment variables same as Railway
4. Add persistent disk:
   - Mount path: `/app/data`
   - Size: 10GB
5. Deploy

### VPS (DigitalOcean, Linode, AWS EC2)

1. SSH into your VPS
2. Clone repo: `git clone ...`
3. Install Node.js: `curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash - && sudo apt-get install -y nodejs`
4. Create `.env` file with your values
5. `npm install && npm start`
6. Use PM2 or systemd to keep it running:
   ```bash
   npm install -g pm2
   pm2 start server.js --name shopflow
   pm2 startup
   pm2 save
   ```
7. Set up nginx reverse proxy for SSL/domain

---

## Twilio Setup Per Shop

### Create a Messaging Service (Per Shop)

1. Log into Twilio Console
2. Messaging → Services
3. Click "Create Service"
4. Name it after your shop
5. Under Sender Pools → Add phone number (your SMS number for this shop)
6. Copy the **SID** (starts with `MG...`)
7. In ShopFlow **Settings**, paste this SID into "Messaging Service SID" field

### Use the Same Twilio Account for All Shops

You can reuse the same Twilio account credentials across multiple shops:
- Use **same** `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` in every .env
- Create **separate** Messaging Service SID for each shop
- Each shop's SID goes in its own database (ShopFlow Settings)

This saves you from managing multiple Twilio accounts.

---

## Monitoring & Debugging

### Check Logs

Local:
```bash
npm start
```
(Logs print to console)

Railway/Render:
- Logs tab in dashboard shows real-time output

VPS with PM2:
```bash
pm2 logs shopflow
```

### Test SMS Sending

1. Add a contact in **Contacts**
2. Go to **Service check-out**, find the contact, click "Check out"
3. Watch **Inbox** for the scheduled messages
4. Monitor Twilio Console → Logs to see SMS delivery

### Troubleshooting

**502 Bad Gateway**: App not running, check logs
**Login fails**: Check `DASHBOARD_PASSWORD` in .env, restart app
**SMS not sending**: Check Twilio credentials, Messaging Service SID in Settings
**Database errors**: Ensure DB_PATH directory exists and is writable

---

## Backup & Recovery

### Back Up Your Database

The SQLite file contains all contacts, automations, messages, campaigns.

**Local**: `./shopflow.db` (or path in DB_PATH)
**Railway**: Download from persistent volume in dashboard
**VPS**: `scp` or manual backup from `/app/data/shopflow.db`

Keep regular backups!

---

## Security Checklist

- [ ] Use strong `DASHBOARD_PASSWORD` (15+ chars, mix of upper/lower/numbers/symbols)
- [ ] Keep Twilio credentials in `.env` (never in code)
- [ ] Use HTTPS on production (Railway/Render do this automatically)
- [ ] Set `BASE_URL` to your public domain
- [ ] Regularly back up the SQLite database
- [ ] Monitor Twilio API usage and costs

---

## Next Steps

1. **Deploy to your first host** (Railway recommended for 5-minute setup)
2. **Create Twilio Messaging Service SID** for your shop
3. **Log in & configure shop info** in Settings
4. **Add a test customer** and run a test SMS
5. **Deploy Shop 2, 3...** by repeating the process with new .env files

---

## Support

- Check logs if something breaks
- Verify .env file exists and has all required values
- Make sure Twilio account is active and has balance
- Ensure `SINGLE_SHOP_MODE=true` in every .env

Happy deploying! 🚀
