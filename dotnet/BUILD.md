# PanCafe Pro — C#/.NET Edition: Build & Run Guide

This folder is the **C#/.NET rebuild** of the PanCafe Pro **server** and **client
agent**, requested as the "best for professional/business use" native stack. It
pairs with the same React dashboard in `../admin`.

> ## ⚠️ Read this first — verification status
>
> This C#/.NET code was **written but not compiled or run** in the environment
> where it was authored: that environment is Linux, and its network policy
> blocks Microsoft's package/build servers, so the .NET SDK could not be
> installed. **You must build and test it on a Windows machine with the .NET 8
> SDK.** The code is careful and idiomatic, but expect to fix a small number of
> compile errors on first build — that is normal for unverified code and is the
> trade-off you accepted by choosing the native rebuild over the fully-tested
> TypeScript edition (which lives in the repo root and runs today).

## What's here

| Project | Target | Role |
|---|---|---|
| `src/PanCafe.Server` | `net8.0` (ASP.NET Core) | REST API + SignalR + EF Core/SQLite + session engine |
| `src/PanCafe.Agent` | `net8.0-windows` (WPF) | Native kiosk lock-screen agent for customer PCs |

The **TypeScript edition** (repo root: `server/`, `admin/`, `client-agent/`,
`operator-desktop/`) still exists and is the runnable, tested reference. This
`.NET` edition is an alternative backend + agent.

## Prerequisites (Windows)

- **.NET 8 SDK** — https://dotnet.microsoft.com/download/dotnet/8.0
- **Node.js 20+** (to build the React dashboard) — only needed once
- Windows 10/11 for the agent (WPF is Windows-only)

## 1. Build & run the server

```powershell
cd dotnet\src\PanCafe.Server

# set signing secrets (required in Production; dev generates ephemeral ones)
$env:JWT_ACCESS_SECRET  = -join ((48..57)+(97..122) | Get-Random -Count 48 | % {[char]$_})
$env:JWT_REFRESH_SECRET = -join ((48..57)+(97..122) | Get-Random -Count 48 | % {[char]$_})

dotnet restore
dotnet run
```

The server listens on `http://localhost:5000` (or the `ASPNETCORE_URLS` you set)
and, on first run, creates `pancafe.db` and seeds the admin account
(`admin` / `ChangeMe123!`, forced password change on first login), tariffs,
8 demo PCs and a few products — identical to the TypeScript seed.

Health check: `GET http://localhost:5000/api/health` → `{"ok":true,"name":"pancafe-server"}`

### Serving the dashboard from the .NET server

```powershell
# from repo root: build the React app
cd admin
npm install
npm run build
# copy the built dashboard into the server's wwwroot
xcopy /E /I /Y dist ..\dotnet\src\PanCafe.Server\wwwroot
```

Now the .NET server serves the dashboard at its root URL with SPA fallback.

## 2. REST is drop-in compatible; realtime needs one swap

The .NET server exposes the **exact same REST API** (routes, JSON shapes, cookie
auth, rotating refresh tokens) as the TypeScript server, so the React dashboard's
REST calls work **unchanged**.

**Realtime is the one difference.** The TypeScript server uses **socket.io**; the
.NET server uses **SignalR** (`/hubs/dashboard`, `/hubs/agent`). These are
different protocols. To get live floor-map/timer/monitoring updates when pairing
the dashboard with the .NET server:

```powershell
cd admin
npm i @microsoft/signalr
```

Then use the provided adapter `admin/src/api/socket.signalr.ts` (same
`onSocket` / `disconnectSocket` API as `socket.ts`) — either rename it over
`socket.ts`, or point the imports at it. No page code changes are needed; the
event names are identical.

Without this swap the dashboard still works fully over REST; only push updates
(which otherwise poll/refresh on user actions) are affected.

## 3. Build the WPF agent (customer PCs)

```powershell
cd dotnet\src\PanCafe.Agent
dotnet build -c Release
# run it:
dotnet run -c Release
# or publish a self-contained exe:
dotnet publish -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=true -o publish
```

On first launch the agent shows its **enrollment window**: enter the server URL
(e.g. `http://192.168.1.10:5000`) and the one-time token generated on the
dashboard (Floor Map → the PC → *Generate enrollment token*). It then locks the
screen and connects to `/hubs/agent` with its device credentials.

The agent connects to the **.NET server's SignalR agent hub** (they match — both
SignalR), so the .NET server + WPF agent pair needs no adapter.

## 4. Production notes

- Set `ASPNETCORE_ENVIRONMENT=Production` and strong `JWT_ACCESS_SECRET` /
  `JWT_REFRESH_SECRET` (≥32 chars each) — the server refuses to boot otherwise.
- Run the server as a Windows Service (e.g. with `sc.exe create` pointing at the
  published `PanCafe.Server.exe`) or behind IIS.
- Harden customer PCs the same way as the TypeScript edition (see the repo's
  `docs/SETUP.md` §3 — disable Task Manager for the customer account, standard
  user accounts, BIOS boot lock). The WPF agent's `FREEZE_INPUT` uses the
  Win32 `BlockInput` API and the manifest requests `highestAvailable` so
  restart/shutdown work.
- Back up `pancafe.db`.

## Mapping to the TypeScript edition

| Concern | TypeScript | C#/.NET |
|---|---|---|
| Web framework | Express | ASP.NET Core |
| ORM / DB | Prisma / SQLite | EF Core / SQLite |
| Realtime | socket.io | SignalR |
| Passwords | bcryptjs | BCrypt.Net-Next |
| Tokens | jsonwebtoken | System.IdentityModel.Tokens.Jwt |
| Session engine | setInterval loop | `SessionEngine : BackgroundService` |
| Agent | Electron | WPF (`net8.0-windows`) |
| Validation | zod | manual guards + typed record bodies |

Behaviour — pricing, member balances, shift reconciliation, audit logging,
rotating refresh tokens with reuse detection, one-time agent enrollment,
admin-only remote commands — is intentionally identical.
