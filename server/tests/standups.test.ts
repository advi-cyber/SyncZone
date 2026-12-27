import http from 'http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Invitation } from '../src/models/Invitation';
import { Notification } from '../src/models/Notification';
import { StandupUpdate } from '../src/models/StandupUpdate';
import { closeSocketServer, initSocketServer } from '../src/socket';
import { clearAllPresence } from '../src/socket/presenceStore';
import { generateSecureToken, hashToken } from '../src/utils/tokens';
import { getLocalDateKey, isValidIanaTimezone } from '../src/utils/timezone';

let mongod: MongoMemoryServer;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

const JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-standups';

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
  await StandupUpdate.init();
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

describe('Phase 4 Milestone 4 — Async Daily Standups & Workspace Timezone', () => {
  it('validates IANA timezones and computes accurate local calendar date boundaries', () => {
    expect(isValidIanaTimezone('UTC')).toBe(true);
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('America/Los_Angeles')).toBe(true);
    expect(isValidIanaTimezone('Invalid/Timezone')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);

    // 2026-12-27 20:00 UTC is already 2026-12-28 01:30 in Asia/Kolkata (UTC+5:30),
    // and still 2026-12-27 12:00 in America/Los_Angeles (UTC-8).
    const instant = new Date('2026-12-27T20:00:00.000Z');
    expect(getLocalDateKey(instant, 'UTC')).toBe('2026-12-27');
    expect(getLocalDateKey(instant, 'Asia/Kolkata')).toBe('2026-12-28');
    expect(getLocalDateKey(instant, 'America/Los_Angeles')).toBe('2026-12-27');
  });

  it('enforces OWNER/ADMIN timezone updates, preserves timezone snapshots, and rejects invalid zones', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'tz-own@sync.dev');
    const wsId = (
      await owner.post('/api/workspaces').send({ name: 'TZ Space', timezone: 'UTC' })
    ).body.data.workspace.id;

    const { agent: mem } = await registerAgent('Member', 'tz-mem@sync.dev');
    await joinWorkspace(wsId, ownerUser.id, 'tz-mem@sync.dev', mem, 'MEMBER');

    // Invalid timezone rejected
    const badTz = await owner
      .patch(`/api/workspaces/${wsId}`)
      .send({ name: 'TZ Space', timezone: 'Mars/Olympus_Mons' });
    expect(badTz.status).toBe(400);

    // MEMBER cannot change workspace timezone
    const memTz = await mem
      .patch(`/api/workspaces/${wsId}`)
      .send({ name: 'TZ Space', timezone: 'Asia/Kolkata' });
    expect(memTz.status).toBe(403);

    // Submit standup under UTC snapshot
    const utcSubmit = await owner.post(`/api/workspaces/${wsId}/standups`).send({
      yesterday: 'Built M3',
      today: 'Build M4',
      blockers: '',
    });
    expect(utcSubmit.status).toBe(201);
    expect(utcSubmit.body.data.entry.timezone).toBe('UTC');
    const originalDate = utcSubmit.body.data.entry.standupDate;

    // OWNER updates workspace timezone to Asia/Kolkata -> historical entry keeps UTC snapshot
    const okTz = await owner
      .patch(`/api/workspaces/${wsId}`)
      .send({ name: 'TZ Space', timezone: 'Asia/Kolkata' });
    expect(okTz.status).toBe(200);
    expect(okTz.body.data.workspace.timezone).toBe('Asia/Kolkata');

    const stored = await owner.get(`/api/workspaces/${wsId}/standups?date=${originalDate}`);
    expect(stored.status).toBe(200);
    expect(stored.body.data.timezone).toBe('Asia/Kolkata');
    expect(stored.body.data.entries[0].timezone).toBe('UTC');
  });

  it('prevents duplicate and concurrent standups, tracks missing members, enforces strict author/today edit rules, and emits notifications + live Socket.IO events', async () => {
    const { agent: owner, cookie: ownerCookie, user: ownerUser } = await registerAgent(
      'Owner',
      'st-own@sync.dev'
    );
    const wsId = (await owner.post('/api/workspaces').send({ name: 'Standup WS' })).body.data
      .workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Alex', 'st-a@sync.dev');
    const { agent: memB } = await registerAgent('Maya', 'st-b@sync.dev');
    const { agent: outsider, cookie: outsiderCookie } = await registerAgent(
      'Outsider',
      'st-out@sync.dev'
    );
    await outsider.post('/api/workspaces').send({ name: 'Other WS' });

    await joinWorkspace(wsId, ownerUser.id, 'st-a@sync.dev', memA, 'MEMBER');
    await joinWorkspace(wsId, ownerUser.id, 'st-b@sync.dev', memB, 'MEMBER');

    const ownerSock = await connectSocket(ownerCookie);
    const outSock = await connectSocket(outsiderCookie);

    try {
      expect((await emitWithAck(ownerSock, 'workspace:join', { workspaceId: wsId })).ok).toBe(true);
      expect((await emitWithAck(outSock, 'workspace:join', { workspaceId: wsId })).error).toBe(
        'WORKSPACE_FORBIDDEN'
      );

      // Concurrent duplicate submission by memA -> strictly [201, 409]
      const noLeakOut = expectNoEvent(outSock, 'standup:submitted');
      const submittedEvtP = waitForEvent<{ data: { entry: { id: string; blockers: string } } }>(
        ownerSock,
        'standup:submitted'
      );

      const [r1, r2] = await Promise.all([
        memA.post(`/api/workspaces/${wsId}/standups`).send({
          yesterday: 'Fixed bug A',
          today: 'Ship feature B',
          blockers: 'Waiting on staging DB',
        }),
        memA.post(`/api/workspaces/${wsId}/standups`).send({
          yesterday: 'Duplicate race',
          today: 'Should fail',
          blockers: '',
        }),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const winner = r1.status === 201 ? r1 : r2;
      const loser = r1.status === 409 ? r1 : r2;
      expect(loser.body.error.code).toBe('STANDUP_ALREADY_SUBMITTED');

      const standupId = winner.body.data.entry.id;
      await submittedEvtP;
      await noLeakOut;

      // Only 1 row in DB; notifications sent to owner & Maya (NOT self)
      expect(await StandupUpdate.countDocuments({ workspaceId: wsId })).toBe(1);
      expect(
        await Notification.countDocuments({
          workspaceId: wsId,
          type: 'STANDUP_SUBMITTED',
          recipientId: memAUser.id,
        })
      ).toBe(0);
      expect(
        await Notification.countDocuments({
          workspaceId: wsId,
          type: 'STANDUP_SUBMITTED',
        })
      ).toBe(2);

      // Missing members calculation & data minimization (no email exposed)
      const dash = await owner.get(`/api/workspaces/${wsId}/standups`);
      expect(dash.status).toBe(200);
      expect(dash.body.data.summary).toEqual({
        totalMembers: 3,
        submittedCount: 1,
        missingCount: 2,
        blockerCount: 1,
      });
      expect(dash.body.data.entries[0].author).not.toHaveProperty('email');
      expect(dash.body.data.missingMembers[0]).not.toHaveProperty('email');

      // Outsider denied
      expect((await outsider.get(`/api/workspaces/${wsId}/standups`)).status).toBe(403);

      // Nobody else — not even OWNER — can edit memA's standup
      const ownerEdit = await owner
        .patch(`/api/workspaces/${wsId}/standups/${standupId}`)
        .send({ today: 'Tampered' });
      expect(ownerEdit.status).toBe(403);
      expect(ownerEdit.body.error.code).toBe('STANDUP_EDIT_FORBIDDEN');

      // memA can edit their own today's standup + emits standup:updated
      const updatedEvtP = waitForEvent<{ data: { entry: { today: string; blockers: string } } }>(
        ownerSock,
        'standup:updated'
      );
      const editRes = await memA
        .patch(`/api/workspaces/${wsId}/standups/${standupId}`)
        .send({ today: 'Shipped feature B', blockers: '' });
      expect(editRes.status).toBe(200);
      expect(editRes.body.data.entry.today).toBe('Shipped feature B');
      expect((await updatedEvtP).data.entry.blockers).toBe('');

      // Historical (past-day) standup cannot be edited
      await StandupUpdate.create({
        workspaceId: wsId,
        userId: memAUser.id,
        standupDate: '2026-01-01',
        timezone: 'UTC',
        yesterday: 'Old yesterday',
        today: 'Old today',
        blockers: '',
      });
      const oldRow = await StandupUpdate.findOne({ workspaceId: wsId, standupDate: '2026-01-01' });
      const oldEdit = await memA
        .patch(`/api/workspaces/${wsId}/standups/${oldRow!._id.toString()}`)
        .send({ today: 'Rewrite history' });
      expect(oldEdit.status).toBe(409);
      expect(oldEdit.body.error.code).toBe('STANDUP_NOT_EDITABLE');

      // History pagination
      const hist = await owner.get(`/api/workspaces/${wsId}/standups/history?limit=1`);
      expect(hist.status).toBe(200);
      expect(hist.body.data.days).toHaveLength(1);
      expect(hist.body.data.nextCursor).toBeTruthy();

      // Account deletion preserves shared workspace standup as Deleted user & cleans solo workspace
      const soloWsId = (await memA.post('/api/workspaces').send({ name: 'Solo WS' })).body.data
        .workspace.id;
      await memA.post(`/api/workspaces/${soloWsId}/standups`).send({
        yesterday: 'Solo y',
        today: 'Solo t',
      });
      expect((await memA.delete('/api/auth/account').send({ password: 'Password123' })).status).toBe(
        200
      );
      expect(await StandupUpdate.countDocuments({ workspaceId: soloWsId })).toBe(0);
      const afterDel = await owner.get(`/api/workspaces/${wsId}/standups`);
      expect(afterDel.body.data.entries[0].author.name).toBe('Deleted user');
    } finally {
      ownerSock.disconnect();
      outSock.disconnect();
    }
  });
});
