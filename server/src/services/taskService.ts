import mongoose from 'mongoose';
import { Project } from '../models/Project';
import { Task, type TaskPriority, type TaskStatus } from '../models/Task';
import { TaskComment } from '../models/TaskComment';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitTaskCreated, emitTaskDeleted, emitTaskUpdated } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { recordActivity } from './activityService';
import {
  createNotifications,
  filterAuthorizedProjectRecipients,
  type CreateNotificationInput,
} from './notificationService';
import { getAuthorizedProject } from './workspaceService';

interface PopulatedUserRef {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  avatarColor?: string;
}

export interface TaskDTO {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assignee: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
  } | null;
  dueDate: Date | null;
  createdBy: string;
  creatorName: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

interface SerializableTask {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: PopulatedUserRef | mongoose.Types.ObjectId | null;
  dueDate: Date | null;
  createdBy: PopulatedUserRef | mongoose.Types.ObjectId;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

function serializeTask(task: SerializableTask): TaskDTO {
  const assigneeObj =
    task.assigneeId && typeof task.assigneeId === 'object' && 'name' in task.assigneeId
      ? (task.assigneeId as PopulatedUserRef)
      : null;
  const creatorObj =
    task.createdBy && typeof task.createdBy === 'object' && 'name' in task.createdBy
      ? (task.createdBy as PopulatedUserRef)
      : null;

  return {
    id: task._id.toString(),
    workspaceId: task.workspaceId.toString(),
    projectId: task.projectId.toString(),
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assigneeId: assigneeObj
      ? assigneeObj._id.toString()
      : task.assigneeId
        ? task.assigneeId.toString()
        : null,
    assignee: assigneeObj
      ? {
          id: assigneeObj._id.toString(),
          name: assigneeObj.name,
          email: assigneeObj.email,
          avatarColor: assigneeObj.avatarColor ?? '#2563EB',
        }
      : null,
    dueDate: task.dueDate,
    createdBy: creatorObj ? creatorObj._id.toString() : task.createdBy.toString(),
    creatorName: creatorObj ? creatorObj.name : 'Team member',
    position: task.position,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

async function resolveValidatedAssignee(
  workspaceId: string,
  project: { _id: mongoose.Types.ObjectId; memberIds: mongoose.Types.ObjectId[] },
  actorRole: WorkspaceRole,
  assigneeId: string | null | undefined
): Promise<mongoose.Types.ObjectId | null> {
  if (!assigneeId) return null;

  if (!mongoose.isValidObjectId(assigneeId)) {
    throw new AppError('Invalid assignee ID.', 400, 'INVALID_ASSIGNEE_ID');
  }

  const membership = await WorkspaceMember.findOne({
    workspaceId,
    userId: assigneeId,
  }).lean();
  if (!membership) {
    throw new AppError(
      'Tasks can only be assigned to members of this workspace.',
      400,
      'ASSIGNEE_NOT_IN_WORKSPACE'
    );
  }

  const isInProject = project.memberIds.some((id) => id.toString() === assigneeId);
  if (!isInProject) {
    if (actorRole === 'MEMBER') {
      throw new AppError(
        'Members can only assign tasks to people already assigned to this project.',
        403,
        'ASSIGNEE_NOT_IN_PROJECT'
      );
    }
    // OWNER/ADMIN assigning a workspace member automatically grants project access so they can see their task.
    await Project.updateOne(
      { _id: project._id, workspaceId },
      { $addToSet: { memberIds: membership.userId } }
    );
  }

  return membership.userId;
}

export interface TaskFilterOptions {
  status?: string;
  priority?: string;
  assigneeId?: string;
  search?: string;
}

export async function listProjectTasks(
  workspaceId: string,
  projectId: string,
  actor: { id: string; role: WorkspaceRole },
  filters: TaskFilterOptions = {}
): Promise<TaskDTO[]> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  const query: Record<string, unknown> = { workspaceId, projectId };

  if (filters.status && ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'].includes(filters.status)) {
    query.status = filters.status;
  }
  if (filters.priority && ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(filters.priority)) {
    query.priority = filters.priority;
  }
  if (filters.assigneeId) {
    if (filters.assigneeId === 'unassigned') {
      query.assigneeId = null;
    } else if (mongoose.isValidObjectId(filters.assigneeId)) {
      query.assigneeId = filters.assigneeId;
    } else {
      throw new AppError('Invalid assignee filter ID.', 400, 'INVALID_ASSIGNEE_ID');
    }
  }
  if (filters.search && filters.search.trim()) {
    const escaped = filters.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { title: { $regex: escaped, $options: 'i' } },
      { description: { $regex: escaped, $options: 'i' } },
    ];
  }

  const tasks = await Task.find(query)
    .populate<{ assigneeId: PopulatedUserRef | null }>('assigneeId', 'name email avatarColor')
    .populate<{ createdBy: PopulatedUserRef }>('createdBy', 'name email')
    .sort({ status: 1, position: 1, createdAt: -1 })
    .lean();

  return tasks.map((task) => serializeTask(task));
}

export async function getTaskById(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; role: WorkspaceRole }
): Promise<TaskDTO> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const task = await Task.findOne({ _id: taskId, workspaceId, projectId })
    .populate<{ assigneeId: PopulatedUserRef | null }>('assigneeId', 'name email avatarColor')
    .populate<{ createdBy: PopulatedUserRef }>('createdBy', 'name email')
    .lean();

  if (!task) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  return serializeTask(task);
}

