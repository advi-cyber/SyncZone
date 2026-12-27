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
import { TaskDependency } from '../src/models/TaskDependency';
import {
  calculateTaskWorkloadScore,
  WORKLOAD_FORMULA,
} from '../src/services/workloadService';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let replSet: MongoMemoryReplSet;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-workload';

beforeAll(async () => {
  // Single-node WiredTiger replica set so atomic reassignment transactions run
  // identically to MongoDB Atlas (zero unsafe standalone fallback).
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
  await Promise.all([Project.init(), Task.init(), Blocker.init(), TaskDependency.init()]);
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
  return res.body.data.task as {
    id: string;
    title: string;
    status: string;
    assigneeId: string | null;
    updatedAt: string;
  };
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

describe('Phase 4 Milestone 3 — Smart Workload Balancer', () => {
  it('computes deterministic task scores excluding DONE and accounting for priority, status, deadlines, and open blockers', () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    const overdue = new Date('2026-12-13T00:00:00.000Z');
    const dueSoon = new Date('2026-12-17T00:00:00.000Z');

    expect(
      calculateTaskWorkloadScore({ status: 'DONE', priority: 'URGENT', dueDate: overdue }, 3, now)
        .total
    ).toBe(0);

    const heavy = calculateTaskWorkloadScore(
      { status: 'IN_PROGRESS', priority: 'HIGH', dueDate: overdue },
      2,
      now
    );
    expect(heavy).toMatchObject({
      base: WORKLOAD_FORMULA.priorityWeights.HIGH,
      statusBonus: WORKLOAD_FORMULA.statusBonuses.IN_PROGRESS,
      dueBonus: WORKLOAD_FORMULA.overdueBonus,
      blockerBonus: WORKLOAD_FORMULA.openBlockerBonus,
      total: 7.5,
      isOverdue: true,
      isDueSoon: false,
    });

    const reviewSoon = calculateTaskWorkloadScore(
      { status: 'REVIEW', priority: 'MEDIUM', dueDate: dueSoon },
      0,
      now
    );
    expect(reviewSoon.total).toBe(3.5);
    expect(reviewSoon.isDueSoon).toBe(true);
  });

  it('excludes DONE, omits member email, deprioritizes dependency-blocked tasks, warns in reasons, and applies confirmed reassignment', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'wl-own@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'WL WS' })).body.data
      .workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Alex Heavy', 'alex@sync.dev');
    const { agent: memB, cookie: memBCookie, user: memBUser } = await registerAgent(
      'Maya Light',
      'maya@sync.dev'
    );
    await joinWorkspace(wsId, ownerUser.id, 'alex@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'maya@sync.dev', memB, 'MEMBER');

    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Launch Board',
        memberIds: [memAUser.id, memBUser.id],
      })
    ).body.data.project.id;

    const pastDue = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const urgentTask = await createTask(owner, wsId, projId, 'Fix Outage', {
      priority: 'URGENT',
      status: 'IN_PROGRESS',
      assigneeId: memAUser.id,
      dueDate: pastDue,
    });
    await Blocker.create({
      workspaceId: wsId,
      projectId: projId,
      taskId: urgentTask.id,
      reason: 'Waiting on cloud vendor ticket',
      severity: 'CRITICAL',
      status: 'OPEN',
      reportedBy: memAUser.id,
    });

    // Lower-score TODO task that is dependency-blocked on urgentTask -> must be deprioritized
    const depBlockedTodo = await createTask(owner, wsId, projId, 'Deploy After Outage', {
      priority: 'LOW',
      status: 'TODO',
      assigneeId: memAUser.id,
    });
    await TaskDependency.create({
      workspaceId: wsId,
      projectId: projId,
      taskId: depBlockedTodo.id,
      dependsOnTaskId: urgentTask.id,
      createdBy: ownerUser.id,
    });

    const readyTask = await createTask(owner, wsId, projId, 'Update Changelog', {
      priority: 'MEDIUM',
      status: 'TODO',
      assigneeId: memAUser.id,
    });
    await createTask(owner, wsId, projId, 'Finished Item', {
      priority: 'URGENT',
      status: 'DONE',
      assigneeId: memAUser.id,
    });
    await createTask(owner, wsId, projId, 'Unassigned Idea', { priority: 'LOW', status: 'TODO' });

    const overviewRes = await owner.get(`/api/workspaces/${wsId}/workload`);
    expect(overviewRes.status).toBe(200);
    const overview = overviewRes.body.data;

    // Data minimization: member email must NOT be present in workload DTO
    for (const m of overview.members) {
      expect(m).not.toHaveProperty('email');
    }

    expect(overview.summary.unassignedActiveTasks).toBe(1);
    expect(overview.summary.totalActiveTasks).toBe(4);
    expect(overview.summary.overloadedCount).toBe(1);

    const alexRow = overview.members.find((m: { userId: string }) => m.userId === memAUser.id);
    expect(alexRow.level).toBe('OVERLOADED');
    expect(alexRow.completedCount).toBe(1);
    expect(alexRow.activeTaskCount).toBe(3);

    // Ready MEDIUM TODO task must be recommended BEFORE lower-score dependency-blocked LOW task
    expect(overview.recommendations.length).toBeGreaterThanOrEqual(2);
    const firstRec = overview.recommendations[0];
    expect(firstRec.task.id).toBe(readyTask.id);
    expect(firstRec.task.incompletePrerequisiteCount).toBe(0);

    const depRec = overview.recommendations.find(
      (r: { task: { id: string } }) => r.task.id === depBlockedTodo.id
    );
    expect(depRec).toBeDefined();
    expect(depRec.task.incompletePrerequisiteCount).toBe(1);
    expect(depRec.reasons.some((r: string) => /incomplete prerequisite/i.test(r))).toBe(true);

    // GET never auto-reassigns
    const taskStillAlex = await owner.get(
      `/api/workspaces/${wsId}/projects/${projId}/tasks/${readyTask.id}`
    );
    expect(taskStillAlex.body.data.task.assigneeId).toBe(memAUser.id);

    // Missing expectedUpdatedAt rejected with 400 validation error
    const missingTs = await owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
      projectId: projId,
      taskId: firstRec.task.id,
      fromAssigneeId: firstRec.fromMember.id,
      toAssigneeId: firstRec.toMember.id,
    });
    expect(missingTs.status).toBe(400);

    // Confirmed reassignment emits task:updated, logs activity, notifies Maya
    const memBSock = await connectSocket(memBCookie);
    try {
      await emitWithAck(memBSock, 'project:join', { workspaceId: wsId, projectId: projId });
      const taskUpdatedP = waitForEvent<{ data: { task: { id: string; assigneeId: string } } }>(
        memBSock,
        'task:updated'
      );

      const reassignRes = await owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
        projectId: projId,
        taskId: firstRec.task.id,
        fromAssigneeId: firstRec.fromMember.id,
        toAssigneeId: firstRec.toMember.id,
        expectedUpdatedAt: firstRec.task.updatedAt,
      });
      expect(reassignRes.status).toBe(200);
      expect(reassignRes.body.data.task.assigneeId).toBe(memBUser.id);

      const evt = await taskUpdatedP;
      expect(evt.data.task.id).toBe(readyTask.id);
      expect(evt.data.task.assigneeId).toBe(memBUser.id);

      expect(
        await ActivityLog.countDocuments({
          workspaceId: wsId,
          projectId: projId,
          taskId: readyTask.id,
          action: 'TASK_ASSIGNED',
        })
      ).toBe(1);
      expect(
        await Notification.countDocuments({
          workspaceId: wsId,
          recipientId: memBUser.id,
          type: 'TASK_ASSIGNED',
        })
      ).toBe(1);
    } finally {
      memBSock.disconnect();
    }
  });

  it('handles concurrent reassignments atomically and auto-adds OWNER target to project.memberIds inside the transaction', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'conc-wl@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Conc WL WS' })).body.data
      .workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Mem A', 'cwla@sync.dev');
    const { agent: memB, user: memBUser } = await registerAgent('Mem B', 'cwlb@sync.dev');
    const { agent: memC, user: memCUser } = await registerAgent('Mem C', 'cwlc@sync.dev');
    await joinWorkspace(wsId, ownerUser.id, 'cwla@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'cwlb@sync.dev', memB, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'cwlc@sync.dev', memC, 'MEMBER');

    // Only memA is initially on the project
    const projId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Atomic Board',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;

    const task = await createTask(owner, wsId, projId, 'Race Rebalance', {
      priority: 'HIGH',
      assigneeId: memAUser.id,
    });

    // Two concurrent reassignments targeting different teammates with the same expectedUpdatedAt
    const [r1, r2] = await Promise.all([
      owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
        projectId: projId,
        taskId: task.id,
        fromAssigneeId: memAUser.id,
        toAssigneeId: memBUser.id,
        expectedUpdatedAt: task.updatedAt,
      }),
      owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
        projectId: projId,
        taskId: task.id,
        fromAssigneeId: memAUser.id,
        toAssigneeId: memCUser.id,
        expectedUpdatedAt: task.updatedAt,
      }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.code).toBe('REASSIGN_CONFLICT');

    const winningTargetId = winner.body.data.task.assigneeId as string;
    const dbProject = await Project.findById(projId).select('memberIds').lean();
    const projMemberIds = (dbProject?.memberIds ?? []).map((id) => id.toString());
    expect(projMemberIds).toContain(winningTargetId);

    // Only the winning reassignment emits activity & notification
    expect(
      await ActivityLog.countDocuments({
        workspaceId: wsId,
        projectId: projId,
        taskId: task.id,
        action: 'TASK_ASSIGNED',
        'metadata.source': 'WORKLOAD_BALANCER',
      })
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        workspaceId: wsId,
        taskId: task.id,
        type: 'TASK_ASSIGNED',
        recipientId: { $in: [memBUser.id, memCUser.id] },
      })
    ).toBe(1);
  });

  it('enforces authorization, excludes archived projects from overview, and protects DONE/archived/validation cases', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'auth-wl@sync.dev');
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Auth WL WS' })).body.data
      .workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Mem A', 'wla@sync.dev');
    const { agent: memB, user: memBUser } = await registerAgent('Mem B', 'wlb@sync.dev');
    const { agent: outsider } = await registerAgent('Outsider', 'wlout@sync.dev');
    await outsider.post('/api/workspaces').send({ name: 'Other WS' });

    await joinWorkspace(wsId, ownerUser.id, 'wla@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'wlb@sync.dev', memB, 'MEMBER');

    const sharedProjId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Shared Proj',
        memberIds: [memAUser.id],
      })
    ).body.data.project.id;

    const privateProjId = (
      await owner.post(`/api/workspaces/${wsId}/projects`).send({
        name: 'Secret Proj',
        memberIds: [memBUser.id],
      })
    ).body.data.project.id;

    const sharedTask = await createTask(owner, wsId, sharedProjId, 'Shared Task', {
      priority: 'URGENT',
      assigneeId: ownerUser.id,
    });
    const privateTask = await createTask(owner, wsId, privateProjId, 'Private Secret Task', {
      priority: 'URGENT',
      assigneeId: memBUser.id,
    });
    const doneTask = await createTask(owner, wsId, sharedProjId, 'Completed Task', {
      status: 'DONE',
      assigneeId: ownerUser.id,
    });

    expect((await outsider.get(`/api/workspaces/${wsId}/workload`)).status).toBe(403);

    // Member A must NOT see private project task or private-only member Mem B
    const memAOverview = await memA.get(`/api/workspaces/${wsId}/workload`);
    expect(memAOverview.status).toBe(200);
    expect(memAOverview.body.data.summary.totalActiveTasks).toBe(1);
    const visibleUserIds = memAOverview.body.data.members.map((m: { userId: string }) => m.userId);
    expect(visibleUserIds).not.toContain(memBUser.id);
    expect(JSON.stringify(memAOverview.body.data)).not.toContain('Private Secret Task');

    expect(
      (await memA.get(`/api/workspaces/${wsId}/workload?projectId=${privateProjId}`)).status
    ).toBe(403);

    // Member A cannot reassign Owner's task
    const forbidTask = await memA.post(`/api/workspaces/${wsId}/workload/reassign`).send({
      projectId: sharedProjId,
      taskId: sharedTask.id,
      fromAssigneeId: ownerUser.id,
      toAssigneeId: memAUser.id,
      expectedUpdatedAt: sharedTask.updatedAt,
    });
    expect(forbidTask.status).toBe(403);
    expect(forbidTask.body.error.code).toBe('TASK_EDIT_FORBIDDEN');

    // Member A cannot reassign own task outside project.memberIds
    const memOwnTask = await createTask(memA, wsId, sharedProjId, 'Mem A Own', {
      assigneeId: memAUser.id,
    });
    const forbidTarget = await memA.post(`/api/workspaces/${wsId}/workload/reassign`).send({
      projectId: sharedProjId,
      taskId: memOwnTask.id,
      fromAssigneeId: memAUser.id,
      toAssigneeId: memBUser.id,
      expectedUpdatedAt: memOwnTask.updatedAt,
    });
    expect(forbidTarget.status).toBe(403);
    expect(forbidTarget.body.error.code).toBe('ASSIGNEE_NOT_IN_PROJECT');

    // Completed task rejected
    const doneErr = await owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
      projectId: sharedProjId,
      taskId: doneTask.id,
      fromAssigneeId: ownerUser.id,
      toAssigneeId: memAUser.id,
      expectedUpdatedAt: doneTask.updatedAt,
    });
    expect(doneErr.status).toBe(409);
    expect(doneErr.body.error.code).toBe('TASK_ALREADY_DONE');

    // Same assignee rejected
    expect(
      (
        await owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
          projectId: sharedProjId,
          taskId: sharedTask.id,
          fromAssigneeId: ownerUser.id,
          toAssigneeId: ownerUser.id,
          expectedUpdatedAt: sharedTask.updatedAt,
        })
      ).status
    ).toBe(400);

    // Archive shared project -> excluded from GET /workload AND blocks reassign
    await owner
      .patch(`/api/workspaces/${wsId}/projects/${sharedProjId}/archive`)
      .send({ archived: true });

    const archOverview = await owner.get(`/api/workspaces/${wsId}/workload?projectId=${sharedProjId}`);
    expect(archOverview.status).toBe(200);
    expect(archOverview.body.data.summary.totalActiveTasks).toBe(0);
    expect(archOverview.body.data.recommendations).toEqual([]);

    const archErr = await owner.post(`/api/workspaces/${wsId}/workload/reassign`).send({
      projectId: sharedProjId,
      taskId: sharedTask.id,
      fromAssigneeId: ownerUser.id,
      toAssigneeId: memAUser.id,
      expectedUpdatedAt: sharedTask.updatedAt,
    });
    expect(archErr.status).toBe(400);
    expect(archErr.body.error.code).toBe('PROJECT_ARCHIVED');

    // Private task untouched
    const privateAfter = await owner.get(
      `/api/workspaces/${wsId}/projects/${privateProjId}/tasks/${privateTask.id}`
    );
    expect(privateAfter.body.data.task.assigneeId).toBe(memBUser.id);
  });
});
