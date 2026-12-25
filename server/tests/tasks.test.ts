import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { Invitation } from '../src/models/Invitation';
import { Project } from '../src/models/Project';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-task2';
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

async function joinAsMember(workspaceId: string, ownerId: string, email: string, agent: ReturnType<typeof request.agent>) {
  const rawToken = generateSecureToken();
  await Invitation.create({
    workspaceId,
    email: email.toLowerCase(),
    role: 'MEMBER',
    tokenHash: hashToken(rawToken),
    status: 'PENDING',
    invitedBy: ownerId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  await agent.post('/api/invitations/accept').send({ token: rawToken });
}

describe('Projects CRUD, Concurrency Limits & Tasks API', () => {
  it('supports editing, archiving, and restoring projects while enforcing quota atomically', async () => {
    const { agent: owner } = await registerAgent('Owner', 'proj@sync.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Project Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    // Fire 6 concurrent project create requests against FREE limit of 3 active projects
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        owner.post(`/api/workspaces/${workspaceId}/projects`).send({ name: `Project ${i}` })
      )
    );
    const created = results.filter((r) => r.status === 201);
    const limited = results.filter(
      (r) => r.status === 403 && r.body.error.code === 'PLAN_LIMIT_REACHED'
    );
    expect(created).toHaveLength(3);
    expect(limited).toHaveLength(3);
    expect(await Project.countDocuments({ workspaceId, status: 'ACTIVE' })).toBe(3);

    const projectId = created[0].body.data.project.id;

    // Edit details
    const edited = await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}`)
      .send({ name: 'Renamed Project', priority: 'HIGH', description: 'Updated scope' });
    expect(edited.status).toBe(200);
    expect(edited.body.data.project.name).toBe('Renamed Project');
    expect(edited.body.data.project.priority).toBe('HIGH');

    // Archive frees a slot -> can create a new active project
    const archived = await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/archive`)
      .send({ archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.data.project.status).toBe('ARCHIVED');

    const replacement = await owner
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ name: 'Replacement Project' });
    expect(replacement.status).toBe(201);

    // Restoring archived project fails while 3 active projects already exist
    const restoreBlocked = await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}/archive`)
      .send({ archived: false });
    expect(restoreBlocked.status).toBe(403);
    expect(restoreBlocked.body.error.code).toBe('PLAN_LIMIT_REACHED');

    // Invalid date range rejected
    const badDates = await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${projectId}`)
      .send({ startDate: '2026-12-30', endDate: '2026-12-01' });
    expect(badDates.status).toBe(400);
  });

  it('performs full task CRUD, filtering, status updates, and enforces project/member scoping', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'owner@task.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Task Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: member, user: memberUser } = await registerAgent('Member', 'member@task.dev');
    await joinAsMember(workspaceId, ownerUser.id, 'member@task.dev', member);

    const { agent: outsider } = await registerAgent('Outsider', 'out@task.dev');
    const outWs = await outsider.post('/api/workspaces').send({ name: 'Other Space' });
    const outsiderWorkspaceId = outWs.body.data.workspace.id;

    // Two projects: one includes member, one does not
    const openProjRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Shared Project',
      memberIds: [memberUser.id],
    });
    const openProjectId = openProjRes.body.data.project.id;

    const privateProjRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Owner Only Project',
    });
    const privateProjectId = privateProjRes.body.data.project.id;

    // MEMBER only sees projects they are assigned to
    const memberProjects = await member.get(`/api/workspaces/${workspaceId}/projects`);
    expect(memberProjects.body.data.projects.map((p: { id: string }) => p.id)).toEqual([
      openProjectId,
    ]);

    // MEMBER blocked from viewing or querying tasks in unassigned project
    expect(
      (await member.get(`/api/workspaces/${workspaceId}/projects/${privateProjectId}`)).status
    ).toBe(403);
    expect(
      (await member.get(`/api/workspaces/${workspaceId}/projects/${privateProjectId}/tasks`)).status
    ).toBe(403);

    // Cross-workspace outsider blocked from everything
    expect(
      (await outsider.get(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks`))
        .status
    ).toBe(403);
    expect(
      (
        await owner.post(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks`).send({
          title: 'Cross workspace assignee',
          assigneeId: outWs.body.data.workspace.ownerId,
        })
      ).status
    ).toBe(400);

    // Ensure outsider's workspace cannot read our tasks even using mismatched IDs
    expect(
      (
        await outsider.get(
          `/api/workspaces/${outsiderWorkspaceId}/projects/${openProjectId}/tasks`
        )
      ).status
    ).toBe(404);

    // Owner creates task + member creates task
    const ownerTaskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks`)
      .send({
        title: 'Prepare sprint backlog',
        description: 'Prioritize Phase 2 tasks',
        priority: 'HIGH',
        status: 'TODO',
        dueDate: '2026-12-30',
      });
    expect(ownerTaskRes.status).toBe(201);
    const ownerTaskId = ownerTaskRes.body.data.task.id;

    const memTaskRes = await member
      .post(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks`)
      .send({
        title: 'Build Kanban filters',
        priority: 'URGENT',
        status: 'IN_PROGRESS',
        assigneeId: memberUser.id,
      });
    expect(memTaskRes.status).toBe(201);
    const memTaskId = memTaskRes.body.data.task.id;

    // Member cannot edit or delete owner's unassigned task
    expect(
      (
        await member
          .patch(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks/${ownerTaskId}`)
          .send({ status: 'DONE' })
      ).status
    ).toBe(403);
    expect(
      (
        await member.delete(
          `/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks/${ownerTaskId}`
        )
      ).status
    ).toBe(403);

    // Member updates own task status -> REVIEW -> DONE
    const moved = await member
      .patch(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks/${memTaskId}`)
      .send({ status: 'REVIEW' });
    expect(moved.status).toBe(200);
    expect(moved.body.data.task.status).toBe('REVIEW');

    // Filter by priority and assignee
    const urgentOnly = await owner.get(
      `/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks?priority=URGENT&assigneeId=${memberUser.id}`
    );
    expect(urgentOnly.status).toBe(200);
    expect(urgentOnly.body.data.tasks).toHaveLength(1);
    expect(urgentOnly.body.data.tasks[0].id).toBe(memTaskId);

    // Detail endpoint includes accurate task counts
    const detail = await owner.get(`/api/workspaces/${workspaceId}/projects/${openProjectId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.taskCounts).toEqual({
      TODO: 1,
      IN_PROGRESS: 0,
      REVIEW: 1,
      DONE: 0,
    });

    // Archive project blocks creating/editing tasks inside it
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${openProjectId}/archive`)
      .send({ archived: true });
    expect(
      (
        await owner
          .post(`/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks`)
          .send({ title: 'Should fail' })
      ).status
    ).toBe(400);

    // Restore then delete member's task
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${openProjectId}/archive`)
      .send({ archived: false });
    expect(
      (
        await member.delete(
          `/api/workspaces/${workspaceId}/projects/${openProjectId}/tasks/${memTaskId}`
        )
      ).status
    ).toBe(200);
  });

  it('handles invalid ObjectIds cleanly', async () => {
    const { agent: owner } = await registerAgent('Owner', 'ids@task.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'ID Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    expect((await owner.get(`/api/workspaces/${workspaceId}/projects/not-an-id`)).status).toBe(400);
    const projRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ name: 'Valid Project' });
    const projectId = projRes.body.data.project.id;
    expect(
      (await owner.get(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks/bad-id`)).status
    ).toBe(400);
  });

  it('enforces strict MEMBER negative authorization rules on projects and tasks', async () => {
    const { agent: owner, user: ownerUser } = await registerAgent('Owner', 'authz-owner@task.dev');
    const wsRes = await owner.post('/api/workspaces').send({ name: 'Authz Space' });
    const workspaceId = wsRes.body.data.workspace.id;

    const { agent: memberA, user: memberAUser } = await registerAgent('Member A', 'mema@task.dev');
    const { agent: memberB, user: memberBUser } = await registerAgent('Member B', 'memb@task.dev');
    const { agent: memberC, user: memberCUser } = await registerAgent('Member C', 'memc@task.dev');

    await joinAsMember(workspaceId, ownerUser.id, 'mema@task.dev', memberA);
    await joinAsMember(workspaceId, ownerUser.id, 'memb@task.dev', memberB);
    await joinAsMember(workspaceId, ownerUser.id, 'memc@task.dev', memberC);

    // Project with Member A and Member B (Member C is in workspace, NOT in this project)
    const sharedRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Shared AB',
      memberIds: [memberAUser.id, memberBUser.id],
    });
    const sharedProjectId = sharedRes.body.data.project.id;

    // Project without Member A
    const privateRes = await owner.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Unassigned Project',
      memberIds: [memberCUser.id],
    });
    const privateProjectId = privateRes.body.data.project.id;

    // MEMBER cannot create, edit, archive, or restore projects
    expect(
      (await memberA.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Illegal Project' }))
        .status
    ).toBe(403);
    expect(
      (
        await memberA
          .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}`)
          .send({ name: 'Hijacked' })
      ).status
    ).toBe(403);
    expect(
      (
        await memberA
          .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/archive`)
          .send({ archived: true })
      ).status
    ).toBe(403);

    // Owner archives project -> MEMBER cannot restore it
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/archive`)
      .send({ archived: true });
    expect(
      (
        await memberA
          .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/archive`)
          .send({ archived: false })
      ).status
    ).toBe(403);
    await owner
      .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/archive`)
      .send({ archived: false });

    // MEMBER cannot create tasks in unassigned projects
    const unassignedTaskCreate = await memberA
      .post(`/api/workspaces/${workspaceId}/projects/${privateProjectId}/tasks`)
      .send({ title: 'Unauthorized task' });
    expect(unassignedTaskCreate.status).toBe(403);
    expect(unassignedTaskCreate.body.error.code).toBe('PROJECT_FORBIDDEN');

    // MEMBER cannot assign tasks to workspace users outside project.memberIds
    const outsideAssignee = await memberA
      .post(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/tasks`)
      .send({ title: 'Assign outside project', assigneeId: memberCUser.id });
    expect(outsideAssignee.status).toBe(403);
    expect(outsideAssignee.body.error.code).toBe('ASSIGNEE_NOT_IN_PROJECT');

    // Member B creates a task assigned to Member B; Member A cannot edit it
    const memberBTaskRes = await memberB
      .post(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/tasks`)
      .send({ title: 'Member B task', assigneeId: memberBUser.id });
    expect(memberBTaskRes.status).toBe(201);
    const memberBTaskId = memberBTaskRes.body.data.task.id;

    const editOtherMemberTask = await memberA
      .patch(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/tasks/${memberBTaskId}`)
      .send({ title: 'Tampered title' });
    expect(editOtherMemberTask.status).toBe(403);
    expect(editOtherMemberTask.body.error.code).toBe('TASK_EDIT_FORBIDDEN');

    // Owner creates a task assigned to Member A; Member A can edit but CANNOT delete it
    const ownerAssignedTaskRes = await owner
      .post(`/api/workspaces/${workspaceId}/projects/${sharedProjectId}/tasks`)
      .send({ title: 'Owner task assigned to A', assigneeId: memberAUser.id });
    expect(ownerAssignedTaskRes.status).toBe(201);
    const ownerAssignedTaskId = ownerAssignedTaskRes.body.data.task.id;

    const deleteOwnerAssignedTask = await memberA.delete(
      `/api/workspaces/${workspaceId}/projects/${sharedProjectId}/tasks/${ownerAssignedTaskId}`
    );
    expect(deleteOwnerAssignedTask.status).toBe(403);
    expect(deleteOwnerAssignedTask.body.error.code).toBe('TASK_DELETE_FORBIDDEN');
  });
});
