import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../context/ToastContext';
import { ProjectBoardPage } from '../pages/app/ProjectBoardPage';
import { TeamPage } from '../pages/app/TeamPage';
import type { Project, Task, WorkspaceInvitation, WorkspaceMember, WorkspaceSummary } from '../types';

const mockUser = {
  id: 'u-owner',
  name: 'Alex Owner',
  email: 'alex@synczone.test',
  jobTitle: 'Product Lead',
  avatarColor: '#2563EB',
  activeWorkspaceId: 'ws-1',
  onboardingCompleted: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const mockWorkspace: WorkspaceSummary = {
  id: 'ws-1',
  name: 'Sync Team',
  slug: 'sync-team-123',
  description: 'Product workspace',
  ownerId: 'u-owner',
  role: 'OWNER',
  plan: 'FREE',
  subscriptionStatus: 'active',
  memberCount: 2,
  activeProjectCount: 1,
  limits: {
    maxWorkspaces: 1,
    maxMembersPerWorkspace: 5,
    maxActiveProjects: 3,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const mockProject: Project = {
  id: 'proj-1',
  workspaceId: 'ws-1',
  name: 'Launch Board',
  description: 'Phase 2 release',
  priority: 'HIGH',
  status: 'ACTIVE',
  startDate: null,
  endDate: null,
  createdBy: 'u-owner',
  memberIds: ['u-owner', 'u-member'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const mockMembers: WorkspaceMember[] = [
  {
    id: 'm-1',
    userId: 'u-owner',
    name: 'Alex Owner',
    email: 'alex@synczone.test',
    jobTitle: 'Product Lead',
    avatarColor: '#2563EB',
    role: 'OWNER',
    joinedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'm-2',
    userId: 'u-member',
    name: 'Maya Dev',
    email: 'maya@synczone.test',
    jobTitle: 'Engineer',
    avatarColor: '#059669',
    role: 'MEMBER',
    joinedAt: '2026-01-02T00:00:00.000Z',
  },
];

const mockInvitations: WorkspaceInvitation[] = [
  {
    id: 'inv-1',
    workspaceId: 'ws-1',
    email: 'sam@synczone.test',
    role: 'MEMBER',
    status: 'PENDING',
    invitedByName: 'Alex Owner',
    expiresAt: '2027-01-01T00:00:00.000Z',
    acceptedAt: null,
    revokedAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
  },
];

const initialTasks: Task[] = [
  {
    id: 't-1',
    workspaceId: 'ws-1',
    projectId: 'proj-1',
    title: 'Wire invitations API',
    description: 'Single-use hashed tokens',
    status: 'TODO',
    priority: 'URGENT',
    assigneeId: 'u-member',
    assignee: {
      id: 'u-member',
      name: 'Maya Dev',
      email: 'maya@synczone.test',
      avatarColor: '#059669',
    },
    dueDate: '2026-12-30T00:00:00.000Z',
    createdBy: 'u-owner',
    creatorName: 'Alex Owner',
    position: 0,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: 't-2',
    workspaceId: 'ws-1',
    projectId: 'proj-1',
    title: 'Review board styling',
    description: 'Ensure responsive layout',
    status: 'IN_PROGRESS',
    priority: 'LOW',
    assigneeId: null,
    assignee: null,
    dueDate: null,
    createdBy: 'u-owner',
    creatorName: 'Alex Owner',
    position: 0,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
];

let currentRole: 'OWNER' | 'ADMIN' | 'MEMBER' = 'OWNER';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    workspaces: [{ ...mockWorkspace, role: currentRole }],
    activeWorkspace: { ...mockWorkspace, role: currentRole },
    isLoading: false,
    refreshSession: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('../context/SocketContext', () => ({
  useSocket: () => ({
    connectionStatus: 'connected',
    reconnectCount: 0,
    onlineUserIds: [],
    subscribe: () => () => {},
    joinProject: () => () => {},
  }),
}));

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderKanban() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/app/projects/proj-1']}>
        <Routes>
          <Route element={<Outlet context={{ searchQuery: '' }} />}>
            <Route path="/app/projects/:projectId" element={<ProjectBoardPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  );
}

describe('ProjectBoardPage (Kanban)', () => {
  beforeEach(() => {
    currentRole = 'OWNER';
    vi.restoreAllMocks();
  });

  it('renders 4 columns, empty states, task metadata, and filters by priority & assignee', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/projects/proj-1')) {
        return jsonResponse({ project: mockProject, taskCounts: { TODO: 1, IN_PROGRESS: 1, REVIEW: 0, DONE: 0 } });
      }
      if (url.includes('/tasks')) {
        return jsonResponse({ tasks: initialTasks });
      }
      if (url.endsWith('/members')) {
        return jsonResponse({ members: mockMembers });
      }
      return jsonResponse({});
    });

    const user = userEvent.setup();
    renderKanban();

    await waitFor(() => {
      expect(screen.getByText('Wire invitations API')).toBeInTheDocument();
    });

    expect(screen.getByTestId('kanban-column-TODO')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-column-IN_PROGRESS')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-column-REVIEW')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-column-DONE')).toBeInTheDocument();

    expect(within(screen.getByTestId('kanban-column-REVIEW')).getByText(/no tasks in review/i)).toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-TODO')).getByText('URGENT')).toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-TODO')).getByText('Maya Dev')).toBeInTheDocument();

    // Filter by priority -> only URGENT remains
    await user.selectOptions(screen.getByLabelText('Filter by priority'), 'URGENT');
    expect(screen.getByText('Wire invitations API')).toBeInTheDocument();
    expect(screen.queryByText('Review board styling')).not.toBeInTheDocument();

    // Clear and filter by unassigned -> only LOW task remains
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await user.selectOptions(screen.getByLabelText('Filter by assignee'), 'unassigned');
    expect(screen.queryByText('Wire invitations API')).not.toBeInTheDocument();
    expect(screen.getByText('Review board styling')).toBeInTheDocument();
  });

  it('moves a task via accessible quick-status selector and via drag-and-drop', async () => {
    const patchCalls: Array<{ url: string; body: unknown }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH' && url.includes('/tasks/')) {
        const parsed = JSON.parse(String(init.body));
        patchCalls.push({ url, body: parsed });
        const targetId = url.split('/').pop();
        const found = initialTasks.find((t) => t.id === targetId)!;
        return jsonResponse({ task: { ...found, ...parsed } });
      }
      if (url.endsWith('/projects/proj-1')) {
        return jsonResponse({ project: mockProject, taskCounts: { TODO: 1, IN_PROGRESS: 1, REVIEW: 0, DONE: 0 } });
      }
      if (url.includes('/tasks')) {
        return jsonResponse({ tasks: initialTasks });
      }
      if (url.endsWith('/members')) {
        return jsonResponse({ members: mockMembers });
      }
      return jsonResponse({});
    });

    const user = userEvent.setup();
    renderKanban();

    await waitFor(() => {
      expect(screen.getByText('Wire invitations API')).toBeInTheDocument();
    });

    // Quick-status dropdown moves t-1 from TODO to REVIEW
    await user.selectOptions(
      screen.getByLabelText('Move Wire invitations API status'),
      'REVIEW'
    );

    await waitFor(() => {
      expect(within(screen.getByTestId('kanban-column-REVIEW')).getByText('Wire invitations API')).toBeInTheDocument();
    });
    expect(patchCalls[0].body).toEqual({ status: 'REVIEW' });

    // Drag-and-drop moves t-2 from IN_PROGRESS to DONE
    const cardTitle = screen.getByText('Review board styling');
    const draggableCard = cardTitle.closest('[draggable="true"]')!;
    const doneCol = screen.getByTestId('kanban-column-DONE');

    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(key: string, val: string) {
        this.data[key] = val;
      },
      getData(key: string) {
        return this.data[key] ?? '';
      },
      effectAllowed: 'move',
      dropEffect: 'move',
    };

    fireEvent.dragStart(draggableCard, { dataTransfer });
    fireEvent.dragOver(doneCol, { dataTransfer });
    fireEvent.drop(doneCol, { dataTransfer });

    await waitFor(() => {
      expect(within(doneCol).getByText('Review board styling')).toBeInTheDocument();
    });
    expect(patchCalls[1].body).toEqual({ status: 'DONE' });
  });
});

describe('TeamPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows members, quota, invitations, and role controls for OWNER', async () => {
    currentRole = 'OWNER';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/members')) return jsonResponse({ members: mockMembers });
      if (url.endsWith('/invitations')) return jsonResponse({ invitations: mockInvitations });
      return jsonResponse({});
    });

    render(
      <ToastProvider>
        <MemoryRouter>
          <TeamPage />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Maya Dev')).toBeInTheDocument();
    });
    expect(screen.getByText('sam@synczone.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /invite member/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Role for Maya Dev')).toBeInTheDocument();
    expect(screen.getByText(/2 active \+ 1 pending of 5 seats/i)).toBeInTheDocument();
  });

  it('hides invite and role-management controls for MEMBER role', async () => {
    currentRole = 'MEMBER';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/members')) return jsonResponse({ members: mockMembers });
      return jsonResponse({});
    });

    render(
      <ToastProvider>
        <MemoryRouter>
          <TeamPage />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Maya Dev')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /invite member/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Role for Maya Dev')).not.toBeInTheDocument();
    expect(screen.queryByText(/invitations \(/i)).not.toBeInTheDocument();
  });
});
