import mongoose from 'mongoose';
import {
  Blocker,
  type BlockerSeverity,
  type BlockerStatus,
} from '../models/Blocker';
import { Project, type ProjectStatus } from '../models/Project';
import { Task, type TaskPriority, type TaskStatus } from '../models/Task';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitBlockerEvent } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { runSnapshotTransaction } from '../utils/dependencyLock';
import { recordActivity } from './activityService';
import {
  createNotifications,
  filterAuthorizedProjectRecipients,
} from './notificationService';
import { getAuthorizedProject } from './workspaceService';

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  avatarColor?: string;
}

interface PopulatedTask {
  _id: mongoose.Types.ObjectId;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  createdBy: mongoose.Types.ObjectId;
  assigneeId: PopulatedUser | mongoose.Types.ObjectId | null;
}

interface PopulatedProject {
  _id: mongoose.Types.ObjectId;
  name: string;
  status: ProjectStatus;
}

export interface BlockerUserDTO {
  id: string | null;
  name: string;
  avatarColor: string;
}

export interface BlockerDTO {
  id: string;
  workspaceId: string;
  projectId: string;
  projectName: string;
  projectStatus: ProjectStatus;
  taskId: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  taskPriority: TaskPriority;
  taskCreatedBy: string | null;
  taskAssignee: BlockerUserDTO | null;
  reason: string;
  severity: BlockerSeverity;
  status: BlockerStatus;
  reportedBy: BlockerUserDTO;
  resolvedBy: BlockerUserDTO | null;
  resolvedAt: Date | null;
  resolutionNote: string;
  durationMs: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceBlockersDTO {
  blockers: BlockerDTO[];
  summary: {
    openCount: number;
    criticalCount: number;
    resolvedCount: number;
  };
}

const DELETED_USER: BlockerUserDTO = {
  id: null,
  name: 'Deleted user',
  avatarColor: '#64748B',
};

function toUserDTO(ref: PopulatedUser | mongoose.Types.ObjectId | null | undefined): BlockerUserDTO {
  if (ref && typeof ref === 'object' && 'name' in ref) {
    return {
      id: ref._id.toString(),
      name: ref.name,
      avatarColor: ref.avatarColor ?? '#2563EB',
    };
  }
  return DELETED_USER;
}

async function getAuthorizedProjectRoomUsers(
  workspaceId: string,
  projectMemberIds: mongoose.Types.ObjectId[]
): Promise<string[]> {
  const members = await WorkspaceMember.find({
    workspaceId,
    $or: [{ role: { $in: ['OWNER', 'ADMIN'] } }, { userId: { $in: projectMemberIds } }],
  })
    .select('userId')
    .lean();
  return members.map((m) => m.userId.toString());
}

async function getPopulatedBlockerDTO(blockerId: string): Promise<BlockerDTO> {
  const row = await Blocker.findById(blockerId)
    .populate<{ reportedBy: PopulatedUser | null }>('reportedBy', 'name avatarColor')
    .populate<{ resolvedBy: PopulatedUser | null }>('resolvedBy', 'name avatarColor')
    .populate<{ projectId: PopulatedProject | null }>('projectId', 'name status')
    .populate<{ taskId: PopulatedTask | null }>({
      path: 'taskId',
      select: 'title status priority createdBy assigneeId',
      populate: { path: 'assigneeId', select: 'name avatarColor' },
    })
    .lean();

  if (!row) {
    throw new AppError('Blocker not found.', 404, 'BLOCKER_NOT_FOUND');
  }

  return serializeBlocker(row, Date.now());
}

interface SerializableBlocker {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: PopulatedProject | null;
  taskId: PopulatedTask | null;
  reason: string;
  severity: BlockerSeverity;
  status: BlockerStatus;
  reportedBy: PopulatedUser | null;
  resolvedBy: PopulatedUser | null;
  resolvedAt: Date | null;
  resolutionNote: string;
  createdAt: Date;
  updatedAt: Date;
}

function serializeBlocker(row: SerializableBlocker, nowMs: number): BlockerDTO {
  const endMs = row.resolvedAt ? row.resolvedAt.getTime() : nowMs;
  const durationMs = Math.max(0, endMs - row.createdAt.getTime());

  const projectObj =
    row.projectId && typeof row.projectId === 'object' && 'name' in row.projectId
      ? row.projectId
      : null;
  const taskObj =
    row.taskId && typeof row.taskId === 'object' && 'title' in row.taskId ? row.taskId : null;

  const taskAssignee =
    taskObj?.assigneeId && typeof taskObj.assigneeId === 'object' && 'name' in taskObj.assigneeId
      ? toUserDTO(taskObj.assigneeId)
      : null;

  return {
    id: row._id.toString(),
    workspaceId: row.workspaceId.toString(),
    projectId: projectObj ? projectObj._id.toString() : '',
    projectName: projectObj ? projectObj.name : 'Project',
    projectStatus: projectObj ? projectObj.status : 'ACTIVE',
    taskId: taskObj ? taskObj._id.toString() : '',
    taskTitle: taskObj ? taskObj.title : 'Deleted task',
    taskStatus: taskObj ? taskObj.status : 'TODO',
    taskPriority: taskObj ? taskObj.priority : 'MEDIUM',
    taskCreatedBy: taskObj?.createdBy ? taskObj.createdBy.toString() : null,
    taskAssignee,
    reason: row.reason,
    severity: row.severity,
    status: row.status,
    reportedBy: toUserDTO(row.reportedBy),
    resolvedBy: row.status === 'RESOLVED' ? toUserDTO(row.resolvedBy) : null,
    resolvedAt: row.resolvedAt,
    resolutionNote: row.resolutionNote,
    durationMs,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function populateBlockerQuery<T>(query: mongoose.Query<T, unknown>) {
  return query
    .populate('reportedBy', 'name avatarColor')
    .populate('resolvedBy', 'name avatarColor')
    .populate('projectId', 'name status')
    .populate({
      path: 'taskId',
      select: 'title status priority createdBy assigneeId',
      populate: { path: 'assigneeId', select: 'name avatarColor' },
    });
}

export async function listProjectBlockers(
  workspaceId: string,
  projectId: string,
  actor: { id: string; role: WorkspaceRole },
  filters: { status?: 'OPEN' | 'RESOLVED' | 'ALL'; severity?: BlockerSeverity; taskId?: string } = {}
): Promise<BlockerDTO[]> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  const query: Record<string, unknown> = { workspaceId, projectId };
  const statusFilter = filters.status ?? 'OPEN';
  if (statusFilter !== 'ALL') {
    query.status = statusFilter;
  }
  if (filters.severity) {
    query.severity = filters.severity;
  }
  if (filters.taskId) {
    if (!mongoose.isValidObjectId(filters.taskId)) {
      throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
    }
    query.taskId = filters.taskId;
  }

  const rows = (await populateBlockerQuery(
    Blocker.find(query).sort({ status: 1, createdAt: -1 })
  ).lean()) as unknown as SerializableBlocker[];

  const nowMs = Date.now();
  return rows.map((row) => serializeBlocker(row, nowMs));
}

export async function listTaskBlockers(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; role: WorkspaceRole }
): Promise<BlockerDTO[]> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const taskExists = await Task.exists({ _id: taskId, workspaceId, projectId });
  if (!taskExists) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  const rows = (await populateBlockerQuery(
    Blocker.find({ workspaceId, projectId, taskId }).sort({ status: 1, createdAt: -1 })
  ).lean()) as unknown as SerializableBlocker[];

