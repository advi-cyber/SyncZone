import { z } from 'zod';

export const planTierSchema = z.enum(['FREE', 'PRO', 'TEAM']);
export const paidPlanTierSchema = z.enum(['PRO', 'TEAM']);
export const billingCycleSchema = z.enum(['monthly', 'annual']);
export const planCurrencySchema = z.enum(['INR', 'USD']);

export const createCheckoutSchema = z.object({
  plan: paidPlanTierSchema,
  billingCycle: billingCycleSchema.default('monthly'),
  currency: planCurrencySchema.default('INR'),
});

export const demoPlanChangeSchema = z.object({
  plan: planTierSchema,
  billingCycle: billingCycleSchema.default('monthly'),
  confirmDemo: z.literal(true, {
    message: 'You must explicitly confirm the demo plan change.',
  }),
});

export const verifyRazorpayPaymentSchema = z.object({
  plan: paidPlanTierSchema,
  billingCycle: billingCycleSchema.default('monthly'),
  orderId: z.string().trim().min(4).max(120),
  paymentId: z.string().trim().min(4).max(120),
  signature: z.string().trim().min(16).max(256),
});

export const cancelSubscriptionSchema = z.object({
  immediate: z.boolean().default(false),
});

export const downgradePlanSchema = z.object({
  targetPlan: z.enum(['FREE', 'PRO']).default('FREE'),
  billingCycle: billingCycleSchema.optional(),
});
