import type { Request, Response } from 'express';
import {
  createDecision,
  getDecisionById,
  listDecisions,
  updateDecision,
} from '../services/decisionService';
import { getDeadlineRisks, sendDeadlineRiskAlerts, type RiskLevel } from '../services/riskService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

function paramString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export const getDecisions = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const decisions = await listDecisions(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, role: req.workspaceMembership.role },
    {
      search: req.query.search as string | undefined,
      projectId: req.query.projectId as string | undefined,
      status: req.query.status as 'ACTIVE' | 'SUPERSEDED' | 'ALL' | undefined,
    }
  );
  sendSuccess(res, { decisions });
});

export const getDecisionDetail = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const decision = await getDecisionById(
    req.workspaceMembership.workspaceId,
    paramString(req.params.decisionId),
    { id: req.user.id, role: req.workspaceMembership.role }
  );
  sendSuccess(res, { decision });
});

export const postDecision = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const decision = await createDecision(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { decision }, 201, 'Decision recorded.');
});

export const patchDecision = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const decision = await updateDecision(
    req.workspaceMembership.workspaceId,
    paramString(req.params.decisionId),
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    req.body
  );
  sendSuccess(res, { decision }, 200, 'Decision updated.');
});

export const listRisks = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const overview = await getDeadlineRisks(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, role: req.workspaceMembership.role },
    {
      projectId: req.query.projectId as string | undefined,
      level: req.query.level as RiskLevel | undefined,
    }
  );
  sendSuccess(res, overview);
});

export const notifyRisks = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const result = await sendDeadlineRiskAlerts(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, name: req.user.name, role: req.workspaceMembership.role },
    { projectId: req.body.projectId }
  );
  sendSuccess(
    res,
    result,
    200,
    result.alertedCount > 0
      ? `Sent ${result.alertedCount} new deadline risk alert${result.alertedCount === 1 ? '' : 's'}.`
      : 'No new alerts to send (all active risks already notified today).'
  );
});
