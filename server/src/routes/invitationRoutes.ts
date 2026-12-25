import { Router } from 'express';
import * as memberController from '../controllers/memberController';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validateRequest';
import { acceptInvitationSchema } from '../validators/workspaceValidators';

const router = Router();

// Public preview returns safe metadata only (no tokenHash or internal IDs).
router.get('/preview', memberController.getInvitationPreview);

// Accepting an invitation requires an authenticated session matching the invited email.
router.post(
  '/accept',
  requireAuth,
  validateBody(acceptInvitationSchema),
  memberController.acceptInvitation
);

export default router;
