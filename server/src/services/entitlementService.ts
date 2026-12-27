import type { NextFunction, Request, Response } from 'express';
import {
  ENTITLEMENT_LABELS,
  PLANS,
  PLAN_RANK,
  getMinimumPlanForEntitlement,
  type EntitlementKey,
  type PlanEntitlements,
  type PlanLimits,
  type PlanTier,
} from '../config/plans';
import { Invitation } from '../models/Invitation';
import { Project } from '../models/Project';
import { Subscription, type ISubscription, type SubscriptionStatus } from '../models/Subscription';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember } from '../models/WorkspaceMember';
import { AppError } from '../utils/AppError';

export type SubscriptionLike = Pick<
  ISubscription,
  'plan' | 'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'gracePeriodEndsAt'
> | null;

export interface EffectiveSubscriptionState {
  storedPlan: PlanTier;
  effectivePlan: PlanTier;
  effectiveStatus: SubscriptionStatus;
  isDegradedToFree: boolean;
  degradationReason: 'expired' | 'canceled' | 'past_due_grace_expired' | null;
  limits: PlanLimits;
  entitlements: PlanEntitlements;
}

/**
 * Pure lifecycle resolver used by all quota checks, entitlement guards, and DTOs.
 * Data is NEVER deleted when a paid plan lapses — the workspace gracefully falls back
 * to FREE plan limits and entitlements until renewed or reactivated.
 */
export function resolveEffectiveSubscription(
  sub: SubscriptionLike,
  now: Date = new Date()
): EffectiveSubscriptionState {
  if (!sub || sub.plan === 'FREE') {
    return {
      storedPlan: sub?.plan ?? 'FREE',
      effectivePlan: 'FREE',
      effectiveStatus: sub?.status ?? 'active',
      isDegradedToFree: false,
      degradationReason: null,
      limits: PLANS.FREE.limits,
      entitlements: PLANS.FREE.entitlements,
    };
  }

  // Expired explicitly
  if (sub.status === 'expired') {
    return {
      storedPlan: sub.plan,
      effectivePlan: 'FREE',
      effectiveStatus: 'expired',
      isDegradedToFree: true,
      degradationReason: 'expired',
      limits: PLANS.FREE.limits,
      entitlements: PLANS.FREE.entitlements,
    };
  }

  // Canceled: keeps paid access until currentPeriodEnd if set; otherwise immediately falls back.
  if (sub.status === 'canceled') {
    const stillInPaidPeriod =
      sub.currentPeriodEnd !== null && sub.currentPeriodEnd.getTime() > now.getTime();
    if (!stillInPaidPeriod) {
      return {
        storedPlan: sub.plan,
        effectivePlan: 'FREE',
        effectiveStatus: 'canceled',
        isDegradedToFree: true,
        degradationReason: 'canceled',
        limits: PLANS.FREE.limits,
        entitlements: PLANS.FREE.entitlements,
      };
    }
    return {
      storedPlan: sub.plan,
      effectivePlan: sub.plan,
      effectiveStatus: 'canceled',
      isDegradedToFree: false,
      degradationReason: null,
      limits: PLANS[sub.plan].limits,
      entitlements: PLANS[sub.plan].entitlements,
    };
  }

  // Past due: keeps access during grace period, then degrades cleanly to FREE.
  if (sub.status === 'past_due') {
    const graceActive =
      sub.gracePeriodEndsAt !== null && sub.gracePeriodEndsAt.getTime() > now.getTime();
    if (!graceActive) {
      return {
        storedPlan: sub.plan,
        effectivePlan: 'FREE',
        effectiveStatus: 'past_due',
        isDegradedToFree: true,
        degradationReason: 'past_due_grace_expired',
        limits: PLANS.FREE.limits,
        entitlements: PLANS.FREE.entitlements,
      };
    }
    return {
      storedPlan: sub.plan,
      effectivePlan: sub.plan,
      effectiveStatus: 'past_due',
      isDegradedToFree: false,
      degradationReason: null,
      limits: PLANS[sub.plan].limits,
      entitlements: PLANS[sub.plan].entitlements,
    };
  }

  // Active or trialing past currentPeriodEnd -> treat as expired
  if (
    (sub.status === 'active' || sub.status === 'trialing') &&
    sub.currentPeriodEnd !== null &&
    sub.currentPeriodEnd.getTime() <= now.getTime()
  ) {
    return {
      storedPlan: sub.plan,
      effectivePlan: 'FREE',
      effectiveStatus: sub.cancelAtPeriodEnd ? 'canceled' : 'expired',
      isDegradedToFree: true,
      degradationReason: sub.cancelAtPeriodEnd ? 'canceled' : 'expired',
      limits: PLANS.FREE.limits,
      entitlements: PLANS.FREE.entitlements,
    };
  }

  return {
    storedPlan: sub.plan,
    effectivePlan: sub.plan,
    effectiveStatus: sub.status,
    isDegradedToFree: false,
    degradationReason: null,
    limits: PLANS[sub.plan].limits,
    entitlements: PLANS[sub.plan].entitlements,
  };
}

