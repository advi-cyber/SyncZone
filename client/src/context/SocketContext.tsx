import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import type { SocketConnectionStatus, SocketEventEnvelope } from '../types';
import { useAuth } from './AuthContext';

type EventHandler<T = unknown> = (envelope: SocketEventEnvelope<T>) => void;

interface SocketContextValue {
  connectionStatus: SocketConnectionStatus;
  reconnectCount: number;
  onlineUserIds: string[];
  subscribe: <T = unknown>(eventName: string, handler: EventHandler<T>) => () => void;
  joinProject: (workspaceId: string, projectId: string) => () => void;
}

const MAX_SEEN_EVENT_IDS = 200;

const SocketContext = createContext<SocketContextValue | null>(null);

export function isValidEventEnvelope(value: unknown): value is SocketEventEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.eventId === 'string' &&
    candidate.eventId.length > 0 &&
    typeof candidate.occurredAt === 'string' &&
    candidate.occurredAt.length > 0 &&
    typeof candidate.workspaceId === 'string' &&
    candidate.workspaceId.length > 0 &&
    candidate.data !== undefined &&
    typeof candidate.data === 'object' &&
    candidate.data !== null
  );
}

function getSocketUrl(): string | undefined {
  const configured = import.meta.env.VITE_SOCKET_URL?.trim();
  if (configured) return configured;
  return undefined;
}

