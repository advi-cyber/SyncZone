import { Router } from 'express';
import { getDatabaseStatus } from '../config/db';
import { sendSuccess } from '../utils/response';

const router = Router();

router.get('/', (_req, res) => {
  const dbStatus = getDatabaseStatus();
  const isHealthy = dbStatus === 'connected';

  sendSuccess(
    res,
    {
      status: isHealthy ? 'ok' : 'degraded',
      service: 'synczone-api',
      database: dbStatus,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    },
    isHealthy ? 200 : 503
  );
});

export default router;
