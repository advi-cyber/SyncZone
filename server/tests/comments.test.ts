import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { ActivityLog } from '../src/models/ActivityLog';
import { Invitation } from '../src/models/Invitation';
import { Notification } from '../src/models/Notification';
import { TaskComment } from '../src/models/TaskComment';
import { User } from '../src/models/User';
import { recordActivity } from '../src/services/activityService';
import { createNotification } from '../src/services/notificationService';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-collab';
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
  return { agent, user: res.body.data.user as { id: string; name: string; email: string } };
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

describe('Comments, Mentions, Notifications & Activity REST API', () => {
  it('supports comment CRUD, permissions, archived-project restrictions, and invalid IDs', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'own@c.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Collab Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: admin } = await registerAgent('Admin', 'adm@c.dev');
    const { agent: memA, user: memAUser } = await registerAgent('Member A', 'mema@c.dev');
    const { agent: memB } = await registerAgent('Member B', 'memb@c.dev');
    const { agent: outsider } = await registerAgent('Outsider', 'out@c.dev');
    await outsider.post('/api/workspaces').send({ name: 'Other Space' });

    await joinWorkspace(workspaceId, ownerUser.id, 'adm@c.dev', admin, 'ADMIN');
    await joinWorkspace(workspaceId, ownerUser.id, 'mema@c.dev', memA, 'MEMBER');
    await joinWorkspace(workspaceId, ownerUser.id, 'memb@c.dev', memB, 'MEMBER');

    // Shared project has memA only (memB is NOT assigned)
    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Alpha Project',
      memberIds: [memAUser.id],
    });
    const projectId = projRes.body.data.project.id;

    const taskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .send({ title: 'Ship comments', assigneeId: memAUser.id });
    const taskId = taskRes.body.data.task.id;

    // Validation & invalid IDs
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
          .send({ content: '   ' })
      ).status
    ).toBe(400);
    expect(
      (
        await owner.get(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/bad-id/comments`
        )
      ).status
    ).toBe(400);

    // Unassigned MEMBER and outsider cannot list or create comments
    expect(
      (
        await memB.get(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`
        )
      ).status
    ).toBe(403);
    expect(
      (
        await memB
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
          .send({ content: 'Sneaky comment' })
      ).status
    ).toBe(403);
    expect(
      (
        await outsider.get(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`
        )
      ).status
    ).toBe(403);

    // Owner and Member A create comments
    const ownerCommentRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
      .send({ content: 'Owner kickoff comment' });
    expect(ownerCommentRes.status).toBe(201);
    const ownerCommentId = ownerCommentRes.body.data.comment.id;
    expect(ownerCommentRes.body.data.comment.author.name).toBe('Owner');

    const memCommentRes = await memA
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
      .send({ content: 'Member A progress update' });
    expect(memCommentRes.status).toBe(201);
    const memCommentId = memCommentRes.body.data.comment.id;

    // List comments in chronological order
    const listRes = await memA.get(
      `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`
    );
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.comments).toHaveLength(2);
    expect(listRes.body.data.comments[0].id).toBe(ownerCommentId);
    expect(listRes.body.data.comments[1].id).toBe(memCommentId);

    // Member A cannot delete Owner's comment
    expect(
      (
        await memA.delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${ownerCommentId}`
        )
      ).status
    ).toBe(403);

    // Archived project blocks creating and deleting comments
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/archive`)
      .send({ archived: true });
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
          .send({ content: 'Blocked on archive' })
      ).status
    ).toBe(400);
    expect(
      (
        await memA.delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${memCommentId}`
        )
      ).status
    ).toBe(400);

    // Restore project: Member A deletes own comment; Admin deletes Owner's comment
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/archive`)
      .send({ archived: false });
    expect(
      (
        await memA.delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${memCommentId}`
        )
      ).status
    ).toBe(200);
    expect(
      (
        await admin.delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${ownerCommentId}`
        )
      ).status
    ).toBe(200);
  });

  it('validates mentions, deduplicates notifications, enforces recipient isolation, and paginates', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'own@n.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Notify Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Member A', 'mema@n.dev');
    const { agent: memB, user: memBUser } = await registerAgent('Member B', 'memb@n.dev');
    const { agent: outsider, user: outsiderUser } = await registerAgent('Outsider', 'out@n.dev');
    await outsider.post('/api/workspaces').send({ name: 'Outsider Space' });

    await joinWorkspace(workspaceId, ownerUser.id, 'mema@n.dev', memA, 'MEMBER');
    await joinWorkspace(workspaceId, ownerUser.id, 'memb@n.dev', memB, 'MEMBER');

    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Notify Project',
      memberIds: [memAUser.id],
    });
    const projectId = projRes.body.data.project.id;

    const taskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .send({ title: 'Review PR', assigneeId: memAUser.id });
    const taskId = taskRes.body.data.task.id;

    // Explicit mention of outsider -> 400; explicit mention of unassigned workspace MEMBER -> 403
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
          .send({ content: 'Hi', mentionedUserIds: [outsiderUser.id] })
      ).status
    ).toBe(400);
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
          .send({ content: 'Hi', mentionedUserIds: [memBUser.id] })
      ).status
    ).toBe(403);

    // Owner mentions memA (who is ALSO the task assignee) AND self-mentions + mentions unassigned @memb@n.dev inline
    const commentRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`)
      .send({
        content: 'Please review @mema@n.dev and @own@n.dev and @memb@n.dev',
      });
    expect(commentRes.status).toBe(201);
    // Only authorized project member memA + owner kept in mentions; memB excluded silently
    const mentionIds = commentRes.body.data.comment.mentions.map((m: { id: string }) => m.id);
    expect(mentionIds).toContain(memAUser.id);
    expect(mentionIds).not.toContain(memBUser.id);

    // Owner MUST NOT receive self-notifications
    const ownerNotifs = await owner.get('/api/notifications');
    expect(ownerNotifs.status).toBe(200);
    expect(ownerNotifs.body.data.notifications).toHaveLength(0);

    // memA gets 2 notifications total: 1 TASK_ASSIGNED + 1 MENTION (deduped against COMMENT_ADDED)
    const memANotifs = await memA.get('/api/notifications');
    expect(memANotifs.status).toBe(200);
    expect(memANotifs.body.data.unreadCount).toBe(2);
    const types = memANotifs.body.data.notifications.map((n: { type: string }) => n.type).sort();
    expect(types).toEqual(['MENTION', 'TASK_ASSIGNED']);
    // Internal dedupeKey must NEVER be exposed
    expect(memANotifs.body.data.notifications[0].dedupeKey).toBeUndefined();

    // Direct DB dedupe safety check
    await createNotification({
      workspaceId,
      recipientId: memAUser.id,
      actorId: ownerUser.id,
      type: 'TASK_UPDATED',
      title: 'Dup check',
      message: 'Should appear once',
      dedupeKey: 'test-unique-key-1',
    });
    await createNotification({
      workspaceId,
      recipientId: memAUser.id,
      actorId: ownerUser.id,
      type: 'TASK_UPDATED',
      title: 'Dup check',
      message: 'Should appear once',
      dedupeKey: 'test-unique-key-1',
    });
    expect(await Notification.countDocuments({ recipientId: memAUser.id })).toBe(3);

    // Pagination check
    const page1 = await memA.get('/api/notifications?limit=2');
    expect(page1.status).toBe(200);
    expect(page1.body.data.notifications).toHaveLength(2);
    expect(page1.body.data.nextCursor).toBeTruthy();

    const page2 = await memA.get(
      `/api/notifications?limit=2&before=${encodeURIComponent(page1.body.data.nextCursor)}`
    );
    expect(page2.status).toBe(200);
    expect(page2.body.data.notifications).toHaveLength(1);

    // Recipient isolation: memB cannot mark memA's notification as read
    const targetNotifId = memANotifs.body.data.notifications[0].id;
    expect((await memB.patch(`/api/notifications/${targetNotifId}/read`)).status).toBe(404);
    expect((await memB.patch('/api/notifications/invalid-id/read')).status).toBe(400);

    // memA marks one read, then marks all read
    const readOne = await memA.patch(`/api/notifications/${targetNotifId}/read`);
    expect(readOne.status).toBe(200);
    expect(readOne.body.data.notification.isRead).toBe(true);
    expect(readOne.body.data.unreadCount).toBe(2);

    const readAll = await memA.patch('/api/notifications/read-all').send({ workspaceId });
    expect(readAll.status).toBe(200);
    expect(readAll.body.data.unreadCount).toBe(0);

    // Invalid query parameter rejected by Zod
    expect((await memA.get('/api/notifications?limit=999')).status).toBe(400);
  });

  it('records sanitized immutable project activity with authorization and pagination', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'own@act.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Activity Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: memA, user: memAUser } = await registerAgent('Member A', 'mema@act.dev');
    const { agent: memB } = await registerAgent('Member B', 'memb@act.dev');
    await joinWorkspace(workspaceId, ownerUser.id, 'mema@act.dev', memA, 'MEMBER');
    await joinWorkspace(workspaceId, ownerUser.id, 'memb@act.dev', memB, 'MEMBER');

    const projRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Tracked Project',
      memberIds: [memAUser.id],
    });
    const projectId = projRes.body.data.project.id;

    // Failed task creation must NOT create activity or notification
    const failedCreate = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .send({ title: 'X' });
    expect(failedCreate.status).toBe(400);
    expect(await ActivityLog.countDocuments({ projectId, action: 'TASK_CREATED' })).toBe(0);

    const taskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .send({ title: 'Activity task', assigneeId: memAUser.id });
    const taskId = taskRes.body.data.task.id;

    await memA
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`)
      .send({ status: 'IN_PROGRESS' });

    await recordActivity({
      workspaceId,
      projectId,
      actorId: ownerUser.id,
      action: 'PROJECT_UPDATED',
      entityType: 'PROJECT',
      entityId: projectId,
      summary: 'Sanitization test',
      metadata: { password: 'secret', tokenHash: 'abc', okField: 'visible' },
    });

    // Unassigned member cannot view activity
    expect(
      (await memB.get(`/api/workspaces/${workspaceId}/projects/${projectId}/activity`)).status
    ).toBe(403);

    // Activity feed is immutable through API
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/activity`)
          .send({ summary: 'Fake' })
      ).status
    ).toBe(404);
    expect(
      (await owner.delete(`/api/workspaces/${workspaceId}/projects/${projectId}/activity`)).status
    ).toBe(404);

    // Pagination + metadata sanitization check
    const page1 = await memA.get(
      `/api/workspaces/${workspaceId}/projects/${projectId}/activity?limit=2`
    );
    expect(page1.status).toBe(200);
    expect(page1.body.data.activities).toHaveLength(2);
    expect(page1.body.data.nextCursor).toBeTruthy();
    const sanitizedEntry = page1.body.data.activities.find(
      (a: { summary: string }) => a.summary === 'Sanitization test'
    );
    expect(sanitizedEntry.metadata.password).toBeUndefined();
    expect(sanitizedEntry.metadata.tokenHash).toBeUndefined();
    expect(sanitizedEntry.metadata.okField).toBe('visible');

    const page2 = await memA.get(
      `/api/workspaces/${workspaceId}/projects/${projectId}/activity?limit=2&before=${encodeURIComponent(page1.body.data.nextCursor)}`
    );
    expect(page2.status).toBe(200);
    expect(page2.body.data.activities.length).toBeGreaterThanOrEqual(2);
  });

  it('displays Deleted user safely and cleans solo workspaces without deleting shared history', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'own@del.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Shared History' });
    const sharedWorkspaceId = wsRes.body.data.workspace.id;

    const { agent: leaving, user: leavingUser } = await registerAgent('Leaving', 'leave@del.dev');
    await joinWorkspace(sharedWorkspaceId, ownerUser.id, 'leave@del.dev', leaving, 'MEMBER');

    const sharedProjRes = await owner
      .post(`/api/workspaces/${sharedWorkspaceId}/projects`)
      .send({ name: 'Kept Project', memberIds: [leavingUser.id] });
    const sharedProjectId = sharedProjRes.body.data.project.id;

    const taskRes = await owner
      .post(`/api/workspaces/${sharedWorkspaceId}/projects/${sharedProjectId}/tasks`)
      .send({ title: 'History task', assigneeId: leavingUser.id });
    const taskId = taskRes.body.data.task.id;

    // Leaving user adds a comment (creates notification for owner + activity) and receives task-assigned notification
    const leavingComment = await leaving
      .post(
        `/api/workspaces/${sharedWorkspaceId}/projects/${sharedProjectId}/tasks/${taskId}/comments`
      )
      .send({ content: 'Leaving note @own@del.dev' });
    expect(leavingComment.status).toBe(201);

    // Owner mentions leaving user so leavingUser is in mentionedUserIds
    await owner
      .post(
        `/api/workspaces/${sharedWorkspaceId}/projects/${sharedProjectId}/tasks/${taskId}/comments`
      )
      .send({ content: 'Thanks @leave@del.dev' });

    // Confirm leavingUser owns notifications before deleting account
    expect(await Notification.countDocuments({ recipientId: leavingUser.id })).toBeGreaterThan(0);

    // Delete leaving user's account
    const delRes = await leaving.delete('/api/auth/account').send({ password: 'Password123' });
    expect(delRes.status).toBe(200);
    expect(await User.findById(leavingUser.id)).toBeNull();

    // Leaving user's inbox notifications are deleted
    expect(await Notification.countDocuments({ recipientId: leavingUser.id })).toBe(0);

    // Shared workspace history survives & displays "Deleted user" safely
    const commentsAfter = await owner.get(
      `/api/workspaces/${sharedWorkspaceId}/projects/${sharedProjectId}/tasks/${taskId}/comments`
    );
    expect(commentsAfter.status).toBe(200);
    expect(commentsAfter.body.data.comments).toHaveLength(2);
    expect(commentsAfter.body.data.comments[0].author.name).toBe('Deleted user');
    expect(commentsAfter.body.data.comments[0].author.id).toBeNull();
    // Stale mention reference removed from owner's comment
    expect(commentsAfter.body.data.comments[1].mentions).toHaveLength(0);

    const ownerNotifsAfter = await owner.get('/api/notifications');
    expect(ownerNotifsAfter.status).toBe(200);
    expect(ownerNotifsAfter.body.data.notifications.length).toBeGreaterThan(0);
    expect(ownerNotifsAfter.body.data.notifications[0].actor.name).toBe('Deleted user');

    const activityAfter = await owner.get(
      `/api/workspaces/${sharedWorkspaceId}/projects/${sharedProjectId}/activity`
    );
    expect(activityAfter.status).toBe(200);
    const leavingActivity = activityAfter.body.data.activities.find(
      (a: { action: string; summary: string }) =>
        a.action === 'COMMENT_ADDED' && a.summary.includes('Leaving')
    );
    expect(leavingActivity).toBeDefined();
    expect(leavingActivity.actor.name).toBe('Deleted user');
    expect(leavingActivity.actor.id).toBeNull();

    // Solo workspace deletion removes all TaskComment, ActivityLog, and Notification rows in it
    const { agent: solo, user: soloUser } = await registerAgent('Solo', 'solo@del.dev');
    const soloWsRes = await solo.post('/api/workspaces').send({ name: 'Solo WS' });
    const soloWsId = soloWsRes.body.data.workspace.id;
    const soloProjRes = await solo
      .post(`/api/workspaces/${soloWsId}/projects`)
      .send({ name: 'Solo Proj' });
    const soloProjId = soloProjRes.body.data.project.id;
    const soloTaskRes = await solo
      .post(`/api/workspaces/${soloWsId}/projects/${soloProjId}/tasks`)
      .send({ title: 'Solo Task' });
    await solo
      .post(
        `/api/workspaces/${soloWsId}/projects/${soloProjId}/tasks/${soloTaskRes.body.data.task.id}/comments`
      )
      .send({ content: 'Solo note' });

    expect(await TaskComment.countDocuments({ workspaceId: soloWsId })).toBe(1);
    expect(await ActivityLog.countDocuments({ workspaceId: soloWsId })).toBeGreaterThan(0);

    await solo.delete('/api/auth/account').send({ password: 'Password123' });
    expect(await TaskComment.countDocuments({ workspaceId: soloWsId })).toBe(0);
    expect(await ActivityLog.countDocuments({ workspaceId: soloWsId })).toBe(0);
    expect(await Notification.countDocuments({ recipientId: soloUser.id })).toBe(0);
  });
});
