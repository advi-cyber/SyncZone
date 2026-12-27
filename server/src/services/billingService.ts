import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  PAST_DUE_GRACE_DAYS,
  PLANS,
  PLAN_LIST,
  PLAN_RANK,
  getPlanAmountMinor,
  type BillingCycle,
  type PlanCurrency,
  type PlanTier,
} from '../config/plans';
import { ActivityLog } from '../models/ActivityLog';
import { BillingEvent, type IBillingEvent } from '../models/BillingEvent';
import { StandupUpdate } from '../models/StandupUpdate';
import { Subscription, type ISubscription } from '../models/Subscription';
import { User } from '../models/User';
import { Workspace } from '../models/Workspace';
import { AppError } from '../utils/AppError';
import { withWorkspaceQuotaLock } from '../utils/quotaLock';
import {
  getWorkspaceUsageSnapshot,
  resolveEffectiveSubscription,
  type EffectiveSubscriptionState,
  type WorkspaceUsageSnapshot,
} from './entitlementService';
import {
  demoBillingProvider,
  getActivePaymentProvider,
  getPaymentProviderStatus,
  getRazorpayMode,
  isDemoBillingEnabled,
  razorpayProvider,
  type PaymentProviderStatus,
} from './paymentProvider';
import type { WorkspaceRole } from '../models/WorkspaceMember';
import { getWorkloadOverview } from './workloadService';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function computePeriodEnd(start: Date, billingCycle: BillingCycle): Date {
  const days = billingCycle === 'annual' ? 365 : 30;
  return new Date(start.getTime() + days * MS_PER_DAY);
}

function isDuplicateKeyError(err: unknown): boolean {
  return (err as { code?: number } | null)?.code === 11000;
}

export interface BillingEventDTO {
  id: string;
  eventType: string;
  provider: string;
  plan: PlanTier;
  previousPlan: PlanTier | null;
  billingCycle: BillingCycle;
  amount: number;
  currency: PlanCurrency;
  status: string;
  isDemo: boolean;
  summary: string;
  actorName: string | null;
  createdAt: Date;
}

export interface BillingOverviewDTO {
  workspaceId: string;
  workspaceName: string;
  subscription: {
    plan: PlanTier;
    effectivePlan: PlanTier;
    status: string;
    effectiveStatus: string;
    billingCycle: BillingCycle;
    provider: string;
    isDemo: boolean;
    isDegradedToFree: boolean;
    degradationReason: string | null;
    currentPeriodStart: Date;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
    cancelledAt: Date | null;
    gracePeriodEndsAt: Date | null;
    planVersion: number;
    lastPaymentAt: Date | null;
    lastPaymentAmount: number | null;
    lastPaymentCurrency: PlanCurrency | null;
  };
  entitlements: EffectiveSubscriptionState['entitlements'];
  usage: WorkspaceUsageSnapshot;
  provider: PaymentProviderStatus;
  plans: typeof PLAN_LIST;
  history: BillingEventDTO[];
}

async function ensureSubscriptionDocument(workspaceId: string): Promise<ISubscription> {
  try {
    await Subscription.findOneAndUpdate(
      { workspaceId },
      {
        $setOnInsert: {
          workspaceId,
          plan: 'FREE',
          status: 'active',
          billingCycle: 'monthly',
          provider: 'none',
          currentPeriodStart: new Date(),
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          isDemo: false,
        },
      },
      { upsert: true, new: false }
    );
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
  }

  const sub = await Subscription.findOne({ workspaceId });
  if (!sub) {
    throw new AppError('Could not load workspace subscription.', 500, 'SUBSCRIPTION_LOAD_ERROR');
  }
  return sub;
}

async function serializeHistory(events: IBillingEvent[]): Promise<BillingEventDTO[]> {
  const actorIds = Array.from(
    new Set(
      events
        .map((e) => (e.actorId ? e.actorId.toString() : null))
        .filter((id): id is string => Boolean(id))
    )
  );

  const users =
    actorIds.length > 0
      ? await User.find({ _id: { $in: actorIds } })
          .select('name')
          .lean()
      : [];
  const nameMap = new Map(users.map((u) => [u._id.toString(), u.name]));

  return events.map((e) => ({
    id: e._id.toString(),
    eventType: e.eventType,
    provider: e.provider,
    plan: e.plan,
    previousPlan: e.previousPlan ?? null,
    billingCycle: e.billingCycle,
    amount: e.amount,
    currency: e.currency,
    status: e.status,
    isDemo: e.isDemo,
    summary: e.summary,
    actorName: e.actorId ? nameMap.get(e.actorId.toString()) ?? 'Deleted user' : null,
    createdAt: e.createdAt,
  }));
}

