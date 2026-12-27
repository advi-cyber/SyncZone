import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { getEnv, validateProductionStartupConfig } from './config/env';
import { closeSocketServer, initSocketServer } from './socket';

export interface ServerLifecycleOptions {
  server: http.Server;
  host: string;
  port: number;
  closeSockets: () => Promise<void>;
  closeDatabase: () => Promise<void>;
  exit?: (code: number) => void;
  shutdownTimeoutMs?: number;
  processTarget?: Pick<NodeJS.Process, 'on'>;
}

/**
 * Registers SIGINT/SIGTERM, fatal process error, and HTTP server error handlers
 * with a single guarded graceful shutdown path and a forced-exit fallback timer.
 */
export function registerServerLifecycle(options: ServerLifecycleOptions) {
  const {
    server,
    host,
    port,
    closeSockets,
    closeDatabase,
    exit = (code: number) => process.exit(code),
    shutdownTimeoutMs = 10000,
    processTarget = process,
  } = options;

  let shuttingDown = false;
  let forceTimer: ReturnType<typeof setTimeout> | null = null;

  const clearForceTimer = () => {
    if (forceTimer) {
      clearTimeout(forceTimer);
      forceTimer = null;
    }
  };

  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.info(`[SyncZone] Received ${signal}. Closing server gracefully...`);

    forceTimer = setTimeout(() => {
      console.error('[SyncZone] Forced shutdown after timeout.');
      exit(1);
    }, shutdownTimeoutMs);
    forceTimer.unref();

    const finalize = async () => {
      try {
        await closeDatabase();
        clearForceTimer();
        console.info('[SyncZone] MongoDB disconnected cleanly.');
        exit(exitCode);
      } catch (err) {
        clearForceTimer();
        console.error('[SyncZone] Error during shutdown:', (err as Error).message);
        exit(1);
      }
    };

    closeSockets()
      .catch((err) => {
        console.error('[SyncZone] Error closing Socket.IO:', (err as Error).message);
      })
      .finally(() => {
        if (!server.listening) {
          void finalize();
          return;
        }
        server.close(() => {
          void finalize();
        });
      });
  };

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[SyncZone] Startup failed: port ${port} on ${host} is already in use.`);
    } else if (err.code === 'EACCES') {
      console.error(`[SyncZone] Startup failed: insufficient permissions to bind ${host}:${port}.`);
    } else {
      console.error('[SyncZone] HTTP server error:', err.code || err.name || 'UNKNOWN_ERROR');
    }
    shutdown('serverError', 1);
  });

  processTarget.on('SIGINT', () => shutdown('SIGINT', 0));
  processTarget.on('SIGTERM', () => shutdown('SIGTERM', 0));
  processTarget.on('unhandledRejection', (reason) => {
    const safeMessage =
      reason instanceof Error ? reason.message : 'Non-Error unhandled promise rejection';
    console.error('[SyncZone] Unhandled promise rejection:', safeMessage);
    shutdown('unhandledRejection', 1);
  });
  processTarget.on('uncaughtException', (err) => {
    console.error('[SyncZone] Uncaught exception:', err.message);
    shutdown('uncaughtException', 1);
  });

  return { shutdown };
}

async function bootstrap() {
  const env = getEnv();

  const prodCheck = validateProductionStartupConfig(env);
  for (const warning of prodCheck.warnings) {
    console.warn(`[SyncZone Config Warning] ${warning}`);
  }
  if (prodCheck.errors.length > 0) {
    console.error('[SyncZone] Refusing to start due to invalid production configuration:');
    for (const err of prodCheck.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  try {
    await connectDatabase(env.MONGO_URI);
    console.info('[SyncZone] Connected to MongoDB.');
  } catch (err) {
    console.error('[SyncZone] Failed to connect to MongoDB:', (err as Error).message);
    process.exit(1);
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  registerServerLifecycle({
    server,
    host: env.HOST,
    port: env.PORT,
    closeSockets: closeSocketServer,
    closeDatabase: disconnectDatabase,
  });

  server.listen(env.PORT, env.HOST, () => {
    console.info(
      `[SyncZone] API server running on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`
    );
  });
}

if (require.main === module) {
  void bootstrap();
}
