import React from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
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
          {title} Disabled by Service Personnel
        </h2>
        <p className="mt-1 text-xs text-[#66756F]">
          This workspace section has been disabled in Service Personnel. Re-enable it there to restore access.
        </p>
      </div>
    );
  }
  return children;
};

const AppRoutes: React.FC = () => {
  const { currentUser, modUnlocked, lockMod } = useApp();
  const location = useLocation();

  // Immediately lock Service Personnel synchronously before paint whenever navigating to any other route
  React.useLayoutEffect(() => {
    const onServicePersonnelRoute =
      location.pathname === '/mod' || location.pathname === '/service-personnel';
    if (!onServicePersonnelRoute && modUnlocked) {
      lockMod(true);
    }
  }, [location.pathname, modUnlocked, lockMod]);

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
            <SectionGuard section="schedules" title="Scheduled Valves">
              <ValveSchedulesPage />
            </SectionGuard>
          }
        />
        <Route path="/projects" element={<Navigate to="/water-usage" replace />} />
        <Route
          path="/equipment"
          element={
            <SectionGuard section="equipment" title="Equipment & Nodes">
              <EquipmentPage />
            </SectionGuard>
          }
        />
        <Route
          path="/equipment/:id"
          element={
            <SectionGuard section="equipment" title="Equipment & Nodes">
              <EquipmentDetailPage />
            </SectionGuard>
          }
        />
        <Route path="/operations" element={<LiveOperationsPage />} />
        <Route
          path="/energy"
          element={
            <SectionGuard section="energy" title="Energy Monitor">
              <EnergyMonitoringPage />
            </SectionGuard>
          }
        />
        <Route
          path="/analytics"
          element={
            <SectionGuard section="analytics" title="Analytics">
              <AnalyticsPage />
            </SectionGuard>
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
            <SectionGuard section="pairDevice" title="Add / Pair Device">
              <PairDevicePage />
            </SectionGuard>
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
        <Route path="/mod" element={<ModPage />} />
        <Route path="/service-personnel" element={<ModPage />} />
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
