import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GuestRoute, ProtectedRoute } from './components/auth/RouteGuards';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ToastProvider } from './context/ToastContext';
import { LandingPage } from './pages/LandingPage';
import { BillingPage } from './pages/app/BillingPage';
import { BlockersPage } from './pages/app/BlockersPage';
import { DashboardPage } from './pages/app/DashboardPage';
import { DecisionsPage } from './pages/app/DecisionsPage';
import { ProjectBoardPage } from './pages/app/ProjectBoardPage';
import { RisksPage } from './pages/app/RisksPage';
import { SettingsPage } from './pages/app/SettingsPage';
import { StandupsPage } from './pages/app/StandupsPage';
import { TeamPage } from './pages/app/TeamPage';
import { WorkloadPage } from './pages/app/WorkloadPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { AcceptInvitePage } from './pages/invitations/AcceptInvitePage';
import { OnboardingPage } from './pages/onboarding/OnboardingPage';

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <SocketProvider>
          <BrowserRouter>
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
        </BrowserRouter>
        </SocketProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
