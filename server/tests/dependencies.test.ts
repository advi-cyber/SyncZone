import http from 'http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { ActivityLog } from '../src/models/ActivityLog';
import { Invitation } from '../src/models/Invitation';
import { Project } from '../src/models/Project';
import { Task } from '../src/models/Task';
import { TaskDependency } from '../src/models/TaskDependency';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { withProjectDependencyTransaction } from '../src/utils/dependencyLock';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let replSet: MongoMemoryReplSet;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-dependencies';

beforeAll(async () => {
  // Single-node WiredTiger replica set so tests exercise real MongoDB multi-document
  // snapshot transactions and WriteConflict serialization matching MongoDB Atlas.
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
  // Pre-create collections & indexes before concurrent transactions run.
  await Promise.all([Project.init(), Task.init(), TaskDependency.init()]);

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
  vi.restoreAllMocks();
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
  return res.body.data.task as { id: string; title: string; status: string };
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

function emitWithAck(
  socket: ClientSocket,
  event: string,
  payload: unknown
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: Record<string, unknown>) => resolve(res));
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

function depUrl(workspaceId: string, projectId: string, taskId: string, prereqId?: string) {
  const base = `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/dependencies`;
  return prereqId ? `${base}/${prereqId}` : base;
}

function hasCycle(edges: Array<{ taskId: string; dependsOnTaskId: string }>): boolean {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.taskId) ?? [];
    list.push(e.dependsOnTaskId);
    adj.set(e.taskId, list);
  }
  const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  function dfs(node: string): boolean {
    state.set(node, 1);
    for (const next of adj.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1) return true;
      if (s === 0 && dfs(next)) return true;
    }
    state.set(node, 2);
    return false;
  }
  for (const node of adj.keys()) {
    if ((state.get(node) ?? 0) === 0 && dfs(node)) return true;
  }
  return false;
}

