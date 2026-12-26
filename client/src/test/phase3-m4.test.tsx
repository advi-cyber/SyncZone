import { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from '../components/app/NotificationBell';
import { SocketProvider, isValidEventEnvelope, useSocket } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import type { NotificationItem, User, WorkspaceSummary } from '../types';

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  connected = false;
  listeners = new Map<string, Set<Listener>>();
  emitted: Array<{ event: string; payload: unknown }> = [];
  disconnectCount = 0;
  io = {
    listeners: new Map<string, Set<Listener>>(),
    on: (event: string, fn: Listener) => {
      if (!this.io.listeners.has(event)) this.io.listeners.set(event, new Set());
      this.io.listeners.get(event)!.add(fn);
    },
    off: (event: string, fn: Listener) => {
      this.io.listeners.get(event)?.delete(fn);
    },
  };

  on(event: string, fn: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }
  off(event: string, fn: Listener) {
    this.listeners.get(event)?.delete(fn);
  }
  emit(event: string, payload: unknown) {
    this.emitted.push({ event, payload });
  }
  removeAllListeners() {
    this.listeners.clear();
  }
  disconnect() {
    this.connected = false;
    this.disconnectCount += 1;
  }
  trigger(event: string, ...args: unknown[]) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    for (const fn of Array.from(this.listeners.get(event) ?? [])) {
      fn(...args);
    }
  }
  triggerManager(event: string, ...args: unknown[]) {
    for (const fn of Array.from(this.io.listeners.get(event) ?? [])) {
      fn(...args);
    }
  }
}

const createdSockets: FakeSocket[] = [];
const ioMock = vi.fn(() => {
  const s = new FakeSocket();
  createdSockets.push(s);
  return s;
});

vi.mock('socket.io-client', () => ({
  io: (...args: unknown[]) => (ioMock as (...a: unknown[]) => FakeSocket)(...args),
}));

const testUser: User = {
  id: 'u-1',
  name: 'Alex User',
  email: 'alex@synczone.test',
  jobTitle: 'Engineer',
  avatarColor: '#2563EB',
  activeWorkspaceId: 'ws-1',
  onboardingCompleted: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const testWorkspace: WorkspaceSummary = {
  id: 'ws-1',
  name: 'Main Space',
  slug: 'main-space-1',
  description: '',
  ownerId: 'u-1',
  role: 'OWNER',
  plan: 'FREE',
  subscriptionStatus: 'active',
  memberCount: 2,
  activeProjectCount: 1,
  limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

let authState: { user: User | null; activeWorkspace: WorkspaceSummary | null } = {
  user: testUser,
  activeWorkspace: testWorkspace,
};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: authState.user,
    activeWorkspace: authState.activeWorkspace,
    workspaces: authState.activeWorkspace ? [authState.activeWorkspace] : [],
    isLoading: false,
  }),
}));

const sampleNotif1: NotificationItem = {
  id: 'n-1',
  workspaceId: 'ws-1',
  type: 'TASK_ASSIGNED',
  title: 'Assigned to "Ship WebSockets"',
  message: 'Maya assigned this task to you.',
  projectId: 'proj-1',
  taskId: 't-1',
  actor: { id: 'u-2', name: 'Maya', avatarColor: '#059669' },
  isRead: false,
  readAt: null,
  createdAt: new Date().toISOString(),
};

