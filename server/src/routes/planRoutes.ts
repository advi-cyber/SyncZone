import { Router } from 'express';
import { PLAN_LIST } from '../config/plans';
import { sendSuccess } from '../utils/response';

const router = Router();

router.get('/', (_req, res) => {
  sendSuccess(res, { plans: PLAN_LIST });
});

export default router;
