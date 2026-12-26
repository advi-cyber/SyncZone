import type { Request, Response } from 'express';
import {
  createWorkspace,
  createWorkspaceProject,
  getWorkspaceProjectDetail,
  listUserWorkspaces,
  listWorkspaceProjects,
  switchActiveWorkspace,
  updateWorkspaceDetails,
  updateWorkspaceProject,
} from '../services/workspaceService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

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
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const projects = await listWorkspaceProjects(req.workspaceMembership.workspaceId, {
    id: req.user.id,
    role: req.workspaceMembership.role,
  });
  sendSuccess(res, { projects });
});

export const getProjectDetail = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const result = await getWorkspaceProjectDetail(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, result);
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

export const updateProject = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const project = await updateWorkspaceProject(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    req.body,
    { id: req.user.id, name: req.user.name }
  );
  sendSuccess(res, { project }, 200, 'Project updated successfully.');
});

export const archiveProject = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const nextStatus = req.body.archived ? 'ARCHIVED' : 'ACTIVE';
  const project = await updateWorkspaceProject(
    req.workspaceMembership.workspaceId,
    paramString(req.params.projectId),
    { status: nextStatus },
    { id: req.user.id, name: req.user.name }
  );
  sendSuccess(
    res,
    { project },
    200,
    nextStatus === 'ARCHIVED' ? 'Project archived.' : 'Project restored to active.'
  );
});
