export type PlanTier = 'FREE' | 'PRO' | 'TEAM';
export type BillingCycle = 'monthly' | 'annual';
export type PlanCurrency = 'INR' | 'USD';

export type EntitlementKey =
  | 'coreKanban'
  | 'taskDependencies'
  | 'blockerDetection'
  | 'workloadBalancer'
  | 'asyncStandups'
  | 'decisionLog'
  | 'deadlineRisks'
  | 'customRetentionHistory'
  | 'advancedAnalyticsExport'
  | 'prioritySupport'
  | 'advancedTeamControls'
  | 'auditExport';

export interface PlanEntitlements {
  coreKanban: boolean;
  taskDependencies: boolean;
  blockerDetection: boolean;
  workloadBalancer: boolean;
  asyncStandups: boolean;
  decisionLog: boolean;
  deadlineRisks: boolean;
  customRetentionHistory: boolean;
  advancedAnalyticsExport: boolean;
  prioritySupport: boolean;
  advancedTeamControls: boolean;
  auditExport: boolean;
}

export interface PlanLimits {
  maxWorkspaces: number;
  maxMembersPerWorkspace: number;
  maxActiveProjects: number;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUSD: number;
  annualPriceUSD: number; // billed yearly, per month display
  monthlyPriceINR: number;
  annualPriceINR: number; // billed yearly, per month display
  limits: PlanLimits;
  entitlements: PlanEntitlements;
  features: string[];
  highlighted?: boolean;
}

/**
 * Single source of truth for subscription plans, pricing, limits, and entitlements.
 *
 * Pricing notes:
 * - USD values are displayed for international context.
 * - INR values are the billing amounts used by the Razorpay provider (converted to paise).
 * - Core Phase 1-4 collaboration workflows remain usable on FREE within quota limits;
 *   advanced exports, extended history, priority support, and team audit controls are
 *   strictly gated behind PRO / TEAM entitlements on the backend.
 */
export const PLANS: Record<PlanTier, PlanDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'For student teams, side projects, and small groups getting organized.',
    monthlyPriceUSD: 0,
    annualPriceUSD: 0,
    monthlyPriceINR: 0,
    annualPriceINR: 0,
    limits: {
      maxWorkspaces: 1,
      maxMembersPerWorkspace: 5,
      maxActiveProjects: 3,
    },
    entitlements: {
      coreKanban: true,
      taskDependencies: true,
      blockerDetection: true,
      workloadBalancer: true,
      asyncStandups: true,
      decisionLog: true,
      deadlineRisks: true,
      customRetentionHistory: false,
      advancedAnalyticsExport: false,
      prioritySupport: false,
      advancedTeamControls: false,
      auditExport: false,
    },
    features: [
      '1 workspace',
      'Up to 5 members per workspace',
      'Up to 3 active projects',
      'Core Kanban board, tasks & comments',
      'Real-time updates & presence',
      'Core workload, blocker, standup & decision tools',
    ],
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    tagline: 'For startups and freelancers balancing parallel projects and deadlines.',
    monthlyPriceUSD: 12,
    annualPriceUSD: 9,
    monthlyPriceINR: 999,
    annualPriceINR: 749,
    limits: {
      maxWorkspaces: 5,
      maxMembersPerWorkspace: 20,
      maxActiveProjects: 15,
    },
    entitlements: {
      coreKanban: true,
      taskDependencies: true,
      blockerDetection: true,
      workloadBalancer: true,
      asyncStandups: true,
      decisionLog: true,
      deadlineRisks: true,
      customRetentionHistory: true,
      advancedAnalyticsExport: true,
      prioritySupport: true,
      advancedTeamControls: false,
      auditExport: false,
    },
    features: [
      'Up to 5 workspaces',
      'Up to 20 members per workspace',
      'Up to 15 active projects',
      'Extended standup & decision export',
      'Workload analytics export (JSON/CSV)',
      'Priority support designation',
    ],
    highlighted: true,
  },
  TEAM: {
    id: 'TEAM',
    name: 'Team',
    tagline: 'For growing small businesses that need deeper visibility and controls.',
    monthlyPriceUSD: 24,
    annualPriceUSD: 19,
    monthlyPriceINR: 1999,
    annualPriceINR: 1599,
    limits: {
      maxWorkspaces: 20,
      maxMembersPerWorkspace: 100,
      maxActiveProjects: 100,
    },
    entitlements: {
      coreKanban: true,
      taskDependencies: true,
      blockerDetection: true,
      workloadBalancer: true,
      asyncStandups: true,
      decisionLog: true,
      deadlineRisks: true,
      customRetentionHistory: true,
      advancedAnalyticsExport: true,
      prioritySupport: true,
      advancedTeamControls: true,
      auditExport: true,
    },
    features: [
      'Up to 20 workspaces',
      'Up to 100 members per workspace',
      'Up to 100 active projects',
      'All Pro features included',
      'Advanced team controls',
      'Billing & activity audit export',
      'Priority support designation',
    ],
  },
};

export const PLAN_LIST: PlanDefinition[] = [PLANS.FREE, PLANS.PRO, PLANS.TEAM];

export const PLAN_RANK: Record<PlanTier, number> = {
  FREE: 0,
  PRO: 1,
  TEAM: 2,
};

/**
 * Computes the billed amount in minor currency units (paise for INR, cents for USD).
 * Annual plans are billed as 12 × annual monthly display rate.
 */
export function getPlanAmountMinor(
  plan: PlanTier,
  billingCycle: BillingCycle,
  currency: PlanCurrency = 'INR'
): number {
  const def = PLANS[plan];
  const monthlyMajor =
    currency === 'INR'
      ? billingCycle === 'annual'
        ? def.annualPriceINR
        : def.monthlyPriceINR
      : billingCycle === 'annual'
        ? def.annualPriceUSD
        : def.monthlyPriceUSD;

  const multiplier = billingCycle === 'annual' ? 12 : 1;
  return Math.round(monthlyMajor * multiplier * 100);
}

export function getMinimumPlanForEntitlement(feature: EntitlementKey): PlanTier {
  for (const tier of ['FREE', 'PRO', 'TEAM'] as PlanTier[]) {
    if (PLANS[tier].entitlements[feature]) {
      return tier;
    }
  }
  return 'TEAM';
}

export const ENTITLEMENT_LABELS: Record<EntitlementKey, string> = {
  coreKanban: 'Core Kanban board & tasks',
  taskDependencies: 'Task dependencies',
  blockerDetection: 'Blocker detection',
  workloadBalancer: 'Smart Workload Balancer',
  asyncStandups: 'Async Daily Standups',
  decisionLog: 'Team Decision Log',
  deadlineRisks: 'Deadline Risk Detection',
  customRetentionHistory: 'Standup history export',
  advancedAnalyticsExport: 'Workload analytics export',
  prioritySupport: 'Priority support',
  advancedTeamControls: 'Advanced team controls',
  auditExport: 'Billing & audit export',
};

export const PAST_DUE_GRACE_DAYS = 7;
