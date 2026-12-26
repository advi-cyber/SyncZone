import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { DashboardPage } from '../pages/app/DashboardPage';
import type { Project, User, WorkspaceMember, WorkspaceSummary } from '../types';

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  connected = false;
  listeners = new Map<string, Set<Listener>>();
  emitted: Array<{ event: string; payload: unknown }> = [];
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
  emit(event: string, payload: unknown, ack?: (res: Record<string, unknown>) => void) {
    this.emitted.push({ event, payload });
    if (event === 'workspace:join' && ack) ack({ ok: true, onlineUserIds: ['u-1'] });
  }
  removeAllListeners() {
    this.listeners.clear();
  }
  disconnect() {
    this.connected = false;
  }
  trigger(event: string, ...args: unknown[]) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    for (const fn of Array.from(this.listeners.get(event) ?? [])) {
      fn(...args);
    }
  }
}

const createdSockets: FakeSocket[] = [];
vi.mock('socket.io-client', () => ({
  io: () => {
    const s = new FakeSocket();
    createdSockets.push(s);
    return s;
  },
}));

const mockUser: User = {
  id: 'u-1',
  name: 'Alex',
  email: 'alex@sync.dev',
  jobTitle: 'Engineer',
  avatarColor: '#2563EB',
  activeWorkspaceId: 'ws-1',
  onboardingCompleted: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const baseWorkspace: WorkspaceSummary = {
  id: 'ws-1',
  name: 'Live Space',
  slug: 'live-space',
  description: '',
  ownerId: 'u-owner',
  role: 'OWNER',
  plan: 'FREE',
  subscriptionStatus: 'active',
  memberCount: 2,
  activeProjectCount: 1,
  limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

let currentRole: 'OWNER' | 'ADMIN' | 'MEMBER' = 'OWNER';
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    workspaces: [{ ...baseWorkspace, role: currentRole }],
    activeWorkspace: { ...baseWorkspace, role: currentRole },
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

const baseProject: Project = {
  id: 'p-1',
  workspaceId: 'ws-1',
  name: 'Core Platform',
  description: 'Initial project',
  priority: 'MEDIUM',
  status: 'ACTIVE',
  startDate: null,
  endDate: null,
  createdBy: 'u-1',
  memberIds: ['u-1'],
  createdAt: '2026-12-20T09:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const mockMembers: WorkspaceMember[] = [
  {
    id: 'm-1',
    userId: 'u-1',
    name: 'Alex',
    email: 'alex@sync.dev',
    jobTitle: 'Engineer',
    avatarColor: '#2563EB',
    role: 'OWNER',
    joinedAt: '2026-01-01T00:00:00.000Z',
  },
];

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderDashboard() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/app']}>
        <SocketProvider>
          <Routes>
            <Route element={<Outlet context={{ searchQuery: '' }} />}>
              <Route path="/app" element={<DashboardPage />} />
            </Route>
          </Routes>
        </SocketProvider>
      </MemoryRouter>
    </ToastProvider>
  );
}

describe('Phase 3 Milestone 6 — Dashboard Live Updates', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    currentRole = 'OWNER';
    vi.restoreAllMocks();
  });

  it('applies live project:created (deduped), archive/restore updates, and reconciles on reconnect', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/projects')) return jsonRes({ projects: [baseProject] });
      if (url.endsWith('/members')) return jsonRes({ members: mockMembers });
      return jsonRes({});
    });

    const user = userEvent.setup();
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Core Platform')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Active (1)' })).toBeInTheDocument();

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    const createdProj: Project = {
      ...baseProject,
      id: 'p-2',
      name: 'Mobile Launch',
      updatedAt: '2026-12-20T11:00:00.000Z',
    };

    act(() => {
      sock.trigger('project:created', {
        eventId: 'ep-c1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'p-2',
        data: { project: createdProj },
      });
      // Duplicate ignored
      sock.trigger('project:created', {
        eventId: 'ep-c1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'p-2',
        data: { project: createdProj },
      });
      // Cross-workspace ignored
      sock.trigger('project:created', {
        eventId: 'ep-other',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-other',
        projectId: 'p-99',
        data: { project: { ...createdProj, id: 'p-99', name: 'Leak Project' } },
      });
    });

    expect(screen.getAllByText('Mobile Launch')).toHaveLength(1);
    expect(screen.queryByText('Leak Project')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Active (2)' })).toBeInTheDocument();

    // Archive p-2 via live project:updated -> moves from Active to Archived tab
    act(() => {
      sock.trigger('project:updated', {
        eventId: 'ep-arch',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'p-2',
        data: {
          project: {
            ...createdProj,
            status: 'ARCHIVED',
            updatedAt: '2026-12-20T12:00:00.000Z',
          },
        },
      });
    });
    expect(screen.queryByText('Mobile Launch')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Active (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Archived (1)' }));
    expect(screen.getByText('Mobile Launch')).toBeInTheDocument();

    // Restore p-2 via live project:updated -> leaves Archived tab
    act(() => {
      sock.trigger('project:updated', {
        eventId: 'ep-rest',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'p-2',
        data: {
          project: {
            ...createdProj,
            status: 'ACTIVE',
            updatedAt: '2026-12-20T13:00:00.000Z',
          },
        },
      });
    });
    expect(screen.queryByText('Mobile Launch')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Active (2)' })).toBeInTheDocument();

    // Reconnect reconciles from REST
    const callsBefore = fetchSpy.mock.calls.length;
    act(() => {
      sock.trigger('disconnect');
      sock.trigger('connect');
    });
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('removes project card immediately if a MEMBER loses project access via live update', async () => {
    currentRole = 'MEMBER';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/projects')) return jsonRes({ projects: [baseProject] });
      if (url.endsWith('/members')) return jsonRes({ members: mockMembers });
      return jsonRes({});
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Core Platform')).toBeInTheDocument();
    });

    const sock = createdSockets[createdSockets.length - 1];
    act(() => {
      sock.trigger('connect');
      sock.trigger('project:updated', {
        eventId: 'ep-revoke',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'p-1',
        data: {
          project: {
            ...baseProject,
            memberIds: ['u-owner'],
            updatedAt: '2026-12-20T14:00:00.000Z',
          },
        },
      });
    });

    expect(screen.queryByText('Core Platform')).not.toBeInTheDocument();
  });
});
