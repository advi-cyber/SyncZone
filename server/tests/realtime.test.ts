import http from 'http';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Invitation } from '../src/models/Invitation';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-realtime';

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.CLIENT_URL = 'http://localhost:5173';
  process.env.BCRYPT_SALT_ROUNDS = '4';
  process.env.COOKIE_NAME = 'synczone_token';
  resetEnvCache();

  await connectDatabase(process.env.MONGO_URI);
  app = createApp();
  httpServer = http.createServer(app);
  initSocketServer(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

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
  await mongod.stop();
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

function connectSocket(cookie?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      autoConnect: true,
      reconnection: false,
      extraHeaders: cookie ? { Cookie: cookie } : undefined,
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

describe('Socket.IO Server, Authorization, Presence & Realtime Events', () => {
  it('authenticates with valid cookie and rejects missing, invalid, expired, and revoked tokens', async () => {
    // Missing cookie
    await expect(connectSocket()).rejects.toThrow('AUTH_REQUIRED');

    // Invalid JWT
    await expect(connectSocket('synczone_token=not-a-valid-jwt')).rejects.toThrow(
      'SESSION_EXPIRED'
    );

    const { agent, cookie, user } = await registerAgent('Socket User', 'sock@rt.dev');

    // Expired JWT
    const expiredJwt = jwt.sign(
      { sub: user.id, email: user.email, tokenVersion: 0 },
      JWT_SECRET,
      { expiresIn: -10 }
    );
    await expect(connectSocket(`synczone_token=${expiredJwt}`)).rejects.toThrow('SESSION_EXPIRED');

    // Valid cookie connects cleanly
    const s1 = await connectSocket(cookie);
    expect(s1.connected).toBe(true);
    s1.disconnect();

    // Password change increments tokenVersion -> old cookie must be rejected
    await agent.patch('/api/auth/change-password').send({
      currentPassword: 'Password123',
      newPassword: 'NewPassword456',
    });
    await expect(connectSocket(cookie)).rejects.toThrow('SESSION_REVOKED');
  });

  it('validates payloads and enforces workspace/project room authorization and cross-workspace isolation', async () => {
    const { agent: owner, cookie: ownerCookie, user: ownerUser } = await registerAgent(
      'Owner',
      'own@room.dev'
    );
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Room Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: memA, cookie: memACookie, user: memAUser } = await registerAgent(
      'Member A',
      'mema@room.dev'
    );
    const { agent: memB, cookie: memBCookie } = await registerAgent('Member B', 'memb@room.dev');
    const { agent: outsider, cookie: outsiderCookie } = await registerAgent(
      'Outsider',
      'out@room.dev'
    );
    await outsider.post('/api/workspaces').send({ name: 'Other Space' });

    await joinWorkspace(workspaceId, ownerUser.id, 'mema@room.dev', memA, 'MEMBER');
    await joinWorkspace(workspaceId, ownerUser.id, 'memb@room.dev', memB, 'MEMBER');

    const privateProjRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Secret Project',
      memberIds: [memAUser.id],
    });
    const privateProjectId = privateProjRes.body.data.project.id;

    const ownerSock = await connectSocket(ownerCookie);
    const memASock = await connectSocket(memACookie);
    const memBSock = await connectSocket(memBCookie);
    const outSock = await connectSocket(outsiderCookie);

    try {
      // Payload validation
      expect((await emitWithAck(ownerSock, 'workspace:join', { workspaceId: 'bad' })).ok).toBe(false);
      expect(
        (await emitWithAck(ownerSock, 'project:join', { workspaceId, projectId: 'bad' })).ok
      ).toBe(false);

      // Workspace authorization
      expect((await emitWithAck(ownerSock, 'workspace:join', { workspaceId })).ok).toBe(true);
      expect((await emitWithAck(outSock, 'workspace:join', { workspaceId })).error).toBe(
        'WORKSPACE_FORBIDDEN'
      );

      // Project authorization
      expect(
        (await emitWithAck(memASock, 'project:join', { workspaceId, projectId: privateProjectId }))
          .ok
      ).toBe(true);
      expect(
        (await emitWithAck(memBSock, 'project:join', { workspaceId, projectId: privateProjectId }))
          .error
      ).toBe('PROJECT_FORBIDDEN');
      expect(
        (await emitWithAck(outSock, 'project:join', { workspaceId, projectId: privateProjectId }))
          .error
      ).toBe('WORKSPACE_FORBIDDEN');

      // Private project update must NOT leak to unassigned memB or outsider
      const noLeakMemB = expectNoEvent(memBSock, 'project:updated');
      const noLeakOut = expectNoEvent(outSock, 'project:updated');
      const memAProjectUpdate = waitForEvent<{
        eventId: string;
        occurredAt: string;
        data: { project: { name: string } };
      }>(memASock, 'project:updated');

      await owner
        .patch(`/api/workspaces/${workspaceId}/projects/${privateProjectId}`)
        .send({ name: 'Top Secret Renamed' });

      const projEvt = await memAProjectUpdate;
      expect(projEvt.eventId).toBeTruthy();
      expect(projEvt.data.project.name).toBe('Top Secret Renamed');
      await Promise.all([noLeakMemB, noLeakOut]);
    } finally {
      ownerSock.disconnect();
      memASock.disconnect();
      memBSock.disconnect();
      outSock.disconnect();
    }
  });

  it('delivers task, comment, activity, and notification events and emits nothing on failed writes', async () => {
    const { agent: owner, cookie: ownerCookie, user: ownerUser } = await registerAgent(
      'Owner',
      'own@evt.dev'
    );
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Event Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: memA, cookie: memACookie, user: memAUser } = await registerAgent(
      'Member A',
      'mema@evt.dev'
    );
    await joinWorkspace(workspaceId, ownerUser.id, 'mema@evt.dev', memA, 'MEMBER');

    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Live Board',
      memberIds: [memAUser.id],
    });
    const projectId = projRes.body.data.project.id;

    const memASock = await connectSocket(memACookie);
    const ownerSock = await connectSocket(ownerCookie);

    try {
      await emitWithAck(memASock, 'workspace:join', { workspaceId });
      await emitWithAck(memASock, 'project:join', { workspaceId, projectId });
      await emitWithAck(ownerSock, 'project:join', { workspaceId, projectId });

      // Failed DB write must emit NOTHING
      const noTaskOnFailure = expectNoEvent(memASock, 'task:created');
      const badCreate = await owner
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
        .send({ title: 'X' });
      expect(badCreate.status).toBe(400);
      await noTaskOnFailure;

      // task:created + notification:new + activity:created
      const taskCreatedP = waitForEvent<{
        eventId: string;
        occurredAt: string;
        workspaceId: string;
        projectId: string;
        actorId: string;
        data: { task: { id: string; title: string } };
      }>(memASock, 'task:created');
      const notifNewP = waitForEvent<{
        data: { notification: { id: string; type: string }; unreadCount: number };
      }>(memASock, 'notification:new');
      const activityP = waitForEvent<{ data: { activity: { action: string } } }>(
        memASock,
        'activity:created'
      );

      const createRes = await owner
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
        .send({ title: 'Realtime Task', assigneeId: memAUser.id });
      const taskId = createRes.body.data.task.id;

      const [taskEvt, notifEvt, actEvt] = await Promise.all([
        taskCreatedP,
        notifNewP,
        activityP,
      ]);
      expect(taskEvt.eventId).toBeTruthy();
      expect(taskEvt.workspaceId).toBe(workspaceId);
      expect(taskEvt.projectId).toBe(projectId);
      expect(taskEvt.actorId).toBe(ownerUser.id);
      expect(taskEvt.data.task.title).toBe('Realtime Task');
      expect(notifEvt.data.notification.type).toBe('TASK_ASSIGNED');
      expect(notifEvt.data.unreadCount).toBe(1);
      expect(actEvt.data.activity.action).toBe('TASK_CREATED');

      // notification:updated when marked read
      const notifUpdatedP = waitForEvent<{ data: { notificationId: string; unreadCount: number } }>(
        memASock,
        'notification:updated'
      );
      await memA.patch(`/api/notifications/${notifEvt.data.notification.id}/read`);
      const updatedNotif = await notifUpdatedP;
      expect(updatedNotif.data.unreadCount).toBe(0);

      // task:updated
      const taskUpdatedP = waitForEvent<{ data: { task: { status: string } } }>(
        ownerSock,
        'task:updated'
      );
      await memA
        .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`)
        .send({ status: 'IN_PROGRESS' });
      expect((await taskUpdatedP).data.task.status).toBe('IN_PROGRESS');

      // comment:created & comment:deleted
      const commentCreatedP = waitForEvent<{ data: { comment: { id: string; content: string } } }>(
        memASock,
        'comment:created'
      );
      const commentRes = await owner
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
        .send({ content: 'Live comment!' });
      const commentEvt = await commentCreatedP;
      expect(commentEvt.data.comment.content).toBe('Live comment!');

      const commentDeletedP = waitForEvent<{ data: { commentId: string } }>(
        memASock,
        'comment:deleted'
      );
      await owner.delete(
        `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${commentRes.body.data.comment.id}`
      );
      expect((await commentDeletedP).data.commentId).toBe(commentRes.body.data.comment.id);

      // task:deleted
      const taskDeletedP = waitForEvent<{ data: { taskId: string } }>(memASock, 'task:deleted');
      await owner.delete(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`);
      expect((await taskDeletedP).data.taskId).toBe(taskId);
    } finally {
      memASock.disconnect();
      ownerSock.disconnect();
    }
  });

  it('tracks multi-tab presence accurately and evicts removed members immediately', async () => {
    const { agent: owner, cookie: ownerCookie, user: ownerUser } = await registerAgent(
      'Owner',
      'own@pres.dev'
    );
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Presence Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: mem, cookie: memCookie, user: memUser } = await registerAgent(
      'Member',
      'mem@pres.dev'
    );
    await joinWorkspace(workspaceId, ownerUser.id, 'mem@pres.dev', mem, 'MEMBER');

    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Presence Project',
      memberIds: [memUser.id],
    });
    const projectId = projRes.body.data.project.id;

    const ownerSock = await connectSocket(ownerCookie);
    const memTab1 = await connectSocket(memCookie);
    const memTab2 = await connectSocket(memCookie);

    try {
      const ownerJoin = await emitWithAck(ownerSock, 'workspace:join', { workspaceId });
      expect(ownerJoin.onlineUserIds).toEqual([ownerUser.id]);

      // Tab 1 joins -> owner receives presence:update online=true
      const onlineEvtP = waitForEvent<{
        data: { userId: string; online: boolean; onlineUserIds: string[] };
      }>(ownerSock, 'presence:update');
      const tab1Join = await emitWithAck(memTab1, 'workspace:join', { workspaceId });
      expect((tab1Join.onlineUserIds as string[]).sort()).toEqual(
        [ownerUser.id, memUser.id].sort()
      );
      const onlineEvt = await onlineEvtP;
      expect(onlineEvt.data.userId).toBe(memUser.id);
      expect(onlineEvt.data.online).toBe(true);

      // Tab 2 joins -> NO duplicate online broadcast
      const noDupOnline = expectNoEvent(ownerSock, 'presence:update');
      await emitWithAck(memTab2, 'workspace:join', { workspaceId });
      await noDupOnline;

      // Closing tab 1 keeps user online -> NO offline broadcast
      const noOfflineYet = expectNoEvent(ownerSock, 'presence:update');
      memTab1.disconnect();
      await noOfflineYet;

      // Tab 2 joins project room; removing member evicts socket immediately AND broadcasts offline
      await emitWithAck(memTab2, 'project:join', { workspaceId, projectId });
      const membersRes = await owner.get(`/api/workspaces/${workspaceId}/members`);
      const memRow = (membersRes.body.data.members as Array<{ id: string; userId: string }>).find(
        (m) => m.userId === memUser.id
      )!;

      const offlineEvtP = waitForEvent<{ data: { userId: string; online: boolean } }>(
        ownerSock,
        'presence:update'
      );
      await owner.delete(`/api/workspaces/${workspaceId}/members/${memRow.id}`);
      const offlineEvt = await offlineEvtP;
      expect(offlineEvt.data.userId).toBe(memUser.id);
      expect(offlineEvt.data.online).toBe(false);

      // Evicted member MUST NOT receive subsequent task events in that project
      const noTaskAfterEvict = expectNoEvent(memTab2, 'task:created');
      await owner
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
        .send({ title: 'After eviction' });
      await noTaskAfterEvict;
    } finally {
      ownerSock.disconnect();
      memTab1.disconnect();
      memTab2.disconnect();
    }
  });

  it('disconnects active sockets immediately when a user deletes their account', async () => {
    const { agent: solo, cookie: soloCookie } = await registerAgent('Solo', 'solo-disc@rt.dev');
    const sock = await connectSocket(soloCookie);
    expect(sock.connected).toBe(true);

    const disconnectedP = waitForEvent<string>(sock, 'disconnect');
    const delRes = await solo.delete('/api/auth/account').send({ password: 'Password123' });
    expect(delRes.status).toBe(200);
    await disconnectedP;
    expect(sock.connected).toBe(false);
  });
});
