# PanCafe Pro — Cafe Installation Guide

## What you need

- One **counter PC** (Windows 10/11, 4 GB RAM is plenty) — runs the server and
  the dashboard.
- Your **customer PCs** — each runs the PanCafe Agent.
- All machines on the same LAN (wired recommended).

## 1. Install the server (counter PC)

1. Install Node.js 20+ (LTS installer from nodejs.org).
2. Copy this repository to the counter PC (e.g. `C:\PanCafe`).
3. In a terminal:
   ```bash
   cd C:\PanCafe
   npm install
   npm run build
   cd server
   copy .env.example .env
   ```
4. Edit `server\.env`:
   - `NODE_ENV=production`
   - Generate two secrets (run twice):
     `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
     and paste them as `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`.
5. Initialize the database:
   ```bash
   npx prisma migrate deploy
   npm run seed
   ```
6. Start it: `npm start` (from `server/`). The dashboard is now at
   `http://localhost:4000` on the counter PC, and at
   `http://<counter-pc-ip>:4000` from any machine on the LAN.
7. **Auto-start on boot**: create a Task Scheduler entry "At startup" running
   `node C:\PanCafe\server\dist\index.js` (or use `nssm` to install it as a
   Windows service).

First login: `admin` / `ChangeMe123!` → you must set a new password.
Then: **Settings** → cafe name & currency; **Tariffs** → your real prices;
**Staff** → one account per cashier (never share accounts — the audit log and
shift reports are per person).

## 2. Install the agent (every customer PC)

1. Build the installer once: `npm run package:win -w client-agent` → installer
   appears in `client-agent/dist/`.
2. Run the installer on the customer PC (per-machine, auto-runs at startup).
3. On the dashboard: **Floor Map** → the computer → **Generate enrollment
   token** (create the computer first with **Add computer** if needed).
4. On the customer PC the agent shows its setup screen: enter
   `http://<counter-pc-ip>:4000` and paste the token. The screen locks
   immediately — the PC is now controlled from the dashboard.

Tokens are one-time: generate a fresh one for each PC (and again if you ever
reinstall).

## 3. Harden the customer PCs (important)

The agent is a kiosk, not a substitute for OS policy. On each customer PC:

- Create a **standard (non-admin) user** for customers; keep the admin account
  password-protected.
- `gpedit.msc` → User Configuration → Administrative Templates → System →
  **Ctrl+Alt+Del options** → disable Task Manager for the customer account.
- Power settings: disable sleep (the agent must stay connected).
- Optional but recommended: disable Safe Mode boot menu access for customers
  (BIOS password + fast boot), and BIOS-lock boot order so a USB stick can't
  bypass Windows.

## 4. Daily operation

- Cashier signs in → **Shifts** → *Open shift* with the drawer's starting cash.
- Start sessions from the **Floor Map** (prepaid / open time / member balance).
- Sell snacks in **POS**; attach items to a running session to collect at
  checkout.
- End of day: **Shifts** → *Close shift*, count the drawer; the report shows
  expected vs counted.
- Owner reviews **Reports** and the **Audit log** any time, from any LAN
  machine (admin login).

## 5. Backups

Everything lives in one file: `server/prisma/dev.db` (SQLite). Copy it nightly
to a USB stick or cloud drive while the server is idle. Restoring = putting the
file back.
