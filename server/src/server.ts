import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { getEnv } from './config/env';
import { closeSocketServer, initSocketServer } from './socket';

async function bootstrap() {
  const env = getEnv();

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

  server.listen(env.PORT, () => {
    console.info(`[SyncZone] API server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = (signal: string) => {
    console.info(`[SyncZone] Received ${signal}. Closing server gracefully...`);
    closeSocketServer()
      .catch((err) => {
        console.error('[SyncZone] Error closing Socket.IO:', (err as Error).message);
      })
      .finally(() => {
        server.close(async () => {
          try {
            await disconnectDatabase();
            console.info('[SyncZone] MongoDB disconnected cleanly.');
            process.exit(0);
          } catch (err) {
            console.error('[SyncZone] Error during shutdown:', (err as Error).message);
            process.exit(1);
          }
        });
      });

    // Force exit if connections hang too long
    setTimeout(() => {
      console.error('[SyncZone] Forced shutdown after timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
