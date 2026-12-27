import type { Request, Response } from 'express';
import {
  getStandupHistory,
  getStandupsForDate,
  submitDailyStandup,
  updateDailyStandup,
} from '../services/standupService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const listStandups = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const date = req.query.date as string | undefined;
  const result = await getStandupsForDate(
    req.workspaceMembership.workspaceId,
    req.user.id,
    date
  );
  sendSuccess(res, result);
});

export const listStandupHistory = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const limit = req.query.limit ? Number(req.query.limit) : 7;
  const before = req.query.before as string | undefined;
  const result = await getStandupHistory(req.workspaceMembership.workspaceId, { limit, before });
  sendSuccess(res, result);
});

export const createStandup = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const entry = await submitDailyStandup(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { entry }, 201, 'Standup submitted.');
});

export const editStandup = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const entry = await updateDailyStandup(
    req.workspaceMembership.workspaceId,
    paramString(req.params.standupId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { entry }, 200, 'Standup updated.');
});