  const nowMs = Date.now();
  return rows.map((row) => serializeBlocker(row, nowMs));
}

export async function listWorkspaceBlockers(
  workspaceId: string,
  actor: { id: string; role: WorkspaceRole },
  filters: {
    status?: 'OPEN' | 'RESOLVED' | 'ALL';
    severity?: BlockerSeverity;
    projectId?: string;
  } = {}
): Promise<WorkspaceBlockersDTO> {
  // Strictly restrict MEMBER visibility to projects where they are in memberIds.
  let authorizedProjectIds: mongoose.Types.ObjectId[] | null = null;

  if (filters.projectId) {
    const project = await getAuthorizedProject(workspaceId, filters.projectId, actor);
    authorizedProjectIds = [project._id];
  } else if (actor.role === 'MEMBER') {
    const memberProjects = await Project.find({
      workspaceId,
      memberIds: actor.id,
    })
      .select('_id')
      .lean();
    authorizedProjectIds = memberProjects.map((p) => p._id);
  }

  if (authorizedProjectIds && authorizedProjectIds.length === 0) {
    return {
      blockers: [],
      summary: { openCount: 0, criticalCount: 0, resolvedCount: 0 },
    };
  }

  const scopeQuery: Record<string, unknown> = { workspaceId };
  if (authorizedProjectIds) {
    scopeQuery.projectId = { $in: authorizedProjectIds };
  }

  const listQuery: Record<string, unknown> = { ...scopeQuery };
  const statusFilter = filters.status ?? 'OPEN';
  if (statusFilter !== 'ALL') {
    listQuery.status = statusFilter;
  }
  if (filters.severity) {
    listQuery.severity = filters.severity;
  }

  const [rows, openCount, criticalCount, resolvedCount] = await Promise.all([
    populateBlockerQuery(
      Blocker.find(listQuery).sort({ status: 1, createdAt: -1 })
    ).lean() as unknown as Promise<SerializableBlocker[]>,
    Blocker.countDocuments({ ...scopeQuery, status: 'OPEN' }),
    Blocker.countDocuments({ ...scopeQuery, status: 'OPEN', severity: 'CRITICAL' }),
    Blocker.countDocuments({ ...scopeQuery, status: 'RESOLVED' }),
  ]);

  const nowMs = Date.now();
  return {
    blockers: rows.map((row) => serializeBlocker(row, nowMs)),
    summary: { openCount, criticalCount, resolvedCount },
  };
}

