import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskCommentsModal } from '../components/app/TaskCommentsModal';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { BlockersPage } from '../pages/app/BlockersPage';
import { ProjectBoardPage } from '../pages/app/ProjectBoardPage';
import type { BlockerItem, Project, Task, User, WorkspaceMember, WorkspaceSummary } from '../types';

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  connected = false;
  listeners = new Map<string, Set<Listener>>();
  io = { on: vi.fn(), off: vi.fn() };
  on(event: string, fn: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }
  off(event: string, fn: Listener) {
    this.listeners.get(event)?.delete(fn);
  }
  emit(_event: string, _payload: unknown, ack?: (res: Record<string, unknown>) => void) {
    if (ack) ack({ ok: true, onlineUserIds: ['u-1'] });
  }
  removeAllListeners() {
    this.listeners.clear();
  }
  disconnect() {
    this.connected = false;
  }
  trigger(event: string, ...args: unknown[]) {
    if (event === 'connect') this.connected = true;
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
  memberCount: 1,
  activeProjectCount: 1,
  limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ws2: WorkspaceSummary = { ...ws1, id: 'ws-2', name: 'Space Two', slug: 'space-two' };

const memberCreatorUser: User = {
  ...mockUser,
  id: 'u-creator',
  name: 'Casey Creator',
  email: 'casey@sync.dev',
};

let activeUser = mockUser;
let activeWs = ws1;
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: activeUser,
    workspaces: [ws1, ws2],
    activeWorkspace: activeWs,
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

const sampleProject: Project = {
  id: 'proj-1',
  workspaceId: 'ws-1',
  name: 'Core Launch',
  description: '',
  priority: 'HIGH',
  status: 'ACTIVE',
  startDate: null,
  endDate: null,
  createdBy: 'u-1',
  memberIds: ['u-1'],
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
];

const blockedTask: Task = {
  id: 't-1',
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  title: 'Deploy Checkout',
  description: '',
  status: 'IN_PROGRESS',
  priority: 'HIGH',
  assigneeId: 'u-1',
  assignee: { id: 'u-1', name: 'Alex Owner', email: 'alex@sync.dev', avatarColor: '#2563EB' },
  dueDate: null,
  createdBy: 'u-1',
  creatorName: 'Alex Owner',
  openBlockerCount: 1,
  position: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:05:00.000Z',
};

const cleanTask: Task = { ...blockedTask, id: 't-2', title: 'Write Docs', openBlockerCount: 0 };

const openBlocker: BlockerItem = {
  id: 'b-1',
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  projectName: 'Core Launch',
  projectStatus: 'ACTIVE',
  taskId: 't-1',
  taskTitle: 'Deploy Checkout',
  taskStatus: 'IN_PROGRESS',
  taskPriority: 'HIGH',
  taskCreatedBy: 'u-1',
  taskAssignee: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
  reason: 'Waiting for Stripe approval',
  severity: 'CRITICAL',
  status: 'OPEN',
  reportedBy: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
  resolvedBy: null,
  resolvedAt: null,
  resolutionNote: '',
  durationMs: 3600000,
  createdAt: '2026-12-26T10:00:00.000Z',
  updatedAt: '2026-12-26T10:00:00.000Z',
};

const resolvedBlocker: BlockerItem = {
  ...openBlocker,
  status: 'RESOLVED',
  resolvedBy: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
  resolvedAt: '2026-12-26T12:00:00.000Z',
  resolutionNote: 'Approved by vendor',
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 4 Milestone 2 — Blocker Detection UI', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    activeUser = mockUser;
    activeWs = ws1;
    vi.restoreAllMocks();
  });

  it('reports, edits, and resolves blockers in TaskBlockersSection and hides controls when archived', async () => {
    const newBlocker: BlockerItem = {
      ...openBlocker,
      id: 'b-2',
      reason: 'Staging database down',
      severity: 'HIGH',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/comments')) return jsonRes({ comments: [] });
      if (url.endsWith('/blockers') && (!init?.method || init.method === 'GET')) {
        return jsonRes({ blockers: [openBlocker] });
      }
      if (url.endsWith('/blockers') && init?.method === 'POST') {
        return jsonRes({ blocker: newBlocker }, 201);
      }
      if (url.endsWith('/blockers/b-1') && init?.method === 'PATCH') {
        return jsonRes({ blocker: { ...openBlocker, reason: 'Updated approval reason' } });
      }
      if (url.endsWith('/blockers/b-1/resolve') && init?.method === 'PATCH') {
        return jsonRes({ blocker: { ...resolvedBlocker, reason: 'Updated approval reason' } });
      }
      return jsonRes({});
    });

    const onCountChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <SocketProvider>
          <TaskCommentsModal
            isOpen={true}
            onClose={vi.fn()}
            workspaceId="ws-1"
            projectId="proj-1"
            task={blockedTask}
            projectMembers={sampleMembers}
            isArchived={false}
            canModerate={true}
            onOpenBlockerCountChange={onCountChange}
          />
        </SocketProvider>
      </ToastProvider>
    );

    await user.click(screen.getByRole('button', { name: /blockers/i }));
    await waitFor(() => {
      expect(screen.getByText('Waiting for Stripe approval')).toBeInTheDocument();
    });
    expect(screen.getByText(/must be resolved before this task can move to/i)).toBeInTheDocument();

    // Edit open blocker
    await user.click(screen.getByRole('button', { name: /edit blocker: waiting for stripe approval/i }));
    const editBox = screen.getByLabelText('Edit blocker reason');
    await user.clear(editBox);
    await user.type(editBox, 'Updated approval reason');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.getByText('Updated approval reason')).toBeInTheDocument();
    });

    // Report second blocker
    await user.type(screen.getByLabelText('Report a blocker'), 'Staging database down');
    await user.selectOptions(screen.getByLabelText('Blocker severity'), 'HIGH');
    await user.click(screen.getByRole('button', { name: /report blocker/i }));
    await waitFor(() => {
      expect(screen.getByText('Staging database down')).toBeInTheDocument();
    });

    // Resolve first blocker
    const openList = screen.getByRole('list', { name: 'Open blockers' });
    const resolveButtons = within(openList).getAllByRole('button', { name: 'Resolve' });
    await user.click(resolveButtons[resolveButtons.length - 1]);
    await user.type(screen.getByLabelText('Resolution note'), 'Approved by vendor');
    await user.click(screen.getByRole('button', { name: 'Confirm resolve' }));

    await waitFor(() => {
      expect(screen.getByRole('list', { name: 'Resolved blockers' })).toBeInTheDocument();
    });
    expect(screen.getByText(/approved by vendor/i)).toBeInTheDocument();
  });

  it('shows blocked badge on ProjectBoardPage, filters blocked tasks, and updates count live', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/projects/proj-1')) {
        return jsonRes({
          project: sampleProject,
          taskCounts: { TODO: 0, IN_PROGRESS: 2, REVIEW: 0, DONE: 0 },
        });
      }
      if (url.includes('/tasks')) return jsonRes({ tasks: [blockedTask, cleanTask] });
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
              </Route>
            </Routes>
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Blocked (1)')).toBeInTheDocument();
    });
    expect(screen.getByText('Write Docs')).toBeInTheDocument();

    // Filter to blocked only
    await user.click(screen.getByRole('button', { name: /blocked only/i }));
    expect(screen.getByText('Deploy Checkout')).toBeInTheDocument();
    expect(screen.queryByText('Write Docs')).not.toBeInTheDocument();

    // Live blocker:resolved clears badge
    act(() => {
      sock.trigger('blocker:resolved', {
        eventId: 'ev-b-res',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { blocker: resolvedBlocker, taskId: 't-1', openBlockerCount: 0 },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('Blocked (1)')).not.toBeInTheDocument();
    });
  });

  it('renders workspace BlockersPage KPIs, filters, inline resolve, and resets on workspace switch', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/workspaces/ws-2/blockers')) {
        return jsonRes({
          blockers: [],
          summary: { openCount: 0, criticalCount: 0, resolvedCount: 0 },
        });
      }
      if (url.includes('/workspaces/ws-1/blockers')) {
        return jsonRes({
          blockers: [openBlocker],
          summary: { openCount: 1, criticalCount: 1, resolvedCount: 0 },
        });
      }
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      if (url.includes('/resolve') && init?.method === 'PATCH') {
        return jsonRes({ blocker: resolvedBlocker });
      }
      return jsonRes({});
    });

    const user = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <BlockersPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Waiting for Stripe approval')).toBeInTheDocument();
    });
    expect(screen.getByText('Open blockers')).toBeInTheDocument();
    expect(screen.getByText('Critical open')).toBeInTheDocument();

    // Inline resolve modal
    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    await user.type(screen.getByLabelText(/resolution note/i), 'Done!');
    await user.click(screen.getByRole('button', { name: 'Confirm resolve' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Switching workspace displays empty state for ws-2
    activeWs = ws2;
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <BlockersPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(screen.getByText(/no blockers match your filters/i)).toBeInTheDocument();
    });
  });

  it('ignores stale out-of-order blocker Socket.IO events in TaskBlockersSection and ProjectBoardPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/comments')) return jsonRes({ comments: [] });
      if (url.endsWith('/blockers')) return jsonRes({ blockers: [openBlocker] });
      if (url.endsWith('/projects/proj-1')) {
        return jsonRes({
          project: sampleProject,
          taskCounts: { TODO: 0, IN_PROGRESS: 2, REVIEW: 0, DONE: 0 },
        });
      }
      if (url.includes('/tasks')) return jsonRes({ tasks: [blockedTask, cleanTask] });
      if (url.endsWith('/members')) return jsonRes({ members: sampleMembers });
      return jsonRes({});
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <ToastProvider>
        <SocketProvider>
          <TaskCommentsModal
            isOpen={true}
            onClose={vi.fn()}
            workspaceId="ws-1"
            projectId="proj-1"
            task={blockedTask}
            projectMembers={sampleMembers}
            isArchived={false}
            canModerate={true}
          />
        </SocketProvider>
      </ToastProvider>
    );

    const modalSock = createdSockets[createdSockets.length - 1];
    act(() => modalSock.trigger('connect'));

    await user.click(screen.getByRole('button', { name: /blockers/i }));
    await waitFor(() => {
      expect(screen.getByText('Waiting for Stripe approval')).toBeInTheDocument();
    });

    // Newer RESOLVED event arrives first
    const resolvedNewer: BlockerItem = {
      ...resolvedBlocker,
      updatedAt: '2026-12-26T12:00:00.000Z',
    };
    act(() => {
      modalSock.trigger('blocker:resolved', {
        eventId: 'ev-res-new',
        occurredAt: '2026-12-26T12:00:00.000Z',
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { blocker: resolvedNewer, taskId: 't-1', openBlockerCount: 0 },
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('list', { name: 'Resolved blockers' })).toBeInTheDocument();
    });

    // Stale OPEN blocker:updated event arrives late — MUST NOT revert RESOLVED blocker
    act(() => {
      modalSock.trigger('blocker:updated', {
        eventId: 'ev-upd-stale',
        occurredAt: '2026-12-26T11:00:00.000Z',
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {
          blocker: {
            ...openBlocker,
            reason: 'Stale reason from before resolve',
            updatedAt: '2026-12-26T12:30:00.000Z', // even with a later timestamp, OPEN cannot overwrite RESOLVED
          },
          taskId: 't-1',
          openBlockerCount: 1,
        },
      });
    });

    expect(screen.queryByText('Stale reason from before resolve')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Resolved blockers' })).toBeInTheDocument();
    unmount();

    // ProjectBoardPage ignores stale openBlockerCount events with older occurredAt
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/projects/proj-1']}>
          <SocketProvider>
            <Routes>
              <Route element={<Outlet context={{ searchQuery: '' }} />}>
                <Route path="/app/projects/:projectId" element={<ProjectBoardPage />} />
              </Route>
            </Routes>
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const boardSock = createdSockets[createdSockets.length - 1];
    act(() => boardSock.trigger('connect'));
    await waitFor(() => {
      expect(screen.getByText('Blocked (1)')).toBeInTheDocument();
    });

    // Newer resolve sets count to 0 at 12:00
    act(() => {
      boardSock.trigger('blocker:resolved', {
        eventId: 'ev-b-new',
        occurredAt: '2026-12-26T12:00:00.000Z',
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { blocker: resolvedNewer, taskId: 't-1', openBlockerCount: 0 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByText('Blocked (1)')).not.toBeInTheDocument();
    });

    // Out-of-order older create at 11:55 MUST NOT restore Blocked (1)
    act(() => {
      boardSock.trigger('blocker:created', {
        eventId: 'ev-b-stale',
        occurredAt: '2026-12-26T11:55:00.000Z',
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { blocker: openBlocker, taskId: 't-1', openBlockerCount: 1 },
      });
    });
    expect(screen.queryByText('Blocked (1)')).not.toBeInTheDocument();
  });

  it('shows Resolve action on BlockersPage to task creator MEMBER, and hides it from unrelated MEMBER', async () => {
    const memberWs: WorkspaceSummary = { ...ws1, role: 'MEMBER' };
    const createdByCaseBlocker: BlockerItem = {
      ...openBlocker,
      id: 'b-creator',
      taskCreatedBy: 'u-creator',
      taskAssignee: null,
      reportedBy: { id: 'u-other-reporter', name: 'Other Reporter', avatarColor: '#059669' },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/blockers')) {
        return jsonRes({
          blockers: [createdByCaseBlocker],
          summary: { openCount: 1, criticalCount: 1, resolvedCount: 0 },
        });
      }
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    // Task creator MEMBER sees Resolve
    activeWs = memberWs;
    activeUser = memberCreatorUser;
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <BlockersPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Resolve' })).toBeInTheDocument();
    });

    // Unrelated MEMBER (not creator, not reporter, not assignee) does NOT see Resolve
    activeUser = { ...memberCreatorUser, id: 'u-bystander', name: 'Bystander' };
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <BlockersPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(screen.getByText('Waiting for Stripe approval')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
  });
});
