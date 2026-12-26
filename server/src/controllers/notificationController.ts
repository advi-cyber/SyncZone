import type { Request, Response } from 'express';
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getNotifications = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const query = (req.validatedQuery ?? {}) as {
    workspaceId?: string;
    unreadOnly?: boolean;
    limit?: number;
    before?: string;
  };
  const result = await listUserNotifications(req.user.id, query);
  sendSuccess(res, result);
});

export const readNotification = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await markNotificationRead(
    req.user.id,
    paramString(req.params.notificationId)
  );
  sendSuccess(res, result, 200, 'Notification marked as read.');
});

export const readAllNotifications = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await markAllNotificationsRead(req.user.id, req.body?.workspaceId);
  sendSuccess(res, result, 200, 'All notifications marked as read.');
});