export async function createBlocker(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: { reason: string; severity: BlockerSeverity }
): Promise<BlockerDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot report blockers inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  // Serialize blocker creation against concurrent task completion (DONE) inside
  // a snapshot-isolated MongoDB transaction by writing to the Task document first.
  const { created, task, txProjectMemberIds } = await runSnapshotTransaction(
    async (session) => {
      const txProject = await Project.findOne({ _id: projectId, workspaceId })
        .select('status memberIds')
        .session(session)
        .lean();

      if (!txProject) {
        throw new AppError('Project not found in this workspace.', 404, 'PROJECT_NOT_FOUND');
      }
      if (txProject.status === 'ARCHIVED') {
        throw new AppError(
          'Cannot report blockers inside an archived project. Restore the project first.',
          400,
          'PROJECT_ARCHIVED'
        );
      }

      const lockedTask = await Task.findOneAndUpdate(
        { _id: taskId, workspaceId, projectId },
        { $inc: { blockerVersion: 1 } },
        { new: true, session, timestamps: false }
      )
        .select('title assigneeId createdBy status')
        .lean();

      if (!lockedTask) {
        throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
      }
      if (lockedTask.status === 'DONE') {
        throw new AppError(
          'Cannot report a blocker on a task that is already Done. Reopen the task first.',
          409,
          'TASK_ALREADY_DONE'
        );
      }

      const [createdBlocker] = await Blocker.create(
        [
          {
            workspaceId,
            projectId,
            taskId,
            reason: input.reason,
            severity: input.severity,
            status: 'OPEN',
            reportedBy: actor.id,
            resolvedBy: null,
            resolvedAt: null,
            resolutionNote: '',
          },
        ],
        { session }
      );

      return {
        created: createdBlocker,
        task: lockedTask,
        txProjectMemberIds: txProject.memberIds,
      };
    },
    {
      busyMessage: 'Another update is in progress for this task. Please retry in a moment.',
      busyCode: 'TASK_LOCK_BUSY',
    }
  );

  const [blockerDTO, openBlockerCount, workspaceAdmins, roomUsers] = await Promise.all([
    getPopulatedBlockerDTO(created._id.toString()),
    Blocker.countDocuments({ workspaceId, projectId, taskId, status: 'OPEN' }),
    WorkspaceMember.find({ workspaceId, role: { $in: ['OWNER', 'ADMIN'] } })
      .select('userId')
      .lean(),
    getAuthorizedProjectRoomUsers(workspaceId, txProjectMemberIds),
  ]);

  const actorName = actor.name || 'Team member';
  await recordActivity({
    workspaceId,
    projectId,
    taskId,
    actorId: actor.id,
    action: 'BLOCKER_REPORTED',
    entityType: 'BLOCKER',
    entityId: created._id.toString(),
    summary: `${actorName} reported a ${input.severity} blocker on "${task.title}"`,
    metadata: {
      taskTitle: task.title,
      severity: input.severity,
      blockerStatus: 'OPEN',
    },
  });

  const candidateIds = [
    ...workspaceAdmins.map((m) => m.userId.toString()),
    task.createdBy.toString(),
    ...(task.assigneeId ? [task.assigneeId.toString()] : []),
  ];
  const authorizedRecipients = await filterAuthorizedProjectRecipients(
    workspaceId,
    txProjectMemberIds,
    candidateIds,
    actor.id
  );

  if (authorizedRecipients.length > 0) {
    await createNotifications(
      authorizedRecipients.map((recipientId) => ({
        workspaceId,
        recipientId,
        actorId: actor.id,
        type: 'BLOCKER_REPORTED',
        title: `Blocker reported on "${task.title}"`,
        message: `${actorName} (${input.severity}): ${input.reason}`.slice(0, 400),
        projectId,
        taskId,
        dedupeKey: `blocker:${created._id.toString()}:reported:${recipientId}`,
      }))
    );
  }

  emitBlockerEvent(
    'blocker:created',
    workspaceId,
    projectId,
    actor.id,
    { blocker: blockerDTO, taskId, openBlockerCount },
    roomUsers
  );

  return blockerDTO;
}

