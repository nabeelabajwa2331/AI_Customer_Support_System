import { Compass } from 'lucide-react';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';

import { AuthProvider, STAFF_ROLES, useAuth } from './auth/AuthContext';
import { RequireAuth } from './auth/RequireAuth';
import { CookieBanner } from './components/CookieBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EmptyState } from './components/Feedback';
import { captureUtm } from './lib/utm';
import { ClaimOrderPage } from './pages/ClaimOrderPage';
import { ContactPage } from './pages/ContactPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AssistantPage } from './pages/AssistantPage';
import { homePathFor } from './lib/routes';
import { KnowledgePage } from './pages/KnowledgePage';
import { LandingPage } from './pages/LandingPage';
import { LegalPage } from './pages/LegalPage';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatusPage } from './pages/StatusPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { TicketsPage } from './pages/TicketsPage';
import { UsersPage } from './pages/UsersPage';
import { ThemeProvider } from './theme/ThemeContext';

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? homePathFor(user.role) : '/login'} replace />;
}

function NotFound() {
  return (
    <EmptyState
      icon={Compass}
      title="Page not found"
      action={
        <Link to="/app" className="button button-secondary">
          Go to dashboard
        </Link>
      }
    >
      This page does not exist or you don't have access to it.
    </EmptyState>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/privacy" element={<LegalPage kind="privacy" />} />
      <Route path="/terms" element={<LegalPage kind="terms" />} />
      <Route path="/refunds" element={<LegalPage kind="refunds" />} />
      <Route path="/cookies" element={<LegalPage kind="cookies" />} />
      <Route path="/contact" element={<ContactPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route path="app" element={<HomeRedirect />} />
        <Route path="assistant" element={<AssistantPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="tickets" element={<TicketsPage />} />
        <Route path="tickets/:id" element={<TicketDetailPage />} />
        <Route path="claim-order" element={<ClaimOrderPage />} />
        <Route
          path="integrations"
          element={
            <RequireAuth roles={['ADMIN']}>
              <IntegrationsPage />
            </RequireAuth>
          }
        />
        <Route
          path="overview"
          element={
            <RequireAuth roles={STAFF_ROLES}>
              <OverviewPage />
            </RequireAuth>
          }
        />
        <Route
          path="knowledge"
          element={
            <RequireAuth roles={STAFF_ROLES}>
              <KnowledgePage />
            </RequireAuth>
          }
        />
        <Route
          path="status"
          element={
            <RequireAuth roles={STAFF_ROLES}>
              <StatusPage />
            </RequireAuth>
          }
        />
        <Route
          path="users"
          element={
            <RequireAuth roles={['ADMIN']}>
              <UsersPage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

/** Everything except the router, so tests can supply a MemoryRouter. */
export function AppProviders({ children }: { children: ReactNode }) {
  useEffect(() => captureUtm(), []);

  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <ErrorBoundary>{children}</ErrorBoundary>
          <CookieBanner />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </BrowserRouter>
  );
}