export async function getBillingOverview(
  workspaceId: string,
  viewerRole: WorkspaceRole = 'OWNER'
): Promise<BillingOverviewDTO> {
  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) {
    throw new AppError('Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
  }

  const subscription = await ensureSubscriptionDocument(workspaceId);
  const now = new Date();
  const effective = resolveEffectiveSubscription(subscription, now);
  const canViewHistory = viewerRole === 'OWNER' || viewerRole === 'ADMIN';

  const [usage, rawEvents] = await Promise.all([
    getWorkspaceUsageSnapshot(
      workspaceId,
      workspace.ownerId.toString(),
      effective.limits,
      now
    ),
    canViewHistory
      ? BillingEvent.find({ workspaceId }).sort({ createdAt: -1 }).limit(25)
      : Promise.resolve([] as IBillingEvent[]),
  ]);

  const history = canViewHistory ? await serializeHistory(rawEvents) : [];

  return {
    workspaceId: workspace._id.toString(),
    workspaceName: workspace.name,
    subscription: {
      plan: subscription.plan,
      effectivePlan: effective.effectivePlan,
      status: subscription.status,
      effectiveStatus: effective.effectiveStatus,
      billingCycle: subscription.billingCycle,
      provider: subscription.provider,
      isDemo: subscription.isDemo,
      isDegradedToFree: effective.isDegradedToFree,
      degradationReason: effective.degradationReason,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      cancelledAt: subscription.cancelledAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt,
      planVersion: subscription.planVersion,
      lastPaymentAt: canViewHistory ? subscription.lastPaymentAt : null,
      lastPaymentAmount: canViewHistory ? subscription.lastPaymentAmount : null,
      lastPaymentCurrency: canViewHistory ? subscription.lastPaymentCurrency : null,
    },
    entitlements: effective.entitlements,
    usage,
    provider: getPaymentProviderStatus(),
    plans: PLAN_LIST,
    history,
  };
}

export async function createCheckoutIntent(
  workspaceId: string,
  actorId: string,
  input: { plan: 'PRO' | 'TEAM'; billingCycle: BillingCycle; currency: PlanCurrency }
) {
  const provider = getActivePaymentProvider();
  const amountMinor = getPlanAmountMinor(input.plan, input.billingCycle, input.currency);
  const receipt = `sz_${workspaceId.slice(-8)}_${Date.now().toString(36)}`;

  const intent = await provider.createCheckoutIntent({
    workspaceId,
    plan: input.plan,
    billingCycle: input.billingCycle,
    amountMinor,
    currency: input.currency,
    receipt,
  });

  await withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    subscription.providerOrderId = intent.orderId;
    await subscription.save();

    await BillingEvent.create({
      workspaceId,
      actorId,
      provider: intent.provider,
      providerEventId: `checkout:${intent.orderId}`,
      eventType: 'CHECKOUT_CREATED',
      plan: input.plan,
      previousPlan: subscription.plan,
      billingCycle: input.billingCycle,
      amount: intent.amountMinor,
      currency: intent.currency,
      status: 'pending',
      isDemo: intent.isDemo,
      summary: intent.isDemo
        ? `[DEMO] Checkout prepared for ${PLANS[input.plan].name} (${input.billingCycle})`
        : `Checkout order created for ${PLANS[input.plan].name} (${input.billingCycle})`,
      metadata: {
        orderId: intent.orderId,
        mode: intent.mode,
      },
    });
  });

  return intent;
}

/**
 * Clearly labelled development/test plan transition.
 * Strictly blocked in production unless BILLING_DEMO_MODE=true is explicitly set.
 * Never claims a real payment occurred.
 */
export async function confirmDemoPlanChange(
  workspaceId: string,
  actorId: string,
  input: { plan: PlanTier; billingCycle: BillingCycle }
) {
  if (getRazorpayMode() === 'live') {
    throw new AppError(
      'Demo billing mode is strictly disabled when live Razorpay credentials are configured.',
      403,
      'DEMO_BILLING_DISABLED'
    );
  }

  if (!isDemoBillingEnabled()) {
    throw new AppError(
      'Demo billing mode is disabled in this environment. Use the configured payment provider.',
      403,
      'DEMO_BILLING_DISABLED'
    );
  }

  // Ensure demo provider itself allows execution.
  if (!demoBillingProvider.isConfigured()) {
    throw new AppError('Demo billing mode is disabled.', 403, 'DEMO_BILLING_DISABLED');
  }

  return withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    const previousPlan = subscription.plan;
    const now = new Date();
    const isFree = input.plan === 'FREE';
    const isUpgrade = PLAN_RANK[input.plan] > PLAN_RANK[previousPlan];
    const amountMinor = isFree ? 0 : getPlanAmountMinor(input.plan, input.billingCycle, 'INR');

    subscription.plan = input.plan;
    subscription.status = 'active';
    subscription.billingCycle = isFree ? 'monthly' : input.billingCycle;
    subscription.provider = isFree ? 'none' : 'demo';
    subscription.isDemo = !isFree;
    subscription.currentPeriodStart = now;
    subscription.currentPeriodEnd = isFree ? null : computePeriodEnd(now, input.billingCycle);
    subscription.cancelAtPeriodEnd = false;
    subscription.cancelledAt = null;
    subscription.gracePeriodEndsAt = null;
    subscription.planVersion += 1;
    subscription.lastPaymentAt = isFree ? subscription.lastPaymentAt : now;
    subscription.lastPaymentAmount = isFree ? null : amountMinor;
    subscription.lastPaymentCurrency = isFree ? null : 'INR';
    await subscription.save();

    await BillingEvent.create({
      workspaceId,
      actorId,
      provider: isFree ? 'none' : 'demo',
      providerEventId: `demo:${workspaceId}:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`,
      eventType: isUpgrade ? 'PLAN_UPGRADED' : 'PLAN_DOWNGRADED',
      plan: input.plan,
      previousPlan,
      billingCycle: subscription.billingCycle,
      amount: amountMinor,
      currency: 'INR',
      status: 'succeeded',
      isDemo: true,
      summary: isFree
        ? `[DEMO] Switched from ${PLANS[previousPlan].name} to Free`
        : `[DEMO] ${isUpgrade ? 'Upgraded' : 'Changed'} plan from ${PLANS[previousPlan].name} to ${PLANS[input.plan].name} (${input.billingCycle}) — no real charge`,
      metadata: {
        demo: true,
      },
    });

    return getBillingOverview(workspaceId);
  });
}

