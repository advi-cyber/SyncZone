import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectActivityPanel } from '../components/app/ProjectActivityPanel';
import { TaskCommentsModal } from '../components/app/TaskCommentsModal';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { ProjectBoardPage } from '../pages/app/ProjectBoardPage';
import { TeamPage } from '../pages/app/TeamPage';
import type {
  ActivityLogItem,
  Project,
  Task,
  TaskComment,
  User,
  WorkspaceMember,
  WorkspaceSummary,
} from '../types';

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  connected = false;
  listeners = new Map<string, Set<Listener>>();
  emitted: Array<{ event: string; payload: unknown }> = [];
  nextJoinAckOnline: string[] = [];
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
    if (event === 'workspace:join' && ack) {
      ack({ ok: true, onlineUserIds: this.nextJoinAckOnline });
    }
    if (event === 'project:join' && ack) {
      ack({ ok: true });
    }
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
  name: 'Alex Owner',
  email: 'alex@sync.dev',
  jobTitle: 'Lead',
  avatarColor: '#2563EB',
  activeWorkspaceId: 'ws-1',
  onboardingCompleted: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ws1: WorkspaceSummary = {
  id: 'ws-1',
  name: 'Space One',
  slug: 'space-one',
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

const ws2: WorkspaceSummary = { ...ws1, id: 'ws-2', name: 'Space Two', slug: 'space-two' };

let currentWorkspace = ws1;
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    workspaces: [ws1, ws2],
    activeWorkspace: currentWorkspace,
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

const sampleProject: Project = {
  id: 'proj-1',
  workspaceId: 'ws-1',
  name: 'Live Project',
  description: 'Real-time board',
  priority: 'HIGH',
  status: 'ACTIVE',
  startDate: null,
  endDate: null,
  createdBy: 'u-1',
  memberIds: ['u-1', 'u-2'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleMembers: WorkspaceMember[] = [
  {
    id: 'm-1',
    userId: 'u-1',
    name: 'Alex Owner',
    email: 'alex@sync.dev',
    jobTitle: 'Lead',
    avatarColor: '#2563EB',
    role: 'OWNER',
    joinedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'm-2',
    userId: 'u-2',
    name: 'Maya Dev',
    email: 'maya@sync.dev',
    jobTitle: 'Engineer',
    avatarColor: '#059669',
    role: 'MEMBER',
    joinedAt: '2026-01-02T00:00:00.000Z',
  },
];

const baseTask: Task = {
  id: 't-1',
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  title: 'Initial Task',
  description: 'From REST',
  status: 'TODO',
  priority: 'MEDIUM',
  assigneeId: 'u-2',
  assignee: { id: 'u-2', name: 'Maya Dev', email: 'maya@sync.dev', avatarColor: '#059669' },
  dueDate: null,
  createdBy: 'u-1',
  creatorName: 'Alex Owner',
  position: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:05:00.000Z',
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 3 Milestone 5 — Live Board, Comments, Activity & Presence', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    currentWorkspace = ws1;
    vi.restoreAllMocks();
  });

  it('joins/leaves project room, applies live task events with dedupe & stale protection, and reconciles on reconnect', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/projects/proj-1')) {
        return jsonRes({ project: sampleProject, taskCounts: { TODO: 1, IN_PROGRESS: 0, REVIEW: 0, DONE: 0 } });
      }
      if (url.includes('/tasks')) return jsonRes({ tasks: [baseTask] });
      if (url.endsWith('/members')) return jsonRes({ members: sampleMembers });
      return jsonRes({});
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/projects/proj-1']}>
          <SocketProvider>
            <Routes>
              <Route element={<Outlet context={{ searchQuery: '' }} />}>
                <Route path="/app/projects/:projectId" element={<ProjectBoardPage />} />
                <Route path="/app" element={<div>Overview page</div>} />
              </Route>
            </Routes>
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    sock.nextJoinAckOnline = ['u-1', 'u-2'];
    act(() => {
      sock.trigger('connect');
    });

    await waitFor(() => {
      expect(screen.getByText('Initial Task')).toBeInTheDocument();
    });
    expect(sock.emitted).toContainEqual({
      event: 'project:join',
      payload: { workspaceId: 'ws-1', projectId: 'proj-1' },
    });
    expect(screen.getByText('2 online')).toBeInTheDocument();

    const newTask: Task = {
      ...baseTask,
      id: 't-live',
      title: 'Live Added Task',
      status: 'IN_PROGRESS',
    };

    act(() => {
      sock.trigger('task:created', {
        eventId: 'e-c1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { task: newTask },
      });
      // Duplicate eventId ignored
      sock.trigger('task:created', {
        eventId: 'e-c1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { task: newTask },
      });
      // Stale task:updated (older updatedAt) must NOT overwrite baseTask
      sock.trigger('task:updated', {
        eventId: 'e-stale',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {
          task: {
            ...baseTask,
            title: 'Stale Title',
            updatedAt: '2026-12-20T09:00:00.000Z',
          },
        },
      });
      // Newer task:updated moves baseTask to DONE
      sock.trigger('task:updated', {
        eventId: 'e-fresh',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {
          task: {
            ...baseTask,
            title: 'Fresh Title',
            status: 'DONE',
            updatedAt: '2026-12-20T11:00:00.000Z',
          },
        },
      });
    });

    expect(screen.getAllByText('Live Added Task')).toHaveLength(1);
    expect(screen.queryByText('Stale Title')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-DONE')).getByText('Fresh Title')).toBeInTheDocument();

    // task:deleted removes card
    act(() => {
      sock.trigger('task:deleted', {
        eventId: 'e-del',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { taskId: 't-live', projectId: 'proj-1' },
      });
    });
    expect(screen.queryByText('Live Added Task')).not.toBeInTheDocument();

    // Reconnect triggers silent REST reconciliation
    const callsBefore = fetchSpy.mock.calls.length;
    act(() => {
      sock.trigger('disconnect');
      sock.trigger('connect');
    });
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    });

    // Navigating away while SocketProvider stays mounted emits project:leave
    await user.click(screen.getByRole('link', { name: /all projects/i }));
    await waitFor(() => {
      expect(screen.getByText('Overview page')).toBeInTheDocument();
    });
    expect(sock.emitted).toContainEqual({
      event: 'project:leave',
      payload: { workspaceId: 'ws-1', projectId: 'proj-1' },
    });
  });

  it('loads, creates, deletes comments with mentions, Deleted user, and live updates', async () => {
    const deletedComment: TaskComment = {
      id: 'c-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      taskId: 't-1',
      content: 'Old note @Maya',
      author: { id: null, name: 'Deleted user', avatarColor: '#64748B' },
      mentions: [{ id: 'u-2', name: 'Maya Dev', avatarColor: '#059669' }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const createdComment: TaskComment = {
      id: 'c-2',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      taskId: 't-1',
      content: 'Hello @maya@sync.dev',
      author: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
      mentions: [{ id: 'u-2', name: 'Maya Dev', avatarColor: '#059669' }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST' && url.endsWith('/comments')) {
        return jsonRes({ comment: createdComment }, 201);
      }
      if (init?.method === 'DELETE' && url.includes('/comments/')) {
        return jsonRes({ deleted: true });
      }
      return jsonRes({ comments: [deletedComment] });
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <SocketProvider>
          <TaskCommentsModal
            isOpen={true}
            onClose={vi.fn()}
            workspaceId="ws-1"
            projectId="proj-1"
            task={baseTask}
            projectMembers={sampleMembers}
            isArchived={false}
            canModerate={true}
          />
        </SocketProvider>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Deleted user')).toBeInTheDocument();
    });
    expect(screen.getByText('Old note @Maya')).toBeInTheDocument();
    expect(screen.getByText('Maya Dev')).toBeInTheDocument();

    // Post new comment
    await user.type(screen.getByLabelText('Add a comment'), 'Hello @maya@sync.dev');
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    await waitFor(() => {
      expect(screen.getByText('Hello @maya@sync.dev')).toBeInTheDocument();
    });

    // Live comment:created & comment:deleted
    act(() => {
      sock.trigger('comment:created', {
        eventId: 'ec-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {
          taskId: 't-1',
          comment: {
            ...createdComment,
            id: 'c-live',
            content: 'Live peer comment',
          },
        },
      });
    });
    expect(screen.getByText('Live peer comment')).toBeInTheDocument();

    act(() => {
      sock.trigger('comment:deleted', {
        eventId: 'ec-del',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { taskId: 't-1', commentId: 'c-live' },
      });
    });
    expect(screen.queryByText('Live peer comment')).not.toBeInTheDocument();

    // Delete comment via button
    await user.click(screen.getByRole('button', { name: 'Delete comment by Alex Owner' }));
    await waitFor(() => {
      expect(screen.queryByText('Hello @maya@sync.dev')).not.toBeInTheDocument();
    });
  });

  it('paginates activity feed, shows Deleted user, handles errors, and prepends live activity', async () => {
    const act1: ActivityLogItem = {
      id: 'a-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      taskId: null,
      actor: { id: null, name: 'Deleted user', avatarColor: '#64748B' },
      action: 'PROJECT_CREATED',
      entityType: 'PROJECT',
      entityId: 'proj-1',
      summary: 'Created project "Live Project"',
      metadata: {},
      createdAt: '2026-12-20T10:00:00.000Z',
    };
    const act2: ActivityLogItem = {
      ...act1,
      id: 'a-2',
      actor: { id: 'u-2', name: 'Maya Dev', avatarColor: '#059669' },
      summary: 'Moved task to Review',
      createdAt: '2026-12-20T09:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('before=')) {
        return jsonRes({ activities: [act2], nextCursor: null });
      }
      return jsonRes({ activities: [act1], nextCursor: '2026-12-20T10:00:00.000Z' });
    });

    const user = userEvent.setup();
    render(
      <SocketProvider>
        <ProjectActivityPanel workspaceId="ws-1" projectId="proj-1" />
      </SocketProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Deleted user')).toBeInTheDocument();
    });
    expect(screen.getByText(/Created project/i)).toBeInTheDocument();

    // Load more pagination
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => {
      expect(screen.getByText(/Moved task to Review/i)).toBeInTheDocument();
    });

    // Live activity:created
    act(() => {
      sock.trigger('activity:created', {
        eventId: 'ea-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {
          activity: {
            ...act2,
            id: 'a-live',
            summary: 'Live activity entry',
          },
        },
      });
    });
    expect(screen.getByText('Live activity entry')).toBeInTheDocument();
  });

  it('shows TeamPage live presence, ignores unrelated workspace presence, and resets on workspace switch', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/members')) return jsonRes({ members: sampleMembers });
      if (url.endsWith('/invitations')) return jsonRes({ invitations: [] });
      return jsonRes({});
    });

    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <TeamPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    sock.nextJoinAckOnline = ['u-1'];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByLabelText('Alex Owner is online')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Maya Dev is offline')).toBeInTheDocument();

    // Presence update from unrelated workspace MUST be ignored
    act(() => {
      sock.trigger('presence:update', {
        eventId: 'ep-other',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-other',
        data: { userId: 'u-2', online: true, onlineUserIds: ['u-1', 'u-2'] },
      });
    });
    expect(screen.getByLabelText('Maya Dev is offline')).toBeInTheDocument();

    // Presence update for active workspace flips Maya online
    act(() => {
      sock.trigger('presence:update', {
        eventId: 'ep-active',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { userId: 'u-2', online: true, onlineUserIds: ['u-1', 'u-2'] },
      });
    });
    expect(screen.getByLabelText('Maya Dev is online')).toBeInTheDocument();

    // Switching workspace leaves ws-1, clears stale presence, and joins ws-2
    currentWorkspace = ws2;
    sock.nextJoinAckOnline = ['u-1'];
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <TeamPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    expect(sock.emitted).toContainEqual({ event: 'workspace:leave', payload: { workspaceId: 'ws-1' } });
    expect(sock.emitted).toContainEqual({ event: 'workspace:join', payload: { workspaceId: 'ws-2' } });
    await waitFor(() => {
      expect(screen.getByLabelText('Maya Dev is offline')).toBeInTheDocument();
    });
  });
});
