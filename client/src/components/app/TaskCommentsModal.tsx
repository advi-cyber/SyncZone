import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, AtSign, Loader2, Send, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { commentApi } from '../../services/endpoints';
import type { Task, TaskComment, WorkspaceMember } from '../../types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Avatar, Badge } from '../ui/Primitives';
import { TaskBlockersSection } from './TaskBlockersSection';
import { TaskDependenciesSection } from './TaskDependenciesSection';

interface TaskCommentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  projectId: string;
  task: Task | null;
  projectMembers: WorkspaceMember[];
  projectTasks?: Task[];
  isArchived: boolean;
  canModerate: boolean;
  onOpenBlockerCountChange?: (taskId: string, openCount: number) => void;
}

function formatTimestamp(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleString();
}

export function TaskCommentsModal({
  isOpen,
  onClose,
  workspaceId,
  projectId,
  task,
  projectMembers,
  projectTasks = [],
  isArchived,
  canModerate,
  onOpenBlockerCountChange,
}: TaskCommentsModalProps) {
  const { user } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { error: showError } = useToast();

  const taskId = task?.id ?? null;

  const [activeTab, setActiveTab] = useState<'comments' | 'dependencies' | 'blockers'>('comments');
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchComments = useCallback(
    async (showSpinner = true) => {
      if (!taskId) return;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const res = await commentApi.list(workspaceId, projectId, taskId);
        setComments(res.data.comments);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load comments.');
      } finally {
        setIsLoading(false);
      }
    },
    [workspaceId, projectId, taskId]
  );

  useEffect(() => {
    if (isOpen && taskId) {
      setActiveTab('comments');
      setContent('');
      setSubmitError(null);
      fetchComments(true);
    } else {
      setComments([]);
    }
  }, [isOpen, taskId, fetchComments]);

  // Reconcile comments after socket reconnect.
  useEffect(() => {
    if (isOpen && taskId && reconnectCount > 0) {
      fetchComments(false);
    }
  }, [isOpen, taskId, reconnectCount, fetchComments]);

  // Live comment:created & comment:deleted updates.
  useEffect(() => {
    if (!isOpen || !taskId) return;

    const unsubCreated = subscribe<{ taskId?: string; comment?: TaskComment }>(
      'comment:created',
      (envelope) => {
        if (envelope.projectId !== projectId || envelope.data?.taskId !== taskId) return;
        const incoming = envelope.data.comment;
        if (!incoming || typeof incoming.id !== 'string') return;
        setComments((prev) => {
          if (prev.some((c) => c.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
      }
    );

    const unsubDeleted = subscribe<{ taskId?: string; commentId?: string }>(
      'comment:deleted',
      (envelope) => {
        if (envelope.projectId !== projectId || envelope.data?.taskId !== taskId) return;
        const removedId = envelope.data.commentId;
        if (!removedId) return;
        setComments((prev) => prev.filter((c) => c.id !== removedId));
      }
    );

    return () => {
      unsubCreated();
      unsubDeleted();
    };
  }, [isOpen, taskId, projectId, subscribe]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!taskId || isArchived) return;
    const trimmed = content.trim();
    if (!trimmed) {
      setSubmitError('Comment cannot be empty.');
      return;
    }

    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await commentApi.create(workspaceId, projectId, taskId, { content: trimmed });
      setComments((prev) => {
        if (prev.some((c) => c.id === res.data.comment.id)) return prev;
        return [...prev, res.data.comment];
      });
      setContent('');
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Unable to post comment.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(commentId: string) {
    if (!taskId || isArchived) return;
    setDeletingId(commentId);
    try {
      await commentApi.remove(workspaceId, projectId, taskId, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to delete comment.');
    } finally {
      setDeletingId(null);
    }
  }

  function insertMention(email: string) {
    setContent((prev) => {
      const prefix = prev.length > 0 && !prev.endsWith(' ') ? `${prev} ` : prev;
      return `${prefix}@${email} `;
    });
  }

  if (!task) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={task.title}
      description={task.description || 'Task discussion and mentions.'}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="blue">{task.status.replace('_', ' ')}</Badge>
            <Badge variant={task.priority === 'URGENT' ? 'rose' : 'neutral'}>
              {task.priority}
            </Badge>
            <span className="text-xs text-slate-500">
              {task.assignee ? `Assigned to ${task.assignee.name}` : 'Unassigned'}
            </span>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('comments')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                activeTab === 'comments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Comments
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('dependencies')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                activeTab === 'dependencies'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dependencies
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('blockers')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                activeTab === 'blockers'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Blockers
              {(task.openBlockerCount ?? 0) > 0 && (
                <span className="ml-1.5 inline-flex items-center rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                  {task.openBlockerCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {activeTab === 'blockers' ? (
          <TaskBlockersSection
            workspaceId={workspaceId}
            projectId={projectId}
            task={task}
            isArchived={isArchived}
            canModerate={canModerate}
            onOpenCountChange={onOpenBlockerCountChange}
          />
        ) : activeTab === 'dependencies' ? (
          <TaskDependenciesSection
            workspaceId={workspaceId}
            projectId={projectId}
            taskId={task.id}
            projectTasks={projectTasks}
            isArchived={isArchived}
          />
        ) : (
        <>
        {/* Comments List */}
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              Loading comments...
            </div>
          ) : loadError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs text-rose-700">
              <p>{loadError}</p>
              <button
                type="button"
                onClick={() => fetchComments(true)}
                className="mt-1.5 font-semibold text-blue-600 hover:text-blue-700"
              >
                Retry
              </button>
            </div>
          ) : comments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">No comments yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Start the discussion or mention a teammate with <code>@email</code>.
              </p>
            </div>
          ) : (
            <ul className="space-y-3" aria-label="Task comments">
              {comments.map((comment) => {
                const canDelete =
                  !isArchived && (canModerate || comment.author.id === user?.id);
                return (
                  <li
                    key={comment.id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Avatar
                          name={comment.author.name}
                          color={comment.author.avatarColor}
                          size="sm"
                        />
                        <div>
                          <p className="text-xs font-semibold text-slate-900">
                            {comment.author.name}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {formatTimestamp(comment.createdAt)}
                          </p>
                        </div>
                      </div>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDelete(comment.id)}
                          disabled={deletingId === comment.id}
                          aria-label={`Delete comment by ${comment.author.name}`}
                          className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                        >
                          {deletingId === comment.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
                      {comment.content}
                    </p>

                    {comment.mentions.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <AtSign className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        {comment.mentions.map((m) => (
                          <span
                            key={m.id}
                            className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700"
                          >
                            {m.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Add Comment Form */}
        {isArchived ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Comments are read-only while this project is archived.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2.5 border-t border-slate-100 pt-3">
            {submitError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <label htmlFor="new-comment-input" className="sr-only">
              Add a comment
            </label>
            <textarea
              id="new-comment-input"
              rows={2}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write a comment... Use @email to mention a project member."
              className="block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />

            {projectMembers.filter((m) => m.userId !== user?.id).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Mention:</span>
                {projectMembers
                  .filter((m) => m.userId !== user?.id)
                  .slice(0, 6)
                  .map((m) => (
                    <button
                      key={m.userId}
                      type="button"
                      onClick={() => insertMention(m.email)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      @{m.name}
                    </button>
                  ))}
              </div>
            )}

            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                isLoading={submitting}
                disabled={!content.trim()}
                leftIcon={<Send className="h-3.5 w-3.5" />}
              >
                Post comment
              </Button>
            </div>
          </form>
        )}
        </>
        )}
      </div>
    </Modal>
  );
}