/**
 * Verifies a completed Razorpay payment strictly on the server via HMAC-SHA256
 * and checks that the orderId belongs to a checkout intent created for this workspace,
 * plan, and billing cycle. Never trusts frontend-only success claims.
 */
export async function verifyRazorpayPayment(
  workspaceId: string,
  actorId: string,
  input: {
    plan: 'PRO' | 'TEAM';
    billingCycle: BillingCycle;
    orderId: string;
    paymentId: string;
    signature: string;
  }
) {
  if (!razorpayProvider.isConfigured()) {
    throw new AppError(
      'Razorpay is not configured in this environment.',
      503,
      'PAYMENT_PROVIDER_UNCONFIGURED'
    );
  }

  const valid = razorpayProvider.verifyPaymentSignature({
    orderId: input.orderId,
    paymentId: input.paymentId,
    signature: input.signature,
  });

  if (!valid) {
    throw new AppError(
      'Payment signature verification failed. No plan change was applied.',
      400,
      'INVALID_PAYMENT_SIGNATURE'
    );
  }

  const checkoutEvent = await BillingEvent.findOne({
    workspaceId,
    provider: 'razorpay',
    eventType: 'CHECKOUT_CREATED',
    'metadata.orderId': input.orderId,
    plan: input.plan,
    billingCycle: input.billingCycle,
  }).lean();

  if (!checkoutEvent) {
    throw new AppError(
      'Matching checkout order was not found for this workspace and plan.',
      400,
      'CHECKOUT_ORDER_MISMATCH'
    );
  }

  const expectedAmount = getPlanAmountMinor(
    checkoutEvent.plan,
    checkoutEvent.billingCycle,
    checkoutEvent.currency
  );
  if (checkoutEvent.amount !== expectedAmount) {
    throw new AppError(
      'Checkout order amount does not match the current plan price.',
      400,
      'INVALID_PAYMENT_AMOUNT'
    );
  }

  return withWorkspaceQuotaLock(workspaceId, async () => {
    // Canonical payment deduplication key shared across /billing/verify and Razorpay webhooks.
    const providerEventId = `razorpay:payment:${input.paymentId}`;
    const subscription = await ensureSubscriptionDocument(workspaceId);
    const previousPlan = subscription.plan;
    const now = new Date();

    try {
      await BillingEvent.create({
        workspaceId,
        actorId,
        provider: 'razorpay',
        providerEventId,
        eventType: 'PAYMENT_VERIFIED',
        plan: input.plan,
        previousPlan,
        billingCycle: input.billingCycle,
        amount: checkoutEvent.amount,
        currency: checkoutEvent.currency,
        status: 'succeeded',
        isDemo: false,
        summary: `Verified Razorpay payment for ${PLANS[input.plan].name} (${input.billingCycle})`,
        metadata: {
          orderId: input.orderId,
          paymentId: input.paymentId,
        },
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        // Idempotent replay: payment was already verified and recorded (via verify or webhook).
        return getBillingOverview(workspaceId);
      }
      throw err;
    }

    subscription.plan = input.plan;
    subscription.status = 'active';
    subscription.billingCycle = input.billingCycle;
    subscription.provider = 'razorpay';
    subscription.providerOrderId = input.orderId;
    subscription.isDemo = false;
    subscription.currentPeriodStart = now;
    subscription.currentPeriodEnd = computePeriodEnd(now, input.billingCycle);
    subscription.cancelAtPeriodEnd = false;
    subscription.cancelledAt = null;
    subscription.gracePeriodEndsAt = null;
    subscription.planVersion += 1;
    subscription.lastPaymentAt = now;
    subscription.lastPaymentAmount = checkoutEvent.amount;
    subscription.lastPaymentCurrency = checkoutEvent.currency;
    if (!subscription.lastProviderEventAt || now >= subscription.lastProviderEventAt) {
      subscription.lastProviderEventAt = now;
    }
    await subscription.save();

    return getBillingOverview(workspaceId);
  });
}

export async function cancelWorkspaceSubscription(
  workspaceId: string,
  actorId: string,
  input: { immediate: boolean }
) {
  return withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    if (subscription.plan === 'FREE') {
      throw new AppError(
        'The Free plan cannot be canceled.',
        400,
        'ALREADY_ON_FREE_PLAN'
      );
    }

    const now = new Date();
    const previousPlan = subscription.plan;
    subscription.cancelledAt = now;
    subscription.planVersion += 1;

    if (input.immediate || !subscription.currentPeriodEnd || subscription.currentPeriodEnd <= now) {
      subscription.status = 'canceled';
      subscription.cancelAtPeriodEnd = false;
      subscription.currentPeriodEnd = now;
    } else {
      subscription.cancelAtPeriodEnd = true;
      subscription.status = 'canceled';
    }

    await subscription.save();

    await BillingEvent.create({
      workspaceId,
      actorId,
      provider: subscription.provider,
      eventType: 'SUBSCRIPTION_CANCELED',
      plan: previousPlan,
      previousPlan,
      billingCycle: subscription.billingCycle,
      amount: 0,
      currency: subscription.lastPaymentCurrency ?? 'INR',
      status: 'recorded',
      isDemo: subscription.isDemo,
      summary: input.immediate
        ? `Canceled ${PLANS[previousPlan].name} immediately — reverted to Free limits (data preserved)`
        : `Scheduled ${PLANS[previousPlan].name} cancellation at period end`,
      metadata: { immediate: input.immediate },
    });

    return getBillingOverview(workspaceId);
  });
}

