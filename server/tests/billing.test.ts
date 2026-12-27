import crypto from 'crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connectDatabase, disconnectDatabase } from '../src/config/db';
import { resetEnvCache } from '../src/config/env';
import { BillingEvent } from '../src/models/BillingEvent';
import { Project } from '../src/models/Project';
import { Subscription } from '../src/models/Subscription';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

const WEBHOOK_SECRET = 'whsec_test_synczone_phase5_secret_123456';
const RAZORPAY_SECRET = 'rzp_secret_test_synczone_phase5_123456';
const RAZORPAY_KEY_ID = 'rzp_test_synczone123';

function resetTestEnv(extra: Record<string, string | undefined> = {}) {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-with-more-than-thirty-two-characters-67890';
  process.env.CLIENT_URL = 'http://localhost:5173';
  process.env.BCRYPT_SALT_ROUNDS = '4';
  process.env.BILLING_DEMO_MODE = 'true';
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

function hmacHex(secret: string, body: string | Buffer): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

async function registerAndCreateWorkspace(name: string, email: string) {
  const agent = request.agent(app);
  const reg = await agent.post('/api/auth/register').send({
    name,
    email,
    password: 'Password123',
  });
  expect(reg.status).toBe(201);
  const ws = await agent.post('/api/workspaces').send({ name: `${name} WS` });
  expect(ws.status).toBe(201);
  return {
    agent,
    userId: reg.body.data.user.id as string,
    workspaceId: ws.body.data.workspace.id as string,
  };
}

async function inviteAndJoin(
  ownerAgent: ReturnType<typeof request.agent>,
  workspaceId: string,
  email: string,
  name: string,
  role: 'ADMIN' | 'MEMBER'
) {
  const memberAgent = request.agent(app);
  await memberAgent.post('/api/auth/register').send({
    name,
    email,
    password: 'Password123',
  });
  // Capture devInviteUrl by temporarily calling invite in development mode
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  resetEnvCache();
  const invRes = await ownerAgent
    .post(`/api/workspaces/${workspaceId}/invitations`)
    .send({ email, role });
  process.env.NODE_ENV = prevEnv;
  resetEnvCache();
  expect(invRes.status).toBe(201);
  const token = new URL(invRes.body.data.devInviteUrl as string).searchParams.get('token')!;
  const acc = await memberAgent.post('/api/invitations/accept').send({ token });
  expect(acc.status).toBe(200);
  return memberAgent;
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  resetTestEnv();
  await connectDatabase(process.env.MONGO_URI!);
  app = createApp();
});

afterEach(async () => {
  resetTestEnv();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
  await disconnectDatabase();
  await mongod.stop();
});

