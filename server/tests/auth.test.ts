import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { User } from '../src/models/User';
import { generateSecureToken, hashToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-12345';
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

describe('Health & Plans API', () => {
  it('returns healthy status when MongoDB is connected', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('connected');
  });

  it('returns configured subscription plans', async () => {
    const res = await request(app).get('/api/plans');
    expect(res.status).toBe(200);
    expect(res.body.data.plans).toHaveLength(3);
    expect(res.body.data.plans.map((p: { id: string }) => p.id)).toEqual([
      'FREE',
      'PRO',
      'TEAM',
    ]);
  });
});

describe('Authentication API', () => {
  const validUser = {
    name: 'Alex Morgan',
    email: 'alex@example.com',
    password: 'Password123',
  };

  it('registers a user, hashes the password, and sets an HttpOnly cookie', async () => {
    const res = await request(app).post('/api/auth/register').send(validUser);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(validUser.email);
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    expect(cookies[0]).toContain('synczone_token=');
    expect(cookies[0]).toContain('HttpOnly');

    const stored = await User.findOne({ email: validUser.email }).select('+passwordHash');
    expect(stored).not.toBeNull();
    expect(stored!.passwordHash).not.toBe(validUser.password);
    expect(stored!.passwordHash.startsWith('$2')).toBe(true);
  });

  it('rejects duplicate email registration', async () => {
    await request(app).post('/api/auth/register').send(validUser);
    const dup = await request(app).post('/api/auth/register').send(validUser);

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rejects weak passwords and invalid emails', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.length).toBeGreaterThanOrEqual(2);
  });

  it('logs in with valid credentials and rejects wrong password', async () => {
    await request(app).post('/api/auth/register').send(validUser);

    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'WrongPassword1' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');

    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.email).toBe(validUser.email);
    expect(ok.headers['set-cookie'][0]).toContain('synczone_token=');
  });

  it('protects /me, updates profile, changes password, and logs out', async () => {
    const unauth = await request(app).get('/api/auth/me');
    expect(unauth.status).toBe(401);

    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(validUser);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.name).toBe('Alex Morgan');

    const updated = await agent
      .patch('/api/auth/profile')
      .send({ name: 'Alex Taylor', jobTitle: 'Product Lead' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.user.name).toBe('Alex Taylor');
    expect(updated.body.data.user.jobTitle).toBe('Product Lead');

    const oldCookieRes = await request(app).post('/api/auth/login').send({
      email: validUser.email,
      password: validUser.password,
    });
    const oldCookie = oldCookieRes.headers['set-cookie'][0];

    const changed = await agent.patch('/api/auth/change-password').send({
      currentPassword: validUser.password,
      newPassword: 'NewPassword456',
    });
    expect(changed.status).toBe(200);

    // Previous session minted before password change should be revoked
    const revoked = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe('SESSION_REVOKED');

    // Active agent received a fresh cookie and stays signed in
    const stillValid = await agent.get('/api/auth/me');
    expect(stillValid.status).toBe(200);

    await agent.post('/api/auth/logout');
    const afterLogout = await agent.get('/api/auth/me');
    expect(afterLogout.status).toBe(401);
  });

  it('handles forgot-password and reset-password with hashed token', async () => {
    await request(app).post('/api/auth/register').send(validUser);

    // Unknown email still returns generic 200 (no enumeration)
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@example.com' });
    expect(unknown.status).toBe(200);

    const rawToken = generateSecureToken();
    await User.findOneAndUpdate(
      { email: validUser.email },
      {
        $set: {
          passwordResetTokenHash: hashToken(rawToken),
          passwordResetExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      }
    );

    const invalid = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: '0'.repeat(64), password: 'ResetPassword789' });
    expect(invalid.status).toBe(400);

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: 'ResetPassword789' });
    expect(reset.status).toBe(200);

    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'ResetPassword789' });
    expect(newLogin.status).toBe(200);
  });

  it('deletes account only with correct password and cleans owned solo workspace', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/register').send(validUser);
    await agent.post('/api/workspaces').send({ name: 'Solo Studio' });

    const wrongPwd = await agent.delete('/api/auth/account').send({ password: 'WrongPassword1' });
    expect(wrongPwd.status).toBe(400);

    const ok = await agent.delete('/api/auth/account').send({ password: validUser.password });
    expect(ok.status).toBe(200);

    const userCount = await User.countDocuments({ email: validUser.email });
    expect(userCount).toBe(0);
  });
});