export async function reactivateWorkspaceSubscription(workspaceId: string, actorId: string) {
  return withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    if (subscription.plan === 'FREE') {
      throw new AppError(
        'No paid subscription to reactivate. Choose a plan to upgrade.',
        400,
        'NO_PAID_SUBSCRIPTION'
      );
    }

    // Never clear past_due status without a verified payment.
    if (subscription.status === 'past_due') {
      throw new AppError(
        'A past-due subscription cannot be reactivated without completing payment.',
        409,
        'PAST_DUE_REQUIRES_PAYMENT'
      );
    }

    const now = new Date();
    if (
      subscription.status === 'expired' ||
      !subscription.currentPeriodEnd ||
      subscription.currentPeriodEnd.getTime() <= now.getTime()
    ) {
      throw new AppError(
        'This subscription period has already ended. Start a new upgrade to renew.',
        400,
        'SUBSCRIPTION_EXPIRED'
      );
    }

    if (subscription.status !== 'canceled') {
      throw new AppError(
        'Only a canceled subscription within its paid period can be reactivated.',
        400,
        'SUBSCRIPTION_NOT_CANCELED'
      );
    }

    subscription.status = 'active';
    subscription.cancelAtPeriodEnd = false;
    subscription.cancelledAt = null;
    subscription.planVersion += 1;
    await subscription.save();

    await BillingEvent.create({
      workspaceId,
      actorId,
      provider: subscription.provider,
      eventType: 'SUBSCRIPTION_REACTIVATED',
      plan: subscription.plan,
      previousPlan: subscription.plan,
      billingCycle: subscription.billingCycle,
      amount: 0,
      currency: subscription.lastPaymentCurrency ?? 'INR',
      status: 'recorded',
      isDemo: subscription.isDemo,
      summary: `Reactivated ${PLANS[subscription.plan].name} subscription`,
      metadata: {},
    });

    return getBillingOverview(workspaceId);
  });
}

export async function downgradeWorkspacePlan(
  workspaceId: string,
  actorId: string,
  input: { targetPlan: 'FREE' | 'PRO'; billingCycle?: BillingCycle }
) {
  return withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    const previousPlan = subscription.plan;

    if (PLAN_RANK[input.targetPlan] >= PLAN_RANK[previousPlan]) {
      throw new AppError(
        `Cannot downgrade from ${PLANS[previousPlan].name} to ${PLANS[input.targetPlan].name}.`,
        400,
        'NOT_A_DOWNGRADE'
      );
    }

    const now = new Date();
    const isFree = input.targetPlan === 'FREE';

    // Never turn past_due or expired subscriptions into active paid plans via downgrade,
    // and never synthesize a brand-new paid period without verified payment.
    if (!isFree) {
      const hasActivePaidPeriod =
        (subscription.status === 'active' ||
          subscription.status === 'trialing' ||
          subscription.status === 'canceled') &&
        subscription.currentPeriodEnd !== null &&
        subscription.currentPeriodEnd.getTime() > now.getTime();

      if (!hasActivePaidPeriod) {
        throw new AppError(
          `Cannot downgrade a ${subscription.status} subscription to ${PLANS[input.targetPlan].name} without an active paid period. Downgrade to Free or complete payment first.`,
          409,
          'DOWNGRADE_REQUIRES_ACTIVE_SUBSCRIPTION'
        );
      }
    }

    subscription.plan = input.targetPlan;
    subscription.status = isFree ? 'active' : subscription.status;
    subscription.billingCycle = isFree
      ? 'monthly'
      : input.billingCycle ?? subscription.billingCycle;
    subscription.provider = isFree ? 'none' : subscription.provider;
    subscription.isDemo = isFree ? false : subscription.isDemo;
    subscription.currentPeriodStart = isFree ? now : subscription.currentPeriodStart;
    subscription.currentPeriodEnd = isFree ? null : subscription.currentPeriodEnd;
    subscription.cancelAtPeriodEnd = isFree ? false : subscription.cancelAtPeriodEnd;
    subscription.cancelledAt = isFree ? null : subscription.cancelledAt;
    subscription.gracePeriodEndsAt = null;
    subscription.planVersion += 1;
    await subscription.save();

    await BillingEvent.create({
      workspaceId,
      actorId,
      provider: subscription.provider,
      eventType: 'PLAN_DOWNGRADED',
      plan: input.targetPlan,
      previousPlan,
      billingCycle: subscription.billingCycle,
      amount: 0,
      currency: subscription.lastPaymentCurrency ?? 'INR',
      status: 'recorded',
      isDemo: subscription.isDemo,
      summary: `Downgraded from ${PLANS[previousPlan].name} to ${PLANS[input.targetPlan].name} (existing data preserved)`,
      metadata: {},
    });

    return getBillingOverview(workspaceId);
  });
}

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        created_at?: number;
        notes?: Record<string, string>;
      };
    };
    subscription?: {
      entity?: {
        id?: string;
        status?: string;
        created_at?: number;
        notes?: Record<string, string>;
      };
    };
  };
}

