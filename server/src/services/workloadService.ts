import mongoose from 'mongoose';
import { Blocker } from '../models/Blocker';
import { Project } from '../models/Project';
import { Task, type TaskPriority, type TaskStatus } from '../models/Task';
import { TaskDependency } from '../models/TaskDependency';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitTaskUpdated } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { runSnapshotTransaction } from '../utils/dependencyLock';
import { recordActivity } from './activityService';
import { createNotifications } from './notificationService';
import { getTaskById, type TaskDTO } from './taskService';
import { getAuthorizedProject } from './workspaceService';

export type WorkloadLevel = 'OVERLOADED' | 'BALANCED' | 'UNDERUTILIZED';

/**
 * Transparent, deterministic scoring rules for active (non-DONE) tasks.
 * Exported so both API responses and tests share the exact same single source of truth.
 */
export const WORKLOAD_FORMULA = {
  priorityWeights: {
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
    URGENT: 4,
  } as Record<TaskPriority, number>,
  statusBonuses: {
    TODO: 0,
    IN_PROGRESS: 1,
    REVIEW: 0.5,
    DONE: 0,
  } as Record<TaskStatus, number>,
  overdueBonus: 2,
  dueSoonBonus: 1,
  dueSoonWindowDays: 3,
  openBlockerBonus: 1.5,
  overloadedAbsoluteThreshold: 8,
  overloadedDeltaAboveAverage: 3,
  overloadedMinWithDelta: 6,
  underutilizedDeltaBelowAverage: 3,
  underutilizedAbsoluteMax: 2,
  timezoneNote: 'UTC calendar day boundaries',
} as const;

export interface TaskScoreBreakdown {
  base: number;
  statusBonus: number;
  dueBonus: number;
  blockerBonus: number;
  total: number;
  isOverdue: boolean;
  isDueSoon: boolean;
  openBlockerCount: number;
}

export interface WorkloadTaskSummary {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  score: number;
  scoreBreakdown: TaskScoreBreakdown;
  incompletePrerequisiteCount: number;
  updatedAt: Date;
}

export interface MemberWorkloadDTO {
  userId: string;
  name: string;
  jobTitle: string;
  avatarColor: string;
  role: WorkspaceRole;
  activeScore: number;
  level: WorkloadLevel;
  reasons: string[];
  activeTaskCount: number;
  inProgressCount: number;
  completedCount: number;
  overdueCount: number;
  dueSoonCount: number;
  blockedTaskCount: number;
  highPriorityCount: number;
  activeTasks: WorkloadTaskSummary[];
}

export interface WorkloadRecommendationDTO {
  id: string;
  task: WorkloadTaskSummary;
  fromMember: {
    id: string;
    name: string;
    avatarColor: string;
    activeScore: number;
    projectedScore: number;
  };
  toMember: {
    id: string;
    name: string;
    avatarColor: string;
    activeScore: number;
    projectedScore: number;
  };
  scoreTransferred: number;
  reasons: string[];
}

export interface WorkloadOverviewDTO {
  scope: {
    type: 'WORKSPACE' | 'PROJECT';
    projectId: string | null;
    projectName: string | null;
  };
  formula: typeof WORKLOAD_FORMULA;
  summary: {
    memberCount: number;
    totalActiveTasks: number;
    unassignedActiveTasks: number;
    totalActiveScore: number;
    teamAverageScore: number;
    overloadedCount: number;
    balancedCount: number;
    underutilizedCount: number;
  };
  members: MemberWorkloadDTO[];
  recommendations: WorkloadRecommendationDTO[];
  generatedAt: string;
}

