import { Router } from 'express';
import * as activityController from '../controllers/activityController';
import * as billingController from '../controllers/billingController';
import * as blockerController from '../controllers/blockerController';
import * as commentController from '../controllers/commentController';
import * as dependencyController from '../controllers/dependencyController';
import * as m5Controller from '../controllers/m5Controller';
import * as memberController from '../controllers/memberController';
import * as standupController from '../controllers/standupController';
import * as taskController from '../controllers/taskController';
import * as workloadController from '../controllers/workloadController';
import * as workspaceController from '../controllers/workspaceController';
import { requireAuth } from '../middleware/auth';
import { requireWorkspaceMember } from '../middleware/requireWorkspaceMember';
import { validateBody, validateQuery } from '../middleware/validateRequest';
import { requireEntitlement } from '../services/entitlementService';
import {
  cancelSubscriptionSchema,
  createCheckoutSchema,
  demoPlanChangeSchema,
  downgradePlanSchema,
  verifyRazorpayPaymentSchema,
} from '../validators/billingValidators';
import {
  createBlockerSchema,
  projectBlockersQuerySchema,
  resolveBlockerSchema,
  updateBlockerSchema,
  workspaceBlockersQuerySchema,
} from '../validators/blockerValidators';
import { activityQuerySchema, createCommentSchema } from '../validators/collabValidators';
import { addDependencySchema } from '../validators/dependencyValidators';
import {
  createDecisionSchema,
  decisionQuerySchema,
  riskNotifySchema,
  riskQuerySchema,
  updateDecisionSchema,
} from '../validators/m5Validators';
import {
  createStandupSchema,
  standupDateQuerySchema,
  standupHistoryQuerySchema,
  updateStandupSchema,
} from '../validators/standupValidators';
import { createTaskSchema, updateTaskSchema } from '../validators/taskValidators';
import { reassignTaskSchema, workloadQuerySchema } from '../validators/workloadValidators';
import {
  archiveProjectSchema,
  createInvitationSchema,
  createProjectSchema,
  createWorkspaceSchema,
  switchWorkspaceSchema,
  updateMemberRoleSchema,
  updateProjectSchema,
  updateWorkspaceSchema,
} from '../validators/workspaceValidators';

const router = Router();

router.use(requireAuth);

// Workspace management
router.get('/', workspaceController.listWorkspaces);
router.post('/', validateBody(createWorkspaceSchema), workspaceController.createNewWorkspace);
router.patch('/active', validateBody(switchWorkspaceSchema), workspaceController.setActiveWorkspace);
router.patch(
  '/:workspaceId',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(updateWorkspaceSchema),
  workspaceController.updateWorkspace
);

// Workspace members & roles
router.get('/:workspaceId/members', requireWorkspaceMember(), memberController.getMembers);
router.patch(
  '/:workspaceId/members/:memberId/role',
  requireWorkspaceMember(['OWNER']),
  validateBody(updateMemberRoleSchema),
  memberController.updateMemberRole
);
router.delete(
  '/:workspaceId/members/:memberId',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  memberController.removeMember
);

// Workspace invitations
router.get(
  '/:workspaceId/invitations',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  memberController.getInvitations
);
router.post(
  '/:workspaceId/invitations',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(createInvitationSchema),
  memberController.createInvitation
);
router.delete(
  '/:workspaceId/invitations/:invitationId',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  memberController.revokeInvitation
);

// Projects
router.get('/:workspaceId/projects', requireWorkspaceMember(), workspaceController.getProjects);
router.post(
  '/:workspaceId/projects',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(createProjectSchema),
  workspaceController.createProject
);
router.get(
  '/:workspaceId/projects/:projectId',
  requireWorkspaceMember(),
  workspaceController.getProjectDetail
);
router.patch(
  '/:workspaceId/projects/:projectId',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(updateProjectSchema),
  workspaceController.updateProject
);
router.patch(
  '/:workspaceId/projects/:projectId/archive',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(archiveProjectSchema),
  workspaceController.archiveProject
);

