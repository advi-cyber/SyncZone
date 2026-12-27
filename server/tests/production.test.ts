import { EventEmitter } from 'events';
import http from 'http';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import {
  normalizeOrigin,
  resetEnvCache,
  validateProductionStartupConfig,
  type EnvConfig,
} from '../src/config/env';
import { Workspace } from '../src/models/Workspace';
import { ensureAllIndexes, verifyModelIndexes } from '../src/scripts/ensureIndexes';
import { registerServerLifecycle } from '../src/server';
import { verifyAuthToken } from '../src/utils/tokens';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

const STRONG_SECRET = 'f9a4d2c7e8b10365f4a2d9c8e7b6150493827160a1b2c3d4e5f60718293a4b5c';

function baseProdEnv(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'production',
    PORT: 5000,
    HOST: '0.0.0.0',
    MONGO_URI: 'mongodb+srv://cluster.example.mongodb.net/synczone',
    JWT_SECRET: STRONG_SECRET,
    JWT_EXPIRES_IN: '7d',
    COOKIE_NAME: 'synczone_token',
    CLIENT_URL: 'https://app.synczone.example',
    BCRYPT_SALT_ROUNDS: 12,
    PASSWORD_RESET_EXPIRES_MINUTES: 15,
    BILLING_DEMO_MODE: false,
    RAZORPAY_KEY_ID: undefined,
    RAZORPAY_KEY_SECRET: undefined,
    RAZORPAY_WEBHOOK_SECRET: undefined,
    ...overrides,
  };
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = STRONG_SECRET;
  process.env.CLIENT_URL = 'http://localhost:5173/';
  resetEnvCache();

  await connectDatabase(process.env.MONGO_URI);
  app = createApp();
});

afterAll(async () => {
  await disconnectDatabase();
  await mongod.stop();
});

