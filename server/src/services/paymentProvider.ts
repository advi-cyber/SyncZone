import crypto from 'crypto';
import { getEnv } from '../config/env';
import type { BillingCycle, PlanCurrency, PlanTier } from '../config/plans';
import { AppError } from '../utils/AppError';

export type PaymentMode = 'demo' | 'test' | 'live' | 'unconfigured';

export interface CheckoutIntentInput {
  workspaceId: string;
  plan: PlanTier;
  billingCycle: BillingCycle;
  amountMinor: number;
  currency: PlanCurrency;
  receipt: string;
}

export interface CheckoutIntentResult {
  provider: 'demo' | 'razorpay';
  mode: Exclude<PaymentMode, 'unconfigured'>;
  isDemo: boolean;
  orderId: string;
  amountMinor: number;
  currency: PlanCurrency;
  keyId?: string;
  receipt: string;
  notes: {
    workspaceId: string;
    plan: PlanTier;
    billingCycle: BillingCycle;
  };
}

export interface PaymentVerificationInput {
  orderId: string;
  paymentId: string;
  signature: string;
}

export interface PaymentProviderStatus {
  activeProvider: 'demo' | 'razorpay' | 'none';
  mode: PaymentMode;
  demoModeEnabled: boolean;
  razorpayConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayMode: 'test' | 'live' | 'unconfigured';
}

export interface PaymentProvider {
  readonly name: 'demo' | 'razorpay';
  isConfigured(): boolean;
  createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult>;
  verifyPaymentSignature(input: PaymentVerificationInput): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}

function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const expected = expectedHex.trim();
  const received = receivedHex.trim();
  if (
    !expected ||
    !received ||
    expected.length % 2 !== 0 ||
    received.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(expected) ||
    !/^[0-9a-f]+$/i.test(received)
  ) {
    return false;
  }
  const a = Buffer.from(expected.toLowerCase(), 'hex');
  const b = Buffer.from(received.toLowerCase(), 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getRazorpayMode(): 'test' | 'live' | 'unconfigured' {
  const env = getEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return 'unconfigured';
  }
  if (env.RAZORPAY_KEY_ID.startsWith('rzp_live_')) {
    return 'live';
  }
  if (env.RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
    return 'test';
  }
  return 'unconfigured';
}

export function isRazorpayConfigured(): boolean {
  return getRazorpayMode() !== 'unconfigured';
}

export function isDemoBillingEnabled(): boolean {
  const env = getEnv();
  // Hard safeguard: NEVER allow demo billing when live Razorpay credentials are present,
  // even if BILLING_DEMO_MODE=true was accidentally left enabled.
  if (getRazorpayMode() === 'live') {
    return false;
  }
  if (env.BILLING_DEMO_MODE !== undefined) {
    return env.BILLING_DEMO_MODE;
  }
  // Safe default: allow explicit demo mode only outside production when Razorpay is unconfigured.
  return env.NODE_ENV !== 'production' && !isRazorpayConfigured();
}

export function getPaymentProviderStatus(): PaymentProviderStatus {
  const env = getEnv();
  const razorpayMode = getRazorpayMode();
  const razorpayConfigured = razorpayMode !== 'unconfigured';
  const razorpayWebhookConfigured = Boolean(env.RAZORPAY_WEBHOOK_SECRET);
  const demoModeEnabled = isDemoBillingEnabled();

  // Never silently mix demo payments with production live Razorpay keys.
  let activeProvider: 'demo' | 'razorpay' | 'none' = 'none';
  let mode: PaymentMode = 'unconfigured';

  if (razorpayConfigured) {
    activeProvider = 'razorpay';
    mode = razorpayMode;
  } else if (demoModeEnabled) {
    activeProvider = 'demo';
    mode = 'demo';
  }

  return {
    activeProvider,
    mode,
    demoModeEnabled,
    razorpayConfigured,
    razorpayWebhookConfigured,
    razorpayMode,
  };
}

/**
 * Razorpay payment provider implementation (India-first, zero external SDK dependencies).
 * Uses Node's built-in crypto for HMAC-SHA256 payment & webhook signature verification
 * and native fetch for server-side order creation.
 */
