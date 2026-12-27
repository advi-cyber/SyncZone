import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GuestRoute, ProtectedRoute } from './components/auth/RouteGuards';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ToastProvider } from './context/ToastContext';
import { LandingPage } from './pages/LandingPage';

// Route-level code splitting keeps the initial bundle fast and below Vite's 500 kB warning.
const BillingPage = lazy(() =>
  import('./pages/app/BillingPage').then((m) => ({ default: m.BillingPage }))
);
const BlockersPage = lazy(() =>
  import('./pages/app/BlockersPage').then((m) => ({ default: m.BlockersPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/app/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const DecisionsPage = lazy(() =>
  import('./pages/app/DecisionsPage').then((m) => ({ default: m.DecisionsPage }))
);
const ProjectBoardPage = lazy(() =>
  import('./pages/app/ProjectBoardPage').then((m) => ({ default: m.ProjectBoardPage }))
);
const RisksPage = lazy(() =>
  import('./pages/app/RisksPage').then((m) => ({ default: m.RisksPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/app/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const StandupsPage = lazy(() =>
  import('./pages/app/StandupsPage').then((m) => ({ default: m.StandupsPage }))
);
const TeamPage = lazy(() =>
  import('./pages/app/TeamPage').then((m) => ({ default: m.TeamPage }))
);
const WorkloadPage = lazy(() =>
  import('./pages/app/WorkloadPage').then((m) => ({ default: m.WorkloadPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const LoginPage = lazy(() =>
  import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('./pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage }))
);
const ResetPasswordPage = lazy(() =>
  import('./pages/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const AcceptInvitePage = lazy(() =>
  import('./pages/invitations/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage }))
);
const OnboardingPage = lazy(() =>
  import('./pages/onboarding/OnboardingPage').then((m) => ({ default: m.OnboardingPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-sm text-slate-500">
      Loading workspace...
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <SocketProvider>
            <BrowserRouter>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                  {/* Public marketing website */}
                  <Route path="/" element={<LandingPage />} />

                  {/* Auth routes (redirect authenticated users away) */}
                  <Route element={<GuestRoute />}>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  </Route>
                  <Route path="/reset-password" element={<ResetPasswordPage />} />

                  {/* Public invitation landing (handles auth state internally) */}
                  <Route path="/invitations/accept" element={<AcceptInvitePage />} />

                  {/* Authenticated onboarding */}
                  <Route element={<ProtectedRoute requireWorkspace={false} />}>
                    <Route path="/onboarding" element={<OnboardingPage />} />
                  </Route>

                  {/* Protected workspace application shell */}
                  <Route element={<ProtectedRoute requireWorkspace={true} />}>
                    <Route path="/app" element={<AppShell />}>
                      <Route index element={<DashboardPage />} />
                      <Route path="risks" element={<RisksPage />} />
                      <Route path="decisions" element={<DecisionsPage />} />
                      <Route path="standups" element={<StandupsPage />} />
                      <Route path="workload" element={<WorkloadPage />} />
                      <Route path="blockers" element={<BlockersPage />} />
                      <Route path="team" element={<TeamPage />} />
                      <Route path="billing" element={<BillingPage />} />
                      <Route path="projects/:projectId" element={<ProjectBoardPage />} />
                      <Route path="settings" element={<SettingsPage />} />
                    </Route>
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          </SocketProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
