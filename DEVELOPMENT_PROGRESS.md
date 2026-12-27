# SyncZone Development Progress

Last updated: Phase 4 Milestone 2 complete and verified (Task Dependencies & Blocker Detection)

## Phase Roadmap
- [x] **Phase 1: Foundation** — Setup, MongoDB Atlas config, Auth, Onboarding, Design System, Landing Page, Dashboard Shell, Settings
- [x] **Phase 2: Core SaaS Functionality** — Member management, single-use hashed invitations, RBAC (`OWNER`/`ADMIN`/`MEMBER`), concurrency-safe quota locks, project edit/archive/restore, task CRUD, native HTML5 drag-and-drop Kanban board
- [x] **Phase 3: Live Sync & Alerts** — Socket.IO auth & rooms, live task/project/comment/activity/notification sync, multi-tab presence, task comments with `@email` mentions, persistent notifications, read-only activity feed, security hardening, and documentation
- [ ] **Phase 4: Differentiating Features** — Task Dependencies (M1 complete) & Blocker Detection (M2 complete); remaining: Smart Workload Balancer, Deadline Risk Alerts, Async Daily Standups, Team Decision Log
- [ ] **Phase 5: Monetization & SaaS Architecture** — Full entitlement service, usage dashboards, demo-mode billing adapter, provider boundary for Stripe/Razorpay webhooks
- [ ] **Phase 6: Quality & Launch Readiness** — Calendar, Analytics (`recharts`), security audit, expanded test coverage, deployment configs & docs

## Phase 4 Completed Milestones
- **Milestone 1 — Task Dependencies:**
  - **Model & Indexes:** Added `server/src/models/TaskDependency.ts` (`workspaceId`, `projectId`, `taskId`, `dependsOnTaskId`, `createdBy`, `createdAt`) with unique index `{ workspaceId: 1, taskId: 1, dependsOnTaskId: 1 }` and lookup indexes `{ workspaceId: 1, projectId: 1, taskId: 1 }` and `{ workspaceId: 1, projectId: 1, dependsOnTaskId: 1 }`.
  - **Project-Level Transaction Serialization:** Replaced the lease lock with `withProjectDependencyTransaction` in `server/src/utils/dependencyLock.ts` and a hidden `dependencyGraphVersion` counter (`select: false`) on `server/src/models/Project.ts`. Runs inside a MongoDB multi-document transaction (`readConcern: 'snapshot'`, `writeConcern: 'majority'`) whose first write increments `dependencyGraphVersion` while requiring `status: 'ACTIVE'`, eliminating the lease-expiry TOCTOU race. Handles `TransientTransactionError`/`WriteConflict` (code 112) retries, `UnknownTransactionCommitResult` commit retries, safe rollback/cleanup, and fails fast with `503 TRANSACTIONS_UNSUPPORTED` on standalone MongoDB (code 20).
  - **API & Services:** Added `dependencyValidators.ts`, `dependencyService.ts` (iterative DFS `wouldCreateCycle`, task existence checked via one query on the transaction session, self-dependency / duplicate / cross-project / cross-workspace rejection, post-commit `DEPENDENCY_ADDED` / `DEPENDENCY_REMOVED` activity logging and `dependency:updated` Socket.IO emission), `dependencyController.ts`, and mounted `GET`/`POST`/`DELETE` routes in `server/src/routes/workspaceRoutes.ts`.
  - **Task Transition Guard & Cleanup:** Updated `server/src/services/taskService.ts` to block transitions to `IN_PROGRESS`, `REVIEW`, and `DONE` with HTTP `409 DEPENDENCY_BLOCKED` (`{ blockingTasks }`) when incomplete prerequisites exist (leaving `TODO` allowed), and to delete incident dependency edges on task deletion. Updated `server/src/services/authService.ts` (`deleteUserAccount`) to remove `TaskDependency` edges only for deleted solo workspaces while preserving shared-workspace edges.
  - **Frontend:** Added `TaskDependenciesSection.tsx` inside a `Comments` / `Dependencies` tab switcher in `TaskCommentsModal.tsx`, wired `dependencyApi` in `endpoints.ts`, added `dependency:updated` to `SocketContext.tsx`, and passed `projectTasks` from `ProjectBoardPage.tsx`.
  - **Tests:** Added `server/tests/dependencies.test.ts` (10 tests on single-node WiredTiger `MongoMemoryReplSet`) and `client/src/test/phase4-m1.test.tsx` (3 tests).
