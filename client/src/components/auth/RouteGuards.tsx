import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
        Loading SyncZone...
      </div>
    </div>
  );
}

export function ProtectedRoute({ requireWorkspace = true }: { requireWorkspace?: boolean }) {
  const { user, workspaces, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullPageLoader />;
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  if (requireWorkspace && workspaces.length === 0) {
    return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}

export function GuestRoute() {
  const { user, workspaces, isLoading } = useAuth();

  if (isLoading) return <FullPageLoader />;
  if (user) {
    return <Navigate to={workspaces.length === 0 ? '/onboarding' : '/app'} replace />;
  }

  return <Outlet />;
}
