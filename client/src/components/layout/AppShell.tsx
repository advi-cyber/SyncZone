import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  UserCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { BrandMark } from '../ui/BrandMark';
import { Avatar, Badge } from '../ui/Primitives';

export interface AppShellOutletContext {
  searchQuery: string;
}

const NAV_ITEMS = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/settings', label: 'Settings', icon: Settings, end: false },
];

export function AppShell() {
  const { user, workspaces, activeWorkspace, switchWorkspace, logout } = useAuth();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const wsRef = useRef<HTMLDivElement>(null);
  const mobileWsRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      const insideWs =
        (wsRef.current && wsRef.current.contains(target)) ||
        (mobileWsRef.current && mobileWsRef.current.contains(target));
      if (!insideWs) setWorkspaceMenuOpen(false);
      if (notifRef.current && !notifRef.current.contains(target)) setNotificationsOpen(false);
      if (userRef.current && !userRef.current.contains(target)) setUserMenuOpen(false);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  async function handleSwitchWorkspace(workspaceId: string) {
    setWorkspaceMenuOpen(false);
    if (workspaceId === activeWorkspace?.id) return;
    try {
      await switchWorkspace(workspaceId);
      const target = workspaces.find((ws) => ws.id === workspaceId);
      success('Workspace switched', target ? `Now viewing ${target.name}.` : undefined);
    } catch {
      showError('Could not switch workspace.');
    }
  }

  async function handleLogout() {
    setUserMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  }

  const sidebarContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col bg-white">
      {/* Brand + Collapse button */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200/80 px-4">
        <Link
          to="/app"
          onClick={() => isMobile && setMobileOpen(false)}
          className="flex items-center gap-2.5 overflow-hidden"
        >
          <BrandMark size="sm" />
          {(!collapsed || isMobile) && (
            <span className="truncate text-sm font-semibold tracking-tight text-slate-900">
              SyncZone
            </span>
          )}
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {/* Workspace Switcher */}
      <div className="border-b border-slate-200/80 p-3" ref={isMobile ? mobileWsRef : wsRef}>
        <div className="relative">
          <button
            type="button"
            onClick={() => setWorkspaceMenuOpen((v) => !v)}
            aria-expanded={workspaceMenuOpen}
            className={[
              'flex w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-100',
              collapsed && !isMobile ? 'justify-center' : '',
            ].join(' ')}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-600 text-xs font-semibold text-white">
              {activeWorkspace?.name?.[0]?.toUpperCase() ?? 'W'}
            </span>
            {(!collapsed || isMobile) && (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-slate-900">
                    {activeWorkspace?.name ?? 'No workspace'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {activeWorkspace?.plan ?? 'FREE'} plan · {activeWorkspace?.role ?? 'MEMBER'}
                  </p>
                </div>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </>
            )}
          </button>

          {workspaceMenuOpen && (!collapsed || isMobile) && (
            <div className="absolute right-0 left-0 z-30 mt-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-elevated">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Workspaces
              </p>
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => handleSwitchWorkspace(ws.id)}
                  className={[
                    'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                    ws.id === activeWorkspace?.id
                      ? 'bg-blue-50 font-semibold text-blue-700'
                      : 'text-slate-700 hover:bg-slate-100',
                  ].join(' ')}
                >
                  <span className="truncate">{ws.name}</span>
                  <span className="text-[10px] text-slate-400">{ws.role}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => isMobile && setMobileOpen(false)}
              className={({ isActive }) =>
                [
                  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                  collapsed && !isMobile ? 'justify-center' : '',
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                ].join(' ')
              }
              title={collapsed && !isMobile ? item.label : undefined}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {(!collapsed || isMobile) && <span>{item.label}</span>}
            </NavLink>
          );
        })}

        {(!collapsed || isMobile) && (
          <div className="pt-5">
            <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Upcoming Phases
            </p>
            <div className="space-y-1 px-2.5 text-xs text-slate-400">
              <p className="flex items-center justify-between py-1">
                <span>Team & Kanban</span>
                <span className="text-[10px]">Ph 2</span>
              </p>
              <p className="flex items-center justify-between py-1">
                <span>Live Sync & Alerts</span>
                <span className="text-[10px]">Ph 3</span>
              </p>
              <p className="flex items-center justify-between py-1">
                <span>Workload & Blockers</span>
                <span className="text-[10px]">Ph 4</span>
              </p>
              <p className="flex items-center justify-between py-1">
                <span>Billing & Plans</span>
                <span className="text-[10px]">Ph 5</span>
              </p>
            </div>
          </div>
        )}
      </nav>

      {/* Footer status */}
      {(!collapsed || isMobile) && (
        <div className="border-t border-slate-200/80 p-3">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700">Phase 1 Foundation</span>
              <Badge variant="emerald">Live</Badge>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">Auth, DB & Workspace Shell</p>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={[
          'hidden shrink-0 border-r border-slate-200/80 bg-white transition-[width] duration-200 md:block',
          collapsed ? 'w-[72px]' : 'w-64',
        ].join(' ')}
      >
        <div className="sticky top-0 h-screen">{sidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-slate-200 bg-white shadow-elevated">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Global Search (filters workspace projects in Overview) */}
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects..."
                aria-label="Search projects"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Notification Center Popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              >
                <Bell className="h-4.5 w-4.5" />
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-elevated">
                  <h3 className="text-sm font-semibold text-slate-900">Notifications</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">
                    No notifications yet. Real-time task assignments, mentions, and blocker alerts
                    will appear here starting in Phase 3.
                  </p>
                </div>
              )}
            </div>

            {/* User Profile Menu */}
            <div className="relative" ref={userRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-expanded={userMenuOpen}
                className="flex items-center gap-2 rounded-lg p-1.5 transition-colors hover:bg-slate-100"
              >
                <Avatar name={user?.name ?? 'User'} color={user?.avatarColor} size="sm" />
                <span className="hidden max-w-[140px] truncate text-sm font-medium text-slate-700 sm:inline">
                  {user?.name}
                </span>
                <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 sm:inline" />
              </button>
              {userMenuOpen && (
                <div className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-elevated">
                  <div className="border-b border-slate-100 px-3 py-2">
                    <p className="truncate text-sm font-semibold text-slate-900">{user?.name}</p>
                    <p className="truncate text-xs text-slate-500">{user?.email}</p>
                  </div>
                  <Link
                    to="/app/settings"
                    onClick={() => setUserMenuOpen(false)}
                    className="mt-1 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                  >
                    <UserCircle2 className="h-4 w-4 text-slate-400" />
                    Profile & settings
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-rose-600 hover:bg-rose-50"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 lg:px-8">
          <Outlet context={{ searchQuery } satisfies AppShellOutletContext} />
        </main>
      </div>
    </div>
  );
}
