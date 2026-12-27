import mongoose, { Schema, type Document, type Model } from 'mongoose';
import type { BillingCycle, PlanCurrency, PlanTier } from '../config/plans';

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';
export type SubscriptionProvider = 'none' | 'demo' | 'stripe' | 'razorpay';

export interface ISubscription extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  plan: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  provider: SubscriptionProvider;
  providerCustomerId: string | null;
  providerSubscriptionId: string | null;
  providerOrderId: string | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  gracePeriodEndsAt: Date | null;
  planVersion: number;
  lastPaymentAt: Date | null;
  lastPaymentAmount: number | null; // minor currency units (paise/cents)
  lastPaymentCurrency: PlanCurrency | null;
  lastProviderEventAt: Date | null;
  isDemo: boolean;
  quotaLockUntil: Date | null;
  quotaLockToken: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const subscriptionSchema = new Schema<ISubscription>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      unique: true,
      index: true,
    },
    plan: {
      type: String,
      enum: ['FREE', 'PRO', 'TEAM'],
      default: 'FREE',
      required: true,
    },
    status: {
      type: String,
      enum: ['active', 'trialing', 'past_due', 'canceled', 'expired'],
      default: 'active',
      required: true,
    },
    billingCycle: {
      type: String,
      enum: ['monthly', 'annual'],
      default: 'monthly',
    },
    provider: {
      type: String,
      enum: ['none', 'demo', 'stripe', 'razorpay'],
      default: 'none',
    },
    providerCustomerId: {
      type: String,
      default: null,
      trim: true,
    },
    providerSubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    providerOrderId: {
      type: String,
      default: null,
      trim: true,
    },
    currentPeriodStart: {
      type: Date,
      default: Date.now,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    gracePeriodEndsAt: {
      type: Date,
      default: null,
    },
    planVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    lastPaymentAt: {
      type: Date,
      default: null,
    },
    lastPaymentAmount: {
      type: Number,
      default: null,
      min: 0,
    },
    lastPaymentCurrency: {
      type: String,
      enum: ['INR', 'USD', null],
      default: null,
    },
    lastProviderEventAt: {
      type: Date,
      default: null,
    },
    isDemo: {
      type: Boolean,
      default: false,
    },
    // Short-lived lease used for concurrency-safe quota enforcement.
    quotaLockUntil: {
      type: Date,
      default: null,
      select: false,
    },
    quotaLockToken: {
      type: String,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

export const Subscription: Model<ISubscription> =
  mongoose.models.Subscription ||
  mongoose.model<ISubscription>('Subscription', subscriptionSchema);
