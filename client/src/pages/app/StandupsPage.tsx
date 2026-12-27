import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { standupApi } from '../../services/endpoints';
import type { StandupDashboard, StandupEntry, StandupHistoryDay } from '../../types';

export function StandupsPage() {
  const { user, activeWorkspace } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { success, error: showError } = useToast();

  const workspaceId = activeWorkspace?.id;

  // Scope selectedDate to its workspaceId so switching workspaces resets synchronously.
  const [dateState, setDateState] = useState<{ workspaceId?: string; date: string }>({
    workspaceId,
    date: '',
  });
  const selectedDate = dateState.workspaceId === workspaceId ? dateState.date : '';

  const [dashboard, setDashboard] = useState<StandupDashboard | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Submission / edit form for today
  const [yesterday, setYesterday] = useState('');
  const [today, setToday] = useState('');
  const [blockers, setBlockers] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // History
  const [historyDays, setHistoryDays] = useState<StandupHistoryDay[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const loadDashboard = useCallback(
    async (showSpinner = true) => {
      if (!workspaceId) return;
      const reqId = ++requestSeqRef.current;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const res = await standupApi.getByDate(workspaceId, selectedDate || undefined);
        if (reqId !== requestSeqRef.current) return;
        setDashboard(res.data);
        if (res.data.mySubmission) {
          setYesterday(res.data.mySubmission.yesterday);
          setToday(res.data.mySubmission.today);
          setBlockers(res.data.mySubmission.blockers);
        } else {
          setYesterday('');
          setToday('');
          setBlockers('');
        }
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load daily standups.');
      } finally {
        if (reqId === requestSeqRef.current && showSpinner) {
          setIsLoading(false);
        }
      }
    },
    [workspaceId, selectedDate]
  );

  const loadHistory = useCallback(
    async (before?: string) => {
      if (!workspaceId) return;
      setLoadingHistory(true);
      try {
        const res = await standupApi.getHistory(workspaceId, { limit: 7, before });
        setHistoryDays((prev) => (before ? [...prev, ...res.data.days] : res.data.days));
        setHistoryCursor(res.data.nextCursor);
      } catch {
        // Keep history optional; primary dashboard shows errors.
      } finally {
        setLoadingHistory(false);
      }
    },
    [workspaceId]
  );

  useEffect(() => {
    setFormError(null);
    setExpandedDay(null);
    setHistoryDays([]);
    setHistoryCursor(null);
  }, [workspaceId]);

  useEffect(() => {
    loadDashboard(true);
  }, [loadDashboard]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (workspaceId && reconnectCount > 0) {
      loadDashboard(false);
      loadHistory();
    }
  }, [workspaceId, reconnectCount, loadDashboard, loadHistory]);

  // Real-time standup updates scoped to active workspace with stale-event guard
  useEffect(() => {
    if (!workspaceId) return;

    const onStandupEvent = (env: { workspaceId: string; data?: { entry?: StandupEntry } }) => {
      if (env.workspaceId !== workspaceId) return;
      const incoming = env.data?.entry;
      if (!incoming) return;

      setDashboard((prev) => {
        if (!prev || incoming.standupDate !== prev.date) return prev;
        const existing = prev.entries.find((e) => e.id === incoming.id);
        if (existing && Date.parse(incoming.updatedAt) < Date.parse(existing.updatedAt)) {
          return prev;
        }
        const entries = existing
          ? prev.entries.map((e) => (e.id === incoming.id ? incoming : e))
          : [incoming, ...prev.entries];
        const submittedIds = new Set(entries.map((e) => e.author.id).filter(Boolean));
        const missingMembers = prev.missingMembers.filter((m) => m.id && !submittedIds.has(m.id));
        const blockerCount = entries.filter((e) => e.blockers.trim().length > 0).length;
        const mySubmission =
          incoming.author.id === user?.id ? incoming : prev.mySubmission;

        return {
          ...prev,
          entries,
          missingMembers,
          mySubmission,
          summary: {
            ...prev.summary,
            submittedCount: entries.length,
            missingCount: missingMembers.length,
            blockerCount,
          },
        };
      });

      // Keep recent history list fresh without wiping loaded pagination.
      if (incoming.author.id === user?.id) {
        loadHistory();
      }
    };

    const unsubSubmitted = subscribe('standup:submitted', onStandupEvent);
    const unsubUpdated = subscribe('standup:updated', onStandupEvent);
    return () => {
      unsubSubmitted();
      unsubUpdated();
    };
  }, [workspaceId, user?.id, subscribe, loadHistory]);

  const isViewingToday = dashboard ? dashboard.date === dashboard.todayDate : true;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!workspaceId || !dashboard || !isViewingToday) return;
    setFormError(null);

    const payload = {
      yesterday: yesterday.trim(),
      today: today.trim(),
      blockers: blockers.trim(),
    };

    if (!payload.yesterday || !payload.today) {
      setFormError('Please fill in both Yesterday and Today updates.');
      return;
    }

    setSubmitting(true);
    try {
      if (dashboard.mySubmission) {
        await standupApi.update(workspaceId, dashboard.mySubmission.id, payload);
        success('Standup updated', "Your update for today has been saved.");
      } else {
        await standupApi.submit(workspaceId, payload);
        success('Standup submitted', 'Your team has been notified.');
      }
      await Promise.all([loadDashboard(false), loadHistory()]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to save standup.';
      setFormError(message);
      showError(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Async Daily Standups
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Share daily progress and surface blockers without scheduling a meeting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dashboard && (
            <Badge variant="neutral">
              <Clock className="mr-1 inline h-3 w-3" />
              {dashboard.timezone}
            </Badge>
          )}
          <input
            type="date"
            aria-label="Select standup date"
            value={selectedDate || dashboard?.todayDate || ''}
            onChange={(e) => setDateState({ workspaceId, date: e.target.value })}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
          {dashboard && dashboard.date !== dashboard.todayDate && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDateState({ workspaceId, date: '' })}
            >
              Today
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
          </div>
          <Skeleton className="h-44 rounded-xl" />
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
            onClick={() => loadDashboard(true)}
          >
            Retry
          </Button>
        </Card>
      ) : !dashboard ? null : (
        <>
          {/* Summary KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Submitted</p>
              <p className="mt-1.5 text-2xl font-semibold text-emerald-600">
                {dashboard.summary.submittedCount}{' '}
                <span className="text-sm font-normal text-slate-500">
                  / {dashboard.summary.totalMembers}
                </span>
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Missing</p>
              <p className="mt-1.5 text-2xl font-semibold text-amber-600">
                {dashboard.summary.missingCount}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-slate-500">Reported blockers</p>
              <p className="mt-1.5 text-2xl font-semibold text-rose-600">
                {dashboard.summary.blockerCount}
              </p>
            </Card>
          </div>

          {/* Submit / Edit Today's Update */}
          {isViewingToday && (
            <Card className="p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {dashboard.mySubmission ? "Edit today's standup" : 'Submit your daily standup'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Date: {dashboard.todayDate} ({dashboard.timezone})
                  </p>
                </div>
                {dashboard.mySubmission && <Badge variant="emerald">Submitted</Badge>}
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                {formError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="standup-yesterday"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Yesterday — What did you accomplish?
                    </label>
                    <textarea
                      id="standup-yesterday"
                      rows={3}
                      required
                      value={yesterday}
                      onChange={(e) => setYesterday(e.target.value)}
                      placeholder="Completed API endpoints, reviewed PR #12..."
                      className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="standup-today"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Today — What are you planning?
                    </label>
                    <textarea
                      id="standup-today"
                      rows={3}
                      required
                      value={today}
                      onChange={(e) => setToday(e.target.value)}
                      placeholder="Implement unit tests, deploy staging..."
                      className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="standup-blockers"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Blockers — What is preventing progress? (optional)
                  </label>
                  <textarea
                    id="standup-blockers"
                    rows={2}
                    value={blockers}
                    onChange={(e) => setBlockers(e.target.value)}
                    placeholder="Leave blank if nothing is blocking you..."
                    className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    isLoading={submitting}
                    leftIcon={<Send className="h-3.5 w-3.5" />}
                  >
                    {dashboard.mySubmission ? "Update today's standup" : 'Submit standup'}
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Missing Members */}
          {dashboard.missingMembers.length > 0 && (
            <Card className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Missing updates ({dashboard.missingMembers.length})
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {dashboard.missingMembers.map((m) => (
                  <span
                    key={m.id ?? m.name}
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/60 px-2.5 py-1 text-xs font-medium text-amber-900"
                  >
                    <Avatar name={m.name} color={m.avatarColor} size="sm" />
                    {m.name}
                  </span>
                ))}
              </div>
            </Card>
          )}

          {/* Submissions Feed for Selected Date */}
          <section aria-label="Team standup submissions" className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Updates for {dashboard.date} ({dashboard.entries.length})
            </h2>

            {dashboard.entries.length === 0 ? (
              <Card className="border-dashed p-8 text-center">
                <Calendar className="mx-auto h-6 w-6 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  No standup updates for {dashboard.date}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {isViewingToday
                    ? 'Be the first on your team to share an update today.'
                    : 'Try selecting another date or checking recent history below.'}
                </p>
              </Card>
            ) : (
              <ul className="space-y-3" aria-label="Standup entries list">
                {dashboard.entries.map((entry) => {
                  const hasBlocker = entry.blockers.trim().length > 0;
                  return (
                    <li key={entry.id}>
                      <Card className="p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <Avatar
                              name={entry.author.name}
                              color={entry.author.avatarColor}
                              size="sm"
                            />
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {entry.author.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {new Date(entry.createdAt).toLocaleString()} · {entry.timezone}
                                {entry.updatedAt !== entry.createdAt ? ' (edited)' : ''}
                              </p>
                            </div>
                          </div>
                          {hasBlocker && (
                            <Badge variant="rose">
                              <ShieldAlert className="mr-1 inline h-3 w-3" />
                              Has blocker
                            </Badge>
                          )}
                        </div>

                        <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                          <div className="rounded-lg bg-slate-50 p-3">
                            <p className="font-semibold uppercase tracking-wide text-slate-500">
                              Yesterday
                            </p>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                              {entry.yesterday}
                            </p>
                          </div>
                          <div className="rounded-lg bg-blue-50/50 p-3">
                            <p className="font-semibold uppercase tracking-wide text-blue-700">
                              Today
                            </p>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                              {entry.today}
                            </p>
                          </div>
                        </div>

                        {hasBlocker && (
                          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50/60 p-3 text-xs">
                            <p className="font-semibold uppercase tracking-wide text-rose-700">
                              Blockers
                            </p>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-rose-900">
                              {entry.blockers}
                            </p>
                          </div>
                        )}
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Recent History */}
          {historyDays.length > 0 && (
            <section aria-label="Previous standup history" className="space-y-3 border-t border-slate-200 pt-5">
              <h2 className="text-sm font-semibold text-slate-900">Previous standup history</h2>
              <ul className="space-y-2">
                {historyDays.map((day) => {
                  const isOpen = expandedDay === day.date;
                  return (
                    <li key={day.date}>
                      <Card className="p-0">
                        <button
                          type="button"
                          onClick={() => setExpandedDay(isOpen ? null : day.date)}
                          aria-expanded={isOpen}
                          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs hover:bg-slate-50"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900">{day.date}</span>
                            <Badge variant="neutral">{day.timezone}</Badge>
                            <span className="text-slate-500">
                              {day.submittedCount} update{day.submittedCount === 1 ? '' : 's'}
                            </span>
                            {day.blockerCount > 0 && (
                              <Badge variant="rose">{day.blockerCount} with blockers</Badge>
                            )}
                          </div>
                          {isOpen ? (
                            <ChevronUp className="h-4 w-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                        {isOpen && (
                          <div className="space-y-2 border-t border-slate-100 px-4 py-3 text-xs">
                            {day.entries.map((e) => (
                              <div
                                key={e.id}
                                className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5"
                              >
                                <p className="font-semibold text-slate-800">{e.author.name}</p>
                                <p className="mt-1 text-slate-600">
                                  <strong>Yesterday:</strong> {e.yesterday}
                                </p>
                                <p className="mt-0.5 text-slate-600">
                                  <strong>Today:</strong> {e.today}
                                </p>
                                {e.blockers && (
                                  <p className="mt-0.5 text-rose-700">
                                    <strong>Blockers:</strong> {e.blockers}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>
                    </li>
                  );
                })}
              </ul>
              {historyCursor && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    isLoading={loadingHistory}
                    onClick={() => loadHistory(historyCursor)}
                  >
                    Load older days
                  </Button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
