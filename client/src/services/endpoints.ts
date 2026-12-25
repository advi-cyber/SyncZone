import type { PlanDefinition, Project, ProjectPriority, User, WorkspaceSummary } from '../types';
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
  create(input: { name: string; description?: string }) {
    return apiRequest<{ workspace: WorkspaceSummary }>('/workspaces', {
      method: 'POST',
      body: input,
    });
  },
  update(workspaceId: string, input: { name: string; description?: string }) {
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
  listProjects(workspaceId: string) {
    return apiRequest<{ projects: Project[] }>(`/workspaces/${workspaceId}/projects`);
  },
  createProject(
    workspaceId: string,
    input: {
      name: string;
      description?: string;
      priority: ProjectPriority;
      startDate?: string | null;
      endDate?: string | null;
    }
  ) {
    return apiRequest<{ project: Project }>(`/workspaces/${workspaceId}/projects`, {
      method: 'POST',
      body: input,
    });
  },
};

export const plansApi = {
  list() {
    return apiRequest<{ plans: PlanDefinition[] }>('/plans', {
      skipUnauthorizedRedirect: true,
    });
  },
};