export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;

  isConfigured(): boolean {
    return isRazorpayConfigured();
  }

  async createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult> {
    const env = getEnv();
    const mode = getRazorpayMode();
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || mode === 'unconfigured') {
      throw new AppError(
        'Razorpay is not configured. Add valid rzp_test_ or rzp_live_ credentials to server/.env.',
        503,
        'PAYMENT_PROVIDER_UNCONFIGURED'
      );
    }

    // Strict separation: reject live keys outside production unless explicitly intended,
    // and warn clearly by keeping mode attached to every intent.
    if (env.NODE_ENV !== 'production' && mode === 'live') {
      throw new AppError(
        'Live Razorpay keys are blocked outside production. Use rzp_test_ keys in development/test.',
        400,
        'LIVE_KEYS_BLOCKED'
      );
    }

    const authHeader = Buffer.from(
      `${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`,
      'utf8'
    ).toString('base64');

    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountMinor,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
        notes: {
          workspaceId: input.workspaceId,
          plan: input.plan,
          billingCycle: input.billingCycle,
        },
      }),
    });

    if (!response.ok) {
      throw new AppError(
        'Payment provider failed to create an order. Please try again.',
        502,
        'PAYMENT_PROVIDER_ERROR'
      );
    }

    const order = (await response.json()) as { id?: string; amount?: number; currency?: string };
    if (!order.id) {
      throw new AppError(
        'Payment provider returned an invalid order response.',
        502,
        'PAYMENT_PROVIDER_ERROR'
      );
    }

    return {
      provider: 'razorpay',
      mode,
      isDemo: false,
      orderId: order.id,
      amountMinor: order.amount ?? input.amountMinor,
      currency: (order.currency as PlanCurrency | undefined) ?? input.currency,
      keyId: env.RAZORPAY_KEY_ID,
      receipt: input.receipt,
      notes: {
        workspaceId: input.workspaceId,
        plan: input.plan,
        billingCycle: input.billingCycle,
      },
    };
  }

  verifyPaymentSignature(input: PaymentVerificationInput): boolean {
    const env = getEnv();
    if (!env.RAZORPAY_KEY_SECRET) {
      return false;
    }
    const payload = `${input.orderId}|${input.paymentId}`;
    const expected = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(payload, 'utf8')
      .digest('hex');

    return timingSafeHexEqual(expected, input.signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const env = getEnv();
    if (!env.RAZORPAY_WEBHOOK_SECRET || !signature || rawBody.length === 0) {
      return false;
    }
    const expected = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');

    return timingSafeHexEqual(expected, signature);
  }
}

/**
 * Explicitly labelled development/test billing provider.
 * NEVER processes real money and is automatically blocked in production unless
 * BILLING_DEMO_MODE=true is explicitly set.
 */
export class DemoBillingProvider implements PaymentProvider {
  readonly name = 'demo' as const;

  isConfigured(): boolean {
    return isDemoBillingEnabled();
  }

  async createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult> {
    if (!this.isConfigured()) {
      throw new AppError(
        'Demo billing mode is disabled in this environment.',
        403,
        'DEMO_BILLING_DISABLED'
      );
    }

    const randomId = crypto.randomBytes(8).toString('hex');
    return {
      provider: 'demo',
      mode: 'demo',
      isDemo: true,
      orderId: `demo_order_${randomId}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
      receipt: input.receipt,
      notes: {
        workspaceId: input.workspaceId,
        plan: input.plan,
        billingCycle: input.billingCycle,
      },
    };
  }

  verifyPaymentSignature(): boolean {
    // Demo mode never claims real payment signature verification.
    return false;
  }

  verifyWebhookSignature(): boolean {
    return false;
  }
}

export const razorpayProvider = new RazorpayProvider();
export const demoBillingProvider = new DemoBillingProvider();

export function getActivePaymentProvider(): PaymentProvider {
  if (razorpayProvider.isConfigured()) {
    return razorpayProvider;
  }
  if (demoBillingProvider.isConfigured()) {
    return demoBillingProvider;
  }
  throw new AppError(
    'No payment provider is configured for this environment.',
    503,
    'PAYMENT_PROVIDER_UNCONFIGURED'
  );
}
