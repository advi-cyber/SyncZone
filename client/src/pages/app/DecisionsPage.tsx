import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  History,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { decisionApi, workspaceApi } from '../../services/endpoints';
import type { DecisionItem, DecisionStatus, Project } from '../../types';

export function DecisionsPage() {
  const { user, activeWorkspace } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { success, error: showError } = useToast();

  const workspaceId = activeWorkspace?.id;
  const canEditAny = activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [filterState, setFilterState] = useState<{
    workspaceId?: string;
    projectId: string;
    status: DecisionStatus | 'ALL';
    search: string;
  }>({
    workspaceId,
    projectId: '',
    status: 'ALL',
    search: '',
  });
  const projectFilter = filterState.workspaceId === workspaceId ? filterState.projectId : '';
  const statusFilter = filterState.workspaceId === workspaceId ? filterState.status : 'ALL';
  const searchFilter = filterState.workspaceId === workspaceId ? filterState.search : '';

  const [decisions, setDecisions] = useState<DecisionItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create/Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DecisionItem | null>(null);
  const [title, setTitle] = useState('');
  const [context, setContext] = useState('');
  const [optionsConsidered, setOptionsConsidered] = useState('');
  const [finalDecision, setFinalDecision] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState<DecisionStatus>('ACTIVE');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Detail + Revision history modal
  const [detailDecision, setDetailDecision] = useState<DecisionItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const reqSeqRef = useRef(0);

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (!workspaceId) return;
      const reqId = ++reqSeqRef.current;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const [decRes, projRes] = await Promise.all([
          decisionApi.list(workspaceId, {
            search: searchFilter.trim() || undefined,
            projectId: projectFilter || undefined,
            status: statusFilter,
          }),
          workspaceApi.listProjects(workspaceId),
        ]);
        if (reqId !== reqSeqRef.current) return;
        setDecisions(decRes.data.decisions);
        setProjects(projRes.data.projects.filter((p) => p.status === 'ACTIVE'));
      } catch (err) {
        if (reqId !== reqSeqRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load decision log.');
      } finally {
        if (reqId === reqSeqRef.current && showSpinner) setIsLoading(false);
      }
    },
    [workspaceId, searchFilter, projectFilter, statusFilter]
  );

  useEffect(() => {
    setFormOpen(false);
    setDetailDecision(null);
  }, [workspaceId]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  useEffect(() => {
    if (workspaceId && reconnectCount > 0) loadData(false);
  }, [workspaceId, reconnectCount, loadData]);

  useEffect(() => {
    if (!workspaceId) return;
    const onDecision = (env: { workspaceId: string; data?: { decision?: DecisionItem } }) => {
      if (env.workspaceId !== workspaceId) return;
      const incoming = env.data?.decision;
      if (!incoming || typeof incoming.id !== 'string') return;

      setDecisions((prev) => {
        const existing = prev.find((d) => d.id === incoming.id);
        if (existing && incoming.version < existing.version) return prev;
        if (!existing) return [incoming, ...prev];
        return prev.map((d) => (d.id === incoming.id ? incoming : d));
      });
      setDetailDecision((prev) => {
        if (!prev || prev.id !== incoming.id) return prev;
        if (incoming.version < prev.version) return prev;
        return incoming;
      });
    };

    const u1 = subscribe('decision:created', onDecision);
    const u2 = subscribe('decision:updated', onDecision);
    return () => {
      u1();
      u2();
    };
  }, [workspaceId, subscribe]);

  function canEditDecision(item: DecisionItem): boolean {
    return canEditAny || item.createdBy.id === user?.id;
  }

  function openCreate() {
    setEditing(null);
    setTitle('');
    setContext('');
    setOptionsConsidered('');
    setFinalDecision('');
    setReasoning('');
    setProjectId('');
    setStatus('ACTIVE');
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(item: DecisionItem) {
    setEditing(item);
    setTitle(item.title);
    setContext(item.context);
    setOptionsConsidered(item.optionsConsidered);
    setFinalDecision(item.finalDecision);
    setReasoning(item.reasoning);
    setProjectId(item.projectId ?? '');
    setStatus(item.status);
    setFormError(null);
    setFormOpen(true);
  }

  async function openDetail(item: DecisionItem) {
    if (!workspaceId) return;
    setDetailDecision(item);
    setLoadingDetail(true);
    try {
      const res = await decisionApi.get(workspaceId, item.id);
      setDetailDecision(res.data.decision);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to load decision revisions.');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!workspaceId) return;
    setFormError(null);
    setSaving(true);
    try {
      if (editing) {
        const res = await decisionApi.update(workspaceId, editing.id, {
          expectedVersion: editing.version,
          title: title.trim(),
          context: context.trim(),
          optionsConsidered: optionsConsidered.trim(),
          finalDecision: finalDecision.trim(),
          reasoning: reasoning.trim(),
          projectId: projectId || null,
          status,
        });
        success('Decision updated', 'Previous version preserved in revision history.');
        setFormOpen(false);
        setDetailDecision((prev) => (prev?.id === editing.id ? res.data.decision : prev));
      } else {
        await decisionApi.create(workspaceId, {
          title: title.trim(),
          context: context.trim(),
          optionsConsidered: optionsConsidered.trim(),
          finalDecision: finalDecision.trim(),
          reasoning: reasoning.trim(),
          projectId: projectId || null,
          status,
        });
        success('Decision recorded', 'Team members have been notified.');
        setFormOpen(false);
      }
      await loadData(false);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to save decision.';
      setFormError(message);
      if (err instanceof ApiError && err.status === 409) {
        await loadData(false);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Team Decision Log
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Document key choices, trade-offs, and reasoning with full revision history.
          </p>
        </div>
        <Button type="button" size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreate}>
          Record decision
        </Button>
      </div>

      {/* Filters */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Search decisions"
              value={searchFilter}
              onChange={(e) =>
                setFilterState({
                  workspaceId,
                  projectId: projectFilter,
                  status: statusFilter,
                  search: e.target.value,
                })
              }
              placeholder="Search title, context, or decision..."
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <select
            aria-label="Filter decisions by scope"
            value={projectFilter}
            onChange={(e) =>
              setFilterState({
                workspaceId,
                projectId: e.target.value,
                status: statusFilter,
                search: searchFilter,
              })
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="">All scopes</option>
            <option value="workspace">Workspace-level only</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter decisions by status"
            value={statusFilter}
            onChange={(e) =>
              setFilterState({
                workspaceId,
                projectId: projectFilter,
                status: e.target.value as DecisionStatus | 'ALL',
                search: searchFilter,
              })
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUPERSEDED">Superseded</option>
          </select>
        </div>
      </Card>

      {/* List */}
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : loadError ? (
        <Card className="p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="mt-2 text-sm text-rose-700">{loadError}</p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => loadData(true)}>
            Retry
          </Button>
        </Card>
      ) : decisions.length === 0 ? (
        <Card className="border-dashed p-10 text-center">
          <BookOpen className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-700">No decisions recorded yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Capture architectural choices, scope changes, and team agreements so context is never lost.
          </p>
        </Card>
      ) : (
        <ul className="space-y-3" aria-label="Decision log list">
          {decisions.map((item) => (
            <li key={item.id}>
              <Card className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={item.status === 'ACTIVE' ? 'emerald' : 'neutral'}>
                        {item.status}
                      </Badge>
                      <Badge variant="blue">{item.projectName ?? 'Workspace'}</Badge>
                      <span className="text-[11px] text-slate-400">v{item.version}</span>
                      {item.revisionCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <History className="h-3 w-3" />
                          {item.revisionCount} revision{item.revisionCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>

                    <h2 className="text-sm font-semibold text-slate-900">{item.title}</h2>
                    <p className="line-clamp-2 text-xs text-slate-600">
                      <strong>Decision:</strong> {item.finalDecision}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <Avatar
                        name={item.createdBy.name}
                        color={item.createdBy.avatarColor}
                        size="sm"
                      />
                      <span>
                        By <strong className="text-slate-700">{item.createdBy.name}</strong> · Updated{' '}
                        {new Date(item.updatedAt).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => openDetail(item)}>
                      View &amp; history
                    </Button>
                    {canEditDecision(item) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Edit decision ${item.title}`}
                        onClick={() => openEdit(item)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {/* Create / Edit Modal */}
      <Modal
        isOpen={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? `Edit decision (v${editing.version})` : 'Record a decision'}
        description={
          editing
            ? 'Saving creates a new revision and preserves the previous version.'
            : 'Document the problem, trade-offs, and final choice.'
        }
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label htmlFor="dec-title" className="mb-1 block text-xs font-medium text-slate-700">
              Title
            </label>
            <input
              id="dec-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Use MongoDB Atlas snapshot transactions for dependency writes"
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="dec-project" className="mb-1 block text-xs font-medium text-slate-700">
                Related project (optional)
              </label>
              <select
                id="dec-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <option value="">Workspace-level</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="dec-status" className="mb-1 block text-xs font-medium text-slate-700">
                Status
              </label>
              <select
                id="dec-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as DecisionStatus)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <option value="ACTIVE">Active</option>
                <option value="SUPERSEDED">Superseded</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="dec-context" className="mb-1 block text-xs font-medium text-slate-700">
              Context / problem being addressed
            </label>
            <textarea
              id="dec-context"
              rows={2}
              required
              value={context}
              onChange={(e) => setContext(e.target.value)}
              className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="dec-options" className="mb-1 block text-xs font-medium text-slate-700">
              Options considered (optional)
            </label>
            <textarea
              id="dec-options"
              rows={2}
              value={optionsConsidered}
              onChange={(e) => setOptionsConsidered(e.target.value)}
              className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="dec-final" className="mb-1 block text-xs font-medium text-slate-700">
              Final decision
            </label>
            <textarea
              id="dec-final"
              rows={2}
              required
              value={finalDecision}
              onChange={(e) => setFinalDecision(e.target.value)}
              className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="dec-reasoning" className="mb-1 block text-xs font-medium text-slate-700">
              Reasoning (optional)
            </label>
            <textarea
              id="dec-reasoning"
              rows={2}
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saving}>
              {editing ? 'Save new revision' : 'Record decision'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Detail & Revision History Modal */}
      <Modal
        isOpen={Boolean(detailDecision)}
        onClose={() => setDetailDecision(null)}
        title={detailDecision?.title ?? 'Decision details'}
        description={
          detailDecision
            ? `${detailDecision.projectName ?? 'Workspace'} · v${detailDecision.version} · ${detailDecision.status}`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {detailDecision && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2.5">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-semibold uppercase tracking-wide text-slate-500">Context</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                  {detailDecision.context}
                </p>
              </div>
              {detailDecision.optionsConsidered && (
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="font-semibold uppercase tracking-wide text-slate-500">
                    Options considered
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                    {detailDecision.optionsConsidered}
                  </p>
                </div>
              )}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                <p className="font-semibold uppercase tracking-wide text-emerald-800">
                  Final decision
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-emerald-950">
                  {detailDecision.finalDecision}
                </p>
              </div>
              {detailDecision.reasoning && (
                <div className="rounded-lg bg-blue-50/50 p-3">
                  <p className="font-semibold uppercase tracking-wide text-blue-700">Reasoning</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                    {detailDecision.reasoning}
                  </p>
                </div>
              )}
            </div>

            {/* Revision history */}
            <div className="border-t border-slate-100 pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Revision history
              </h3>
              {loadingDetail ? (
                <p className="mt-2 text-slate-500">Loading revisions...</p>
              ) : !detailDecision.revisions || detailDecision.revisions.length === 0 ? (
                <p className="mt-2 text-slate-400">No previous revisions yet.</p>
              ) : (
                <ul className="mt-2 space-y-2" aria-label="Decision revisions">
                  {detailDecision.revisions.map((rev) => (
                    <li
                      key={rev.version}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          v{rev.version} · {rev.status}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {rev.editedBy.name} · {new Date(rev.editedAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 font-medium text-slate-700">{rev.title}</p>
                      <p className="mt-0.5 text-slate-600">
                        <strong>Final decision:</strong> {rev.finalDecision}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
