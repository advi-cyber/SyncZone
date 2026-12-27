import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { WorkloadPage } from '../pages/app/WorkloadPage';
import type { Project, User, WorkloadOverview, WorkspaceSummary } from '../types';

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
  memberCount: 2,
  activeProjectCount: 1,
  limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ws2: WorkspaceSummary = { ...ws1, id: 'ws-2', name: 'Space Two', slug: 'space-two' };

let activeWs = ws1;
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    workspaces: [ws1, ws2],
    activeWorkspace: activeWs,
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

const sampleProject: Project = {
  id: 'proj-1',
  workspaceId: 'ws-1',
  name: 'Launch Board',
  description: '',
  priority: 'HIGH',
  status: 'ACTIVE',
  startDate: null,
  endDate: null,
  createdBy: 'u-1',
  memberIds: ['u-1', 'u-2'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleOverview: WorkloadOverview = {
  scope: { type: 'WORKSPACE', projectId: null, projectName: null },
  formula: {
    priorityWeights: { LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 },
    statusBonuses: { TODO: 0, IN_PROGRESS: 1, REVIEW: 0.5, DONE: 0 },
    overdueBonus: 2,
    dueSoonBonus: 1,
    dueSoonWindowDays: 3,
    openBlockerBonus: 1.5,
    overloadedAbsoluteThreshold: 8,
    overloadedDeltaAboveAverage: 3,
    overloadedMinWithDelta: 6,
    underutilizedDeltaBelowAverage: 3,
    underutilizedAbsoluteMax: 2,
    timezoneNote: 'UTC calendar day boundaries',
  },
  summary: {
    memberCount: 2,
    totalActiveTasks: 4,
    unassignedActiveTasks: 1,
    totalActiveScore: 11,
    teamAverageScore: 5.5,
    overloadedCount: 1,
    balancedCount: 0,
    underutilizedCount: 1,
  },
  members: [
    {
      userId: 'u-1',
      name: 'Alex Owner',
      jobTitle: 'Lead',
      avatarColor: '#2563EB',
      role: 'OWNER',
      activeScore: 11,
      level: 'OVERLOADED',
      reasons: ['11 active pts exceeds threshold (8 pts)', '1 overdue task'],
      activeTaskCount: 3,
      inProgressCount: 1,
      completedCount: 2,
      overdueCount: 1,
      dueSoonCount: 0,
      blockedTaskCount: 1,
      highPriorityCount: 2,
      activeTasks: [
        {
          id: 't-1',
          projectId: 'proj-1',
          projectName: 'Launch Board',
          title: 'Update Changelog',
          status: 'TODO',
          priority: 'MEDIUM',
          dueDate: null,
          score: 2,
          scoreBreakdown: {
            base: 2,
            statusBonus: 0,
            dueBonus: 0,
            blockerBonus: 0,
            total: 2,
            isOverdue: false,
            isDueSoon: false,
            openBlockerCount: 0,
          },
          incompletePrerequisiteCount: 0,
          updatedAt: '2026-12-26T10:00:00.000Z',
        },
      ],
    },
    {
      userId: 'u-2',
      name: 'Maya Dev',
      jobTitle: 'Engineer',
      avatarColor: '#059669',
      role: 'MEMBER',
      activeScore: 0,
      level: 'UNDERUTILIZED',
      reasons: ['No active assigned tasks'],
      activeTaskCount: 0,
      inProgressCount: 0,
      completedCount: 1,
      overdueCount: 0,
      dueSoonCount: 0,
      blockedTaskCount: 0,
      highPriorityCount: 0,
      activeTasks: [],
    },
  ],
  recommendations: [
    {
      id: 't-1->u-2',
      task: {
        id: 't-1',
        projectId: 'proj-1',
        projectName: 'Launch Board',
        title: 'Update Changelog',
        status: 'TODO',
        priority: 'MEDIUM',
        dueDate: null,
        score: 2,
        scoreBreakdown: {
          base: 2,
          statusBonus: 0,
          dueBonus: 0,
          blockerBonus: 0,
          total: 2,
          isOverdue: false,
          isDueSoon: false,
          openBlockerCount: 0,
        },
        incompletePrerequisiteCount: 2,
        updatedAt: '2026-12-26T10:00:00.000Z',
      },
      fromMember: {
        id: 'u-1',
        name: 'Alex Owner',
        avatarColor: '#2563EB',
        activeScore: 11,
        projectedScore: 9,
      },
      toMember: {
        id: 'u-2',
        name: 'Maya Dev',
        avatarColor: '#059669',
        activeScore: 0,
        projectedScore: 2,
      },
      scoreTransferred: 2,
      reasons: [
        'Alex Owner is overloaded at 11 pts (team avg 5.5 pts).',
        'Maya Dev is assigned to "Launch Board" with 0 pts (lower workload).',
      ],
    },
  ],
  generatedAt: '2026-12-26T12:00:00.000Z',
};

const emptyOverview: WorkloadOverview = {
  ...sampleOverview,
  summary: {
    memberCount: 1,
    totalActiveTasks: 0,
    unassignedActiveTasks: 0,
    totalActiveScore: 0,
    teamAverageScore: 0,
    overloadedCount: 0,
    balancedCount: 0,
    underutilizedCount: 1,
  },
  members: [sampleOverview.members[1]],
  recommendations: [],
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 4 Milestone 3 — WorkloadPage', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    activeWs = ws1;
    vi.restoreAllMocks();
  });

  it('renders workload indicators, formula toggle, requires explicit confirmation before reassigning, and refreshes on live events', async () => {
    let reassignCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/workspaces/ws-2/workload')) return jsonRes(emptyOverview);
      if (url.includes('/workload/reassign') && init?.method === 'POST') {
        reassignCalls += 1;
        return jsonRes({ task: { id: 't-1', assigneeId: 'u-2' } });
      }
      if (url.includes('/workspaces/ws-1/workload')) return jsonRes(sampleOverview);
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    const user = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <WorkloadPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Smart Workload Balancer')).toBeInTheDocument();
    });
    expect(screen.getByText('Overloaded')).toBeInTheDocument();
    expect(screen.getByText('Underutilized')).toBeInTheDocument();
    expect(screen.getByText(/3 active · 2 done/i)).toBeInTheDocument();
    expect(screen.getByText('Waiting on 2 prereqs')).toBeInTheDocument();

    // Formula disclosure expands
    await user.click(screen.getByRole('button', { name: /how workload points/i }));
    expect(screen.getByText(/Task Base \(Priority\)/i)).toBeInTheDocument();

    // Cancelling confirmation modal does NOT call reassign API
    await user.click(screen.getByRole('button', { name: /review & reassign/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(reassignCalls).toBe(0);

    // Confirming calls POST /workload/reassign
    await user.click(screen.getByRole('button', { name: /review & reassign/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm reassignment' }));
    await waitFor(() => {
      expect(reassignCalls).toBe(1);
    });

    // Live blocker:resolved triggers quiet refresh
    const beforeEvt = fetchSpy.mock.calls.length;
    act(() => {
      sock.trigger('blocker:resolved', {
        eventId: 'ev-wl-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {},
      });
    });
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(beforeEvt);
    });

    // Switching workspace resets to ws-2 empty recommendations
    activeWs = ws2;
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <WorkloadPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(screen.getByText(/no reassignment recommendations right now/i)).toBeInTheDocument();
    });
  });

  it('handles load error with retry and 409 REASSIGN_CONFLICT cleanly', async () => {
    let workloadAttempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/workload/reassign') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: 'REASSIGN_CONFLICT',
              message: 'This task was updated or reassigned by someone else.',
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/workload')) {
        workloadAttempts += 1;
        if (workloadAttempts === 1) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { code: 'SERVER_ERROR', message: 'Workload service unavailable' },
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return jsonRes(sampleOverview);
      }
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <WorkloadPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Workload service unavailable')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText('Alex Owner')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /review & reassign/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm reassignment' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(
      screen.getByText('This task was updated or reassigned by someone else.')
    ).toBeInTheDocument();
  });

  it('clears projectFilter synchronously on workspace switch without firing a stale cross-workspace request', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/workspaces/ws-2/workload')) return jsonRes(emptyOverview);
      if (url.includes('/workspaces/ws-2/projects')) return jsonRes({ projects: [] });
      if (url.includes('/workspaces/ws-1/workload')) return jsonRes(sampleOverview);
      if (url.includes('/workspaces/ws-1/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    const user = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <WorkloadPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Filter workload by project')).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText('Filter workload by project'), 'proj-1');
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/workspaces/ws-1/workload?projectId=proj-1'))).toBe(
        true
      );
    });

    // Switch to ws-2 -> MUST NEVER request /workspaces/ws-2/workload?projectId=proj-1
    activeWs = ws2;
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <WorkloadPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/workspaces/ws-2/workload'))).toBe(true);
    });
    expect(requestedUrls.some((u) => u.includes('/workspaces/ws-2/workload?projectId=proj-1'))).toBe(
      false
    );
  });
});
