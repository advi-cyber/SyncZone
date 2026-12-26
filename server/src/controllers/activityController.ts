import type { Request, Response } from 'express';
import { listProjectActivity } from '../services/activityService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getProjectActivity = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const query = (req.validatedQuery ?? {}) as {
    limit?: number;
    before?: string;
  };
  const result = await listProjectActivity(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { id: req.user.id, role: req.workspaceMembership.role },
    query
  );
  sendSuccess(res, result);
});
