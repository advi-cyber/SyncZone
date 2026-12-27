import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { workloadApi, workspaceApi } from '../../services/endpoints';
import type {
  Project,
  WorkloadLevel,
  WorkloadOverview,
  WorkloadRecommendation,
} from '../../types';

const levelBadgeVariant: Record<WorkloadLevel, 'rose' | 'emerald' | 'blue'> = {
  OVERLOADED: 'rose',
  BALANCED: 'emerald',
  UNDERUTILIZED: 'blue',
};

const levelBarColor: Record<WorkloadLevel, string> = {
  OVERLOADED: 'bg-rose-500',
  BALANCED: 'bg-emerald-500',
  UNDERUTILIZED: 'bg-blue-500',
};

const levelLabel: Record<WorkloadLevel, string> = {
  OVERLOADED: 'Overloaded',
  BALANCED: 'Balanced',
  UNDERUTILIZED: 'Underutilized',
};

export function WorkloadPage() {
  const { activeWorkspace } = useAuth();
  const { subscribe, joinProject, reconnectCount } = useSocket();
  const { success, error: showError } = useToast();

  const workspaceId = activeWorkspace?.id;

  const [overview, setOverview] = useState<WorkloadOverview | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  // Scope projectFilter to its owning workspaceId so switching workspaces clears it
  // synchronously on the first render instead of firing a stale cross-workspace request.
  const [filterState, setFilterState] = useState<{ workspaceId?: string; projectId: string }>({
    workspaceId,
    projectId: '',
  });
  const projectFilter = filterState.workspaceId === workspaceId ? filterState.projectId : '';
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showFormula, setShowFormula] = useState(false);

  // Explicit confirmation modal (never auto-reassigns tasks)
  const [selectedRec, setSelectedRec] = useState<WorkloadRecommendation | null>(null);
  const [applying, setApplying] = useState(false);

  // Ignore out-of-order fetch responses when switching projects/workspaces rapidly
  const requestSeqRef = useRef(0);

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (!workspaceId) return;
      const reqId = ++requestSeqRef.current;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const [wlRes, projRes] = await Promise.all([
          workloadApi.getOverview(workspaceId, projectFilter || undefined),
          workspaceApi.listProjects(workspaceId),
        ]);
        if (reqId !== requestSeqRef.current) return;
        setOverview(wlRes.data);
        setProjects(projRes.data.projects.filter((p) => p.status === 'ACTIVE'));
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load workload overview.');
      } finally {
        if (reqId === requestSeqRef.current && showSpinner) {
          setIsLoading(false);
        }
      }
    },
    [workspaceId, projectFilter]
  );

  // Close confirmation dialog when workspace changes
  useEffect(() => {
    setSelectedRec(null);
  }, [workspaceId]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  // Join the selected project room for live task updates
  useEffect(() => {
    if (!workspaceId || !projectFilter) return;
    return joinProject(workspaceId, projectFilter);
  }, [workspaceId, projectFilter, joinProject]);

  // Reconcile after reconnect
  useEffect(() => {
    if (workspaceId && reconnectCount > 0) {
      loadData(false);
    }
  }, [workspaceId, reconnectCount, loadData]);

  // Refresh quietly on relevant live events for this workspace
  useEffect(() => {
    if (!workspaceId) return;
    const onRelevant = (env: { workspaceId: string }) => {
      if (env.workspaceId !== workspaceId) return;
      loadData(false);
    };

    const unsubs = [
      subscribe('task:created', onRelevant),
      subscribe('task:updated', onRelevant),
      subscribe('task:deleted', onRelevant),
      subscribe('blocker:created', onRelevant),
      subscribe('blocker:resolved', onRelevant),
      subscribe('project:updated', onRelevant),
    ];

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [workspaceId, subscribe, loadData]);

  const maxBarScore = useMemo(() => {
    if (!overview || overview.members.length === 0) return 10;
    const maxMember = Math.max(...overview.members.map((m) => m.activeScore));
    return Math.max(overview.formula.overloadedAbsoluteThreshold, maxMember, 1);
  }, [overview]);

  async function handleConfirmReassign() {
    if (!workspaceId || !selectedRec) return;
    setApplying(true);
    try {
      await workloadApi.reassign(workspaceId, {
        projectId: selectedRec.task.projectId,
        taskId: selectedRec.task.id,
        fromAssigneeId: selectedRec.fromMember.id,
        toAssigneeId: selectedRec.toMember.id,
        expectedUpdatedAt: selectedRec.task.updatedAt,
      });
      success(
        'Task reassigned',
        `"${selectedRec.task.title}" moved to ${selectedRec.toMember.name}.`
      );
      setSelectedRec(null);
      await loadData(false);
    } catch (err) {
      showError(
        err instanceof ApiError ? err.message : 'Unable to reassign task. Please refresh.'
      );
      if (err instanceof ApiError && err.status === 409) {
        setSelectedRec(null);
        await loadData(false);
      }
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Smart Workload Balancer
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Rule-based capacity overview using priority, status, deadlines, and open blockers.
            Completed tasks are excluded.
          </p>
        </div>

        <select
          aria-label="Filter workload by project"
          value={projectFilter}
          onChange={(e) => setFilterState({ workspaceId, projectId: e.target.value })}
          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        >
          <option value="">All active projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {/* Formula disclosure */}
      {overview && (
        <Card className="p-0">
          <button
            type="button"
            onClick={() => setShowFormula((v) => !v)}
            aria-expanded={showFormula}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span className="inline-flex items-center gap-2">
              <Scale className="h-3.5 w-3.5 text-blue-600" />
              How workload points and thresholds are calculated (deterministic rules, no AI)
            </span>
            {showFormula ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>
          {showFormula && (
            <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <p className="font-semibold text-slate-800">Task Base (Priority)</p>
                  <p className="mt-1">
                    Low {overview.formula.priorityWeights.LOW} · Medium{' '}
                    {overview.formula.priorityWeights.MEDIUM} · High{' '}
                    {overview.formula.priorityWeights.HIGH} · Urgent{' '}
                    {overview.formula.priorityWeights.URGENT}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Active Modifiers</p>
                  <p className="mt-1">
                    In Progress +{overview.formula.statusBonuses.IN_PROGRESS} · Review +
                    {overview.formula.statusBonuses.REVIEW} · Overdue +
                    {overview.formula.overdueBonus} · Due ≤{overview.formula.dueSoonWindowDays}d +
                    {overview.formula.dueSoonBonus} · Open blocker +
                    {overview.formula.openBlockerBonus}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Thresholds</p>
                  <p className="mt-1">
                    Overloaded: ≥{overview.formula.overloadedAbsoluteThreshold} pts or (≥
                    {overview.formula.overloadedMinWithDelta} pts and ≥ avg +
                    {overview.formula.overloadedDeltaAboveAverage}). Underutilized: ≤ max(
                    {overview.formula.underutilizedAbsoluteMax}, avg −
                    {overview.formula.underutilizedDeltaBelowAverage}).
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                Deadlines evaluated on {overview.formula.timezoneNote}. Recommendations never
                reassign tasks automatically.
              </p>
            </div>
          )}
        </Card>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-4">
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
          </div>
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : loadError ? (
        <Card className="p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="mt-2 text-sm text-rose-700">{loadError}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-3"
            onClick={() => loadData(true)}
          >
            Retry
          </Button>
        </Card>
      ) : !overview ? null : (
        <>
          {/* KPI Summary */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Team average</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900">
                {overview.summary.teamAverageScore}{' '}
                <span className="text-sm font-normal text-slate-500">pts</span>
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Overloaded members</p>
              <p className="mt-1.5 text-2xl font-semibold text-rose-600">
                {overview.summary.overloadedCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Active tasks</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900">
                {overview.summary.totalActiveTasks}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Unassigned active</p>
              <p className="mt-1.5 text-2xl font-semibold text-amber-600">
                {overview.summary.unassignedActiveTasks}
              </p>
            </Card>
          </div>

          {/* Recommendations */}
          <section aria-label="Rebalancing recommendations" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Rebalancing recommendations ({overview.recommendations.length})
              </h2>
              <span className="text-xs text-slate-500">
                Explicit confirmation required before any reassignment
              </span>
            </div>

            {overview.recommendations.length === 0 ? (
              <Card className="border-dashed p-6 text-center">
                <p className="text-sm font-medium text-slate-700">
                  No reassignment recommendations right now
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Workloads look balanced, or no eligible lower-load teammates share the overloaded
                  member&apos;s projects.
                </p>
              </Card>
            ) : (
              <ul className="space-y-3" aria-label="Recommendations list">
                {overview.recommendations.map((rec) => (
                  <li key={rec.id}>
                    <Card className="p-4">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="amber">+{rec.scoreTransferred} pts shift</Badge>
                            <Link
                              to={`/app/projects/${rec.task.projectId}`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                            >
                              {rec.task.projectName} · {rec.task.title}
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                            <Badge variant="neutral">{rec.task.status.replace('_', ' ')}</Badge>
                            <Badge
                              variant={
                                rec.task.priority === 'URGENT' || rec.task.priority === 'HIGH'
                                  ? 'rose'
                                  : 'neutral'
                              }
                            >
                              {rec.task.priority}
                            </Badge>
                            {rec.task.incompletePrerequisiteCount > 0 && (
                              <Badge variant="amber">
                                Waiting on {rec.task.incompletePrerequisiteCount} prereq
                                {rec.task.incompletePrerequisiteCount === 1 ? '' : 's'}
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Avatar
                                name={rec.fromMember.name}
                                color={rec.fromMember.avatarColor}
                                size="sm"
                              />
                              {rec.fromMember.name} ({rec.fromMember.activeScore} →{' '}
                              {rec.fromMember.projectedScore} pts)
                            </span>
                            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Avatar
                                name={rec.toMember.name}
                                color={rec.toMember.avatarColor}
                                size="sm"
                              />
                              {rec.toMember.name} ({rec.toMember.activeScore} →{' '}
                              {rec.toMember.projectedScore} pts)
                            </span>
                          </div>

                          <ul className="list-inside list-disc space-y-0.5 text-xs text-slate-500">
                            {rec.reasons.map((r, idx) => (
                              <li key={idx}>{r}</li>
                            ))}
                          </ul>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedRec(rec)}
                        >
                          Review &amp; reassign
                        </Button>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Team Workload Breakdown */}
          <section aria-label="Team member workloads" className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Team capacity ({overview.members.length})
            </h2>

            {overview.members.length === 0 ? (
              <Card className="border-dashed p-8 text-center">
                <p className="text-sm font-medium text-slate-700">No members in this scope</p>
              </Card>
            ) : (
              <ul className="space-y-3" aria-label="Member workload list">
                {overview.members.map((member) => {
                  const widthPct = Math.min(100, Math.round((member.activeScore / maxBarScore) * 100));
                  return (
                    <li key={member.userId}>
                      <Card className="p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-center gap-3">
                            <Avatar
                              name={member.name}
                              color={member.avatarColor}
                              size="md"
                            />
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-slate-900">
                                  {member.name}
                                </p>
                                <Badge variant={levelBadgeVariant[member.level]}>
                                  {levelLabel[member.level]}
                                </Badge>
                                <span className="text-[11px] text-slate-400">{member.role}</span>
                              </div>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {member.reasons.join(' · ')}
                              </p>
                            </div>
                          </div>

                          <div className="text-left sm:text-right">
                            <p className="text-lg font-semibold text-slate-900">
                              {member.activeScore}{' '}
                              <span className="text-xs font-normal text-slate-500">pts</span>
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {member.activeTaskCount} active · {member.completedCount} done
                            </p>
                          </div>
                        </div>

                        {/* Horizontal capacity bar */}
                        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${levelBarColor[member.level]}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>

                        {/* Compact metrics */}
                        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                          <span>In progress: {member.inProgressCount}</span>
                          <span>High/Urgent: {member.highPriorityCount}</span>
                          <span className={member.overdueCount > 0 ? 'font-semibold text-rose-600' : ''}>
                            Overdue: {member.overdueCount}
                          </span>
                          <span className={member.dueSoonCount > 0 ? 'font-medium text-amber-600' : ''}>
                            Due ≤3d: {member.dueSoonCount}
                          </span>
                          <span
                            className={
                              member.blockedTaskCount > 0
                                ? 'inline-flex items-center gap-1 font-semibold text-rose-600'
                                : ''
                            }
                          >
                            {member.blockedTaskCount > 0 && <ShieldAlert className="h-3 w-3" />}
                            Blocked: {member.blockedTaskCount}
                          </span>
                        </div>

                        {/* Top active tasks */}
                        {member.activeTasks.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                            {member.activeTasks.slice(0, 4).map((task) => (
                              <Link
                                key={task.id}
                                to={`/app/projects/${task.projectId}`}
                                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                              >
                                <span className="max-w-[160px] truncate font-medium">
                                  {task.title}
                                </span>
                                <span className="text-slate-400">{task.score}p</span>
                              </Link>
                            ))}
                            {member.activeTasks.length > 4 && (
                              <span className="self-center text-[11px] text-slate-400">
                                +{member.activeTasks.length - 4} more
                              </span>
                            )}
                          </div>
                        )}
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {/* Explicit Reassignment Confirmation Modal */}
      <Modal
        isOpen={Boolean(selectedRec)}
        onClose={() => !applying && setSelectedRec(null)}
        title="Confirm task reassignment"
        description={
          selectedRec ? `${selectedRec.task.projectName} · ${selectedRec.task.title}` : undefined
        }
      >
        {selectedRec && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">
                Move from {selectedRec.fromMember.name} to {selectedRec.toMember.name}?
              </p>
              <p className="mt-1">
                Projected active load: <strong>{selectedRec.fromMember.name}</strong>{' '}
                {selectedRec.fromMember.activeScore} → {selectedRec.fromMember.projectedScore} pts ·{' '}
                <strong>{selectedRec.toMember.name}</strong> {selectedRec.toMember.activeScore} →{' '}
                {selectedRec.toMember.projectedScore} pts.
              </p>
            </div>

            <ul className="list-inside list-disc space-y-1 text-xs text-slate-600">
              {selectedRec.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={applying}
                onClick={() => setSelectedRec(null)}
              >
                Cancel
              </Button>
              <Button type="button" isLoading={applying} onClick={handleConfirmReassign}>
                Confirm reassignment
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
