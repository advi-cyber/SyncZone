import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Calendar,
  FolderKanban,
  Layers,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AppShellOutletContext } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { workspaceApi } from '../../services/endpoints';
import type { Project, ProjectPriority, WorkspaceMember } from '../../types';

const priorityBadge: Record<ProjectPriority, 'neutral' | 'amber' | 'rose'> = {
  LOW: 'neutral',
  MEDIUM: 'amber',
  HIGH: 'rose',
};

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

export function DashboardPage() {
  const { user, activeWorkspace, refreshSession } = useAuth();
  const { subscribe, reconnectCount } = useSocket();
  const { searchQuery } = useOutletContext<AppShellOutletContext>();
  const { success, error: showError } = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create / Edit Project Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [projectName, setProjectName] = useState('');
  const [projectDesc, setProjectDesc] = useState('');
  const [projectPriority, setProjectPriority] = useState<ProjectPriority>('MEDIUM');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Archive / Restore dialog
  const [projectToToggle, setProjectToToggle] = useState<Project | null>(null);
  const [togglingArchive, setTogglingArchive] = useState(false);

  const workspaceId = activeWorkspace?.id;
  const workspaceRole = activeWorkspace?.role;
  const currentUserId = user?.id;
  const canManageProjects = workspaceRole === 'OWNER' || workspaceRole === 'ADMIN';

  const fetchData = useCallback(async (showSpinner = true) => {
    if (!workspaceId) {
      setProjects([]);
      setMembers([]);
      setIsLoading(false);
      return;
    }
    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const [projRes, memRes] = await Promise.all([
        workspaceApi.listProjects(workspaceId),
        workspaceApi.listMembers(workspaceId),
      ]);
      setProjects(projRes.data.projects);
      setMembers(memRes.data.members);
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'Unable to load workspace projects right now.'
      );
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  // Reconcile projects and members quietly after socket reconnect.
  useEffect(() => {
    if (workspaceId && reconnectCount > 0) {
      fetchData(false);
    }
  }, [workspaceId, reconnectCount, fetchData]);

  // Live project:created & project:updated events (authorized user rooms only on backend).
  useEffect(() => {
    if (!workspaceId) return;

    const unsubCreated = subscribe<{ project?: Project }>('project:created', (envelope) => {
      if (envelope.workspaceId !== workspaceId) return;
      const incoming = envelope.data?.project;
      if (!incoming || typeof incoming.id !== 'string') return;
      if (
        workspaceRole === 'MEMBER' &&
        currentUserId &&
        !incoming.memberIds.includes(currentUserId)
      ) {
        return;
      }
      setProjects((prev) => {
        if (prev.some((p) => p.id === incoming.id)) return prev;
        return [incoming, ...prev];
      });
    });

    const unsubUpdated = subscribe<{ project?: Project }>('project:updated', (envelope) => {
      if (envelope.workspaceId !== workspaceId) return;
      const incoming = envelope.data?.project;
      if (!incoming || typeof incoming.id !== 'string') return;

      const memberHasAccess =
        workspaceRole !== 'MEMBER' ||
        !currentUserId ||
        incoming.memberIds.includes(currentUserId);

      setProjects((prev) => {
        if (!memberHasAccess) {
          return prev.filter((p) => p.id !== incoming.id);
        }
        const existingIndex = prev.findIndex((p) => p.id === incoming.id);
        if (existingIndex === -1) {
          return [incoming, ...prev];
        }
        const existing = prev[existingIndex];
        if (new Date(incoming.updatedAt).getTime() < new Date(existing.updatedAt).getTime()) {
          return prev;
        }
        const next = [...prev];
        next[existingIndex] = incoming;
        return next;
      });
    });

    return () => {
      unsubCreated();
      unsubUpdated();
    };
  }, [workspaceId, workspaceRole, currentUserId, subscribe]);

  const activeProjectsCount = useMemo(
    () => projects.filter((p) => p.status === 'ACTIVE').length,
    [projects]
  );
  const archivedProjectsCount = useMemo(
    () => projects.filter((p) => p.status === 'ARCHIVED').length,
    [projects]
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (p.status !== statusFilter) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    });
  }, [projects, searchQuery, statusFilter]);

  function openCreateModal() {
    setEditingProject(null);
    setProjectName('');
    setProjectDesc('');
    setProjectPriority('MEDIUM');
    setStartDate('');
    setEndDate('');
    setSelectedMemberIds(user ? [user.id] : []);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(project: Project) {
    setEditingProject(project);
    setProjectName(project.name);
    setProjectDesc(project.description);
    setProjectPriority(project.priority);
    setStartDate(toDateInputValue(project.startDate));
    setEndDate(toDateInputValue(project.endDate));
    setSelectedMemberIds(project.memberIds);
    setFormError(null);
    setModalOpen(true);
  }

  function toggleMemberSelection(userId: string) {
    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  async function handleSaveProject(event: FormEvent) {
    event.preventDefault();
    if (!activeWorkspace) return;
    setFormError(null);
    setIsSaving(true);
    try {
      if (editingProject) {
        const res = await workspaceApi.updateProject(activeWorkspace.id, editingProject.id, {
          name: projectName.trim(),
          description: projectDesc.trim(),
          priority: projectPriority,
          startDate: startDate || null,
          endDate: endDate || null,
          memberIds: selectedMemberIds,
        });
        setProjects((prev) =>
          prev.map((p) => (p.id === editingProject.id ? res.data.project : p))
        );
        success('Project updated', `${res.data.project.name} has been saved.`);
      } else {
        const res = await workspaceApi.createProject(activeWorkspace.id, {
          name: projectName.trim(),
          description: projectDesc.trim(),
          priority: projectPriority,
          startDate: startDate || null,
          endDate: endDate || null,
          memberIds: selectedMemberIds,
        });
        setProjects((prev) => {
          if (prev.some((p) => p.id === res.data.project.id)) return prev;
          return [res.data.project, ...prev];
        });
        setStatusFilter('ACTIVE');
        await refreshSession();
        success('Project created', `${res.data.project.name} is saved to ${activeWorkspace.name}.`);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save project.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmToggleArchive() {
    if (!activeWorkspace || !projectToToggle) return;
    const willArchive = projectToToggle.status === 'ACTIVE';
    setTogglingArchive(true);
    try {
      const res = await workspaceApi.setProjectArchived(
        activeWorkspace.id,
        projectToToggle.id,
        willArchive
      );
      setProjects((prev) =>
        prev.map((p) => (p.id === projectToToggle.id ? res.data.project : p))
      );
      await refreshSession();
      success(
        willArchive ? 'Project archived' : 'Project restored',
        `${projectToToggle.name} is now ${willArchive ? 'archived' : 'active'}.`
      );
      setProjectToToggle(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Unable to update project status.');
    } finally {
      setTogglingArchive(false);
    }
  }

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
            Welcome back, {user?.name}. Open a project to manage its Kanban board and tasks.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link to="/app/settings">
            <Button variant="outline" size="sm" leftIcon={<Settings className="h-4 w-4" />}>
              Settings
            </Button>
          </Link>
          {canManageProjects && (
            <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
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
            {isLoading ? (activeWorkspace?.activeProjectCount ?? 0) : activeProjectsCount}
            <span className="ml-1 text-sm font-normal text-slate-400">
              / {activeWorkspace?.limits.maxActiveProjects ?? 3}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {archivedProjectsCount} archived
          </p>
        </Card>

        <Link to="/app/team" className="block">
          <Card className="h-full p-5 transition-colors hover:border-blue-300">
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
            <p className="mt-1 text-xs text-blue-600 font-medium">Manage team & invites →</p>
          </Card>
        </Link>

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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900">Projects</h2>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('ACTIVE')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  statusFilter === 'ACTIVE'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active ({activeProjectsCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('ARCHIVED')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  statusFilter === 'ARCHIVED'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Archived ({archivedProjectsCount})
              </button>
            </div>
          </div>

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
            title={
              searchQuery.trim()
                ? 'No matching projects'
                : statusFilter === 'ARCHIVED'
                  ? 'No archived projects'
                  : 'No projects yet'
            }
            description={
              searchQuery.trim()
                ? 'Try clearing your search query to see projects in this tab.'
                : statusFilter === 'ARCHIVED'
                  ? 'Projects you archive will appear here and can be restored when plan slots allow.'
                  : canManageProjects
                    ? 'Create your first project to start organizing tasks on a Kanban board.'
                    : 'Ask a workspace Owner or Admin to assign you to a project.'
            }
            action={
              !searchQuery.trim() && statusFilter === 'ACTIVE' && canManageProjects ? (
                <Button leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
                  Create first project
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((project) => (
              <Card
                key={project.id}
                className="flex flex-col p-5 transition-colors hover:border-slate-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/app/projects/${project.id}`}
                    className="text-sm font-semibold text-slate-900 hover:text-blue-600"
                  >
                    {project.name}
                  </Link>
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
                      : `${project.memberIds.length} member${project.memberIds.length === 1 ? '' : 's'}`}
                  </span>
                  <span
                    className={`font-medium ${
                      project.status === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {project.status}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <Link to={`/app/projects/${project.id}`} className="flex-1">
                    <Button variant="outline" size="sm" fullWidth>
                      Open board
                    </Button>
                  </Link>
                  {canManageProjects && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(project)}
                        aria-label={`Edit ${project.name}`}
                        title="Edit project"
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setProjectToToggle(project)}
                        aria-label={
                          project.status === 'ACTIVE'
                            ? `Archive ${project.name}`
                            : `Restore ${project.name}`
                        }
                        title={project.status === 'ACTIVE' ? 'Archive project' : 'Restore project'}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                      >
                        {project.status === 'ACTIVE' ? (
                          <Archive className="h-3.5 w-3.5" />
                        ) : (
                          <ArchiveRestore className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Create / Edit Project Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingProject ? 'Edit project' : 'Create a new project'}
        description={
          editingProject
            ? `Update details and member access for ${editingProject.name}.`
            : `This project will be added to ${activeWorkspace?.name ?? 'your workspace'}.`
        }
      >
        <form onSubmit={handleSaveProject} className="space-y-4">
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

          {members.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Assigned members</p>
              <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                {members.map((member) => (
                  <label
                    key={member.userId}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1 text-xs hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedMemberIds.includes(member.userId)}
                        onChange={() => toggleMemberSelection(member.userId)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="font-medium text-slate-800">{member.name}</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{member.role}</span>
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Members can only view projects they are assigned to. Owners and Admins can view all
                projects.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSaving}>
              {editingProject ? 'Save changes' : 'Create project'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(projectToToggle)}
        onClose={() => setProjectToToggle(null)}
        onConfirm={handleConfirmToggleArchive}
        isLoading={togglingArchive}
        variant={projectToToggle?.status === 'ACTIVE' ? 'danger' : 'primary'}
        title={
          projectToToggle?.status === 'ACTIVE' ? 'Archive project?' : 'Restore project to active?'
        }
        description={
          projectToToggle?.status === 'ACTIVE'
            ? `Archiving "${projectToToggle.name}" frees an active project slot on your plan and makes tasks read-only until restored.`
            : `Restoring "${projectToToggle?.name ?? ''}" counts toward your plan's active project quota.`
        }
        confirmLabel={projectToToggle?.status === 'ACTIVE' ? 'Archive project' : 'Restore project'}
      />
    </div>
  );
}
