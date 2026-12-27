import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  ChevronDown,
  ChevronUp,
  Clock,
  GitBranch,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { riskApi, workspaceApi } from '../../services/endpoints';
import type { Project, RiskLevel, RiskOverview } from '../../types';

const levelVariant: Record<RiskLevel, 'rose' | 'amber' | 'blue' | 'neutral'> = {
  CRITICAL: 'rose',
  HIGH: 'amber',
  MEDIUM: 'blue',
  LOW: 'neutral',
};

export function RisksPage() {
  const { activeWorkspace } = useAuth();
  const { subscribe, joinProject, reconnectCount } = useSocket();
  const { success, error: showError } = useToast();

  const workspaceId = activeWorkspace?.id;

  const [filterState, setFilterState] = useState<{
    workspaceId?: string;
    projectId: string;
    level: RiskLevel | '';
  }>({
    workspaceId,
    projectId: '',
    level: '',
  });
  const projectFilter = filterState.workspaceId === workspaceId ? filterState.projectId : '';
  const levelFilter = filterState.workspaceId === workspaceId ? filterState.level : '';

  const [overview, setOverview] = useState<RiskOverview | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendingAlerts, setSendingAlerts] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const reqSeqRef = useRef(0);

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (!workspaceId) return;
      const reqId = ++reqSeqRef.current;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const [riskRes, projRes] = await Promise.all([
          riskApi.getOverview(workspaceId, {
            projectId: projectFilter || undefined,
            level: levelFilter || undefined,
          }),
          workspaceApi.listProjects(workspaceId),
        ]);
        if (reqId !== reqSeqRef.current) return;
        setOverview(riskRes.data);
        setProjects(projRes.data.projects.filter((p) => p.status === 'ACTIVE'));
      } catch (err) {
        if (reqId !== reqSeqRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load deadline risks.');
      } finally {
        if (reqId === reqSeqRef.current && showSpinner) setIsLoading(false);
      }
    },
    [workspaceId, projectFilter, levelFilter]
  );

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  useEffect(() => {
    if (!workspaceId || !projectFilter) return;
    return joinProject(workspaceId, projectFilter);
  }, [workspaceId, projectFilter, joinProject]);

  useEffect(() => {
    if (workspaceId && reconnectCount > 0) loadData(false);
  }, [workspaceId, reconnectCount, loadData]);

  useEffect(() => {
    if (!workspaceId) return;
    const onChange = (env: { workspaceId: string }) => {
      if (env.workspaceId !== workspaceId) return;
      loadData(false);
    };
    const unsubs = [
      subscribe('task:created', onChange),
      subscribe('task:updated', onChange),
      subscribe('task:deleted', onChange),
      subscribe('blocker:created', onChange),
      subscribe('blocker:resolved', onChange),
      subscribe('dependency:updated', onChange),
      subscribe('project:updated', onChange),
      subscribe('risk:updated', onChange),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [workspaceId, subscribe, loadData]);

  async function handleSendAlerts() {
    if (!workspaceId) return;
    setSendingAlerts(true);
    try {
      const res = await riskApi.notify(workspaceId, projectFilter || undefined);
      success(
        res.data.alertedCount > 0 ? 'Risk alerts sent' : 'Already up to date',
        res.message ??
          `${res.data.alertedCount} new deadline risk alert${res.data.alertedCount === 1 ? '' : 's'} dispatched.`
      );
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to send risk alerts.');
    } finally {
      setSendingAlerts(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Deadline Risk Detection
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Transparent rule-based risk flags across active projects. Completed tasks and archived
            projects are excluded.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {overview && (
            <Badge variant="neutral">
              <Clock className="mr-1 inline h-3 w-3" />
              {overview.timezone} · {overview.todayDate}
            </Badge>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            isLoading={sendingAlerts}
            leftIcon={<BellRing className="h-3.5 w-3.5" />}
            onClick={handleSendAlerts}
          >
            Send risk alerts
          </Button>
        </div>
      </div>

      {/* Rules disclosure */}
      {overview && (
        <Card className="p-0">
          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            aria-expanded={showRules}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              How deadline risks are scored (deterministic rules, no AI)
            </span>
            {showRules ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>
          {showRules && (
            <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
              <p>
                Overdue +{overview.rules.overdueBonus} · Due today +{overview.rules.dueTodayBonus} ·
                Due ≤{overview.rules.dueSoonWindowDays}d +{overview.rules.dueSoonBonus} · Open
                blocker +{overview.rules.openBlockerBonus} · Incomplete prerequisite +
                {overview.rules.incompleteDependencyBonus} · Urgent +{overview.rules.urgentPriorityBonus}{' '}
                · High (with risk signal) +{overview.rules.highPriorityBonus} · To Do in due window +
                {overview.rules.todoUrgentWindowBonus}.
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Levels: CRITICAL (≥{overview.rules.criticalThreshold} or overdue + urgent/blocker),
                HIGH (≥{overview.rules.highThreshold}), MEDIUM (≥{overview.rules.mediumThreshold}),
                LOW (&gt;0). Risk alerts deduplicate per task, level, day, and recipient.
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Filters */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter risks by project"
            value={projectFilter}
            onChange={(e) =>
              setFilterState({ workspaceId, projectId: e.target.value, level: levelFilter })
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="">All active projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter risks by level"
            value={levelFilter}
            onChange={(e) =>
              setFilterState({
                workspaceId,
                projectId: projectFilter,
                level: e.target.value as RiskLevel | '',
              })
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="">All risk levels</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
        </div>
      </Card>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : loadError ? (
        <Card className="p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="mt-2 text-sm text-rose-700">{loadError}</p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => loadData(true)}>
            Retry
          </Button>
        </Card>
      ) : !overview ? null : (
        <>
          {/* KPI Summary */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Critical</p>
              <p className="mt-1 text-2xl font-semibold text-rose-600">
                {overview.summary.criticalCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">High</p>
              <p className="mt-1 text-2xl font-semibold text-amber-600">
                {overview.summary.highCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Medium</p>
              <p className="mt-1 text-2xl font-semibold text-blue-600">
                {overview.summary.mediumCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Low</p>
              <p className="mt-1 text-2xl font-semibold text-slate-700">
                {overview.summary.lowCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">On track</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-600">
                {overview.summary.onTrackCount}
              </p>
            </Card>
          </div>

          {overview.risks.length === 0 ? (
            <Card className="border-dashed p-10 text-center">
              <AlertTriangle className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                No deadline risks match your filters
              </p>
              <p className="mt-1 text-xs text-slate-500">
                All active tasks in this scope are currently on track.
              </p>
            </Card>
          ) : (
            <ul className="space-y-3" aria-label="Deadline risks list">
              {overview.risks.map((risk) => (
                <li key={risk.taskId}>
                  <Card className="p-4">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={levelVariant[risk.level]}>{risk.level}</Badge>
                          <span className="text-[11px] font-medium text-slate-500">
                            {risk.score} pts
                          </span>
                          <Link
                            to={`/app/projects/${risk.projectId}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                          >
                            {risk.projectName} · {risk.title}
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                          <Badge variant="neutral">{risk.status.replace('_', ' ')}</Badge>
                        </div>

                        <ul className="list-inside list-disc space-y-0.5 text-xs text-slate-600">
                          {risk.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                          {risk.assignee ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Avatar
                                name={risk.assignee.name}
                                color={risk.assignee.avatarColor}
                                size="sm"
                              />
                              {risk.assignee.name}
                            </span>
                          ) : (
                            <span>Unassigned</span>
                          )}
                          {risk.openBlockerCount > 0 && (
                            <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                              <ShieldAlert className="h-3 w-3" />
                              {risk.openBlockerCount} blocker{risk.openBlockerCount === 1 ? '' : 's'}
                            </span>
                          )}
                          {risk.incompletePrerequisiteCount > 0 && (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                              <GitBranch className="h-3 w-3" />
                              {risk.incompletePrerequisiteCount} prerequisite
                              {risk.incompletePrerequisiteCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
