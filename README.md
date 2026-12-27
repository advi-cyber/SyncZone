# SyncZone

> **Keep your team aligned. Keep your work moving.**

SyncZone is a production-minded, monetization-ready SaaS team collaboration and project management platform built with React, TypeScript, Tailwind CSS, Node.js, Express, Socket.IO, and MongoDB Atlas.

It focuses on three problems small teams hit every day:
1. **Uneven workload distribution**
2. **Communication gaps and unnecessary meetings**
3. **Delayed projects caused by unnoticed blockers and dependencies**

---

## Current Status: Phase 6 Complete (Production Readiness & Deployment Configs)

See [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md) for the milestone history, verified test counts, security notes, and deployment status. *(Live deployment and real Razorpay payments remain intentionally paused pending operator approval and merchant credentials.)*

### Implemented Through Phase 3
- **Phase 1 — Foundation:** Express + TypeScript + MongoDB Atlas API, Zod validation, Helmet, restricted CORS, rate limiting, `HttpOnly` JWT cookies with `tokenVersion` revocation, register/login/logout, profile & password management, forgot/reset password (dev console email abstraction), password-confirmed account deletion, marketing landing page, onboarding wizard, and responsive `AppShell`.
- **Phase 2 — Core SaaS:** Workspace member directory, single-use SHA-256 hashed 7-day invitations, `OWNER`/`ADMIN`/`MEMBER` RBAC enforced on backend, concurrency-safe atomic quota locks (`server/src/utils/quotaLock.ts`), project edit/archive/restore, full task CRUD, and 4-column responsive Kanban board with native HTML5 drag-and-drop + accessible quick-status selector.
- **Phase 3 — Live Sync & Alerts:**
  - Authenticated **Socket.IO** server attached to the existing HTTP server using `HttpOnly` JWT cookie + `tokenVersion` checks.
  - Real-time synchronization for tasks (`task:created`, `task:updated`, `task:deleted`), comments (`comment:created`, `comment:deleted`), project activity (`activity:created`), notifications (`notification:new`, `notification:updated`), and authorized project updates (`project:created`, `project:updated`).
  - Live multi-tab-aware **team presence** scoped strictly per workspace, with online/offline indicators on `TeamPage` and online counts on `ProjectBoardPage`.
  - **Task comments** with inline `@email` mention validation (workspace + project access enforced), quick-mention chips, live updates, and safe `Deleted user` fallback.
  - Persistent **in-app notifications** (`NotificationBell`) with unread badge, deduplication, individual & bulk mark-read, REST fallback, and reconnect reconciliation.
  - Read-only **project activity feed** (`ProjectActivityPanel`) with cursor pagination, metadata sanitization, and live updates.
  - Immediate room eviction on workspace member removal / project unassignment, and immediate socket disconnect on account deletion.
- **Phase 4 — Differentiating Features (M1–M3 Complete):**
  - **M1 — Task Dependencies:** Same-project prerequisite/dependent graph serialized with MongoDB snapshot transactions (`withProjectDependencyTransaction`), cycle detection, `409 DEPENDENCY_BLOCKED` transition guard, and `Dependencies` tab in task modal.
  - **M2 — Blocker Detection:** Manual impediment records with severity, immutable resolved history, atomic resolution, `409 TASK_BLOCKED` completion guard (serialized with `createBlocker` via `runSnapshotTransaction`), `Blockers` tab, Kanban badges/filter, and workspace `/app/blockers` page.
  - **M3 — Smart Workload Balancer (`/app/workload`):** Deterministic, explainable rule-based scoring over active (non-`DONE`) tasks: priority (`LOW=1`, `MEDIUM=2`, `HIGH=3`, `URGENT=4`) + status (`TODO=0`, `IN_PROGRESS=+1`, `REVIEW=+0.5`) + UTC deadline urgency (overdue `+2`, due ≤3 days `+1`) + open blocker (`+1.5`). Classifies members as `OVERLOADED` (≥8 pts or ≥6 pts and ≥avg+3), `BALANCED`, or `UNDERUTILIZED` (≤max(2, avg−3)). Deprioritizes blocker- and dependency-blocked tasks in recommendations (with clear prerequisite explanations) and omits member emails from the workload DTO. Confirmed reassignments run inside a MongoDB snapshot transaction (`POST /api/workspaces/:workspaceId/workload/reassign`, mandatory `expectedUpdatedAt`, atomic `project.memberIds` `$addToSet`, `409 REASSIGN_CONFLICT`).
  - **M4 — Async Daily Standups (`/app/standups`):** Workspace IANA `timezone` setting (`OWNER`/`ADMIN` configurable in Settings), timezone snapshot per submission, unique `{ workspaceId, userId, standupDate }` index (one entry per member per local calendar day, even concurrently), strict author-only & today-only editing (`403 STANDUP_EDIT_FORBIDDEN`, `409 STANDUP_NOT_EDITABLE`), missing-members tracking, history pagination, `STANDUP_SUBMITTED` notifications, and live `standup:submitted` / `standup:updated` Socket.IO updates.
  - **M5 — Team Decision Log & Deadline Risk Detection (`/app/decisions`, `/app/risks`):** Workspace- or project-scoped decisions with immutable `revisions[]` history, mandatory `expectedVersion` optimistic locking inside `runSnapshotTransaction` (`409 DECISION_VERSION_CONFLICT`), `DECISION_RECORDED` notifications, and authorized `decision:*` live updates. Deterministic workspace-timezone-aware deadline risk engine scoring overdue, due-soon, blockers, dependencies, and priority into `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` with explainable reasons and idempotent `POST /risks/notify` alerts.
