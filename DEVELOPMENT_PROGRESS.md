# SyncZone Development Progress

Last updated: Phase 4 COMPLETE and verified (Milestones 1–5)

## Phase Roadmap
- [x] **Phase 1: Foundation** — Setup, MongoDB Atlas config, Auth, Onboarding, Design System, Landing Page, Dashboard Shell, Settings
- [x] **Phase 2: Core SaaS Functionality** — Member management, single-use hashed invitations, RBAC (`OWNER`/`ADMIN`/`MEMBER`), concurrency-safe quota locks, project edit/archive/restore, task CRUD, native HTML5 drag-and-drop Kanban board
- [x] **Phase 3: Live Sync & Alerts** — Socket.IO auth & rooms, live task/project/comment/activity/notification sync, multi-tab presence, task comments with `@email` mentions, persistent notifications, read-only activity feed, security hardening, and documentation
- [x] **Phase 4: Differentiating Features** — Task Dependencies (M1), Blocker Detection (M2), Smart Workload Balancer (M3), Async Daily Standups (M4), Team Decision Log & Deadline Risk Detection (M5)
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
- **Milestone 3 — Smart Workload Balancer:**
  - **Deterministic Scoring (`server/src/services/workloadService.ts`):** Excludes `DONE` tasks from active workload points while reporting `completedCount`. Scores active tasks using priority (`LOW=1`, `MEDIUM=2`, `HIGH=3`, `URGENT=4`), status (`TODO=0`, `IN_PROGRESS=+1`, `REVIEW=+0.5`), UTC deadline urgency (overdue `+2`, due ≤3 days `+1`), and open blockers (`+1.5` when ≥1 `OPEN` blocker). Classifies members as `OVERLOADED`, `BALANCED`, or `UNDERUTILIZED` with plain-language reasons.
  - **Recommendations & Confirmed Reassignment:** Suggests reassigning movable tasks from overloaded members to lower-load project teammates without auto-reassigning. Added `workloadValidators.ts`, `workloadController.ts`, and routes `GET /api/workspaces/:workspaceId/workload` and `POST /api/workspaces/:workspaceId/workload/reassign` (strict `OWNER`/`ADMIN`/`MEMBER` scoping, optimistic concurrency check on `assigneeId` + `status !== 'DONE'` + `expectedUpdatedAt` returning `409 REASSIGN_CONFLICT`, post-commit activity, notification, and `task:updated` emission).
  - **Frontend:** Added `WorkloadPage.tsx` at `/app/workload`, `Workload` nav link in `AppShell.tsx`, `workloadApi` in `endpoints.ts`, types in `types/index.ts`, formula disclosure, capacity bars, explicit confirmation modal, request-sequence protection, live event refresh, and workspace-switch reset.
  - **Tests:** Added `server/tests/workload.test.ts` (4 tests on single-node WiredTiger `MongoMemoryReplSet`) and `client/src/test/phase4-m3.test.tsx` (3 tests).
  - **Polish Pass (5 fixes):** Integrated `TaskDependency` incomplete-prerequisite awareness into recommendation sorting/reasons & UI badge; wrapped `applyWorkloadReassignment` (including `OWNER`/`ADMIN` `project.memberIds` `$addToSet`) inside `runSnapshotTransaction`; made `expectedUpdatedAt` mandatory in `reassignTaskSchema` & frontend client; scoped `projectFilter` to `workspaceId` synchronously on workspace switch; removed `email` from `MemberWorkloadDTO` / `MemberWorkload`.
