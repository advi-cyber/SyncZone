import type { Request, Response } from 'express';
import {
  createTaskComment,
  deleteTaskComment,
  listTaskComments,
} from '../services/commentService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getComments = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const comments = await listTaskComments(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { comments });
});

export const addComment = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const comment = await createTaskComment(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { comment }, 201, 'Comment added.');
});

export const removeComment = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  await deleteTaskComment(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    paramString(req.params.taskId),
    paramString(req.params.commentId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { deleted: true }, 200, 'Comment deleted.');
});
