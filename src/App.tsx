import React from 'react';
import { BrowserRouter, HashRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AppProvider, useApp } from './app/AppContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastContainer } from './components/ui/ToastContainer';
import { AppShell } from './layouts/AppShell';
import { LoginPage } from './pages/LoginPage';
import { HomePage } from './pages/HomePage';
import { WaterUsagePage } from './pages/WaterUsagePage';
import { ValveSchedulesPage } from './pages/ValveSchedulesPage';
import { EquipmentPage } from './pages/EquipmentPage';
import { EquipmentDetailPage } from './pages/EquipmentDetailPage';
import { LiveOperationsPage } from './pages/LiveOperationsPage';
import { EnergyMonitoringPage } from './pages/EnergyMonitoringPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AlertsPage } from './pages/AlertsPage';
import { PairDevicePage } from './pages/PairDevicePage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { ModPage } from './pages/ModPage';
import { Lock } from 'lucide-react';
import type { AppSectionKey } from './types/domain';

const SectionGuard: React.FC<{
  section: AppSectionKey;
  title: string;
  children: React.ReactElement;
}> = ({ section, title, children }) => {
  const { modConfig } = useApp();
  if (modConfig.disabledSections[section]) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-[#F3C4C1] bg-white p-6 text-center shadow-xs">
        <Lock className="mx-auto h-8 w-8 text-[#C82820]" />
        <h2 className="mt-3 text-sm font-bold text-[#1E2B30]">
          {title} Disabled by Developer Options
        </h2>
        <p className="mt-1 text-xs text-[#66756F]">
          This workspace section has been disabled in Developer Options. Re-enable it there to restore access.
        </p>
      </div>
    );
  }
  return children;
};

const AdminGuard: React.FC<{
  title: string;
  children: React.ReactElement;
}> = ({ title, children }) => {
  const { userTier } = useApp();
  if (userTier !== 'Admin') {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-[#D4E2CF] bg-white p-6 text-center shadow-xs">
        <Lock className="mx-auto h-8 w-8 text-[#4E9B2A]" />
        <h2 className="mt-3 text-sm font-bold text-[#1E2B30]">
          Admin / Manager Access Required
        </h2>
        <p className="mt-1 text-xs text-[#66756F]">
          {title} is reserved for Admin / Manager accounts. Resident accounts can view water usage, tank levels, valve toggles, alerts, and reports.
        </p>
        <div className="mt-4">
          <Link
            to="/"
            className="inline-flex items-center rounded-md bg-[#4E9B2A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#3F8121]"
          >
            Back to Home Overview
          </Link>
        </div>
      </div>
    );
  }
  return children;
};

const AppRoutes: React.FC = () => {
  const { currentUser, modUnlocked, lockMod } = useApp();
  const location = useLocation();

  // Immediately lock Admin Console synchronously before paint whenever navigating to any user route
  React.useLayoutEffect(() => {
    const onDeveloperRoute =
      location.pathname === '/mod' ||
      location.pathname === '/admin' ||
      location.pathname === '/service-personnel' ||
      location.pathname === '/developer-options';
    if (!onDeveloperRoute && modUnlocked) {
      lockMod(true);
    }
  }, [location.pathname, modUnlocked, lockMod]);

  const onStandaloneAdminRoute =
    location.pathname === '/mod' ||
    location.pathname === '/admin' ||
    location.pathname === '/service-personnel' ||
    location.pathname === '/developer-options';

  if (onStandaloneAdminRoute) {
    return (
      <div className="gsv-bg-gradient flex min-h-[100dvh] w-full flex-col text-[#26343A]">
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-3 py-4 sm:px-5 lg:px-6">
          <ModPage />
        </main>
        <ToastContainer />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <LoginPage />
        <ToastContainer />
      </>
    );
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<HomePage />} />
        <Route
          path="/water-usage"
          element={
            <SectionGuard section="waterUsage" title="Water Usage & Limits">
              <WaterUsagePage />
            </SectionGuard>
          }
        />
        <Route
          path="/schedules"
          element={
            <AdminGuard title="Schedules & Timers">
              <SectionGuard section="schedules" title="Scheduled Valves">
                <ValveSchedulesPage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route path="/projects" element={<Navigate to="/water-usage" replace />} />
        <Route
          path="/equipment"
          element={
            <AdminGuard title="Pumps & Devices">
              <SectionGuard section="equipment" title="Equipment & Nodes">
                <EquipmentPage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route
          path="/equipment/:id"
          element={
            <AdminGuard title="Pumps & Devices">
              <SectionGuard section="equipment" title="Equipment & Nodes">
                <EquipmentDetailPage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route
          path="/operations"
          element={
            <AdminGuard title="Live Operations">
              <LiveOperationsPage />
            </AdminGuard>
          }
        />
        <Route
          path="/energy"
          element={
            <AdminGuard title="Energy Monitor">
              <SectionGuard section="energy" title="Energy Monitor">
                <EnergyMonitoringPage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route
          path="/analytics"
          element={
            <AdminGuard title="Analytics">
              <SectionGuard section="analytics" title="Analytics">
                <AnalyticsPage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route
          path="/alerts"
          element={
            <SectionGuard section="alerts" title="Alerts">
              <AlertsPage />
            </SectionGuard>
          }
        />
        <Route
          path="/pair-device"
          element={
            <AdminGuard title="Add / Pair Device">
              <SectionGuard section="pairDevice" title="Add / Pair Device">
                <PairDevicePage />
              </SectionGuard>
            </AdminGuard>
          }
        />
        <Route
          path="/reports"
          element={
            <SectionGuard section="reports" title="Reports">
              <ReportsPage />
            </SectionGuard>
          }
        />
        <Route path="/documents" element={<Navigate to="/reports" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin" element={<ModPage />} />
        <Route path="/mod" element={<ModPage />} />
        <Route path="/service-personnel" element={<ModPage />} />
        <Route path="/developer-options" element={<ModPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};

function isHostedSubpath(): boolean {
  return typeof window !== 'undefined' && /^\/sites\/[^/]+/.test(window.location.pathname);
}

export const App: React.FC = () => {
  const router = isHostedSubpath() ? (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  ) : (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );

  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <AppProvider>{router}</AppProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
};

export default App;