interface PopulatedMemberUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  jobTitle?: string;
  avatarColor?: string;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function calculateTaskWorkloadScore(
  task: {
    status: TaskStatus;
    priority: TaskPriority;
    dueDate: Date | null;
  },
  openBlockerCount: number,
  now: Date = new Date()
): TaskScoreBreakdown {
  if (task.status === 'DONE') {
    return {
      base: 0,
      statusBonus: 0,
      dueBonus: 0,
      blockerBonus: 0,
      total: 0,
      isOverdue: false,
      isDueSoon: false,
      openBlockerCount: 0,
    };
  }

  const base = WORKLOAD_FORMULA.priorityWeights[task.priority];
  const statusBonus = WORKLOAD_FORMULA.statusBonuses[task.status];

  let dueBonus = 0;
  let isOverdue = false;
  let isDueSoon = false;
  if (task.dueDate) {
    const diffDays = (startOfUtcDay(task.dueDate) - startOfUtcDay(now)) / (24 * 60 * 60 * 1000);
    if (diffDays < 0) {
      isOverdue = true;
      dueBonus = WORKLOAD_FORMULA.overdueBonus;
    } else if (diffDays <= WORKLOAD_FORMULA.dueSoonWindowDays) {
      isDueSoon = true;
      dueBonus = WORKLOAD_FORMULA.dueSoonBonus;
    }
  }

  const blockerBonus = openBlockerCount > 0 ? WORKLOAD_FORMULA.openBlockerBonus : 0;
  const total = round1(base + statusBonus + dueBonus + blockerBonus);

  return {
    base,
    statusBonus,
    dueBonus,
    blockerBonus,
    total,
    isOverdue,
    isDueSoon,
    openBlockerCount,
  };
}

export function classifyWorkloadLevel(
  activeScore: number,
  teamAverageScore: number
): WorkloadLevel {
  if (
    activeScore >= WORKLOAD_FORMULA.overloadedAbsoluteThreshold ||
    (teamAverageScore > 0 &&
      activeScore >= WORKLOAD_FORMULA.overloadedMinWithDelta &&
      activeScore >= teamAverageScore + WORKLOAD_FORMULA.overloadedDeltaAboveAverage)
  ) {
    return 'OVERLOADED';
  }

  const underMax = Math.max(
    WORKLOAD_FORMULA.underutilizedAbsoluteMax,
    teamAverageScore - WORKLOAD_FORMULA.underutilizedDeltaBelowAverage
  );
  if (activeScore <= underMax && (activeScore === 0 || teamAverageScore > activeScore + 1)) {
    return 'UNDERUTILIZED';
  }

  return 'BALANCED';
}

function buildMemberReasons(
  member: Pick<
    MemberWorkloadDTO,
    | 'activeScore'
    | 'activeTaskCount'
    | 'overdueCount'
    | 'dueSoonCount'
    | 'blockedTaskCount'
    | 'highPriorityCount'
    | 'level'
  >,
  teamAverageScore: number
): string[] {
  const reasons: string[] = [];
  if (member.level === 'OVERLOADED') {
    if (member.activeScore >= WORKLOAD_FORMULA.overloadedAbsoluteThreshold) {
      reasons.push(
        `${member.activeScore} active pts exceeds threshold (${WORKLOAD_FORMULA.overloadedAbsoluteThreshold} pts)`
      );
    } else {
      reasons.push(
        `${member.activeScore} active pts is ${round1(member.activeScore - teamAverageScore)} pts above team average (${teamAverageScore})`
      );
    }
    if (member.overdueCount > 0) {
      reasons.push(`${member.overdueCount} overdue task${member.overdueCount === 1 ? '' : 's'}`);
    }
    if (member.blockedTaskCount > 0) {
      reasons.push(
        `${member.blockedTaskCount} blocked task${member.blockedTaskCount === 1 ? '' : 's'}`
      );
    }
    if (member.highPriorityCount > 0) {
      reasons.push(`${member.highPriorityCount} high/urgent task${member.highPriorityCount === 1 ? '' : 's'}`);
    }
    if (member.dueSoonCount > 0) {
      reasons.push(
        `${member.dueSoonCount} task${member.dueSoonCount === 1 ? '' : 's'} due within ${WORKLOAD_FORMULA.dueSoonWindowDays} days`
      );
    }
  } else if (member.level === 'UNDERUTILIZED') {
    if (member.activeTaskCount === 0) {
      reasons.push('No active assigned tasks');
    } else {
      reasons.push(
        `${member.activeScore} active pts vs team average ${teamAverageScore} — capacity available`
      );
    }
  } else {
    reasons.push(`${member.activeScore} active pts within balanced range`);
  }
  return reasons;
}

