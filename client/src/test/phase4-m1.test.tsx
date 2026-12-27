import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskCommentsModal } from '../components/app/TaskCommentsModal';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import type { Task, TaskDependencies, User, WorkspaceMember, WorkspaceSummary } from '../types';

type Listener = (...args: unknown[]) => void;

class FakeSocket {
  connected = false;
  listeners = new Map<string, Set<Listener>>();
  io = {
    on: vi.fn(),
    off: vi.fn(),
  };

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

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    workspaces: [ws1],
    activeWorkspace: ws1,
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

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

const taskMain: Task = {
  id: 't-main',
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  title: 'Ship API',
  description: '',
  status: 'TODO',
  priority: 'HIGH',
  assigneeId: 'u-1',
  assignee: { id: 'u-1', name: 'Alex Owner', email: 'alex@sync.dev', avatarColor: '#2563EB' },
  dueDate: null,
  createdBy: 'u-1',
  creatorName: 'Alex Owner',
  position: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const taskPrereq: Task = { ...taskMain, id: 't-pre', title: 'Write Schema' };
const taskOther: Task = { ...taskMain, id: 't-other', title: 'Configure CI' };
const taskDependent: Task = { ...taskMain, id: 't-dep', title: 'Deploy Frontend' };

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorRes(message: string, code: string, status: number) {
  return new Response(JSON.stringify({ success: false, error: { message, code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderModal(isArchived = false) {
  return render(
    <ToastProvider>
      <SocketProvider>
        <TaskCommentsModal
          isOpen={true}
          onClose={vi.fn()}
          workspaceId="ws-1"
          projectId="proj-1"
          task={taskMain}
          projectMembers={sampleMembers}
          projectTasks={[taskMain, taskPrereq, taskOther, taskDependent]}
          isArchived={isArchived}
          canModerate={true}
        />
      </SocketProvider>
    </ToastProvider>
  );
}

describe('Phase 4 Milestone 1 — TaskDependenciesSection', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    vi.restoreAllMocks();
  });

  it('shows empty state, retries after load error, and displays blocked prerequisites and dependents', async () => {
    const blockedState: TaskDependencies = {
      taskId: 't-main',
      prerequisites: [
        {
          id: 'edge-1',
          taskId: 't-pre',
          title: 'Write Schema',
          status: 'TODO',
          priority: 'HIGH',
          dueDate: null,
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      dependents: [
        {
          id: 'edge-2',
          taskId: 't-dep',
          title: 'Deploy Frontend',
          status: 'TODO',
          priority: 'MEDIUM',
          dueDate: null,
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      incompletePrerequisiteCount: 1,
      isBlocked: true,
    };

    let depCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/comments')) return jsonRes({ comments: [] });
      if (url.endsWith('/dependencies')) {
        depCalls += 1;
        if (depCalls === 1) return errorRes('Network blip', 'SERVER_ERROR', 500);
        return jsonRes(blockedState);
      }
      return jsonRes({});
    });

    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByRole('button', { name: /dependencies/i }));
    await waitFor(() => {
      expect(screen.getByText('Network blip')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText(/waiting on prerequisites/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Write Schema')).toBeInTheDocument();
    expect(screen.getByText('Deploy Frontend')).toBeInTheDocument();
    expect(screen.getByText('Blocked by (1)')).toBeInTheDocument();
    expect(screen.getByText('Blocks (1)')).toBeInTheDocument();
  });

  it('handles adding (including cycle error), removing, and archived read-only state', async () => {
    const emptyState: TaskDependencies = {
      taskId: 't-main',
      prerequisites: [],
      dependents: [],
      incompletePrerequisiteCount: 0,
      isBlocked: false,
    };
    const withPrereq: TaskDependencies = {
      taskId: 't-main',
      prerequisites: [
        {
          id: 'edge-1',
          taskId: 't-other',
          title: 'Configure CI',
          status: 'TODO',
          priority: 'HIGH',
          dueDate: null,
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      dependents: [],
      incompletePrerequisiteCount: 1,
      isBlocked: true,
    };

    let postAttempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/comments')) return jsonRes({ comments: [] });
      if (url.endsWith('/dependencies') && (!init?.method || init.method === 'GET')) {
        return jsonRes(emptyState);
      }
      if (url.endsWith('/dependencies') && init?.method === 'POST') {
        postAttempt += 1;
        if (postAttempt === 1) {
          return errorRes(
            'Adding "Write Schema" as a prerequisite would create a circular dependency.',
            'DEPENDENCY_CYCLE',
            409
          );
        }
        return jsonRes(withPrereq, 201);
      }
      if (url.includes('/dependencies/') && init?.method === 'DELETE') {
        return jsonRes(emptyState);
      }
      return jsonRes({});
    });

    const user = userEvent.setup();
    renderModal(false);

    await user.click(screen.getByRole('button', { name: /dependencies/i }));
    await waitFor(() => {
      expect(screen.getByText(/no prerequisite tasks/i)).toBeInTheDocument();
    });

    // Attempt cycle add -> inline alert shown
    await user.selectOptions(screen.getByLabelText('Select prerequisite task'), 't-pre');
    await user.click(screen.getByRole('button', { name: /add prerequisite/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/circular dependency/i);
    });

    // Add valid prerequisite
    await user.selectOptions(screen.getByLabelText('Select prerequisite task'), 't-other');
    await user.click(screen.getByRole('button', { name: /add prerequisite/i }));
    await waitFor(() => {
      expect(screen.getByText('Configure CI')).toBeInTheDocument();
    });
    expect(screen.getByText(/waiting on prerequisites/i)).toBeInTheDocument();

    // Remove prerequisite
    await user.click(screen.getByRole('button', { name: 'Remove prerequisite Configure CI' }));
    await waitFor(() => {
      expect(screen.getByText(/no prerequisite tasks/i)).toBeInTheDocument();
    });
  });

  it('hides mutation controls for archived projects and refreshes live on dependency:updated and task:updated', async () => {
    const initialState: TaskDependencies = {
      taskId: 't-main',
      prerequisites: [
        {
          id: 'edge-1',
          taskId: 't-pre',
          title: 'Write Schema',
          status: 'TODO',
          priority: 'HIGH',
          dueDate: null,
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      dependents: [],
      incompletePrerequisiteCount: 1,
      isBlocked: true,
    };
    const resolvedState: TaskDependencies = {
      ...initialState,
      prerequisites: [{ ...initialState.prerequisites[0], status: 'DONE' }],
      incompletePrerequisiteCount: 0,
      isBlocked: false,
    };

    let depGetCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/comments')) return jsonRes({ comments: [] });
      if (url.endsWith('/dependencies')) {
        depGetCount += 1;
        return jsonRes(depGetCount >= 2 ? resolvedState : initialState);
      }
      return jsonRes({});
    });

    const user = userEvent.setup();
    renderModal(true);

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await user.click(screen.getByRole('button', { name: /dependencies/i }));
    await waitFor(() => {
      expect(screen.getByText('Write Schema')).toBeInTheDocument();
    });

    // Archived read-only checks
    expect(screen.getByText(/read-only while this project is archived/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add prerequisite/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Remove prerequisite Write Schema' })
    ).not.toBeInTheDocument();

    // Live task:updated refreshes blocked banner away
    act(() => {
      sock.trigger('task:updated', {
        eventId: 'evt-t1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { task: { ...taskPrereq, status: 'DONE' } },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(/waiting on prerequisites/i)).not.toBeInTheDocument();
    });

    // Live dependency:updated triggers refetch
    const beforeDepEvt = depGetCount;
    act(() => {
      sock.trigger('dependency:updated', {
        eventId: 'evt-d1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: { taskId: 't-main', dependsOnTaskId: 't-pre', action: 'ADDED' },
      });
    });
    await waitFor(() => {
      expect(depGetCount).toBeGreaterThan(beforeDepEvt);
    });
  });
});
