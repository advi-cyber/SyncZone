import crypto from 'crypto';
import mongoose from 'mongoose';
import { PLANS, type PlanTier } from '../config/plans';
import { ActivityLog } from '../models/ActivityLog';
import { Project, type ProjectPriority, type ProjectStatus } from '../models/Project';
import { Subscription } from '../models/Subscription';
import { Task } from '../models/Task';
import { User } from '../models/User';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import {
  emitActivityCreated,
  emitProjectEvent,
  evictUserFromProject,
} from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { withUserWorkspaceQuotaLock, withWorkspaceQuotaLock } from '../utils/quotaLock';
import {
  getOwnerMaxWorkspacesLimit,
  resolveEffectiveSubscription,
} from './entitlementService';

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
  timezone: string;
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

export interface ProjectDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  priority: ProjectPriority;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  createdBy: string;
  memberIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

interface SerializableProject {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  name: string;
  description: string;
  priority: ProjectPriority;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  createdBy: mongoose.Types.ObjectId;
  memberIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export function serializeProject(project: SerializableProject): ProjectDTO {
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

async function validateProjectMemberIds(
  workspaceId: string,
  requestedIds: string[]
): Promise<mongoose.Types.ObjectId[]> {
  const uniqueIds = Array.from(new Set(requestedIds));
  for (const id of uniqueIds) {
    if (!mongoose.isValidObjectId(id)) {
      throw new AppError('One or more project member IDs are invalid.', 400, 'INVALID_MEMBER_ID');
    }
  }
  if (uniqueIds.length === 0) return [];

  const validMembers = await WorkspaceMember.find({
    workspaceId,
    userId: { $in: uniqueIds },
  })
    .select('userId')
    .lean();

  if (validMembers.length !== uniqueIds.length) {
    throw new AppError(
      'All project members must belong to this workspace.',
      400,
      'INVALID_PROJECT_MEMBER'
    );
  }

  return validMembers.map((m) => m.userId);
}

/**
 * Shared authorization check ensuring a MEMBER can only access projects they are explicitly assigned to.
 * OWNER and ADMIN have visibility across all projects in the workspace.
 */
export async function getAuthorizedProject(
  workspaceId: string,
  projectId: string,
  user: { id: string; role: WorkspaceRole }
) {
  if (!mongoose.isValidObjectId(projectId)) {
    throw new AppError('Invalid project ID.', 400, 'INVALID_PROJECT_ID');
  }

  const project = await Project.findOne({ _id: projectId, workspaceId }).lean();
  if (!project) {
    throw new AppError('Project not found in this workspace.', 404, 'PROJECT_NOT_FOUND');
  }

  if (
    user.role === 'MEMBER' &&
    !project.memberIds.some((id) => id.toString() === user.id)
  ) {
    throw new AppError(
      'You do not have access to this project.',
      403,
      'PROJECT_FORBIDDEN'
    );
  }

  return project;
}

export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummaryDTO[]> {
  const memberships = await WorkspaceMember.find({ userId }).sort({ joinedAt: 1 }).lean();
  if (memberships.length === 0) {
    return [];
  }

  const workspaceIds = memberships.map((m) => m.workspaceId);
  const roleMap = new Map(memberships.map((m) => [m.workspaceId.toString(), m.role]));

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

  const subMap = new Map(subscriptions.map((s) => [s.workspaceId.toString(), s]));
  const memberCountMap = new Map(memberCounts.map((c) => [c._id.toString(), c.count]));
  const projectCountMap = new Map(projectCounts.map((c) => [c._id.toString(), c.count]));
  const now = new Date();

  return workspaces.map((ws) => {
    const id = ws._id.toString();
    const sub = subMap.get(id);
    const effective = resolveEffectiveSubscription(sub ?? null, now);
    const plan: PlanTier = effective.effectivePlan;
    return {
      id,
      name: ws.name,
      slug: ws.slug,
      description: ws.description,
      timezone: ws.timezone || 'UTC',
      ownerId: ws.ownerId.toString(),
      role: roleMap.get(id) ?? 'MEMBER',
      plan,
      subscriptionStatus: effective.effectiveStatus,
      memberCount: memberCountMap.get(id) ?? 1,
      activeProjectCount: projectCountMap.get(id) ?? 0,
      limits: effective.limits,
      createdAt: ws.createdAt,
      updatedAt: ws.updatedAt,
    };
  });
}

export async function createWorkspace(
  userId: string,
  input: { name: string; description?: string; timezone?: string }
): Promise<WorkspaceSummaryDTO> {
  return withUserWorkspaceQuotaLock(userId, async () => {
    // Enforce the owner's highest effective workspace quota across owned workspaces.
    const { plan: ownerPlan, maxWorkspaces, ownedWorkspaceCount } =
      await getOwnerMaxWorkspacesLimit(userId);
    if (ownedWorkspaceCount >= maxWorkspaces) {
      throw new AppError(
        `Your current ${PLANS[ownerPlan].name} plan allows up to ${maxWorkspaces} owned workspace${maxWorkspaces === 1 ? '' : 's'}. Upgrade in Billing to create more.`,
        403,
        'PLAN_LIMIT_REACHED'
      );
    }

    const workspace = await Workspace.create({
      name: input.name,
      slug: generateWorkspaceSlug(input.name),
      description: input.description ?? '',
      timezone: input.timezone ?? 'UTC',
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
      timezone: workspace.timezone || 'UTC',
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
  });
}

export async function updateWorkspaceDetails(
  workspaceId: string,
  input: { name: string; description?: string; timezone?: string }
) {
  const updates: Record<string, unknown> = {
    name: input.name,
    description: input.description ?? '',
  };
  if (input.timezone !== undefined) {
    updates.timezone = input.timezone;
  }

  const workspace = await Workspace.findByIdAndUpdate(
    workspaceId,
    { $set: updates },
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
    timezone: workspace.timezone || 'UTC',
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

export async function listWorkspaceProjects(
  workspaceId: string,
  user: { id: string; role: WorkspaceRole }
): Promise<ProjectDTO[]> {
  const filter: Record<string, unknown> = { workspaceId };
  if (user.role === 'MEMBER') {
    filter.memberIds = user.id;
  }

  const projects = await Project.find(filter).sort({ createdAt: -1 }).lean();
  return projects.map((p) => serializeProject(p));
}

export async function getWorkspaceProjectDetail(
  workspaceId: string,
  projectId: string,
  user: { id: string; role: WorkspaceRole }
) {
  const project = await getAuthorizedProject(workspaceId, projectId, user);
  const counts = await Task.aggregate<{ _id: string; count: number }>([
    { $match: { workspaceId: project.workspaceId, projectId: project._id } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  const taskCounts = { TODO: 0, IN_PROGRESS: 0, REVIEW: 0, DONE: 0 };
  for (const row of counts) {
    if (row._id in taskCounts) {
      taskCounts[row._id as keyof typeof taskCounts] = row.count;
    }
  }

  return {
    project: serializeProject(project),
    taskCounts,
  };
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
    memberIds?: string[];
  }
): Promise<ProjectDTO> {
  if (input.startDate && input.endDate && new Date(input.endDate) < new Date(input.startDate)) {
    throw new AppError('End date cannot be earlier than start date.', 400, 'INVALID_DATE_RANGE');
  }

  const memberIdsInput = input.memberIds ? [...input.memberIds, userId] : [userId];
  const validMemberIds = await validateProjectMemberIds(workspaceId, memberIdsInput);

  const project = await withWorkspaceQuotaLock(workspaceId, async () => {
    const [subscription, activeCount] = await Promise.all([
      Subscription.findOne({ workspaceId }).lean(),
      Project.countDocuments({ workspaceId, status: 'ACTIVE' }),
    ]);

    const effective = resolveEffectiveSubscription(subscription);
    const plan: PlanTier = effective.effectivePlan;
    const maxActiveProjects = effective.limits.maxActiveProjects;

    if (activeCount >= maxActiveProjects) {
      throw new AppError(
        `Your ${PLANS[plan].name} plan allows up to ${maxActiveProjects} active projects in this workspace.`,
        403,
        'PLAN_LIMIT_REACHED'
      );
    }

    return Project.create({
      workspaceId,
      name: input.name,
      description: input.description ?? '',
      priority: input.priority,
      status: 'ACTIVE',
      startDate: input.startDate ? new Date(input.startDate) : null,
      endDate: input.endDate ? new Date(input.endDate) : null,
      createdBy: userId,
      memberIds: validMemberIds,
    });
  });

  // Mark onboarding complete when the user creates their first project.
  const [, createdActivity] = await Promise.all([
    User.findByIdAndUpdate(userId, {
      $set: { onboardingCompleted: true, activeWorkspaceId: workspaceId },
    }),
    ActivityLog.create({
      workspaceId,
      projectId: project._id,
      actorId: userId,
      action: 'PROJECT_CREATED',
      entityType: 'PROJECT',
      entityId: project._id,
      summary: `Created project "${project.name}"`,
      metadata: { priority: project.priority },
    }),
  ]);

  const projectDTO = serializeProject(project);
  const authorizedMembers = await WorkspaceMember.find({
    workspaceId,
    $or: [{ role: { $in: ['OWNER', 'ADMIN'] } }, { userId: { $in: project.memberIds } }],
  })
    .select('userId')
    .lean();
  emitProjectEvent(
    'project:created',
    workspaceId,
    userId,
    projectDTO,
    authorizedMembers.map((m) => m.userId.toString())
  );

  const actorUser = await User.findById(userId).select('name avatarColor').lean();
  emitActivityCreated(workspaceId, project._id.toString(), userId, {
    id: createdActivity._id.toString(),
    workspaceId,
    projectId: project._id.toString(),
    taskId: null,
    actor: actorUser
      ? {
          id: actorUser._id.toString(),
          name: actorUser.name,
          avatarColor: actorUser.avatarColor ?? '#2563EB',
        }
      : { id: null, name: 'Deleted user', avatarColor: '#64748B' },
    action: createdActivity.action,
    entityType: createdActivity.entityType,
    entityId: createdActivity.entityId.toString(),
    summary: createdActivity.summary,
    metadata: { priority: project.priority },
    createdAt: createdActivity.createdAt,
  });

  return projectDTO;
}

export async function updateWorkspaceProject(
  workspaceId: string,
  projectId: string,
  input: {
    name?: string;
    description?: string;
    priority?: ProjectPriority;
    status?: ProjectStatus;
    startDate?: string | null;
    endDate?: string | null;
    memberIds?: string[];
  },
  actor?: { id: string; name?: string }
): Promise<ProjectDTO> {
  if (!mongoose.isValidObjectId(projectId)) {
    throw new AppError('Invalid project ID.', 400, 'INVALID_PROJECT_ID');
  }

  let validatedMemberIds: mongoose.Types.ObjectId[] | undefined;
  if (input.memberIds !== undefined) {
    validatedMemberIds = await validateProjectMemberIds(workspaceId, input.memberIds);
  }

  return withWorkspaceQuotaLock(workspaceId, async () => {
    const project = await Project.findOne({ _id: projectId, workspaceId });
    if (!project) {
      throw new AppError('Project not found in this workspace.', 404, 'PROJECT_NOT_FOUND');
    }

    const prevStatus = project.status;
    const prevMemberIds = new Set(project.memberIds.map((id) => id.toString()));
    const nextStart =
      input.startDate !== undefined
        ? input.startDate
          ? new Date(input.startDate)
          : null
        : project.startDate;
    const nextEnd =
      input.endDate !== undefined ? (input.endDate ? new Date(input.endDate) : null) : project.endDate;

    if (nextStart && nextEnd && nextEnd < nextStart) {
      throw new AppError('End date cannot be earlier than start date.', 400, 'INVALID_DATE_RANGE');
    }

    // Re-check active project quota when restoring an ARCHIVED project back to ACTIVE.
    if (input.status === 'ACTIVE' && project.status === 'ARCHIVED') {
      const [subscription, activeCount] = await Promise.all([
        Subscription.findOne({ workspaceId }).lean(),
        Project.countDocuments({ workspaceId, status: 'ACTIVE' }),
      ]);
      const effective = resolveEffectiveSubscription(subscription);
      const plan: PlanTier = effective.effectivePlan;
      const maxActiveProjects = effective.limits.maxActiveProjects;

      if (activeCount >= maxActiveProjects) {
        throw new AppError(
          `Your ${PLANS[plan].name} plan allows up to ${maxActiveProjects} active projects in this workspace. Archive another project before restoring this one.`,
          403,
          'PLAN_LIMIT_REACHED'
        );
      }
    }

    if (input.name !== undefined) project.name = input.name;
    if (input.description !== undefined) project.description = input.description;
    if (input.priority !== undefined) project.priority = input.priority;
    if (input.status !== undefined) project.status = input.status;
    project.startDate = nextStart;
    project.endDate = nextEnd;
    if (validatedMemberIds !== undefined) project.memberIds = validatedMemberIds;

    await project.save();

    const projectDTO = serializeProject(project);
    const nextMemberSet = new Set(projectDTO.memberIds);
    const removedMemberIds = Array.from(prevMemberIds).filter((id) => !nextMemberSet.has(id));

    // Query authorized recipients (OWNER/ADMIN + current project.memberIds) so private project
    // updates are never broadcast to unassigned MEMBERs.
    const workspaceMembers = await WorkspaceMember.find({ workspaceId })
      .select('userId role')
      .lean();
    const roleMap = new Map(workspaceMembers.map((m) => [m.userId.toString(), m.role]));
    const authorizedRecipientIds = workspaceMembers
      .filter((m) => m.role === 'OWNER' || m.role === 'ADMIN' || nextMemberSet.has(m.userId.toString()))
      .map((m) => m.userId.toString());

    // Evict any MEMBER removed from project.memberIds from the live project room immediately.
    for (const removedId of removedMemberIds) {
      if (roleMap.get(removedId) === 'MEMBER') {
        await evictUserFromProject(workspaceId, projectDTO.id, removedId);
      }
    }

    if (actor) {
      const actorName = actor.name || 'Team member';
      let action: 'PROJECT_ARCHIVED' | 'PROJECT_RESTORED' | 'PROJECT_UPDATED' = 'PROJECT_UPDATED';
      let summary = `${actorName} updated project "${project.name}"`;
      if (prevStatus === 'ACTIVE' && project.status === 'ARCHIVED') {
        action = 'PROJECT_ARCHIVED';
        summary = `${actorName} archived project "${project.name}"`;
      } else if (prevStatus === 'ARCHIVED' && project.status === 'ACTIVE') {
        action = 'PROJECT_RESTORED';
        summary = `${actorName} restored project "${project.name}"`;
      }

      const createdActivity = await ActivityLog.create({
        workspaceId,
        projectId: project._id,
        actorId: actor.id,
        action,
        entityType: 'PROJECT',
        entityId: project._id,
        summary,
        metadata: { status: project.status, priority: project.priority },
      });

      const actorUser = await User.findById(actor.id).select('name avatarColor').lean();
      emitActivityCreated(workspaceId, projectDTO.id, actor.id, {
        id: createdActivity._id.toString(),
        workspaceId,
        projectId: projectDTO.id,
        taskId: null,
        actor: actorUser
          ? {
              id: actorUser._id.toString(),
              name: actorUser.name,
              avatarColor: actorUser.avatarColor ?? '#2563EB',
            }
          : { id: null, name: 'Deleted user', avatarColor: '#64748B' },
        action: createdActivity.action,
        entityType: createdActivity.entityType,
        entityId: createdActivity.entityId.toString(),
        summary: createdActivity.summary,
        metadata: { status: project.status, priority: project.priority },
        createdAt: createdActivity.createdAt,
      });
    }

    emitProjectEvent(
      'project:updated',
      workspaceId,
      actor?.id ?? '',
      projectDTO,
      authorizedRecipientIds
    );

    return projectDTO;
  });
}