export async function getWorkspaceEffectiveSubscription(
  workspaceId: string,
  now: Date = new Date()
): Promise<{ subscription: ISubscription | null; effective: EffectiveSubscriptionState }> {
  const subscription = await Subscription.findOne({ workspaceId });
  return {
    subscription,
    effective: resolveEffectiveSubscription(subscription, now),
  };
}

/**
 * Resolves the highest effective workspace creation quota belonging to a user across
 * all workspaces they own (so upgrading a workspace to PRO/TEAM unlocks higher workspace limits).
 */
export async function getOwnerMaxWorkspacesLimit(userId: string): Promise<{
  plan: PlanTier;
  maxWorkspaces: number;
  ownedWorkspaceCount: number;
}> {
  const ownedWorkspaces = await Workspace.find({ ownerId: userId }).select('_id').lean();
  const ownedWorkspaceCount = ownedWorkspaces.length;
  if (ownedWorkspaceCount === 0) {
    return {
      plan: 'FREE',
      maxWorkspaces: PLANS.FREE.limits.maxWorkspaces,
      ownedWorkspaceCount: 0,
    };
  }

  const subs = await Subscription.find({
    workspaceId: { $in: ownedWorkspaces.map((w) => w._id) },
  }).lean();

  let bestPlan: PlanTier = 'FREE';
  const now = new Date();
  for (const sub of subs) {
    const resolved = resolveEffectiveSubscription(sub, now);
    if (PLAN_RANK[resolved.effectivePlan] > PLAN_RANK[bestPlan]) {
      bestPlan = resolved.effectivePlan;
    }
  }

  return {
    plan: bestPlan,
    maxWorkspaces: PLANS[bestPlan].limits.maxWorkspaces,
    ownedWorkspaceCount,
  };
}

export interface WorkspaceUsageSnapshot {
  ownedWorkspaces: number;
  maxWorkspaces: number;
  members: number;
  pendingInvitations: number;
  reservedSeats: number;
  maxMembersPerWorkspace: number;
  activeProjects: number;
  archivedProjects: number;
  maxActiveProjects: number;
}

export async function getWorkspaceUsageSnapshot(
  workspaceId: string,
  ownerId: string,
  limits: PlanLimits,
  now: Date = new Date()
): Promise<WorkspaceUsageSnapshot> {
  const [
    ownedWorkspaces,
    ownerQuota,
    members,
    pendingInvitations,
    activeProjects,
    archivedProjects,
  ] = await Promise.all([
    Workspace.countDocuments({ ownerId }),
    getOwnerMaxWorkspacesLimit(ownerId),
    WorkspaceMember.countDocuments({ workspaceId }),
    Invitation.countDocuments({
      workspaceId,
      status: 'PENDING',
      expiresAt: { $gt: now },
    }),
    Project.countDocuments({ workspaceId, status: 'ACTIVE' }),
    Project.countDocuments({ workspaceId, status: 'ARCHIVED' }),
  ]);

  return {
    ownedWorkspaces,
    maxWorkspaces: Math.max(limits.maxWorkspaces, ownerQuota.maxWorkspaces),
    members,
    pendingInvitations,
    reservedSeats: members + pendingInvitations,
    maxMembersPerWorkspace: limits.maxMembersPerWorkspace,
    activeProjects,
    archivedProjects,
    maxActiveProjects: limits.maxActiveProjects,
  };
}

/**
 * Express middleware enforcing a plan entitlement strictly on the backend.
 * Must be mounted after requireWorkspaceMember().
 */
export function requireEntitlement(feature: EntitlementKey) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.workspaceMembership) {
        throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
      }

      const { effective } = await getWorkspaceEffectiveSubscription(
        req.workspaceMembership.workspaceId
      );

      if (!effective.entitlements[feature]) {
        const requiredPlan = getMinimumPlanForEntitlement(feature);
        throw new AppError(
          `${ENTITLEMENT_LABELS[feature]} requires the ${PLANS[requiredPlan].name} plan or higher (current effective plan: ${PLANS[effective.effectivePlan].name}).`,
          403,
          'PLAN_UPGRADE_REQUIRED'
        );
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
