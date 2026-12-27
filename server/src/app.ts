import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getAllowedOrigins } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiRateLimiter } from './middleware/rateLimiter';
import authRoutes from './routes/authRoutes';
import billingRoutes from './routes/billingRoutes';
import healthRoutes from './routes/healthRoutes';
import invitationRoutes from './routes/invitationRoutes';
import notificationRoutes from './routes/notificationRoutes';
import planRoutes from './routes/planRoutes';
import workspaceRoutes from './routes/workspaceRoutes';
import { AppError } from './utils/AppError';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  // Security headers
  app.use(helmet());

  // Restricted CORS for trusted origins with cookie credentials enabled
  const allowedOrigins = getAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        // Allow requests with no Origin header (curl, server-to-server, same-origin proxy)
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError('Origin not allowed by CORS policy.', 403, 'CORS_FORBIDDEN'));
      },
      credentials: true,
    })
  );

  // Safe body parsing with explicit size limit.
  // Capture rawBody ONLY for payment webhook routes so HMAC signature verification
  // checks the exact bytes sent by Razorpay without retaining buffers on normal requests.
  app.use(
    express.json({
      limit: '1mb',
      verify(req, _res, buf) {
        if (req.url && req.url.startsWith('/api/billing/webhooks/')) {
          (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  // Baseline rate limiter across API routes
  app.use('/api', apiRateLimiter);

  // Phase 1-5 REST routes
  app.use('/api/health', healthRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/invitations', invitationRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/workspaces', workspaceRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
