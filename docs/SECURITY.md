# PanCafe Pro — Security Design

An honest statement first: **no software is "unhackable"**, and any vendor who
claims otherwise should not be trusted. What PanCafe Pro does is apply layered,
industry-standard defenses so that every known attack path is either closed or
expensive, and every sensitive action leaves a trace. This document lists each
layer, what it defends against, and what remains the operator's responsibility.

## Authentication & sessions (staff)

| Control | Detail |
|---|---|
| Password storage | bcrypt, cost 12 — passwords are never stored or logged in plain text |
| Password policy | min 8 chars, letters + numbers, enforced server-side everywhere a password is set |
| First-run safety | seeded admin account carries `mustChangePassword`; the dashboard forces a change before any other action |
| Access tokens | short-lived JWTs (15 min), issuer/audience-pinned, signed with a secret the server refuses to boot without in production |
| Refresh tokens | opaque 384-bit random values; only SHA-256 hashes are stored; httpOnly `SameSite=Lax` cookie scoped to `/api/auth` |
| Rotation & reuse detection | every refresh rotates the token; presenting an already-rotated token revokes the whole family (stolen-cookie defense) |
| Brute force | strict rate limit on `/api/auth/*` (30 requests / 15 min / IP) plus a global API limiter |
| Enumeration | login returns an identical generic error for unknown user vs wrong password |

## Authorization

- Two roles, enforced server-side on every route (`requireAuth` / `requireAdmin`);
  the dashboard hiding a button is cosmetic — the API checks again.
- Cashiers cannot: manage staff, tariffs, products, settings; adjust member
  balances arbitrarily; cancel orders; view other cashiers' shift details; read
  the audit log; unlock a PC without a session; restart/shutdown PCs.
- Admins cannot demote or deactivate their own account (no lock-yourself-out /
  no silent last-admin removal).

## Client agents (the cafe PCs)

- **Enrollment**: an admin generates a one-time token on the dashboard; the
  agent exchanges it once for a per-device credential (`deviceKey`). Only the
  SHA-256 hash of both is ever stored. The token is invalidated on first use.
- **Connection auth**: agents authenticate the WebSocket with
  `deviceId + deviceKey`, compared in constant time against the stored hash.
- A rogue LAN device cannot impersonate a PC without a valid key; a leaked
  database does not yield usable device keys (hashes only).
- The agent's renderer processes are sandboxed (`contextIsolation`, no node
  integration, whitelisted IPC bridge), so the lock-screen web view has no
  system access.
- The kiosk window blocks common escape shortcuts, refuses to close, and
  resurrects itself if destroyed while locked.

## API hardening

- `helmet` security headers; CORS restricted to the configured dashboard origin.
- Zod validation with `.strict()` on every request body — unknown fields rejected.
- All queries go through Prisma (parameterized — no SQL injection surface).
- JSON body size capped (256 KB); pagination capped server-side.
- Prices and totals are always computed server-side from the database — a
  tampered client cannot set its own prices.
- Errors never leak stack traces or internals to clients.
- `trust proxy` is **off by default** (direct-on-LAN deployment) and only
  enabled via `TRUST_PROXY` when a reverse proxy is actually in front — so a
  spoofed `X-Forwarded-For` can't defeat per-IP rate limiting or forge audit
  IPs.
- Relayed agent screenshot frames are size-capped (1.5 MB) **and** rate-limited
  (≤1/sec per agent) so a compromised agent can't flood connected dashboards.

## Internal security review (self-audit)

The generated server modules were audited for the classic failure modes. Verified
correct: no user-enumeration on login (identical error for unknown user / wrong
password / inactive), transactional refresh-token rotation with reuse detection,
consistent `requireAdmin` on every privileged route, per-owner scoping on shift
summaries, concurrency-guarded stock decrements and member-balance charges
(`updateMany` + affected-row checks inside a transaction), and server-side
pricing everywhere. Two deployment-hardening gaps were found and fixed (the
`trust proxy` default and the screenshot flood-guard above). One accepted
residual: access tokens remain valid for their ≤15-minute TTL after logout or
deactivation — mitigated by the short TTL and immediate refresh-token revocation
(standard stateless-JWT trade-off).

## Money & accountability

- Every money movement is a `Payment` row tied to the staff member and their
  open shift; shifts reconcile expected vs counted cash.
- Members' balance changes always ride a `MemberTransaction` audit row inside
  the same database transaction.
- **Audit log**: every login, session action, sale, top-up, price change,
  settings change, remote command and enrollment is recorded with staff id,
  IP and timestamp. Admins can review it in the dashboard; cashiers cannot.

## What the operator must still do (residual risk)

1. **Windows hardening on cafe PCs** — the agent is a strong kiosk, but
   Ctrl+Alt+Del, Task Manager and Safe Mode are operating-system territory.
   Apply the group policies described in `docs/SETUP.md` (disable Task Manager
   for the customer account, auto-start the agent, standard-user accounts only).
2. **Keep the counter PC physically secure** — whoever controls the server host
   controls the system.
3. **Set real secrets** — generate long random `JWT_*_SECRET` values; never
   reuse them between installations.
4. **Back up `server/prisma/dev.db`** (or your production DB path) regularly.
5. **LAN trust** — for multi-room cafes, run the server on a wired VLAN;
   if you must expose it beyond the LAN, put it behind TLS (reverse proxy)
   first. The default deployment assumes a private cafe network.
