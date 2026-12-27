import type { Request, Response } from 'express';
import {
  cancelWorkspaceSubscription,
  confirmDemoPlanChange,
  createCheckoutIntent,
  downgradeWorkspacePlan,
  exportStandupHistory,
  exportWorkloadInsights,
  exportWorkspaceAuditLog,
  getBillingOverview,
  processRazorpayWebhook,
  reactivateWorkspaceSubscription,
  verifyRazorpayPayment,
} from '../services/billingService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export const getBilling = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await getBillingOverview(
    req.workspaceMembership.workspaceId,
    req.workspaceMembership.role
  );
  sendSuccess(res, { billing });
});

export const getEntitlements = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await getBillingOverview(
    req.workspaceMembership.workspaceId,
    req.workspaceMembership.role
  );
  sendSuccess(res, {
    plan: billing.subscription.plan,
    effectivePlan: billing.subscription.effectivePlan,
    status: billing.subscription.effectiveStatus,
    entitlements: billing.entitlements,
    usage: billing.usage,
  });
});

export const postCheckout = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const checkout = await createCheckoutIntent(
    req.workspaceMembership.workspaceId,
    req.user.id,
    req.body
  );
  sendSuccess(res, { checkout }, 201, 'Checkout intent created.');
});

export const postDemoChange = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await confirmDemoPlanChange(
    req.workspaceMembership.workspaceId,
    req.user.id,
    { plan: req.body.plan, billingCycle: req.body.billingCycle }
  );
  sendSuccess(res, { billing }, 200, 'Demo plan change applied (no real charge).');
});

export const postVerifyPayment = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await verifyRazorpayPayment(
    req.workspaceMembership.workspaceId,
    req.user.id,
    req.body
  );
  sendSuccess(res, { billing }, 200, 'Payment verified and subscription updated.');
});

export const postCancel = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await cancelWorkspaceSubscription(
    req.workspaceMembership.workspaceId,
    req.user.id,
    req.body
  );
  sendSuccess(res, { billing }, 200, 'Subscription canceled.');
});

export const postReactivate = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await reactivateWorkspaceSubscription(
    req.workspaceMembership.workspaceId,
    req.user.id
  );
  sendSuccess(res, { billing }, 200, 'Subscription reactivated.');
});

export const postDowngrade = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const billing = await downgradeWorkspacePlan(
    req.workspaceMembership.workspaceId,
    req.user.id,
    req.body
  );
  sendSuccess(res, { billing }, 200, 'Plan downgraded.');
});

export const getWorkloadExport = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const projectId =
    typeof req.query.projectId === 'string' && req.query.projectId.trim()
      ? req.query.projectId.trim()
      : undefined;
  const exportData = await exportWorkloadInsights(
    req.workspaceMembership.workspaceId,
    { id: req.user.id, role: req.workspaceMembership.role },
    projectId
  );
  sendSuccess(res, { export: exportData });
});

export const getStandupExport = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const exportData = await exportStandupHistory(req.workspaceMembership.workspaceId);
  sendSuccess(res, { export: exportData });
});

export const getAuditExport = asyncHandler(async (req: Request, res: Response) => {
  if (!req.workspaceMembership) {
    throw new AppError('Workspace authorization required.', 403, 'WORKSPACE_FORBIDDEN');
  }
  const exportData = await exportWorkspaceAuditLog(req.workspaceMembership.workspaceId);
  sendSuccess(res, { export: exportData });
});

export const handleRazorpayWebhook = asyncHandler(async (req: Request, res: Response) => {
  const signature = req.get('x-razorpay-signature') ?? '';
  const eventId = req.get('x-razorpay-event-id') ?? undefined;
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;

  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    throw new AppError(
      'Raw request body is unavailable for webhook signature verification.',
      400,
      'MISSING_RAW_BODY'
    );
  }

  const result = await processRazorpayWebhook(rawBody, signature, eventId);
  sendSuccess(res, result, 200, result.duplicate ? 'Duplicate webhook ignored.' : 'Webhook processed.');
});
