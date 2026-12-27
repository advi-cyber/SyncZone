import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Calendar,
  History,
  MessageSquare,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { ProjectActivityPanel } from '../../components/app/ProjectActivityPanel';
import { TaskCommentsModal } from '../../components/app/TaskCommentsModal';
import type { AppShellOutletContext } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { workspaceApi } from '../../services/endpoints';
import type {
  Project,
  Task,
  TaskPriority,
  TaskStatus,
  WorkspaceMember,
} from '../../types';

const COLUMNS: Array<{ id: TaskStatus; label: string; dotColor: string }> = [
  { id: 'TODO', label: 'To Do', dotColor: 'bg-slate-400' },
  { id: 'IN_PROGRESS', label: 'In Progress', dotColor: 'bg-blue-500' },
  { id: 'REVIEW', label: 'Review', dotColor: 'bg-amber-500' },
  { id: 'DONE', label: 'Done', dotColor: 'bg-emerald-500' },
];

const priorityVariant: Record<TaskPriority, 'neutral' | 'blue' | 'amber' | 'rose'> = {
  LOW: 'neutral',
  MEDIUM: 'blue',
  HIGH: 'amber',
  URGENT: 'rose',
};

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function isOverdue(task: Task): boolean {
  if (!task.dueDate || task.status === 'DONE') return false;
  const due = new Date(task.dueDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return due < today;
}

export function ProjectBoardPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { user, activeWorkspace, refreshSession } = useAuth();
  const { subscribe, joinProject, reconnectCount, onlineUserIds } = useSocket();
  const { searchQuery } = useOutletContext<AppShellOutletContext>();
  const { success, error: showError } = useToast();

  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Comments modal & Activity panel
  const [commentsTaskId, setCommentsTaskId] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);

  // Filters
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);

  // Drag state (native HTML5 Drag and Drop)
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<TaskStatus | null>(null);

  // Create/Edit task modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>('TODO');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [taskFormError, setTaskFormError] = useState<string | null>(null);
  const [savingTask, setSavingTask] = useState(false);

  // Delete confirmation
  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);

  // Archive project toggle
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [togglingArchive, setTogglingArchive] = useState(false);

  // Track latest applied blocker event timestamp per task to ignore out-of-order updates.
  const blockerEventTsRef = useRef<Map<string, number>>(new Map());

  const workspaceId = activeWorkspace?.id;
  const workspaceRole = activeWorkspace?.role;
  const canManageProject = workspaceRole === 'OWNER' || workspaceRole === 'ADMIN';
  const isArchived = project?.status === 'ARCHIVED';

  const loadBoard = useCallback(async (showSpinner = true) => {
    if (!workspaceId || !projectId) return;
    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const [projRes, tasksRes, memRes] = await Promise.all([
        workspaceApi.getProject(workspaceId, projectId),
        workspaceApi.listTasks(workspaceId, projectId),
        workspaceApi.listMembers(workspaceId),
      ]);
      setProject(projRes.data.project);
      setTasks(tasksRes.data.tasks);
      setMembers(memRes.data.members);
      // Authoritative REST snapshot supersedes prior socket timestamps.
      blockerEventTsRef.current.clear();
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load project board.');
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  }, [workspaceId, projectId]);

  useEffect(() => {
    loadBoard(true);
  }, [loadBoard]);

  // Join the authorized project room on mount and leave on unmount / route change.
  useEffect(() => {
    if (!workspaceId || !projectId) return;
    return joinProject(workspaceId, projectId);
  }, [workspaceId, projectId, joinProject]);

  // Quietly reconcile board state with REST after socket reconnect.
  useEffect(() => {
    if (workspaceId && projectId && reconnectCount > 0) {
      loadBoard(false);
    }
  }, [workspaceId, projectId, reconnectCount, loadBoard]);

  // Subscribe to real-time task & project updates with deduplication and stale-event protection.
  useEffect(() => {
    if (!workspaceId || !projectId) return;

    const unsubCreated = subscribe<{ task?: Task }>('task:created', (envelope) => {
      if (envelope.workspaceId !== workspaceId || envelope.projectId !== projectId) return;
      const incoming = envelope.data?.task;
      if (!incoming || typeof incoming.id !== 'string') return;
      setTasks((prev) => {
        if (prev.some((t) => t.id === incoming.id)) return prev;
        return [incoming, ...prev];
      });
    });

    const unsubUpdated = subscribe<{ task?: Task }>('task:updated', (envelope) => {
      if (envelope.workspaceId !== workspaceId || envelope.projectId !== projectId) return;
      const incoming = envelope.data?.task;
      if (!incoming || typeof incoming.id !== 'string') return;
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== incoming.id) return t;
          // Ignore stale events whose updatedAt is older than the currently displayed task.
          if (new Date(incoming.updatedAt).getTime() < new Date(t.updatedAt).getTime()) {
            return t;
          }
          return incoming;
        })
      );
    });

    const unsubDeleted = subscribe<{ taskId?: string }>('task:deleted', (envelope) => {
      if (envelope.workspaceId !== workspaceId || envelope.projectId !== projectId) return;
      const deletedId = envelope.data?.taskId;
      if (!deletedId) return;
      setTasks((prev) => prev.filter((t) => t.id !== deletedId));
      setCommentsTaskId((current) => (current === deletedId ? null : current));
    });

    const unsubProjectUpdated = subscribe<{ project?: Project }>('project:updated', (envelope) => {
      if (envelope.workspaceId !== workspaceId || envelope.projectId !== projectId) return;
      const incoming = envelope.data?.project;
      if (!incoming || incoming.id !== projectId) return;
      setProject((prev) => {
        if (prev && new Date(incoming.updatedAt).getTime() < new Date(prev.updatedAt).getTime()) {
          return prev;
        }
        return incoming;
      });
    });

    const onBlockerCount = (envelope: {
      workspaceId: string;
      projectId?: string;
      occurredAt?: string;
      data?: {
        taskId?: string;
        openBlockerCount?: number;
        blocker?: { updatedAt?: string };
      };
    }) => {
      if (envelope.workspaceId !== workspaceId || envelope.projectId !== projectId) return;
      const targetTaskId = envelope.data?.taskId;
      const nextCount = envelope.data?.openBlockerCount;
      if (!targetTaskId || typeof nextCount !== 'number') return;

      const incomingTs =
        Date.parse(envelope.occurredAt ?? '') ||
        Date.parse(envelope.data?.blocker?.updatedAt ?? '') ||
        0;
      const lastTs = blockerEventTsRef.current.get(targetTaskId) ?? 0;
      if (incomingTs > 0 && lastTs > 0 && incomingTs < lastTs) {
        return;
      }
      if (incomingTs > 0) {
        blockerEventTsRef.current.set(targetTaskId, incomingTs);
      }

      setTasks((prev) =>
        prev.map((t) => (t.id === targetTaskId ? { ...t, openBlockerCount: nextCount } : t))
      );
    };

    const unsubBlockerCreated = subscribe('blocker:created', onBlockerCount);
    const unsubBlockerResolved = subscribe('blocker:resolved', onBlockerCount);

    return () => {
      unsubCreated();
      unsubUpdated();
      unsubDeleted();
      unsubProjectUpdated();
      unsubBlockerCreated();
      unsubBlockerResolved();
    };
  }, [workspaceId, projectId, subscribe]);

  const handleOpenBlockerCountChange = useCallback((taskId: string, openCount: number) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, openBlockerCount: openCount } : t))
    );
  }, []);

  const assignableMembers = useMemo(() => {
    if (!project) return members;
    if (canManageProject) return members;
    return members.filter((m) => project.memberIds.includes(m.userId));
  }, [members, project, canManageProject]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (blockedOnly && (t.openBlockerCount ?? 0) === 0) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (assigneeFilter === 'unassigned' && t.assigneeId !== null) return false;
      if (assigneeFilter && assigneeFilter !== 'unassigned' && t.assigneeId !== assigneeFilter) {
        return false;
      }
      if (q && !t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tasks, blockedOnly, priorityFilter, assigneeFilter, searchQuery]);

  const tasksByStatus = useMemo(() => {
    const map: Record<TaskStatus, Task[]> = {
      TODO: [],
      IN_PROGRESS: [],
      REVIEW: [],
      DONE: [],
    };
    for (const task of filteredTasks) {
      map[task.status].push(task);
    }
    return map;
  }, [filteredTasks]);

  function canEditTask(task: Task): boolean {
    if (isArchived) return false;
    if (canManageProject) return true;
    return task.createdBy === user?.id || task.assigneeId === user?.id;
  }

  function canDeleteTask(task: Task): boolean {
    if (isArchived) return false;
    if (canManageProject) return true;
    return task.createdBy === user?.id;
  }

  function openCreateTask(initialStatus: TaskStatus = 'TODO') {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setStatus(initialStatus);
    setPriority('MEDIUM');
    setAssigneeId('');
    setDueDate('');
    setTaskFormError(null);
    setTaskModalOpen(true);
  }

  function openEditTask(task: Task) {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setStatus(task.status);
    setPriority(task.priority);
    setAssigneeId(task.assigneeId ?? '');
    setDueDate(toDateInputValue(task.dueDate));
    setTaskFormError(null);
    setTaskModalOpen(true);
  }

  async function handleSaveTask(event: FormEvent) {
    event.preventDefault();
    if (!activeWorkspace || !projectId) return;
    setTaskFormError(null);
    setSavingTask(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        assigneeId: assigneeId || null,
        dueDate: dueDate || null,
      };
      if (editingTask) {
        const res = await workspaceApi.updateTask(
          activeWorkspace.id,
          projectId,
          editingTask.id,
          payload
        );
        setTasks((prev) => prev.map((t) => (t.id === editingTask.id ? res.data.task : t)));
        success('Task updated', res.data.task.title);
      } else {
        const res = await workspaceApi.createTask(activeWorkspace.id, projectId, payload);
        setTasks((prev) => [res.data.task, ...prev]);
        success('Task created', res.data.task.title);
      }
      setTaskModalOpen(false);
    } catch (err) {
      setTaskFormError(err instanceof ApiError ? err.message : 'Unable to save task.');
    } finally {
      setSavingTask(false);
    }
  }

  async function moveTaskToStatus(task: Task, targetStatus: TaskStatus) {
    if (!activeWorkspace || !projectId || task.status === targetStatus) return;
    if (!canEditTask(task)) {
      showError('Permission denied', 'You can only move tasks you created or are assigned to.');
      return;
    }

    const previousTasks = tasks;
    // Optimistic UI update with automatic rollback if API rejects.
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, status: targetStatus } : t))
    );

    try {
      const res = await workspaceApi.updateTask(activeWorkspace.id, projectId, task.id, {
        status: targetStatus,
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.data.task : t)));
    } catch (err) {
      setTasks(previousTasks);
      showError(err instanceof ApiError ? err.message : 'Failed to update task status.');
    }
  }

  async function handleConfirmDeleteTask() {
    if (!activeWorkspace || !projectId || !taskToDelete) return;
    setDeletingTask(true);
    try {
      await workspaceApi.deleteTask(activeWorkspace.id, projectId, taskToDelete.id);
      setTasks((prev) => prev.filter((t) => t.id !== taskToDelete.id));
      success('Task deleted', taskToDelete.title);
      setTaskToDelete(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to delete task.');
    } finally {
      setDeletingTask(false);
    }
  }

  async function handleToggleArchive() {
    if (!activeWorkspace || !project) return;
    const willArchive = project.status === 'ACTIVE';
    setTogglingArchive(true);
    try {
      const res = await workspaceApi.setProjectArchived(
        activeWorkspace.id,
        project.id,
        willArchive
      );
      setProject(res.data.project);
      await refreshSession();
      success(willArchive ? 'Project archived' : 'Project restored');
      setArchiveConfirmOpen(false);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not update project status.');
    } finally {
      setTogglingArchive(false);
    }
  }

  // Native HTML5 Drag and Drop handlers
  function handleDragStart(event: DragEvent<HTMLDivElement>, task: Task) {
    if (!canEditTask(task)) {
      event.preventDefault();
      return;
    }
    setDraggedTaskId(task.id);
    event.dataTransfer.setData('text/plain', task.id);
    event.dataTransfer.effectAllowed = 'move';
  }

  function handleDragOver(event: DragEvent<HTMLElement>, columnId: TaskStatus) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== columnId) {
      setDragOverColumn(columnId);
    }
  }

  function handleDragLeave(columnId: TaskStatus) {
    if (dragOverColumn === columnId) {
      setDragOverColumn(null);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>, targetColumn: TaskStatus) {
    event.preventDefault();
    const droppedId = event.dataTransfer.getData('text/plain') || draggedTaskId;
    setDraggedTaskId(null);
    setDragOverColumn(null);
    if (!droppedId) return;
    const task = tasks.find((t) => t.id === droppedId);
    if (!task) return;
    moveTaskToStatus(task, targetColumn);
  }

  const hasFilters = Boolean(assigneeFilter || priorityFilter || blockedOnly || searchQuery.trim());
  const commentsTask = useMemo(
    () => (commentsTaskId ? tasks.find((t) => t.id === commentsTaskId) ?? null : null),
    [commentsTaskId, tasks]
  );
  const projectMemberList = useMemo(() => {
    if (!project) return [];
    const allowedIds = new Set(project.memberIds);
    return members.filter(
      (m) => m.role === 'OWNER' || m.role === 'ADMIN' || allowedIds.has(m.userId)
    );
  }, [members, project]);
  const onlineProjectCount = useMemo(() => {
    const onlineSet = new Set(onlineUserIds);
    return projectMemberList.filter((m) => onlineSet.has(m.userId)).length;
  }, [projectMemberList, onlineUserIds]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-64 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (loadError || !project) {
    return (
      <div className="space-y-4">
        <Link
          to="/app"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to overview
        </Link>
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700"
        >
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{loadError || 'Project not found.'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="space-y-3">
        <Link
          to="/app"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All projects
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">{project.name}</h1>
              <Badge variant={project.status === 'ACTIVE' ? 'emerald' : 'neutral'}>
                {project.status}
              </Badge>
              <Badge variant="blue">{project.priority}</Badge>
            </div>
            {project.description && (
              <p className="mt-1 max-w-2xl text-sm text-slate-500">{project.description}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onlineProjectCount > 0 && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                title="Online project members"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                {onlineProjectCount} online
              </span>
            )}
            <Button
              variant={showActivity ? 'secondary' : 'outline'}
              size="sm"
              leftIcon={<History className="h-4 w-4" />}
              onClick={() => setShowActivity((v) => !v)}
              aria-expanded={showActivity}
            >
              Activity
            </Button>
            {canManageProject && (
              <Button
                variant="outline"
                size="sm"
                leftIcon={
                  isArchived ? (
                    <ArchiveRestore className="h-4 w-4" />
                  ) : (
                    <Archive className="h-4 w-4" />
                  )
                }
                onClick={() => setArchiveConfirmOpen(true)}
              >
                {isArchived ? 'Restore' : 'Archive'}
              </Button>
            )}
            {!isArchived && (
              <Button
                size="sm"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() => openCreateTask('TODO')}
              >
                New task
              </Button>
            )}
          </div>
        </div>
      </div>

      {isArchived && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
          This project is archived. Tasks are read-only until an Owner or Admin restores the
          project.
        </div>
      )}

      {showActivity && workspaceId && projectId && (
        <ProjectActivityPanel workspaceId={workspaceId} projectId={projectId} />
      )}

      {/* Filter Toolbar */}
      <Card className="p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by assignee"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">All assignees</option>
              <option value="unassigned">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">All priorities</option>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <button
              type="button"
              onClick={() => setBlockedOnly((v) => !v)}
              aria-pressed={blockedOnly}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                blockedOnly
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Blocked only
            </button>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setAssigneeFilter('');
                  setPriorityFilter('');
                  setBlockedOnly(false);
                }}
                className="text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                Clear filters
              </button>
            )}
          </div>

          <p className="text-xs text-slate-500">
            Showing <strong className="text-slate-700">{filteredTasks.length}</strong> of{' '}
            {tasks.length} tasks
          </p>
        </div>
      </Card>

      {/* Kanban Board (4 Columns, Responsive) */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((col) => {
          const columnTasks = tasksByStatus[col.id];
          const isOver = dragOverColumn === col.id;
          return (
            <section
              key={col.id}
              data-testid={`kanban-column-${col.id}`}
              aria-label={col.label}
              onDragOver={(e) => handleDragOver(e, col.id)}
              onDragLeave={() => handleDragLeave(col.id)}
              onDrop={(e) => handleDrop(e, col.id)}
              className={[
                'flex min-h-[340px] flex-col rounded-xl border p-3 transition-colors',
                isOver
                  ? 'border-blue-400 bg-blue-50/50'
                  : 'border-slate-200/90 bg-slate-100/70',
              ].join(' ')}
            >
              <div className="mb-3 flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${col.dotColor}`} aria-hidden="true" />
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    {col.label}
                  </h2>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 shadow-xs">
                    {columnTasks.length}
                  </span>
                </div>
                {!isArchived && (
                  <button
                    type="button"
                    onClick={() => openCreateTask(col.id)}
                    aria-label={`Add task to ${col.label}`}
                    className="rounded-md p-1 text-slate-400 transition-colors hover:bg-white hover:text-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-1 flex-col gap-2.5">
                {columnTasks.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-300/80 bg-white/50 p-4 text-center text-xs text-slate-400">
                    No tasks in {col.label.toLowerCase()}
                  </div>
                ) : (
                  columnTasks.map((task) => {
                    const editable = canEditTask(task);
                    const deletable = canDeleteTask(task);
                    const overdue = isOverdue(task);
                    return (
                      <div
                        key={task.id}
                        draggable={editable}
                        onDragStart={(e) => handleDragStart(e, task)}
                        onDragEnd={() => {
                          setDraggedTaskId(null);
                          setDragOverColumn(null);
                        }}
                        className={[
                          'rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition-shadow',
                          editable ? 'cursor-grab active:cursor-grabbing hover:shadow-sm' : '',
                          draggedTaskId === task.id ? 'opacity-50' : '',
                        ].join(' ')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-medium leading-snug text-slate-900">
                            {task.title}
                          </h3>
                          <Badge variant={priorityVariant[task.priority]}>{task.priority}</Badge>
                        </div>

                        {task.description && (
                          <p className="mt-1.5 line-clamp-2 text-xs text-slate-500">
                            {task.description}
                          </p>
                        )}

                        {(task.openBlockerCount ?? 0) > 0 && (
                          <div className="mt-2">
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                              <ShieldAlert className="h-3 w-3" />
                              Blocked ({task.openBlockerCount})
                            </span>
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 text-slate-600">
                            {task.assignee ? (
                              <>
                                <Avatar
                                  name={task.assignee.name}
                                  color={task.assignee.avatarColor}
                                  size="sm"
                                />
                                <span className="max-w-[95px] truncate font-medium">
                                  {task.assignee.name}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-400">Unassigned</span>
                            )}
                          </div>

                          {task.dueDate && (
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                overdue ? 'text-rose-600' : 'text-slate-500'
                              }`}
                            >
                              <Calendar className="h-3 w-3" />
                              {new Date(task.dueDate).toLocaleDateString()}
                            </span>
                          )}
                        </div>

                        {/* Accessible quick-status selector & action buttons */}
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                          {editable ? (
                            <select
                              aria-label={`Move ${task.title} status`}
                              value={task.status}
                              onChange={(e) =>
                                moveTaskToStatus(task, e.target.value as TaskStatus)
                              }
                              className="h-7 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-600 focus:border-blue-500 focus:outline-none"
                            >
                              {COLUMNS.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span />
                          )}

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setCommentsTaskId(task.id)}
                              aria-label={`Comments for ${task.title}`}
                              title="Comments"
                              className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-600"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                            </button>
                            {editable && (
                              <button
                                type="button"
                                onClick={() => openEditTask(task)}
                                aria-label={`Edit ${task.title}`}
                                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {deletable && (
                              <button
                                type="button"
                                onClick={() => setTaskToDelete(task)}
                                aria-label={`Delete ${task.title}`}
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Create / Edit Task Modal */}
      <Modal
        isOpen={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        title={editingTask ? 'Edit task' : 'Create task'}
        description={`Project: ${project.name}`}
      >
        <form onSubmit={handleSaveTask} className="space-y-4">
          {taskFormError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{taskFormError}</span>
            </div>
          )}

          <Input
            name="taskTitle"
            label="Task title"
            placeholder="e.g., Implement API rate limiting"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <Textarea
            name="taskDescription"
            label="Description (optional)"
            placeholder="Add acceptance criteria or helpful context."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              name="taskStatus"
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as TaskStatus)}
            >
              {COLUMNS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>

            <Select
              name="taskPriority"
              label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
            >
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
              <option value="URGENT">Urgent</option>
            </Select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              name="taskAssignee"
              label="Assignee"
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {assignableMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name} ({m.role})
                </option>
              ))}
            </Select>

            <Input
              name="taskDueDate"
              type="date"
              label="Due date (optional)"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="outline" onClick={() => setTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={savingTask}>
              {editingTask ? 'Save changes' : 'Create task'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(taskToDelete)}
        onClose={() => setTaskToDelete(null)}
        onConfirm={handleConfirmDeleteTask}
        isLoading={deletingTask}
        title="Delete task?"
        description={`Permanently delete "${taskToDelete?.title ?? ''}"? This cannot be undone.`}
        confirmLabel="Delete task"
      />

      <ConfirmDialog
        isOpen={archiveConfirmOpen}
        onClose={() => setArchiveConfirmOpen(false)}
        onConfirm={handleToggleArchive}
        isLoading={togglingArchive}
        variant={isArchived ? 'primary' : 'danger'}
        title={isArchived ? 'Restore project?' : 'Archive project?'}
        description={
          isArchived
            ? `Restoring "${project.name}" counts toward your plan's active project limit.`
            : `Archiving "${project.name}" makes tasks read-only and frees an active project slot.`
        }
        confirmLabel={isArchived ? 'Restore project' : 'Archive project'}
      />

      {workspaceId && projectId && (
        <TaskCommentsModal
          isOpen={Boolean(commentsTask)}
          onClose={() => setCommentsTaskId(null)}
          workspaceId={workspaceId}
          projectId={projectId}
          task={commentsTask}
          projectMembers={projectMemberList}
          projectTasks={tasks}
          isArchived={isArchived}
          canModerate={canManageProject}
          onOpenBlockerCountChange={handleOpenBlockerCountChange}
        />
      )}
    </div>
  );
}
