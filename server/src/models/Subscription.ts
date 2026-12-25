import mongoose, { Schema, type Document, type Model } from 'mongoose';
import type { PlanTier } from '../config/plans';

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled';

export interface ISubscription extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  plan: PlanTier;
  status: SubscriptionStatus;
  billingCycle: 'monthly' | 'annual';
  provider: 'none' | 'demo' | 'stripe' | 'razorpay';
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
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
      enum: ['active', 'trialing', 'past_due', 'canceled'],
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
    currentPeriodStart: {
      type: Date,
      default: Date.now,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
    // Short-lived lease used for concurrency-safe quota enforcement without requiring transactions.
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