- **Phase 5 — Billing, Subscriptions & Monetization (`/app/billing`):**
  - Centralized plan catalog & entitlement flags in `server/src/config/plans.ts` (`FREE`, `PRO`, `TEAM`) with INR & USD monthly/annual pricing.
  - Lifecycle-aware subscription resolution (`server/src/services/entitlementService.ts`): `expired`, `canceled` past period end, and `past_due` past the 7-day grace period gracefully fall back to `FREE` limits while preserving all user data.
  - Dynamic server-side quota checks in `workspaceService.ts` and `memberService.ts` (atomic `withUserWorkspaceQuotaLock` / `withWorkspaceQuotaLock`) plus backend-enforced `requireEntitlement(...)` guards on Pro/Team export endpoints.
  - Provider-independent payment boundary (`server/src/services/paymentProvider.ts`) supporting **Razorpay** (built-in `crypto` HMAC-SHA256 payment & raw-body webhook signature verification with `timingSafeEqual`, zero paid SDK dependencies) and an explicitly labelled **`DEMO MODE`** dev/test provider (automatically disabled when `NODE_ENV=production` unless `BILLING_DEMO_MODE=true`).
  - Immutable `BillingEvent` ledger with unique sparse `providerEventId` index guaranteeing idempotent webhook processing even under concurrent retries.
  - Responsive `/app/billing` dashboard with `DEMO MODE` banner, usage meters, limit-reached warnings, monthly/annual & INR/USD plan comparison, `OWNER`-only upgrade/downgrade/cancel/reactivate modals, plan-gated export buttons, and billing history table.

---

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router v7, Lucide React, Zod, Socket.IO Client, native HTML5 Drag and Drop
- **Backend:** Node.js, Express 4, TypeScript, MongoDB Atlas, Mongoose 8, Socket.IO 4, JWT, `bcryptjs`, Zod
- **Security:** Helmet, origin-restricted CORS with credentials, `express-rate-limit`, `HttpOnly` cookies, `tokenVersion` revocation, single-use hashed tokens, server-side RBAC, room-level authorization, workspace/project data isolation
- **Testing:** Vitest, Supertest, `mongodb-memory-server`, `socket.io-client` (server integration tests), React Testing Library

---

## Project Structure