export async function createProjectTask(
  workspaceId: string,
  projectId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: {
    title: string;
    description?: string;
    status: TaskStatus;
    priority: TaskPriority;
    assigneeId?: string | null;
    dueDate?: string | null;
  }
): Promise<TaskDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot create tasks inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  const validatedAssigneeId = await resolveValidatedAssignee(
    workspaceId,
    project,
    actor.role,
    input.assigneeId
  );

  const countInColumn = await Task.countDocuments({
    workspaceId,
    projectId,
    status: input.status,
  });

  const created = await Task.create({
    workspaceId,
    projectId,
    title: input.title,
    description: input.description ?? '',
    status: input.status,
    priority: input.priority,
    assigneeId: validatedAssigneeId,
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
    createdBy: actor.id,
    position: countInColumn,
  });

  const actorName = actor.name || 'Team member';
  await recordActivity({
    workspaceId,
    projectId,
    taskId: created._id.toString(),
    actorId: actor.id,
    action: 'TASK_CREATED',
    entityType: 'TASK',
    entityId: created._id.toString(),
    summary: `${actorName} created task "${created.title}"`,
    metadata: { status: created.status, priority: created.priority },
  });

  if (validatedAssigneeId && validatedAssigneeId.toString() !== actor.id) {
    const recipientId = validatedAssigneeId.toString();
    await createNotifications([
      {
        workspaceId,
        recipientId,
        actorId: actor.id,
        type: 'TASK_ASSIGNED',
        title: `Assigned to "${created.title}"`,
        message: `${actorName} assigned this task to you in ${project.name}.`,
        projectId,
        taskId: created._id.toString(),
        dedupeKey: `task:${created._id.toString()}:assigned:${recipientId}:${created.createdAt.getTime()}`,
      },
    ]);
  }

  const taskDTO = await getTaskById(workspaceId, projectId, created._id.toString(), actor);
  emitTaskCreated(workspaceId, projectId, actor.id, taskDTO);
  return taskDTO;
}

