import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, GitBranch, Loader2, Plus, Trash2 } from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import { ApiError } from '../../services/api';
import { dependencyApi } from '../../services/endpoints';
import type { Task, TaskDependencies } from '../../types';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Primitives';

interface TaskDependenciesSectionProps {
  workspaceId: string;
  projectId: string;
  taskId: string;
  projectTasks: Task[];
  isArchived: boolean;
}

export function TaskDependenciesSection({
  workspaceId,
  projectId,
  taskId,
  projectTasks,
  isArchived,
}: TaskDependenciesSectionProps) {
  const { subscribe, reconnectCount } = useSocket();

  const [data, setData] = useState<TaskDependencies | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedPrereqId, setSelectedPrereqId] = useState('');
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchDependencies = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const res = await dependencyApi.list(workspaceId, projectId, taskId);
        setData(res.data);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load dependencies.');
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    [workspaceId, projectId, taskId]
  );

  useEffect(() => {
    setActionError(null);
    setSelectedPrereqId('');
    fetchDependencies(true);
  }, [fetchDependencies]);

  useEffect(() => {
    if (reconnectCount > 0) {
      fetchDependencies(false);
    }
  }, [reconnectCount, fetchDependencies]);

  // Refresh when dependency edges or task statuses/deletions change inside this project.
  useEffect(() => {
    const unsubDep = subscribe<{ taskId?: string; dependsOnTaskId?: string }>(
      'dependency:updated',
      (envelope) => {
        if (envelope.projectId !== projectId) return;
        if (
          envelope.data?.taskId === taskId ||
          envelope.data?.dependsOnTaskId === taskId
        ) {
          fetchDependencies(false);
        }
      }
    );

    const unsubTaskUpdated = subscribe('task:updated', (envelope) => {
      if (envelope.projectId !== projectId) return;
      fetchDependencies(false);
    });

    const unsubTaskDeleted = subscribe('task:deleted', (envelope) => {
      if (envelope.projectId !== projectId) return;
      fetchDependencies(false);
    });

    return () => {
      unsubDep();
      unsubTaskUpdated();
      unsubTaskDeleted();
    };
  }, [projectId, taskId, subscribe, fetchDependencies]);

  const candidateTasks = useMemo(() => {
    const existingPrereqIds = new Set((data?.prerequisites ?? []).map((p) => p.taskId));
    return projectTasks.filter((t) => t.id !== taskId && !existingPrereqIds.has(t.id));
  }, [projectTasks, taskId, data]);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (!selectedPrereqId || isArchived) return;
    setActionError(null);
    setAdding(true);
    try {
      const res = await dependencyApi.add(workspaceId, projectId, taskId, selectedPrereqId);
      setData(res.data);
      setSelectedPrereqId('');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to add dependency.');
    } finally {
      setAdding(false);
    }
  }

  async function handleRemove(dependsOnTaskId: string) {
    if (isArchived) return;
    setActionError(null);
    setRemovingId(dependsOnTaskId);
    try {
      const res = await dependencyApi.remove(workspaceId, projectId, taskId, dependsOnTaskId);
      setData(res.data);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to remove dependency.');
    } finally {
      setRemovingId(null);
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
        Loading dependencies...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs text-rose-700">
        <p>{loadError}</p>
        <button
          type="button"
          onClick={() => fetchDependencies(true)}
          className="mt-1.5 font-semibold text-blue-600 hover:text-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  const prerequisites = data?.prerequisites ?? [];
  const dependents = data?.dependents ?? [];
  const isBlocked = Boolean(data?.isBlocked);

  return (
    <div className="space-y-4">
      {isBlocked && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <strong>Waiting on prerequisites:</strong> {data?.incompletePrerequisiteCount}{' '}
            incomplete prerequisite task{data?.incompletePrerequisiteCount === 1 ? '' : 's'} must be
            marked <strong>Done</strong> before this task can move to In Progress, Review, or Done.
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

      {/* Blocked by (prerequisites) */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 text-slate-500" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Blocked by ({prerequisites.length})
          </h3>
        </div>

        {prerequisites.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-4 text-center text-xs text-slate-500">
            No prerequisite tasks. This task is not dependency-blocked.
          </p>
        ) : (
          <ul className="space-y-2" aria-label="Prerequisite tasks">
            {prerequisites.map((item) => {
              const done = item.status === 'DONE';
              return (
                <li
                  key={item.id}
                  className={[
                    'flex items-center justify-between gap-2 rounded-lg border px-3 py-2',
                    done
                      ? 'border-emerald-200/80 bg-emerald-50/40'
                      : 'border-amber-200/90 bg-amber-50/40',
                  ].join(' ')}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {done ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    )}
                    <span className="truncate text-xs font-medium text-slate-900">
                      {item.title}
                    </span>
                    <Badge variant={done ? 'emerald' : 'amber'}>
                      {item.status.replace('_', ' ')}
                    </Badge>
                  </div>

                  {!isArchived && (
                    <button
                      type="button"
                      onClick={() => handleRemove(item.taskId)}
                      disabled={removingId === item.taskId}
                      aria-label={`Remove prerequisite ${item.title}`}
                      className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      {removingId === item.taskId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Add Prerequisite Form */}
      {isArchived ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Dependencies are read-only while this project is archived.
        </p>
      ) : (
        <form onSubmit={handleAdd} className="flex flex-col gap-2 sm:flex-row">
          <select
            aria-label="Select prerequisite task"
            value={selectedPrereqId}
            onChange={(e) => setSelectedPrereqId(e.target.value)}
            className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="">Select a prerequisite task...</option>
            {candidateTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.status.replace('_', ' ')})
              </option>
            ))}
          </select>
          <Button
            type="submit"
            size="sm"
            isLoading={adding}
            disabled={!selectedPrereqId}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
          >
            Add prerequisite
          </Button>
        </form>
      )}

      {/* Blocks (dependents) */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          Blocks ({dependents.length})
        </h3>
        {dependents.length === 0 ? (
          <p className="text-xs text-slate-400">No downstream tasks wait on this task.</p>
        ) : (
          <ul className="space-y-1.5" aria-label="Dependent tasks">
            {dependents.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs"
              >
                <span className="truncate font-medium text-slate-800">{item.title}</span>
                <Badge variant="neutral">{item.status.replace('_', ' ')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
