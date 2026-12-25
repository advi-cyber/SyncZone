# SyncZone

> **Keep your team aligned. Keep your work moving.**

SyncZone is a production-minded, monetization-ready SaaS team collaboration and project management platform built with React, TypeScript, Tailwind CSS, Node.js, Express, and MongoDB Atlas.

It focuses on three problems small teams hit every day:
1. **Uneven workload distribution**
2. **Communication gaps and unnecessary meetings**
3. **Delayed projects caused by unnoticed blockers and dependencies**

---

## Current Status: Phase 2 Complete (Core SaaS Functionality)

See [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md) for the live checklist of completed work, remaining phases, known limitations, and verified test results.

### What works through Phase 2
- **Phase 1 (Foundation):** Express + TypeScript + MongoDB Atlas API, Zod env & request validation, Helmet, restricted CORS, rate limiting, `HttpOnly` JWT cookies with `tokenVersion` revocation, registration/login/logout, profile & password management, forgot/reset password (dev console email abstraction), account deletion safeguard, public marketing landing page, onboarding wizard, and responsive `AppShell`.
- **Workspace Members & Invitations:** Member directory, seat quota tracking, single-use SHA-256 hashed 7-day invitation tokens, duplicate-invite & existing-member prevention, public safe invite preview, email-matched acceptance flow, revocation, and dev-only invite URL helper (never exposed in production responses or logs).
- **Roles & Permissions (`OWNER`, `ADMIN`, `MEMBER`):** Server-enforced RBAC across workspace, member, invitation, project, and task endpoints. `MEMBER` accounts can only access projects they are assigned to, edit tasks they created or are assigned to, and delete tasks they created.
- **Project Management:** Create, edit, archive, and restore projects, assign workspace members to projects, Active/Archived toggle, and atomic concurrency-safe active-project quota checks.
- **Task Management & Kanban Board:** Full task CRUD (`title`, `description`, `status`, `priority`, `assignee`, `dueDate`, `createdBy`, timestamps), 4-column responsive Kanban board (`To Do`, `In Progress`, `Review`, `Done`) using native HTML5 drag-and-drop **plus** an accessible quick-status dropdown, assignee/priority/search filters, overdue highlighting, optimistic move with rollback on API error, and graceful empty columns.
- **Concurrency-Safe Quota Enforcement:** Short-lived atomic MongoDB lease locks (`server/src/utils/quotaLock.ts`) prevent concurrent requests from overshooting workspace, member, or active project plan limits.

---

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router v7, Lucide React, Zod, native HTML5 Drag and Drop
- **Backend:** Node.js, Express 4, TypeScript, MongoDB Atlas, Mongoose 8, JWT, `bcryptjs`, Zod
- **Security:** Helmet, origin-restricted CORS with credentials, `express-rate-limit`, `HttpOnly` cookies, hashed single-use tokens, server-side RBAC, workspace/project data isolation
- **Testing:** Vitest, Supertest, `mongodb-memory-server`, React Testing Library

---

## Project Structure

```text
synczone/
├── client/                  # React + Vite + TypeScript frontend
│   └── src/
│       ├── components/      # ui/, layout/, auth/
│       ├── context/         # AuthContext, ToastContext
│       ├── pages/           # LandingPage, auth/, onboarding/, invitations/, app/
│       ├── services/        # Typed API client & endpoint modules
│       ├── types/           # Frontend TypeScript types
│       └── test/            # Vitest + RTL tests (app.test.tsx, phase2.test.tsx)
├── server/                  # Express + TypeScript + MongoDB backend
│   ├── src/
│   │   ├── config/          # env validation, MongoDB connection, plans config
│   │   ├── controllers/     # auth, workspace, member, task controllers
│   │   ├── middleware/      # auth, RBAC, validation, rate limit, error handler
│   │   ├── models/          # User, Workspace, WorkspaceMember, Invitation, Project, Task, Subscription
│   │   ├── routes/          # health, plans, auth, invitations, workspaces (+ projects/tasks)
│   │   ├── services/        # Business logic & email abstraction
│   │   ├── utils/           # AppError, asyncHandler, tokens, quotaLock, response helpers
│   │   ├── validators/      # Zod schemas (auth, workspace/member/project, task)
│   │   ├── app.ts           # Express app factory
│   │   └── server.ts        # Startup, DB connect, graceful shutdown
│   └── tests/               # auth, workspace, team, tasks integration tests
├── .env.example
├── .gitignore
├── DEVELOPMENT_PROGRESS.md
└── package.json
```

---

## Local Setup Instructions

### 1. Install dependencies
```bash
npm run install:all
```

### 2. Configure environment variables (never commit `.env`)
```powershell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

Generate a strong `JWT_SECRET`:
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Configure `server/.env` with your MongoDB Atlas `MONGO_URI` and generated `JWT_SECRET`:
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
```

`client/.env` defaults (`VITE_API_URL=/api`, `VITE_DEV_API_PROXY=http://localhost:5000`) keep `HttpOnly` cookies same-origin during local development.

