import type { Request, Response } from 'express';
import {
  addTaskDependency,
  getTaskDependencies,
  removeTaskDependency,
} from '../services/dependencyService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const listDependencies = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await getTaskDependencies(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, result);
});

export const createDependency = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await addTaskDependency(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    req.body.dependsOnTaskId,
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role }
  );
  sendSuccess(res, result, 201, 'Dependency added.');
});

export const deleteDependency = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await removeTaskDependency(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    paramString(req.params.dependsOnTaskId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role }
  );
  sendSuccess(res, result, 200, 'Dependency removed.');
});
