import mongoose from 'mongoose';
import { Blocker } from '../models/Blocker';
import { Notification } from '../models/Notification';
import { Project } from '../models/Project';
import { Task, type TaskPriority, type TaskStatus } from '../models/Task';
import { TaskDependency } from '../models/TaskDependency';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitRiskUpdated } from '../socket/emitter';
import { getLocalDateKey } from '../utils/timezone';
import {
  createNotifications,
  filterAuthorizedProjectRecipients,
} from './notificationService';
import { getAuthorizedProject } from './workspaceService';

export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export const RISK_RULES = {
  overdueBonus: 4,
  dueTodayBonus: 3,
  dueSoonBonus: 2,
  dueSoonWindowDays: 3,
  openBlockerBonus: 2.5,
  incompleteDependencyBonus: 1.5,
  urgentPriorityBonus: 2,
  highPriorityBonus: 1,
  todoUrgentWindowBonus: 0.5,
  criticalThreshold: 6,
  highThreshold: 4,
  mediumThreshold: 2,
} as const;

export interface TaskRiskItemDTO {
  taskId: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  dueDateKey: string | null;
  daysUntilDue: number | null;
  assignee: {
    id: string;
    name: string;
    avatarColor: string;
  } | null;
  openBlockerCount: number;
  incompletePrerequisiteCount: number;
  score: number;
  level: RiskLevel;
  reasons: string[];
}

export interface RiskOverviewDTO {
  timezone: string;
  todayDate: string;
  rules: typeof RISK_RULES;
  summary: {
    totalActiveTasks: number;
    onTrackCount: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  };
  risks: TaskRiskItemDTO[];
  generatedAt: string;
}

interface PopulatedAssignee {
  _id: mongoose.Types.ObjectId;
  name: string;
  avatarColor?: string;
}

const LEVEL_ORDER: Record<RiskLevel, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

function utcDayFromKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Deterministic, transparent deadline risk evaluator using the workspace's IANA timezone
 * for calendar-day comparisons. Exported for direct unit testing.
 */
export function evaluateTaskRisk(
  task: {
    status: TaskStatus;
    priority: TaskPriority;
    dueDate: Date | null;
  },
  openBlockerCount: number,
  incompletePrerequisiteCount: number,
  timezone: string,
  now: Date = new Date()
): {
  score: number;
  level: RiskLevel | null;
  dueDateKey: string | null;
  daysUntilDue: number | null;
  reasons: string[];
} {
  if (task.status === 'DONE') {
    return { score: 0, level: null, dueDateKey: null, daysUntilDue: null, reasons: [] };
  }

  const todayKey = getLocalDateKey(now, timezone);
  let score = 0;
  let dueDateKey: string | null = null;
  let daysUntilDue: number | null = null;
  let isOverdue = false;
  let isDueWindow = false;
  const reasons: string[] = [];

  if (task.dueDate) {
    dueDateKey = getLocalDateKey(task.dueDate, timezone);
    daysUntilDue = Math.round(
      (utcDayFromKey(dueDateKey) - utcDayFromKey(todayKey)) / (24 * 60 * 60 * 1000)
    );
    if (daysUntilDue < 0) {
      isOverdue = true;
      isDueWindow = true;
      score += RISK_RULES.overdueBonus;
      const days = Math.abs(daysUntilDue);
      reasons.push(`Overdue by ${days} day${days === 1 ? '' : 's'} (due ${dueDateKey} ${timezone})`);
    } else if (daysUntilDue === 0) {
      isDueWindow = true;
      score += RISK_RULES.dueTodayBonus;
      reasons.push(`Due today (${dueDateKey} ${timezone})`);
    } else if (daysUntilDue <= RISK_RULES.dueSoonWindowDays) {
      isDueWindow = true;
      score += RISK_RULES.dueSoonBonus;
      reasons.push(`Due in ${daysUntilDue} day${daysUntilDue === 1 ? '' : 's'} (${dueDateKey})`);
    }
  }

  if (openBlockerCount > 0) {
    score += RISK_RULES.openBlockerBonus;
    reasons.push(
      `${openBlockerCount} open blocker${openBlockerCount === 1 ? '' : 's'} unresolved`
    );
  }

  if (incompletePrerequisiteCount > 0) {
    score += RISK_RULES.incompleteDependencyBonus;
    reasons.push(
      `Waiting on ${incompletePrerequisiteCount} incomplete prerequisite${incompletePrerequisiteCount === 1 ? '' : 's'}`
    );
  }

  const hasSignal = isDueWindow || openBlockerCount > 0 || incompletePrerequisiteCount > 0;
  if (hasSignal || task.priority === 'URGENT') {
    if (task.priority === 'URGENT') {
      score += RISK_RULES.urgentPriorityBonus;
      reasons.push('Urgent priority');
    } else if (task.priority === 'HIGH' && hasSignal) {
      score += RISK_RULES.highPriorityBonus;
      reasons.push('High priority');
    }
  }

  if (isDueWindow && task.status === 'TODO') {
    score += RISK_RULES.todoUrgentWindowBonus;
    reasons.push('Not yet started (To Do)');
  }

  const rounded = Math.round(score * 10) / 10;
  if (rounded <= 0) {
    return { score: 0, level: null, dueDateKey, daysUntilDue, reasons: [] };
  }

  let level: RiskLevel;
  if (
    rounded >= RISK_RULES.criticalThreshold ||
    (isOverdue && (task.priority === 'URGENT' || openBlockerCount > 0))
  ) {
    level = 'CRITICAL';
  } else if (rounded >= RISK_RULES.highThreshold) {
    level = 'HIGH';
  } else if (rounded >= RISK_RULES.mediumThreshold) {
    level = 'MEDIUM';
  } else {
    level = 'LOW';
  }

  return { score: rounded, level, dueDateKey, daysUntilDue, reasons };
}

