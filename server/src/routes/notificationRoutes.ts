import { Router } from 'express';
import * as notificationController from '../controllers/notificationController';
import { requireAuth } from '../middleware/auth';
import { validateBody, validateQuery } from '../middleware/validateRequest';
import {
  markAllNotificationsReadSchema,
  notificationQuerySchema,
} from '../validators/collabValidators';

const router = Router();

router.use(requireAuth);

router.get('/', validateQuery(notificationQuerySchema), notificationController.getNotifications);
router.patch(
  '/read-all',
  validateBody(markAllNotificationsReadSchema),
  notificationController.readAllNotifications
);
router.patch('/:notificationId/read', notificationController.readNotification);

export default router;
