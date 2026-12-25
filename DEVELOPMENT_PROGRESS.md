# SyncZone Development Progress

Last updated: Phase 2 complete and verified

## Phase Roadmap
- [x] **Phase 1: Foundation** — Project setup, MongoDB Atlas configuration, Auth, Onboarding, Design System, Public Landing Page, Dashboard Shell, Profile/Workspace Settings, and Tests
- [x] **Phase 2: Core SaaS Functionality** — Member management, single-use hashed email invitations, role enforcement (`OWNER`/`ADMIN`/`MEMBER`), concurrency-safe quota locks, project edit/archive/restore, task CRUD, and responsive native HTML5 drag-and-drop Kanban board
- [ ] **Phase 3: Real-Time Collaboration** — Socket.IO rooms, auth verification, live task/comment sync, presence, typing/editing indicators, notification center
- [ ] **Phase 4: Differentiating Features** — Smart Workload Balancer, Blocker Detection, Async Daily Standups, Task Dependencies, Deadline Risk Alerts, Team Decision Log
- [ ] **Phase 5: Monetization & SaaS Architecture** — Full entitlement service, usage dashboards, demo-mode billing adapter, provider boundary for Stripe/Razorpay webhooks
- [ ] **Phase 6: Quality & Launch Readiness** — Calendar, Analytics (`recharts`), security audit, expanded test coverage, deployment configs & docs

## Phase 1 Completed Features
- Root workspace scripts (`package.json`), `.gitignore`, `.env.example`, `README.md`
- Backend Auth API (`register`, `login`, `logout`, `me`, `profile`, `change-password`, `forgot-password`, `reset-password`, `onboarding/complete`, `delete account`) with `HttpOnly` JWT cookies & `tokenVersion` revocation
- Frontend design system, public Landing Page, Auth pages, Onboarding wizard, `AppShell`, and `SettingsPage`

## Phase 2 Completed Features
- **Models & Safeguards:**
  - `Invitation` model with SHA-256 `tokenHash` (`select: false`), 7-day expiry, single-use status transitions, and partial unique index preventing duplicate `PENDING` invites per `(workspaceId, email)`
  - `Task` model (`TODO`/`IN_PROGRESS`/`REVIEW`/`DONE`, `LOW`/`MEDIUM`/`HIGH`/`URGENT`, `assigneeId`, `dueDate`, `createdBy`, `position`, compound indexes)
  - Concurrency-safe atomic MongoDB lease helper (`server/src/utils/quotaLock.ts`) on `Subscription` and `User` so simultaneous requests cannot exceed workspace, member, or active-project quotas
  - Updated `authService.deleteUserAccount` to clean up `Task` and `Invitation` records for deleted solo workspaces and unassign tasks elsewhere
- **Backend API:**
  - Workspace member list, role updates (`OWNER` only; blocks modifying/assigning `OWNER`), member removal (unassigns tasks & removes project access; blocks removing `OWNER` or `ADMIN` removing `ADMIN`)
  - Invitation create (atomic seat quota check; `ADMIN` can only invite `MEMBER`; `devInviteUrl` returned and logged **only in `development`**, never in `production`), list with computed `EXPIRED` status, revoke, safe public preview, and atomic single-use email-matched accept
  - Project detail with real task counts, project edit (details, dates, member assignment), and archive/restore (re-checks active project limit on restore)
  - Task CRUD (`GET` with `status`/`priority`/`assigneeId`/`search` filters, `POST`, `GET /:taskId`, `PATCH`, `DELETE`) with strict workspace + project scoping, `MEMBER` authorization checks, and archived-project write protection
- **Frontend:**
  - `TeamPage` (`/app/team`): member table, seat quota bar, role dropdown (`OWNER`), member removal confirmation, Invite Member modal with dev-only copyable link, and invitation status table with revoke
  - `AcceptInvitePage` (`/invitations/accept`): public invite preview, auth redirect with `returnTo` support in `LoginPage`/`RegisterPage`, email-mismatch warning, and expired/revoked/accepted handling
  - Updated `DashboardPage`: Active/Archived toggle, Edit Project modal with member assignment, Archive/Restore confirmation dialogs, project links to Kanban board, and Team shortcut
  - `ProjectBoardPage` (`/app/projects/:projectId`): 4-column responsive Kanban board (`To Do`, `In Progress`, `Review`, `Done`) using **native HTML5 Drag and Drop** plus accessible quick-status selector, assignee/priority/search filters, overdue highlighting, optimistic move with rollback on API failure, and Create/Edit/Delete Task modal
  - Updated `AppShell` navigation (`Overview`, `Team`, `Settings`)
  - Fixed `useCallback` dependencies in `DashboardPage`, `TeamPage`, and `ProjectBoardPage` to use primitive workspace IDs instead of object references

## Incomplete / Manual Configuration Required
- **Real email sending:** Outbound SMTP/email API is intentionally not configured yet. Password reset and invitation links log to the console only when `NODE_ENV=development` (and never in production).
- **Live MongoDB Atlas verification:** Tests run against `mongodb-memory-server`. Manual end-to-end verification in a browser against your live Atlas cluster (`server/.env`) is still needed.
- **Not included in Phase 2 (by design):** Ownership transfer UI, permanent project deletion, task comments/attachments, Socket.IO real-time updates (Phase 3), and billing checkout (Phase 5).

## Verified Test & Build Results
- **Server typecheck & build:** `tsc -p tsconfig.json --noEmit` & `tsc -p tsconfig.json` — **PASS** (0 errors)
- **Server integration tests (`npm --prefix server run test`):** Vitest + Supertest + `mongodb-memory-server` — **4 test files passed, 18/18 tests passed** (`3.91s`)
  - `tests/auth.test.ts` (9 tests) — **PASS**
  - `tests/workspace.test.ts` (2 tests) — **PASS**
  - `tests/team.test.ts` (4 tests, incl. single-use/wrong-email/expired/revoked invites, RBAC/escalation, concurrent 8-invite quota test, and production log/response secret check) — **PASS**
  - `tests/tasks.test.ts` (3 tests, incl. concurrent 6-project quota test, archive/restore limit check, task CRUD/filters, `MEMBER` project scoping, cross-workspace isolation, invalid IDs) — **PASS**
- **Client typecheck & production build:** `tsc -b --noEmit` & `vite build` — **PASS** (`3.12s`, `dist/index.html` 0.93 kB, CSS 40.71 kB, JS 397.79 kB / 114.07 kB gzip)
- **Client tests (`npm --prefix client run test`):** Vitest + React Testing Library — **2 test files passed, 7/7 tests passed** (`3.92s`)
  - `src/test/app.test.tsx` (3 tests) — **PASS**
  - `src/test/phase2.test.tsx` (4 tests: Kanban columns/empty states/filters, quick-status selector & drag-and-drop move, TeamPage OWNER vs MEMBER controls) — **PASS**

## Next Implementation Steps (Phase 3)
1. Install `socket.io` (server) and `socket.io-client` (client).
2. Add authenticated Socket.IO handshake verifying `HttpOnly` JWT cookie and authorized workspace/project rooms.
3. Implement real-time task create/update/delete/status sync across open clients with reconnection handling.
4. Add `TaskComment` model, REST API, and real-time comments inside task details.
5. Add live team presence indicators and persistent in-app `Notification` center.
