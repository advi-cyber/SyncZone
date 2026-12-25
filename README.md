# SyncZone

> **Keep your team aligned. Keep your work moving.**

SyncZone is a production-minded, monetization-ready SaaS team collaboration and project management platform built with React, TypeScript, Tailwind CSS, Node.js, Express, and MongoDB Atlas.

It focuses on three problems small teams hit every day:
1. **Uneven workload distribution**
2. **Communication gaps and unnecessary meetings**
3. **Delayed projects caused by unnoticed blockers and dependencies**

---

## Current Status: Phase 1 (Foundation)

See [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md) for the live checklist of completed work, remaining phases, known limitations, and test results.

### What works in Phase 1
- **Backend API (`server/`):** Express + TypeScript + Mongoose connected via `MONGO_URI`, Zod environment & request validation, Helmet, restricted CORS, rate limiting, centralized error handling, graceful shutdown, and `/api/health`.
- **Authentication & User Management:** Registration, login, logout, `bcrypt` password hashing, `HttpOnly` JWT cookies, token-version revocation on password change/reset, profile updates, forgot/reset password flow (dev console email abstraction), and password-confirmed account deletion with workspace safety checks.
- **Multi-Tenant Foundation:** Real persisted `Workspace`, `WorkspaceMember`, `Project`, and `Subscription` (`FREE` plan default) models with strict backend workspace isolation and role-based access middleware (`OWNER`, `ADMIN`, `MEMBER`).
- **Frontend (`client/`):** Reusable UI design system, public marketing Landing Page (all 9 sections + live `/api/plans` integration), Auth pages, persisted Onboarding wizard, protected Dashboard Shell (collapsible sidebar, workspace switcher, project search filter, profile menu, notification popover), Projects overview with Create Project modal, and Account & Workspace Settings.
- **Testing:** Backend integration tests using Vitest + Supertest + `mongodb-memory-server`, and frontend component tests using Vitest + React Testing Library.

---

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router v7, Lucide React, Zod
- **Backend:** Node.js, Express 4, TypeScript, MongoDB Atlas, Mongoose 8, JWT, `bcryptjs`, Zod
- **Security:** Helmet, origin-restricted CORS with credentials, `express-rate-limit`, `HttpOnly` cookies, server-side RBAC
- **Testing:** Vitest, Supertest, `mongodb-memory-server`, React Testing Library

---

## Project Structure

```text
synczone/
├── client/                  # React + Vite + TypeScript frontend
│   └── src/
│       ├── components/      # ui/, layout/, auth/
│       ├── context/         # AuthContext, ToastContext
│       ├── pages/           # LandingPage, auth/, onboarding/, app/
│       ├── services/        # Typed API client & endpoint modules
│       ├── types/           # Frontend TypeScript types
│       └── test/            # Vitest + RTL tests
├── server/                  # Express + TypeScript + MongoDB backend
│   ├── src/
│   │   ├── config/          # env validation, MongoDB connection, plans config
│   │   ├── controllers/     # HTTP controllers
│   │   ├── middleware/      # auth, RBAC, validation, rate limit, error handler
│   │   ├── models/          # User, Workspace, WorkspaceMember, Project, Subscription
│   │   ├── routes/          # health, plans, auth, workspaces
│   │   ├── services/        # Business logic & email abstraction
│   │   ├── utils/           # AppError, asyncHandler, tokens, response helpers
│   │   ├── validators/      # Zod schemas
│   │   ├── app.ts           # Express app factory (used by server.ts & tests)
│   │   └── server.ts        # Startup, DB connect, graceful shutdown
│   └── tests/               # Supertest + mongodb-memory-server integration tests
├── .env.example             # Overview of env vars
├── .gitignore
├── DEVELOPMENT_PROGRESS.md
└── package.json             # Convenience scripts
```

---

## Local Setup Instructions

### Prerequisites
- Node.js **20+** (verified on Node `v26.15.0`)
- npm **10+**
- A free **MongoDB Atlas** cluster (M0)