// Tasks (scoped strictly to workspace + authorized project)
router.get(
  '/:workspaceId/projects/:projectId/tasks',
  requireWorkspaceMember(),
  taskController.listTasks
);
router.post(
  '/:workspaceId/projects/:projectId/tasks',
  requireWorkspaceMember(),
  validateBody(createTaskSchema),
  taskController.createTask
);
router.get(
  '/:workspaceId/projects/:projectId/tasks/:taskId',
  requireWorkspaceMember(),
  taskController.getTask
);
router.patch(
  '/:workspaceId/projects/:projectId/tasks/:taskId',
  requireWorkspaceMember(),
  validateBody(updateTaskSchema),
  taskController.updateTask
);
router.delete(
  '/:workspaceId/projects/:projectId/tasks/:taskId',
  requireWorkspaceMember(),
  taskController.deleteTask
);

// Task comments (scoped strictly to workspace + authorized project + task)
router.get(
  '/:workspaceId/projects/:projectId/tasks/:taskId/comments',
  requireWorkspaceMember(),
  commentController.getComments
);
router.post(
  '/:workspaceId/projects/:projectId/tasks/:taskId/comments',
  requireWorkspaceMember(),
  validateBody(createCommentSchema),
  commentController.addComment
);
router.delete(
  '/:workspaceId/projects/:projectId/tasks/:taskId/comments/:commentId',
  requireWorkspaceMember(),
  commentController.removeComment
);

// Task dependencies (same-workspace, same-project, cycle-safe)
router.get(
  '/:workspaceId/projects/:projectId/tasks/:taskId/dependencies',
  requireWorkspaceMember(),
  dependencyController.listDependencies
);
router.post(
  '/:workspaceId/projects/:projectId/tasks/:taskId/dependencies',
  requireWorkspaceMember(),
  validateBody(addDependencySchema),
  dependencyController.createDependency
);
router.delete(
  '/:workspaceId/projects/:projectId/tasks/:taskId/dependencies/:dependsOnTaskId',
  requireWorkspaceMember(),
  dependencyController.deleteDependency
);

// Blockers (manual impediments, separate from structural task dependencies)
router.get(
  '/:workspaceId/blockers',
  requireWorkspaceMember(),
  validateQuery(workspaceBlockersQuerySchema),
  blockerController.getWorkspaceBlockers
);
router.get(
  '/:workspaceId/projects/:projectId/blockers',
  requireWorkspaceMember(),
  validateQuery(projectBlockersQuerySchema),
  blockerController.getProjectBlockers
);
router.get(
  '/:workspaceId/projects/:projectId/tasks/:taskId/blockers',
  requireWorkspaceMember(),
  blockerController.getTaskBlockers
);
router.post(
  '/:workspaceId/projects/:projectId/tasks/:taskId/blockers',
  requireWorkspaceMember(),
  validateBody(createBlockerSchema),
  blockerController.reportBlocker
);
router.patch(
  '/:workspaceId/projects/:projectId/blockers/:blockerId',
  requireWorkspaceMember(),
  validateBody(updateBlockerSchema),
  blockerController.editBlocker
);
router.patch(
  '/:workspaceId/projects/:projectId/blockers/:blockerId/resolve',
  requireWorkspaceMember(),
  validateBody(resolveBlockerSchema),
  blockerController.resolveTaskBlocker
);

// Smart Workload Balancer (rule-based, permission-scoped, explicit confirmation)
router.get(
  '/:workspaceId/workload',
  requireWorkspaceMember(),
  validateQuery(workloadQuerySchema),
  workloadController.getWorkload
);
router.post(
  '/:workspaceId/workload/reassign',
  requireWorkspaceMember(),
  validateBody(reassignTaskSchema),
  workloadController.reassignTask
);

