import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Invitation } from '../src/models/Invitation';
import { Project } from '../src/models/Project';
import { Subscription } from '../src/models/Subscription';
import { Task } from '../src/models/Task';
import { WorkspaceMember } from '../src/models/WorkspaceMember';
import { withWorkspaceQuotaLock } from '../src/utils/quotaLock';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-team1';
  process.env.CLIENT_URL = 'http://localhost:5173';
  process.env.BCRYPT_SALT_ROUNDS = '4';
  resetEnvCache();

  await connectDatabase(process.env.MONGO_URI);
  app = createApp();
});

afterEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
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
  return { agent, user: res.body.data.user };
}

async function createSeededInvitation(
  workspaceId: string,
  invitedBy: string,
  email: string,
  role: 'ADMIN' | 'MEMBER' = 'MEMBER',
  options?: { expiresInMs?: number; status?: 'PENDING' | 'REVOKED' | 'ACCEPTED' }
) {
  const rawToken = generateSecureToken();
  const inv = await Invitation.create({
    workspaceId,
    email: email.toLowerCase(),
    role,
    tokenHash: hashToken(rawToken),
    status: options?.status ?? 'PENDING',
    invitedBy,
    expiresAt: new Date(Date.now() + (options?.expiresInMs ?? 7 * 24 * 60 * 60 * 1000)),
  });
  return { rawToken, invitation: inv };
}

