import type { Request, Response } from 'express';
import {
  createProjectTask,
  deleteProjectTask,
  getTaskById,
  listProjectTasks,
  updateProjectTask,
} from '../services/taskService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const listTasks = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const tasks = await listProjectTasks(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { id: req.user.id, role: req.workspaceMembership.role },
    {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      priority: typeof req.query.priority === 'string' ? req.query.priority : undefined,
      assigneeId: typeof req.query.assigneeId === 'string' ? req.query.assigneeId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    }
  );
  sendSuccess(res, { tasks });
});

export const getTask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const task = await getTaskById(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { task });
});

export const createTask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const task = await createProjectTask(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { task }, 201, 'Task created successfully.');
});

export const updateTask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const task = await updateProjectTask(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { task }, 200, 'Task updated successfully.');
});

export const deleteTask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  await deleteProjectTask(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { deleted: true }, 200, 'Task deleted successfully.');
});