function resolveWebhookEventTime(parsed: RazorpayWebhookBody, fallback: Date): Date {
  const candidates = [
    parsed.created_at,
    parsed.payload?.payment?.entity?.created_at,
    parsed.payload?.subscription?.entity?.created_at,
  ];
  for (const ts of candidates) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      // Razorpay timestamps are Unix epoch seconds.
      const ms = ts > 1_000_000_000_000 ? ts : ts * 1000;
      return new Date(ms);
    }
  }
  return fallback;
}

/**
 * Verifies the raw Razorpay webhook signature using HMAC-SHA256 + timingSafeEqual,
 * validates payment amount/currency/checkout order against server-side records,
 * deduplicates payments canonically across verify + webhooks using payment.id,
 * and rejects stale out-of-order failure/cancellation events.
 */
export async function processRazorpayWebhook(
  rawBody: Buffer,
  signature: string,
  eventIdHeader?: string
): Promise<{ received: true; duplicate: boolean; ignored?: boolean; eventType: string }> {
  const valid = razorpayProvider.verifyWebhookSignature(rawBody, signature);
  if (!valid) {
    throw new AppError(
      'Invalid webhook signature.',
      401,
      'INVALID_WEBHOOK_SIGNATURE'
    );
  }

  let parsed: RazorpayWebhookBody;
  try {
    parsed = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhookBody;
  } catch {
    throw new AppError('Invalid webhook JSON payload.', 400, 'INVALID_WEBHOOK_PAYLOAD');
  }

  const eventType = typeof parsed.event === 'string' ? parsed.event : 'unknown';
  const payment = parsed.payload?.payment?.entity;
  const subEntity = parsed.payload?.subscription?.entity;
  const notes = payment?.notes ?? subEntity?.notes ?? {};
  const workspaceId = notes.workspaceId;

  if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
    throw new AppError(
      'Webhook payload is missing a valid workspaceId note.',
      400,
      'INVALID_WEBHOOK_WORKSPACE'
    );
  }

  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) {
    throw new AppError('Target workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
  }

  const isPaymentSuccessEvent =
    eventType === 'payment.captured' ||
    eventType === 'order.paid' ||
    eventType === 'subscription.charged';

  const isRecurringSubscriptionEvent =
    eventType === 'subscription.charged' ||
    eventType === 'subscription.cancelled' ||
    eventType === 'subscription.halted' ||
    eventType === 'subscription.completed';

  const incomingSubscriptionId =
    typeof subEntity?.id === 'string' ? subEntity.id.trim() : '';

  if (isRecurringSubscriptionEvent && !incomingSubscriptionId) {
    throw new AppError(
      'Recurring subscription webhook is missing a valid subscription ID.',
      400,
      'SUBSCRIPTION_MISMATCH'
    );
  }

  const now = new Date();
  const eventTime = resolveWebhookEventTime(parsed, now);
  const rawEventKey =
    eventIdHeader?.trim() ||
    crypto.createHash('sha256').update(rawBody).digest('hex');

  // Authoritative plan/cycle/amount/currency validation for payment capture events.
  let validatedPlan: 'PRO' | 'TEAM' | null = null;
  let validatedCycle: BillingCycle | null = null;
  let validatedAmount = 0;
  let validatedCurrency: PlanCurrency = 'INR';
  let canonicalPaymentEventId: string | null = null;

  if (isPaymentSuccessEvent) {
    const paymentId = typeof payment?.id === 'string' ? payment.id.trim() : '';
    if (!paymentId) {
      throw new AppError(
        'Webhook payment event is missing a valid payment ID.',
        400,
        'INVALID_PAYMENT_ID'
      );
    }

    if (
      typeof payment?.amount !== 'number' ||
      !Number.isInteger(payment.amount) ||
      payment.amount <= 0
    ) {
      throw new AppError(
        'Webhook payment amount must be a positive integer.',
        400,
        'INVALID_PAYMENT_AMOUNT'
      );
    }

    if (payment.currency !== 'INR' && payment.currency !== 'USD') {
      throw new AppError(
        'Webhook payment currency is missing or unsupported.',
        400,
        'PAYMENT_CURRENCY_MISMATCH'
      );
    }

    const orderId = typeof payment.order_id === 'string' ? payment.order_id.trim() : '';
    const requiresCheckoutOrder = eventType !== 'subscription.charged' || orderId.length > 0;

    if (requiresCheckoutOrder) {
      if (!orderId) {
        throw new AppError(
          'Webhook order-based payment is missing an order ID.',
          400,
          'CHECKOUT_ORDER_MISMATCH'
        );
      }

      const checkoutEvent = await BillingEvent.findOne({
        workspaceId,
        provider: 'razorpay',
        eventType: 'CHECKOUT_CREATED',
        'metadata.orderId': orderId,
      }).lean();

      if (!checkoutEvent) {
        throw new AppError(
          'No matching server-created checkout order was found for this webhook.',
          400,
          'CHECKOUT_ORDER_MISMATCH'
        );
      }

      if (checkoutEvent.plan !== 'PRO' && checkoutEvent.plan !== 'TEAM') {
        throw new AppError(
          'Checkout order plan is invalid.',
          400,
          'CHECKOUT_ORDER_MISMATCH'
        );
      }

      // Reject mismatched untrusted notes or underpaid/wrong-currency transactions.
      if (notes.plan !== undefined && notes.plan !== checkoutEvent.plan) {
        throw new AppError(
          'Webhook plan does not match the checkout order.',
          400,
          'CHECKOUT_ORDER_MISMATCH'
        );
      }
      if (notes.billingCycle !== undefined && notes.billingCycle !== checkoutEvent.billingCycle) {
        throw new AppError(
          'Webhook billing cycle does not match the checkout order.',
          400,
          'CHECKOUT_ORDER_MISMATCH'
        );
      }
      if (payment.currency !== checkoutEvent.currency) {
        throw new AppError(
          'Webhook currency does not match the checkout order.',
          400,
          'PAYMENT_CURRENCY_MISMATCH'
        );
      }

      const expectedMin = getPlanAmountMinor(
        checkoutEvent.plan,
        checkoutEvent.billingCycle,
        checkoutEvent.currency
      );
      if (payment.amount !== checkoutEvent.amount || payment.amount < expectedMin) {
        throw new AppError(
          'Webhook payment amount does not match the required plan price.',
          400,
          'INVALID_PAYMENT_AMOUNT'
        );
      }

      validatedPlan = checkoutEvent.plan;
      validatedCycle = checkoutEvent.billingCycle;
      validatedAmount = payment.amount;
      validatedCurrency = checkoutEvent.currency;
    } else {
      // Recurring subscription.charged without order_id: finalized against stored
      // providerSubscriptionId, plan, billingCycle, and currency inside the workspace lock.
      validatedAmount = payment.amount;
      validatedCurrency = payment.currency;
    }

    // Canonical payment deduplication key shared with verifyRazorpayPayment,
    // payment.captured, order.paid, and subscription.charged.
    canonicalPaymentEventId = `razorpay:payment:${paymentId}`;
  }

  return withWorkspaceQuotaLock(workspaceId, async () => {
    const subscription = await ensureSubscriptionDocument(workspaceId);
    const previousPlan = subscription.plan;
    const providerEventId = canonicalPaymentEventId ?? `razorpay:wh:${rawEventKey}`;

    // Strict ownership verification for all recurring subscription lifecycle events.
    if (isRecurringSubscriptionEvent) {
      if (
        subscription.provider !== 'razorpay' ||
        !subscription.providerSubscriptionId ||
        subscription.providerSubscriptionId !== incomingSubscriptionId
      ) {
        throw new AppError(
          'Webhook subscription ID does not match this workspace subscription.',
          400,
          'SUBSCRIPTION_MISMATCH'
        );
      }

      if (eventType === 'subscription.charged') {
        if (subscription.plan !== 'PRO' && subscription.plan !== 'TEAM') {
          throw new AppError(
            'Stored subscription is not on a paid recurring plan.',
            400,
            'SUBSCRIPTION_MISMATCH'
          );
        }

        if (notes.plan !== undefined && notes.plan !== subscription.plan) {
          throw new AppError(
            'Recurring webhook plan does not match the stored subscription.',
            400,
            'SUBSCRIPTION_MISMATCH'
          );
        }
        if (
          notes.billingCycle !== undefined &&
          notes.billingCycle !== subscription.billingCycle
        ) {
          throw new AppError(
            'Recurring webhook billing cycle does not match the stored subscription.',
            400,
            'SUBSCRIPTION_MISMATCH'
          );
        }

        const expectedCurrency = subscription.lastPaymentCurrency;
        if (!expectedCurrency || validatedCurrency !== expectedCurrency) {
          throw new AppError(
            'Recurring webhook currency does not match the stored subscription.',
            400,
            'PAYMENT_CURRENCY_MISMATCH'
          );
        }

        const expectedMin = getPlanAmountMinor(
          subscription.plan,
          subscription.billingCycle,
          expectedCurrency
        );
        if (validatedAmount < expectedMin) {
          throw new AppError(
            'Recurring webhook payment amount is less than the required plan price.',
            400,
            'INVALID_PAYMENT_AMOUNT'
          );
        }

        // If an order_id was also present, confirm it matched the stored plan/cycle/currency.
        if (validatedPlan && validatedPlan !== subscription.plan) {
          throw new AppError(
            'Recurring webhook checkout plan does not match the stored subscription.',
            400,
            'SUBSCRIPTION_MISMATCH'
          );
        }
        if (validatedCycle && validatedCycle !== subscription.billingCycle) {
          throw new AppError(
            'Recurring webhook checkout cycle does not match the stored subscription.',
            400,
            'SUBSCRIPTION_MISMATCH'
          );
        }

        validatedPlan = subscription.plan;
        validatedCycle = subscription.billingCycle;
        validatedCurrency = expectedCurrency;
      }
    }

    const recordPlan = validatedPlan ?? subscription.plan;
    const recordCycle: BillingCycle = validatedCycle ?? subscription.billingCycle;
    const recordCurrency: PlanCurrency = isPaymentSuccessEvent
      ? validatedCurrency
      : payment?.currency === 'USD' || payment?.currency === 'INR'
        ? payment.currency
        : subscription.lastPaymentCurrency ?? 'INR';
    const recordAmount = isPaymentSuccessEvent
      ? validatedAmount
      : typeof payment?.amount === 'number' && payment.amount >= 0
        ? payment.amount
        : 0;

    // Determine whether a non-payment event is stale / out-of-order.
    let staleIgnored = false;
    if (eventType === 'payment.failed') {
      const paymentId = typeof payment?.id === 'string' ? payment.id.trim() : '';
      const alreadySucceeded = paymentId
        ? Boolean(
            await BillingEvent.findOne({
              providerEventId: `razorpay:payment:${paymentId}`,
            })
              .select('_id')
              .lean()
          )
        : false;
      const olderThanSuccess =
        subscription.status === 'active' &&
        subscription.lastPaymentAt !== null &&
        eventTime.getTime() <= subscription.lastPaymentAt.getTime();
      const olderThanLastEvent =
        subscription.lastProviderEventAt !== null &&
        eventTime.getTime() < subscription.lastProviderEventAt.getTime();
      staleIgnored = alreadySucceeded || olderThanSuccess || olderThanLastEvent;
    } else if (
      eventType === 'subscription.cancelled' ||
      eventType === 'subscription.halted' ||
      eventType === 'subscription.completed'
    ) {
      const olderThanPayment =
        subscription.lastPaymentAt !== null &&
        eventTime.getTime() < subscription.lastPaymentAt.getTime();
      const olderThanLastEvent =
        subscription.lastProviderEventAt !== null &&
        eventTime.getTime() < subscription.lastProviderEventAt.getTime();
      staleIgnored = olderThanPayment || olderThanLastEvent;
    }

    // Reserve idempotency ledger entry BEFORE mutating Subscription.
    let billingEventType:
      | 'PAYMENT_VERIFIED'
      | 'PAYMENT_PAST_DUE'
      | 'SUBSCRIPTION_CANCELED'
      | 'SUBSCRIPTION_EXPIRED'
      | 'WEBHOOK_PROCESSED' = 'WEBHOOK_PROCESSED';
    let billingEventStatus: 'succeeded' | 'failed' | 'recorded' = 'recorded';
    let summary = `Processed Razorpay webhook: ${eventType}`;

    if (isPaymentSuccessEvent) {
      billingEventType = 'PAYMENT_VERIFIED';
      billingEventStatus = 'succeeded';
      summary = `Webhook confirmed payment for ${PLANS[recordPlan].name} (${recordCycle})`;
    } else if (eventType === 'payment.failed') {
      billingEventType = 'PAYMENT_PAST_DUE';
      billingEventStatus = 'failed';
      summary = staleIgnored
        ? 'Ignored out-of-order failed payment webhook'
        : `Webhook reported failed payment — grace period active for ${PAST_DUE_GRACE_DAYS} days`;
    } else if (eventType === 'subscription.cancelled') {
      billingEventType = 'SUBSCRIPTION_CANCELED';
      summary = staleIgnored
        ? 'Ignored stale subscription cancellation webhook'
        : `Webhook canceled ${PLANS[previousPlan].name} subscription`;
    } else if (eventType === 'subscription.halted' || eventType === 'subscription.completed') {
      billingEventType = 'SUBSCRIPTION_EXPIRED';
      summary = staleIgnored
        ? 'Ignored stale subscription expiration webhook'
        : `Webhook marked ${PLANS[previousPlan].name} subscription expired`;
    }

    try {
      await BillingEvent.create({
        workspaceId,
        actorId: null,
        provider: 'razorpay',
        providerEventId,
        eventType: billingEventType,
        plan: recordPlan,
        previousPlan,
        billingCycle: recordCycle,
        amount: recordAmount,
        currency: recordCurrency,
        status: billingEventStatus,
        isDemo: false,
        summary,
        metadata: {
          webhookEvent: eventType,
          orderId: payment?.order_id ?? null,
          paymentId: payment?.id ?? null,
          subscriptionId: subEntity?.id ?? null,
          staleIgnored,
        },
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return { received: true as const, duplicate: true, eventType };
      }
      throw err;
    }

    if (staleIgnored) {
      return { received: true as const, duplicate: false, ignored: true, eventType };
    }

    if (isPaymentSuccessEvent && validatedPlan && validatedCycle) {
      const isNewerPayment =
        !subscription.lastPaymentAt || eventTime.getTime() >= subscription.lastPaymentAt.getTime();
      if (isNewerPayment) {
        subscription.plan = validatedPlan;
        subscription.status = 'active';
        subscription.billingCycle = validatedCycle;
        subscription.provider = 'razorpay';
        subscription.isDemo = false;
        if (payment?.order_id) subscription.providerOrderId = payment.order_id;
        if (subEntity?.id) subscription.providerSubscriptionId = subEntity.id;
        subscription.currentPeriodStart = eventTime;
        subscription.currentPeriodEnd = computePeriodEnd(eventTime, validatedCycle);
        subscription.cancelAtPeriodEnd = false;
        subscription.cancelledAt = null;
        subscription.gracePeriodEndsAt = null;
        subscription.planVersion += 1;
        subscription.lastPaymentAt = eventTime;
        subscription.lastPaymentAmount = validatedAmount;
        subscription.lastPaymentCurrency = validatedCurrency;
        subscription.lastProviderEventAt = eventTime;
        await subscription.save();
      }
    } else if (eventType === 'payment.failed') {
      if (subscription.plan !== 'FREE') {
        subscription.status = 'past_due';
        subscription.gracePeriodEndsAt = new Date(
          eventTime.getTime() + PAST_DUE_GRACE_DAYS * MS_PER_DAY
        );
        subscription.lastProviderEventAt = eventTime;
        subscription.planVersion += 1;
        await subscription.save();
      }
    } else if (eventType === 'subscription.cancelled') {
      subscription.status = 'canceled';
      subscription.cancelAtPeriodEnd = true;
      subscription.cancelledAt = eventTime;
      subscription.lastProviderEventAt = eventTime;
      subscription.planVersion += 1;
      await subscription.save();
    } else if (eventType === 'subscription.halted' || eventType === 'subscription.completed') {
      subscription.status = 'expired';
      subscription.lastProviderEventAt = eventTime;
      subscription.planVersion += 1;
      await subscription.save();
    }

    return { received: true as const, duplicate: false, eventType };
  });
}

/**
 * PRO/TEAM entitlement-gated exports proving strict backend enforcement.
 */
export async function exportWorkloadInsights(
  workspaceId: string,
  user: { id: string; role: 'OWNER' | 'ADMIN' | 'MEMBER' },
  projectId?: string
) {
  const overview = await getWorkloadOverview(workspaceId, user, projectId ? { projectId } : undefined);
  return {
    exportedAt: new Date().toISOString(),
    scope: overview.scope,
    summary: overview.summary,
    members: overview.members.map((m) => ({
      userId: m.userId,
      name: m.name,
      role: m.role,
      activeScore: m.activeScore,
      level: m.level,
      activeTaskCount: m.activeTaskCount,
      overdueCount: m.overdueCount,
      blockedTaskCount: m.blockedTaskCount,
    })),
    recommendations: overview.recommendations,
  };
}

export async function exportStandupHistory(workspaceId: string) {
  const entries = await StandupUpdate.find({ workspaceId })
    .sort({ standupDate: -1, createdAt: -1 })
    .limit(500)
    .lean();

  const userIds = Array.from(new Set(entries.map((e) => e.userId.toString())));
  const users = await User.find({ _id: { $in: userIds } })
    .select('name')
    .lean();
  const nameMap = new Map(users.map((u) => [u._id.toString(), u.name]));

  return {
    exportedAt: new Date().toISOString(),
    totalEntries: entries.length,
    entries: entries.map((e) => ({
      id: e._id.toString(),
      date: e.standupDate,
      timezone: e.timezone,
      authorName: nameMap.get(e.userId.toString()) ?? 'Deleted user',
      yesterday: e.yesterday,
      today: e.today,
      blockers: e.blockers,
      createdAt: e.createdAt,
    })),
  };
}

export async function exportWorkspaceAuditLog(workspaceId: string) {
  const [billingEvents, activityLogs] = await Promise.all([
    BillingEvent.find({ workspaceId }).sort({ createdAt: -1 }).limit(200),
    ActivityLog.find({ workspaceId }).sort({ createdAt: -1 }).limit(200).lean(),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    billingEvents: await serializeHistory(billingEvents),
    recentActivityCount: activityLogs.length,
    recentActivity: activityLogs.map((a) => ({
      id: a._id.toString(),
      action: a.action,
      entityType: a.entityType,
      summary: a.summary,
      createdAt: a.createdAt,
    })),
  };
}
