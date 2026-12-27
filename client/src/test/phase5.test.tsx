import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../context/ToastContext';
import { BillingPage } from '../pages/app/BillingPage';
import type { BillingOverview, WorkspaceSummary } from '../types';

const wsOwner: WorkspaceSummary = {
  id: 'ws-1',
  name: 'Alpha Studio',
  slug: 'alpha-studio',
  description: '',
  timezone: 'Asia/Kolkata',
  ownerId: 'u-1',
  role: 'OWNER',
  plan: 'FREE',
  subscriptionStatus: 'active',
  memberCount: 2,
  activeProjectCount: 3,
  limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

let activeWs = wsOwner;
const refreshSessionMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-1', name: 'Owner User', email: 'owner@sync.dev', avatarColor: '#2563EB' },
    workspaces: [activeWs],
    activeWorkspace: activeWs,
    isLoading: false,
    refreshSession: refreshSessionMock,
  }),
}));

const basePlans: BillingOverview['plans'] = [
  {
    id: 'FREE',
    name: 'Free',
    tagline: 'Starter plan',
    monthlyPriceUSD: 0,
    annualPriceUSD: 0,
    monthlyPriceINR: 0,
    annualPriceINR: 0,
    limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
    features: ['1 workspace', 'Up to 5 members'],
  },
  {
    id: 'PRO',
    name: 'Pro',
    tagline: 'Growing teams',
    monthlyPriceUSD: 12,
    annualPriceUSD: 9,
    monthlyPriceINR: 999,
    annualPriceINR: 749,
    limits: { maxWorkspaces: 5, maxMembersPerWorkspace: 20, maxActiveProjects: 15 },
    features: ['Up to 5 workspaces', 'Workload export'],
    highlighted: true,
  },
  {
    id: 'TEAM',
    name: 'Team',
    tagline: 'Larger organizations',
    monthlyPriceUSD: 24,
    annualPriceUSD: 19,
    monthlyPriceINR: 1999,
    annualPriceINR: 1599,
    limits: { maxWorkspaces: 20, maxMembersPerWorkspace: 100, maxActiveProjects: 100 },
    features: ['Up to 20 workspaces', 'Audit export'],
  },
];

const freeBilling: BillingOverview = {
  workspaceId: 'ws-1',
  workspaceName: 'Alpha Studio',
  subscription: {
    plan: 'FREE',
    effectivePlan: 'FREE',
    status: 'active',
    effectiveStatus: 'active',
    billingCycle: 'monthly',
    provider: 'none',
    isDemo: false,
    isDegradedToFree: false,
    degradationReason: null,
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    gracePeriodEndsAt: null,
    planVersion: 1,
    lastPaymentAt: null,
    lastPaymentAmount: null,
    lastPaymentCurrency: null,
  },
  entitlements: {
    coreKanban: true,
    taskDependencies: true,
    blockerDetection: true,
    workloadBalancer: true,
    asyncStandups: true,
    decisionLog: true,
    deadlineRisks: true,
    customRetentionHistory: false,
    advancedAnalyticsExport: false,
    prioritySupport: false,
    advancedTeamControls: false,
    auditExport: false,
  },
  usage: {
    ownedWorkspaces: 1,
    maxWorkspaces: 1,
    members: 2,
    pendingInvitations: 1,
    reservedSeats: 3,
    maxMembersPerWorkspace: 5,
    activeProjects: 3,
    archivedProjects: 1,
    maxActiveProjects: 3,
  },
  provider: {
    activeProvider: 'demo',
    mode: 'demo',
    demoModeEnabled: true,
    razorpayConfigured: false,
    razorpayWebhookConfigured: false,
    razorpayMode: 'unconfigured',
  },
  plans: basePlans,
  history: [],
};

const proBilling: BillingOverview = {
  ...freeBilling,
  subscription: {
    ...freeBilling.subscription,
    plan: 'PRO',
    effectivePlan: 'PRO',
    billingCycle: 'annual',
    provider: 'demo',
    isDemo: true,
    currentPeriodEnd: '2027-12-27T00:00:00.000Z',
    planVersion: 2,
  },
  entitlements: {
    ...freeBilling.entitlements,
    customRetentionHistory: true,
    advancedAnalyticsExport: true,
    prioritySupport: true,
  },
  usage: {
    ...freeBilling.usage,
    maxWorkspaces: 5,
    maxMembersPerWorkspace: 20,
    maxActiveProjects: 15,
  },
  history: [
    {
      id: 'ev-1',
      eventType: 'PLAN_UPGRADED',
      provider: 'demo',
      plan: 'PRO',
      previousPlan: 'FREE',
      billingCycle: 'annual',
      amount: 898800,
      currency: 'INR',
      status: 'succeeded',
      isDemo: true,
      summary: '[DEMO] Upgraded plan from Free to Pro (annual) — no real charge',
      actorName: 'Owner User',
      createdAt: '2026-12-27T10:00:00.000Z',
    },
  ],
};

function jsonRes(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 5 — BillingPage', () => {
  beforeEach(() => {
    activeWs = wsOwner;
    refreshSessionMock.mockClear();
    vi.restoreAllMocks();
  });

  it('renders DEMO MODE banner, usage meters, limit warnings, toggles cycle/currency, and completes demo upgrade', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/billing/demo-change') && init?.method === 'POST') {
        return jsonRes({ billing: proBilling });
      }
      if (url.endsWith('/billing')) return jsonRes({ billing: freeBilling });
      return jsonRes({});
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <BillingPage />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Billing & Plans')).toBeInTheDocument();
    });
    expect(screen.getByText(/DEMO MODE — Development Billing Active/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Limit reached/i)).toHaveLength(2); // workspaces + active projects
    expect(screen.getByText('₹999')).toBeInTheDocument();

    // Switch to annual + USD
    await user.click(screen.getByRole('button', { name: /annual/i }));
    await user.click(screen.getByRole('button', { name: /usd/i }));
    expect(screen.getByText('$9')).toBeInTheDocument();

    // Trigger demo upgrade flow
    await user.click(screen.getByRole('button', { name: /upgrade to pro/i }));
    expect(screen.getByRole('button', { name: /confirm demo upgrade/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /confirm demo upgrade/i }));

    await waitFor(() => {
      expect(refreshSessionMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/Upgraded plan from Free to Pro/i)).toBeInTheDocument();
  });

  it('shows read-only controls for MEMBER/ADMIN and handles load failure with Retry', async () => {
    activeWs = { ...wsOwner, role: 'MEMBER' };
    let shouldFail = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (shouldFail) {
        shouldFail = false;
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: 'SERVER_ERROR', message: 'Billing unavailable.' },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonRes({ billing: freeBilling });
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <BillingPage />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Billing unavailable.')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByText(/Only the workspace/i)).toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: /owner only/i }).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/Payment history is visible only to workspace owners and admins/i)
    ).toBeInTheDocument();
  });
});
