import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { DecisionsPage } from '../pages/app/DecisionsPage';
import { RisksPage } from '../pages/app/RisksPage';
import type { DecisionItem, Project, RiskOverview, User, WorkspaceSummary } from '../types';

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

const mockOwner: User = {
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
  timezone: 'Asia/Kolkata',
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
let activeUser = mockOwner;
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
  name: 'Core Platform',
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

const sampleDecision: DecisionItem = {
  id: 'd-1',
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  projectName: 'Core Platform',
  title: 'Adopt MongoDB Transactions',
  context: 'Need cycle-free concurrent dependency writes.',
  optionsConsidered: 'Lease lock vs transactions',
  finalDecision: 'Use snapshot transactions.',
  reasoning: 'Strongest atomicity guarantee.',
  status: 'ACTIVE',
  version: 2,
  createdBy: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
  updatedBy: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
  revisionCount: 1,
  revisions: [
    {
      version: 1,
      title: 'Initial Lock Approach',
      context: 'Need locking',
      optionsConsidered: '',
      finalDecision: 'Use lease lock',
      reasoning: '',
      status: 'ACTIVE',
      projectId: 'proj-1',
      projectName: 'Core Platform',
      editedBy: { id: 'u-1', name: 'Alex Owner', avatarColor: '#2563EB' },
      editedAt: '2026-12-26T10:00:00.000Z',
    },
  ],
  createdAt: '2026-12-26T10:00:00.000Z',
  updatedAt: '2026-12-27T10:00:00.000Z',
};

const sampleRiskOverview: RiskOverview = {
  timezone: 'Asia/Kolkata',
  todayDate: '2026-12-27',
  rules: {
    overdueBonus: 4,
    dueTodayBonus: 3,
    dueSoonBonus: 2,
    dueSoonWindowDays: 3,
    openBlockerBonus: 2.5,
    incompleteDependencyBonus: 1.5,
    urgentPriorityBonus: 2,
    highPriorityBonus: 1,
    todoUrgentWindowBonus: 0.5,
    criticalThreshold: 6,
    highThreshold: 4,
    mediumThreshold: 2,
  },
  summary: {
    totalActiveTasks: 3,
    onTrackCount: 2,
    criticalCount: 1,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
  },
  risks: [
    {
      taskId: 't-1',
      projectId: 'proj-1',
      projectName: 'Core Platform',
      title: 'Fix SSL Renewal',
      status: 'TODO',
      priority: 'URGENT',
      dueDate: '2026-12-26T00:00:00.000Z',
      dueDateKey: '2026-12-26',
      daysUntilDue: -1,
      assignee: { id: 'u-2', name: 'Maya Dev', avatarColor: '#059669' },
      openBlockerCount: 1,
      incompletePrerequisiteCount: 1,
      score: 9.5,
      level: 'CRITICAL',
      reasons: ['Overdue by 1 day (due 2026-12-26 Asia/Kolkata)', '1 open blocker unresolved'],
    },
  ],
  generatedAt: '2026-12-27T10:00:00.000Z',
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 4 Milestone 5 — DecisionsPage & RisksPage', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    activeWs = ws1;
    activeUser = mockOwner;
    vi.restoreAllMocks();
  });

  it('shows decision details and revision history, hides edit for other MEMBERs, and ignores stale socket versions', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/decisions/d-1')) return jsonRes({ decision: sampleDecision });
      if (url.includes('/decisions')) return jsonRes({ decisions: [sampleDecision] });
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    const user = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <DecisionsPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Adopt MongoDB Transactions')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /edit decision adopt mongodb/i })).toBeInTheDocument();

    // Open details & revision history
    await user.click(screen.getByRole('button', { name: /view & history/i }));
    await waitFor(() => {
      expect(screen.getByText('Initial Lock Approach')).toBeInTheDocument();
    });

    // Stale version 1 socket update must NOT overwrite v2
    act(() => {
      sock.trigger('decision:updated', {
        eventId: 'ev-d-stale',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { decision: { ...sampleDecision, version: 1, title: 'Stale V1 Title' } },
      });
    });
    expect(screen.queryByText('Stale V1 Title')).not.toBeInTheDocument();

    // Switch to another MEMBER -> Edit button hidden
    activeWs = { ...ws1, role: 'MEMBER' };
    activeUser = { ...mockOwner, id: 'u-bystander', name: 'Bystander' };
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <DecisionsPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /edit decision adopt mongodb/i })
      ).not.toBeInTheDocument();
    });
  });

  it('renders deadline risks, rules toggle, sends idempotent alerts, and refreshes on dependency/blocker events', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/risks/notify') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            message: 'Sent 1 new deadline risk alert.',
            data: { alertedCount: 1, todayDate: '2026-12-27' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/risks')) return jsonRes(sampleRiskOverview);
      if (url.endsWith('/projects')) return jsonRes({ projects: [sampleProject] });
      return jsonRes({});
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <RisksPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Deadline Risk Detection')).toBeInTheDocument();
    });
    expect(screen.getByText(/Fix SSL Renewal/)).toBeInTheDocument();
    expect(screen.getByText(/Asia\/Kolkata · 2026-12-27/)).toBeInTheDocument();

    // Expand rules explanation
    await user.click(screen.getByRole('button', { name: /how deadline risks are scored/i }));
    expect(screen.getByText(/Levels: CRITICAL/i)).toBeInTheDocument();

    // Send alerts button
    await user.click(screen.getByRole('button', { name: /send risk alerts/i }));
    await waitFor(() => {
      expect(screen.getByText('Sent 1 new deadline risk alert.')).toBeInTheDocument();
    });

    // Live dependency:updated triggers quiet refresh
    const callsBefore = fetchSpy.mock.calls.length;
    act(() => {
      sock.trigger('dependency:updated', {
        eventId: 'ev-r-dep',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        data: {},
      });
    });
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });
});