export async function updateBlocker(
  workspaceId: string,
  projectId: string,
  blockerId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: { reason?: string; severity?: BlockerSeverity }
): Promise<BlockerDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot update blockers inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(blockerId)) {
    throw new AppError('Invalid blocker ID.', 400, 'INVALID_BLOCKER_ID');
  }

  const existing = await Blocker.findOne({ _id: blockerId, workspaceId, projectId }).lean();
  if (!existing) {
    throw new AppError('Blocker not found in this project.', 404, 'BLOCKER_NOT_FOUND');
  }

  if (existing.status === 'RESOLVED') {
    throw new AppError(
      'Resolved blockers are immutable. Report a new blocker if the issue recurs.',
      409,
      'BLOCKER_ALREADY_RESOLVED'
    );
  }

  if (actor.role === 'MEMBER' && existing.reportedBy.toString() !== actor.id) {
    throw new AppError(
      'Members can only edit blockers they reported.',
      403,
      'BLOCKER_EDIT_FORBIDDEN'
    );
  }

  const updates: Record<string, unknown> = {};
  if (input.reason !== undefined) updates.reason = input.reason;
  if (input.severity !== undefined) updates.severity = input.severity;

  // Atomic check ensures a concurrent resolve cannot race with an edit.
  const updated = await Blocker.findOneAndUpdate(
    { _id: blockerId, workspaceId, projectId, status: 'OPEN' },
    { $set: updates },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(
      'Resolved blockers are immutable. Report a new blocker if the issue recurs.',
      409,
      'BLOCKER_ALREADY_RESOLVED'
    );
  }

  const taskIdStr = updated.taskId.toString();
  const [blockerDTO, openBlockerCount, roomUsers] = await Promise.all([
    getPopulatedBlockerDTO(updated._id.toString()),
    Blocker.countDocuments({ workspaceId, projectId, taskId: updated.taskId, status: 'OPEN' }),
    getAuthorizedProjectRoomUsers(workspaceId, project.memberIds),
  ]);

  await recordActivity({
    workspaceId,
    projectId,
    taskId: taskIdStr,
    actorId: actor.id,
    action: 'BLOCKER_UPDATED',
    entityType: 'BLOCKER',
    entityId: updated._id.toString(),
    summary: `${actor.name || 'Team member'} updated a blocker on "${blockerDTO.taskTitle}"`,
    metadata: {
      taskTitle: blockerDTO.taskTitle,
      severity: updated.severity,
      blockerStatus: 'OPEN',
    },
  });

  emitBlockerEvent(
    'blocker:updated',
    workspaceId,
    projectId,
    actor.id,
    { blocker: blockerDTO, taskId: taskIdStr, openBlockerCount },
    roomUsers
  );

  return blockerDTO;
}

