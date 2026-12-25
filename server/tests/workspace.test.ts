import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-67890';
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

describe('Workspaces & Projects Foundation API', () => {
  it('creates workspace with OWNER role and FREE subscription, enforces plan limit, and creates project', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send({
      name: 'Sam Patel',
      email: 'sam@example.com',
      password: 'Password123',
    });

    const createWs = await agent
      .post('/api/workspaces')
      .send({ name: 'Acme Launch Team', description: 'Product launch workspace' });

    expect(createWs.status).toBe(201);
    expect(createWs.body.data.workspace.role).toBe('OWNER');
    expect(createWs.body.data.workspace.plan).toBe('FREE');
    const workspaceId = createWs.body.data.workspace.id;

    // Second workspace blocked by FREE plan limit
    const secondWs = await agent.post('/api/workspaces').send({ name: 'Extra Workspace' });
    expect(secondWs.status).toBe(403);
    expect(secondWs.body.error.code).toBe('PLAN_LIMIT_REACHED');

    // Create first project -> marks onboarding completed
    const createProj = await agent.post(`/api/workspaces/${workspaceId}/projects`).send({
      name: 'Website Redesign',
      description: 'Refresh landing page and docs',
      priority: 'HIGH',
    });
    expect(createProj.status).toBe(201);
    expect(createProj.body.data.project.priority).toBe('HIGH');

    const me = await agent.get('/api/auth/me');
    expect(me.body.data.user.onboardingCompleted).toBe(true);
    expect(me.body.data.workspaces).toHaveLength(1);
    expect(me.body.data.workspaces[0].activeProjectCount).toBe(1);

    // Enforce 3 active project limit on FREE plan
    await agent.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Project Two' });
    await agent.post(`/api/workspaces/${workspaceId}/projects`).send({ name: 'Project Three' });
    const fourth = await agent
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ name: 'Project Four' });
    expect(fourth.status).toBe(403);
    expect(fourth.body.error.code).toBe('PLAN_LIMIT_REACHED');
  });

  it('prevents cross-workspace access between unrelated users', async () => {
    const ownerAgent = request.agent(app);
    await ownerAgent.post('/api/auth/register').send({
      name: 'Owner One',
      email: 'owner@example.com',
      password: 'Password123',
    });

    const wsRes = await ownerAgent.post('/api/workspaces').send({ name: 'Private Workspace' });
    const workspaceId = wsRes.body.data.workspace.id;

    const intruderAgent = request.agent(app);
    await intruderAgent.post('/api/auth/register').send({
      name: 'Intruder Two',
      email: 'intruder@example.com',
      password: 'Password123',
    });

    const listProjects = await intruderAgent.get(`/api/workspaces/${workspaceId}/projects`);
    expect(listProjects.status).toBe(403);
    expect(listProjects.body.error.code).toBe('WORKSPACE_FORBIDDEN');

    const createProject = await intruderAgent
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ name: 'Unauthorized Project' });
    expect(createProject.status).toBe(403);

    const switchRes = await intruderAgent.patch('/api/workspaces/active').send({ workspaceId });
    expect(switchRes.status).toBe(403);

    const patchWs = await intruderAgent
      .patch(`/api/workspaces/${workspaceId}`)
      .send({ name: 'Hijacked Name' });
    expect(patchWs.status).toBe(403);
  });
});
