import mongoose, { Schema, type Document, type Model } from 'mongoose';
import type { BillingCycle, PlanCurrency, PlanTier } from '../config/plans';
import type { SubscriptionProvider } from './Subscription';

export type BillingEventType =
  | 'CHECKOUT_CREATED'
  | 'PAYMENT_VERIFIED'
  | 'PLAN_UPGRADED'
  | 'PLAN_DOWNGRADED'
  | 'SUBSCRIPTION_CANCELED'
  | 'SUBSCRIPTION_REACTIVATED'
  | 'SUBSCRIPTION_EXPIRED'
  | 'PAYMENT_PAST_DUE'
  | 'WEBHOOK_PROCESSED';

export type BillingEventStatus = 'succeeded' | 'pending' | 'failed' | 'recorded';

export interface IBillingEvent extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId | null;
  provider: SubscriptionProvider;
  providerEventId: string | null;
  eventType: BillingEventType;
  plan: PlanTier;
  previousPlan: PlanTier | null;
  billingCycle: BillingCycle;
  amount: number; // minor currency units (paise for INR, cents for USD)
  currency: PlanCurrency;
  status: BillingEventStatus;
  isDemo: boolean;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: Date;
}

/**
 * Immutable billing and webhook ledger.
 * Never store card numbers, CVVs, raw signatures, API keys, or secrets in metadata.
 */
const billingEventSchema = new Schema<IBillingEvent>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    provider: {
      type: String,
      enum: ['none', 'demo', 'stripe', 'razorpay'],
      default: 'none',
      required: true,
    },
    providerEventId: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 160,
    },
    eventType: {
      type: String,
      enum: [
        'CHECKOUT_CREATED',
        'PAYMENT_VERIFIED',
        'PLAN_UPGRADED',
        'PLAN_DOWNGRADED',
        'SUBSCRIPTION_CANCELED',
        'SUBSCRIPTION_REACTIVATED',
        'SUBSCRIPTION_EXPIRED',
        'PAYMENT_PAST_DUE',
        'WEBHOOK_PROCESSED',
      ],
      required: true,
    },
    plan: {
      type: String,
      enum: ['FREE', 'PRO', 'TEAM'],
      required: true,
    },
    previousPlan: {
      type: String,
      enum: ['FREE', 'PRO', 'TEAM', null],
      default: null,
    },
    billingCycle: {
      type: String,
      enum: ['monthly', 'annual'],
      default: 'monthly',
      required: true,
    },
    amount: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    currency: {
      type: String,
      enum: ['INR', 'USD'],
      default: 'INR',
      required: true,
    },
    status: {
      type: String,
      enum: ['succeeded', 'pending', 'failed', 'recorded'],
      default: 'recorded',
      required: true,
    },
    isDemo: {
      type: Boolean,
      default: false,
      required: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Unique sparse index guarantees idempotent webhook processing even under concurrent retries.
billingEventSchema.index(
  { providerEventId: 1 },
  { unique: true, sparse: true }
);
billingEventSchema.index({ workspaceId: 1, createdAt: -1 });

export const BillingEvent: Model<IBillingEvent> =
  mongoose.models.BillingEvent ||
  mongoose.model<IBillingEvent>('BillingEvent', billingEventSchema);
