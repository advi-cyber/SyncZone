import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { blockerApi, workspaceApi } from '../../services/endpoints';
import type {
  BlockerItem,
  BlockerSeverity,
  BlockerStatus,
  Project,
} from '../../types';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';

const severityVariant: Record<BlockerSeverity, 'neutral' | 'blue' | 'amber' | 'rose'> = {
  LOW: 'neutral',
  MEDIUM: 'blue',
  HIGH: 'amber',
  CRITICAL: 'rose',
};

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function BlockersPage() {
  const { user, activeWorkspace } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { success, error: showError } = useToast();

  const workspaceId = activeWorkspace?.id;
  const workspaceRole = activeWorkspace?.role;
  const canModerate = workspaceRole === 'OWNER' || workspaceRole === 'ADMIN';

  const [blockers, setBlockers] = useState<BlockerItem[]>([]);
  const [summary, setSummary] = useState({ openCount: 0, criticalCount: 0, resolvedCount: 0 });
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<BlockerStatus | 'ALL'>('OPEN');
  const [severityFilter, setSeverityFilter] = useState<BlockerSeverity | ''>('');
  const [projectFilter, setProjectFilter] = useState('');

  // Resolve modal
  const [resolvingBlocker, setResolvingBlocker] = useState<BlockerItem | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolving, setResolving] = useState(false);

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (!workspaceId) return;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const [blockerRes, projRes] = await Promise.all([
          blockerApi.listWorkspace(workspaceId, {
            status: statusFilter,
            severity: severityFilter || undefined,
            projectId: projectFilter || undefined,
          }),
          workspaceApi.listProjects(workspaceId),
        ]);
        setBlockers(blockerRes.data.blockers);
        setSummary(blockerRes.data.summary);
        setProjects(projRes.data.projects);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load workspace blockers.');
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    [workspaceId, statusFilter, severityFilter, projectFilter]
  );

  // Reset project filter when switching workspaces.
  useEffect(() => {
    setProjectFilter('');
    setResolvingBlocker(null);
  }, [workspaceId]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  useEffect(() => {
    if (workspaceId && reconnectCount > 0) {
      loadData(false);
    }
  }, [workspaceId, reconnectCount, loadData]);

  // Live refresh on blocker events scoped to active workspace.
  useEffect(() => {
    if (!workspaceId) return;
    const onBlockerEvent = (env: { workspaceId: string }) => {
      if (env.workspaceId !== workspaceId) return;
      loadData(false);
    };

    const unsubCreated = subscribe('blocker:created', onBlockerEvent);
    const unsubUpdated = subscribe('blocker:updated', onBlockerEvent);
    const unsubResolved = subscribe('blocker:resolved', onBlockerEvent);

    return () => {
      unsubCreated();
      unsubUpdated();
      unsubResolved();
    };
  }, [workspaceId, subscribe, loadData]);

  function canResolve(item: BlockerItem): boolean {
    if (item.status !== 'OPEN' || item.projectStatus === 'ARCHIVED') return false;
    return (
      canModerate ||
      item.reportedBy.id === user?.id ||
      item.taskAssignee?.id === user?.id ||
      item.taskCreatedBy === user?.id
    );
  }

  async function handleConfirmResolve(event: FormEvent) {
    event.preventDefault();
    if (!workspaceId || !resolvingBlocker) return;
    setResolving(true);
    try {
      await blockerApi.resolve(workspaceId, resolvingBlocker.projectId, resolvingBlocker.id, {
        resolutionNote: resolutionNote.trim(),
      });
      success('Blocker resolved', `"${resolvingBlocker.taskTitle}" is updated.`);
      setResolvingBlocker(null);
      setResolutionNote('');
      await loadData(false);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to resolve blocker.');
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Blockers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Track and resolve manual impediments slowing down tasks across your workspace.
          </p>
        </div>
        <p className="text-xs text-slate-500">
          Structural task ordering lives inside each task&apos;s{' '}
          <strong className="text-slate-700">Dependencies</strong> tab.
        </p>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Open blockers</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900">{summary.openCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Critical open</p>
          <p className="mt-1.5 text-2xl font-semibold text-rose-600">{summary.criticalCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Resolved</p>
          <p className="mt-1.5 text-2xl font-semibold text-emerald-600">{summary.resolvedCount}</p>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter blockers by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as BlockerStatus | 'ALL')}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="OPEN">Open</option>
            <option value="RESOLVED">Resolved</option>
            <option value="ALL">All statuses</option>
          </select>

          <select
            aria-label="Filter blockers by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as BlockerSeverity | '')}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="">All severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>

          <select
            aria-label="Filter blockers by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : loadError ? (
        <Card className="p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="mt-2 text-sm text-rose-700">{loadError}</p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => loadData(true)}>
            Retry
          </Button>
        </Card>
      ) : blockers.length === 0 ? (
        <Card className="border-dashed p-10 text-center">
          <ShieldAlert className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-700">No blockers match your filters</p>
          <p className="mt-1 text-xs text-slate-500">
            Teams can report blockers from any task&apos;s <strong>Blockers</strong> tab on a project board.
          </p>
        </Card>
      ) : (
        <ul className="space-y-3" aria-label="Workspace blockers">
          {blockers.map((item) => (
            <li key={item.id}>
              <Card className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={severityVariant[item.severity]}>{item.severity}</Badge>
                      <Badge variant={item.status === 'OPEN' ? 'rose' : 'emerald'}>
                        {item.status === 'OPEN' ? 'OPEN' : 'RESOLVED'}
                      </Badge>
                      <Link
                        to={`/app/projects/${item.projectId}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                      >
                        {item.projectName} · {item.taskTitle}
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                      {item.projectStatus === 'ARCHIVED' && (
                        <Badge variant="neutral">Archived</Badge>
                      )}
                    </div>

                    <p className="whitespace-pre-wrap break-words text-sm text-slate-800">
                      {item.reason}
                    </p>

                    {item.status === 'RESOLVED' && item.resolutionNote && (
                      <p className="flex items-start gap-1.5 text-xs text-emerald-700">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>Resolution: {item.resolutionNote}</span>
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span>
                        Reported by <strong className="text-slate-700">{item.reportedBy.name}</strong>
                      </span>
                      {item.taskAssignee && (
                        <span className="inline-flex items-center gap-1.5">
                          Assignee:
                          <Avatar
                            name={item.taskAssignee.name}
                            color={item.taskAssignee.avatarColor}
                            size="sm"
                          />
                          <strong className="text-slate-700">{item.taskAssignee.name}</strong>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {item.status === 'OPEN'
                          ? `Blocked ${formatDuration(item.durationMs)}`
                          : `Resolved after ${formatDuration(item.durationMs)}`}
                      </span>
                    </div>
                  </div>

                  {canResolve(item) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setResolvingBlocker(item);
                        setResolutionNote('');
                      }}
                    >
                      Resolve
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal
        isOpen={Boolean(resolvingBlocker)}
        onClose={() => setResolvingBlocker(null)}
        title="Resolve blocker"
        description={
          resolvingBlocker
            ? `${resolvingBlocker.projectName} · ${resolvingBlocker.taskTitle}`
            : undefined
        }
      >
        <form onSubmit={handleConfirmResolve} className="space-y-4">
          {resolvingBlocker && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {resolvingBlocker.reason}
            </div>
          )}
          <div>
            <label
              htmlFor="workspace-blocker-resolution-note"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              Resolution note (optional)
            </label>
            <textarea
              id="workspace-blocker-resolution-note"
              rows={3}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="Explain how this blocker was cleared..."
              className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setResolvingBlocker(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={resolving}>
              Confirm resolve
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