- **Milestone 2 — Blocker Detection:**
  - **Model & Indexes:** Added `server/src/models/Blocker.ts` (`workspaceId`, `projectId`, `taskId`, `reason`, `severity`, `status`, `reportedBy`, `resolvedBy`, `resolvedAt`, `resolutionNote`, timestamps) with indexes for project, task, and workspace queries. Resolved blockers are immutable.
  - **API & Services:** Added `blockerValidators.ts`, `blockerService.ts` (workspace/project/task listings, create, edit open blocker, atomic `OPEN` → `RESOLVED` transition via `findOneAndUpdate`, `durationMs` computation, `Deleted user` fallback), `blockerController.ts`, and mounted 6 endpoints in `server/src/routes/workspaceRoutes.ts`.
  - **Task Guard & Cleanup:** Updated `server/src/services/taskService.ts` to attach `openBlockerCount` via `Blocker.aggregate`/`countDocuments`, block transitions to `DONE` with HTTP `409 TASK_BLOCKED` (`{ openBlockers }`) while allowing `TODO`/`IN_PROGRESS`/`REVIEW` (preserving M1 `DEPENDENCY_BLOCKED` checks), and delete blockers on task deletion. Updated `authService.deleteUserAccount` to clean up solo-workspace blockers while preserving shared-workspace resolution history.
  - **Activity, Notifications & Live Sync:** Extended `ActivityLog` (`BLOCKER_REPORTED`, `BLOCKER_UPDATED`, `BLOCKER_RESOLVED`, `'BLOCKER'`), `Notification` (`BLOCKER_REPORTED`, `BLOCKER_RESOLVED` with `TYPE_PRIORITY` and `dedupeKey`), and `emitter.ts` (`blocker:created`, `blocker:updated`, `blocker:resolved` delivered exclusively to authorized users' personal rooms).
  - **Frontend:** Added `TaskBlockersSection.tsx` (new `Blockers` tab in `TaskCommentsModal.tsx`), workspace-wide `BlockersPage.tsx` at `/app/blockers`, `Blockers` nav link in `AppShell.tsx`, `Blocked (N)` card badge + `Blocked only` filter + live count updates on `ProjectBoardPage.tsx`, `blockerApi` in `endpoints.ts`, and socket subscriptions in `SocketContext.tsx`.
  - **Tests:** Added `server/tests/blockers.test.ts` (6 tests on single-node WiredTiger `MongoMemoryReplSet`) and `client/src/test/phase4-m2.test.tsx` (5 tests).
  - **Hardening Follow-Up (3 fixes before commit):**
    - Serialized `createBlocker` against `updateProjectTask(..., { status: 'DONE' })` inside a snapshot-isolated MongoDB transaction (`runSnapshotTransaction` + hidden `Task.blockerVersion` field with `select: false`); `createBlocker` rejects `DONE` tasks with `409 TASK_ALREADY_DONE`, guaranteeing zero committed `DONE` + `OPEN blocker` states. `server/tests/blockers.test.ts` runs on single-node WiredTiger `MongoMemoryReplSet`.
    - Added out-of-order Socket.IO protection in `TaskBlockersSection.tsx` (`RESOLVED` cannot be reverted to `OPEN`, older `updatedAt` ignored) and `ProjectBoardPage.tsx` (per-task `blockerEventTsRef` ignoring older `occurredAt`, cleared on authoritative REST reload).
    - Added `taskCreatedBy` to `BlockerDTO` / `BlockerItem` so `BlockersPage.tsx` shows the Resolve button to task creators, matching backend authorization.

## Phase 3 Completed Milestones
- **Milestone 1 — Dependencies & Models:** Installed `socket.io` (server) & `socket.io-client` (client); added `TaskComment`, `Notification` (partial unique `dedupeKey` index, `select: false`), `ActivityLog` (immutable), `collabValidators.ts`, and safe `authService.deleteUserAccount` cleanup preserving shared-workspace history.
- **Milestone 2 — REST Services & Routes:** Added `activityService`, `notificationService`, `commentService`, controllers, routes, `validateQuery` middleware, task/project service integrations (strictly after DB writes), `Deleted user` fallback, metadata sanitization, and `server/tests/comments.test.ts`.
- **Milestone 3 — Socket.IO Server & Presence:** Added `presenceStore.ts`, `emitter.ts` (typed envelopes, no-op when uninitialized, room eviction helpers), and `socket/index.ts` (cookie JWT + `tokenVersion` handshake auth, Zod payload checks, authorized workspace/project rooms). Added `socket.io-client` devDependency to `server/` and `server/tests/realtime.test.ts`.
- **Milestone 4 — Frontend Socket & Notifications:** Added Vite `/socket.io` WS proxy, `SocketContext` (StrictMode-safe lifecycle, reconnect rejoin, 200-entry `eventId` deduplication, envelope validation), `NotificationBell` (unread badge, mark one/all read, retry/empty states, reconnect REST sync), and integrated into `App.tsx` and `AppShell.tsx`. Added `client/src/test/phase3-m4.test.tsx`.
- **Milestone 5 — Frontend Live Board, Comments, Activity & Presence:** Extended `SocketContext` with `onlineUserIds` & `joinProject`; built `TaskCommentsModal` and `ProjectActivityPanel`; wired live task/project sync, comments, activity, and online count into `ProjectBoardPage`; added online/offline indicators to `TeamPage`. Added `client/src/test/phase3-m5.test.tsx`.
- **Milestone 6 — Final Verification & Documentation:**
  - Wired `DashboardPage` to `project:created` / `project:updated` (deduped, archive/restore live updates, removes card immediately if `MEMBER` loses access, live active project metric, reconnect REST reconciliation).
  - Updated `AppShell` status indicator to `Phase 3 Active`.
  - **Security fix found during review:** Added `disconnectUserSockets` in `server/src/socket/emitter.ts` and called it from `authService.deleteUserAccount` so a deleted user's active sockets disconnect immediately instead of continuing to receive room broadcasts.
  - Added `client/src/test/phase3-m6.test.tsx` and an account-deletion socket disconnect test in `server/tests/realtime.test.ts`.
  - Updated `README.md` with full Phase 3 architecture, event catalog, env/deployment guide, and manual two-tab testing checklist.

## Verified Automated Test & Build Results
- **Backend typecheck (`npm --prefix server run typecheck`):** **PASS** (0 errors)
- **Backend build (`npm --prefix server run build`):** **PASS**
- **Backend tests (`npm --prefix server run test`):** **8 test files passed, 47/47 tests passed** (`7.51s`)
  - `tests/auth.test.ts` (9/9)
  - `tests/workspace.test.ts` (2/2)
  - `tests/team.test.ts` (7/7)
  - `tests/tasks.test.ts` (4/4)
  - `tests/comments.test.ts` (4/4)
  - `tests/realtime.test.ts` (5/5)
  - `tests/dependencies.test.ts` (10/10)
  - `tests/blockers.test.ts` (6/6)
- **Frontend typecheck (`npm --prefix client run typecheck`):** **PASS** (0 errors)
- **Frontend build (`npm --prefix client run build`):** **PASS** (`4.37s`, HTML 0.93 kB, CSS 44.49 kB / 8.05 kB gzip, JS 496.50 kB / 140.38 kB gzip)
- **Frontend tests (`npm --prefix client run test`):** **7 test files passed, 26/26 tests passed** (`5.94s`)
  - `src/test/app.test.tsx` (3/3)
  - `src/test/phase2.test.tsx` (4/4)
  - `src/test/phase3-m4.test.tsx` (5/5)
  - `src/test/phase3-m5.test.tsx` (4/4)
  - `src/test/phase3-m6.test.tsx` (2/2)
  - `src/test/phase4-m1.test.tsx` (3/3)
  - `src/test/phase4-m2.test.tsx` (5/5)

## Known Limitations & Remaining Manual Steps
- **Replica set required for M1 & M2 transactions:** `withProjectDependencyTransaction` and the `createBlocker` / `DONE` transaction (`runSnapshotTransaction`) guarantee consistency on MongoDB replica sets (including MongoDB Atlas M0+). Standalone MongoDB deployments fail fast with `503 TRANSACTIONS_UNSUPPORTED` rather than falling back to an unsafe lock. `deleteProjectTask` remains non-transactional so unrelated test suites stay on standalone `MongoMemoryServer` (deleting a task only removes edges/blockers and cannot create cycles or violate the `DONE` + `OPEN blocker` invariant).
- **Manual testing against live MongoDB Atlas** (including Phase 3 two-tab walkthrough, Phase 4 M1 task dependency checks, and Phase 4 M2 blocker detection checks) has not been executed automatically and remains for manual verification.
- **Email delivery:** Password reset and invitation links use the dev console logger (`server/src/services/emailService.ts`); configure SMTP / Resend before production use.
- **Single-instance presence:** `presenceStore.ts` is in-memory; multi-instance production deployments require a Redis adapter/store.
- **Notification list window:** Bell dropdown fetches the 20 latest notifications (`limit=20`); full paginated notification history page is deferred.
- **Project activity scope:** Tracks project, task, comment, dependency, and blocker events; workspace-level membership/invitation events are not logged in `ActivityLog` yet.
- **Resolved blockers are immutable:** Reopening a resolved blocker is intentionally disallowed; recurring impediments require reporting a new blocker record.

## Next Step
- **Phase 4 — Remaining Milestones:** Smart Workload Balancer (with `Workspace.timezone`), Deadline Risk Alerts, Async Daily Standups, and Team Decision Log.
