import type { Request, Response } from 'express';
import {
  applyWorkloadReassignment,
  getWorkloadOverview,
} from '../services/workloadService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const getWorkload = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }

  const projectId = req.query.projectId as string | undefined;
  const overview = await getWorkloadOverview(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, role: req.workspaceMembership.role },
    { projectId }
  );
  sendSuccess(res, overview);
});

export const reassignTask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }

  const task = await applyWorkloadReassignment(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { task }, 200, 'Task reassigned.');
});
