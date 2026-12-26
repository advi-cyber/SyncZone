import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, History, Loader2 } from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import { ApiError } from '../../services/api';
import { activityApi } from '../../services/endpoints';
import type { ActivityLogItem } from '../../types';
import { Button } from '../ui/Button';
import { Avatar, Card } from '../ui/Primitives';

interface ProjectActivityPanelProps {
  workspaceId: string;
  projectId: string;
}

function formatActivityTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleString();
}

export function ProjectActivityPanel({ workspaceId, projectId }: ProjectActivityPanelProps) {
  const { subscribe, reconnectCount } = useSocket();

  const [activities, setActivities] = useState<ActivityLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchActivity = useCallback(
    async (cursor?: string, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const res = await activityApi.list(workspaceId, projectId, {
          limit: 15,
          before: cursor,
        });
        setActivities((prev) => {
          if (!append) return res.data.activities;
          const existingIds = new Set(prev.map((a) => a.id));
          const fresh = res.data.activities.filter((a) => !existingIds.has(a.id));
          return [...prev, ...fresh];
        });
        setNextCursor(res.data.nextCursor);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load project activity.');
      } finally {
        setIsLoading(false);
        setLoadingMore(false);
      }
    },
    [workspaceId, projectId]
  );

  useEffect(() => {
    fetchActivity(undefined, false);
  }, [fetchActivity]);

  // Reconcile after reconnect.
  useEffect(() => {
    if (reconnectCount > 0) {
      fetchActivity(undefined, false);
    }
  }, [reconnectCount, fetchActivity]);

  // Live activity:created events scoped to this project.
  useEffect(() => {
    return subscribe<{ activity?: ActivityLogItem }>('activity:created', (envelope) => {
      if (envelope.projectId !== projectId) return;
      const incoming = envelope.data?.activity;
      if (!incoming || typeof incoming.id !== 'string') return;
      setActivities((prev) => {
        if (prev.some((a) => a.id === incoming.id)) return prev;
        return [incoming, ...prev];
      });
    });
  }, [projectId, subscribe]);

  return (
    <Card className="p-4" aria-label="Project activity feed">
      <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Activity</h2>
        </div>
        <span className="text-[11px] text-slate-400">Read-only</span>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          Loading activity...
        </div>
      ) : loadError ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs text-rose-700">
          <AlertCircle className="mx-auto mb-1 h-4 w-4" />
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => fetchActivity(undefined, false)}
            className="mt-1.5 font-semibold text-blue-600 hover:text-blue-700"
          >
            Retry
          </button>
        </div>
      ) : activities.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">
          No activity recorded for this project yet.
        </p>
      ) : (
        <div className="space-y-3">
          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto pr-1">
            {activities.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5 py-2.5">
                <Avatar name={item.actor.name} color={item.actor.avatarColor} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs leading-snug text-slate-700">
                    <span className="font-semibold text-slate-900">{item.actor.name}</span>{' '}
                    <span className="text-slate-600">{item.summary}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {formatActivityTime(item.createdAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {nextCursor && (
            <div className="pt-1 text-center">
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={loadingMore}
                onClick={() => fetchActivity(nextCursor, true)}
              >
                Load more
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