// Async Daily Standups (timezone-aware, one entry per user per local day)
router.get(
  '/:workspaceId/standups/history',
  requireWorkspaceMember(),
  validateQuery(standupHistoryQuerySchema),
  standupController.listStandupHistory
);
router.get(
  '/:workspaceId/standups',
  requireWorkspaceMember(),
  validateQuery(standupDateQuerySchema),
  standupController.listStandups
);
router.post(
  '/:workspaceId/standups',
  requireWorkspaceMember(),
  validateBody(createStandupSchema),
  standupController.createStandup
);
router.patch(
  '/:workspaceId/standups/:standupId',
  requireWorkspaceMember(),
  validateBody(updateStandupSchema),
  standupController.editStandup
);

// Team Decision Log (with immutable revision history & optimistic versioning)
router.get(
  '/:workspaceId/decisions',
  requireWorkspaceMember(),
  validateQuery(decisionQuerySchema),
  m5Controller.getDecisions
);
router.get(
  '/:workspaceId/decisions/:decisionId',
  requireWorkspaceMember(),
  m5Controller.getDecisionDetail
);
router.post(
  '/:workspaceId/decisions',
  requireWorkspaceMember(),
  validateBody(createDecisionSchema),
  m5Controller.postDecision
);
router.patch(
  '/:workspaceId/decisions/:decisionId',
  requireWorkspaceMember(),
  validateBody(updateDecisionSchema),
  m5Controller.patchDecision
);

// Deadline Risk Detection (deterministic, workspace-timezone-aware, idempotent alerts)
router.get(
  '/:workspaceId/risks',
  requireWorkspaceMember(),
  validateQuery(riskQuerySchema),
  m5Controller.listRisks
);
router.post(
  '/:workspaceId/risks/notify',
  requireWorkspaceMember(),
  validateBody(riskNotifySchema),
  m5Controller.notifyRisks
);

// Billing, subscriptions & entitlements (mutations strictly OWNER-only)
router.get(
  '/:workspaceId/billing',
  requireWorkspaceMember(),
  billingController.getBilling
);
router.get(
  '/:workspaceId/billing/entitlements',
  requireWorkspaceMember(),
  billingController.getEntitlements
);
router.post(
  '/:workspaceId/billing/checkout',
  requireWorkspaceMember(['OWNER']),
  validateBody(createCheckoutSchema),
  billingController.postCheckout
);
router.post(
  '/:workspaceId/billing/demo-change',
  requireWorkspaceMember(['OWNER']),
  validateBody(demoPlanChangeSchema),
  billingController.postDemoChange
);
router.post(
  '/:workspaceId/billing/verify',
  requireWorkspaceMember(['OWNER']),
  validateBody(verifyRazorpayPaymentSchema),
  billingController.postVerifyPayment
);
router.post(
  '/:workspaceId/billing/cancel',
  requireWorkspaceMember(['OWNER']),
  validateBody(cancelSubscriptionSchema),
  billingController.postCancel
);
router.post(
  '/:workspaceId/billing/reactivate',
  requireWorkspaceMember(['OWNER']),
  billingController.postReactivate
);
router.post(
  '/:workspaceId/billing/downgrade',
  requireWorkspaceMember(['OWNER']),
  validateBody(downgradePlanSchema),
  billingController.postDowngrade
);

// Entitlement-gated exports (strictly enforced server-side)
router.get(
  '/:workspaceId/workload/insights-export',
  requireWorkspaceMember(),
  requireEntitlement('advancedAnalyticsExport'),
  billingController.getWorkloadExport
);
router.get(
  '/:workspaceId/standups/export',
  requireWorkspaceMember(),
  requireEntitlement('customRetentionHistory'),
  billingController.getStandupExport
);
router.get(
  '/:workspaceId/billing/audit-export',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  requireEntitlement('auditExport'),
  billingController.getAuditExport
);

// Project activity feed (read-only / immutable via API)
router.get(
  '/:workspaceId/projects/:projectId/activity',
  requireWorkspaceMember(),
  validateQuery(activityQuerySchema),
  activityController.getProjectActivity
);

export default router;