const STATUS_MOVE_ORDER: Record<TaskStatus, number> = {
  TODO: 0,
  REVIEW: 1,
  IN_PROGRESS: 2,
  DONE: 3,
};

export async function getWorkloadOverview(
  workspaceId: string,
  actor: { id: string; role: WorkspaceRole },
  options: { projectId?: string } = {}
): Promise<WorkloadOverviewDTO> {
  let scopeProject: { _id: mongoose.Types.ObjectId; name: string; memberIds: mongoose.Types.ObjectId[] } | null =
    null;

  // Strictly scope authorized active projects (never expose unassigned private projects to MEMBERs).
  let authorizedProjects: Array<{
    _id: mongoose.Types.ObjectId;
    name: string;
    memberIds: mongoose.Types.ObjectId[];
  }> = [];

  if (options.projectId) {
    const project = await getAuthorizedProject(workspaceId, options.projectId, actor);
    scopeProject = { _id: project._id, name: project.name, memberIds: project.memberIds };
    authorizedProjects = project.status === 'ACTIVE' ? [scopeProject] : [];
  } else {
    const filter: Record<string, unknown> = { workspaceId, status: 'ACTIVE' };
    if (actor.role === 'MEMBER') {
      filter.memberIds = actor.id;
    }
    authorizedProjects = await Project.find(filter)
      .select('_id name memberIds')
      .lean();
  }

  const projectMap = new Map(authorizedProjects.map((p) => [p._id.toString(), p]));
  const projectIds = authorizedProjects.map((p) => p._id);

  // Load workspace members (filtering visibility for MEMBERs so unrelated private-project teammates aren't exposed).
  const rawMemberships = await WorkspaceMember.find({ workspaceId })
    .populate<{ userId: PopulatedMemberUser | null }>('userId', 'name jobTitle avatarColor')
    .sort({ joinedAt: 1 })
    .lean();

  const allowedUserIdSet = new Set<string>();
  if (actor.role === 'MEMBER') {
    allowedUserIdSet.add(actor.id);
    for (const proj of authorizedProjects) {
      for (const uid of proj.memberIds) allowedUserIdSet.add(uid.toString());
    }
    for (const m of rawMemberships) {
      if (m.role === 'OWNER' || m.role === 'ADMIN') {
        const uid =
          m.userId && typeof m.userId === 'object' && '_id' in m.userId
            ? m.userId._id.toString()
            : '';
        if (uid) allowedUserIdSet.add(uid);
      }
    }
  } else if (scopeProject) {
    for (const uid of scopeProject.memberIds) allowedUserIdSet.add(uid.toString());
    for (const m of rawMemberships) {
      if (m.role === 'OWNER' || m.role === 'ADMIN') {
        const uid =
          m.userId && typeof m.userId === 'object' && '_id' in m.userId
            ? m.userId._id.toString()
            : '';
        if (uid) allowedUserIdSet.add(uid);
      }
    }
  }

  const visibleMembers = rawMemberships
    .map((m) => {
      const userObj =
        m.userId && typeof m.userId === 'object' && 'name' in m.userId ? m.userId : null;
      if (!userObj) return null;
      const uid = userObj._id.toString();
      if (allowedUserIdSet.size > 0 && !allowedUserIdSet.has(uid)) return null;
      return {
        userId: uid,
        name: userObj.name,
        jobTitle: userObj.jobTitle ?? '',
        avatarColor: userObj.avatarColor ?? '#2563EB',
        role: m.role,
      };
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  const [tasks, openBlockerAgg, dependencyEdges] =
    projectIds.length > 0
      ? await Promise.all([
          Task.find({ workspaceId, projectId: { $in: projectIds } })
            .select('projectId title status priority assigneeId dueDate createdBy updatedAt')
            .lean(),
          Blocker.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            {
              $match: {
                workspaceId: new mongoose.Types.ObjectId(workspaceId),
                projectId: { $in: projectIds },
                status: 'OPEN',
              },
            },
            { $group: { _id: '$taskId', count: { $sum: 1 } } },
          ]),
          TaskDependency.find({
            workspaceId,
            projectId: { $in: projectIds },
          })
            .select('taskId dependsOnTaskId')
            .lean(),
        ])
      : [[], [], []];

  const blockerCountMap = new Map(openBlockerAgg.map((b) => [b._id.toString(), b.count]));
  const taskStatusMap = new Map(tasks.map((t) => [t._id.toString(), t.status]));
  const incompletePrereqCountMap = new Map<string, number>();
  for (const edge of dependencyEdges) {
    const prereqStatus = taskStatusMap.get(edge.dependsOnTaskId.toString());
    if (prereqStatus && prereqStatus !== 'DONE') {
      const tid = edge.taskId.toString();
      incompletePrereqCountMap.set(tid, (incompletePrereqCountMap.get(tid) ?? 0) + 1);
    }
  }
  const now = new Date();

  interface InternalTaskMeta extends WorkloadTaskSummary {
    createdBy: string;
    assigneeId: string | null;
  }

  const memberAccMap = new Map<
    string,
    {
      activeScore: number;
      activeTaskCount: number;
      inProgressCount: number;
      completedCount: number;
      overdueCount: number;
      dueSoonCount: number;
      blockedTaskCount: number;
      highPriorityCount: number;
      activeTasks: InternalTaskMeta[];
    }
  >();

  for (const m of visibleMembers) {
    memberAccMap.set(m.userId, {
      activeScore: 0,
      activeTaskCount: 0,
      inProgressCount: 0,
      completedCount: 0,
      overdueCount: 0,
      dueSoonCount: 0,
      blockedTaskCount: 0,
      highPriorityCount: 0,
      activeTasks: [],
    });
  }

  let unassignedActiveTasks = 0;
  let totalActiveTasks = 0;

  for (const task of tasks) {
    const assigneeId = task.assigneeId ? task.assigneeId.toString() : null;
    if (task.status === 'DONE') {
      if (assigneeId && memberAccMap.has(assigneeId)) {
        memberAccMap.get(assigneeId)!.completedCount += 1;
      }
      continue;
    }

    totalActiveTasks += 1;
    if (!assigneeId) {
      unassignedActiveTasks += 1;
      continue;
    }

    const acc = memberAccMap.get(assigneeId);
    if (!acc) continue;

    const proj = projectMap.get(task.projectId.toString());
    const openBlockerCount = blockerCountMap.get(task._id.toString()) ?? 0;
    const incompletePrerequisiteCount = incompletePrereqCountMap.get(task._id.toString()) ?? 0;
    const breakdown = calculateTaskWorkloadScore(task, openBlockerCount, now);

    acc.activeScore = round1(acc.activeScore + breakdown.total);
    acc.activeTaskCount += 1;
    if (task.status === 'IN_PROGRESS') acc.inProgressCount += 1;
    if (breakdown.isOverdue) acc.overdueCount += 1;
    if (breakdown.isDueSoon) acc.dueSoonCount += 1;
    if (openBlockerCount > 0) acc.blockedTaskCount += 1;
    if (task.priority === 'HIGH' || task.priority === 'URGENT') acc.highPriorityCount += 1;

    acc.activeTasks.push({
      id: task._id.toString(),
      projectId: task.projectId.toString(),
      projectName: proj?.name ?? 'Project',
      title: task.title,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      score: breakdown.total,
      scoreBreakdown: breakdown,
      incompletePrerequisiteCount,
      updatedAt: task.updatedAt,
      createdBy: task.createdBy.toString(),
      assigneeId,
    });
  }

  const totalActiveScore = round1(
    Array.from(memberAccMap.values()).reduce((sum, acc) => sum + acc.activeScore, 0)
  );
  const teamAverageScore =
    visibleMembers.length > 0 ? round1(totalActiveScore / visibleMembers.length) : 0;

  const members: MemberWorkloadDTO[] = visibleMembers
    .map((m) => {
      const acc = memberAccMap.get(m.userId)!;
      const level = classifyWorkloadLevel(acc.activeScore, teamAverageScore);
      const activeTasks = [...acc.activeTasks]
        .sort((a, b) => b.score - a.score)
        .map(({ createdBy: _cb, assigneeId: _aid, ...summary }) => summary);

      return {
        ...m,
        activeScore: acc.activeScore,
        level,
        reasons: buildMemberReasons({ ...acc, level }, teamAverageScore),
        activeTaskCount: acc.activeTaskCount,
        inProgressCount: acc.inProgressCount,
        completedCount: acc.completedCount,
        overdueCount: acc.overdueCount,
        dueSoonCount: acc.dueSoonCount,
        blockedTaskCount: acc.blockedTaskCount,
        highPriorityCount: acc.highPriorityCount,
        activeTasks,
      };
    })
    .sort((a, b) => b.activeScore - a.activeScore || a.name.localeCompare(b.name));

  // Generate deterministic, permission-aware reassignment recommendations (never auto-applied).
  const recommendations: WorkloadRecommendationDTO[] = [];
  const projectedScores = new Map(members.map((m) => [m.userId, m.activeScore]));
  const memberInfoMap = new Map(members.map((m) => [m.userId, m]));

  const overloadedMembers = members.filter((m) => m.level === 'OVERLOADED');
  for (const source of overloadedMembers) {
    if (recommendations.length >= 10) break;
    const sourceAcc = memberAccMap.get(source.userId);
    if (!sourceAcc) continue;

    // Prioritize moving unblocked TODO/REVIEW tasks with smaller scores first.
    const candidateTasks = sourceAcc.activeTasks
      .filter((t) => {
        if (actor.role === 'MEMBER') {
          return t.createdBy === actor.id || t.assigneeId === actor.id;
        }
        return true;
      })
      .sort((a, b) => {
        const aImpeded =
          a.scoreBreakdown.openBlockerCount > 0 || a.incompletePrerequisiteCount > 0 ? 1 : 0;
        const bImpeded =
          b.scoreBreakdown.openBlockerCount > 0 || b.incompletePrerequisiteCount > 0 ? 1 : 0;
        if (aImpeded !== bImpeded) return aImpeded - bImpeded;
        const statusDiff = STATUS_MOVE_ORDER[a.status] - STATUS_MOVE_ORDER[b.status];
        if (statusDiff !== 0) return statusDiff;
        return a.score - b.score;
      });

    for (const candidate of candidateTasks) {
      if (recommendations.length >= 10) break;
      const sourceCurrent = projectedScores.get(source.userId) ?? source.activeScore;
      const sourceLevelNow = classifyWorkloadLevel(sourceCurrent, teamAverageScore);
      if (sourceLevelNow !== 'OVERLOADED') break;

      const proj = projectMap.get(candidate.projectId);
      if (!proj) continue;
      const projectMemberSet = new Set(proj.memberIds.map((id) => id.toString()));

      // Only recommend teammates already in the project (respects private project boundaries).
      const eligibleTargets = members
        .filter((target) => {
          if (target.userId === source.userId) return false;
          if (!projectMemberSet.has(target.userId)) return false;
          const targetCurrent = projectedScores.get(target.userId) ?? target.activeScore;
          return (
            targetCurrent < sourceCurrent - 1 &&
            round1(targetCurrent + candidate.score) < sourceCurrent
          );
        })
        .sort(
          (a, b) =>
            (projectedScores.get(a.userId) ?? a.activeScore) -
            (projectedScores.get(b.userId) ?? b.activeScore)
        );

      const target = eligibleTargets[0];
      if (!target) continue;

      const targetCurrent = projectedScores.get(target.userId) ?? target.activeScore;
      const nextSourceScore = round1(Math.max(0, sourceCurrent - candidate.score));
      const nextTargetScore = round1(targetCurrent + candidate.score);

      projectedScores.set(source.userId, nextSourceScore);
      projectedScores.set(target.userId, nextTargetScore);

      const sourceInfo = memberInfoMap.get(source.userId)!;
      const reasons = [
        `${sourceInfo.name} is overloaded at ${sourceCurrent} pts (team avg ${teamAverageScore} pts).`,
        `${target.name} is assigned to "${candidate.projectName}" with ${targetCurrent} pts (lower workload).`,
        candidate.status === 'TODO'
          ? `Moving "${candidate.title}" (${candidate.score} pts, To Do) avoids interrupting in-progress work.`
          : `Moving "${candidate.title}" (${candidate.score} pts, ${candidate.status.replace('_', ' ')}) shifts load from ${sourceCurrent} → ${nextSourceScore} pts.`,
      ];
      if (candidate.scoreBreakdown.openBlockerCount > 0) {
        reasons.push('Note: this task has open blockers that should be coordinated during handoff.');
      }
      if (candidate.incompletePrerequisiteCount > 0) {
        reasons.push(
          `Note: waiting on ${candidate.incompletePrerequisiteCount} incomplete prerequisite task${candidate.incompletePrerequisiteCount === 1 ? '' : 's'} — it cannot move past To Do until completed.`
        );
      }

      const { createdBy: _cb, assigneeId: _aid, ...cleanTask } = candidate;
      recommendations.push({
        id: `${candidate.id}->${target.userId}`,
        task: cleanTask,
        fromMember: {
          id: source.userId,
          name: source.name,
          avatarColor: source.avatarColor,
          activeScore: sourceCurrent,
          projectedScore: nextSourceScore,
        },
        toMember: {
          id: target.userId,
          name: target.name,
          avatarColor: target.avatarColor,
          activeScore: targetCurrent,
          projectedScore: nextTargetScore,
        },
        scoreTransferred: candidate.score,
        reasons,
      });
    }
  }

  return {
    scope: {
      type: scopeProject ? 'PROJECT' : 'WORKSPACE',
      projectId: scopeProject ? scopeProject._id.toString() : null,
      projectName: scopeProject ? scopeProject.name : null,
    },
    formula: WORKLOAD_FORMULA,
    summary: {
      memberCount: members.length,
      totalActiveTasks,
      unassignedActiveTasks,
      totalActiveScore,
      teamAverageScore,
      overloadedCount: members.filter((m) => m.level === 'OVERLOADED').length,
      balancedCount: members.filter((m) => m.level === 'BALANCED').length,
      underutilizedCount: members.filter((m) => m.level === 'UNDERUTILIZED').length,
    },
    members,
    recommendations,
    generatedAt: now.toISOString(),
  };
}

