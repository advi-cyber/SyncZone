import { Router } from 'express';
import * as workspaceController from '../controllers/workspaceController';
import { requireAuth } from '../middleware/auth';
import { requireWorkspaceMember } from '../middleware/requireWorkspaceMember';
import { validateBody } from '../middleware/validateRequest';
import {
  createProjectSchema,
  createWorkspaceSchema,
  switchWorkspaceSchema,
  updateWorkspaceSchema,
} from '../validators/workspaceValidators';

const router = Router();

router.use(requireAuth);

router.get('/', workspaceController.listWorkspaces);
router.post('/', validateBody(createWorkspaceSchema), workspaceController.createNewWorkspace);
router.patch('/active', validateBody(switchWorkspaceSchema), workspaceController.setActiveWorkspace);

router.patch(
  '/:workspaceId',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(updateWorkspaceSchema),
  workspaceController.updateWorkspace
);

router.get('/:workspaceId/projects', requireWorkspaceMember(), workspaceController.getProjects);
router.post(
  '/:workspaceId/projects',
  requireWorkspaceMember(['OWNER', 'ADMIN']),
  validateBody(createProjectSchema),
  workspaceController.createProject
);

export default router;
