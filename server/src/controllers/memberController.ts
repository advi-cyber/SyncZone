import type { Request, Response } from 'express';
import {
  acceptWorkspaceInvitation,
  createWorkspaceInvitation,
  listWorkspaceInvitations,
  listWorkspaceMembers,
  previewInvitation,
  removeWorkspaceMember,
  revokeWorkspaceInvitation,
  updateWorkspaceMemberRole,
} from '../services/memberService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getMembers = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const members = await listWorkspaceMembers(req.workspaceMembership.workspaceId);
  sendSuccess(res, { members });
});

export const updateMemberRole = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const member = await updateWorkspaceMemberRole(
    req.workspaceMembership.workspaceId,
    paramString(req.params.memberId),
    req.body.role,
    req.workspaceMembership.role
  );
  sendSuccess(res, { member }, 200, 'Member role updated successfully.');
});

export const removeMember = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  await removeWorkspaceMember(
    req.workspaceMembership.workspaceId,
    paramString(req.params.memberId),
    req.workspaceMembership.role
  );
  sendSuccess(res, { removed: true }, 200, 'Member removed from workspace.');
});

export const getInvitations = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const invitations = await listWorkspaceInvitations(req.workspaceMembership.workspaceId);
  sendSuccess(res, { invitations });
});

export const createInvitation = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await createWorkspaceInvitation(
    req.workspaceMembership.workspaceId,
    {
      id: req.user.id,
      name: req.user.name,
      role: req.workspaceMembership.role,
    },
    req.body
  );
  sendSuccess(res, result, 201, 'Invitation created.');
});

export const revokeInvitation = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  await revokeWorkspaceInvitation(
    req.workspaceMembership.workspaceId,
    paramString(req.params.invitationId),
    req.workspaceMembership.role
  );
  sendSuccess(res, { revoked: true }, 200, 'Invitation revoked.');
});

export const getInvitationPreview = asyncHandler(async (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const invitation = await previewInvitation(token);
  sendSuccess(res, { invitation });
});

export const acceptInvitation = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await acceptWorkspaceInvitation(req.body.token, {
    id: req.user.id,
    email: req.user.email,
  });
  sendSuccess(res, result, 200, `You have joined ${result.workspaceName}.`);
});
