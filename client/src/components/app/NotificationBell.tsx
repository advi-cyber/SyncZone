import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Bell, Check, CheckCheck, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { notificationApi } from '../../services/endpoints';
import type { NotificationItem } from '../../types';

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationBell() {
  const { user } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { error: showError } = useToast();
  const navigate = useNavigate();

  const userId = user?.id ?? null;

  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const activeUserIdRef = useRef<string | null>(userId);
  activeUserIdRef.current = userId;

  const fetchNotifications = useCallback(async (showSpinner = true) => {
    const requestedForUser = activeUserIdRef.current;
    if (!requestedForUser) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const res = await notificationApi.list({ limit: 20 });
      // Ignore stale responses if the authenticated user changed mid-flight.
      if (activeUserIdRef.current !== requestedForUser) return;
      setNotifications(res.data.notifications);
      setUnreadCount(res.data.unreadCount);
    } catch (err) {
      if (activeUserIdRef.current !== requestedForUser) return;
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load notifications.');
    } finally {
      if (activeUserIdRef.current === requestedForUser) {
        setIsLoading(false);
      }
    }
  }, []);

  // Reset state immediately when user logs out or switches accounts; fetch fresh list.
  useEffect(() => {
    setNotifications([]);
    setUnreadCount(0);
    setLoadError(null);
    setIsOpen(false);
    if (userId) {
      fetchNotifications(true);
    }
  }, [userId, fetchNotifications]);

  // Reconcile notifications from REST after socket reconnect.
  useEffect(() => {
    if (userId && reconnectCount > 0) {
      fetchNotifications(false);
    }
  }, [userId, reconnectCount, fetchNotifications]);

  // Subscribe to real-time notification events with deduplication by notification.id.
  useEffect(() => {
    if (!userId) return;

    const unsubNew = subscribe<{ notification?: NotificationItem; unreadCount?: number }>(
      'notification:new',
      (envelope) => {
        if (activeUserIdRef.current !== userId) return;
        const incoming = envelope.data?.notification;
        if (!incoming || typeof incoming.id !== 'string') return;

        setNotifications((prev) => {
          if (prev.some((n) => n.id === incoming.id)) return prev;
          return [incoming, ...prev].slice(0, 30);
        });

        if (typeof envelope.data.unreadCount === 'number') {
          setUnreadCount(envelope.data.unreadCount);
        } else if (!incoming.isRead) {
          setUnreadCount((c) => c + 1);
        }
      }
    );

    const unsubUpdated = subscribe<{
      notificationId?: string;
      allRead?: boolean;
      unreadCount?: number;
    }>('notification:updated', (envelope) => {
      if (activeUserIdRef.current !== userId) return;
      const { notificationId, allRead, unreadCount: nextCount } = envelope.data;

      if (allRead) {
        const now = new Date().toISOString();
        setNotifications((prev) =>
          prev.map((n) => (n.isRead ? n : { ...n, isRead: true, readAt: n.readAt ?? now }))
        );
      } else if (typeof notificationId === 'string') {
        const now = new Date().toISOString();
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notificationId ? { ...n, isRead: true, readAt: n.readAt ?? now } : n
          )
        );
      }

      if (typeof nextCount === 'number') {
        setUnreadCount(nextCount);
      }
    });

    return () => {
      unsubNew();
      unsubUpdated();
    };
  }, [userId, subscribe]);

  // Close popover when clicking outside or pressing Escape.
  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  async function handleMarkRead(item: NotificationItem, shouldNavigate = false) {
    if (!item.isRead) {
      setMarkingId(item.id);
      try {
        const res = await notificationApi.markRead(item.id);
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? res.data.notification : n))
        );
        setUnreadCount(res.data.unreadCount);
      } catch (err) {
        showError(err instanceof ApiError ? err.message : 'Could not mark notification as read.');
      } finally {
        setMarkingId(null);
      }
    }

    if (shouldNavigate && item.projectId) {
      setIsOpen(false);
      navigate(`/app/projects/${item.projectId}`);
    }
  }

  async function handleMarkAllRead() {
    setMarkingAll(true);
    try {
      const res = await notificationApi.markAllRead();
      const now = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((n) => (n.isRead ? n : { ...n, isRead: true, readAt: n.readAt ?? now }))
      );
      setUnreadCount(res.data.unreadCount);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not mark all notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next && loadError) fetchNotifications(true);
        }}
        aria-label={
          unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
        }
        aria-expanded={isOpen}
        className="relative rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
      >
        <Bell className="h-4.5 w-4.5" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute top-0.5 right-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-none text-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="region"
          aria-label="Notification center"
          className="absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-elevated sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Notifications</h3>
              {unreadCount > 0 && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                  {unreadCount} unread
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-600 transition-colors hover:bg-blue-50 disabled:opacity-50"
              >
                {markingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                Loading notifications...
              </div>
            ) : loadError ? (
              <div className="p-4 text-center">
                <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                  <AlertCircle className="h-4 w-4" />
                </div>
                <p className="mt-2 text-xs text-rose-700">{loadError}</p>
                <button
                  type="button"
                  onClick={() => fetchNotifications(true)}
                  className="mt-2 text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  Retry
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <p className="text-sm font-medium text-slate-700">You&apos;re all caught up</p>
                <p className="mt-1 text-xs text-slate-500">
                  Task assignments, mentions, and comment updates will appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {notifications.map((item) => (
                  <li
                    key={item.id}
                    className={[
                      'flex items-start gap-3 px-4 py-3 transition-colors',
                      item.isRead ? 'bg-white' : 'bg-blue-50/40',
                    ].join(' ')}
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        item.isRead ? 'bg-transparent' : 'bg-blue-600'
                      }`}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => handleMarkRead(item, Boolean(item.projectId))}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p
                        className={`text-xs leading-snug ${
                          item.isRead ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{item.message}</p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {item.actor.name} · {formatRelativeTime(item.createdAt)}
                      </p>
                    </button>
                    {!item.isRead && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(item, false)}
                        disabled={markingId === item.id}
                        aria-label={`Mark "${item.title}" as read`}
                        title="Mark as read"
                        className="shrink-0 rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-50"
                      >
                        {markingId === item.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