export async function applyWorkloadReassignment(
  workspaceId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: {
    projectId: string;
    taskId: string;
    fromAssigneeId: string | null;
    toAssigneeId: string;
    expectedUpdatedAt: string;
  }
): Promise<TaskDTO> {
  if (input.fromAssigneeId === input.toAssigneeId) {
    throw new AppError(
      'Task is already assigned to this member.',
      400,
      'SAME_ASSIGNEE'
    );
  }

  // Revalidate project state, membership, permissions, expectedUpdatedAt, task update,
  // and OWNER/ADMIN project.memberIds addition atomically inside one snapshot transaction.
  const { updated, projectName } = await runSnapshotTransaction(
    async (session) => {
      const txProject = await Project.findOne({ _id: input.projectId, workspaceId })
        .select('name status memberIds')
        .session(session)
        .lean();

      if (!txProject) {
        throw new AppError('Project not found in this workspace.', 404, 'PROJECT_NOT_FOUND');
      }
      if (
        actor.role === 'MEMBER' &&
        !txProject.memberIds.some((id) => id.toString() === actor.id)
      ) {
        throw new AppError('You do not have access to this project.', 403, 'PROJECT_FORBIDDEN');
      }
      if (txProject.status === 'ARCHIVED') {
        throw new AppError(
          'Cannot reassign tasks inside an archived project. Restore the project first.',
          400,
          'PROJECT_ARCHIVED'
        );
      }

      const targetMembership = await WorkspaceMember.findOne({
        workspaceId,
        userId: input.toAssigneeId,
      })
        .session(session)
        .lean();
      if (!targetMembership) {
        throw new AppError(
          'Tasks can only be assigned to members of this workspace.',
          400,
          'ASSIGNEE_NOT_IN_WORKSPACE'
        );
      }

      const targetInProject = txProject.memberIds.some(
        (id) => id.toString() === input.toAssigneeId
      );
      if (!targetInProject && actor.role === 'MEMBER') {
        throw new AppError(
          'Members can only assign tasks to people already assigned to this project.',
          403,
          'ASSIGNEE_NOT_IN_PROJECT'
        );
      }

      const currentTask = await Task.findOne({
        _id: input.taskId,
        workspaceId,
        projectId: input.projectId,
      })
        .session(session)
        .lean();
      if (!currentTask) {
        throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
      }

      if (actor.role === 'MEMBER') {
        const isCreator = currentTask.createdBy.toString() === actor.id;
        const isAssignee = currentTask.assigneeId?.toString() === actor.id;
        if (!isCreator && !isAssignee) {
          throw new AppError(
            'Members can only reassign tasks they created or are assigned to.',
            403,
            'TASK_EDIT_FORBIDDEN'
          );
        }
      }

      if (currentTask.status === 'DONE') {
        throw new AppError(
          'Completed tasks cannot be reassigned from Workload Balancer.',
          409,
          'TASK_ALREADY_DONE'
        );
      }

      const updatedTask = await Task.findOneAndUpdate(
        {
          _id: input.taskId,
          workspaceId,
          projectId: input.projectId,
          status: { $ne: 'DONE' },
          assigneeId: input.fromAssigneeId
            ? new mongoose.Types.ObjectId(input.fromAssigneeId)
            : null,
          updatedAt: new Date(input.expectedUpdatedAt),
        },
        { $set: { assigneeId: targetMembership.userId } },
        { new: true, session }
      ).lean();

      if (!updatedTask) {
        throw new AppError(
          'This task was updated or reassigned by someone else. Refresh recommendations and try again.',
          409,
          'REASSIGN_CONFLICT'
        );
      }

      if (!targetInProject) {
        await Project.updateOne(
          { _id: txProject._id, workspaceId },
          { $addToSet: { memberIds: targetMembership.userId } },
          { session }
        );
      }

      return { updated: updatedTask, projectName: txProject.name };
    },
    {
      busyMessage: 'Another update is in progress for this task. Please retry in a moment.',
      busyCode: 'TASK_LOCK_BUSY',
    }
  );

  const actorName = actor.name || 'Team member';
  await recordActivity({
    workspaceId,
    projectId: input.projectId,
    taskId: updated._id.toString(),
    actorId: actor.id,
    action: 'TASK_ASSIGNED',
    entityType: 'TASK',
    entityId: updated._id.toString(),
    summary: `${actorName} rebalanced "${updated.title}" to a teammate`,
    metadata: { taskTitle: updated.title, source: 'WORKLOAD_BALANCER' },
  });

  if (input.toAssigneeId !== actor.id) {
    await createNotifications([
      {
        workspaceId,
        recipientId: input.toAssigneeId,
        actorId: actor.id,
        type: 'TASK_ASSIGNED',
        title: `Assigned to "${updated.title}"`,
        message: `${actorName} reassigned this task to you via Workload Balancer in ${projectName}.`,
        projectId: input.projectId,
        taskId: updated._id.toString(),
        dedupeKey: `task:${updated._id.toString()}:rebalance:${updated.updatedAt.getTime()}:${input.toAssigneeId}`,
      },
    ]);
  }

  const taskDTO = await getTaskById(workspaceId, input.projectId, updated._id.toString(), actor);
  emitTaskUpdated(workspaceId, input.projectId, actor.id, taskDTO);
  return taskDTO;
}
