import mongoose from 'mongoose';

let listenersRegistered = false;

export async function connectDatabase(mongoUri: string): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);

  if (!listenersRegistered) {
    listenersRegistered = true;
    mongoose.connection.on('error', (err) => {
      if (process.env.NODE_ENV !== 'test') {
        console.error('[SyncZone DB] Connection error:', (err as Error).message);
      }
    });
    mongoose.connection.on('disconnected', () => {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[SyncZone DB] Disconnected from MongoDB.');
      }
    });
    mongoose.connection.on('reconnected', () => {
      if (process.env.NODE_ENV !== 'test') {
        console.info('[SyncZone DB] Reconnected to MongoDB.');
      }
    });
  }

  const connection = await mongoose.connect(mongoUri, {
    autoIndex: process.env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 10000,
  });

  return connection;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseStatus(): 'connected' | 'connecting' | 'disconnecting' | 'disconnected' {
  switch (mongoose.connection.readyState) {
    case 1:
      return 'connected';
    case 2:
      return 'connecting';
    case 3:
      return 'disconnecting';
    default:
      return 'disconnected';
  }
}
