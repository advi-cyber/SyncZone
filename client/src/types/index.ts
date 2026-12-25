export interface User {
  id: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  activeWorkspaceId: string | null;
  onboardingCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type InvitationRole = 'ADMIN' | 'MEMBER';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
export type PlanTier = 'FREE' | 'PRO' | 'TEAM';

export interface PlanLimits {
  maxWorkspaces: number;
  maxMembersPerWorkspace: number;
  maxActiveProjects: number;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUSD: number;
  annualPriceUSD: number;
  limits: PlanLimits;
  features: string[];
  highlighted?: boolean;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: WorkspaceRole;
  plan: PlanTier;
  subscriptionStatus: string;
  memberCount: number;
  activeProjectCount: number;
  limits: PlanLimits;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  email: string;
  role: InvitationRole;
  status: InvitationStatus;
  invitedByName: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface InvitationPreview {
  workspaceName: string;
  inviterName: string;
  email: string;
  role: InvitationRole;
  status: InvitationStatus;
  expiresAt: string;
}

export type ProjectPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type ProjectStatus = 'ACTIVE' | 'ARCHIVED';

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  priority: ProjectPriority;
  status: ProjectStatus;
  startDate: string | null;
  endDate: string | null;
  createdBy: string;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface TaskCounts {
  TODO: number;
  IN_PROGRESS: number;
  REVIEW: number;
  DONE: number;
}

export interface Task {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assignee: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
  } | null;
  dueDate: string | null;
  createdBy: string;
  creatorName: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  message?: string;
  data: T;
}

export interface ApiFieldError {
  field: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiFieldError[];
  };
}
