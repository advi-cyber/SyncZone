export type PlanTier = 'FREE' | 'PRO' | 'TEAM';

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUSD: number;
  annualPriceUSD: number; // billed yearly, per month display
  limits: {
    maxWorkspaces: number;
    maxMembersPerWorkspace: number;
    maxActiveProjects: number;
  };
  features: string[];
  highlighted?: boolean;
}

/**
 * Single source of truth for subscription plans and pricing.
 * Phase 1 uses this for default FREE subscriptions and public plan metadata.
 * Phase 5 will wire this into full entitlement enforcement and billing events.
 */
export const PLANS: Record<PlanTier, PlanDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'For student teams, side projects, and small groups getting organized.',
    monthlyPriceUSD: 0,
    annualPriceUSD: 0,
    limits: {
      maxWorkspaces: 1,
      maxMembersPerWorkspace: 5,
      maxActiveProjects: 3,
    },
    features: [
      '1 workspace',
      'Up to 5 team members',
      'Up to 3 active projects',
      'Core Kanban board & tasks',
      'Basic task comments',
      'Real-time updates',
    ],
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    tagline: 'For startups and freelancers balancing parallel projects and deadlines.',
    monthlyPriceUSD: 12,
    annualPriceUSD: 9,
    limits: {
      maxWorkspaces: 5,
      maxMembersPerWorkspace: 20,
      maxActiveProjects: 15,
    },
    features: [
      'Up to 5 workspaces',
      'Up to 20 members per workspace',
      'Up to 15 active projects',
      'Smart Workload Balancer',
      'Async Daily Standups',
      'Task dependencies & blocker tracking',
      'Extended activity history',
    ],
    highlighted: true,
  },
  TEAM: {
    id: 'TEAM',
    name: 'Team',
    tagline: 'For growing small businesses that need deeper visibility and controls.',
    monthlyPriceUSD: 24,
    annualPriceUSD: 19,
    limits: {
      maxWorkspaces: 20,
      maxMembersPerWorkspace: 100,
      maxActiveProjects: 100,
    },
    features: [
      'Up to 20 workspaces',
      'Up to 100 members per workspace',
      'Up to 100 active projects',
      'Advanced team analytics',
      'Expanded workspace controls',
      'Decision Log & deadline risk rules',
      'Priority support designation',
    ],
  },
};

export const PLAN_LIST: PlanDefinition[] = [PLANS.FREE, PLANS.PRO, PLANS.TEAM];