```text
synczone/
├── client/                  # React + Vite + TypeScript frontend
│   └── src/
│       ├── components/      # ui/, layout/, auth/, app/ (NotificationBell, TaskCommentsModal, ProjectActivityPanel)
│       ├── context/         # AuthContext, SocketContext, ToastContext
│       ├── pages/           # LandingPage, auth/, onboarding/, invitations/, app/
│       ├── services/        # Typed API client & endpoint modules
│       ├── types/           # Frontend TypeScript types
│       └── test/            # app, phase2, phase3-m4, phase3-m5, phase3-m6 tests
├── server/                  # Express + TypeScript + Socket.IO + MongoDB backend
│   ├── src/
│   │   ├── config/          # env validation, MongoDB connection, plans config
│   │   ├── controllers/     # auth, workspace, member, task, comment, notification, activity
│   │   ├── middleware/      # auth, RBAC, validation (body + query), rate limit, error handler
│   │   ├── models/          # User, Workspace, WorkspaceMember, Invitation, Project, Task, TaskComment, Notification, ActivityLog, Subscription
│   │   ├── routes/          # health, plans, auth, invitations, notifications, workspaces
│   │   ├── services/        # Business logic & email abstraction
│   │   ├── socket/          # index.ts (auth & rooms), emitter.ts (typed envelopes), presenceStore.ts
│   │   ├── utils/           # AppError, asyncHandler, tokens, quotaLock, response helpers
│   │   ├── validators/      # Zod schemas (auth, workspace/member/project, task, collab)
│   │   ├── app.ts           # Express app factory
│   │   └── server.ts        # HTTP server + Socket.IO bootstrap + graceful shutdown
│   └── tests/               # auth, workspace, team, tasks, comments, realtime integration tests
├── .env.example
├── .gitignore
├── DEVELOPMENT_PROGRESS.md
└── package.json
```

---

## Socket.IO Architecture & Event Catalog

- **Handshake authentication:** Parses `HttpOnly` cookie (`COOKIE_NAME`), verifies JWT signature & expiry, loads `User.tokenVersion`, and rejects missing/invalid/expired/revoked tokens before accepting connections.
- **Rooms:**
  - `user:{userId}` — auto-joined on handshake; receives personal `notification:*` and authorized `project:*` events.
  - `workspace:{workspaceId}` — joined via `workspace:join` after `WorkspaceMember` verification; receives `presence:update`.
  - `project:{projectId}` — joined via `project:join` after `WorkspaceMember` + `getAuthorizedProject` verification; receives `task:*`, `comment:*`, and `activity:created`.
- **Event envelope:** Every server emission uses `{ eventId, occurredAt, workspaceId, projectId?, actorId?, data }`. Client caches the last 200 `eventId`s for deduplication and ignores stale `updatedAt` updates.

| Direction | Event | Room / Target | Responsibility |
|---|---|---|---|
| C → S | `workspace:join` / `workspace:leave` | Ack callback | Validated workspace room join/leave; returns `onlineUserIds` |
| C → S | `project:join` / `project:leave` | Ack callback | Validated authorized project room join/leave |
| S → C | `presence:update` | `workspace:{id}` | Online/offline status changes across multi-tab sessions |
| S → C | `task:created` / `task:updated` / `task:deleted` | `project:{id}` | Live Kanban board synchronization |
| S → C | `comment:created` / `comment:deleted` | `project:{id}` | Live task comment updates |
| S → C | `activity:created` | `project:{id}` | Live read-only project activity feed updates |
| S → C | `project:created` / `project:updated` | Authorized `user:{id}` rooms | Live dashboard & board updates (no leakage to unassigned `MEMBER`s) |
| S → C | `notification:new` / `notification:updated` | `user:{recipientId}` | Real-time unread count & notification updates |

**Single-instance presence limitation:** `server/src/socket/presenceStore.ts` stores active socket IDs in process memory. For horizontal multi-instance scaling in production, add a shared Socket.IO adapter and presence store such as Redis (`@socket.io/redis-adapter`).

---

## Local Development Setup

### 1. Install dependencies
```bash
npm run install:all
```

### 2. Configure environment variables (never commit `.env`)
```powershell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

Generate a strong `JWT_SECRET` (minimum 32 characters):
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

`server/.env`:
```env
NODE_ENV=development
PORT=5000
MONGO_URI=mongodb+srv://<db_username>:<db_password>@<cluster-host>/synczone?retryWrites=true&w=majority
JWT_SECRET=<paste-generated-secret>
JWT_EXPIRES_IN=7d
COOKIE_NAME=synczone_token
CLIENT_URL=http://localhost:5173
BCRYPT_SALT_ROUNDS=12
PASSWORD_RESET_EXPIRES_MINUTES=15