const sampleNotif2: NotificationItem = {
  id: 'n-2',
  workspaceId: 'ws-1',
  type: 'COMMENT_ADDED',
  title: 'New comment on "API Docs"',
  message: 'Maya: Looks good to merge.',
  projectId: 'proj-1',
  taskId: 't-2',
  actor: { id: 'u-2', name: 'Maya', avatarColor: '#059669' },
  isRead: false,
  readAt: null,
  createdAt: new Date().toISOString(),
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function StatusProbe() {
  const { connectionStatus, reconnectCount } = useSocket();
  return (
    <div>
      <span data-testid="sock-status">{connectionStatus}</span>
      <span data-testid="sock-reconnects">{reconnectCount}</span>
    </div>
  );
}

describe('Phase 3 Milestone 4 — SocketContext & NotificationBell', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    ioMock.mockClear();
    authState = { user: testUser, activeWorkspace: testWorkspace };
    vi.restoreAllMocks();
  });

  it('validates event envelopes safely', () => {
    expect(isValidEventEnvelope(null)).toBe(false);
    expect(isValidEventEnvelope({ eventId: '', workspaceId: 'ws-1', data: {} })).toBe(false);
    expect(
      isValidEventEnvelope({
        eventId: 'evt-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { unreadCount: 1 },
      })
    ).toBe(true);
  });

  it('does not connect when unauthenticated', () => {
    authState = { user: null, activeWorkspace: null };
    render(
      <SocketProvider>
        <StatusProbe />
      </SocketProvider>
    );
    expect(ioMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('sock-status')).toHaveTextContent('disconnected');
  });

  it('connects with credentials, joins workspace, handles reconnect + rejoin, logout cleanup, and StrictMode', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonRes({ notifications: [], unreadCount: 0, nextCursor: null })
    );

    const { rerender } = render(
      <StrictMode>
        <ToastProvider>
          <MemoryRouter>
            <SocketProvider>
              <StatusProbe />
              <NotificationBell />
            </SocketProvider>
          </MemoryRouter>
        </ToastProvider>
      </StrictMode>
    );

    // StrictMode mounts/unmounts/remounts -> first socket disconnected cleanly
    expect(createdSockets.length).toBeGreaterThanOrEqual(2);
    expect(createdSockets[0].disconnectCount).toBe(1);
    const activeSocket = createdSockets[createdSockets.length - 1];
    expect(ioMock).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ withCredentials: true })
    );

    act(() => {
      activeSocket.trigger('connect');
    });
    expect(screen.getByTestId('sock-status')).toHaveTextContent('connected');
    expect(activeSocket.emitted).toContainEqual({
      event: 'workspace:join',
      payload: { workspaceId: 'ws-1' },
    });

    // Simulate disconnect + reconnect -> rejoins workspace and refreshes notifications from REST
    const callsBeforeReconnect = fetchSpy.mock.calls.length;
    act(() => {
      activeSocket.trigger('disconnect');
      activeSocket.triggerManager('reconnect_attempt');
    });
    expect(screen.getByTestId('sock-status')).toHaveTextContent('reconnecting');

    act(() => {
      activeSocket.trigger('connect');
    });
    expect(screen.getByTestId('sock-reconnects')).toHaveTextContent('1');
    const joinCount = activeSocket.emitted.filter((e) => e.event === 'workspace:join').length;
    expect(joinCount).toBe(2);
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsBeforeReconnect);
    });

    // Logout -> disconnects socket and clears state
    authState = { user: null, activeWorkspace: null };
    rerender(
      <StrictMode>
        <ToastProvider>
          <MemoryRouter>
            <SocketProvider>
              <StatusProbe />
              <NotificationBell />
            </SocketProvider>
          </MemoryRouter>
        </ToastProvider>
      </StrictMode>
    );
    expect(activeSocket.disconnectCount).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('sock-status')).toHaveTextContent('disconnected');
  });

  it('loads notifications, shows unread count, deduplicates incoming events, marks one and all read', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH' && url.endsWith('/n-1/read')) {
        return jsonRes({
          notification: { ...sampleNotif1, isRead: true, readAt: new Date().toISOString() },
          unreadCount: 1,
        });
      }
      if (init?.method === 'PATCH' && url.endsWith('/read-all')) {
        return jsonRes({ modifiedCount: 1, unreadCount: 0 });
      }
      return jsonRes({
        notifications: [sampleNotif1],
        unreadCount: 1,
        nextCursor: null,
      });
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <NotificationBell />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('notification-unread-badge')).toHaveTextContent('1');
    });

    const sock = createdSockets[createdSockets.length - 1];
    act(() => {
      sock.trigger('connect');
      // Incoming new notification
      sock.trigger('notification:new', {
        eventId: 'evt-dup-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { notification: sampleNotif2, unreadCount: 2 },
      });
      // Duplicate eventId ignored
      sock.trigger('notification:new', {
        eventId: 'evt-dup-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { notification: sampleNotif2, unreadCount: 99 },
      });
      // Malformed envelope ignored
      sock.trigger('notification:new', { broken: true });
    });

    expect(screen.getByTestId('notification-unread-badge')).toHaveTextContent('2');

    // Open bell dropdown
    await user.click(screen.getByRole('button', { name: /notifications/i }));
    expect(screen.getAllByText('New comment on "API Docs"')).toHaveLength(1);

    // Mark single read
    await user.click(
      screen.getByRole('button', { name: 'Mark "Assigned to "Ship WebSockets"" as read' })
    );
    await waitFor(() => {
      expect(screen.getByTestId('notification-unread-badge')).toHaveTextContent('1');
    });

    // Mark all read
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => {
      expect(screen.queryByTestId('notification-unread-badge')).not.toBeInTheDocument();
    });
  });

  it('handles notification error and empty states cleanly with retry', async () => {
    let shouldFail = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (shouldFail) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: 'SERVER_ERROR', message: 'Notifications unavailable' },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonRes({ notifications: [], unreadCount: 0, nextCursor: null });
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <NotificationBell />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await user.click(screen.getByRole('button', { name: /notifications/i }));
    await waitFor(() => {
      expect(screen.getByText('Notifications unavailable')).toBeInTheDocument();
    });

    shouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText(/you're all caught up/i)).toBeInTheDocument();
    });
  });
});
