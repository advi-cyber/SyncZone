import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { setUnauthorizedHandler } from '../services/api';
import { authApi, workspaceApi } from '../services/endpoints';
import type { User, WorkspaceSummary } from '../types';

interface AuthContextValue {
  user: User | null;
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  isLoading: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  refreshSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ user: User; workspaces: WorkspaceSummary[] }>;
  register: (name: string, email: string, password: string) => Promise<{ user: User }>;
  logout: () => Promise<void>;
  setUser: (user: User | null) => void;
  setWorkspaces: (workspaces: WorkspaceSummary[]) => void;
  switchWorkspace: (workspaceId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const clearSessionNotice = useCallback(() => setSessionNotice(null), []);

  const refreshSession = useCallback(async () => {
    try {
      const response = await authApi.me();
      setUser(response.data.user);
      setWorkspaces(response.data.workspaces);
    } catch {
      setUser(null);
      setWorkspaces([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    setUnauthorizedHandler((_code, message) => {
      setUser(null);
      setWorkspaces([]);
      setSessionNotice(message || 'Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const response = await authApi.login({ email, password });
    setUser(response.data.user);
    setWorkspaces(response.data.workspaces);
    setSessionNotice(null);
    return response.data;
  }, []);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const response = await authApi.register({ name, email, password });
    setUser(response.data.user);
    setWorkspaces(response.data.workspaces);
    setSessionNotice(null);
    return response.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      setWorkspaces([]);
    }
  }, []);

  const switchWorkspace = useCallback(
    async (workspaceId: string) => {
      await workspaceApi.switchActive(workspaceId);
      setUser((prev) => (prev ? { ...prev, activeWorkspaceId: workspaceId } : prev));
    },
    []
  );

  const activeWorkspace = useMemo(() => {
    if (workspaces.length === 0) return null;
    if (user?.activeWorkspaceId) {
      const found = workspaces.find((ws) => ws.id === user.activeWorkspaceId);
      if (found) return found;
    }
    return workspaces[0];
  }, [workspaces, user?.activeWorkspaceId]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      workspaces,
      activeWorkspace,
      isLoading,
      sessionNotice,
      clearSessionNotice,
      refreshSession,
      login,
      register,
      logout,
      setUser,
      setWorkspaces,
      switchWorkspace,
    }),
    [
      user,
      workspaces,
      activeWorkspace,
      isLoading,
      sessionNotice,
      clearSessionNotice,
      refreshSession,
      login,
      register,
      logout,
      switchWorkspace,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