# Phase 5 Billing (optional in local dev)
# Demo billing is automatically disabled in production unless explicitly set to true.
BILLING_DEMO_MODE=true
# Razorpay credentials (leave empty in dev; use rzp_test_ for test mode, rzp_live_ for production)
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
```

### Subscription Plans & Entitlement Matrix (`server/src/config/plans.ts`)

| Plan | Price (INR) | Price (USD) | Owned Workspaces | Members / Workspace | Active Projects | Key Backend-Gated Entitlements |
|---|---|---|---|---|---|---|
| **FREE** | ₹0 | $0 | 1 | 5 | 3 | Core Kanban, comments, real-time, core Phase 4 collaboration views |
| **PRO** | ₹999/mo (₹749/mo annual) | $12/mo ($9/mo annual) | 5 | 20 | 15 | + Workload insights export, Standup history export, Priority support |
| **TEAM** | ₹1,999/mo (₹1,599/mo annual) | $24/mo ($19/mo annual) | 20 | 100 | 100 | + All Pro features, Advanced team controls, Billing & audit log export |

> **Compatibility note:** Core Phase 1–4 collaboration workflows remain usable on `FREE` within quota limits so existing teams and regression tests keep working. Advanced exports, extended history, priority support, and team audit controls are strictly enforced server-side via `requireEntitlement(...)` (`403 PLAN_UPGRADE_REQUIRED`).

### Production Razorpay Setup
1. Create a Razorpay account and generate API keys (`rzp_test_` for staging, `rzp_live_` for production).
2. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in your production server environment — never commit secrets.
3. Set `BILLING_DEMO_MODE=false` (it is also disabled automatically when `NODE_ENV=production`).
4. Register webhook URL `https://<your-api-domain>/api/billing/webhooks/razorpay` in Razorpay Dashboard for `payment.captured`, `order.paid`, `subscription.charged`, `payment.failed`, `subscription.cancelled`, `subscription.halted`, and `subscription.completed`.
5. `server/src/app.ts` captures the raw JSON body specifically for `/api/billing/webhooks/` so `X-Razorpay-Signature` HMAC-SHA256 verification runs against exact received bytes.