### 1. Install dependencies
```bash
npm run install:all
```
Or individually:
```bash
npm --prefix server install
npm --prefix client install
```

### 2. Configure MongoDB Atlas (Free Cluster)
1. Sign in at [MongoDB Atlas](https://www.mongodb.com/atlas) and create a free **M0** cluster.
2. Under **Database Access**, create a database user with read/write privileges.
3. Under **Network Access**, add your current IP address (or temporary dev IP).
4. Click **Connect → Drivers** and copy the `mongodb+srv://...` connection string, adding `/synczone` before the `?` query string.

### 3. Configure environment variables
Copy the example files (never commit `.env` files):

```bash
# Windows PowerShell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

Generate a strong `JWT_SECRET` (at least 32 characters):
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Fill in `server/.env`:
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

`client/.env` defaults work out of the box with Vite's dev proxy (keeping `HttpOnly` cookies same-origin on `http://localhost:5173`):
```env
VITE_API_URL=/api
VITE_DEV_API_PROXY=http://localhost:5000
```

### 4. Start backend and frontend (two terminals)
Terminal 1 — Backend API:
```bash
npm run dev:server
```
Runs at `http://localhost:5000` (health check: `http://localhost:5000/api/health`).

Terminal 2 — Frontend app:
```bash
npm run dev:client
```
Runs at `http://localhost:5173`.

---

## Testing & Production Builds

```bash
# Run all tests (server + client)
npm test

# Run individually
npm run test:server
npm run test:client

# Type-check both apps
npm run typecheck

# Production build (server tsc + client vite build)
npm run build
```

---

## Phase 1 API Endpoints

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/api/health` | Public | Server & MongoDB connection health check |
| `GET` | `/api/plans` | Public | Subscription plan catalog from `config/plans.ts` |
| `POST` | `/api/auth/register` | Public | Create user account & set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/login` | Public | Sign in & set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/logout` | Public | Clear session cookie |
| `POST` | `/api/auth/forgot-password` | Public | Generate hashed reset token (console link in dev) |
| `POST` | `/api/auth/reset-password` | Public | Reset password & revoke prior sessions |
| `GET` | `/api/auth/me` | Required | Current user + authorized workspace summaries |
| `PATCH` | `/api/auth/profile` | Required | Update name and job title |
| `PATCH` | `/api/auth/change-password` | Required | Change password & revoke other sessions |
| `POST` | `/api/auth/onboarding/complete` | Required | Mark onboarding complete |
| `DELETE` | `/api/auth/account` | Required | Delete account (password required; solo workspace cleanup) |
| `GET` | `/api/workspaces` | Required | List user's workspaces |
| `POST` | `/api/workspaces` | Required | Create workspace (`OWNER` + default `FREE` subscription) |
| `PATCH` | `/api/workspaces/active` | Required | Switch active workspace (membership verified) |
| `PATCH` | `/api/workspaces/:workspaceId` | `OWNER`/`ADMIN` | Update workspace name/description |
| `GET` | `/api/workspaces/:workspaceId/projects` | Member | List workspace projects |
| `POST` | `/api/workspaces/:workspaceId/projects` | `OWNER`/`ADMIN` | Create project (enforces plan project limit) |

---

## Important Notes & Known Limitations (Phase 1)
- **Password reset emails:** Uses a development console logger inside `server/src/services/emailService.ts` so no paid email API is required. Configure SMTP / Resend before sending real emails in production.
- **Upcoming phases:** Team invitations, full member role management, task CRUD, and Kanban board arrive in **Phase 2**. Socket.IO real-time collaboration & notifications arrive in **Phase 3**. Workload Balancer, Blockers, Standups, Dependencies, Deadline Alerts, and Decision Log arrive in **Phase 4**. Full subscription billing/demo-mode adapter arrives in **Phase 5**. Analytics, calendar, and deployment hardening arrive in **Phase 6**.
- **Security:** Never commit `.env` files or MongoDB Atlas credentials. Always use `NODE_ENV=production` with HTTPS in production so auth cookies use `Secure`.
