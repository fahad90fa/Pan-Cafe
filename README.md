# PanCafe Pro

Professional internet & gaming cafe management suite — session timing, kiosk
lock screens, memberships, point of sale, shift accounting and live analytics,
built as a modern LAN-first product.

```
┌─────────────────┐   WebSocket + REST    ┌──────────────────┐
│  Admin Dashboard │◄─────────────────────►│                  │
│  (browser, React)│                       │   Server (Node)  │
└─────────────────┘                       │   Express + SQLite│
┌─────────────────┐   WebSocket           │   session engine │
│  Client Agent    │◄─────────────────────►│                  │
│  (Electron kiosk)│    lock / unlock      └──────────────────┘
│  on every cafe PC│    timers / commands
└─────────────────┘
```

## Two editions

PanCafe Pro ships in two backend/agent stacks that share one React dashboard:

- **TypeScript edition** (repo root) — Node/Express + Electron. Cross-platform,
  fully built, run and tested in this repo (this is the reference edition).
- **C#/.NET edition** (`dotnet/`) — ASP.NET Core + WPF, the native Windows stack
  for maximum business-grade kiosk hardening. Same REST API and behaviour;
  build & run it on Windows per [`dotnet/BUILD.md`](dotnet/BUILD.md).

## Packages (TypeScript edition)

| Package | What it is |
|---|---|
| `server/` | The brain: REST API + realtime gateways + session engine + SQLite (Prisma) |
| `admin/` | Animated dark-neon dashboard for cashiers & owners (React + Vite) |
| `client-agent/` | Kiosk lock-screen agent installed on every customer PC (Electron) |
| `operator-desktop/` | Native desktop control station for the counter PC (Electron + tray) |
| `shared/` | Types, socket event names and money helpers shared by all three |
| `dotnet/` | **C#/.NET edition** — ASP.NET Core server + WPF agent (see `dotnet/BUILD.md`) |

## Features

- **Live floor map** — every PC with its status, ticking timer and running cost
- **Sessions** — prepaid time, open time, member-balance; pause, extend, auto-lock
  on expiry with a 5-minute warning on the customer's screen
- **Memberships** — prepaid balances, top-ups, full transaction history
- **Point of sale** — products, stock control, orders attached to sessions,
  print-job billing, low-stock alerts
- **Shifts** — cashier drawer accounting with expected-vs-counted reconciliation
- **Reports** — daily revenue, top products, per-PC usage, range summaries
- **Security** — bcrypt passwords, rotating refresh tokens with reuse detection,
  role-based access, one-time agent enrollment tokens, full audit trail,
  rate limiting. See [docs/SECURITY.md](docs/SECURITY.md).

## Quick start (development)

```bash
npm install
npm run build -w shared

# server
cd server
cp .env.example .env               # fill JWT secrets for production
DATABASE_URL="file:./dev.db" npx prisma migrate dev
npm run dev                        # -> http://localhost:4000

# dashboard (second terminal, repo root)
npm run dev:admin                  # -> http://localhost:5173
```

First login: `admin` / `ChangeMe123!` — you are forced to set a new password
immediately.

To connect a cafe PC: install the agent (`client-agent/`), open the dashboard →
Floor Map → pick the computer → **Generate enrollment token**, and paste the
token plus the server's LAN address into the agent's setup screen.

## Production

- Build everything: `npm run build` (dashboard is served by the server itself,
  so a cafe deployment is: run the server, open `http://<counter-pc>:4000`).
- Set `NODE_ENV=production` and strong `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`
  values in `server/.env` — the server refuses to boot without them.
- Package the Windows agent with `npm run package:win -w client-agent`.

See [docs/SETUP.md](docs/SETUP.md) for the full cafe installation guide and
[docs/BLUEPRINT.md](docs/BLUEPRINT.md) for the architecture.
