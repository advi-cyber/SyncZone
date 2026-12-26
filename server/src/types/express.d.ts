import type { WorkspaceRole } from '../models/WorkspaceMember';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  activeWorkspaceId: string | null;
  onboardingCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      workspaceMembership?: {
        workspaceId: string;
        role: WorkspaceRole;
      };
      validatedQuery?: Record<string, unknown>;
    }
  }
}

export {};