export async function getDeadlineRisks(
  workspaceId: string,
  actor: { id: string; role: WorkspaceRole },
  filters: { projectId?: string; level?: RiskLevel } = {},
  now: Date = new Date()
): Promise<RiskOverviewDTO> {
  const ws = await Workspace.findById(workspaceId).select('timezone').lean();
  const timezone = ws?.timezone || 'UTC';
  const todayDate = getLocalDateKey(now, timezone);

  let projects: Array<{ _id: mongoose.Types.ObjectId; name: string; memberIds: mongoose.Types.ObjectId[] }> = [];
  if (filters.projectId) {
    const project = await getAuthorizedProject(workspaceId, filters.projectId, actor);
    projects = project.status === 'ACTIVE' ? [{ _id: project._id, name: project.name, memberIds: project.memberIds }] : [];
  } else {
    const projFilter: Record<string, unknown> = { workspaceId, status: 'ACTIVE' };
    if (actor.role === 'MEMBER') {
      projFilter.memberIds = actor.id;
    }
    projects = await Project.find(projFilter).select('_id name memberIds').lean();
  }

  const projectIds = projects.map((p) => p._id);
  const projectMap = new Map(projects.map((p) => [p._id.toString(), p]));

  if (projectIds.length === 0) {
    return {
      timezone,
      todayDate,
      rules: RISK_RULES,
      summary: {
        totalActiveTasks: 0,
        onTrackCount: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
      },
      risks: [],
      generatedAt: now.toISOString(),
    };
  }

  const [allTasks, blockerAgg, depEdges] = await Promise.all([
    Task.find({ workspaceId, projectId: { $in: projectIds } })
      .populate<{ assigneeId: PopulatedAssignee | null }>('assigneeId', 'name avatarColor')
      .select('projectId title status priority dueDate assigneeId createdBy')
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
    TaskDependency.find({ workspaceId, projectId: { $in: projectIds } })
      .select('taskId dependsOnTaskId')
      .lean(),
  ]);

  const blockerCountMap = new Map(blockerAgg.map((b) => [b._id.toString(), b.count]));
  const statusMap = new Map(allTasks.map((t) => [t._id.toString(), t.status]));
  const prereqCountMap = new Map<string, number>();
  for (const edge of depEdges) {
    const prereqStatus = statusMap.get(edge.dependsOnTaskId.toString());
    if (prereqStatus && prereqStatus !== 'DONE') {
      const tid = edge.taskId.toString();
      prereqCountMap.set(tid, (prereqCountMap.get(tid) ?? 0) + 1);
    }
  }

  const allRisks: TaskRiskItemDTO[] = [];
  let totalActiveTasks = 0;
  let onTrackCount = 0;

  for (const task of allTasks) {
    if (task.status === 'DONE') continue;
    totalActiveTasks += 1;

    const tid = task._id.toString();
    const openBlockerCount = blockerCountMap.get(tid) ?? 0;
    const incompletePrerequisiteCount = prereqCountMap.get(tid) ?? 0;
    const evaluation = evaluateTaskRisk(
      task,
      openBlockerCount,
      incompletePrerequisiteCount,
      timezone,
      now
    );

    if (!evaluation.level) {
      onTrackCount += 1;
      continue;
    }

    const assigneeObj =
      task.assigneeId && typeof task.assigneeId === 'object' && 'name' in task.assigneeId
        ? task.assigneeId
        : null;

    allRisks.push({
      taskId: tid,
      projectId: task.projectId.toString(),
      projectName: projectMap.get(task.projectId.toString())?.name ?? 'Project',
      title: task.title,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      dueDateKey: evaluation.dueDateKey,
      daysUntilDue: evaluation.daysUntilDue,
      assignee: assigneeObj
        ? {
            id: assigneeObj._id.toString(),
            name: assigneeObj.name,
            avatarColor: assigneeObj.avatarColor ?? '#2563EB',
          }
        : null,
      openBlockerCount,
      incompletePrerequisiteCount,
      score: evaluation.score,
      level: evaluation.level,
      reasons: evaluation.reasons,
    });
  }

  allRisks.sort((a, b) => {
    const lvlDiff = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
    if (lvlDiff !== 0) return lvlDiff;
    if (b.score !== a.score) return b.score - a.score;
    return (a.daysUntilDue ?? 9999) - (b.daysUntilDue ?? 9999);
  });

  const filteredRisks = filters.level
    ? allRisks.filter((r) => r.level === filters.level)
    : allRisks;

  return {
    timezone,
    todayDate,
    rules: RISK_RULES,
    summary: {
      totalActiveTasks,
      onTrackCount,
      criticalCount: allRisks.filter((r) => r.level === 'CRITICAL').length,
      highCount: allRisks.filter((r) => r.level === 'HIGH').length,
      mediumCount: allRisks.filter((r) => r.level === 'MEDIUM').length,
      lowCount: allRisks.filter((r) => r.level === 'LOW').length,
    },
    risks: filteredRisks,
    generatedAt: now.toISOString(),
  };
}