`client/.env` (optional overrides; defaults work with Vite's proxy):
```env
VITE_API_URL=/api
VITE_DEV_API_PROXY=http://localhost:5000
# Optional for separate-domain production deploys:
# VITE_SOCKET_URL=https://api.yourdomain.com
```

### 3. Vite Socket.IO Proxy (Local Dev)
`client/vite.config.ts` proxies both `/api` and `/socket.io` (`ws: true`, `changeOrigin: true`) to `VITE_DEV_API_PROXY` (`http://localhost:5000`) so `HttpOnly` auth cookies remain same-origin on `http://localhost:5173`.

### 4. Start backend & frontend (two terminals)
```powershell
# Terminal 1 — Backend API + Socket.IO (http://localhost:5000)
npm run dev:server

# Terminal 2 — Frontend App (http://localhost:5173)
npm run dev:client
```

### Production Deployment Runbook (Backend + Frontend + MongoDB Atlas)

> **Important:** Do **not** deploy real Razorpay payments yet (`BILLING_DEMO_MODE=false`, leave `RAZORPAY_*` empty until merchant onboarding is complete).

1. **MongoDB Atlas (replica set required for Phase 4 M1/M2/M3 transactions):**
   - Create an Atlas cluster (M0+ is a replica set), configure a least-privilege DB user, and restrict IP network access.
   - Build missing indexes **non-destructively** using `createIndexes()` (never `syncIndexes()` in production — it can drop existing indexes):
     ```bash
     npm --prefix server run build
     npm --prefix server run db:ensure-indexes
     ```
2. **Backend API + Socket.IO (`server/Dockerfile` or `render.yaml`):**
   - Serve over **HTTPS** with `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=10000` (or platform-assigned port).
   - Set strong `JWT_SECRET` (startup rejects placeholder/low-entropy secrets), `MONGO_URI`, exact HTTPS `CLIENT_URL` (no trailing slashes, no `*`, no `localhost`), and `BILLING_DEMO_MODE=false`.
   - `server.ts` runs `validateProductionStartupConfig()`, registers `unhandledRejection`/`uncaughtException` handlers, emits minimal structured HTTP request logs (never logging cookies, headers, tokens, or bodies), and supports graceful `SIGINT`/`SIGTERM` shutdown.
   - Health check endpoint: `GET /api/health` (`200 ok` when MongoDB is connected, `503 degraded` otherwise).
3. **Frontend Static App (`client/vercel.json` / `client/public/_redirects`):**
   - Set `VITE_API_URL` (e.g., `https://api.yourdomain.com/api`) and `VITE_SOCKET_URL` (e.g., `https://api.yourdomain.com`) before building (`npm --prefix client run build`).
   - Prefer **same-site subdomains** (e.g., `app.yourdomain.com` + `api.yourdomain.com`) so `HttpOnly; Secure; SameSite=None` auth cookies work reliably across modern browsers.
   - `vercel.json` and `public/_redirects` handle SPA refreshes for nested React Router paths (`/app/billing`, `/app/projects/:id`, `/reset-password`, `/invitations/accept`).
4. **CI Quality Gate (`.github/workflows/ci.yml`):**
   - Runs backend and frontend `typecheck`, `build`, and `test` on pushes to `main` and pull requests.
5. **Post-Deploy Smoke Check:**
   - Verify `GET /api/health` → `200`, register/login/logout cookie persistence, live Kanban Socket.IO updates across two tabs, billing page read-only/entitlement enforcement, and confirm `BILLING_DEMO_MODE` is off.
6. **Scaling & Backups:**
   - Enable automated MongoDB Atlas snapshots/backups.
   - Before running multiple backend replicas, add Redis for both Socket.IO (`@socket.io/redis-adapter` + shared presence store) and `express-rate-limit`.

---

## Testing Commands & Verified Results

```bash
npm --prefix server run typecheck
npm --prefix server run build
npm --prefix server run test

npm --prefix client run typecheck
npm --prefix client run build
npm --prefix client run test
```

Latest verified results (against `mongodb-memory-server` / `MongoMemoryReplSet` for backend and mocked Socket.IO/REST for frontend):
- **Backend:** `typecheck` PASS · `build` PASS · **`13` test files, `73/73` tests PASS** (`auth`: 9, `workspace`: 2, `team`: 7, `tasks`: 4, `comments`: 4, `realtime`: 5, `dependencies`: 10, `blockers`: 6, `workload`: 4, `standups`: 3, `m5`: 3, `billing`: 9, `production`: 7).
- **Frontend:** `typecheck` PASS · `build` PASS (`dist/assets/index-*.js` 386.34 kB / 117.61 kB gzip, route-split, zero chunk warnings) · **`12` test files, `36/36` tests PASS** (`app`: 3, `phase2`: 4, `phase3-m4`: 5, `phase3-m5`: 4, `phase3-m6`: 2, `phase4-m1`: 3, `phase4-m2`: 5, `phase4-m3`: 3, `phase4-m4`: 2, `phase4-m5`: 2, `phase5`: 2, `phase6`: 1).

---

## REST API Endpoints (Phases 1–3)

| Method | Endpoint | Auth / Role | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Server & MongoDB health check |
| `GET` | `/api/plans` | Public | Subscription plan catalog |
| `POST` | `/api/auth/register` / `login` / `logout` | Public | Session management (`HttpOnly` JWT cookie) |
| `POST` | `/api/auth/forgot-password` / `reset-password` | Public | Hashed token reset flow (console link in dev) |
| `GET` | `/api/auth/me` | Required | Current user + workspace summaries |
| `PATCH` | `/api/auth/profile` / `change-password` | Required | Profile & password updates (`tokenVersion` revocation) |
| `POST` | `/api/auth/onboarding/complete` | Required | Complete onboarding |
| `DELETE` | `/api/auth/account` | Required | Password-confirmed deletion (cleans solo data, disconnects sockets, preserves shared history) |
| `GET` | `/api/invitations/preview?token=...` | Public | Safe invitation preview |
| `POST` | `/api/invitations/accept` | Required | Single-use invite acceptance (matching email + quota lock) |
| `GET` | `/api/notifications` | Required | Paginated current user's notifications + `unreadCount` |
| `PATCH` | `/api/notifications/:notificationId/read` | Required | Mark one notification read (recipient-scoped) |
| `PATCH` | `/api/notifications/read-all` | Required | Mark all notifications read (optional `workspaceId`) |
| `GET` / `POST` | `/api/workspaces` | Required | List / create workspace (atomic quota lock) |
| `PATCH` | `/api/workspaces/active` | Required | Switch active workspace |
| `PATCH` | `/api/workspaces/:workspaceId` | `OWNER`/`ADMIN` | Update workspace details |
| `GET` | `/api/workspaces/:workspaceId/members` | Member | List workspace members |
| `PATCH` | `/api/workspaces/:workspaceId/members/:memberId/role` | `OWNER` | Update member role (`ADMIN` \| `MEMBER`) |
| `DELETE` | `/api/workspaces/:workspaceId/members/:memberId` | `OWNER`/`ADMIN` | Remove member (unassigns tasks + evicts sockets) |
| `GET` / `POST` | `/api/workspaces/:workspaceId/invitations` | `OWNER`/`ADMIN` | List / create invitations (atomic seat quota) |
| `DELETE` | `/api/workspaces/:workspaceId/invitations/:invitationId` | `OWNER`/`ADMIN` | Revoke pending invitation |
| `GET` / `POST` | `/api/workspaces/:workspaceId/projects` | Member / `OWNER`/`ADMIN` | List authorized / create project |
| `GET` / `PATCH` | `/api/workspaces/:workspaceId/projects/:projectId` | Authorized / `OWNER`/`ADMIN` | Project details / edit (evicts removed members) |
| `PATCH` | `/api/workspaces/:workspaceId/projects/:projectId/archive` | `OWNER`/`ADMIN` | Archive or restore project |
| `GET` / `POST` | `/api/workspaces/:workspaceId/projects/:projectId/tasks` | Authorized | List/filter or create task |
| `GET` / `PATCH` / `DELETE` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | Authorized | Task detail, update, or delete (RBAC enforced) |
| `GET` / `POST` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments` | Authorized | List or add comments (inline `@email` mentions) |
| `DELETE` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments/:commentId` | Authorized | Delete own comment (or any for `OWNER`/`ADMIN`) |
| `GET` | `/api/workspaces/:workspaceId/projects/:projectId/activity` | Authorized | Read-only paginated project activity feed |
| `GET` | `/api/workspaces/:workspaceId/workload` | Member | Deterministic workload overview & recommendations (scoped to authorized active projects) |
| `POST` | `/api/workspaces/:workspaceId/workload/reassign` | Authorized | Explicitly confirmed reassignment with optimistic concurrency (`409 REASSIGN_CONFLICT`) |
| `GET` | `/api/workspaces/:workspaceId/standups` | Member | Standup dashboard for workspace local date (`?date=YYYY-MM-DD`) + missing members |
| `GET` | `/api/workspaces/:workspaceId/standups/history` | Member | Cursor-paginated previous daily standup history |
| `POST` | `/api/workspaces/:workspaceId/standups` | Member | Submit today's standup (unique per member/workspace/local date) |
| `PATCH` | `/api/workspaces/:workspaceId/standups/:standupId` | Author | Edit own today's standup (`403` for others, `409` for past dates) |
| `GET` / `POST` | `/api/workspaces/:workspaceId/decisions` | Member | List authorized / record workspace- or project-scoped decision |
| `GET` / `PATCH` | `/api/workspaces/:workspaceId/decisions/:decisionId` | Authorized | View with revision history / edit with `expectedVersion` (`409 DECISION_VERSION_CONFLICT`) |
| `GET` | `/api/workspaces/:workspaceId/risks` | Member | Deterministic timezone-aware deadline risk overview |
| `POST` | `/api/workspaces/:workspaceId/risks/notify` | Member | Send deduplicated `DEADLINE_RISK` alerts for `CRITICAL`/`HIGH` tasks |
| `GET` | `/api/workspaces/:workspaceId/billing` | Member | Billing overview, effective plan, usage meters, provider status & history |
| `GET` | `/api/workspaces/:workspaceId/billing/entitlements` | Member | Resolved backend entitlements & usage snapshot |
| `POST` | `/api/workspaces/:workspaceId/billing/checkout` | `OWNER` | Create Razorpay order or demo checkout intent |
| `POST` | `/api/workspaces/:workspaceId/billing/demo-change` | `OWNER` | Explicit `DEMO MODE` plan transition (disabled in production by default) |
| `POST` | `/api/workspaces/:workspaceId/billing/verify` | `OWNER` | Verify Razorpay payment HMAC signature + matching checkout order |
| `POST` | `/api/workspaces/:workspaceId/billing/cancel` | `OWNER` | Cancel paid plan (period-end or immediate; preserves data) |
| `POST` | `/api/workspaces/:workspaceId/billing/reactivate` | `OWNER` | Reactivate canceled subscription before period end |
| `POST` | `/api/workspaces/:workspaceId/billing/downgrade` | `OWNER` | Downgrade plan while preserving existing data |
| `GET` | `/api/workspaces/:workspaceId/workload/insights-export` | Member + `PRO` | Export workload insights (`403 PLAN_UPGRADE_REQUIRED` on Free) |
| `GET` | `/api/workspaces/:workspaceId/standups/export` | Member + `PRO` | Export standup history (`403 PLAN_UPGRADE_REQUIRED` on Free) |
| `GET` | `/api/workspaces/:workspaceId/billing/audit-export` | `OWNER`/`ADMIN` + `TEAM` | Export billing & activity audit log (`TEAM` only) |
| `POST` | `/api/billing/webhooks/razorpay` | HMAC Signature | Raw-body verified, idempotent Razorpay webhook receiver |

---

## Manual Testing Checklist (Two Accounts & Two Tabs Against MongoDB Atlas)

*(Not claimed as passed automatically — run manually in your browser once `server/.env` points to MongoDB Atlas.)*

1. **Setup:** Start backend (`npm run dev:server`) and frontend (`npm run dev:client`). Confirm `http://localhost:5000/api/health` shows `"database": "connected"`.
2. **Sign in:** Log in as **OWNER** in a normal browser window and as **MEMBER** (invited via `/app/team` → copy dev invite link → accept in `/invitations/accept`) in an **Incognito** window.
3. **Presence:** Open `/app/team` in both windows → confirm both users show green **Online** dots. Open a second tab as MEMBER, close one tab → MEMBER stays **Online**; close the second tab → MEMBER flips to **Offline** in OWNER's window.
4. **Live Kanban board:** Assign MEMBER to a shared project, open `/app/projects/:id` in both windows. As OWNER, create a task, drag it to **In Progress**, edit its title, and delete a task → confirm MEMBER's board updates immediately without refreshing.
5. **Comments & mentions:** Open a task's **Comments** modal in both windows. As OWNER, post a comment mentioning `@<member-email>` → confirm it appears live in MEMBER's modal with mention pill and triggers a notification badge increment on MEMBER's Bell icon.
6. **Notifications:** As MEMBER, open the Bell dropdown, verify unread count and message, click **Mark as read** on one item, then **Mark all read** → refresh (`F5`) and confirm read state persisted in Atlas.
7. **Activity feed:** Toggle **Activity** on the project board → confirm entries appear live in chronological order and clicking **Load more** loads older entries (if >15 exist).
8. **Unauthorized project isolation:** As OWNER, create a second project **without** assigning MEMBER. Confirm it does **not** appear on MEMBER's `/app` dashboard (even live on creation) and visiting `/app/projects/<privateId>` as MEMBER shows an access-denied error.
9. **Archive / restore:** On `/app` (both windows open), archive the shared project as OWNER → confirm it moves live from **Active** to **Archived** on MEMBER's dashboard and tasks/comments become read-only. Restore it → confirm live restoration.
10. **Logout & reconnect:** Stop backend briefly → confirm UI stays intact; restart backend → confirm sockets reconnect and boards reconcile. Sign out as MEMBER → confirm socket disconnects and `/app` redirects to `/login`.

---

## Known Limitations
- **Email delivery:** Password reset and invitation links use the dev console logger in `server/src/services/emailService.ts`; configure SMTP / Resend before sending real emails in production.
- **Single-instance presence:** Requires Redis adapter/store before running multiple backend instances.
- **Upcoming phases:** Calendar, Analytics (`recharts`), code-splitting, and Deployment configs (Phase 6).
- **Live Razorpay payments:** Not activated (requires merchant account credentials & webhook secret); demo mode is clearly labelled, disabled in production by default, and unconditionally blocked whenever `rzp_live_` keys are present.
- **Recurring Razorpay subscriptions disabled:** All recurring webhook events (`subscription.charged`, `subscription.cancelled`, `subscription.halted`, `subscription.completed`) strictly require a matching stored `providerSubscriptionId` (`400 SUBSCRIPTION_MISMATCH`). Until a genuine Razorpay Subscriptions creation flow stores `providerSubscriptionId`, recurring billing remains disabled and only order-based checkout is supported.