- **Milestone 4 — Async Daily Standups:**
  - **Workspace Timezone:** Added `timezone` (default `'UTC'`) to `Workspace.ts` with built-in `Intl` IANA validator and local calendar date helper in `server/src/utils/timezone.ts`; `OWNER`/`ADMIN` configurable in `SettingsPage.tsx` and validated on backend.
  - **Model & Concurrency:** Added `StandupUpdate.ts` with `standupDate` (`YYYY-MM-DD`), immutable `timezone` snapshot, unique index `{ workspaceId: 1, userId: 1, standupDate: 1 }` preventing duplicates even concurrently (`409 STANDUP_ALREADY_SUBMITTED`), and lookup index `{ workspaceId: 1, standupDate: -1, createdAt: -1 }`.
  - **API & Security:** Added `standupValidators.ts`, `standupService.ts`, `standupController.ts`, and routes under `/api/workspaces/:workspaceId/standups` (`GET`, `GET /history`, `POST`, `PATCH /:standupId`). Strictly enforces author-only editing (`403 STANDUP_EDIT_FORBIDDEN` even for `OWNER`/`ADMIN`) and today-only edits (`409 STANDUP_NOT_EDITABLE`). Omits `email` from standup DTOs, renders deleted users as `Deleted user`, and cleans up solo-workspace standups on account deletion while preserving shared history.
  - **Notifications & Live Sync:** Added `STANDUP_SUBMITTED` notification (deduped via `dedupeKey`, excludes submitter) and `standup:submitted` / `standup:updated` Socket.IO events targeting `workspace:{workspaceId}`.
  - **Frontend:** Added `StandupsPage.tsx` at `/app/standups`, `Standups` nav link in `AppShell.tsx`, `standupApi` in `endpoints.ts`, timezone selector in `SettingsPage.tsx`, missing-members display, history pagination, stale-event protection, and synchronous workspace-switch date reset.
  - **Tests:** Added `server/tests/standups.test.ts` (3 tests) and `client/src/test/phase4-m4.test.tsx` (2 tests).
- **Milestone 5 — Team Decision Log & Deadline Risk Detection:**
  - **Team Decision Log (`Decision.ts`, `decisionService.ts`):** Workspace-level or project-scoped decisions with `ACTIVE`/`SUPERSEDED` status, immutable `revisions[]` history preserving every previous version (editor + timestamp + version), `OWNER`/`ADMIN` edit any, `MEMBER` create workspace-level/assigned-project & edit own only (`403 DECISION_EDIT_FORBIDDEN`). Atomic transactional updates via `runSnapshotTransaction` with mandatory `expectedVersion` (`409 DECISION_VERSION_CONFLICT`). `DECISION_RECORDED` notifications (deduped, excludes actor), authorized `decision:created`/`decision:updated` Socket.IO emissions, `Deleted user` fallback, and solo-workspace cleanup on account deletion.
  - **Deadline Risk Detection (`riskService.ts`):** Deterministic, workspace-timezone-aware engine reusing M4's `getLocalDateKey`. Excludes `DONE` tasks and `ARCHIVED` projects. Scores overdue (`+4`), due today (`+3`), due ≤3 days (`+2`), open blockers (`+2.5`), incomplete prerequisites (`+1.5`), urgent (`+2`)/high (`+1`), and `TODO` in due window (`+0.5`) into `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` with plain-language reasons. Zero auto-mutation. Idempotent `POST /risks/notify` sends `DEADLINE_RISK` alerts deduplicated per task/level/day/recipient and emits `risk:updated`.
  - **Frontend:** Added `DecisionsPage.tsx` (`/app/decisions`) and `RisksPage.tsx` (`/app/risks`), nav links in `AppShell.tsx`, `decisionApi` & `riskApi` in `endpoints.ts`, and socket subscriptions in `SocketContext.tsx`.
  - **Tests:** Added `server/tests/m5.test.ts` (3 tests on single-node WiredTiger `MongoMemoryReplSet`) and `client/src/test/phase4-m5.test.tsx` (2 tests).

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
- **Backend tests (`npm --prefix server run test`):** **11 test files passed, 57/57 tests passed** (`8.68s`)
  - `tests/auth.test.ts` (9/9)
  - `tests/workspace.test.ts` (2/2)
  - `tests/team.test.ts` (7/7)
  - `tests/tasks.test.ts` (4/4)
  - `tests/comments.test.ts` (4/4)
  - `tests/realtime.test.ts` (5/5)
  - `tests/dependencies.test.ts` (10/10)
  - `tests/blockers.test.ts` (6/6)
  - `tests/workload.test.ts` (4/4)
  - `tests/standups.test.ts` (3/3)
  - `tests/m5.test.ts` (3/3)
