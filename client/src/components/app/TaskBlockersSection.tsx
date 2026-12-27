import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Pencil,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { ApiError } from '../../services/api';
import { blockerApi } from '../../services/endpoints';
import type { BlockerItem, BlockerSeverity, Task } from '../../types';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Primitives';

interface TaskBlockersSectionProps {
  workspaceId: string;
  projectId: string;
  task: Task;
  isArchived: boolean;
  canModerate: boolean;
  onOpenCountChange?: (taskId: string, openCount: number) => void;
}

const severityVariant: Record<BlockerSeverity, 'neutral' | 'blue' | 'amber' | 'rose'> = {
  LOW: 'neutral',
  MEDIUM: 'blue',
  HIGH: 'amber',
  CRITICAL: 'rose',
};

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'Just reported';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function TaskBlockersSection({
  workspaceId,
  projectId,
  task,
  isArchived,
  canModerate,
  onOpenCountChange,
}: TaskBlockersSectionProps) {
  const { user } = useAuth();
  const { subscribe, reconnectCount } = useSocket();

  const [blockers, setBlockers] = useState<BlockerItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Report new blocker form
  const [reason, setReason] = useState('');
  const [severity, setSeverity] = useState<BlockerSeverity>('MEDIUM');
  const [reporting, setReporting] = useState(false);

  // Edit open blocker
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState('');
  const [editSeverity, setEditSeverity] = useState<BlockerSeverity>('MEDIUM');
  const [savingEdit, setSavingEdit] = useState(false);

  // Resolve open blocker
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [submittingResolve, setSubmittingResolve] = useState(false);

  const taskId = task.id;

  const fetchBlockers = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const res = await blockerApi.listTask(workspaceId, projectId, taskId);
        setBlockers(res.data.blockers);
        const openCount = res.data.blockers.filter((b) => b.status === 'OPEN').length;
        onOpenCountChange?.(taskId, openCount);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load blockers.');
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    [workspaceId, projectId, taskId, onOpenCountChange]
  );

  useEffect(() => {
    setActionError(null);
    setEditingId(null);
    setResolvingId(null);
    fetchBlockers(true);
  }, [fetchBlockers]);

  useEffect(() => {
    if (reconnectCount > 0) {
      fetchBlockers(false);
    }
  }, [reconnectCount, fetchBlockers]);

  useEffect(() => {
    const applyIncoming = (
      blocker: BlockerItem | undefined,
      openCount: number | undefined,
      occurredAt: string
    ) => {
      if (!blocker || blocker.taskId !== taskId) return;
      const incomingTs = Date.parse(blocker.updatedAt) || Date.parse(occurredAt) || 0;
      let applied = false;

      setBlockers((prev) => {
        const existing = prev.find((b) => b.id === blocker.id);
        if (existing) {
          // Resolved blockers are immutable: never let a stale OPEN event revert them.
          if (existing.status === 'RESOLVED' && blocker.status !== 'RESOLVED') {
            return prev;
          }
          const existingTs = Date.parse(existing.updatedAt) || 0;
          if (incomingTs < existingTs) {
            return prev;
          }
        }
        applied = true;
        const next = existing
          ? prev.map((b) => (b.id === blocker.id ? blocker : b))
          : [blocker, ...prev];
        return next.sort((a, b) => {
          if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
      });

      if (applied && typeof openCount === 'number') {
        onOpenCountChange?.(taskId, openCount);
      }
    };

    const unsubCreated = subscribe<{ blocker?: BlockerItem; taskId?: string; openBlockerCount?: number }>(
      'blocker:created',
      (env) => {
        if (env.workspaceId !== workspaceId || env.projectId !== projectId) return;
        applyIncoming(env.data?.blocker, env.data?.openBlockerCount, env.occurredAt);
      }
    );
    const unsubUpdated = subscribe<{ blocker?: BlockerItem; taskId?: string; openBlockerCount?: number }>(
      'blocker:updated',
      (env) => {
        if (env.workspaceId !== workspaceId || env.projectId !== projectId) return;
        applyIncoming(env.data?.blocker, env.data?.openBlockerCount, env.occurredAt);
      }
    );
    const unsubResolved = subscribe<{ blocker?: BlockerItem; taskId?: string; openBlockerCount?: number }>(
      'blocker:resolved',
      (env) => {
        if (env.workspaceId !== workspaceId || env.projectId !== projectId) return;
        applyIncoming(env.data?.blocker, env.data?.openBlockerCount, env.occurredAt);
      }
    );

    return () => {
      unsubCreated();
      unsubUpdated();
      unsubResolved();
    };
  }, [workspaceId, projectId, taskId, subscribe, onOpenCountChange]);

  function canEditBlocker(item: BlockerItem): boolean {
    if (isArchived || item.status !== 'OPEN') return false;
    return canModerate || item.reportedBy.id === user?.id;
  }

  function canResolveBlocker(item: BlockerItem): boolean {
    if (isArchived || item.status !== 'OPEN') return false;
    return (
      canModerate ||
      item.reportedBy.id === user?.id ||
      task.createdBy === user?.id ||
      task.assigneeId === user?.id
    );
  }

  async function handleReport(event: FormEvent) {
    event.preventDefault();
    if (isArchived) return;
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setActionError('Blocker reason must be at least 5 characters.');
      return;
    }

    setActionError(null);
    setReporting(true);
    try {
      const res = await blockerApi.create(workspaceId, projectId, taskId, {
        reason: trimmed,
        severity,
      });
      setBlockers((prev) => {
        const next = prev.some((b) => b.id === res.data.blocker.id)
          ? prev
          : [res.data.blocker, ...prev];
        onOpenCountChange?.(taskId, next.filter((b) => b.status === 'OPEN').length);
        return next;
      });
      setReason('');
      setSeverity('MEDIUM');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to report blocker.');
    } finally {
      setReporting(false);
    }
  }

  function startEdit(item: BlockerItem) {
    setActionError(null);
    setResolvingId(null);
    setEditingId(item.id);
    setEditReason(item.reason);
    setEditSeverity(item.severity);
  }

  async function handleSaveEdit(blockerId: string) {
    if (editReason.trim().length < 5) {
      setActionError('Blocker reason must be at least 5 characters.');
      return;
    }
    setActionError(null);
    setSavingEdit(true);
    try {
      const res = await blockerApi.update(workspaceId, projectId, blockerId, {
        reason: editReason.trim(),
        severity: editSeverity,
      });
      setBlockers((prev) => prev.map((b) => (b.id === blockerId ? res.data.blocker : b)));
      setEditingId(null);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update blocker.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmResolve(blockerId: string) {
    setActionError(null);
    setSubmittingResolve(true);
    try {
      const res = await blockerApi.resolve(workspaceId, projectId, blockerId, {
        resolutionNote: resolutionNote.trim(),
      });
      setBlockers((prev) => {
        const next = prev.map((b) => (b.id === blockerId ? res.data.blocker : b));
        onOpenCountChange?.(taskId, next.filter((b) => b.status === 'OPEN').length);
        return next;
      });
      setResolvingId(null);
      setResolutionNote('');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to resolve blocker.');
    } finally {
      setSubmittingResolve(false);
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
        Loading blockers...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs text-rose-700">
        <p>{loadError}</p>
        <button
          type="button"
          onClick={() => fetchBlockers(true)}
          className="mt-1.5 font-semibold text-blue-600 hover:text-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const openBlockers = blockers.filter((b) => b.status === 'OPEN');
  const resolvedBlockers = blockers.filter((b) => b.status === 'RESOLVED');

  return (
    <div className="space-y-4">
      {openBlockers.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>
            <strong>Task blocked:</strong> {openBlockers.length} open blocker
            {openBlockers.length === 1 ? '' : 's'} must be resolved before this task can move to{' '}
            <strong>Done</strong>.
          </span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Open Blockers */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          Open blockers ({openBlockers.length})
        </h3>

        {openBlockers.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-4 text-center text-xs text-slate-500">
            No open blockers reported on this task.
          </p>
        ) : (
          <ul className="space-y-2.5" aria-label="Open blockers">
            {openBlockers.map((item) => {
              const isEditing = editingId === item.id;
              const isResolving = resolvingId === item.id;
              return (
                <li
                  key={item.id}
                  className="rounded-xl border border-rose-200/80 bg-rose-50/30 p-3 text-xs"
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={2}
                        aria-label="Edit blocker reason"
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        className="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <select
                          aria-label="Edit blocker severity"
                          value={editSeverity}
                          onChange={(e) => setEditSeverity(e.target.value as BlockerSeverity)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                        >
                          <option value="LOW">Low</option>
                          <option value="MEDIUM">Medium</option>
                          <option value="HIGH">High</option>
                          <option value="CRITICAL">Critical</option>
                        </select>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            isLoading={savingEdit}
                            onClick={() => handleSaveEdit(item.id)}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={severityVariant[item.severity]}>{item.severity}</Badge>
                          <span className="text-[11px] text-slate-500">
                            Reported by <strong className="text-slate-700">{item.reportedBy.name}</strong> ·{' '}
                            {formatDuration(item.durationMs)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          {canEditBlocker(item) && (
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              aria-label={`Edit blocker: ${item.reason}`}
                              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canResolveBlocker(item) && !isResolving && (
                            <button
                              type="button"
                              onClick={() => {
                                setActionError(null);
                                setEditingId(null);
                                setResolvingId(item.id);
                                setResolutionNote('');
                              }}
                              className="rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              Resolve
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-800">
                        {item.reason}
                      </p>

                      {isResolving && (
                        <div className="mt-2.5 space-y-2 border-t border-rose-200/70 pt-2.5">
                          <input
                            type="text"
                            aria-label="Resolution note"
                            value={resolutionNote}
                            onChange={(e) => setResolutionNote(e.target.value)}
                            placeholder="Optional resolution note..."
                            className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setResolvingId(null)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-white"
                            >
                              <X className="h-3 w-3" />
                              Cancel
                            </button>
                            <Button
                              type="button"
                              size="sm"
                              isLoading={submittingResolve}
                              onClick={() => handleConfirmResolve(item.id)}
                            >
                              Confirm resolve
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Report Blocker Form */}
      {isArchived ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Blockers are read-only while this project is archived.
        </p>
      ) : (
        <form onSubmit={handleReport} className="space-y-2 border-t border-slate-100 pt-3">
          <label htmlFor="new-blocker-reason" className="block text-xs font-semibold text-slate-700">
            Report a blocker
          </label>
          <textarea
            id="new-blocker-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Describe what is preventing progress (min 5 characters)..."
            className="block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Blocker severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as BlockerSeverity)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="LOW">Low severity</option>
              <option value="MEDIUM">Medium severity</option>
              <option value="HIGH">High severity</option>
              <option value="CRITICAL">Critical severity</option>
            </select>
            <Button
              type="submit"
              size="sm"
              isLoading={reporting}
              disabled={reason.trim().length < 5}
              leftIcon={<ShieldAlert className="h-3.5 w-3.5" />}
            >
              Report blocker
            </Button>
          </div>
        </form>
      )}

      {/* Resolved History */}
      {resolvedBlockers.length > 0 && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Resolved history ({resolvedBlockers.length})
          </h3>
          <ul className="space-y-2" aria-label="Resolved blockers">
            {resolvedBlockers.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-emerald-200/80 bg-emerald-50/30 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span>Resolved by {item.resolvedBy?.name ?? 'Deleted user'}</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Blocked {formatDuration(item.durationMs)}
                  </span>
                </div>
                <p className="mt-1 text-slate-700">{item.reason}</p>
                {item.resolutionNote && (
                  <p className="mt-1 text-[11px] text-emerald-800">
                    Note: {item.resolutionNote}
                  </p>
                )}
                <p className="mt-1 text-[10px] text-slate-400">
                  Reported by {item.reportedBy.name} · Resolved{' '}
                  {item.resolvedAt ? new Date(item.resolvedAt).toLocaleString() : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
