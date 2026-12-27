import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CreditCard,
  Download,
  FlaskConical,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { billingApi } from '../../services/endpoints';
import type { BillingCycle, BillingOverview, PlanCurrency, PlanDefinition, PlanTier } from '../../types';

const PLAN_RANK: Record<PlanTier, number> = {
  FREE: 0,
  PRO: 1,
  TEAM: 2,
};

function formatCurrencyMinor(amountMinor: number, currency: PlanCurrency): string {
  const major = amountMinor / 100;
  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: major % 1 === 0 ? 0 : 2,
    }).format(major);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: major % 1 === 0 ? 0 : 2,
  }).format(major);
}

function formatPlanPrice(plan: PlanDefinition, cycle: BillingCycle, currency: PlanCurrency): string {
  const val =
    currency === 'INR'
      ? cycle === 'annual'
        ? plan.annualPriceINR ?? 0
        : plan.monthlyPriceINR ?? 0
      : cycle === 'annual'
        ? plan.annualPriceUSD
        : plan.monthlyPriceUSD;

  if (val === 0) return currency === 'INR' ? '₹0' : '$0';
  return currency === 'INR' ? `₹${val.toLocaleString('en-IN')}` : `$${val}`;
}

function statusBadgeVariant(status: string): 'emerald' | 'amber' | 'rose' | 'neutral' {
  if (status === 'active' || status === 'trialing') return 'emerald';
  if (status === 'past_due') return 'amber';
  if (status === 'canceled' || status === 'expired') return 'rose';
  return 'neutral';
}

function formatStatusLabel(status: string): string {
  if (status === 'past_due') return 'Past due';
  if (status === 'canceled') return 'Canceled';
  if (status === 'expired') return 'Expired';
  if (status === 'trialing') return 'Trialing';
  return 'Active';
}

function UsageMeter({
  label,
  used,
  limit,
  helper,
}: {
  label: string;
  used: number;
  limit: number;
  helper?: string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const atLimit = used >= limit;
  const nearLimit = !atLimit && pct >= 80;

  return (
    <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{label}</span>
        <span
          className={[
            'text-sm font-semibold tabular-nums',
            atLimit ? 'text-rose-700' : nearLimit ? 'text-amber-700' : 'text-slate-900',
          ].join(' ')}
        >
          {used} / {limit}
        </span>
      </div>
      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/90">
        <div
          className={[
            'h-full rounded-full transition-all',
            atLimit ? 'bg-rose-500' : nearLimit ? 'bg-amber-500' : 'bg-blue-600',
          ].join(' ')}
          style={{ width: `${pct}%` }}
        />
      </div>
      {helper && <p className="mt-2 text-xs text-slate-500">{helper}</p>}
      {atLimit && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Limit reached. Upgrade to increase capacity.
        </p>
      )}
    </div>
  );
}

