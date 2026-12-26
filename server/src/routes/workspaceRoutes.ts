import { Router } from 'express';
import * as activityController from '../controllers/activityController';
import * as commentController from '../controllers/commentController';
import * as memberController from '../controllers/memberController';
import * as taskController from '../controllers/taskController';
import * as workspaceController from '../controllers/workspaceController';
import { requireAuth } from '../middleware/auth';
import { requireWorkspaceMember } from '../middleware/requireWorkspaceMember';
import { validateBody, validateQuery } from '../middleware/validateRequest';
import { activityQuerySchema, createCommentSchema } from '../validators/collabValidators';
import { createTaskSchema, updateTaskSchema } from '../validators/taskValidators';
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

// Project activity feed (read-only / immutable via API)
router.get(
  '/:workspaceId/projects/:projectId/activity',
  requireWorkspaceMember(),
  validateQuery(activityQuerySchema),
  activityController.getProjectActivity
);

export default router;
