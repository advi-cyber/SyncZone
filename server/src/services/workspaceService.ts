import crypto from 'crypto';
import mongoose from 'mongoose';
import { PLANS, type PlanTier } from '../config/plans';
import { Project, type ProjectPriority } from '../models/Project';
import { Subscription } from '../models/Subscription';
import { User } from '../models/User';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { AppError } from '../utils/AppError';

function generateWorkspaceSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'workspace'}-${suffix}`;
}

export interface WorkspaceSummaryDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: WorkspaceRole;
  plan: PlanTier;
  subscriptionStatus: string;
  memberCount: number;
  activeProjectCount: number;
  limits: {
    maxWorkspaces: number;
    maxMembersPerWorkspace: number;
    maxActiveProjects: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummaryDTO[]> {
  const memberships = await WorkspaceMember.find({ userId }).sort({ joinedAt: 1 }).lean();
  if (memberships.length === 0) {
    return [];
  }

  const workspaceIds = memberships.map((m) => m.workspaceId);
  const [workspaces, subscriptions, memberCounts, projectCounts] = await Promise.all([
    Workspace.find({ _id: { $in: workspaceIds } }).lean(),
    Subscription.find({ workspaceId: { $in: workspaceIds } }).lean(),
    WorkspaceMember.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { workspaceId: { $in: workspaceIds } } },
      { $group: { _id: '$workspaceId', count: { $sum: 1 } } },
    ]),
    Project.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { workspaceId: { $in: workspaceIds }, status: 'ACTIVE' } },
      { $group: { _id: '$workspaceId', count: { $sum: 1 } } },
    ]),
  ]);

  const roleMap = new Map(memberships.map((m) => [m.workspaceId.toString(), m.role]));
  const subMap = new Map(subscriptions.map((s) => [s.workspaceId.toString(), s]));
  const memberCountMap = new Map(memberCounts.map((c) => [c._id.toString(), c.count]));
  const projectCountMap = new Map(projectCounts.map((c) => [c._id.toString(), c.count]));

  return workspaces.map((ws) => {
    const id = ws._id.toString();
    const sub = subMap.get(id);
    const plan: PlanTier = sub?.plan ?? 'FREE';
    return {
      id,
      name: ws.name,
      slug: ws.slug,
      description: ws.description,
      ownerId: ws.ownerId.toString(),
      role: roleMap.get(id) ?? 'MEMBER',
      plan,
      subscriptionStatus: sub?.status ?? 'active',
      memberCount: memberCountMap.get(id) ?? 1,
      activeProjectCount: projectCountMap.get(id) ?? 0,
      limits: PLANS[plan].limits,
      createdAt: ws.createdAt,
      updatedAt: ws.updatedAt,
    };
  });
}

export async function createWorkspace(
  userId: string,
  input: { name: string; description?: string }
): Promise<WorkspaceSummaryDTO> {
  // Enforce the Free plan workspace limit until higher plans are enabled in Phase 5.
  const ownedCount = await Workspace.countDocuments({ ownerId: userId });
  const maxWorkspaces = PLANS.FREE.limits.maxWorkspaces;
  if (ownedCount >= maxWorkspaces) {
    throw new AppError(
      `Your current Free plan allows up to ${maxWorkspaces} owned workspace. Plan upgrades will be available in Billing.`,
      403,
      'PLAN_LIMIT_REACHED'
    );
  }

  const workspace = await Workspace.create({
    name: input.name,
    slug: generateWorkspaceSlug(input.name),
    description: input.description ?? '',
    ownerId: userId,
  });

  await Promise.all([
    WorkspaceMember.create({
      workspaceId: workspace._id,
      userId,
      role: 'OWNER',
    }),
    Subscription.create({
      workspaceId: workspace._id,
      plan: 'FREE',
      status: 'active',
      billingCycle: 'monthly',
      provider: 'none',
    }),
    User.findByIdAndUpdate(userId, { $set: { activeWorkspaceId: workspace._id } }),
  ]);

  return {
    id: workspace._id.toString(),
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description,
    ownerId: workspace.ownerId.toString(),
    role: 'OWNER',
    plan: 'FREE',
    subscriptionStatus: 'active',
    memberCount: 1,
    activeProjectCount: 0,
    limits: PLANS.FREE.limits,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

export async function updateWorkspaceDetails(
  workspaceId: string,
  input: { name: string; description?: string }
) {
  const workspace = await Workspace.findByIdAndUpdate(
    workspaceId,
    { $set: { name: input.name, description: input.description ?? '' } },
    { new: true, runValidators: true }
  ).lean();

  if (!workspace) {
    throw new AppError('Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
  }

  return {
    id: workspace._id.toString(),
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description,
    ownerId: workspace.ownerId.toString(),
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

export async function switchActiveWorkspace(userId: string, workspaceId: string) {
  if (!mongoose.isValidObjectId(workspaceId)) {
    throw new AppError('Invalid workspace ID.', 400, 'INVALID_WORKSPACE_ID');
  }

  const membership = await WorkspaceMember.findOne({ workspaceId, userId }).lean();
  if (!membership) {
    throw new AppError('You are not a member of this workspace.', 403, 'WORKSPACE_FORBIDDEN');
  }

  await User.findByIdAndUpdate(userId, { $set: { activeWorkspaceId: workspaceId } });
  return { activeWorkspaceId: workspaceId };
}

export async function listWorkspaceProjects(workspaceId: string) {
  const projects = await Project.find({ workspaceId }).sort({ createdAt: -1 }).lean();
  return projects.map((project) => ({
    id: project._id.toString(),
    workspaceId: project.workspaceId.toString(),
    name: project.name,
    description: project.description,
    priority: project.priority,
    status: project.status,
    startDate: project.startDate,
    endDate: project.endDate,
    createdBy: project.createdBy.toString(),
    memberIds: project.memberIds.map((id) => id.toString()),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  }));
}

export async function createWorkspaceProject(
  workspaceId: string,
  userId: string,
  input: {
    name: string;
    description?: string;
    priority: ProjectPriority;
    startDate?: string | null;
    endDate?: string | null;
  }
) {
  const [subscription, activeCount] = await Promise.all([
    Subscription.findOne({ workspaceId }).lean(),
    Project.countDocuments({ workspaceId, status: 'ACTIVE' }),
  ]);

  const plan: PlanTier = subscription?.plan ?? 'FREE';
  const maxActiveProjects = PLANS[plan].limits.maxActiveProjects;

  if (activeCount >= maxActiveProjects) {
    throw new AppError(
      `Your ${PLANS[plan].name} plan allows up to ${maxActiveProjects} active projects in this workspace.`,
      403,
      'PLAN_LIMIT_REACHED'
    );
  }

  const project = await Project.create({
    workspaceId,
    name: input.name,
    description: input.description ?? '',
    priority: input.priority,
    status: 'ACTIVE',
    startDate: input.startDate ? new Date(input.startDate) : null,
    endDate: input.endDate ? new Date(input.endDate) : null,
    createdBy: userId,
    memberIds: [userId],
  });

  // Mark onboarding complete when the user creates their first project.
  await User.findByIdAndUpdate(userId, {
    $set: { onboardingCompleted: true, activeWorkspaceId: workspaceId },
  });

  return {
    id: project._id.toString(),
    workspaceId: project.workspaceId.toString(),
    name: project.name,
    description: project.description,
    priority: project.priority,
    status: project.status,
    startDate: project.startDate,
    endDate: project.endDate,
    createdBy: project.createdBy.toString(),
    memberIds: project.memberIds.map((id) => id.toString()),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}