### 3. Start backend & frontend (two terminals)
```powershell
# Terminal 1 — Backend API (http://localhost:5000)
npm run dev:server

# Terminal 2 — Frontend App (http://localhost:5173)
npm run dev:client
```

---

## Testing & Production Builds

```bash
npm run test:server
npm run test:client
npm run typecheck
npm run build
```

---

## API Endpoints (Phase 1 & Phase 2)

| Method | Endpoint | Auth / Role | Description |
|--------|----------|-------------|-------------|
| `GET` | `/api/health` | Public | Server & MongoDB connection health check |
| `GET` | `/api/plans` | Public | Subscription plan catalog |
| `POST` | `/api/auth/register` | Public | Register account & set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/login` | Public | Sign in & set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/logout` | Public | Clear session cookie |
| `POST` | `/api/auth/forgot-password` | Public | Generate hashed reset token (console link in dev) |
| `POST` | `/api/auth/reset-password` | Public | Reset password & revoke prior sessions |
| `GET` | `/api/auth/me` | Required | Current user + workspace summaries |
| `PATCH` | `/api/auth/profile` | Required | Update name & job title |
| `PATCH` | `/api/auth/change-password` | Required | Change password & revoke other sessions |
| `POST` | `/api/auth/onboarding/complete` | Required | Mark onboarding complete |
| `DELETE` | `/api/auth/account` | Required | Delete account (password required; cleans solo workspaces & unassigns tasks) |
| `GET` | `/api/invitations/preview?token=...` | Public | Safe invitation preview metadata |
| `POST` | `/api/invitations/accept` | Required | Single-use invite acceptance (matching email + quota check) |
| `GET` | `/api/workspaces` | Required | List user's workspaces |
| `POST` | `/api/workspaces` | Required | Create workspace (atomic owner quota lock) |
| `PATCH` | `/api/workspaces/active` | Required | Switch active workspace |
| `PATCH` | `/api/workspaces/:workspaceId` | `OWNER`/`ADMIN` | Update workspace name/description |
| `GET` | `/api/workspaces/:workspaceId/members` | Member | List workspace members |
| `PATCH` | `/api/workspaces/:workspaceId/members/:memberId/role` | `OWNER` | Update member role (`ADMIN` \| `MEMBER`) |
| `DELETE` | `/api/workspaces/:workspaceId/members/:memberId` | `OWNER`/`ADMIN` | Remove member (unassigns tasks & cleans project access) |
| `GET` | `/api/workspaces/:workspaceId/invitations` | `OWNER`/`ADMIN` | List workspace invitations |
| `POST` | `/api/workspaces/:workspaceId/invitations` | `OWNER`/`ADMIN` | Create invitation (atomic seat quota lock) |
| `DELETE` | `/api/workspaces/:workspaceId/invitations/:invitationId` | `OWNER`/`ADMIN` | Revoke pending invitation |
| `GET` | `/api/workspaces/:workspaceId/projects` | Member | List authorized projects |
| `POST` | `/api/workspaces/:workspaceId/projects` | `OWNER`/`ADMIN` | Create project (atomic project quota lock) |
| `GET` | `/api/workspaces/:workspaceId/projects/:projectId` | Authorized | Project details + real task counts |
| `PATCH` | `/api/workspaces/:workspaceId/projects/:projectId` | `OWNER`/`ADMIN` | Edit project details, members, dates, or status |
| `PATCH` | `/api/workspaces/:workspaceId/projects/:projectId/archive` | `OWNER`/`ADMIN` | Archive or restore project (re-checks quota on restore) |
| `GET` | `/api/workspaces/:workspaceId/projects/:projectId/tasks` | Authorized | List/filter project tasks (`status`, `priority`, `assigneeId`, `search`) |
| `POST` | `/api/workspaces/:workspaceId/projects/:projectId/tasks` | Authorized | Create task (blocked on archived projects) |
| `GET` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | Authorized | Get task details |
| `PATCH` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | Authorized | Update task (RBAC enforced for `MEMBER`) |
| `DELETE` | `/api/workspaces/:workspaceId/projects/:projectId/tasks/:taskId` | Authorized | Delete task (`OWNER`/`ADMIN` or creator) |

---

## Important Notes & Known Limitations
- **Email delivery:** Both password reset emails and workspace invitation emails use `server/src/services/emailService.ts`, which logs links **only in `NODE_ENV=development`** (explicitly labeled as not sending real email). Configure SMTP / Resend before sending real emails in production.
- **Upcoming phases:** Socket.IO real-time collaboration & notifications arrive in **Phase 3**; Smart Workload Balancer, Blockers, Async Daily Standups, Task Dependencies, Deadline Alerts, and Decision Log in **Phase 4**; Billing/entitlement UI in **Phase 5**; Calendar, Analytics, and deployment hardening in **Phase 6**.
- **Security:** Never commit `.env` files or Atlas credentials. Run with `NODE_ENV=production` over HTTPS in production so `HttpOnly` cookies use `Secure`.