describe('Phase 5 — Billing, Subscriptions, Entitlements & Razorpay Webhooks', () => {
  it('enforces FREE limits & entitlements, unlocks PRO/TEAM limits after demo upgrade, and blocks unauthorized changes', async () => {
    const owner = await registerAndCreateWorkspace('Owner A', 'ownera@example.com');
    const adminAgent = await inviteAndJoin(
      owner.agent,
      owner.workspaceId,
      'admin@example.com',
      'Admin User',
      'ADMIN'
    );
    const memberAgent = await inviteAndJoin(
      owner.agent,
      owner.workspaceId,
      'member@example.com',
      'Member User',
      'MEMBER'
    );
    const outsider = await registerAndCreateWorkspace('Outsider', 'outsider@example.com');

    // FREE plan: cannot access PRO or TEAM exports
    const freeWorkloadExport = await owner.agent.get(
      `/api/workspaces/${owner.workspaceId}/workload/insights-export`
    );
    expect(freeWorkloadExport.status).toBe(403);
    expect(freeWorkloadExport.body.error.code).toBe('PLAN_UPGRADE_REQUIRED');

    const freeStandupExport = await owner.agent.get(
      `/api/workspaces/${owner.workspaceId}/standups/export`
    );
    expect(freeStandupExport.status).toBe(403);
    expect(freeStandupExport.body.error.code).toBe('PLAN_UPGRADE_REQUIRED');

    const freeAuditExport = await owner.agent.get(
      `/api/workspaces/${owner.workspaceId}/billing/audit-export`
    );
    expect(freeAuditExport.status).toBe(403);
    expect(freeAuditExport.body.error.code).toBe('PLAN_UPGRADE_REQUIRED');

    // Non-owners cannot change plans or cancel
    for (const agent of [adminAgent, memberAgent, outsider.agent]) {
      const res = await agent
        .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
        .send({ plan: 'PRO', billingCycle: 'monthly', confirmDemo: true });
      expect(res.status).toBe(403);

      const cancelRes = await agent
        .post(`/api/workspaces/${owner.workspaceId}/billing/cancel`)
        .send({ immediate: false });
      expect(cancelRes.status).toBe(403);

      const downRes = await agent
        .post(`/api/workspaces/${owner.workspaceId}/billing/downgrade`)
        .send({ targetPlan: 'FREE' });
      expect(downRes.status).toBe(403);
    }

    // Cross-workspace billing read is forbidden
    const crossRead = await outsider.agent.get(`/api/workspaces/${owner.workspaceId}/billing`);
    expect(crossRead.status).toBe(403);

    // Upgrade to PRO in explicit DEMO mode
    const upgradePro = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'PRO', billingCycle: 'annual', confirmDemo: true });
    expect(upgradePro.status).toBe(200);
    expect(upgradePro.body.data.billing.subscription.plan).toBe('PRO');
    expect(upgradePro.body.data.billing.subscription.isDemo).toBe(true);
    expect(upgradePro.body.data.billing.subscription.billingCycle).toBe('annual');
    expect(upgradePro.body.data.billing.history.length).toBeGreaterThanOrEqual(1);

    // Owner can now create a 2nd workspace and a 4th active project (FREE allowed 1 / 3)
    const ws2 = await owner.agent.post('/api/workspaces').send({ name: 'Second Studio WS' });
    expect(ws2.status).toBe(201);

    for (let i = 1; i <= 4; i += 1) {
      const p = await owner.agent
        .post(`/api/workspaces/${owner.workspaceId}/projects`)
        .send({ name: `Proj ${i}` });
      expect(p.status).toBe(201);
    }

    // PRO unlocks workload & standup exports, but NOT TEAM audit export
    await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/standups`)
      .send({ yesterday: 'Built billing', today: 'Testing exports', blockers: '' });

    expect(
      (await owner.agent.get(`/api/workspaces/${owner.workspaceId}/workload/insights-export`))
        .status
    ).toBe(200);
    const standupExportRes = await owner.agent.get(
      `/api/workspaces/${owner.workspaceId}/standups/export`
    );
    expect(standupExportRes.status).toBe(200);
    expect(standupExportRes.body.data.export.entries).toHaveLength(1);
    expect(standupExportRes.body.data.export.entries[0].authorName).toBe('Owner A');
    expect(
      (await owner.agent.get(`/api/workspaces/${owner.workspaceId}/billing/audit-export`)).status
    ).toBe(403);

    // Upgrade to TEAM -> audit export allowed for OWNER & ADMIN, forbidden for MEMBER
    const upgradeTeam = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'TEAM', billingCycle: 'monthly', confirmDemo: true });
    expect(upgradeTeam.status).toBe(200);
    expect(
      (await owner.agent.get(`/api/workspaces/${owner.workspaceId}/billing/audit-export`)).status
    ).toBe(200);
    expect(
      (await adminAgent.get(`/api/workspaces/${owner.workspaceId}/billing/audit-export`)).status
    ).toBe(200);
    expect(
      (await memberAgent.get(`/api/workspaces/${owner.workspaceId}/billing/audit-export`)).status
    ).toBe(403);
  });

  it('disables demo billing mode automatically in production without explicit flag', async () => {
    const owner = await registerAndCreateWorkspace('Prod Owner', 'prodowner@example.com');
    process.env.NODE_ENV = 'production';
    delete process.env.BILLING_DEMO_MODE;
    resetEnvCache();

    const demoAttempt = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'PRO', billingCycle: 'monthly', confirmDemo: true });
    expect(demoAttempt.status).toBe(403);
    expect(demoAttempt.body.error.code).toBe('DEMO_BILLING_DISABLED');
  });

  it('handles cancellation, reactivation, expiration, and past-due grace period fallback without deleting data', async () => {
    const owner = await registerAndCreateWorkspace('Lifecycle', 'lifecycle@example.com');
    await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'PRO', billingCycle: 'monthly', confirmDemo: true });

    // Create 4 projects while on PRO
    for (let i = 1; i <= 4; i += 1) {
      await owner.agent
        .post(`/api/workspaces/${owner.workspaceId}/projects`)
        .send({ name: `P${i}` });
    }

    // Cancel at period end -> keeps PRO until period end
    const cancelRes = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/cancel`)
      .send({ immediate: false });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.billing.subscription.cancelAtPeriodEnd).toBe(true);
    expect(cancelRes.body.data.billing.subscription.effectivePlan).toBe('PRO');

    // Reactivate restores active state
    const reactRes = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/reactivate`);
    expect(reactRes.status).toBe(200);
    expect(reactRes.body.data.billing.subscription.status).toBe('active');
    expect(reactRes.body.data.billing.subscription.cancelAtPeriodEnd).toBe(false);

    // Immediate cancel falls back to FREE limits while preserving all 4 projects
    const immCancel = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/cancel`)
      .send({ immediate: true });
    expect(immCancel.status).toBe(200);
    expect(immCancel.body.data.billing.subscription.effectivePlan).toBe('FREE');
    expect(immCancel.body.data.billing.subscription.isDegradedToFree).toBe(true);
    expect(await Project.countDocuments({ workspaceId: owner.workspaceId })).toBe(4);

    // Creating a 5th project is now blocked by FREE fallback limit
    const fifth = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/projects`)
      .send({ name: 'Blocked P5' });
    expect(fifth.status).toBe(403);
    expect(fifth.body.error.code).toBe('PLAN_LIMIT_REACHED');

    // Past-due past grace period degrades to FREE
    await Subscription.updateOne(
      { workspaceId: owner.workspaceId },
      {
        $set: {
          plan: 'TEAM',
          status: 'past_due',
          currentPeriodEnd: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
          gracePeriodEndsAt: new Date(Date.now() - 60_000),
        },
      }
    );
    const pastDueOverview = await owner.agent.get(`/api/workspaces/${owner.workspaceId}/billing`);
    expect(pastDueOverview.body.data.billing.subscription.effectivePlan).toBe('FREE');
    expect(pastDueOverview.body.data.billing.subscription.degradationReason).toBe(
      'past_due_grace_expired'
    );
  });

  it('verifies Razorpay payment & webhook HMAC signatures and processes duplicate webhooks idempotently', async () => {
    const owner = await registerAndCreateWorkspace('Rzp Owner', 'rzp@example.com');
    resetTestEnv({
      BILLING_DEMO_MODE: 'false',
      RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: RAZORPAY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    // Seed a server-side checkout event for workspace + PRO + monthly
    const orderId = 'order_test_999001';
    await BillingEvent.create({
      workspaceId: owner.workspaceId,
      actorId: owner.userId,
      provider: 'razorpay',
      providerEventId: `checkout:${orderId}`,
      eventType: 'CHECKOUT_CREATED',
      plan: 'PRO',
      previousPlan: 'FREE',
      billingCycle: 'monthly',
      amount: 99900,
      currency: 'INR',
      status: 'pending',
      isDemo: false,
      summary: 'Test checkout order',
      metadata: { orderId },
    });

    // Forged signature rejected
    const forgedVerify = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/verify`)
      .send({
        plan: 'PRO',
        billingCycle: 'monthly',
        orderId,
        paymentId: 'pay_test_1',
        signature: 'deadbeef'.repeat(8),
      });
    expect(forgedVerify.status).toBe(400);
    expect(forgedVerify.body.error.code).toBe('INVALID_PAYMENT_SIGNATURE');

    // Plan mismatch rejected even with valid signature for that order
    const validSig = hmacHex(RAZORPAY_SECRET, `${orderId}|pay_test_1`);
    const mismatchVerify = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/verify`)
      .send({
        plan: 'TEAM',
        billingCycle: 'monthly',
        orderId,
        paymentId: 'pay_test_1',
        signature: validSig,
      });
    expect(mismatchVerify.status).toBe(400);
    expect(mismatchVerify.body.error.code).toBe('CHECKOUT_ORDER_MISMATCH');

    // Valid verification upgrades workspace to PRO
    const goodVerify = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/verify`)
      .send({
        plan: 'PRO',
        billingCycle: 'monthly',
        orderId,
        paymentId: 'pay_test_1',
        signature: validSig,
      });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.data.billing.subscription.plan).toBe('PRO');
    expect(goodVerify.body.data.billing.subscription.provider).toBe('razorpay');
    expect(goodVerify.body.data.billing.subscription.isDemo).toBe(false);

    // Seed matching server-side checkout order for TEAM webhook (order_wh_42)
    await BillingEvent.create({
      workspaceId: owner.workspaceId,
      actorId: owner.userId,
      provider: 'razorpay',
      providerEventId: 'checkout:order_wh_42',
      eventType: 'CHECKOUT_CREATED',
      plan: 'TEAM',
      previousPlan: 'PRO',
      billingCycle: 'monthly',
      amount: 199900,
      currency: 'INR',
      status: 'pending',
      isDemo: false,
      summary: 'Test TEAM checkout order',
      metadata: { orderId: 'order_wh_42' },
    });

    // Webhook: missing or forged signature -> 401
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_wh_42',
            order_id: 'order_wh_42',
            amount: 199900,
            currency: 'INR',
            notes: {
              workspaceId: owner.workspaceId,
              plan: 'TEAM',
              billingCycle: 'monthly',
            },
          },
        },
      },
    });

    const forgedWh = await request(app)
      .post('/api/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', '00'.repeat(32))
      .set('X-Razorpay-Event-Id', 'evt_rzp_42')
      .send(webhookBody);
    expect(forgedWh.status).toBe(401);
    expect(forgedWh.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    // Concurrent duplicate valid webhooks -> processed exactly once via canonical paymentId key
    const goodWhSig = hmacHex(WEBHOOK_SECRET, webhookBody);
    const [wh1, wh2] = await Promise.all([
      request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', goodWhSig)
        .set('X-Razorpay-Event-Id', 'evt_rzp_42')
        .send(webhookBody),
      request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', goodWhSig)
        .set('X-Razorpay-Event-Id', 'evt_rzp_42_dup')
        .send(webhookBody),
    ]);
    expect(wh1.status).toBe(200);
    expect(wh2.status).toBe(200);
    const duplicates = [wh1.body.data.duplicate, wh2.body.data.duplicate].filter(Boolean);
    expect(duplicates).toHaveLength(1);

    const sub = await Subscription.findOne({ workspaceId: owner.workspaceId }).lean();
    expect(sub?.plan).toBe('TEAM');
    expect(await BillingEvent.countDocuments({ providerEventId: 'razorpay:payment:pay_wh_42' })).toBe(1);
  });

  it('rejects zero, underpaid, wrong-currency, mismatched-plan, and orphan webhooks, plus invalid hex signatures', async () => {
    const owner = await registerAndCreateWorkspace('Guard Owner', 'guard@example.com');
    resetTestEnv({
      BILLING_DEMO_MODE: 'false',
      RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: RAZORPAY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    const orderId = 'order_guard_100';
    await BillingEvent.create({
      workspaceId: owner.workspaceId,
      actorId: owner.userId,
      provider: 'razorpay',
      providerEventId: `checkout:${orderId}`,
      eventType: 'CHECKOUT_CREATED',
      plan: 'TEAM',
      previousPlan: 'FREE',
      billingCycle: 'monthly',
      amount: 199900,
      currency: 'INR',
      status: 'pending',
      isDemo: false,
      summary: 'Guard test checkout',
      metadata: { orderId },
    });

    const sendSignedWebhook = (bodyObj: Record<string, unknown>, eventId: string) => {
      const raw = JSON.stringify(bodyObj);
      return request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', hmacHex(WEBHOOK_SECRET, raw))
        .set('X-Razorpay-Event-Id', eventId)
        .send(raw);
    };

    // Invalid non-hex signature (same length as real HMAC)
    const rawValid = JSON.stringify({ event: 'payment.captured', payload: {} });
    const badHex = 'zz'.repeat(32);
    const badHexRes = await request(app)
      .post('/api/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', badHex)
      .send(rawValid);
    expect(badHexRes.status).toBe(401);

    // Zero amount
    const zeroRes = await sendSignedWebhook(
      {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_zero',
              order_id: orderId,
              amount: 0,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId, plan: 'TEAM', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_zero'
    );
    expect(zeroRes.status).toBe(400);
    expect(zeroRes.body.error.code).toBe('INVALID_PAYMENT_AMOUNT');

    // Underpaid
    const underpaidRes = await sendSignedWebhook(
      {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_under',
              order_id: orderId,
              amount: 100,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId, plan: 'TEAM', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_under'
    );
    expect(underpaidRes.status).toBe(400);
    expect(underpaidRes.body.error.code).toBe('INVALID_PAYMENT_AMOUNT');

    // Wrong currency
    const currencyRes = await sendSignedWebhook(
      {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_usd',
              order_id: orderId,
              amount: 199900,
              currency: 'USD',
              notes: { workspaceId: owner.workspaceId, plan: 'TEAM', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_usd'
    );
    expect(currencyRes.status).toBe(400);
    expect(currencyRes.body.error.code).toBe('PAYMENT_CURRENCY_MISMATCH');

    // No matching checkout order
    const orphanRes = await sendSignedWebhook(
      {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_orphan',
              order_id: 'order_does_not_exist',
              amount: 199900,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId, plan: 'TEAM', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_orphan'
    );
    expect(orphanRes.status).toBe(400);
    expect(orphanRes.body.error.code).toBe('CHECKOUT_ORDER_MISMATCH');

    // Workspace must remain FREE after all rejected webhooks
    const subAfterRejects = await Subscription.findOne({ workspaceId: owner.workspaceId }).lean();
    expect(subAfterRejects?.plan).toBe('FREE');
  });

  it('deduplicates across /billing/verify, payment.captured, and order.paid and ignores out-of-order failure/cancel events', async () => {
    const owner = await registerAndCreateWorkspace('Order Owner', 'order@example.com');
    resetTestEnv({
      BILLING_DEMO_MODE: 'false',
      RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: RAZORPAY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    const orderId = 'order_cross_1';
    const paymentId = 'pay_cross_1';
    await BillingEvent.create({
      workspaceId: owner.workspaceId,
      actorId: owner.userId,
      provider: 'razorpay',
      providerEventId: `checkout:${orderId}`,
      eventType: 'CHECKOUT_CREATED',
      plan: 'PRO',
      previousPlan: 'FREE',
      billingCycle: 'monthly',
      amount: 99900,
      currency: 'INR',
      status: 'pending',
      isDemo: false,
      summary: 'Cross-channel checkout',
      metadata: { orderId },
    });

    // 1. Verify via REST endpoint first
    const sig = hmacHex(RAZORPAY_SECRET, `${orderId}|${paymentId}`);
    const verifyRes = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/verify`)
      .send({
        plan: 'PRO',
        billingCycle: 'monthly',
        orderId,
        paymentId,
        signature: sig,
      });
    expect(verifyRes.status).toBe(200);
    const initialPeriodEnd = verifyRes.body.data.billing.subscription.currentPeriodEnd;
    const initialVersion = verifyRes.body.data.billing.subscription.planVersion;

    const sendSignedWebhook = (bodyObj: Record<string, unknown>, eventId: string) => {
      const raw = JSON.stringify(bodyObj);
      return request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', hmacHex(WEBHOOK_SECRET, raw))
        .set('X-Razorpay-Event-Id', eventId)
        .send(raw);
    };

    const nowSec = Math.floor(Date.now() / 1000);

    // 2. payment.captured and order.paid for the SAME paymentId -> deduplicated
    const capRes = await sendSignedWebhook(
      {
        event: 'payment.captured',
        created_at: nowSec + 5,
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_cap_1'
    );
    expect(capRes.status).toBe(200);
    expect(capRes.body.data.duplicate).toBe(true);

    const paidRes = await sendSignedWebhook(
      {
        event: 'order.paid',
        created_at: nowSec + 10,
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_order_paid_1'
    );
    expect(paidRes.status).toBe(200);
    expect(paidRes.body.data.duplicate).toBe(true);

    // Only one PAYMENT_VERIFIED row and no period extension
    expect(
      await BillingEvent.countDocuments({
        workspaceId: owner.workspaceId,
        eventType: 'PAYMENT_VERIFIED',
      })
    ).toBe(1);
    const subAfterDupes = await Subscription.findOne({ workspaceId: owner.workspaceId }).lean();
    expect(subAfterDupes?.currentPeriodEnd?.toISOString()).toBe(initialPeriodEnd);
    expect(subAfterDupes?.planVersion).toBe(initialVersion);

    // 3. Delayed payment.failed (older timestamp) must NOT overwrite active subscription
    const staleFailRes = await sendSignedWebhook(
      {
        event: 'payment.failed',
        created_at: nowSec - 600,
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: owner.workspaceId },
            },
          },
        },
      },
      'evt_stale_fail'
    );
    expect(staleFailRes.status).toBe(200);
    expect(staleFailRes.body.data.ignored).toBe(true);

    // 4. Stale subscription.cancelled (older timestamp, matching stored subscription ID) must NOT cancel active renewal
    await Subscription.updateOne(
      { workspaceId: owner.workspaceId },
      { $set: { providerSubscriptionId: 'sub_old_1' } }
    );
    const staleCancelRes = await sendSignedWebhook(
      {
        event: 'subscription.cancelled',
        created_at: nowSec - 1200,
        payload: {
          subscription: {
            entity: {
              id: 'sub_old_1',
              notes: { workspaceId: owner.workspaceId },
            },
          },
        },
      },
      'evt_stale_cancel'
    );
    expect(staleCancelRes.status).toBe(200);
    expect(staleCancelRes.body.data.ignored).toBe(true);

    const subFinal = await Subscription.findOne({ workspaceId: owner.workspaceId }).lean();
    expect(subFinal?.status).toBe('active');
    expect(subFinal?.plan).toBe('PRO');
  });

  it('blocks reactivation/downgrade bypass on past_due & expired, blocks demo with live keys, and hides billing history from MEMBER', async () => {
    const owner = await registerAndCreateWorkspace('Integrity Owner', 'integrity@example.com');
    const adminAgent = await inviteAndJoin(
      owner.agent,
      owner.workspaceId,
      'intadmin@example.com',
      'Int Admin',
      'ADMIN'
    );
    const memberAgent = await inviteAndJoin(
      owner.agent,
      owner.workspaceId,
      'intmember@example.com',
      'Int Member',
      'MEMBER'
    );

    // Upgrade to TEAM in demo mode so history has an entry
    await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'TEAM', billingCycle: 'monthly', confirmDemo: true });

    // MEMBER cannot see billing history or payment amounts; OWNER & ADMIN can
    const memberOverview = await memberAgent.get(`/api/workspaces/${owner.workspaceId}/billing`);
    expect(memberOverview.status).toBe(200);
    expect(memberOverview.body.data.billing.history).toEqual([]);
    expect(memberOverview.body.data.billing.subscription.lastPaymentAmount).toBeNull();
    expect(memberOverview.body.data.billing.subscription.lastPaymentCurrency).toBeNull();

    const adminOverview = await adminAgent.get(`/api/workspaces/${owner.workspaceId}/billing`);
    expect(adminOverview.status).toBe(200);
    expect(adminOverview.body.data.billing.history.length).toBeGreaterThan(0);

    // Set subscription to past_due (even with future currentPeriodEnd) -> reactivate & paid downgrade blocked
    await Subscription.updateOne(
      { workspaceId: owner.workspaceId },
      {
        $set: {
          plan: 'TEAM',
          status: 'past_due',
          currentPeriodEnd: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
          gracePeriodEndsAt: new Date(Date.now() - 60_000),
        },
      }
    );

    const reactPastDue = await owner.agent.post(
      `/api/workspaces/${owner.workspaceId}/billing/reactivate`
    );
    expect(reactPastDue.status).toBe(409);
    expect(reactPastDue.body.error.code).toBe('PAST_DUE_REQUIRES_PAYMENT');

    const downPastDue = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/downgrade`)
      .send({ targetPlan: 'PRO' });
    expect(downPastDue.status).toBe(409);
    expect(downPastDue.body.error.code).toBe('DOWNGRADE_REQUIRES_ACTIVE_SUBSCRIPTION');

    // Set subscription to expired -> reactivate & paid downgrade blocked
    await Subscription.updateOne(
      { workspaceId: owner.workspaceId },
      { $set: { status: 'expired', currentPeriodEnd: null } }
    );
    const reactExpired = await owner.agent.post(
      `/api/workspaces/${owner.workspaceId}/billing/reactivate`
    );
    expect(reactExpired.status).toBe(400);
    expect(reactExpired.body.error.code).toBe('SUBSCRIPTION_EXPIRED');

    const downExpired = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/downgrade`)
      .send({ targetPlan: 'PRO' });
    expect(downExpired.status).toBe(409);
    expect(downExpired.body.error.code).toBe('DOWNGRADE_REQUIRES_ACTIVE_SUBSCRIPTION');

    // Demo upgrade MUST be blocked whenever live Razorpay credentials exist, even with BILLING_DEMO_MODE=true
    resetTestEnv({
      NODE_ENV: 'production',
      BILLING_DEMO_MODE: 'true',
      RAZORPAY_KEY_ID: 'rzp_live_fakekeyforguard',
      RAZORPAY_KEY_SECRET: 'live_secret_for_guard_test',
    });
    const demoWithLive = await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'PRO', billingCycle: 'monthly', confirmDemo: true });
    expect(demoWithLive.status).toBe(403);
    expect(demoWithLive.body.error.code).toBe('DEMO_BILLING_DISABLED');
  });

  it('strictly validates stored providerSubscriptionId, plan, cycle, currency, and amount for recurring subscription webhooks', async () => {
    const wsA = await registerAndCreateWorkspace('Sub Owner A', 'suba@example.com');
    const wsB = await registerAndCreateWorkspace('Sub Owner B', 'subb@example.com');

    resetTestEnv({
      BILLING_DEMO_MODE: 'false',
      RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: RAZORPAY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    const pastTime = new Date(Date.now() - 60_000);
    await Subscription.updateOne(
      { workspaceId: wsA.workspaceId },
      {
        $set: {
          plan: 'PRO',
          status: 'active',
          billingCycle: 'monthly',
          provider: 'razorpay',
          providerSubscriptionId: 'sub_ws_a_001',
          currentPeriodStart: pastTime,
          currentPeriodEnd: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
          lastPaymentAt: pastTime,
          lastPaymentAmount: 99900,
          lastPaymentCurrency: 'INR',
          lastProviderEventAt: pastTime,
        },
      }
    );

    await Subscription.updateOne(
      { workspaceId: wsB.workspaceId },
      {
        $set: {
          plan: 'TEAM',
          status: 'active',
          billingCycle: 'monthly',
          provider: 'razorpay',
          providerSubscriptionId: 'sub_ws_b_999',
          currentPeriodStart: pastTime,
          currentPeriodEnd: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
          lastPaymentAt: pastTime,
          lastPaymentAmount: 199900,
          lastPaymentCurrency: 'INR',
          lastProviderEventAt: pastTime,
        },
      }
    );

    const sendSignedWebhook = (bodyObj: Record<string, unknown>, eventId: string) => {
      const raw = JSON.stringify(bodyObj);
      return request(app)
        .post('/api/billing/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', hmacHex(WEBHOOK_SECRET, raw))
        .set('X-Razorpay-Event-Id', eventId)
        .send(raw);
    };

    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Missing subscription ID rejected
    const missingSub = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_missing',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
        },
      },
      'evt_rec_missing'
    );
    expect(missingSub.status).toBe(400);
    expect(missingSub.body.error.code).toBe('SUBSCRIPTION_MISMATCH');

    // 2. Unknown subscription ID rejected
    const unknownSub = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_unknown',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_does_not_exist' } },
        },
      },
      'evt_rec_unknown'
    );
    expect(unknownSub.status).toBe(400);
    expect(unknownSub.body.error.code).toBe('SUBSCRIPTION_MISMATCH');

    // 3. Cross-workspace subscription ID rejected (wsB's sub ID targeting wsA)
    const crossWsSub = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_cross',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_ws_b_999' } },
        },
      },
      'evt_rec_cross'
    );
    expect(crossWsSub.status).toBe(400);
    expect(crossWsSub.body.error.code).toBe('SUBSCRIPTION_MISMATCH');

    // 4. Incorrect plan, billing cycle, currency, and amount rejected even with matching sub ID
    const badPlan = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_bad_plan',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'TEAM', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_ws_a_001' } },
        },
      },
      'evt_rec_bad_plan'
    );
    expect(badPlan.status).toBe(400);
    expect(badPlan.body.error.code).toBe('SUBSCRIPTION_MISMATCH');

    const badCycle = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_bad_cycle',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'annual' },
            },
          },
          subscription: { entity: { id: 'sub_ws_a_001' } },
        },
      },
      'evt_rec_bad_cycle'
    );
    expect(badCycle.status).toBe(400);
    expect(badCycle.body.error.code).toBe('SUBSCRIPTION_MISMATCH');

    const badCurrency = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_bad_curr',
              amount: 99900,
              currency: 'USD',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_ws_a_001' } },
        },
      },
      'evt_rec_bad_curr'
    );
    expect(badCurrency.status).toBe(400);
    expect(badCurrency.body.error.code).toBe('PAYMENT_CURRENCY_MISMATCH');

    const badAmount = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_bad_amt',
              amount: 50000,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_ws_a_001' } },
        },
      },
      'evt_rec_bad_amt'
    );
    expect(badAmount.status).toBe(400);
    expect(badAmount.body.error.code).toBe('INVALID_PAYMENT_AMOUNT');

    // 5. Unmatched cancellation / halted / completed events cannot change subscription state
    for (const evt of ['subscription.cancelled', 'subscription.halted', 'subscription.completed']) {
      const res = await sendSignedWebhook(
        {
          event: evt,
          created_at: nowSec + 10,
          payload: {
            subscription: {
              entity: {
                id: 'sub_wrong_owner',
                notes: { workspaceId: wsA.workspaceId },
              },
            },
          },
        },
        `evt_bad_${evt}`
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SUBSCRIPTION_MISMATCH');
    }

    const unchanged = await Subscription.findOne({ workspaceId: wsA.workspaceId }).lean();
    expect(unchanged?.status).toBe('active');
    expect(unchanged?.plan).toBe('PRO');

    // 6. Matching stored subscription with valid payment succeeds & renews
    const validCharge = await sendSignedWebhook(
      {
        event: 'subscription.charged',
        created_at: nowSec + 20,
        payload: {
          payment: {
            entity: {
              id: 'pay_rec_ok',
              amount: 99900,
              currency: 'INR',
              notes: { workspaceId: wsA.workspaceId, plan: 'PRO', billingCycle: 'monthly' },
            },
          },
          subscription: { entity: { id: 'sub_ws_a_001' } },
        },
      },
      'evt_rec_ok'
    );
    expect(validCharge.status).toBe(200);
    expect(validCharge.body.data.duplicate).toBe(false);

    const renewed = await Subscription.findOne({ workspaceId: wsA.workspaceId }).lean();
    expect(renewed?.status).toBe('active');
    expect(renewed?.lastProviderEventAt?.getTime()).toBe((nowSec + 20) * 1000);
  });

  it('prevents concurrent quota overshoot and cleans up BillingEvents on solo account deletion', async () => {
    const owner = await registerAndCreateWorkspace('Race Owner', 'race@example.com');

    // Fire 6 concurrent project creations against the FREE limit of 3 active projects
    const results = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((i) =>
        owner.agent
          .post(`/api/workspaces/${owner.workspaceId}/projects`)
          .send({ name: `Concurrent Project ${i}` })
      )
    );
    const created = results.filter((r) => r.status === 201);
    const blocked = results.filter(
      (r) => r.status === 403 && r.body.error.code === 'PLAN_LIMIT_REACHED'
    );
    expect(created).toHaveLength(3);
    expect(blocked).toHaveLength(3);

    // Trigger a billing event then delete solo account -> BillingEvent cleaned up
    await owner.agent
      .post(`/api/workspaces/${owner.workspaceId}/billing/demo-change`)
      .send({ plan: 'PRO', billingCycle: 'monthly', confirmDemo: true });
    expect(await BillingEvent.countDocuments({ workspaceId: owner.workspaceId })).toBeGreaterThan(0);

    const del = await owner.agent.delete('/api/auth/account').send({ password: 'Password123' });
    expect(del.status).toBe(200);
    expect(await BillingEvent.countDocuments({ workspaceId: owner.workspaceId })).toBe(0);
  });
});
