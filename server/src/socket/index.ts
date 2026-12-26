import type http from 'http';
import { Server, type Socket } from 'socket.io';
import { getAllowedOrigins, getEnv } from '../config/env';
import { User } from '../models/User';
import { WorkspaceMember } from '../models/WorkspaceMember';
import { getAuthorizedProject } from '../services/workspaceService';
import { verifyAuthToken } from '../utils/tokens';
import {
  socketProjectRoomSchema,
  socketWorkspaceRoomSchema,
} from '../validators/collabValidators';
import {
  emitPresenceUpdate,
  projectRoom,
  setSocketIO,
  userRoom,
  workspaceRoom,
} from './emitter';
import {
  addPresence,
  clearAllPresence,
  removePresence,
  removeSocketFromAllWorkspaces,
} from './presenceStore';

interface SocketUserData {
  id: string;
  name: string;
  avatarColor: string;
}

type AckCallback = (response: Record<string, unknown>) => void;

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;

  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function safeAck(ack: unknown, payload: Record<string, unknown>): void {
  if (typeof ack === 'function') {
    (ack as AckCallback)(payload);
  }
}

export function initSocketServer(httpServer: http.Server): Server {
  const allowedOrigins = getAllowedOrigins();

  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS_FORBIDDEN'));
      },
      credentials: true,
    },
    serveClient: false,
  });

  // Authenticate every socket handshake with the existing HttpOnly JWT cookie + tokenVersion check.
  io.use(async (socket: Socket, next) => {
    try {
      const env = getEnv();
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = cookies[env.COOKIE_NAME];

      if (!token) {
        next(new Error('AUTH_REQUIRED'));
        return;
      }

      let payload;
      try {
        payload = verifyAuthToken(token);
      } catch {
        next(new Error('SESSION_EXPIRED'));
        return;
      }

      const user = await User.findById(payload.sub).select('name avatarColor +tokenVersion').lean();
      if (!user) {
        next(new Error('USER_NOT_FOUND'));
        return;
      }

      if (user.tokenVersion !== payload.tokenVersion) {
        next(new Error('SESSION_REVOKED'));
        return;
      }

      const socketUser: SocketUserData = {
        id: user._id.toString(),
        name: user.name,
        avatarColor: user.avatarColor ?? '#2563EB',
      };
      socket.data.user = socketUser;
      socket.data.projectWorkspaces = new Map<string, string>();
      next();
    } catch {
      next(new Error('AUTH_FAILED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as SocketUserData;
    const projectWorkspaces = socket.data.projectWorkspaces as Map<string, string>;

    // Personal room for notifications and authorized project updates.
    socket.join(userRoom(user.id));

    socket.on('workspace:join', async (rawPayload: unknown, ack?: unknown) => {
      const parsed = socketWorkspaceRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'VALIDATION_ERROR' });
        return;
      }

      const { workspaceId } = parsed.data;
      try {
        const membership = await WorkspaceMember.findOne({
          workspaceId,
          userId: user.id,
        }).lean();

        if (!membership) {
          safeAck(ack, { ok: false, error: 'WORKSPACE_FORBIDDEN' });
          return;
        }

        await socket.join(workspaceRoom(workspaceId));
        const presence = addPresence(workspaceId, user.id, socket.id);

        if (presence.becameOnline) {
          emitPresenceUpdate(workspaceId, {
            userId: user.id,
            online: true,
            onlineUserIds: presence.onlineUserIds,
          });
        }

        safeAck(ack, { ok: true, workspaceId, onlineUserIds: presence.onlineUserIds });
      } catch {
        safeAck(ack, { ok: false, error: 'JOIN_FAILED' });
      }
    });

    socket.on('workspace:leave', async (rawPayload: unknown, ack?: unknown) => {
      const parsed = socketWorkspaceRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'VALIDATION_ERROR' });
        return;
      }

      const { workspaceId } = parsed.data;
      for (const [projId, projWsId] of Array.from(projectWorkspaces.entries())) {
        if (projWsId === workspaceId) {
          await socket.leave(projectRoom(projId));
          projectWorkspaces.delete(projId);
        }
      }

      await socket.leave(workspaceRoom(workspaceId));
      const presence = removePresence(workspaceId, user.id, socket.id);
      if (presence.becameOffline) {
        emitPresenceUpdate(workspaceId, {
          userId: user.id,
          online: false,
          onlineUserIds: presence.onlineUserIds,
        });
      }

      safeAck(ack, { ok: true });
    });

    socket.on('project:join', async (rawPayload: unknown, ack?: unknown) => {
      const parsed = socketProjectRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'VALIDATION_ERROR' });
        return;
      }

      const { workspaceId, projectId } = parsed.data;
      try {
        const membership = await WorkspaceMember.findOne({
          workspaceId,
          userId: user.id,
        }).lean();

        if (!membership) {
          safeAck(ack, { ok: false, error: 'WORKSPACE_FORBIDDEN' });
          return;
        }

        await getAuthorizedProject(workspaceId, projectId, {
          id: user.id,
          role: membership.role,
        });

        await socket.join(projectRoom(projectId));
        projectWorkspaces.set(projectId, workspaceId);
        safeAck(ack, { ok: true, workspaceId, projectId });
      } catch (err) {
        const code = (err as { code?: string } | null)?.code ?? 'PROJECT_FORBIDDEN';
        safeAck(ack, { ok: false, error: code });
      }
    });

    socket.on('project:leave', async (rawPayload: unknown, ack?: unknown) => {
      const parsed = socketProjectRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'VALIDATION_ERROR' });
        return;
      }

      const { projectId } = parsed.data;
      projectWorkspaces.delete(projectId);
      await socket.leave(projectRoom(projectId));
      safeAck(ack, { ok: true });
    });

    socket.on('disconnecting', () => {
      const changes = removeSocketFromAllWorkspaces(user.id, socket.id);
      for (const change of changes) {
        if (change.becameOffline) {
          emitPresenceUpdate(change.workspaceId, {
            userId: user.id,
            online: false,
            onlineUserIds: change.onlineUserIds,
          });
        }
      }
      projectWorkspaces.clear();
    });
  });

  setSocketIO(io);
  return io;
}

export async function closeSocketServer(): Promise<void> {
  clearAllPresence();
  const { getSocketIO } = await import('./emitter');
  const io = getSocketIO();
  if (io) {
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    setSocketIO(null);
  }
}