export async function resolveBlocker(
  workspaceId: string,
  projectId: string,
  blockerId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: { resolutionNote?: string }
): Promise<BlockerDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot resolve blockers inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(blockerId)) {
    throw new AppError('Invalid blocker ID.', 400, 'INVALID_BLOCKER_ID');
  }

  const existing = await Blocker.findOne({ _id: blockerId, workspaceId, projectId }).lean();
  if (!existing) {
    throw new AppError('Blocker not found in this project.', 404, 'BLOCKER_NOT_FOUND');
  }

  const task = await Task.findOne({ _id: existing.taskId, workspaceId, projectId })
    .select('title assigneeId createdBy')
    .lean();

  if (actor.role === 'MEMBER') {
    const isReporter = existing.reportedBy.toString() === actor.id;
    const isTaskCreator = task?.createdBy.toString() === actor.id;
    const isTaskAssignee = task?.assigneeId?.toString() === actor.id;
    if (!isReporter && !isTaskCreator && !isTaskAssignee) {
      throw new AppError(
        'Members can only resolve blockers they reported or on tasks they created or are assigned to.',
        403,
        'BLOCKER_RESOLVE_FORBIDDEN'
      );
    }
  }

  if (existing.status === 'RESOLVED') {
    throw new AppError(
      'This blocker has already been resolved.',
      409,
      'BLOCKER_ALREADY_RESOLVED'
    );
  }

  // Atomic OPEN -> RESOLVED transition prevents double-resolution, double activity logs,
  // and double notifications under concurrent resolve requests.
  const resolved = await Blocker.findOneAndUpdate(
    { _id: blockerId, workspaceId, projectId, status: 'OPEN' },
    {
      $set: {
        status: 'RESOLVED',
        resolvedBy: actor.id,
        resolvedAt: new Date(),
        resolutionNote: input.resolutionNote ?? '',
      },
    },
    { new: true }
  ).lean();

  if (!resolved) {
    throw new AppError(
      'This blocker has already been resolved.',
      409,
      'BLOCKER_ALREADY_RESOLVED'
    );
  }

  const taskIdStr = resolved.taskId.toString();
  const taskTitle = task?.title ?? 'Task';
  const [blockerDTO, openBlockerCount, roomUsers] = await Promise.all([
    getPopulatedBlockerDTO(resolved._id.toString()),
    Blocker.countDocuments({ workspaceId, projectId, taskId: resolved.taskId, status: 'OPEN' }),
    getAuthorizedProjectRoomUsers(workspaceId, project.memberIds),
  ]);

  const actorName = actor.name || 'Team member';
  await recordActivity({
    workspaceId,
    projectId,
    taskId: taskIdStr,
    actorId: actor.id,
    action: 'BLOCKER_RESOLVED',
    entityType: 'BLOCKER',
    entityId: resolved._id.toString(),
    summary: `${actorName} resolved a blocker on "${taskTitle}"`,
    metadata: {
      taskTitle,
      severity: resolved.severity,
      blockerStatus: 'RESOLVED',
    },
  });

  const candidateIds = [
    existing.reportedBy.toString(),
    ...(task ? [task.createdBy.toString()] : []),
    ...(task?.assigneeId ? [task.assigneeId.toString()] : []),
  ];
  const authorizedRecipients = await filterAuthorizedProjectRecipients(
    workspaceId,
    project.memberIds,
    candidateIds,
    actor.id
  );

  if (authorizedRecipients.length > 0) {
    const noteSuffix = input.resolutionNote ? ` Note: ${input.resolutionNote}` : '';
    await createNotifications(
      authorizedRecipients.map((recipientId) => ({
        workspaceId,
        recipientId,
        actorId: actor.id,
        type: 'BLOCKER_RESOLVED',
        title: `Blocker resolved on "${taskTitle}"`,
        message: `${actorName} resolved the blocker on "${taskTitle}".${noteSuffix}`.slice(0, 400),
        projectId,
        taskId: taskIdStr,
        dedupeKey: `blocker:${resolved._id.toString()}:resolved:${recipientId}`,
      }))
    );
  }

  emitBlockerEvent(
    'blocker:resolved',
    workspaceId,
    projectId,
    actor.id,
    { blocker: blockerDTO, taskId: taskIdStr, openBlockerCount },
    roomUsers
  );

  return blockerDTO;
}