describe('Phase 4 Milestone 1 — Task Dependencies (Replica Set Transactions)', () => {
  it('supports adding, listing prerequisites/dependents, duplicate rejection, and removing dependencies without leaking internal fields', async () => {
    const { agent: owner } = await registerAgent('Owner', 'dep-own@sync.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Dep Space' });
    const workspaceId = wsRes.body.data.workspace.id;
    const projRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ name: 'Core Project' });
    const projectId = projRes.body.data.project.id;

    // Internal serialization/lock fields must never leak through project responses
    for (const hidden of ['dependencyGraphVersion', 'dependencyLockUntil', 'dependencyLockToken']) {
      expect(projRes.body.data.project).not.toHaveProperty(hidden);
    }
    const projGet = await owner.get(`/api/workspaces/${workspaceId}/projects/${projectId}`);
    for (const hidden of ['dependencyGraphVersion', 'dependencyLockUntil', 'dependencyLockToken']) {
      expect(projGet.body.data.project).not.toHaveProperty(hidden);
    }

    const taskA = await createTask(owner, workspaceId, projectId, 'Design Schema');
    const taskB = await createTask(owner, workspaceId, projectId, 'Build API');

    // Add: B depends on A
    const addRes = await owner
      .post(depUrl(workspaceId, projectId, taskB.id))
      .send({ dependsOnTaskId: taskA.id });
    expect(addRes.status).toBe(201);
    expect(addRes.body.data.isBlocked).toBe(true);
    expect(addRes.body.data.incompletePrerequisiteCount).toBe(1);
    expect(addRes.body.data.prerequisites).toHaveLength(1);
    expect(addRes.body.data.prerequisites[0].taskId).toBe(taskA.id);
    expect(addRes.body.data.prerequisites[0].title).toBe('Design Schema');

    // Duplicate rejected
    const dupRes = await owner
      .post(depUrl(workspaceId, projectId, taskB.id))
      .send({ dependsOnTaskId: taskA.id });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_DEPENDENCY');

    // Listing A shows B as dependent (not blocked itself)
    const listA = await owner.get(depUrl(workspaceId, projectId, taskA.id));
    expect(listA.status).toBe(200);
    expect(listA.body.data.isBlocked).toBe(false);
    expect(listA.body.data.prerequisites).toHaveLength(0);
    expect(listA.body.data.dependents).toHaveLength(1);
    expect(listA.body.data.dependents[0].taskId).toBe(taskB.id);

    // Invalid payload rejected by Zod
    const badBody = await owner
      .post(depUrl(workspaceId, projectId, taskB.id))
      .send({ dependsOnTaskId: 'not-an-object-id' });
    expect(badBody.status).toBe(400);

    // Version incremented strictly in DB (still hidden from API)
    const dbProj = await Project.findById(projectId).select('+dependencyGraphVersion').lean();
    expect(dbProj?.dependencyGraphVersion).toBe(1);
    const projAfter = await owner.get(`/api/workspaces/${workspaceId}/projects/${projectId}`);
    expect(projAfter.body.data.project).not.toHaveProperty('dependencyGraphVersion');

    // Remove dependency
    const delRes = await owner.delete(depUrl(workspaceId, projectId, taskB.id, taskA.id));
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.isBlocked).toBe(false);
    expect(delRes.body.data.prerequisites).toHaveLength(0);
    expect(await TaskDependency.countDocuments({ workspaceId, projectId })).toBe(0);
  });

  it('rejects self-dependencies, cross-project links, and cross-workspace links', async () => {
    const { agent: owner } = await registerAgent('Owner', 'scope-own@sync.dev');
    const ws1Res = await owner.post('/api/workspaces').send({ name: 'WS 1' });
    const ws1Id = ws1Res.body.data.workspace.id;

    const proj1 = (
      await owner.post(`/api/workspaces/${ws1Id}/projects`).send({ name: 'Project 1' })
    ).body.data.project;
    const proj2 = (
      await owner.post(`/api/workspaces/${ws1Id}/projects`).send({ name: 'Project 2' })
    ).body.data.project;

    const taskP1 = await createTask(owner, ws1Id, proj1.id, 'P1 Task');
    const taskP2 = await createTask(owner, ws1Id, proj2.id, 'P2 Task');

    const { agent: outsider } = await registerAgent('Outsider', 'scope-out@sync.dev');
    const ws2Id = (await outsider.post('/api/workspaces').send({ name: 'WS 2' })).body.data
      .workspace.id;
    const outProj = (
      await outsider.post(`/api/workspaces/${ws2Id}/projects`).send({ name: 'Outsider Project' })
    ).body.data.project;
    const taskOut = await createTask(outsider, ws2Id, outProj.id, 'Outsider Task');

    // Self-dependency
    const selfRes = await owner
      .post(depUrl(ws1Id, proj1.id, taskP1.id))
      .send({ dependsOnTaskId: taskP1.id });
    expect(selfRes.status).toBe(400);
    expect(selfRes.body.error.code).toBe('SELF_DEPENDENCY');

    // Cross-project
    const crossProjRes = await owner
      .post(depUrl(ws1Id, proj1.id, taskP1.id))
      .send({ dependsOnTaskId: taskP2.id });
    expect(crossProjRes.status).toBe(404);
    expect(crossProjRes.body.error.code).toBe('TASK_NOT_FOUND');

    // Cross-workspace
    const crossWsRes = await owner
      .post(depUrl(ws1Id, proj1.id, taskP1.id))
      .send({ dependsOnTaskId: taskOut.id });
    expect(crossWsRes.status).toBe(404);
    expect(crossWsRes.body.error.code).toBe('TASK_NOT_FOUND');

    // Outsider cannot read WS1 dependencies directly
    expect((await outsider.get(depUrl(ws1Id, proj1.id, taskP1.id))).status).toBe(403);
  });

  it('rejects direct and transitive dependency cycles', async () => {
    const { agent: owner } = await registerAgent('Owner', 'cycle-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'Cycle WS' })).body.data
      .workspace.id;
    const projectId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Cycle Proj' })
    ).body.data.project.id;

    const a = await createTask(owner, workspaceId, projectId, 'Task A');
    const b = await createTask(owner, workspaceId, projectId, 'Task B');
    const c = await createTask(owner, workspaceId, projectId, 'Task C');

    expect(
      (await owner.post(depUrl(workspaceId, projectId, a.id)).send({ dependsOnTaskId: b.id }))
        .status
    ).toBe(201);

    // Direct cycle: B -> A
    const directCycle = await owner
      .post(depUrl(workspaceId, projectId, b.id))
      .send({ dependsOnTaskId: a.id });
    expect(directCycle.status).toBe(409);
    expect(directCycle.body.error.code).toBe('DEPENDENCY_CYCLE');

    expect(
      (await owner.post(depUrl(workspaceId, projectId, b.id)).send({ dependsOnTaskId: c.id }))
        .status
    ).toBe(201);

    // Transitive cycle: C -> A (A -> B -> C -> A)
    const transCycle = await owner
      .post(depUrl(workspaceId, projectId, c.id))
      .send({ dependsOnTaskId: a.id });
    expect(transCycle.status).toBe(409);
    expect(transCycle.body.error.code).toBe('DEPENDENCY_CYCLE');

    expect(await TaskDependency.countDocuments({ workspaceId, projectId })).toBe(2);
  });

  it('prevents cycles under concurrent opposing and 3-way circular dependency requests', async () => {
    const { agent: owner } = await registerAgent('Owner', 'conc-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'Conc WS' })).body.data
      .workspace.id;
    const projectId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Conc Proj' })
    ).body.data.project.id;

    // 1. Concurrent opposing pair: A -> B and B -> A (repeated across 3 fresh pairs)
    for (let i = 0; i < 3; i += 1) {
      const a = await createTask(owner, workspaceId, projectId, `Alpha ${i}`);
      const b = await createTask(owner, workspaceId, projectId, `Beta ${i}`);

      const [r1, r2] = await Promise.all([
        owner.post(depUrl(workspaceId, projectId, a.id)).send({ dependsOnTaskId: b.id }),
        owner.post(depUrl(workspaceId, projectId, b.id)).send({ dependsOnTaskId: a.id }),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const failed = r1.status === 409 ? r1 : r2;
      expect(failed.body.error.code).toBe('DEPENDENCY_CYCLE');
    }

    // 2. Concurrent 3-way triangle: X -> Y, Y -> Z, Z -> X
    const x = await createTask(owner, workspaceId, projectId, 'Node X');
    const y = await createTask(owner, workspaceId, projectId, 'Node Y');
    const z = await createTask(owner, workspaceId, projectId, 'Node Z');

    const triResults = await Promise.all([
      owner.post(depUrl(workspaceId, projectId, x.id)).send({ dependsOnTaskId: y.id }),
      owner.post(depUrl(workspaceId, projectId, y.id)).send({ dependsOnTaskId: z.id }),
      owner.post(depUrl(workspaceId, projectId, z.id)).send({ dependsOnTaskId: x.id }),
    ]);

    const triCreated = triResults.filter((r) => r.status === 201);
    const triRejected = triResults.filter(
      (r) => r.status === 409 && r.body.error.code === 'DEPENDENCY_CYCLE'
    );
    expect(triCreated).toHaveLength(2);
    expect(triRejected).toHaveLength(1);

    const allEdges = await TaskDependency.find({ workspaceId, projectId })
      .select('taskId dependsOnTaskId')
      .lean();
    expect(
      hasCycle(
        allEdges.map((e) => ({
          taskId: e.taskId.toString(),
          dependsOnTaskId: e.dependsOnTaskId.toString(),
        }))
      )
    ).toBe(false);
  });

  it('rolls back both dependency insert and project version increment on transaction failure and emits no side effects', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'rb-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'RB WS' })).body.data
      .workspace.id;
    const projectId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'RB Proj' })
    ).body.data.project.id;

    const a = await createTask(owner, workspaceId, projectId, 'Task A');
    const b = await createTask(owner, workspaceId, projectId, 'Task B');

    const beforeProj = await Project.findById(projectId).select('+dependencyGraphVersion').lean();
    const initialVersion = beforeProj?.dependencyGraphVersion ?? 0;

    await expect(
      withProjectDependencyTransaction(workspaceId, projectId, async (session) => {
        await TaskDependency.create(
          [
            {
              workspaceId,
              projectId,
              taskId: b.id,
              dependsOnTaskId: a.id,
              createdBy: ownerUser.id,
            },
          ],
          { session }
        );
        throw new Error('Simulated failure before commit');
      })
    ).rejects.toThrow('Simulated failure before commit');

    // Both the edge creation AND the dependencyGraphVersion bump must be rolled back.
    expect(await TaskDependency.countDocuments({ workspaceId, projectId })).toBe(0);
    const afterProj = await Project.findById(projectId).select('+dependencyGraphVersion').lean();
    expect(afterProj?.dependencyGraphVersion ?? 0).toBe(initialVersion);
    expect(
      await ActivityLog.countDocuments({ workspaceId, projectId, action: 'DEPENDENCY_ADDED' })
    ).toBe(0);

    // Ensure session cleanup failures do not mask the primary error.
    const realStartSession = mongoose.startSession.bind(mongoose);
    vi.spyOn(mongoose, 'startSession').mockImplementationOnce(async () => {
      const session = await realStartSession();
      vi.spyOn(session, 'endSession').mockRejectedValueOnce(new Error('End session boom'));
      return session;
    });

    await expect(
      withProjectDependencyTransaction(workspaceId, projectId, async () => {
        throw new Error('Primary domain error');
      })
    ).rejects.toThrow('Primary domain error');
  });

  it('retries transient WriteConflict errors, does not block separate projects, and fails fast on standalone unsupported errors', async () => {
    const { agent: owner } = await registerAgent('Owner', 'tx-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'TX WS' })).body.data
      .workspace.id;
    const projAId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Proj A' })
    ).body.data.project.id;
    const projBId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Proj B' })
    ).body.data.project.id;

    // Separate projects proceed concurrently inside independent transactions.
    let releaseA!: () => void;
    let aReady!: () => void;
    const holdA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const waitA = new Promise<void>((resolve) => {
      aReady = resolve;
    });

    const txA = withProjectDependencyTransaction(workspaceId, projAId, async () => {
      aReady();
      await holdA;
      return 'A-ok';
    });
    await waitA;
    const txB = await withProjectDependencyTransaction(workspaceId, projBId, async () => 'B-ok');
    expect(txB).toBe('B-ok');
    releaseA();
    expect(await txA).toBe('A-ok');

    // Transient WriteConflict (code 112) retries and succeeds on next attempt.
    let attempts = 0;
    const retryResult = await withProjectDependencyTransaction(workspaceId, projAId, async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = Object.assign(new Error('WriteConflict'), {
          code: 112,
          errorLabels: ['TransientTransactionError'],
        });
        throw err;
      }
      return 'recovered';
    });
    expect(attempts).toBe(2);
    expect(retryResult).toBe('recovered');

    // Standalone MongoDB code 20 fails fast with 503 TRANSACTIONS_UNSUPPORTED (no fallback).
    await expect(
      withProjectDependencyTransaction(workspaceId, projAId, async () => {
        throw Object.assign(
          new Error('Transaction numbers are only allowed on a replica set member or mongos'),
          { code: 20 }
        );
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'TRANSACTIONS_UNSUPPORTED' });
  });

  it('blocks IN_PROGRESS, REVIEW, and DONE transitions when prerequisites are incomplete, allows TODO, and unblocks when prerequisite is DONE', async () => {
    const { agent: owner } = await registerAgent('Owner', 'gate-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'Gate WS' })).body.data
      .workspace.id;
    const projectId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Gate Proj' })
    ).body.data.project.id;

    const prereq = await createTask(owner, workspaceId, projectId, 'Write Spec');
    const child = await createTask(owner, workspaceId, projectId, 'Implement Feature');

    await owner
      .post(depUrl(workspaceId, projectId, child.id))
      .send({ dependsOnTaskId: prereq.id });

    for (const blockedStatus of ['IN_PROGRESS', 'REVIEW', 'DONE']) {
      const res = await owner
        .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${child.id}`)
        .send({ status: blockedStatus });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DEPENDENCY_BLOCKED');
      expect(res.body.error.details.blockingTasks).toEqual([
        expect.objectContaining({ id: prereq.id, title: 'Write Spec', status: 'TODO' }),
      ]);
    }

    const todoUpdate = await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${child.id}`)
      .send({ status: 'TODO', title: 'Implement Feature v2' });
    expect(todoUpdate.status).toBe(200);

    expect(
      (
        await owner
          .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${prereq.id}`)
          .send({ status: 'DONE' })
      ).status
    ).toBe(200);

    for (const status of ['IN_PROGRESS', 'REVIEW', 'DONE']) {
      const okRes = await owner
        .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${child.id}`)
        .send({ status });
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.task.status).toBe(status);
    }
  });

  it('enforces archived-project write protection and MEMBER project-access rules', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'auth-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'Auth WS' })).body.data
      .workspace.id;

    const { agent: member, user: memUser } = await registerAgent('Member', 'auth-mem@sync.dev');
    await joinWorkspace(workspaceId, ownerUser.id, 'auth-mem@sync.dev', member, 'MEMBER');

    const assignedProj = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
        name: 'Assigned',
        memberIds: [memUser.id],
      })
    ).body.data.project;
    const unassignedProj = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Private' })
    ).body.data.project;

    const a1 = await createTask(owner, workspaceId, assignedProj.id, 'A1');
    const a2 = await createTask(owner, workspaceId, assignedProj.id, 'A2');
    const p1 = await createTask(owner, workspaceId, unassignedProj.id, 'P1');
    const p2 = await createTask(owner, workspaceId, unassignedProj.id, 'P2');

    expect(
      (
        await member
          .post(depUrl(workspaceId, assignedProj.id, a2.id))
          .send({ dependsOnTaskId: a1.id })
      ).status
    ).toBe(201);
    expect((await member.get(depUrl(workspaceId, assignedProj.id, a2.id))).status).toBe(200);

    expect((await member.get(depUrl(workspaceId, unassignedProj.id, p1.id))).status).toBe(403);
    expect(
      (
        await member
          .post(depUrl(workspaceId, unassignedProj.id, p2.id))
          .send({ dependsOnTaskId: p1.id })
      ).status
    ).toBe(403);

    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${assignedProj.id}/archive`)
      .send({ archived: true });

    const archAdd = await owner
      .post(depUrl(workspaceId, assignedProj.id, a1.id))
      .send({ dependsOnTaskId: a2.id });
    expect(archAdd.status).toBe(400);
    expect(archAdd.body.error.code).toBe('PROJECT_ARCHIVED');

    const archDel = await owner.delete(depUrl(workspaceId, assignedProj.id, a2.id, a1.id));
    expect(archDel.status).toBe(400);
    expect(archDel.body.error.code).toBe('PROJECT_ARCHIVED');

    expect((await owner.get(depUrl(workspaceId, assignedProj.id, a2.id))).status).toBe(200);
  });

  it('cleans up dependency edges on task deletion and solo-workspace account deletion while preserving shared workspaces', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'clean-own@sync.dev');
    const sharedWsId = (await owner.post('/api/workspaces').send({ name: 'Shared WS' })).body.data
      .workspace.id;

    const { agent: member, user: memUser } = await registerAgent('Member', 'clean-mem@sync.dev');
    await joinWorkspace(sharedWsId, ownerUser.id, 'clean-mem@sync.dev', member, 'MEMBER');

    const soloWsId = (await member.post('/api/workspaces').send({ name: 'Solo WS' })).body.data
      .workspace.id;
    const soloProjId = (
      await member.post(`/api/workspaces/${soloWsId}/projects`).send({ name: 'Solo Proj' })
    ).body.data.project.id;
    const s1 = await createTask(member, soloWsId, soloProjId, 'Solo 1');
    const s2 = await createTask(member, soloWsId, soloProjId, 'Solo 2');
    await member.post(depUrl(soloWsId, soloProjId, s2.id)).send({ dependsOnTaskId: s1.id });

    const sharedProjId = (
      await owner.post(`/api/workspaces/${sharedWsId}/projects`).send({
        name: 'Shared Proj',
        memberIds: [memUser.id],
      })
    ).body.data.project.id;
    const t1 = await createTask(owner, sharedWsId, sharedProjId, 'Shared 1');
    const t2 = await createTask(owner, sharedWsId, sharedProjId, 'Shared 2');
    const t3 = await createTask(owner, sharedWsId, sharedProjId, 'Shared 3');
    await member.post(depUrl(sharedWsId, sharedProjId, t2.id)).send({ dependsOnTaskId: t1.id });
    await owner.post(depUrl(sharedWsId, sharedProjId, t3.id)).send({ dependsOnTaskId: t2.id });

    const delAcct = await member.delete('/api/auth/account').send({ password: 'Password123' });
    expect(delAcct.status).toBe(200);
    expect(await TaskDependency.countDocuments({ workspaceId: soloWsId })).toBe(0);
    expect(await TaskDependency.countDocuments({ workspaceId: sharedWsId })).toBe(2);

    const delTask = await owner.delete(
      `/api/workspaces/${sharedWsId}/projects/${sharedProjId}/tasks/${t2.id}`
    );
    expect(delTask.status).toBe(200);
    expect(await TaskDependency.countDocuments({ workspaceId: sharedWsId })).toBe(0);
  });

  it('delivers dependency:updated Socket.IO events only to authorized project room members', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'sock-own@sync.dev');
    const workspaceId = (await owner.post('/api/workspaces').send({ name: 'Sock WS' })).body.data
      .workspace.id;

    const { agent: memA, cookie: memACookie, user: memAUser } = await registerAgent(
      'Member A',
      'sock-a@sync.dev'
    );
    const { agent: memB, cookie: memBCookie } = await registerAgent('Member B', 'sock-b@sync.dev');

    await joinWorkspace(workspaceId, ownerUser.id, 'sock-a@sync.dev', memA, 'MEMBER');
    await joinWorkspace(workspaceId, ownerUser.id, 'sock-b@sync.dev', memB, 'MEMBER');

    const projId = (
      await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
        name: 'Private Dep Board',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;

    const t1 = await createTask(owner, workspaceId, projId, 'Prereq');
    const t2 = await createTask(owner, workspaceId, projId, 'Child');

    const memASock = await connectSocket(memACookie);
    const memBSock = await connectSocket(memBCookie);

    try {
      expect(
        (await emitWithAck(memASock, 'project:join', { workspaceId, projectId: projId })).ok
      ).toBe(true);
      expect(
        (await emitWithAck(memBSock, 'project:join', { workspaceId, projectId: projId })).error
      ).toBe('PROJECT_FORBIDDEN');

      const noLeakB = expectNoEvent(memBSock, 'dependency:updated');
      const addedEvtP = waitForEvent<{
        workspaceId: string;
        projectId: string;
        data: { taskId: string; dependsOnTaskId: string; action: string };
      }>(memASock, 'dependency:updated');

      await owner.post(depUrl(workspaceId, projId, t2.id)).send({ dependsOnTaskId: t1.id });
      const addedEvt = await addedEvtP;
      expect(addedEvt.workspaceId).toBe(workspaceId);
      expect(addedEvt.projectId).toBe(projId);
      expect(addedEvt.data).toEqual({ taskId: t2.id, dependsOnTaskId: t1.id, action: 'ADDED' });
      await noLeakB;

      const removedEvtP = waitForEvent<{ data: { action: string } }>(
        memASock,
        'dependency:updated'
      );
      await owner.delete(depUrl(workspaceId, projId, t2.id, t1.id));
      expect((await removedEvtP).data.action).toBe('REMOVED');
    } finally {
      memASock.disconnect();
      memBSock.disconnect();
    }
  });
});