describe('Phase 6 — Production Readiness, Config Validation & Non-Destructive Indexes', () => {
  it('validates production startup config strictly without exposing secrets', () => {
    expect(validateProductionStartupConfig(baseProdEnv())).toEqual({
      errors: [],
      warnings: [],
    });

    // Placeholder / low-entropy secret rejected
    const placeholder = validateProductionStartupConfig(
      baseProdEnv({ JWT_SECRET: 'replace-with-a-strong-random-secret-at-least-32-characters' })
    );
    expect(placeholder.errors.some((e) => e.includes('JWT_SECRET'))).toBe(true);

    const lowEntropy = validateProductionStartupConfig(baseProdEnv({ JWT_SECRET: 'a'.repeat(40) }));
    expect(lowEntropy.errors.some((e) => e.includes('JWT_SECRET'))).toBe(true);

    // Wildcard, HTTP, and localhost origins rejected in production
    const badOrigins = validateProductionStartupConfig(
      baseProdEnv({ CLIENT_URL: '*, http://app.example.com, https://localhost:5173' })
    );
    expect(badOrigins.errors.length).toBeGreaterThanOrEqual(3);

    // Partial Razorpay credentials rejected
    const partialRzp = validateProductionStartupConfig(
      baseProdEnv({ RAZORPAY_KEY_ID: 'rzp_test_123', RAZORPAY_KEY_SECRET: undefined })
    );
    expect(partialRzp.errors.some((e) => e.includes('RAZORPAY_KEY_ID'))).toBe(true);

    // Live keys + demo mode rejected
    const livePlusDemo = validateProductionStartupConfig(
      baseProdEnv({
        RAZORPAY_KEY_ID: 'rzp_live_123',
        RAZORPAY_KEY_SECRET: 'some_live_secret_value',
        BILLING_DEMO_MODE: true,
      })
    );
    expect(livePlusDemo.errors.some((e) => e.includes('BILLING_DEMO_MODE'))).toBe(true);

    // Missing webhook secret produces warning
    const missingWh = validateProductionStartupConfig(
      baseProdEnv({
        RAZORPAY_KEY_ID: 'rzp_test_123',
        RAZORPAY_KEY_SECRET: 'some_test_secret_value',
      })
    );
    expect(missingWh.errors).toEqual([]);
    expect(missingWh.warnings.some((w) => w.includes('RAZORPAY_WEBHOOK_SECRET'))).toBe(true);
  });

  it('normalizes trailing slashes from CLIENT_URL origins and enforces strict origin rules in production', () => {
    expect(normalizeOrigin(' https://app.synczone.example/// ')).toBe(
      'https://app.synczone.example'
    );

    // Valid single and comma-separated HTTPS origins (including trailing slash)
    expect(
      validateProductionStartupConfig(
        baseProdEnv({
          CLIENT_URL: 'https://app.synczone.example/, https://admin.synczone.example///',
        })
      ).errors
    ).toEqual([]);

    const rejectedOrigins = [
      '*',
      'https://*.synczone.example',
      'http://app.synczone.example',
      'https://localhost:5173',
      'https://127.0.0.1:5173',
      'https://[::1]:5173',
      'https://app.synczone.example/dashboard',
      'https://app.synczone.example/sub/',
      'https://app.synczone.example?ref=1',
      'https://app.synczone.example?',
      'https://app.synczone.example#section',
      'https://app.synczone.example#',
      'https://user:pass@app.synczone.example',
      'https://user@app.synczone.example',
    ];

    for (const origin of rejectedOrigins) {
      const result = validateProductionStartupConfig(baseProdEnv({ CLIENT_URL: origin }));
      expect(result.errors.length, `expected rejection for origin: ${origin}`).toBeGreaterThan(0);
    }

    // Weak, short, repeated, or predictable JWT_SECRET values rejected without echoing secret
    const weakSecrets = [
      'short-secret',
      'replace-with-a-strong-random-secret-at-least-32-characters',
      'dev-secret-value-with-plenty-of-length-123456',
      'a'.repeat(40),
      'abcd1234'.repeat(5),
      '1234567890'.repeat(4),
      '987654321098765432109876543210987654',
      'abcdefghijklmnopqrstuvwxyz!@#$%^',
      'my-super-qwertyuiop-random-looking-value',
    ];
    for (const weak of weakSecrets) {
      const result = validateProductionStartupConfig(baseProdEnv({ JWT_SECRET: weak }));
      expect(result.errors.some((e) => e.includes('JWT_SECRET'))).toBe(true);
      expect(result.errors.join(' ')).not.toContain(weak);
    }

    // Strong random-style secret passes
    expect(validateProductionStartupConfig(baseProdEnv({ JWT_SECRET: STRONG_SECRET })).errors).toEqual(
      []
    );
  });

  it('runs ensureAllIndexes non-destructively and preserves pre-existing custom indexes', async () => {
    // Seed an extra custom index that is NOT in the Mongoose schema
    await Workspace.collection.createIndex({ createdAt: 1 }, { name: 'custom_keep_me_idx' });

    const report = await ensureAllIndexes();
    expect(report.length).toBe(15);
    for (const entry of report) {
      expect(entry.creationError).toBeNull();
      expect(entry.missingIndexes).toEqual([]);
      expect(entry.mismatchedIndexes).toEqual([]);
    }

    // Confirm the custom index was NOT dropped (proves createIndexes() rather than syncIndexes())
    const wsIndexes = await Workspace.collection.indexes();
    expect(wsIndexes.some((idx) => idx.name === 'custom_keep_me_idx')).toBe(true);
  });

  it('reports missing indexes and mismatched options separately without dropping or repairing existing indexes', async () => {
    const schema = new mongoose.Schema(
      {
        code: { type: String },
        tag: { type: String },
        expiresAt: { type: Date },
        groupId: { type: String },
        orderKey: { type: Number },
      },
      { autoIndex: false }
    );
    schema.index({ code: 1 }, { unique: true, sparse: true, name: 'code_unique_sparse' });
    schema.index(
      { tag: 1 },
      { unique: true, partialFilterExpression: { tag: { $type: 'string' } } }
    );
    schema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });
    schema.index({ groupId: 1, orderKey: -1 });

    const TestIdxModel =
      mongoose.models.IndexVerifyFixture ||
      mongoose.model('IndexVerifyFixture', schema, 'index_verify_fixtures');

    // 1. Before createIndexes(): all 4 declared indexes are reported missing
    const missingReport = await verifyModelIndexes(TestIdxModel);
    expect(missingReport.missingIndexes).toHaveLength(4);
    expect(missingReport.mismatchedIndexes).toEqual([]);

    // 2. Seed conflicting indexes: wrong unique/sparse/name, wrong partialFilterExpression,
    //    wrong expireAfterSeconds, wrong key order, plus an unrelated custom index.
    await TestIdxModel.collection.createIndex(
      { code: 1 },
      { unique: false, sparse: false, name: 'code_wrong_opts' }
    );
    await TestIdxModel.collection.createIndex(
      { tag: 1 },
      { unique: true, partialFilterExpression: { tag: { $exists: true } }, name: 'tag_wrong_pfe' }
    );
    await TestIdxModel.collection.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 60, name: 'ttl_wrong' }
    );
    // Reversed key order should NOT satisfy { groupId: 1, orderKey: -1 }
    await TestIdxModel.collection.createIndex(
      { orderKey: -1, groupId: 1 },
      { name: 'wrong_key_order' }
    );
    await TestIdxModel.collection.createIndex(
      { unrelatedField: 1 },
      { name: 'unrelated_keep_idx' }
    );

    // 3. verifyModelIndexes() detects ALL option mismatches (unique/sparse/name,
    //    partialFilterExpression, expireAfterSeconds) and wrong key order separately.
    const preMismatchReport = await verifyModelIndexes(TestIdxModel);
    expect(preMismatchReport.missingIndexes).toContain('[["groupId",1],["orderKey",-1]]');
    expect(preMismatchReport.mismatchedIndexes).toHaveLength(3);

    const codeMismatch = preMismatchReport.mismatchedIndexes.find((m) => m.key === '[["code",1]]');
    expect(codeMismatch?.differences.some((d) => d.includes('unique:'))).toBe(true);
    expect(codeMismatch?.differences.some((d) => d.includes('sparse:'))).toBe(true);
    expect(codeMismatch?.differences.some((d) => d.includes('name:'))).toBe(true);

    const tagMismatch = preMismatchReport.mismatchedIndexes.find((m) => m.key === '[["tag",1]]');
    expect(
      tagMismatch?.differences.some((d) => d.includes('partialFilterExpression:'))
    ).toBe(true);

    const ttlMismatch = preMismatchReport.mismatchedIndexes.find(
      (m) => m.key === '[["expiresAt",1]]'
    );
    expect(ttlMismatch?.differences.some((d) => d.includes('expireAfterSeconds:'))).toBe(true);

    // 4. ensureAllIndexes() runs createIndexes() only, reports the conflict error, and never drops
    const [conflictReport] = await ensureAllIndexes([TestIdxModel]);
    expect(conflictReport.creationError).toBeTruthy();
    expect(conflictReport.mismatchedIndexes.length).toBeGreaterThanOrEqual(1);

    // 5. Confirm NONE of the pre-existing or unrelated indexes were dropped/replaced
    const remainingNames = (await TestIdxModel.collection.indexes()).map((i) => i.name);
    expect(remainingNames).toContain('code_wrong_opts');
    expect(remainingNames).toContain('tag_wrong_pfe');
    expect(remainingNames).toContain('ttl_wrong');
    expect(remainingNames).toContain('wrong_key_order');
    expect(remainingNames).toContain('unrelated_keep_idx');
  });

  it('returns clean health status without leaking database URI or secrets and pins JWT to HS256', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.data.status).toBe('ok');
    expect(health.body.data.database).toBe('connected');
    expect(JSON.stringify(health.body)).not.toContain('mongodb://');
    expect(JSON.stringify(health.body)).not.toContain(STRONG_SECRET);

    // JWT pinned to HS256 rejects HS384 tokens signed with the same secret
    const hs384Token = jwt.sign(
      { sub: new mongoose.Types.ObjectId().toString(), email: 'a@b.com', tokenVersion: 0 },
      STRONG_SECRET,
      { algorithm: 'HS384', expiresIn: '1h' }
    );
    expect(() => verifyAuthToken(hs384Token)).toThrow();
  });

  it('applies webhookRateLimiter (600) only to Razorpay webhook and apiRateLimiter (300) to normal billing routes', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const webhookRes = await request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(webhookRes.headers['ratelimit-limit']).toBe('600');

      const normalBillingRoute = await request(app).get('/api/billing/not-a-webhook');
      expect(normalBillingRoute.headers['ratelimit-limit']).toBe('300');

      const workspaceBillingRoute = await request(app).get('/api/workspaces/invalid-id/billing');
      expect(workspaceBillingRoute.headers['ratelimit-limit']).toBe('300');

      const authRoute = await request(app)
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong' });
      expect(authRoute.headers['ratelimit-limit']).toBe('25');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('guards server lifecycle: unhandledRejection exits 1, duplicate events do not compete, EADDRINUSE exits 1, SIGTERM exits 0, and force timeout fires', async () => {
    const waitFor = (fn: () => boolean, timeoutMs = 1500) =>
      new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
          if (fn()) return resolve();
          if (Date.now() - start > timeoutMs) return reject(new Error('Timed out waiting'));
          setTimeout(tick, 10);
        };
        tick();
      });

    // 1. unhandledRejection triggers guarded shutdown with exit code 1 (second fatal ignored)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const fakeProc1 = new EventEmitter();
      const closeSockets1 = vi.fn().mockResolvedValue(undefined);
      const closeDb1 = vi.fn().mockResolvedValue(undefined);
      const exit1 = vi.fn();
      const server1 = http.createServer();

      registerServerLifecycle({
        server: server1,
        host: '0.0.0.0',
        port: 5000,
        closeSockets: closeSockets1,
        closeDatabase: closeDb1,
        exit: exit1,
        processTarget: fakeProc1 as unknown as Pick<NodeJS.Process, 'on'>,
      });

      fakeProc1.emit('unhandledRejection', new Error('boom'));
      fakeProc1.emit('uncaughtException', new Error('second-boom'));
      fakeProc1.emit('SIGTERM');

      await waitFor(() => exit1.mock.calls.length === 1);
      expect(exit1).toHaveBeenCalledTimes(1);
      expect(exit1).toHaveBeenCalledWith(1);
      expect(closeSockets1).toHaveBeenCalledTimes(1);
      expect(closeDb1).toHaveBeenCalledTimes(1);

      // 2. Startup EADDRINUSE exits cleanly with code 1 without leaking secrets
      const fakeProc2 = new EventEmitter();
      const closeSockets2 = vi.fn().mockResolvedValue(undefined);
      const closeDb2 = vi.fn().mockResolvedValue(undefined);
      const exit2 = vi.fn();
      const server2 = http.createServer();

      registerServerLifecycle({
        server: server2,
        host: '0.0.0.0',
        port: 5555,
        closeSockets: closeSockets2,
        closeDatabase: closeDb2,
        exit: exit2,
        processTarget: fakeProc2 as unknown as Pick<NodeJS.Process, 'on'>,
      });

      const addrErr = Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' });
      server2.emit('error', addrErr);
      await waitFor(() => exit2.mock.calls.length === 1);
      expect(exit2).toHaveBeenCalledWith(1);
      expect(errSpy).toHaveBeenCalledWith(
        '[SyncZone] Startup failed: port 5555 on 0.0.0.0 is already in use.'
      );

      // 3. SIGTERM exits cleanly with code 0
      const fakeProc3 = new EventEmitter();
      const exit3 = vi.fn();
      const server3 = http.createServer();
      await new Promise<void>((resolve) => server3.listen(0, '127.0.0.1', resolve));

      registerServerLifecycle({
        server: server3,
        host: '127.0.0.1',
        port: 0,
        closeSockets: vi.fn().mockResolvedValue(undefined),
        closeDatabase: vi.fn().mockResolvedValue(undefined),
        exit: exit3,
        processTarget: fakeProc3 as unknown as Pick<NodeJS.Process, 'on'>,
      });

      fakeProc3.emit('SIGTERM');
      await waitFor(() => exit3.mock.calls.length === 1);
      expect(exit3).toHaveBeenCalledWith(0);

      // 4. Forced shutdown timeout fires with exit code 1 when cleanup hangs
      const fakeProc4 = new EventEmitter();
      const exit4 = vi.fn();
      const server4 = http.createServer();

      registerServerLifecycle({
        server: server4,
        host: '127.0.0.1',
        port: 0,
        closeSockets: () => new Promise<void>(() => {}), // hangs intentionally
        closeDatabase: vi.fn().mockResolvedValue(undefined),
        exit: exit4,
        shutdownTimeoutMs: 60,
        processTarget: fakeProc4 as unknown as Pick<NodeJS.Process, 'on'>,
      });

      fakeProc4.emit('SIGINT');
      await waitFor(() => exit4.mock.calls.length === 1, 500);
      expect(exit4).toHaveBeenCalledWith(1);
    } finally {
      errSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });
});
