import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  FolderKanban,
  Layers,
  Plus,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AppShellOutletContext } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { workspaceApi } from '../../services/endpoints';
import type { Project, ProjectPriority } from '../../types';

const priorityBadge: Record<ProjectPriority, 'neutral' | 'amber' | 'rose'> = {
  LOW: 'neutral',
  MEDIUM: 'amber',
  HIGH: 'rose',
};

export function DashboardPage() {
  const { user, activeWorkspace, refreshSession } = useAuth();
  const { searchQuery } = useOutletContext<AppShellOutletContext>();
  const { success } = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [projectDesc, setProjectDesc] = useState('');
  const [projectPriority, setProjectPriority] = useState<ProjectPriority>('MEDIUM');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const fetchProjects = useCallback(async () => {
    if (!activeWorkspace) {
      setProjects([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await workspaceApi.listProjects(activeWorkspace.id);
      setProjects(res.data.projects);
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'Unable to load workspace projects right now.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  async function handleCreateProject(event: FormEvent) {
    event.preventDefault();
    if (!activeWorkspace) return;
    setFormError(null);
    setIsCreating(true);
    try {
      const res = await workspaceApi.createProject(activeWorkspace.id, {
        name: projectName.trim(),
        description: projectDesc.trim(),
        priority: projectPriority,
        startDate: startDate || null,
        endDate: endDate || null,
      });
      setProjects((prev) => [res.data.project, ...prev]);
      setCreateOpen(false);
      setProjectName('');
      setProjectDesc('');
      setProjectPriority('MEDIUM');
      setStartDate('');
      setEndDate('');
      await refreshSession();
      success('Project created', `${res.data.project.name} is saved to ${activeWorkspace.name}.`);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to create project.');
    } finally {
      setIsCreating(false);
    }
  }

  const canManageProjects = activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {activeWorkspace?.name ?? 'Workspace'}
            </h1>
            {activeWorkspace && <Badge variant="blue">{activeWorkspace.plan} plan</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Welcome back, {user?.name}. Manage your workspace projects and account settings here.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link to="/app/settings">
            <Button variant="outline" size="sm" leftIcon={<Settings className="h-4 w-4" />}>
              Settings
            </Button>
          </Link>
          {canManageProjects && (
            <Button
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => {
                setFormError(null);
                setCreateOpen(true);
              }}
            >
              New project
            </Button>
          )}
        </div>
      </div>

      {/* Live Workspace Metrics from MongoDB */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Active Projects</span>
            <FolderKanban className="h-4 w-4 text-blue-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {activeWorkspace?.activeProjectCount ?? 0}
            <span className="ml-1 text-sm font-normal text-slate-400">
              / {activeWorkspace?.limits.maxActiveProjects ?? 3}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500">Current plan quota</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Members</span>
            <Users className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {activeWorkspace?.memberCount ?? 1}
            <span className="ml-1 text-sm font-normal text-slate-400">
              / {activeWorkspace?.limits.maxMembersPerWorkspace ?? 5}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500">Invitations arrive in Phase 2</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Your Role</span>
            <ShieldCheck className="h-4 w-4 text-slate-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {activeWorkspace?.role ?? 'OWNER'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Enforced on backend API</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Subscription</span>
            <Layers className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {activeWorkspace?.plan ?? 'FREE'}
          </p>
          <p className="mt-1 text-xs capitalize text-slate-500">
            Status: {activeWorkspace?.subscriptionStatus ?? 'active'}
          </p>
        </Card>
      </div>

      {/* Projects List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Projects</h2>
          {searchQuery.trim() && (
            <span className="text-xs text-slate-500">
              Filtering by &ldquo;{searchQuery.trim()}&rdquo;
            </span>
          )}
        </div>

        {loadError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Card key={i} className="space-y-3 p-5">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-1/2" />
              </Card>
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          <EmptyState
            icon={<FolderKanban className="h-5 w-5" />}
            title={searchQuery.trim() ? 'No matching projects' : 'No projects yet'}
            description={
              searchQuery.trim()
                ? 'Try clearing your search query to see all projects in this workspace.'
                : 'Create your first project to organize work inside this workspace. Full Kanban boards and tasks will launch in Phase 2.'
            }
            action={
              !searchQuery.trim() && canManageProjects ? (
                <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
                  Create first project
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((project) => (
              <Card key={project.id} className="flex flex-col p-5 transition-colors hover:border-slate-300">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{project.name}</h3>
                  <Badge variant={priorityBadge[project.priority]}>{project.priority}</Badge>
                </div>
                <p className="mt-2 line-clamp-2 flex-1 text-xs leading-relaxed text-slate-500">
                  {project.description || 'No description added yet.'}
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {project.endDate
                      ? `Due ${new Date(project.endDate).toLocaleDateString()}`
                      : `Created ${new Date(project.createdAt).toLocaleDateString()}`}
                  </span>
                  <span className="font-medium text-emerald-700">{project.status}</span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Honest Phase Roadmap Panel */}
      <Card className="border-dashed bg-slate-50/70 p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Phase 1 Foundation Active
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Authentication, MongoDB persistence, onboarding, workspace isolation, and project
              creation are live. Next up in <strong>Phase 2</strong>: team invitations, member
              roles, task CRUD, and the drag-and-drop Kanban board.
            </p>
          </div>
          <Badge variant="neutral" className="self-start sm:self-center">
            No mock data
          </Badge>
        </div>
      </Card>

      {/* Create Project Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create a new project"
        description={`This project will be added to ${activeWorkspace?.name ?? 'your workspace'}.`}
      >
        <form onSubmit={handleCreateProject} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <Input
            name="projectName"
            label="Project name"
            placeholder="e.g., Mobile App Beta"
            required
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
          />
          <Textarea
            name="projectDescription"
            label="Description (optional)"
            placeholder="Outline the goal and scope for this project."
            value={projectDesc}
            onChange={(e) => setProjectDesc(e.target.value)}
          />
          <Select
            name="projectPriority"
            label="Priority"
            value={projectPriority}
            onChange={(e) => setProjectPriority(e.target.value as ProjectPriority)}
          >
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
          </Select>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              name="startDate"
              type="date"
              label="Start date (optional)"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <Input
              name="endDate"
              type="date"
              label="Target end date (optional)"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isCreating}>
              Create project
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
