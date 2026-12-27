import http from 'http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { ActivityLog } from '../src/models/ActivityLog';
import { Blocker } from '../src/models/Blocker';
import { Invitation } from '../src/models/Invitation';
import { Notification } from '../src/models/Notification';
import { Project } from '../src/models/Project';
import { Task } from '../src/models/Task';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let replSet: MongoMemoryReplSet;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-blockers';

beforeAll(async () => {
  // Single-node WiredTiger replica set so tests exercise real MongoDB snapshot
  // transactions and WriteConflict serialization between createBlocker and DONE.
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replSet.getUri();
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.CLIENT_URL = 'http://localhost:5173';
  process.env.BCRYPT_SALT_ROUNDS = '4';
  process.env.COOKIE_NAME = 'synczone_token';
  resetEnvCache();

  await connectDatabase(process.env.MONGO_URI);
  await Promise.all([Project.init(), Task.init(), Blocker.init()]);
  app = createApp();
  httpServer = http.createServer(app);
  initSocketServer(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
}, 30000);

afterEach(async () => {
  clearAllPresence();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
  await closeSocketServer();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await disconnectDatabase();
  await replSet.stop();
});

async function registerAgent(name: string, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name,
    email,
    password: 'Password123',
  });
  const rawCookie = (res.headers['set-cookie'] as string[])[0].split(';')[0];
  return {
    agent,
    cookie: rawCookie,
    user: res.body.data.user as { id: string; name: string; email: string },
  };
}