const SUBSCRIBED_EVENTS = [
  'notification:new',
  'notification:updated',
  'presence:update',
  'task:created',
  'task:updated',
  'task:deleted',
  'comment:created',
  'comment:deleted',
  'activity:created',
  'project:created',
  'project:updated',
  'dependency:updated',
  'blocker:created',
  'blocker:updated',
  'blocker:resolved',
  'standup:submitted',
  'standup:updated',
  'decision:created',
  'decision:updated',
  'risk:updated',
] as const;

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, activeWorkspace } = useAuth();
  const userId = user?.id ?? null;
  const activeWorkspaceId = activeWorkspace?.id ?? null;

  const [connectionStatus, setConnectionStatus] =
    useState<SocketConnectionStatus>('disconnected');
  const [reconnectCount, setReconnectCount] = useState(0);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const socketRef = useRef<Socket | null>(null);
  const currentWorkspaceRef = useRef<string | null>(null);
  const activeProjectRoomsRef = useRef<Map<string, string>>(new Map()); // projectId -> workspaceId
  const hasConnectedOnceRef = useRef(false);
  const listenersRef = useRef<Map<string, Set<EventHandler>>>(new Map());
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const seenQueueRef = useRef<string[]>([]);

  const markEventSeen = useCallback((eventId: string): boolean => {
    const seen = seenEventIdsRef.current;
    if (seen.has(eventId)) return false;

    seen.add(eventId);
    seenQueueRef.current.push(eventId);
    if (seenQueueRef.current.length > MAX_SEEN_EVENT_IDS) {
      const oldest = seenQueueRef.current.shift();
      if (oldest) seen.delete(oldest);
    }
    return true;
  }, []);

  const dispatchEvent = useCallback(
    (eventName: string, rawPayload: unknown) => {
      if (!isValidEventEnvelope(rawPayload)) return;
      if (!markEventSeen(rawPayload.eventId)) return;

      // Update workspace-scoped online presence inside SocketContext so TeamPage & boards stay synced.
      if (eventName === 'presence:update') {
        if (rawPayload.workspaceId === currentWorkspaceRef.current) {
          const data = rawPayload.data as { onlineUserIds?: unknown };
          if (Array.isArray(data?.onlineUserIds)) {
            setOnlineUserIds(
              data.onlineUserIds.filter((id): id is string => typeof id === 'string')
            );
          }
        }
      }

      const handlers = listenersRef.current.get(eventName);
      if (!handlers || handlers.size === 0) return;

      for (const handler of Array.from(handlers)) {
        handler(rawPayload);
      }
    },
    [markEventSeen]
  );

  const subscribe = useCallback(<T = unknown,>(eventName: string, handler: EventHandler<T>) => {
    const map = listenersRef.current;
    let set = map.get(eventName);
    if (!set) {
      set = new Set();
      map.set(eventName, set);
    }
    const wrapped = handler as EventHandler;
    set.add(wrapped);

    return () => {
      const current = map.get(eventName);
      if (current) {
        current.delete(wrapped);
        if (current.size === 0) {
          map.delete(eventName);
        }
      }
    };
  }, []);

  const joinWorkspaceRoom = useCallback((socket: Socket, workspaceId: string) => {
    socket.emit('workspace:join', { workspaceId }, (ack?: { ok?: boolean; onlineUserIds?: unknown }) => {
      if (
        ack?.ok &&
        currentWorkspaceRef.current === workspaceId &&
        Array.isArray(ack.onlineUserIds)
      ) {
        setOnlineUserIds(ack.onlineUserIds.filter((id): id is string => typeof id === 'string'));
      }
    });
  }, []);

  const joinProject = useCallback((workspaceId: string, projectId: string) => {
    activeProjectRoomsRef.current.set(projectId, workspaceId);
    const socket = socketRef.current;
    if (socket && socket.connected) {
      socket.emit('project:join', { workspaceId, projectId });
    }

    return () => {
      activeProjectRoomsRef.current.delete(projectId);
      const currentSock = socketRef.current;
      if (currentSock && currentSock.connected) {
        currentSock.emit('project:leave', { workspaceId, projectId });
      }
    };
  }, []);

  // Manage authenticated socket lifecycle (safe across React StrictMode double-mount & logout/switch).
  useEffect(() => {
    if (!userId) {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      currentWorkspaceRef.current = null;
      activeProjectRoomsRef.current.clear();
      hasConnectedOnceRef.current = false;
      seenEventIdsRef.current.clear();
      seenQueueRef.current = [];
      setOnlineUserIds([]);
      setConnectionStatus('disconnected');
      setReconnectCount(0);
      return;
    }

    seenEventIdsRef.current.clear();
    seenQueueRef.current = [];
    hasConnectedOnceRef.current = false;
    setOnlineUserIds([]);
    setConnectionStatus('connecting');

    const socket = io(getSocketUrl(), {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    socketRef.current = socket;

    const handleConnect = () => {
      setConnectionStatus('connected');

      // Rejoin active workspace room and any open project rooms on initial connect & reconnect.
      const wsId = currentWorkspaceRef.current;
      if (wsId) {
        joinWorkspaceRoom(socket, wsId);
      }
      for (const [projId, projWsId] of activeProjectRoomsRef.current.entries()) {
        if (!wsId || projWsId === wsId) {
          socket.emit('project:join', { workspaceId: projWsId, projectId: projId });
        }
      }

      if (hasConnectedOnceRef.current) {
        setReconnectCount((c) => c + 1);
      } else {
        hasConnectedOnceRef.current = true;
      }
    };

    const handleDisconnect = () => {
      setConnectionStatus('disconnected');
      setOnlineUserIds([]);
    };

    const handleConnectError = () => {
      setConnectionStatus(hasConnectedOnceRef.current ? 'reconnecting' : 'error');
    };

    const handleReconnectAttempt = () => {
      setConnectionStatus('reconnecting');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);

    const boundHandlers: Array<[string, (payload: unknown) => void]> = [];
    for (const eventName of SUBSCRIBED_EVENTS) {
      const fn = (payload: unknown) => dispatchEvent(eventName, payload);
      boundHandlers.push([eventName, fn]);
      socket.on(eventName, fn);
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      for (const [eventName, fn] of boundHandlers) {
        socket.off(eventName, fn);
      }
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [userId, dispatchEvent, joinWorkspaceRoom]);

  // Keep workspace room and presence strictly scoped when switching workspaces.
  useEffect(() => {
    const prevWsId = currentWorkspaceRef.current;
    currentWorkspaceRef.current = activeWorkspaceId;

    if (prevWsId !== activeWorkspaceId) {
      setOnlineUserIds([]);
    }

    const socket = socketRef.current;
    if (!socket || !socket.connected) return;

    if (prevWsId && prevWsId !== activeWorkspaceId) {
      socket.emit('workspace:leave', { workspaceId: prevWsId });
    }
    if (activeWorkspaceId && activeWorkspaceId !== prevWsId) {
      joinWorkspaceRoom(socket, activeWorkspaceId);
    }
  }, [activeWorkspaceId, userId, joinWorkspaceRoom]);

  const value = useMemo<SocketContextValue>(
    () => ({
      connectionStatus,
      reconnectCount,
      onlineUserIds,
      subscribe,
      joinProject,
    }),
    [connectionStatus, reconnectCount, onlineUserIds, subscribe, joinProject]
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return ctx;
}