- **Frontend typecheck (`npm --prefix client run typecheck`):** **PASS** (0 errors)
- **Frontend build (`npm --prefix client run build`):** **PASS** (`5.72s`, HTML 0.93 kB, CSS 46.40 kB / 8.28 kB gzip, JS 550.18 kB / 151.05 kB gzip)
- **Frontend tests (`npm --prefix client run test`):** **10 test files passed, 33/33 tests passed** (`5.87s`)
  - `src/test/app.test.tsx` (3/3)
  - `src/test/phase2.test.tsx` (4/4)
  - `src/test/phase3-m4.test.tsx` (5/5)
  - `src/test/phase3-m5.test.tsx` (4/4)
  - `src/test/phase3-m6.test.tsx` (2/2)
  - `src/test/phase4-m1.test.tsx` (3/3)
  - `src/test/phase4-m2.test.tsx` (5/5)
  - `src/test/phase4-m3.test.tsx` (3/3)
  - `src/test/phase4-m4.test.tsx` (2/2)
  - `src/test/phase4-m5.test.tsx` (2/2)

## Known Limitations & Remaining Manual Steps
- **Replica set required for M1, M2 & M3 transactions:** `withProjectDependencyTransaction`, the `createBlocker` / `DONE` guard, and `applyWorkloadReassignment` (`runSnapshotTransaction`) require a MongoDB replica set (including MongoDB Atlas M0+). Standalone MongoDB deployments fail fast with `503 TRANSACTIONS_UNSUPPORTED` rather than falling back to an unsafe lock. `deleteProjectTask` remains non-transactional so unrelated test suites stay on standalone `MongoMemoryServer`.
- **Manual testing against live MongoDB Atlas** (including Phase 3 two-tab walkthrough, Phase 4 M1 task dependency checks, and Phase 4 M2 blocker detection checks) has not been executed automatically and remains for manual verification.
- **Email delivery:** Password reset and invitation links use the dev console logger (`server/src/services/emailService.ts`); configure SMTP / Resend before production use.
- **Single-instance presence:** `presenceStore.ts` is in-memory; multi-instance production deployments require a Redis adapter/store.
- **Notification list window:** Bell dropdown fetches the 20 latest notifications (`limit=20`); full paginated notification history page is deferred.
- **Project activity scope:** Tracks project, task, comment, dependency, and blocker events; workspace-level membership/invitation events are not logged in `ActivityLog` yet.
- **Resolved blockers are immutable:** Reopening a resolved blocker is intentionally disallowed; recurring impediments require reporting a new blocker record.
- **Workload deadline timezone & chunk size:** Workload overdue/due-soon checks remain on UTC calendar days (`Standups` and `Deadline Risks` use the configured workspace IANA timezone). Vite reports a non-blocking >500 kB JS bundle notice (`550.18 kB` minified / `151.05 kB` gzip); route-level code splitting is recommended in Phase 6.
- **Standup history missing members:** `missingMembers` reflects current `WorkspaceMember` records without an entry on the queried date (historical membership rosters are not snapshotted).
- **Risk alerts trigger:** `POST /api/workspaces/:workspaceId/risks/notify` is triggered on demand (no background cron scheduler yet), deduplicated per task/level/day/recipient.

## Next Step
- **Phase 5 — Monetization & SaaS Architecture:** Pricing page enhancements, entitlement service, usage dashboards, demo-mode billing adapter, and Stripe/Razorpay webhook boundary.