async function joinWorkspace(
  workspaceId: string,
  ownerId: string,
  email: string,
  agent: ReturnType<typeof request.agent>,
  role: 'ADMIN' | 'MEMBER' = 'MEMBER'
) {
  const rawToken = generateSecureToken();
  await Invitation.create({
    workspaceId,
    email: email.toLowerCase(),
    role,
    tokenHash: hashToken(rawToken),
    status: 'PENDING',
    invitedBy: ownerId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  await agent.post('/api/invitations/accept').send({ token: rawToken });
}

async function createTask(
  agent: ReturnType<typeof request.agent>,
  workspaceId: string,
  projectId: string,
  title: string,
  extra: Record<string, unknown> = {}
) {
  const res = await agent
    .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
    .send({ title, ...extra });
  expect(res.status).toBe(201);
  return res.body.data.task as { id: string; title: string; status: string; openBlockerCount: number };
}

function connectSocket(cookie: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      autoConnect: true,
      reconnection: false,
      extraHeaders: { Cookie: cookie },
    });
    const onConnect = () => {
      socket.off('connect_error', onError);
      resolve(socket);
    };
    const onError = (err: Error) => {
      socket.off('connect', onConnect);
      socket.close();
      reject(err);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

function waitForEvent<T = unknown>(
  socket: ClientSocket,
  event: string,
  timeoutMs = 2000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for event "${event}"`));
    }, timeoutMs);
    const handler = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, handler);
  });
}

function expectNoEvent(socket: ClientSocket, event: string, waitMs = 250): Promise<void> {
  return new Promise((resolve, reject) => {
    const handler = () => {
      clearTimeout(timer);
      reject(new Error(`Unexpected event "${event}" received`));
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, waitMs);
    socket.once(event, handler);
  });
}

describe('Phase 4 Milestone 2 — Blocker Detection', () => {
  it('supports reporting, listing, updating, resolving, durationMs, openBlockerCount, and keeps resolved blockers immutable', async () => {
    const { agent: owner } = await registerAgent('Owner', 'blk-own@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Blocker WS' })).body.data
      .workspace.id;
    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({ name: 'Launch' })
    ).body.data.project.id;

    const task = await createTask(owner, wsId, projId, 'Connect Payment Gateway');
    expect(task.openBlockerCount).toBe(0);
    expect(task).not.toHaveProperty('blockerVersion');

    // Zod validation rejects short reason & invalid severity
    expect(
      (
        await owner
          .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
          .send({ reason: 'bad', severity: 'HIGH' })
      ).status
    ).toBe(400);
    expect(
      (
        await owner
          .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
          .send({ reason: 'Valid blocker reason', severity: 'EXTREME' })
      ).status
    ).toBe(400);

    // Report blocker
    const createRes = await owner
      .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
      .send({ reason: 'Waiting on sandbox API keys', severity: 'CRITICAL' });
    expect(createRes.status).toBe(201);
    const blocker = createRes.body.data.blocker;
    expect(blocker.status).toBe('OPEN');
    expect(blocker.severity).toBe('CRITICAL');
    expect(blocker.durationMs).toBeGreaterThanOrEqual(0);

    // Second simultaneous open blocker on the same task is allowed
    const createRes2 = await owner
      .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
      .send({ reason: 'Legal review pending', severity: 'HIGH' });
    expect(createRes2.status).toBe(201);

    // Task list & detail reflect accurate openBlockerCount = 2
    const tasksRes = await owner.get(`/api/workspaces/${wsId}/projects/${projId}/tasks`);
    expect(tasksRes.body.data.tasks[0].openBlockerCount).toBe(2);
    const taskDetail = await owner.get(
      `/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`
    );
    expect(taskDetail.body.data.task.openBlockerCount).toBe(2);

    // Update open blocker
    const editRes = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blocker.id}`)
      .send({ reason: 'Waiting on staging credentials from DevOps', severity: 'HIGH' });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.blocker.severity).toBe('HIGH');

    // Resolve blocker
    const resolveRes = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blocker.id}/resolve`)
      .send({ resolutionNote: 'Credentials provisioned' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.blocker.status).toBe('RESOLVED');
    expect(resolveRes.body.data.blocker.resolutionNote).toBe('Credentials provisioned');
    expect(resolveRes.body.data.blocker.resolvedBy.name).toBe('Owner');

    // Resolved blocker is immutable: editing or re-resolving rejected with 409
    const editResolved = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blocker.id}`)
      .send({ reason: 'Trying to reopen' });
    expect(editResolved.status).toBe(409);
    expect(editResolved.body.error.code).toBe('BLOCKER_ALREADY_RESOLVED');

    const resolveAgain = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blocker.id}/resolve`)
      .send({ resolutionNote: 'Second resolve' });
    expect(resolveAgain.status).toBe(409);
    expect(resolveAgain.body.error.code).toBe('BLOCKER_ALREADY_RESOLVED');

    // openBlockerCount decremented to 1
    const taskAfter = await owner.get(
      `/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`
    );
    expect(taskAfter.body.data.task.openBlockerCount).toBe(1);
    const taskBlockers = await owner.get(
      `/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`
    );
    expect(taskBlockers.body.data.blockers).toHaveLength(2);
    expect(taskBlockers.body.data.blockers[0].status).toBe('OPEN');
    expect(taskBlockers.body.data.blockers[1].status).toBe('RESOLVED');
  });

  it('prevents moving a task to DONE with 409 TASK_BLOCKED while allowing TODO, IN_PROGRESS, and REVIEW', async () => {
    const { agent: owner } = await registerAgent('Owner', 'gate-blk@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Gate Blocker WS' })).body.data
      .workspace.id;
    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({ name: 'Gate Proj' })
    ).body.data.project.id;

    const task = await createTask(owner, wsId, projId, 'Release Mobile App');
    const blockerRes = await owner
      .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
      .send({ reason: 'App Store build rejected', severity: 'CRITICAL' });
    const blockerId = blockerRes.body.data.blocker.id;

    // Allowed statuses: IN_PROGRESS, REVIEW, TODO
    for (const status of ['IN_PROGRESS', 'REVIEW', 'TODO']) {
      const res = await owner
        .patch(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`)
        .send({ status });
      expect(res.status).toBe(200);
      expect(res.body.data.task.status).toBe(status);
    }

    // DONE is rejected with 409 TASK_BLOCKED and openBlockers details
    const blockedDone = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`)
      .send({ status: 'DONE' });
    expect(blockedDone.status).toBe(409);
    expect(blockedDone.body.error.code).toBe('TASK_BLOCKED');
    expect(blockedDone.body.error.details.openBlockers).toEqual([
      expect.objectContaining({
        id: blockerId,
        reason: 'App Store build rejected',
        severity: 'CRITICAL',
      }),
    ]);

    // After resolving blocker, moving to DONE succeeds
    expect(
      (
        await owner
          .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blockerId}/resolve`)
          .send({ resolutionNote: 'Resubmitted & approved' })
      ).status
    ).toBe(200);

    const okDone = await owner
      .patch(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`)
      .send({ status: 'DONE' });
    expect(okDone.status).toBe(200);
    expect(okDone.body.data.task.status).toBe('DONE');
    expect(okDone.body.data.task).not.toHaveProperty('blockerVersion');

    // Reporting a blocker on an already DONE task is rejected with 409 TASK_ALREADY_DONE
    const doneBlocker = await owner
      .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
      .send({ reason: 'Cannot block completed task', severity: 'LOW' });
    expect(doneBlocker.status).toBe(409);
    expect(doneBlocker.body.error.code).toBe('TASK_ALREADY_DONE');
  });

  it('prevents committing DONE together with an OPEN blocker under concurrent requests', async () => {
    const { agent: owner } = await registerAgent('Owner', 'race-blk@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Race WS' })).body.data
      .workspace.id;
    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({ name: 'Race Proj' })
    ).body.data.project.id;

    for (let i = 0; i < 5; i += 1) {
      const task = await createTask(owner, wsId, projId, `Race Task ${i}`, {
        status: 'IN_PROGRESS',
      });

      const [blockerRes, doneRes] = await Promise.all([
        owner
          .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
          .send({ reason: 'Concurrent outage discovered', severity: 'CRITICAL' }),
        owner
          .patch(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}`)
          .send({ status: 'DONE' }),
      ]);

      const dbTask = await Task.findById(task.id).select('status').lean();
      const openCount = await Blocker.countDocuments({
        workspaceId: wsId,
        projectId: projId,
        taskId: task.id,
        status: 'OPEN',
      });

      // Strictly enforce the invariant: never DONE with an OPEN blocker.
      expect(dbTask?.status === 'DONE' && openCount > 0).toBe(false);

      if (blockerRes.status === 201) {
        expect(doneRes.status).toBe(409);
        expect(doneRes.body.error.code).toBe('TASK_BLOCKED');
        expect(openCount).toBe(1);
      } else {
        expect(doneRes.status).toBe(200);
        expect(blockerRes.status).toBe(409);
        expect(blockerRes.body.error.code).toBe('TASK_ALREADY_DONE');
        expect(openCount).toBe(0);
      }
    }
  });

  it('prevents double-resolution, double activity logging, and double notifications under concurrent resolve requests', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'conc-blk@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Conc Blocker WS' })).body.data
      .workspace.id;
    const { agent: mem, user: memUser } = await registerAgent('Member', 'conc-mem@sync.dev');
    await joinWorkspace(wsId, ownerUser.id, 'conc-mem@sync.dev', mem, 'MEMBER');

    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Shared',
        memberIds: [memUser.id],
      })
    ).body.data.project.id;

    const task = await createTask(owner, wsId, projId, 'Deploy DB', { assigneeId: memUser.id });
    const created = await mem
      .post(`/api/workspaces/${wsId}/projects/${projId}/tasks/${task.id}/blockers`)
      .send({ reason: 'Firewall rule missing', severity: 'HIGH' });
    const blockerId = created.body.data.blocker.id;

    // Owner and member resolve simultaneously
    const [r1, r2] = await Promise.all([
      owner
        .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blockerId}/resolve`)
        .send({ resolutionNote: 'Opened port' }),
      mem
        .patch(`/api/workspaces/${wsId}/projects/${projId}/blockers/${blockerId}/resolve`)
        .send({ resolutionNote: 'Verified open' }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.code).toBe('BLOCKER_ALREADY_RESOLVED');

    expect(
      await ActivityLog.countDocuments({
        workspaceId: wsId,
        projectId: projId,
        entityId: blockerId,
        action: 'BLOCKER_RESOLVED',
      })
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        workspaceId: wsId,
        type: 'BLOCKER_RESOLVED',
      })
    ).toBe(1);
  });

  it('enforces OWNER/ADMIN/MEMBER permissions, workspace isolation, cross-project checks, and archived-project restrictions', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'auth-blk@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Auth WS' })).body.data
      .workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Member A', 'blka@sync.dev');
    const { agent: memB, user: memBUser } = await registerAgent('Member B', 'blkb@sync.dev');
    const { agent: outsider } = await registerAgent('Outsider', 'blkout@sync.dev');
    await outsider.post('/api/workspaces').send({ name: 'Other WS' });

    await joinWorkspace(wsId, ownerUser.id, 'blka@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'blkb@sync.dev', memB, 'MEMBER');

    const sharedProj = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Shared AB',
        memberIds: [memAUser.id, memBUser.id],
      })
    ).body.data.project;
    const privateProj = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Owner Secret Project',
      })
    ).body.data.project;

    const sharedTask = await createTask(owner, wsId, sharedProj.id, 'Shared Task');
    const privateTask = await createTask(owner, wsId, privateProj.id, 'Private Task');

    const bShared = (
      await memA
        .post(`/api/workspaces/${wsId}/projects/${sharedProj.id}/tasks/${sharedTask.id}/blockers`)
        .send({ reason: 'Blocked by API rate limit', severity: 'MEDIUM' })
    ).body.data.blocker;
    await owner
      .post(`/api/workspaces/${wsId}/projects/${privateProj.id}/tasks/${privateTask.id}/blockers`)
      .send({ reason: 'Secret legal hold', severity: 'CRITICAL' });

    // Workspace blockers view: OWNER sees 2, Member A sees ONLY 1 (no private project leak)
    const ownerList = await owner.get(`/api/workspaces/${wsId}/blockers`);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.data.blockers).toHaveLength(2);
    expect(ownerList.body.data.summary).toEqual({
      openCount: 2,
      criticalCount: 1,
      resolvedCount: 0,
    });

    const memAList = await memA.get(`/api/workspaces/${wsId}/blockers`);
    expect(memAList.status).toBe(200);
    expect(memAList.body.data.blockers).toHaveLength(1);
    expect(memAList.body.data.blockers[0].projectId).toBe(sharedProj.id);
    expect(memAList.body.data.summary).toEqual({
      openCount: 1,
      criticalCount: 0,
      resolvedCount: 0,
    });

    // Member A cannot filter workspace blockers to private project
    expect(
      (await memA.get(`/api/workspaces/${wsId}/blockers?projectId=${privateProj.id}`)).status
    ).toBe(403);

    // Member B cannot edit or resolve Member A's blocker on owner-created unassigned task
    const editForbidden = await memB
      .patch(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers/${bShared.id}`)
      .send({ reason: 'Hijack attempt' });
    expect(editForbidden.status).toBe(403);
    expect(editForbidden.body.error.code).toBe('BLOCKER_EDIT_FORBIDDEN');

    const resolveForbidden = await memB
      .patch(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers/${bShared.id}/resolve`)
      .send({});
    expect(resolveForbidden.status).toBe(403);
    expect(resolveForbidden.body.error.code).toBe('BLOCKER_RESOLVE_FORBIDDEN');

    // Cross-project blocker ID returns 404
    expect(
      (
        await owner
          .patch(`/api/workspaces/${wsId}/projects/${privateProj.id}/blockers/${bShared.id}`)
          .send({ reason: 'Wrong project' })
      ).status
    ).toBe(404);

    // Outsider denied everywhere
    expect((await outsider.get(`/api/workspaces/${wsId}/blockers`)).status).toBe(403);
    expect(
      (await outsider.get(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers`)).status
    ).toBe(403);

    // Archived project blocks create, edit, and resolve (read still allowed)
    await owner
      .patch(`/api/workspaces/${wsId}/projects/${sharedProj.id}/archive`)
      .send({ archived: true });
    expect(
      (
        await owner
          .post(
            `/api/workspaces/${wsId}/projects/${sharedProj.id}/tasks/${sharedTask.id}/blockers`
          )
          .send({ reason: 'Should fail archived' })
      ).body.error.code
    ).toBe('PROJECT_ARCHIVED');
    expect(
      (
        await owner
          .patch(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers/${bShared.id}`)
          .send({ reason: 'Should fail edit' })
      ).body.error.code
    ).toBe('PROJECT_ARCHIVED');
    expect(
      (
        await owner
          .patch(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers/${bShared.id}/resolve`)
          .send({})
      ).body.error.code
    ).toBe('PROJECT_ARCHIVED');
    expect(
      (await owner.get(`/api/workspaces/${wsId}/projects/${sharedProj.id}/blockers`)).status
    ).toBe(200);
  });

  it('notifies authorized recipients without self-notification, cleans up on task/account deletion, and emits blocker Socket.IO events without leaking to unassigned members', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'evt-blk@sync.dev');
    const sharedWsId = (await owner.post('/api/workspaces').send({ name: 'Evt WS' })).body.data
      .workspace.id;

    const { agent: memA, cookie: memACookie, user: memAUser } = await registerAgent(
      'Member A',
      'evt-blka@sync.dev'
    );
    const { agent: memB, cookie: memBCookie } = await registerAgent(
      'Member B',
      'evt-blkb@sync.dev'
    );

    await joinWorkspace(sharedWsId, ownerUser.id, 'evt-blka@sync.dev', memA, 'MEMBER');
    await joinWorkspace(sharedWsId, ownerUser.id, 'evt-blkb@sync.dev', memB, 'MEMBER');

    const projId = (
      await owner.post(`/api/workspaces/${sharedWsId}/projects`).send({
        name: 'Private Blocker Board',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;

    const task = await createTask(owner, sharedWsId, projId, 'Ship Feature', {
      assigneeId: memAUser.id,
    });

    const memASock = await connectSocket(memACookie);
    const memBSock = await connectSocket(memBCookie);

    let blockerId = '';
    try {
      const noLeakB = expectNoEvent(memBSock, 'blocker:created');
      const createdEvtP = waitForEvent<{
        workspaceId: string;
        projectId: string;
        data: { taskId: string; openBlockerCount: number; blocker: { id: string } };
      }>(memASock, 'blocker:created');

      const res = await owner
        .post(`/api/workspaces/${sharedWsId}/projects/${projId}/tasks/${task.id}/blockers`)
        .send({ reason: 'Missing SSL certificate', severity: 'HIGH' });
      blockerId = res.body.data.blocker.id;

      const evt = await createdEvtP;
      expect(evt.workspaceId).toBe(sharedWsId);
      expect(evt.projectId).toBe(projId);
      expect(evt.data.taskId).toBe(task.id);
      expect(evt.data.openBlockerCount).toBe(1);
      await noLeakB;

      // Owner (actor) is NOT notified; assigned Member A IS notified; unassigned Member B is NOT
      expect(
        await Notification.countDocuments({
          workspaceId: sharedWsId,
          recipientId: ownerUser.id,
          type: 'BLOCKER_REPORTED',
        })
      ).toBe(0);
      expect(
        await Notification.countDocuments({
          workspaceId: sharedWsId,
          recipientId: memAUser.id,
          type: 'BLOCKER_REPORTED',
        })
      ).toBe(1);

      // Solo workspace for memA so we verify account deletion cleanup
      const soloWsId = (await memA.post('/api/workspaces').send({ name: 'Solo WS' })).body.data
        .workspace.id;
      const soloProjId = (
        await memA.post(`/api/workspaces/${soloWsId}/projects`).send({ name: 'Solo Proj' })
      ).body.data.project.id;
      const soloTask = await createTask(memA, soloWsId, soloProjId, 'Solo Task');
      await memA
        .post(`/api/workspaces/${soloWsId}/projects/${soloProjId}/tasks/${soloTask.id}/blockers`)
        .send({ reason: 'Solo impediment', severity: 'LOW' });

      // Member A resolves blocker on shared task, then deletes account
      const resolvedEvtP = waitForEvent<{ data: { openBlockerCount: number } }>(
        memASock,
        'blocker:resolved'
      );
      await memA
        .patch(`/api/workspaces/${sharedWsId}/projects/${projId}/blockers/${blockerId}/resolve`)
        .send({ resolutionNote: 'Cert renewed' });
      expect((await resolvedEvtP).data.openBlockerCount).toBe(0);

      expect((await memA.delete('/api/auth/account').send({ password: 'Password123' })).status).toBe(
        200
      );

      // Solo workspace blocker deleted; shared workspace blocker preserved with Deleted user
      expect(await Blocker.countDocuments({ workspaceId: soloWsId })).toBe(0);
      expect(await Blocker.countDocuments({ workspaceId: sharedWsId })).toBe(1);

      const listAfter = await owner.get(
        `/api/workspaces/${sharedWsId}/projects/${projId}/blockers?status=ALL`
      );
      expect(listAfter.body.data.blockers[0].resolvedBy.name).toBe('Deleted user');
      expect(listAfter.body.data.blockers[0].taskCreatedBy).toBe(ownerUser.id);

      // Deleting task removes its blockers
      expect(
        (
          await owner.delete(
            `/api/workspaces/${sharedWsId}/projects/${projId}/tasks/${task.id}`
          )
        ).status
      ).toBe(200);
      expect(await Blocker.countDocuments({ workspaceId: sharedWsId })).toBe(0);
    } finally {
      memASock.disconnect();
      memBSock.disconnect();
    }
  });
});