describe('Workspace Members, Invitations & Permissions API', () => {
  it('invites, previews, accepts single-use token, blocks reuse/wrong email/expired/revoked, and never exposes tokenHash', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'owner@team.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Team Alpha' });
    const workspaceId = wsRes.body.data.workspace.id;

    // OWNER creates invitation via API (in test mode devInviteUrl must NOT be returned)
    const createRes = await owner
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'member@team.dev', role: 'MEMBER' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.invitation.status).toBe('PENDING');
    expect(createRes.body.data.invitation.tokenHash).toBeUndefined();
    expect(createRes.body.data.devInviteUrl).toBeUndefined();

    // Duplicate pending invitation blocked
    const dupRes = await owner
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'member@team.dev', role: 'MEMBER' });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_INVITATION');

    // Seed an invitation with known raw token for end-to-end acceptance tests
    const { rawToken } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'alice@team.dev',
      'ADMIN'
    );

    const preview = await request(app).get(`/api/invitations/preview?token=${rawToken}`);
    expect(preview.status).toBe(200);
    expect(preview.body.data.invitation.workspaceName).toBe('Team Alpha');
    expect(preview.body.data.invitation.status).toBe('PENDING');
    expect(preview.body.data.invitation.tokenHash).toBeUndefined();

    // Wrong email cannot accept
    const { agent: bob } = await registerAgent('Bob', 'bob@team.dev');
    const wrongEmail = await bob.post('/api/invitations/accept').send({ token: rawToken });
    expect(wrongEmail.status).toBe(403);
    expect(wrongEmail.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');

    // Matching user accepts successfully
    const { agent: alice } = await registerAgent('Alice', 'alice@team.dev');
    const accepted = await alice.post('/api/invitations/accept').send({ token: rawToken });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.role).toBe('ADMIN');

    // Token is single-use: second attempt fails
    const reuse = await alice.post('/api/invitations/accept').send({ token: rawToken });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');

    // Inviting an already-joined member is rejected
    const alreadyMember = await owner
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'alice@team.dev', role: 'MEMBER' });
    expect(alreadyMember.status).toBe(409);
    expect(alreadyMember.body.error.code).toBe('ALREADY_MEMBER');

    // Expired invitation rejected
    const { rawToken: expiredToken } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'expired@team.dev',
      'MEMBER',
      { expiresInMs: -60000 }
    );
    const { agent: expUser } = await registerAgent('Exp', 'expired@team.dev');
    const expAccept = await expUser.post('/api/invitations/accept').send({ token: expiredToken });
    expect(expAccept.status).toBe(410);
    expect(expAccept.body.error.code).toBe('INVITATION_EXPIRED');

    // Revoked invitation rejected
    const { rawToken: revokedToken } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'revoked@team.dev',
      'MEMBER',
      { status: 'REVOKED' }
    );
    const { agent: revUser } = await registerAgent('Rev', 'revoked@team.dev');
    const revAccept = await revUser.post('/api/invitations/accept').send({ token: revokedToken });
    expect(revAccept.status).toBe(410);
    expect(revAccept.body.error.code).toBe('INVITATION_REVOKED');
  });

  it('enforces role hierarchy and prevents privilege escalation and OWNER removal', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'own@roles.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'RBAC Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    // Seed ADMIN and MEMBER
    const { rawToken: adminTok } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'admin@roles.dev',
      'ADMIN'
    );
    const { rawToken: memTok } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'member@roles.dev',
      'MEMBER'
    );
    const { agent: admin } = await registerAgent('Admin', 'admin@roles.dev');
    const { agent: member, user: memberUser } = await registerAgent('Member', 'member@roles.dev');
    await admin.post('/api/invitations/accept').send({ token: adminTok });
    await member.post('/api/invitations/accept').send({ token: memTok });

    // Create a project and assign a task to member
    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Core App',
      memberIds: [memberUser.id],
    });
    const projectId = projRes.body.data.project.id;
    const taskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .send({ title: 'Assigned work', assigneeId: memberUser.id });
    const taskId = taskRes.body.data.task.id;

    // List members to find member IDs
    const membersRes = await owner.get(`/api/workspaces/${workspaceId}/members`);
    const memberList = membersRes.body.data.members as Array<{ id: string; role: string; email: string }>;
    const ownerRow = memberList.find((m) => m.role === 'OWNER')!;
    const adminRow = memberList.find((m) => m.role === 'ADMIN')!;
    const memberRow = memberList.find((m) => m.role === 'MEMBER')!;

    // Cannot invite as OWNER
    const badRole = await owner
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'super@roles.dev', role: 'OWNER' });
    expect(badRole.status).toBe(400);

    // ADMIN cannot invite another ADMIN
    const adminInvAdmin = await admin
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'otheradmin@roles.dev', role: 'ADMIN' });
    expect(adminInvAdmin.status).toBe(403);

    // ADMIN can invite MEMBER
    const adminInvMem = await admin
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'newmem@roles.dev', role: 'MEMBER' });
    expect(adminInvMem.status).toBe(201);

    // ADMIN cannot change roles
    const adminRolePatch = await admin
      .patch(`/api/workspaces/${workspaceId}/members/${memberRow.id}/role`)
      .send({ role: 'ADMIN' });
    expect(adminRolePatch.status).toBe(403);

    // ADMIN cannot remove OWNER
    const adminRemoveOwner = await admin.delete(
      `/api/workspaces/${workspaceId}/members/${ownerRow.id}`
    );
    expect(adminRemoveOwner.status).toBe(403);

    // OWNER cannot modify own role
    const ownerDemoteSelf = await owner
      .patch(`/api/workspaces/${workspaceId}/members/${ownerRow.id}/role`)
      .send({ role: 'MEMBER' });
    expect(ownerDemoteSelf.status).toBe(403);

    // MEMBER cannot invite, view invites, remove members, or change roles
    expect(
      (
        await member
          .post(`/api/workspaces/${workspaceId}/invitations`)
          .send({ email: 'x@roles.dev', role: 'MEMBER' })
      ).status
    ).toBe(403);
    expect((await member.get(`/api/workspaces/${workspaceId}/invitations`)).status).toBe(403);
    expect(
      (await member.delete(`/api/workspaces/${workspaceId}/members/${adminRow.id}`)).status
    ).toBe(403);

    // OWNER promotes member -> ADMIN, then removes them and confirms task unassigned & project updated
    const promoted = await owner
      .patch(`/api/workspaces/${workspaceId}/members/${memberRow.id}/role`)
      .send({ role: 'ADMIN' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data.member.role).toBe('ADMIN');

    const removed = await owner.delete(`/api/workspaces/${workspaceId}/members/${memberRow.id}`);
    expect(removed.status).toBe(200);

    const updatedTask = await Task.findById(taskId).lean();
    expect(updatedTask?.assigneeId).toBeNull();
    const updatedProj = await Project.findById(projectId).lean();
    expect(updatedProj?.memberIds.map(String)).not.toContain(memberUser.id);
  });

  it('enforces FREE member quota safely under concurrent invitation requests', async () => {
    const { agent: owner } = await registerAgent('Owner', 'quota@team.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Quota Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    // FREE plan maxMembersPerWorkspace = 5 (1 owner + 4 pending invites max).
    // Fire 8 concurrent invites — exactly 4 should succeed, 4 should fail with PLAN_LIMIT_REACHED.
    const requests = Array.from({ length: 8 }, (_, idx) =>
      owner
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .send({ email: `invitee${idx}@team.dev`, role: 'MEMBER' })
    );

    const results = await Promise.all(requests);
    const succeeded = results.filter((r) => r.status === 201);
    const limited = results.filter(
      (r) => r.status === 403 && r.body.error.code === 'PLAN_LIMIT_REACHED'
    );

    expect(succeeded).toHaveLength(4);
    expect(limited).toHaveLength(4);

    const memberCount = await WorkspaceMember.countDocuments({ workspaceId });
    const pendingCount = await Invitation.countDocuments({ workspaceId, status: 'PENDING' });
    expect(memberCount + pendingCount).toBe(5);
  });

  it('never leaks devInviteUrl or invite tokens in production responses or logs', async () => {
    const { agent: owner } = await registerAgent('Prod Owner', 'prod@team.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Prod Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    // Extract session cookie while in HTTP test mode, then flip to production for the invite call.
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'prod@team.dev',
      password: 'Password123',
    });
    const sessionCookie = loginRes.headers['set-cookie'][0];

    const infoMessages: string[] = [];
    const origInfo = console.info;
    const origWarn = console.warn;
    console.info = (...args: unknown[]) => infoMessages.push(args.join(' '));
    console.warn = (...args: unknown[]) => infoMessages.push(args.join(' '));

    process.env.NODE_ENV = 'production';
    resetEnvCache();
    try {
      const invRes = await request(app)
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .set('Cookie', sessionCookie)
        .send({ email: 'guest@team.dev', role: 'MEMBER' });

      expect(invRes.status).toBe(201);
      expect(invRes.body.data.devInviteUrl).toBeUndefined();
      expect(invRes.body.data.invitation.tokenHash).toBeUndefined();
      const joinedLogs = infoMessages.join('\n');
      expect(joinedLogs).not.toContain('invitations/accept?token=');
    } finally {
      console.info = origInfo;
      console.warn = origWarn;
      process.env.NODE_ENV = 'test';
      resetEnvCache();
    }
  });

  it('prevents MEMBER role changes and blocks ADMIN from revoking ADMIN invites or removing other ADMINs', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'owner2@roles.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Strict RBAC Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { rawToken: a1Tok } = await createSeededInvitation(workspaceId, ownerUser.id, 'admin1@roles.dev', 'ADMIN');
    const { rawToken: a2Tok } = await createSeededInvitation(workspaceId, ownerUser.id, 'admin2@roles.dev', 'ADMIN');
    const { rawToken: mTok } = await createSeededInvitation(workspaceId, ownerUser.id, 'mem2@roles.dev', 'MEMBER');

    const { agent: admin1 } = await registerAgent('Admin One', 'admin1@roles.dev');
    const { agent: admin2 } = await registerAgent('Admin Two', 'admin2@roles.dev');
    const { agent: member } = await registerAgent('Member Two', 'mem2@roles.dev');

    await admin1.post('/api/invitations/accept').send({ token: a1Tok });
    await admin2.post('/api/invitations/accept').send({ token: a2Tok });
    await member.post('/api/invitations/accept').send({ token: mTok });

    // Owner creates a pending ADMIN invitation
    const pendingAdminInv = await owner
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .send({ email: 'admin3@roles.dev', role: 'ADMIN' });
    expect(pendingAdminInv.status).toBe(201);
    const pendingAdminInvId = pendingAdminInv.body.data.invitation.id;

    // ADMIN cannot revoke an ADMIN invitation
    const adminRevokeAdmin = await admin1.delete(
      `/api/workspaces/${workspaceId}/invitations/${pendingAdminInvId}`
    );
    expect(adminRevokeAdmin.status).toBe(403);
    expect(adminRevokeAdmin.body.error.code).toBe('INSUFFICIENT_ROLE');

    const membersRes = await owner.get(`/api/workspaces/${workspaceId}/members`);
    const memberList = membersRes.body.data.members as Array<{ id: string; email: string }>;
    const admin2Row = memberList.find((m) => m.email === 'admin2@roles.dev')!;
    const memberRow = memberList.find((m) => m.email === 'mem2@roles.dev')!;

    // ADMIN cannot remove another ADMIN
    const adminRemoveAdmin = await admin1.delete(
      `/api/workspaces/${workspaceId}/members/${admin2Row.id}`
    );
    expect(adminRemoveAdmin.status).toBe(403);
    expect(adminRemoveAdmin.body.error.code).toBe('INSUFFICIENT_ROLE');

    // MEMBER cannot change member roles (self or others)
    const memberSelfPromote = await member
      .patch(`/api/workspaces/${workspaceId}/members/${memberRow.id}/role`)
      .send({ role: 'ADMIN' });
    expect(memberSelfPromote.status).toBe(403);
    expect(memberSelfPromote.body.error.code).toBe('INSUFFICIENT_ROLE');

    const memberDemoteAdmin = await member
      .patch(`/api/workspaces/${workspaceId}/members/${admin2Row.id}/role`)
      .send({ role: 'MEMBER' });
    expect(memberDemoteAdmin.status).toBe(403);
  });

  it('rolls back invitation claim if WorkspaceMember.create fails transiently', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'rollback@team.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Rollback Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { rawToken, invitation } = await createSeededInvitation(
      workspaceId,
      ownerUser.id,
      'retry@team.dev',
      'MEMBER'
    );
    const { agent: invitee } = await registerAgent('Retry User', 'retry@team.dev');

    // Simulate transient database failure on WorkspaceMember.create
    const createSpy = vi
      .spyOn(WorkspaceMember, 'create')
      .mockRejectedValueOnce(new Error('Transient write failure'));

    const failedAccept = await invitee.post('/api/invitations/accept').send({ token: rawToken });
    expect(failedAccept.status).toBe(500);
    expect(createSpy).toHaveBeenCalledTimes(1);
    createSpy.mockRestore();

    // Verify invitation reverted strictly back to PENDING with cleared acceptance fields
    const afterFailure = await Invitation.findById(invitation._id).lean();
    expect(afterFailure?.status).toBe('PENDING');
    expect(afterFailure?.acceptedBy).toBeNull();
    expect(afterFailure?.acceptedAt).toBeNull();

    // User can now retry and accept successfully
    const retryAccept = await invitee.post('/api/invitations/accept').send({ token: rawToken });
    expect(retryAccept.status).toBe(200);
    expect(retryAccept.body.data.role).toBe('MEMBER');
  });

  it('handles E11000 during Subscription upsert in withWorkspaceQuotaLock without swallowing other errors', async () => {
    const { agent: owner } = await registerAgent('Owner', 'upsert@team.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Upsert Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    // Remove Subscription to simulate a legacy workspace missing its doc
    await Subscription.deleteMany({ workspaceId });

    // Concurrent calls should both succeed cleanly even if the losing upsert raises E11000
    const results = await Promise.all([
      withWorkspaceQuotaLock(workspaceId, async () => 'first'),
      withWorkspaceQuotaLock(workspaceId, async () => 'second'),
    ]);
    expect(results.sort()).toEqual(['first', 'second']);
    expect(await Subscription.countDocuments({ workspaceId })).toBe(1);

    // Non-11000 database errors must NOT be swallowed
    const upsertSpy = vi
      .spyOn(Subscription, 'findOneAndUpdate')
      .mockRejectedValueOnce(new Error('Database connection lost'));
    await expect(withWorkspaceQuotaLock(workspaceId, async () => 'nope')).rejects.toThrow(
      'Database connection lost'
    );
    upsertSpy.mockRestore();
  });
});
