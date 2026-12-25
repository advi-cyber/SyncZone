import type { Request, Response } from 'express';
import {
  createWorkspace,
  createWorkspaceProject,
  listUserWorkspaces,
  listWorkspaceProjects,
  switchActiveWorkspace,
  updateWorkspaceDetails,
} from '../services/workspaceService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const listWorkspaces = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const workspaces = await listUserWorkspaces(req.user.id);
  sendSuccess(res, { workspaces });
});

export const createNewWorkspace = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const workspace = await createWorkspace(req.user.id, req.body);
  sendSuccess(res, { workspace }, 201, 'Workspace created successfully.');
});

export const updateWorkspace = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const workspace = await updateWorkspaceDetails(req.workspaceMembership.workspaceId, req.body);
  sendSuccess(res, { workspace }, 200, 'Workspace updated successfully.');
});

export const setActiveWorkspace = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await switchActiveWorkspace(req.user.id, req.body.workspaceId);
  sendSuccess(res, result, 200, 'Active workspace updated.');
});

export const getProjects = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const projects = await listWorkspaceProjects(req.workspaceMembership.workspaceId);
  sendSuccess(res, { projects });
});

export const createProject = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const project = await createWorkspaceProject(
    req.workspaceMembership.workspaceId,
    req.user.id,
    req.body
  );
  sendSuccess(res, { project }, 201, 'Project created successfully.');
});
