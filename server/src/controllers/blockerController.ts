import type { Request, Response } from 'express';
import type { BlockerSeverity } from '../models/Blocker';
import {
  createBlocker,
  listProjectBlockers,
  listTaskBlockers,
  listWorkspaceBlockers,
  resolveBlocker,
  updateBlocker,
} from '../services/blockerService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getWorkspaceBlockers = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const status = req.query.status as 'OPEN' | 'RESOLVED' | 'ALL' | undefined;
  const severity = req.query.severity as BlockerSeverity | undefined;
  const projectId = req.query.projectId as string | undefined;

  const result = await listWorkspaceBlockers(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, role: req.workspaceMembership.role },
    { status, severity, projectId }
  );
  sendSuccess(res, result);
});

export const getProjectBlockers = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const status = req.query.status as 'OPEN' | 'RESOLVED' | 'ALL' | undefined;
  const severity = req.query.severity as BlockerSeverity | undefined;
  const taskId = req.query.taskId as string | undefined;

  const blockers = await listProjectBlockers(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { id: req.user.id, role: req.workspaceMembership.role },
    { status, severity, taskId }
  );
  sendSuccess(res, { blockers });
});

export const getTaskBlockers = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const blockers = await listTaskBlockers(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { blockers });
});

export const reportBlocker = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const blocker = await createBlocker(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { blocker }, 201, 'Blocker reported.');
});

export const editBlocker = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const blocker = await updateBlocker(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.blockerId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { blocker }, 200, 'Blocker updated.');
});

export const resolveTaskBlocker = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const blocker = await resolveBlocker(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.blockerId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { blocker }, 200, 'Blocker resolved.');
});
