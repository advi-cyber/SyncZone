import http from 'http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Blocker } from '../src/models/Blocker';
import { Decision } from '../src/models/Decision';
import { Invitation } from '../src/models/Invitation';
import { Notification } from '../src/models/Notification';
import { Project } from '../src/models/Project';
import { Task } from '../src/models/Task';
import { TaskDependency } from '../src/models/TaskDependency';
import { evaluateTaskRisk } from '../src/services/riskService';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let replSet: MongoMemoryReplSet;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-m5-tests';

beforeAll(async () => {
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
  await Promise.all([
    Project.init(),
    Task.init(),
    Blocker.init(),
    TaskDependency.init(),
    Decision.init(),
  ]);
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

describe('Phase 4 Milestone 5 — Team Decision Log & Deadline Risk Detection', () => {
  it('supports Decision CRUD, revision history, permissions, concurrent edits, private isolation, Socket.IO auth, and account deletion cleanup', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'dec-own@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Decision WS' })).body.data
      .workspace.id;

    const { agent: memA, cookie: memACookie, user: memAUser } = await registerAgent(
      'Member A',
      'deca@sync.dev'
    );
    const { agent: memB, cookie: memBCookie } = await registerAgent('Member B', 'decb@sync.dev');
    const { agent: outsider } = await registerAgent('Outsider', 'decout@sync.dev');
    await outsider.post('/api/workspaces').send({ name: 'Other WS' });

    await joinWorkspace(wsId, ownerUser.id, 'deca@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'decb@sync.dev', memB, 'MEMBER');

    const privateProjId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Private Arch',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;

    const memASock = await connectSocket(memACookie);
    const memBSock = await connectSocket(memBCookie);

    try {
      // Private project decision must NOT leak to unassigned Member B
      const noLeakB = expectNoEvent(memBSock, 'decision:created');
      const evtAP = waitForEvent<{ data: { decision: { id: string; title: string } } }>(
        memASock,
        'decision:created'
      );

      const privDecRes = await owner.post(`/api/workspaces/${wsId}/decisions`).send({
        title: 'Use Replica Set for Transactions',
        context: 'Dependency cycle prevention needs strict ACID isolation.',
        optionsConsidered: 'Lease lock vs MongoDB transactions',
        finalDecision: 'Use MongoDB Atlas replica-set snapshot transactions.',
        reasoning: 'Eliminates lease-expiry TOCTOU races.',
        projectId: privateProjId,
      });
      expect(privDecRes.status).toBe(201);
      const privDec = privDecRes.body.data.decision;
      expect((await evtAP).data.decision.id).toBe(privDec.id);
      await noLeakB;

      // Notification created for assigned Member A (NOT owner actor, NOT unassigned Member B)
      expect(
        await Notification.countDocuments({
          workspaceId: wsId,
          type: 'DECISION_RECORDED',
          recipientId: memAUser.id,
        })
      ).toBe(1);

      // Member B cannot list, view, or create decision for unassigned private project
      const memBList = await memB.get(`/api/workspaces/${wsId}/decisions`);
      expect(memBList.body.data.decisions).toHaveLength(0);
      expect((await memB.get(`/api/workspaces/${wsId}/decisions/${privDec.id}`)).status).toBe(403);
      expect(
        (
          await memB.post(`/api/workspaces/${wsId}/decisions`).send({
            title: 'Illegal',
            context: 'Should be forbidden',
            finalDecision: 'Blocked',
            projectId: privateProjId,
          })
        ).status
      ).toBe(403);
      expect((await outsider.get(`/api/workspaces/${wsId}/decisions`)).status).toBe(403);

      // Member A creates workspace-level decision
      const memADecRes = await memA.post(`/api/workspaces/${wsId}/decisions`).send({
        title: 'Standardize PR Template',
        context: 'Reviews miss test verification steps.',
        finalDecision: 'Require test summary in every PR.',
        projectId: null,
      });
      expect(memADecRes.status).toBe(201);
      const memADec = memADecRes.body.data.decision;

      // Member B cannot edit Member A's decision
      const forbidEdit = await memB.patch(`/api/workspaces/${wsId}/decisions/${memADec.id}`).send({
        expectedVersion: 1,
        finalDecision: 'Hijacked',
      });
      expect(forbidEdit.status).toBe(403);
      expect(forbidEdit.body.error.code).toBe('DECISION_EDIT_FORBIDDEN');

      // Concurrent edit race between Member A and OWNER using same expectedVersion=1 -> [200, 409]
      const [e1, e2] = await Promise.all([
        memA.patch(`/api/workspaces/${wsId}/decisions/${memADec.id}`).send({
          expectedVersion: 1,
          finalDecision: 'Member A v2 decision',
        }),
        owner.patch(`/api/workspaces/${wsId}/decisions/${memADec.id}`).send({
          expectedVersion: 1,
          finalDecision: 'Owner v2 decision',
          status: 'SUPERSEDED',
        }),
      ]);
      expect([e1.status, e2.status].sort()).toEqual([200, 409]);
      const loser = e1.status === 409 ? e1 : e2;
      expect(loser.body.error.code).toBe('DECISION_VERSION_CONFLICT');

      // Revision history preserved v1 intact
      const detail = await memA.get(`/api/workspaces/${wsId}/decisions/${memADec.id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.data.decision.version).toBe(2);
      expect(detail.body.data.decision.revisions).toHaveLength(1);
      expect(detail.body.data.decision.revisions[0]).toMatchObject({
        version: 1,
        finalDecision: 'Require test summary in every PR.',
        status: 'ACTIVE',
      });

      // Search filter
      const searchRes = await memA.get(`/api/workspaces/${wsId}/decisions?search=Template`);
      expect(searchRes.body.data.decisions).toHaveLength(1);

      // Archive private project -> editing its decision WITHOUT passing projectId is rejected
      await owner
        .patch(`/api/workspaces/${wsId}/projects/${privateProjId}/archive`)
        .send({ archived: true });
      const archEdit = await owner
        .patch(`/api/workspaces/${wsId}/decisions/${privDec.id}`)
        .send({ expectedVersion: 1, finalDecision: 'Should fail on archived project' });
      expect(archEdit.status).toBe(400);
      expect(archEdit.body.error.code).toBe('PROJECT_ARCHIVED');

      // Workspace-level decision remains editable
      const wsEdit = await owner
        .patch(`/api/workspaces/${wsId}/decisions/${memADec.id}`)
        .send({ expectedVersion: 2, reasoning: 'Still editable at workspace level' });
      expect(wsEdit.status).toBe(200);
      expect(wsEdit.body.data.decision.version).toBe(3);

      // Solo workspace cleanup + shared Deleted user preservation
      const soloWsId = (await memA.post('/api/workspaces').send({ name: 'Solo Dec WS' })).body.data
        .workspace.id;
      await memA.post(`/api/workspaces/${soloWsId}/decisions`).send({
        title: 'Solo choice',
        context: 'Solo context',
        finalDecision: 'Solo final',
      });
      expect((await memA.delete('/api/auth/account').send({ password: 'Password123' })).status).toBe(
        200
      );
      expect(await Decision.countDocuments({ workspaceId: soloWsId })).toBe(0);
      const sharedAfter = await owner.get(`/api/workspaces/${wsId}/decisions/${memADec.id}`);
      expect(sharedAfter.body.data.decision.createdBy.name).toBe('Deleted user');
    } finally {
      memASock.disconnect();
      memBSock.disconnect();
    }
  });

  it('evaluates deadline risks accurately across timezones, blockers, dependencies, and excludes DONE tasks', () => {
    // 2026-12-27 20:00Z is already 2026-12-28 in Asia/Kolkata (UTC+5:30), still 2026-12-27 in UTC.
    const now = new Date('2026-12-27T20:00:00.000Z');
    const dueDec27 = new Date('2026-12-27T12:00:00.000Z');

    // DONE task -> null
    expect(
      evaluateTaskRisk({ status: 'DONE', priority: 'URGENT', dueDate: dueDec27 }, 2, 2, 'UTC', now)
        .level
    ).toBeNull();

    // In UTC: due TODAY (+3) + HIGH (+1) = 4 -> HIGH
    const utcRisk = evaluateTaskRisk(
      { status: 'IN_PROGRESS', priority: 'HIGH', dueDate: dueDec27 },
      0,
      0,
      'UTC',
      now
    );
    expect(utcRisk.level).toBe('HIGH');
    expect(utcRisk.daysUntilDue).toBe(0);

    // In Asia/Kolkata: OVERDUE by 1 day (+4) + blocker (+2.5) + dep (+1.5) = 8 -> CRITICAL
    const istRisk = evaluateTaskRisk(
      { status: 'TODO', priority: 'HIGH', dueDate: dueDec27 },
      1,
      1,
      'Asia/Kolkata',
      now
    );
    expect(istRisk.level).toBe('CRITICAL');
    expect(istRisk.daysUntilDue).toBe(-1);
    expect(istRisk.reasons.some((r) => /Asia\/Kolkata/.test(r))).toBe(true);
    expect(istRisk.reasons.some((r) => /open blocker/i.test(r))).toBe(true);
    expect(istRisk.reasons.some((r) => /incomplete prerequisite/i.test(r))).toBe(true);
  });

  it('excludes archived/DONE from risks API, enforces MEMBER isolation, and deduplicates risk alerts', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'risk-own@sync.dev');
    const wsId = (
      await owner.post('/api/workspaces').send({ name: 'Risk WS', timezone: 'UTC' })
    ).body.data.workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Mem A', 'ra@sync.dev');
    const { agent: memB } = await registerAgent('Mem B', 'rb@sync.dev');
    await joinWorkspace(wsId, ownerUser.id, 'ra@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'rb@sync.dev', memB, 'MEMBER');

    const projAId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Proj A',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;
    const archProjId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({ name: 'Archived Proj' })
    ).body.data.project.id;

    const overdueDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await owner.post(`/api/workspaces/${wsId}/projects/${projAId}/tasks`).send({
      title: 'Overdue Critical Task',
      priority: 'URGENT',
      status: 'TODO',
      assigneeId: memAUser.id,
      dueDate: overdueDate,
    });
    await owner.post(`/api/workspaces/${wsId}/projects/${projAId}/tasks`).send({
      title: 'Done Overdue Ignored',
      priority: 'URGENT',
      status: 'DONE',
      dueDate: overdueDate,
    });
    await owner.post(`/api/workspaces/${wsId}/projects/${archProjId}/tasks`).send({
      title: 'Archived Overdue Ignored',
      priority: 'URGENT',
      dueDate: overdueDate,
    });
    await owner
      .patch(`/api/workspaces/${wsId}/projects/${archProjId}/archive`)
      .send({ archived: true });

    // Owner sees only 1 active CRITICAL risk (DONE & ARCHIVED excluded)
    const ownerRisks = await owner.get(`/api/workspaces/${wsId}/risks`);
    expect(ownerRisks.status).toBe(200);
    expect(ownerRisks.body.data.summary.criticalCount).toBe(1);
    expect(ownerRisks.body.data.risks).toHaveLength(1);
    expect(ownerRisks.body.data.risks[0].title).toBe('Overdue Critical Task');

    // Unassigned Member B sees 0 risks
    const memBRisks = await memB.get(`/api/workspaces/${wsId}/risks`);
    expect(memBRisks.status).toBe(200);
    expect(memBRisks.body.data.risks).toHaveLength(0);

    // Send alerts twice -> first sends 1 (to memA, excluding owner actor), second sends 0 (deduped)
    const n1 = await owner.post(`/api/workspaces/${wsId}/risks/notify`).send({});
    expect(n1.status).toBe(200);
    expect(n1.body.data.alertedCount).toBe(1);

    const n2 = await owner.post(`/api/workspaces/${wsId}/risks/notify`).send({});
    expect(n2.status).toBe(200);
    expect(n2.body.data.alertedCount).toBe(0);

    expect(
      await Notification.countDocuments({
        workspaceId: wsId,
        recipientId: memAUser.id,
        type: 'DEADLINE_RISK',
      })
    ).toBe(1);
  });
});