/**
 * Dispatches idempotent in-app notifications for CRITICAL and HIGH deadline risks
 * inside the requester's authorized scope, avoiding duplicates per task/level/day/recipient.
 */
export async function sendDeadlineRiskAlerts(
  workspaceId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  options: { projectId?: string } = {},
  now: Date = new Date()
): Promise<{ alertedCount: number; todayDate: string }> {
  const overview = await getDeadlineRisks(workspaceId, actor, { projectId: options.projectId }, now);
  const urgentRisks = overview.risks.filter((r) => r.level === 'CRITICAL' || r.level === 'HIGH');
  if (urgentRisks.length === 0) {
    return { alertedCount: 0, todayDate: overview.todayDate };
  }

  const projectIds = Array.from(new Set(urgentRisks.map((r) => r.projectId)));
  const [projects, admins, tasks] = await Promise.all([
    Project.find({ workspaceId, _id: { $in: projectIds } }).select('_id memberIds').lean(),
    WorkspaceMember.find({ workspaceId, role: { $in: ['OWNER', 'ADMIN'] } })
      .select('userId')
      .lean(),
    Task.find({ workspaceId, _id: { $in: urgentRisks.map((r) => r.taskId) } })
      .select('_id createdBy assigneeId')
      .lean(),
  ]);

  const projectMap = new Map(projects.map((p) => [p._id.toString(), p]));
  const taskMap = new Map(tasks.map((t) => [t._id.toString(), t]));
  const adminIds = admins.map((a) => a.userId.toString());

  const beforeCount = await Notification.countDocuments({
    workspaceId,
    type: 'DEADLINE_RISK',
  });

  const allAuthorizedRoomUsers = new Set<string>();
  for (const risk of urgentRisks) {
    const proj = projectMap.get(risk.projectId);
    const task = taskMap.get(risk.taskId);
    if (!proj || !task) continue;

    const candidates = [
      ...adminIds,
      task.createdBy.toString(),
      ...(task.assigneeId ? [task.assigneeId.toString()] : []),
    ];
    const recipients = await filterAuthorizedProjectRecipients(
      workspaceId,
      proj.memberIds,
      candidates,
      actor.id
    );
    for (const r of recipients) allAuthorizedRoomUsers.add(r);

    if (recipients.length > 0) {
      await createNotifications(
        recipients.map((recipientId) => ({
          workspaceId,
          recipientId,
          actorId: actor.id,
          type: 'DEADLINE_RISK',
          title: `${risk.level} deadline risk: "${risk.title}"`,
          message: risk.reasons.join(' · ').slice(0, 400),
          projectId: risk.projectId,
          taskId: risk.taskId,
          dedupeKey: `risk:${risk.taskId}:${risk.level}:${overview.todayDate}:${recipientId}`,
        }))
      );
    }
  }

  const afterCount = await Notification.countDocuments({
    workspaceId,
    type: 'DEADLINE_RISK',
  });
  const alertedCount = Math.max(0, afterCount - beforeCount);

  if (alertedCount > 0) {
    emitRiskUpdated(
      workspaceId,
      actor.id,
      options.projectId,
      { alertedCount },
      Array.from(allAuthorizedRoomUsers)
    );
  }

  return { alertedCount, todayDate: overview.todayDate };
}