export async function updateProjectTask(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: {
    title?: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    assigneeId?: string | null;
    dueDate?: string | null;
    position?: number;
  }
): Promise<TaskDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const task = await Task.findOne({ _id: taskId, workspaceId, projectId });
  if (!task) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot edit tasks inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  // MEMBER can update tasks they created or are assigned to; OWNER/ADMIN can update any task.
  if (actor.role === 'MEMBER') {
    const isCreator = task.createdBy.toString() === actor.id;
    const isAssignee = task.assigneeId?.toString() === actor.id;
    if (!isCreator && !isAssignee) {
      throw new AppError(
        'Members can only edit tasks they created or are assigned to.',
        403,
        'TASK_EDIT_FORBIDDEN'
      );
    }
  }

  const prevStatus = task.status;
  const prevAssigneeId = task.assigneeId ? task.assigneeId.toString() : null;
  const prevPriority = task.priority;
  const prevTitle = task.title;
  const prevDueMs = task.dueDate ? task.dueDate.getTime() : null;

  if (input.title !== undefined) task.title = input.title;
  if (input.description !== undefined) task.description = input.description;
  if (input.status !== undefined) task.status = input.status;
  if (input.priority !== undefined) task.priority = input.priority;
  if (input.position !== undefined) task.position = input.position;
  if (input.dueDate !== undefined) task.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  if (input.assigneeId !== undefined) {
    task.assigneeId = await resolveValidatedAssignee(
      workspaceId,
      project,
      actor.role,
      input.assigneeId
    );
  }

  await task.save();

  const nextAssigneeId = task.assigneeId ? task.assigneeId.toString() : null;
  const nextDueMs = task.dueDate ? task.dueDate.getTime() : null;
  const statusChanged = task.status !== prevStatus;
  const assigneeChanged = nextAssigneeId !== prevAssigneeId;
  const metadataChanged =
    task.priority !== prevPriority || task.title !== prevTitle || nextDueMs !== prevDueMs;
  const actorName = actor.name || 'Team member';
  const versionStamp = task.updatedAt.getTime();

  if (statusChanged) {
    await recordActivity({
      workspaceId,
      projectId,
      taskId: task._id.toString(),
      actorId: actor.id,
      action: 'TASK_STATUS_CHANGED',
      entityType: 'TASK',
      entityId: task._id.toString(),
      summary: `${actorName} moved "${task.title}" from ${prevStatus} to ${task.status}`,
      metadata: { fromStatus: prevStatus, toStatus: task.status, taskTitle: task.title },
    });
  } else if (assigneeChanged) {
    await recordActivity({
      workspaceId,
      projectId,
      taskId: task._id.toString(),
      actorId: actor.id,
      action: 'TASK_ASSIGNED',
      entityType: 'TASK',
      entityId: task._id.toString(),
      summary: nextAssigneeId
        ? `${actorName} reassigned "${task.title}"`
        : `${actorName} unassigned "${task.title}"`,
      metadata: { taskTitle: task.title },
    });
  } else if (metadataChanged || input.description !== undefined) {
    await recordActivity({
      workspaceId,
      projectId,
      taskId: task._id.toString(),
      actorId: actor.id,
      action: 'TASK_UPDATED',
      entityType: 'TASK',
      entityId: task._id.toString(),
      summary: `${actorName} updated task "${task.title}"`,
      metadata: { taskTitle: task.title, priority: task.priority },
    });
  }

  const notifInputs: CreateNotificationInput[] = [];
  const candidateRecipients: string[] = [];
  if (assigneeChanged && nextAssigneeId) candidateRecipients.push(nextAssigneeId);
  if (statusChanged || metadataChanged) {
    if (nextAssigneeId) candidateRecipients.push(nextAssigneeId);
    candidateRecipients.push(task.createdBy.toString());
  }

  if (candidateRecipients.length > 0) {
    const projectMemberIds = nextAssigneeId
      ? [...project.memberIds, new mongoose.Types.ObjectId(nextAssigneeId)]
      : project.memberIds;
    const authorizedRecipients = await filterAuthorizedProjectRecipients(
      workspaceId,
      projectMemberIds,
      candidateRecipients,
      actor.id
    );
    const authorizedSet = new Set(authorizedRecipients);

    if (assigneeChanged && nextAssigneeId && authorizedSet.has(nextAssigneeId)) {
      notifInputs.push({
        workspaceId,
        recipientId: nextAssigneeId,
        actorId: actor.id,
        type: 'TASK_ASSIGNED',
        title: `Assigned to "${task.title}"`,
        message: `${actorName} assigned this task to you in ${project.name}.`,
        projectId,
        taskId: task._id.toString(),
        dedupeKey: `task:${task._id.toString()}:event:${versionStamp}:recipient:${nextAssigneeId}`,
      });
    }

    if (statusChanged || metadataChanged) {
      const updateMsg = statusChanged
        ? `${actorName} moved "${task.title}" from ${prevStatus} to ${task.status}.`
        : `${actorName} updated "${task.title}" in ${project.name}.`;
      for (const uid of authorizedSet) {
        if (uid === nextAssigneeId && assigneeChanged) continue;
        notifInputs.push({
          workspaceId,
          recipientId: uid,
          actorId: actor.id,
          type: 'TASK_UPDATED',
          title: `Task updated: "${task.title}"`,
          message: updateMsg,
          projectId,
          taskId: task._id.toString(),
          dedupeKey: `task:${task._id.toString()}:event:${versionStamp}:recipient:${uid}`,
        });
      }
    }

    await createNotifications(notifInputs);
  }

  const updatedTaskDTO = await getTaskById(workspaceId, projectId, task._id.toString(), actor);
  emitTaskUpdated(workspaceId, projectId, actor.id, updatedTaskDTO);
  return updatedTaskDTO;
}

export async function deleteProjectTask(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; name?: string; role: WorkspaceRole }
): Promise<void> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const task = await Task.findOne({ _id: taskId, workspaceId, projectId });
  if (!task) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot delete tasks inside an archived project.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (actor.role === 'MEMBER' && task.createdBy.toString() !== actor.id) {
    throw new AppError(
      'Members can only delete tasks they created.',
      403,
      'TASK_DELETE_FORBIDDEN'
    );
  }

  await Task.deleteOne({ _id: task._id });
  await TaskComment.deleteMany({ workspaceId, projectId, taskId: task._id });

  await recordActivity({
    workspaceId,
    projectId,
    taskId: task._id.toString(),
    actorId: actor.id,
    action: 'TASK_DELETED',
    entityType: 'TASK',
    entityId: task._id.toString(),
    summary: `${actor.name || 'Team member'} deleted task "${task.title}"`,
    metadata: { taskTitle: task.title },
  });

  emitTaskDeleted(workspaceId, projectId, actor.id, task._id.toString());
}
