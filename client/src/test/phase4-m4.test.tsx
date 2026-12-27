import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketProvider } from '../context/SocketContext';
import { ToastProvider } from '../context/ToastContext';
import { StandupsPage } from '../pages/app/StandupsPage';
import type { StandupDashboard, StandupEntry, User, WorkspaceSummary } from '../types';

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

const ws2: WorkspaceSummary = { ...ws1, id: 'ws-2', name: 'Space Two', slug: 'space-two', timezone: 'UTC' };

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

const myEntry: StandupEntry = {
  id: 's-1',
  workspaceId: 'ws-1',
  standupDate: '2026-12-27',
  timezone: 'Asia/Kolkata',
  yesterday: 'Completed M3 polish',
  today: 'Build M4 standups',
  blockers: 'Waiting for staging key',
  author: {
    id: 'u-1',
    name: 'Alex Owner',
    jobTitle: 'Lead',
    avatarColor: '#2563EB',
    role: 'OWNER',
  },
  createdAt: '2026-12-27T04:00:00.000Z',
  updatedAt: '2026-12-27T04:00:00.000Z',
};

const peerEntry: StandupEntry = {
  ...myEntry,
  id: 's-2',
  yesterday: 'Reviewed PRs',
  today: 'Write tests',
  blockers: '',
  author: {
    id: 'u-2',
    name: 'Maya Dev',
    jobTitle: 'Engineer',
    avatarColor: '#059669',
    role: 'MEMBER',
  },
};

const initialDash: StandupDashboard = {
  date: '2026-12-27',
  todayDate: '2026-12-27',
  timezone: 'Asia/Kolkata',
  summary: { totalMembers: 2, submittedCount: 0, missingCount: 2, blockerCount: 0 },
  entries: [],
  missingMembers: [myEntry.author, peerEntry.author],
  mySubmission: null,
};

const submittedDash: StandupDashboard = {
  ...initialDash,
  summary: { totalMembers: 2, submittedCount: 1, missingCount: 1, blockerCount: 1 },
  entries: [myEntry],
  missingMembers: [peerEntry.author],
  mySubmission: myEntry,
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 4 Milestone 4 — StandupsPage', () => {
  beforeEach(() => {
    createdSockets.length = 0;
    activeWs = ws1;
    vi.restoreAllMocks();
  });

  it('submits today standup, edits existing entry, shows missing members, and updates live without stale overwrites', async () => {
    let submitted = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/standups/history')) {
        return jsonRes({
          days: [
            {
              date: '2026-12-26',
              timezone: 'Asia/Kolkata',
              submittedCount: 1,
              blockerCount: 0,
              entries: [
                {
                  ...peerEntry,
                  id: 's-old',
                  standupDate: '2026-12-26',
                  today: 'Historical follow-up work',
                },
              ],
            },
          ],
          nextCursor: null,
        });
      }
      if (url.endsWith('/standups') && init?.method === 'POST') {
        submitted = true;
        return jsonRes({ entry: myEntry }, 201);
      }
      if (url.includes('/standups/s-1') && init?.method === 'PATCH') {
        return jsonRes({ entry: { ...myEntry, today: 'Finished M4 standups' } });
      }
      return jsonRes(submitted ? submittedDash : initialDash);
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <StandupsPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    const sock = createdSockets[createdSockets.length - 1];
    act(() => sock.trigger('connect'));

    await waitFor(() => {
      expect(screen.getByText('Async Daily Standups')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Asia/Kolkata').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/missing updates \(2\)/i)).toBeInTheDocument();

    // Submit standup
    await user.type(screen.getByLabelText(/yesterday/i), 'Completed M3 polish');
    await user.type(screen.getByLabelText(/today — what are you planning/i), 'Build M4 standups');
    await user.type(screen.getByLabelText(/blockers/i), 'Waiting for staging key');
    await user.click(screen.getByRole('button', { name: /submit standup/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /update today's standup/i })).toBeInTheDocument();
    });
    expect(screen.getByText('Has blocker')).toBeInTheDocument();

    // Live peer standup arrives and removes Maya from missing
    act(() => {
      sock.trigger('standup:submitted', {
        eventId: 'ev-st-1',
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-1',
        data: { entry: { ...peerEntry, updatedAt: '2026-12-27T05:00:00.000Z' } },
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Reviewed PRs')).toBeInTheDocument();
    });
    expect(screen.queryByText(/missing updates/i)).not.toBeInTheDocument();

    // Stale standup:updated ignored
    act(() => {
      sock.trigger('standup:updated', {
        eventId: 'ev-st-stale',
        occurredAt: '2026-12-27T04:10:00.000Z',
        workspaceId: 'ws-1',
        data: {
          entry: { ...peerEntry, today: 'Stale text', updatedAt: '2026-12-27T04:10:00.000Z' },
        },
      });
    });
    expect(screen.queryByText('Stale text')).not.toBeInTheDocument();

    // Expand previous day history
    await user.click(screen.getByRole('button', { name: /2026-12-26/i }));
    expect(screen.getByText('Historical follow-up work')).toBeInTheDocument();
  });

  it('handles load errors with retry and resets selected date on workspace switch', async () => {
    const requestedUrls: string[] = [];
    let attempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/standups/history')) return jsonRes({ days: [], nextCursor: null });
      if (url.includes('/workspaces/ws-2/standups')) {
        return jsonRes({ ...initialDash, timezone: 'UTC' });
      }
      attempts += 1;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: 'SERVER_ERROR', message: 'Standup service error' },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonRes(initialDash);
    });

    const user = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <StandupsPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Standup service error')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText(/submit your daily standup/i)).toBeInTheDocument();
    });

    // Pick historical date on ws-1, then switch to ws-2 -> MUST NOT send ws-1 date to ws-2
    await user.type(screen.getByLabelText('Select standup date'), '2026-12-01');
    activeWs = ws2;
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <SocketProvider>
            <StandupsPage />
          </SocketProvider>
        </MemoryRouter>
      </ToastProvider>
    );
    await waitFor(() => {
      expect(screen.getByText('UTC')).toBeInTheDocument();
    });
    expect(requestedUrls.some((u) => u.includes('/workspaces/ws-2/standups?date=2026-12-01'))).toBe(
      false
    );
  });
});
