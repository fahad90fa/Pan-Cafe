# PanCafe Pro — Architecture Blueprint

## System overview

Three running parts and one database:

| Part | Runs on | Role |
|---|---|---|
| **Server** (`server/`) | counter PC | REST API, WebSocket gateways, session engine, SQLite via Prisma |
| **Dashboard** (`admin/`) | any browser on the LAN | cashier & owner control panel (served by the server in production) |
| **Client agent** (`client-agent/`) | every customer PC | kiosk lock screen, timer overlay, remote commands |

Realtime uses two socket.io namespaces:

- `/dashboard` — staff JWT required. Receives `computers:changed`,
  `session:tick` (every 5 s), `session:started/ended/warning`,
  `agent:online/offline`, `stock:low`.
- `/agent` — device credentials required. Receives `agent:unlock` (with the
  session view), `agent:lock`, `agent:update` (timer sync), `agent:warning`,
  `agent:command` (LOCK/UNLOCK/MESSAGE/RESTART/SHUTDOWN). Sends heartbeats.

## The session engine (`server/src/services/sessionEngine.ts`)

The heart of the product. One 5-second loop over ACTIVE sessions:

1. compute elapsed (wall time minus paused time) and remaining
   - `PREPAID_TIME`: plannedMinutes − elapsed
   - `MEMBER_BALANCE`: what the member's balance still buys at the frozen rate
   - `OPEN_TIME`: no limit — pay at checkout
2. remaining ≤ warning threshold → one-time warning to dashboard + agent
3. remaining ≤ 0 → automatic checkout: session completed, member balance
   deducted (never below zero), computer re-locked, everyone notified
4. broadcast fresh timers to dashboards and agents

Sessions freeze their hourly rate at start (`pricePerHour` copied from the
tariff), so editing a tariff never changes a running session's price.
Attached shop orders (`ON_SESSION`) become due at checkout and are settled
together with open-time cost via the cashier's chosen method.

## Money model

- All amounts are **integer minor units** (paisa/cents).
- `Payment` rows record real money movements (CASH / CARD) and member-balance
  settlements (`MEMBER_BALANCE` method, reported separately — the cash arrived
  earlier, at top-up time).
- Every payment links to the cashier's open `Shift`, enabling drawer
  reconciliation (expected cash = opening + cash payments).
- Member balances only change inside DB transactions that also write a
  `MemberTransaction` row (TOPUP / SPEND / ADJUST / REFUND).

## Database (Prisma / SQLite)

15 models: `StaffUser`, `RefreshToken`, `Computer`, `Tariff`, `Member`,
`MemberTransaction`, `Session`, `Product`, `StockMovement`, `Order`,
`OrderItem`, `Payment`, `Shift`, `PrintJob`, `Setting`, `AuditLog`.
SQLite has no enums, so status/kind fields are string unions typed in
`shared/src/types.ts`. Migration path to PostgreSQL is a datasource swap.

## Server layout

```
server/src/
├── index.ts            express wiring, helmet/cors/rate limits, static admin
├── config.ts           env + refuses weak secrets in production
├── db.ts               Prisma singleton
├── errors.ts           ApiError + async wrapper + error middleware
├── realtime.ts         socket.io namespaces + agent auth + presence
├── security/           bcrypt + JWT + opaque tokens + constant-time compare
├── middleware/         requireAuth / requireAdmin / zod validation
├── services/           sessionEngine, payments, settings, audit
└── modules/            one router per feature:
    auth, computers (+agent enroll), sessions, tariffs, members,
    pos (products/orders/print-jobs), shifts, reports, settings,
    remote, audit
```

## Dashboard layout

```
admin/src/
├── api/        fetch client (auto refresh, single-flight) + socket layer
├── store/      zustand: auth, settings, toasts
├── components/ ui.tsx primitive kit, Layout shell, chartTheme (validated palette)
├── lib/        formatting helpers
└── pages/      FloorMap, Sessions, Members, Pos, Tariffs, Reports,
                Shifts, Staff, SettingsPage, Audit
```

Design system: dark neon theme (`#0a0c10` page / `#12151c` cards / cyan
accent), framer-motion transitions, chart palette validated for
colorblind-safety against the card surface.

## Client agent layout

```
client-agent/src/
├── main.ts       app lifecycle, kiosk windows, socket link, remote commands
├── preload.ts    whitelisted IPC bridge (sandboxed renderers)
├── config.ts     device credentials in userData (0600)
└── renderer/     lock.html, overlay.html (timer chip), enroll.html
```

## Deliberate v1 scope cuts (roadmap)

- Game-launcher integration and per-title pricing
- Customer self-service top-up / online booking
- Multi-branch sync (central cloud aggregator)
- Hardware receipt printer & cash drawer triggers
- Native Windows service agent (C#) for even harder kiosk guarantees
