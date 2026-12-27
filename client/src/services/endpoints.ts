import type {
  ActivityLogItem,
  BillingCycle,
  BillingOverview,
  BlockerItem,
  BlockerSeverity,
  BlockerStatus,
  DecisionItem,
  DecisionStatus,
  InvitationPreview,
  InvitationRole,
  NotificationItem,
  PlanCurrency,
  PlanDefinition,
  PlanTier,
  Project,
  ProjectPriority,
  ProjectStatus,
  RiskLevel,
  RiskOverview,
  StandupDashboard,
  StandupEntry,
  StandupHistoryDay,
  Task,
  TaskComment,
  TaskCounts,
  TaskDependencies,
  TaskPriority,
  TaskStatus,
  User,
  WorkspaceBlockersResponse,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceSummary,
  WorkloadOverview,
} from '../types';
import { apiRequest } from './api';

export interface AuthPayload {
  user: User;
  workspaces: WorkspaceSummary[];
}

export const authApi = {
  register(input: { name: string; email: string; password: string }) {
    return apiRequest<AuthPayload>('/auth/register', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  login(input: { email: string; password: string }) {
    return apiRequest<AuthPayload>('/auth/login', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  logout() {
    return apiRequest<{ loggedOut: boolean }>('/auth/logout', {
      method: 'POST',
      skipUnauthorizedRedirect: true,
    });
  },
  me() {
    return apiRequest<AuthPayload>('/auth/me', {
      skipUnauthorizedRedirect: true,
    });
  },
  updateProfile(input: { name: string; jobTitle: string }) {
    return apiRequest<{ user: User }>('/auth/profile', {
      method: 'PATCH',
      body: input,
    });
  },
  changePassword(input: { currentPassword: string; newPassword: string }) {
    return apiRequest<{ user: User }>('/auth/change-password', {
      method: 'PATCH',
      body: input,
    });
  },
  forgotPassword(input: { email: string }) {
    return apiRequest<{ requested: boolean }>('/auth/forgot-password', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  resetPassword(input: { token: string; password: string }) {
    return apiRequest<{ reset: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  completeOnboarding() {
    return apiRequest<{ user: User }>('/auth/onboarding/complete', {
      method: 'POST',
    });
  },
  deleteAccount(input: { password: string }) {
    return apiRequest<{ deleted: boolean }>('/auth/account', {
      method: 'DELETE',
      body: input,
    });
  },
};

export const workspaceApi = {
  list() {
    return apiRequest<{ workspaces: WorkspaceSummary[] }>('/workspaces');
  },
  create(input: { name: string; description?: string; timezone?: string }) {
    return apiRequest<{ workspace: WorkspaceSummary }>('/workspaces', {
      method: 'POST',
      body: input,
    });
  },
  update(workspaceId: string, input: { name: string; description?: string; timezone?: string }) {
    return apiRequest<{ workspace: WorkspaceSummary }>(`/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body: input,
    });
  },
  switchActive(workspaceId: string) {
    return apiRequest<{ activeWorkspaceId: string }>('/workspaces/active', {
      method: 'PATCH',
      body: { workspaceId },
    });
  },

  // Members & Invitations
  listMembers(workspaceId: string) {
    return apiRequest<{ members: WorkspaceMember[] }>(`/workspaces/${workspaceId}/members`);
  },
  updateMemberRole(workspaceId: string, memberId: string, role: InvitationRole) {
    return apiRequest<{ member: WorkspaceMember }>(
      `/workspaces/${workspaceId}/members/${memberId}/role`,
      { method: 'PATCH', body: { role } }
    );
  },
  removeMember(workspaceId: string, memberId: string) {
    return apiRequest<{ removed: boolean }>(`/workspaces/${workspaceId}/members/${memberId}`, {
      method: 'DELETE',
    });
  },
  listInvitations(workspaceId: string) {
    return apiRequest<{ invitations: WorkspaceInvitation[] }>(
      `/workspaces/${workspaceId}/invitations`
    );
  },
  createInvitation(workspaceId: string, input: { email: string; role: InvitationRole }) {
    return apiRequest<{ invitation: WorkspaceInvitation; devInviteUrl?: string }>(
      `/workspaces/${workspaceId}/invitations`,
      { method: 'POST', body: input }
    );
  },
  revokeInvitation(workspaceId: string, invitationId: string) {
    return apiRequest<{ revoked: boolean }>(
      `/workspaces/${workspaceId}/invitations/${invitationId}`,
      { method: 'DELETE' }
    );
  },

  // Projects
  listProjects(workspaceId: string) {
    return apiRequest<{ projects: Project[] }>(`/workspaces/${workspaceId}/projects`);
  },
  getProject(workspaceId: string, projectId: string) {
    return apiRequest<{ project: Project; taskCounts: TaskCounts }>(
      `/workspaces/${workspaceId}/projects/${projectId}`
    );
  },
  createProject(
    workspaceId: string,
    input: {
      name: string;
      description?: string;
      priority: ProjectPriority;
      startDate?: string | null;
      endDate?: string | null;
      memberIds?: string[];
    }
  ) {
    return apiRequest<{ project: Project }>(`/workspaces/${workspaceId}/projects`, {
      method: 'POST',
      body: input,
    });
  },
  updateProject(
    workspaceId: string,
    projectId: string,
    input: {
      name?: string;
      description?: string;
      priority?: ProjectPriority;
      status?: ProjectStatus;
      startDate?: string | null;
      endDate?: string | null;
      memberIds?: string[];
    }
  ) {
    return apiRequest<{ project: Project }>(`/workspaces/${workspaceId}/projects/${projectId}`, {
      method: 'PATCH',
      body: input,
    });
  },
  setProjectArchived(workspaceId: string, projectId: string, archived: boolean) {
    return apiRequest<{ project: Project }>(
      `/workspaces/${workspaceId}/projects/${projectId}/archive`,
      { method: 'PATCH', body: { archived } }
    );
  },

  // Tasks
  listTasks(
    workspaceId: string,
    projectId: string,
    filters?: { status?: string; priority?: string; assigneeId?: string; search?: string }
  ) {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.priority) params.set('priority', filters.priority);
    if (filters?.assigneeId) params.set('assigneeId', filters.assigneeId);
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    return apiRequest<{ tasks: Task[] }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks${qs ? `?${qs}` : ''}`
    );
  },
  createTask(
    workspaceId: string,
    projectId: string,
    input: {
      title: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      assigneeId?: string | null;
      dueDate?: string | null;
    }
  ) {
    return apiRequest<{ task: Task }>(`/workspaces/${workspaceId}/projects/${projectId}/tasks`, {
      method: 'POST',
      body: input,
    });
  },
  updateTask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    input: {
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      assigneeId?: string | null;
      dueDate?: string | null;
      position?: number;
    }
  ) {
    return apiRequest<{ task: Task }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
      { method: 'PATCH', body: input }
    );
  },
  deleteTask(workspaceId: string, projectId: string, taskId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
      { method: 'DELETE' }
    );
  },
};

export const invitationApi = {
  preview(token: string) {
    return apiRequest<{ invitation: InvitationPreview }>(
      `/invitations/preview?token=${encodeURIComponent(token)}`,
      { skipUnauthorizedRedirect: true }
    );
  },
  accept(token: string) {
    return apiRequest<{ workspaceId: string; workspaceName: string; role: InvitationRole }>(
      '/invitations/accept',
      { method: 'POST', body: { token } }
    );
  },
};

export const commentApi = {
  list(workspaceId: string, projectId: string, taskId: string) {
    return apiRequest<{ comments: TaskComment[] }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`
    );
  },
  create(
    workspaceId: string,
    projectId: string,
    taskId: string,
    input: { content: string; mentionedUserIds?: string[] }
  ) {
    return apiRequest<{ comment: TaskComment }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`,
      { method: 'POST', body: input }
    );
  },
  remove(workspaceId: string, projectId: string, taskId: string, commentId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments/${commentId}`,
      { method: 'DELETE' }
    );
  },
};

export const dependencyApi = {
  list(workspaceId: string, projectId: string, taskId: string) {
    return apiRequest<TaskDependencies>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/dependencies`
    );
  },
  add(workspaceId: string, projectId: string, taskId: string, dependsOnTaskId: string) {
    return apiRequest<TaskDependencies>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/dependencies`,
      { method: 'POST', body: { dependsOnTaskId } }
    );
  },
  remove(workspaceId: string, projectId: string, taskId: string, dependsOnTaskId: string) {
    return apiRequest<TaskDependencies>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/dependencies/${dependsOnTaskId}`,
      { method: 'DELETE' }
    );
  },
};

export const blockerApi = {
  listWorkspace(
    workspaceId: string,
    params?: { status?: BlockerStatus | 'ALL'; severity?: BlockerSeverity; projectId?: string }
  ) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.severity) qs.set('severity', params.severity);
    if (params?.projectId) qs.set('projectId', params.projectId);
    const query = qs.toString();
    return apiRequest<WorkspaceBlockersResponse>(
      `/workspaces/${workspaceId}/blockers${query ? `?${query}` : ''}`
    );
  },
  listProject(
    workspaceId: string,
    projectId: string,
    params?: { status?: BlockerStatus | 'ALL'; severity?: BlockerSeverity; taskId?: string }
  ) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.severity) qs.set('severity', params.severity);
    if (params?.taskId) qs.set('taskId', params.taskId);
    const query = qs.toString();
    return apiRequest<{ blockers: BlockerItem[] }>(
      `/workspaces/${workspaceId}/projects/${projectId}/blockers${query ? `?${query}` : ''}`
    );
  },
  listTask(workspaceId: string, projectId: string, taskId: string) {
    return apiRequest<{ blockers: BlockerItem[] }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/blockers`
    );
  },
  create(
    workspaceId: string,
    projectId: string,
    taskId: string,
    input: { reason: string; severity: BlockerSeverity }
  ) {
    return apiRequest<{ blocker: BlockerItem }>(
      `/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/blockers`,
      { method: 'POST', body: input }
    );
  },
  update(
    workspaceId: string,
    projectId: string,
    blockerId: string,
    input: { reason?: string; severity?: BlockerSeverity }
  ) {
    return apiRequest<{ blocker: BlockerItem }>(
      `/workspaces/${workspaceId}/projects/${projectId}/blockers/${blockerId}`,
      { method: 'PATCH', body: input }
    );
  },
  resolve(
    workspaceId: string,
    projectId: string,
    blockerId: string,
    input: { resolutionNote?: string }
  ) {
    return apiRequest<{ blocker: BlockerItem }>(
      `/workspaces/${workspaceId}/projects/${projectId}/blockers/${blockerId}/resolve`,
      { method: 'PATCH', body: input }
    );
  },
};

export const workloadApi = {
  getOverview(workspaceId: string, projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return apiRequest<WorkloadOverview>(`/workspaces/${workspaceId}/workload${qs}`);
  },
  reassign(
    workspaceId: string,
    input: {
      projectId: string;
      taskId: string;
      fromAssigneeId: string | null;
      toAssigneeId: string;
      expectedUpdatedAt: string;
    }
  ) {
    return apiRequest<{ task: Task }>(`/workspaces/${workspaceId}/workload/reassign`, {
      method: 'POST',
      body: input,
    });
  },
};

export const standupApi = {
  getByDate(workspaceId: string, date?: string) {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return apiRequest<StandupDashboard>(`/workspaces/${workspaceId}/standups${qs}`);
  },
  getHistory(workspaceId: string, params?: { limit?: number; before?: string }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.before) qs.set('before', params.before);
    const query = qs.toString();
    return apiRequest<{ days: StandupHistoryDay[]; nextCursor: string | null }>(
      `/workspaces/${workspaceId}/standups/history${query ? `?${query}` : ''}`
    );
  },
  submit(workspaceId: string, input: { yesterday: string; today: string; blockers?: string }) {
    return apiRequest<{ entry: StandupEntry }>(`/workspaces/${workspaceId}/standups`, {
      method: 'POST',
      body: input,
    });
  },
  update(
    workspaceId: string,
    standupId: string,
    input: { yesterday?: string; today?: string; blockers?: string }
  ) {
    return apiRequest<{ entry: StandupEntry }>(
      `/workspaces/${workspaceId}/standups/${standupId}`,
      { method: 'PATCH', body: input }
    );
  },
};

export const decisionApi = {
  list(
    workspaceId: string,
    params?: { search?: string; projectId?: string; status?: DecisionStatus | 'ALL' }
  ) {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString();
    return apiRequest<{ decisions: DecisionItem[] }>(
      `/workspaces/${workspaceId}/decisions${query ? `?${query}` : ''}`
    );
  },
  get(workspaceId: string, decisionId: string) {
    return apiRequest<{ decision: DecisionItem }>(
      `/workspaces/${workspaceId}/decisions/${decisionId}`
    );
  },
  create(
    workspaceId: string,
    input: {
      title: string;
      context: string;
      optionsConsidered?: string;
      finalDecision: string;
      reasoning?: string;
      projectId?: string | null;
      status?: DecisionStatus;
    }
  ) {
    return apiRequest<{ decision: DecisionItem }>(`/workspaces/${workspaceId}/decisions`, {
      method: 'POST',
      body: input,
    });
  },
  update(
    workspaceId: string,
    decisionId: string,
    input: {
      expectedVersion: number;
      title?: string;
      context?: string;
      optionsConsidered?: string;
      finalDecision?: string;
      reasoning?: string;
      projectId?: string | null;
      status?: DecisionStatus;
    }
  ) {
    return apiRequest<{ decision: DecisionItem }>(
      `/workspaces/${workspaceId}/decisions/${decisionId}`,
      { method: 'PATCH', body: input }
    );
  },
};

export const riskApi = {
  getOverview(workspaceId: string, params?: { projectId?: string; level?: RiskLevel }) {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.level) qs.set('level', params.level);
    const query = qs.toString();
    return apiRequest<RiskOverview>(
      `/workspaces/${workspaceId}/risks${query ? `?${query}` : ''}`
    );
  },
  notify(workspaceId: string, projectId?: string) {
    return apiRequest<{ alertedCount: number; todayDate: string }>(
      `/workspaces/${workspaceId}/risks/notify`,
      { method: 'POST', body: projectId ? { projectId } : {} }
    );
  },
};

export const activityApi = {
  list(workspaceId: string, projectId: string, params?: { limit?: number; before?: string }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.before) qs.set('before', params.before);
    const query = qs.toString();
    return apiRequest<{ activities: ActivityLogItem[]; nextCursor: string | null }>(
      `/workspaces/${workspaceId}/projects/${projectId}/activity${query ? `?${query}` : ''}`
    );
  },
};

export const notificationApi = {
  list(params?: {
    workspaceId?: string;
    unreadOnly?: boolean;
    limit?: number;
    before?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.workspaceId) qs.set('workspaceId', params.workspaceId);
    if (params?.unreadOnly !== undefined) qs.set('unreadOnly', String(params.unreadOnly));
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.before) qs.set('before', params.before);
    const query = qs.toString();
    return apiRequest<{
      notifications: NotificationItem[];
      unreadCount: number;
      nextCursor: string | null;
    }>(`/notifications${query ? `?${query}` : ''}`);
  },
  markRead(notificationId: string) {
    return apiRequest<{ notification: NotificationItem; unreadCount: number }>(
      `/notifications/${notificationId}/read`,
      { method: 'PATCH' }
    );
  },
  markAllRead(workspaceId?: string) {
    return apiRequest<{ modifiedCount: number; unreadCount: number }>(
      '/notifications/read-all',
      { method: 'PATCH', body: workspaceId ? { workspaceId } : {} }
    );
  },
};

export const billingApi = {
  getOverview(workspaceId: string) {
    return apiRequest<{ billing: BillingOverview }>(`/workspaces/${workspaceId}/billing`);
  },
  createCheckout(
    workspaceId: string,
    input: { plan: 'PRO' | 'TEAM'; billingCycle: BillingCycle; currency: PlanCurrency }
  ) {
    return apiRequest<{
      checkout: {
        provider: 'demo' | 'razorpay';
        mode: 'demo' | 'test' | 'live';
        isDemo: boolean;
        orderId: string;
        amountMinor: number;
        currency: PlanCurrency;
        keyId?: string;
        receipt: string;
      };
    }>(`/workspaces/${workspaceId}/billing/checkout`, {
      method: 'POST',
      body: input,
    });
  },
  demoChange(workspaceId: string, input: { plan: PlanTier; billingCycle: BillingCycle }) {
    return apiRequest<{ billing: BillingOverview }>(
      `/workspaces/${workspaceId}/billing/demo-change`,
      {
        method: 'POST',
        body: { ...input, confirmDemo: true },
      }
    );
  },
  verifyPayment(
    workspaceId: string,
    input: {
      plan: 'PRO' | 'TEAM';
      billingCycle: BillingCycle;
      orderId: string;
      paymentId: string;
      signature: string;
    }
  ) {
    return apiRequest<{ billing: BillingOverview }>(
      `/workspaces/${workspaceId}/billing/verify`,
      {
        method: 'POST',
        body: input,
      }
    );
  },
  cancel(workspaceId: string, immediate = false) {
    return apiRequest<{ billing: BillingOverview }>(
      `/workspaces/${workspaceId}/billing/cancel`,
      {
        method: 'POST',
        body: { immediate },
      }
    );
  },
  reactivate(workspaceId: string) {
    return apiRequest<{ billing: BillingOverview }>(
      `/workspaces/${workspaceId}/billing/reactivate`,
      { method: 'POST' }
    );
  },
  downgrade(
    workspaceId: string,
    input: { targetPlan: 'FREE' | 'PRO'; billingCycle?: BillingCycle }
  ) {
    return apiRequest<{ billing: BillingOverview }>(
      `/workspaces/${workspaceId}/billing/downgrade`,
      {
        method: 'POST',
        body: input,
      }
    );
  },
  exportWorkload(workspaceId: string) {
    return apiRequest<{ export: Record<string, unknown> }>(
      `/workspaces/${workspaceId}/workload/insights-export`
    );
  },
  exportStandups(workspaceId: string) {
    return apiRequest<{ export: Record<string, unknown> }>(
      `/workspaces/${workspaceId}/standups/export`
    );
  },
  exportAudit(workspaceId: string) {
    return apiRequest<{ export: Record<string, unknown> }>(
      `/workspaces/${workspaceId}/billing/audit-export`
    );
  },
};

export const plansApi = {
  list() {
    return apiRequest<{ plans: PlanDefinition[] }>('/plans', {
      skipUnauthorizedRedirect: true,
    });
  },
};
