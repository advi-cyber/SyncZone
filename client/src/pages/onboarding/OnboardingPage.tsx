import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Building2, Check, FolderKanban, Users } from 'lucide-react';
import { BrandMark } from '../../components/ui/BrandMark';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Primitives';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { authApi, workspaceApi } from '../../services/endpoints';
import type { ProjectPriority, WorkspaceSummary } from '../../types';

export function OnboardingPage() {
  const { user, workspaces, activeWorkspace, refreshSession, setWorkspaces, setUser } = useAuth();
  const { success } = useToast();
  const navigate = useNavigate();

  // Pick step based on persisted backend state so refreshes resume safely.
  const initialStep = workspaces.length === 0 ? 1 : 2;
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const [createdWorkspace, setCreatedWorkspace] = useState<WorkspaceSummary | null>(
    activeWorkspace
  );

  // Step 1 state
  const [wsName, setWsName] = useState('');
  const [wsDescription, setWsDescription] = useState('');

  // Step 2 state
  const [projectName, setProjectName] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [projectPriority, setProjectPriority] = useState<ProjectPriority>('MEDIUM');

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (user?.onboardingCompleted && workspaces.length > 0 && step === 1) {
    return <Navigate to="/app" replace />;
  }

  async function handleCreateWorkspace(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await workspaceApi.create({
        name: wsName.trim(),
        description: wsDescription.trim(),
      });
      const ws = res.data.workspace;
      setCreatedWorkspace(ws);
      setWorkspaces([ws]);
      if (user) {
        setUser({ ...user, activeWorkspaceId: ws.id });
      }
      success('Workspace created', `${ws.name} is ready.`);
      setStep(2);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create workspace.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateProject(event: FormEvent) {
    event.preventDefault();
    const targetWs = createdWorkspace ?? activeWorkspace;
    if (!targetWs) {
      setError('Please create a workspace first.');
      setStep(1);
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      await workspaceApi.createProject(targetWs.id, {
        name: projectName.trim(),
        description: projectDescription.trim(),
        priority: projectPriority,
      });
      await refreshSession();
      success('Project created', `${projectName.trim()} has been added to ${targetWs.name}.`);
      setStep(3);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create project.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSkipToApp() {
    setIsSubmitting(true);
    try {
      await authApi.completeOnboarding();
      await refreshSession();
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to continue.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const steps = [
    { id: 1, label: 'Workspace', icon: Building2 },
    { id: 2, label: 'First project', icon: FolderKanban },
    { id: 3, label: 'Team ready', icon: Users },
  ];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-xl">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <span className="text-lg font-semibold tracking-tight text-slate-900">SyncZone</span>
          </div>
          <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
            Let&apos;s set up your workspace
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Welcome, {user?.name}. This takes about a minute.
          </p>
        </div>

        {/* Stepper */}
        <ol className="mb-6 flex items-center justify-between gap-2">
          {steps.map((item, idx) => {
            const Icon = item.icon;
            const done = step > item.id;
            const current = step === item.id;
            return (
              <li key={item.id} className="flex flex-1 items-center gap-2">
                <div
                  className={[
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors',
                    done
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : current
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-400',
                  ].join(' ')}
                >
                  {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                </div>
                <span
                  className={`hidden text-xs font-medium sm:inline ${
                    current ? 'text-slate-900' : done ? 'text-blue-700' : 'text-slate-400'
                  }`}
                >
                  {item.label}
                </span>
                {idx < steps.length - 1 && (
                  <div className={`h-px flex-1 ${done ? 'bg-blue-600' : 'bg-slate-200'}`} />
                )}
              </li>
            );
          })}
        </ol>

        <Card>
          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {step === 1 && (
            <form onSubmit={handleCreateWorkspace} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Name your workspace</h2>
                <p className="mt-1 text-sm text-slate-500">
                  A workspace keeps your team&apos;s projects, roles, and settings isolated.
                </p>
              </div>
              <Input
                name="workspaceName"
                label="Workspace name"
                placeholder="e.g., Campus Capstone Team or Acme Studio"
                required
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
              />
              <Textarea
                name="workspaceDescription"
                label="Description (optional)"
                placeholder="Briefly describe what your team is working on."
                value={wsDescription}
                onChange={(e) => setWsDescription(e.target.value)}
              />
              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  isLoading={isSubmitting}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  Create workspace
                </Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Create your first project</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Add a project inside{' '}
                  <strong className="text-slate-700">
                    {(createdWorkspace ?? activeWorkspace)?.name}
                  </strong>
                  .
                </p>
              </div>
              <Input
                name="projectName"
                label="Project name"
                placeholder="e.g., Product Launch v1"
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
              />
              <Textarea
                name="projectDescription"
                label="Description (optional)"
                placeholder="What does success look like for this project?"
                value={projectDescription}
                onChange={(e) => setProjectDescription(e.target.value)}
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
              <div className="flex items-center justify-between pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleSkipToApp}
                  disabled={isSubmitting}
                >
                  Skip for now
                </Button>
                <Button
                  type="submit"
                  isLoading={isSubmitting}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  Create project
                </Button>
              </div>
            </form>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600">
                <Check className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Your workspace is ready
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  <strong>{(createdWorkspace ?? activeWorkspace)?.name}</strong> and your first
                  project are saved in MongoDB. Email invitation links and member role assignment
                  arrive in <strong>Phase 2</strong>—for now, enter your workspace to manage
                  projects and account settings.
                </p>
              </div>
              <div className="flex justify-end pt-1">
                <Button
                  onClick={() => navigate('/app', { replace: true })}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  Open workspace
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