export function BillingPage() {
  const { activeWorkspace, refreshSession } = useAuth();
  const { success, error: showError } = useToast();

  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [currency, setCurrency] = useState<PlanCurrency>('INR');

  // Confirmation dialogs
  const [confirmUpgradePlan, setConfirmUpgradePlan] = useState<PlanDefinition | null>(null);
  const [confirmDowngradePlan, setConfirmDowngradePlan] = useState<PlanTier | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const isOwner = activeWorkspace?.role === 'OWNER';
  const canExportAudit =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const loadBilling = useCallback(async () => {
    if (!activeWorkspace?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await billingApi.getOverview(activeWorkspace.id);
      setBilling(res.data.billing);
      setCycle(res.data.billing.subscription.billingCycle);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load billing information.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace?.id]);

  useEffect(() => {
    setBilling(null);
    loadBilling();
  }, [loadBilling]);

  async function handleConfirmPlanChange() {
    if (!activeWorkspace || !confirmUpgradePlan || !billing) return;
    setSubmitting(true);
    try {
      if (billing.provider.activeProvider === 'razorpay') {
        const res = await billingApi.createCheckout(activeWorkspace.id, {
          plan: confirmUpgradePlan.id as 'PRO' | 'TEAM',
          billingCycle: cycle,
          currency,
        });
        success(
          'Razorpay order created',
          `Order ${res.data.checkout.orderId} ready (${res.data.checkout.mode.toUpperCase()} mode). Complete payment verification via your Razorpay checkout integration.`
        );
        await loadBilling();
      } else if (billing.provider.demoModeEnabled) {
        const res = await billingApi.demoChange(activeWorkspace.id, {
          plan: confirmUpgradePlan.id,
          billingCycle: cycle,
        });
        setBilling(res.data.billing);
        await refreshSession();
        success(
          'Demo plan updated',
          `Switched to ${confirmUpgradePlan.name} in DEMO MODE. No real charge occurred.`
        );
      } else {
        showError('No payment provider is configured for this environment.');
      }
      setConfirmUpgradePlan(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not update subscription plan.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDowngrade() {
    if (!activeWorkspace || !confirmDowngradePlan) return;
    setSubmitting(true);
    try {
      const res = await billingApi.downgrade(activeWorkspace.id, {
        targetPlan: confirmDowngradePlan as 'FREE' | 'PRO',
        billingCycle: cycle,
      });
      setBilling(res.data.billing);
      await refreshSession();
      success(
        'Plan downgraded',
        `Workspace moved to ${confirmDowngradePlan}. All existing data has been preserved.`
      );
      setConfirmDowngradePlan(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not downgrade plan.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancel() {
    if (!activeWorkspace) return;
    setSubmitting(true);
    try {
      const res = await billingApi.cancel(activeWorkspace.id, cancelImmediate);
      setBilling(res.data.billing);
      await refreshSession();
      success(
        'Subscription canceled',
        cancelImmediate
          ? 'Reverted to Free plan limits immediately. Your data is safe.'
          : 'Your paid plan will end after the current billing period.'
      );
      setConfirmCancelOpen(false);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not cancel subscription.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReactivate() {
    if (!activeWorkspace) return;
    setSubmitting(true);
    try {
      const res = await billingApi.reactivate(activeWorkspace.id);
      setBilling(res.data.billing);
      await refreshSession();
      success('Subscription reactivated', 'Paid access will continue normally.');
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not reactivate subscription.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExport(kind: 'workload' | 'standups' | 'audit') {
    if (!activeWorkspace) return;
    setExportingKey(kind);
    try {
      const res =
        kind === 'workload'
          ? await billingApi.exportWorkload(activeWorkspace.id)
          : kind === 'standups'
            ? await billingApi.exportStandups(activeWorkspace.id)
            : await billingApi.exportAudit(activeWorkspace.id);

      const blob = new Blob([JSON.stringify(res.data.export, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `synczone-${kind}-export.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      success('Export downloaded', `Your ${kind} export is ready.`);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Export unavailable on your current plan.');
    } finally {
      setExportingKey(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-44 w-full" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      </div>
    );
  }

  if (error || !billing) {
    return (
      <Card>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error || 'Billing details could not be loaded.'}</span>
          </div>
          <Button variant="secondary" size="sm" onClick={loadBilling}>
            <RefreshCw className="h-4 w-4" />
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  const sub = billing.subscription;
  const activePlanDef = billing.plans.find((p) => p.id === sub.effectivePlan) ?? billing.plans[0];
  const anyOverLimit =
    billing.usage.ownedWorkspaces > billing.usage.maxWorkspaces ||
    billing.usage.reservedSeats > billing.usage.maxMembersPerWorkspace ||
    billing.usage.activeProjects > billing.usage.maxActiveProjects;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Billing & Plans</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage subscription limits, entitlements, and billing history for{' '}
            <span className="font-medium text-slate-700">{billing.workspaceName}</span>.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={loadBilling}>
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {/* Mode Banner */}
      {billing.provider.demoModeEnabled && !billing.provider.razorpayConfigured && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-sm text-amber-900">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">DEMO MODE — Development Billing Active</p>
            <p className="mt-0.5 text-xs text-amber-800">
              No live Razorpay credentials are configured. Plan changes made here are simulated for
              testing and do <strong>not</strong> charge any payment method. Configure Razorpay keys
              on the server for real payments.
            </p>
          </div>
        </div>
      )}

      {billing.provider.razorpayConfigured && billing.provider.razorpayMode === 'test' && (
        <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/90 px-4 py-3 text-sm text-blue-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          <p className="text-xs">
            <strong>Razorpay Test Mode</strong> is active. Use test cards/UPI only; no real money
            is charged.
          </p>
        </div>
      )}

      {/* Read-only role notice */}
      {!isOwner && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          Only the workspace <strong>OWNER</strong> can upgrade, downgrade, or cancel the
          subscription.
        </div>
      )}

      {/* Degraded / Over-limit Warning */}
      {(sub.isDegradedToFree || anyOverLimit) && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div className="text-xs leading-relaxed">
            {sub.isDegradedToFree && (
              <p className="font-semibold">
                Your {sub.plan} subscription is {formatStatusLabel(sub.effectiveStatus).toLowerCase()}
                . Effective limits have fallen back to Free — no workspace data was deleted.
              </p>
            )}
            {anyOverLimit && (
              <p className="mt-0.5">
                Current usage exceeds your active plan limits. You can keep viewing existing data,
                but creating additional items requires freeing capacity or upgrading.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Current Subscription Summary */}
      <Card>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CreditCard className="h-4 w-4 text-blue-600" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Current Plan
              </span>
              <Badge variant={statusBadgeVariant(sub.effectiveStatus)}>
                {formatStatusLabel(sub.effectiveStatus)}
              </Badge>
              {sub.isDemo && <Badge variant="amber">DEMO MODE</Badge>}
            </div>
            <h2 className="mt-2 text-2xl font-bold text-slate-900">{activePlanDef.name}</h2>
            <p className="mt-1 text-sm text-slate-500">{activePlanDef.tagline}</p>

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-600">
              <span>
                Billing cycle: <strong className="capitalize text-slate-900">{sub.billingCycle}</strong>
              </span>
              {sub.currentPeriodEnd && (
                <span>
                  {sub.cancelAtPeriodEnd ? 'Access ends: ' : 'Renews: '}
                  <strong className="text-slate-900">
                    {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                  </strong>
                </span>
              )}
              {sub.gracePeriodEndsAt && sub.effectiveStatus === 'past_due' && (
                <span className="text-amber-700">
                  Grace period until{' '}
                  <strong>{new Date(sub.gracePeriodEndsAt).toLocaleDateString()}</strong>
                </span>
              )}
              <span>
                Provider:{' '}
                <strong className="capitalize text-slate-900">
                  {sub.provider === 'none' ? 'Free tier' : sub.provider}
                </strong>
              </span>
            </div>
          </div>

          {isOwner && sub.plan !== 'FREE' && (
            <div className="flex flex-wrap gap-2">
              {(sub.cancelAtPeriodEnd || sub.status === 'canceled') && !sub.isDegradedToFree ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleReactivate}
                  disabled={submitting}
                >
                  <RotateCcw className="h-4 w-4" />
                  Reactivate
                </Button>
              ) : (
                !sub.isDegradedToFree && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setCancelImmediate(false);
                      setConfirmCancelOpen(true);
                    }}
                  >
                    Cancel plan
                  </Button>
                )
              )}
            </div>
          )}
        </div>

        {/* Usage Meters */}
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <UsageMeter
            label="Owned workspaces"
            used={billing.usage.ownedWorkspaces}
            limit={billing.usage.maxWorkspaces}
            helper="Across all workspaces owned by the workspace owner."
          />
          <UsageMeter
            label="Workspace seats"
            used={billing.usage.reservedSeats}
            limit={billing.usage.maxMembersPerWorkspace}
            helper={`${billing.usage.members} active · ${billing.usage.pendingInvitations} pending invite${billing.usage.pendingInvitations === 1 ? '' : 's'}`}
          />
          <UsageMeter
            label="Active projects"
            used={billing.usage.activeProjects}
            limit={billing.usage.maxActiveProjects}
            helper={`${billing.usage.archivedProjects} archived (do not count toward limit)`}
          />
        </div>
      </Card>

      {/* Plan Comparison */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Compare plans</h2>
            <p className="text-xs text-slate-500">
              All quotas and feature entitlements are enforced server-side.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setCycle('monthly')}
                className={[
                  'rounded-md px-3 py-1.5 transition-colors',
                  cycle === 'monthly'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900',
                ].join(' ')}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setCycle('annual')}
                className={[
                  'rounded-md px-3 py-1.5 transition-colors',
                  cycle === 'annual'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900',
                ].join(' ')}
              >
                Annual (save ~20%)
              </button>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setCurrency('INR')}
                className={[
                  'rounded-md px-2.5 py-1.5 transition-colors',
                  currency === 'INR'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900',
                ].join(' ')}
              >
                INR (₹)
              </button>
              <button
                type="button"
                onClick={() => setCurrency('USD')}
                className={[
                  'rounded-md px-2.5 py-1.5 transition-colors',
                  currency === 'USD'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900',
                ].join(' ')}
              >
                USD ($)
              </button>
            </div>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {billing.plans.map((plan) => {
            const isCurrent = sub.effectivePlan === plan.id && !sub.isDegradedToFree;
            const isUpgrade = PLAN_RANK[plan.id] > PLAN_RANK[sub.effectivePlan];
            const isDowngrade = PLAN_RANK[plan.id] < PLAN_RANK[sub.effectivePlan];

            return (
              <Card
                key={plan.id}
                className={[
                  'flex flex-col justify-between',
                  plan.highlighted ? 'border-blue-300 ring-1 ring-blue-100' : '',
                ].join(' ')}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                    {isCurrent ? (
                      <Badge variant="emerald">Current</Badge>
                    ) : plan.highlighted ? (
                      <Badge variant="blue">
                        <Sparkles className="h-3 w-3" />
                        Popular
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1.5 min-h-[36px] text-xs text-slate-500">{plan.tagline}</p>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="text-3xl font-bold tracking-tight text-slate-900">
                      {formatPlanPrice(plan, cycle, currency)}
                    </span>
                    <span className="text-xs text-slate-500">
                      / month{cycle === 'annual' && plan.id !== 'FREE' ? ' billed yearly' : ''}
                    </span>
                  </div>

                  <ul className="mt-5 space-y-2.5 text-sm text-slate-600">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 pt-4">
                  {isCurrent ? (
                    <Button variant="secondary" fullWidth disabled>
                      Active plan
                    </Button>
                  ) : !isOwner ? (
                    <Button variant="secondary" fullWidth disabled>
                      Owner only
                    </Button>
                  ) : isUpgrade ? (
                    <Button
                      variant={plan.highlighted ? 'primary' : 'secondary'}
                      fullWidth
                      onClick={() => setConfirmUpgradePlan(plan)}
                      disabled={
                        !billing.provider.demoModeEnabled && !billing.provider.razorpayConfigured
                      }
                    >
                      Upgrade to {plan.name}
                    </Button>
                  ) : isDowngrade ? (
                    <Button
                      variant="secondary"
                      fullWidth
                      onClick={() => setConfirmDowngradePlan(plan.id)}
                    >
                      Downgrade to {plan.name}
                    </Button>
                  ) : (
                    <Button variant="secondary" fullWidth disabled>
                      Unavailable
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Plan-Gated Exports */}
      <Card>
        <div className="mb-4">
          <h2 className="text-base font-semibold text-slate-900">Plan Entitlements & Exports</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Advanced data exports are verified directly against your workspace&apos;s effective plan
            on the backend.
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3.5">
            <div>
              <p className="text-sm font-medium text-slate-900">Workload export</p>
              <p className="text-xs text-slate-500">Requires Pro+</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!billing.entitlements.advancedAnalyticsExport || exportingKey === 'workload'}
              onClick={() => handleExport('workload')}
            >
              {billing.entitlements.advancedAnalyticsExport ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {billing.entitlements.advancedAnalyticsExport ? 'Export' : 'Pro'}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3.5">
            <div>
              <p className="text-sm font-medium text-slate-900">Standup export</p>
              <p className="text-xs text-slate-500">Requires Pro+</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!billing.entitlements.customRetentionHistory || exportingKey === 'standups'}
              onClick={() => handleExport('standups')}
            >
              {billing.entitlements.customRetentionHistory ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {billing.entitlements.customRetentionHistory ? 'Export' : 'Pro'}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3.5">
            <div>
              <p className="text-sm font-medium text-slate-900">Audit log export</p>
              <p className="text-xs text-slate-500">Requires Team (Owner/Admin)</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={
                !billing.entitlements.auditExport || !canExportAudit || exportingKey === 'audit'
              }
              onClick={() => handleExport('audit')}
            >
              {billing.entitlements.auditExport && canExportAudit ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {billing.entitlements.auditExport ? 'Export' : 'Team'}
            </Button>
          </div>
        </div>
      </Card>

      {/* Billing History */}
      <Card padded={false}>
        <div className="border-b border-slate-200/80 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">Billing History</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Immutable record of plan changes, checkout intents, and verified webhook events.
          </p>
        </div>
        {!isOwner && activeWorkspace?.role !== 'ADMIN' ? (
          <div className="p-6 text-sm text-slate-500">
            Payment history is visible only to workspace owners and admins.
          </div>
        ) : billing.history.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<CreditCard className="h-5 w-5" />}
              title="No billing events yet"
              description="Upgrades, downgrades, cancellations, and payment confirmations will appear here."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="px-6 py-3">Date</th>
                  <th className="px-6 py-3">Event</th>
                  <th className="px-6 py-3">Plan</th>
                  <th className="px-6 py-3">Amount</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {billing.history.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-6 py-3.5 text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                    <td className="px-6 py-3.5">
                      <p className="text-sm font-medium text-slate-900">{item.summary}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span className="capitalize">{item.provider}</span>
                        {item.actorName && <span>· {item.actorName}</span>}
                        {item.isDemo && <Badge variant="amber">DEMO</Badge>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5 text-xs font-semibold text-slate-700">
                      {item.plan}
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5 text-xs font-medium text-slate-900">
                      {item.amount > 0 ? formatCurrencyMinor(item.amount, item.currency) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5">
                      <Badge
                        variant={
                          item.status === 'succeeded'
                            ? 'emerald'
                            : item.status === 'failed'
                              ? 'rose'
                              : item.status === 'pending'
                                ? 'amber'
                                : 'neutral'
                        }
                      >
                        {item.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Upgrade Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmUpgradePlan)}
        onClose={() => !submitting && setConfirmUpgradePlan(null)}
        title={
          confirmUpgradePlan ? `Upgrade to ${confirmUpgradePlan.name}` : 'Upgrade plan'
        }
        description={
          billing.provider.activeProvider === 'razorpay'
            ? 'Creates a server-side Razorpay order. Subscription updates only after signature verification.'
            : 'DEMO MODE: This simulates a plan upgrade for development and testing. No real payment occurs.'
        }
      >
        {confirmUpgradePlan && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Selected plan</span>
                <strong className="text-slate-900">
                  {confirmUpgradePlan.name} ({cycle})
                </strong>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-slate-600">Display price</span>
                <strong className="text-slate-900">
                  {formatPlanPrice(confirmUpgradePlan, cycle, currency)} / month
                </strong>
              </div>
              {billing.provider.demoModeEnabled && !billing.provider.razorpayConfigured && (
                <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  DEMO MODE active — zero charge will be made.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setConfirmUpgradePlan(null)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button variant="primary" onClick={handleConfirmPlanChange} disabled={submitting}>
                {submitting
                  ? 'Applying...'
                  : billing.provider.activeProvider === 'razorpay'
                    ? 'Create checkout order'
                    : 'Confirm demo upgrade'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Downgrade Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmDowngradePlan)}
        onClose={() => !submitting && setConfirmDowngradePlan(null)}
        title={`Downgrade to ${confirmDowngradePlan ?? ''}`}
        description="Your existing workspaces, projects, members, and tasks will remain intact. New creation limits will follow the lower plan."
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => setConfirmDowngradePlan(null)}
            disabled={submitting}
          >
            Keep current plan
          </Button>
          <Button variant="danger" onClick={handleConfirmDowngrade} disabled={submitting}>
            {submitting ? 'Updating...' : 'Confirm downgrade'}
          </Button>
        </div>
      </Modal>

      {/* Cancel Confirmation Modal */}
      <Modal
        isOpen={confirmCancelOpen}
        onClose={() => !submitting && setConfirmCancelOpen(false)}
        title="Cancel subscription"
        description="No workspace data will be deleted when you cancel."
      >
        <div className="space-y-4">
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm">
            <input
              type="checkbox"
              checked={cancelImmediate}
              onChange={(e) => setCancelImmediate(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              <strong className="text-slate-900">Cancel immediately</strong>
              <span className="block text-xs text-slate-500">
                Unchecked: keep paid limits until the end of the current billing period.
              </span>
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setConfirmCancelOpen(false)}
              disabled={submitting}
            >
              Keep subscription
            </Button>
            <Button variant="danger" onClick={handleConfirmCancel} disabled={submitting}>
              {submitting ? 'Canceling...' : 'Confirm cancellation'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
