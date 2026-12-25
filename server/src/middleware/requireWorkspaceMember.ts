import mongoose from 'mongoose';
import type { NextFunction, Request, Response } from 'express';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { AppError } from '../utils/AppError';

export function requireWorkspaceMember(allowedRoles?: WorkspaceRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
      }

      const rawWorkspaceId = req.params.workspaceId;
      const workspaceId = Array.isArray(rawWorkspaceId) ? rawWorkspaceId[0] : rawWorkspaceId;
      if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
        throw new AppError('Invalid workspace ID.', 400, 'INVALID_WORKSPACE_ID');
      }

      const membership = await WorkspaceMember.findOne({
        workspaceId,
        userId: req.user.id,
      }).lean();

      if (!membership) {
        throw new AppError(
          'You do not have access to this workspace.',
          403,
          'WORKSPACE_FORBIDDEN'
        );
      }

      if (allowedRoles && !allowedRoles.includes(membership.role)) {
        throw new AppError(
          'You do not have permission to perform this action.',
          403,
          'INSUFFICIENT_ROLE'
        );
      }

      req.workspaceMembership = {
        workspaceId: membership.workspaceId.toString(),
        role: membership.role,
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}
