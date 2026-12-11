import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Activity, Bell, Cpu, Droplets, FileText, Home, Router, Settings, ShieldAlert, X } from 'lucide-react';
import { Sidebar } from '../components/workspace/Sidebar';
import { Topbar } from '../components/workspace/Topbar';
import { CommandPalette } from '../components/workspace/CommandPalette';
import { ToastContainer } from '../components/ui/ToastContainer';
import { useApp } from '../app/AppContext';
import type { AppSectionKey } from '../types/domain';

const ROUTER_HINT_STORAGE_KEY = 'motorops_router_guide_seen_v1';

const ADMIN_MOBILE_TABS: Array<{
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  sectionKey?: AppSectionKey;
}> = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/operations', label: 'Live Ops', icon: Activity },
  { to: '/pair-device', label: 'Pair', icon: Cpu, sectionKey: 'pairDevice' },
  { to: '/alerts', label: 'Alerts', icon: Bell, sectionKey: 'alerts' },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/mod', label: 'Mod', icon: ShieldAlert },
];

const RESIDENT_MOBILE_TABS: Array<{
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  sectionKey?: AppSectionKey;
}> = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/water-usage', label: 'Water', icon: Droplets, sectionKey: 'waterUsage' },
  { to: '/alerts', label: 'Alerts', icon: Bell, sectionKey: 'alerts' },
  { to: '/reports', label: 'Reports', icon: FileText, sectionKey: 'reports' },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const AppShell: React.FC = () => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showRouterHint, setShowRouterHint] = useState(() => {
    try {
      return window.localStorage.getItem(ROUTER_HINT_STORAGE_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const location = useLocation();
  const navigate = useNavigate();
  const { settings, alarms, modConfig, userTier, modUnlocked } = useApp();
  const isStandaloneAdminView =
    modUnlocked &&
    (location.pathname === '/mod' ||
      location.pathname === '/developer-options' ||
      location.pathname === '/service-personnel');
  const activeAlarmCount = alarms.filter((a) => a.status === 'Active').length;
  const roleTabs = userTier === 'Admin' ? ADMIN_MOBILE_TABS : RESIDENT_MOBILE_TABS;
  const visibleMobileTabs = roleTabs.filter(
    (tab) => !tab.sectionKey || !modConfig.disabledSections[tab.sectionKey]
  ).slice(0, 5);

  const dismissRouterHint = () => {
    setShowRouterHint(false);
    try {
      window.localStorage.setItem(ROUTER_HINT_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    const onGuideOpened = () => setShowRouterHint(false);
    window.addEventListener('motorops:router-guide-opened', onGuideOpened);
    return () => window.removeEventListener('motorops:router-guide-opened', onGuideOpened);
  }, []);

  return (
    <div className="gsv-bg-gradient flex min-h-[100dvh] w-full overflow-x-clip text-[#26343A]">
      {!isStandaloneAdminView && (
        <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {!isStandaloneAdminView && (
          <Topbar onOpenMobileMenu={() => setMobileOpen(true)} />
        )}

        <main
          className={
            isStandaloneAdminView
              ? 'mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-3 py-4 sm:px-5 lg:px-6'
              : 'motorops-main-area flex min-w-0 flex-1 flex-col overflow-x-clip px-2 pt-2 pb-14 sm:px-3 sm:pt-3 md:pb-3 lg:px-4'
          }
        >
          <div className="flex w-full flex-1 flex-col space-y-2.5 sm:space-y-3">
            {!isStandaloneAdminView && userTier === 'Admin' && showRouterHint && !modConfig.hiddenOptions.routerSetupBanner && (
              <div
                role="status"
                className="flex items-start justify-between gap-2.5 rounded-lg border-2 border-[#5CA630] bg-gradient-to-r from-[#F4FBEF] via-white to-[#FFF9EE] px-3 py-2.5 text-xs shadow-sm sm:items-center sm:py-2"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
                  <span className="relative mt-0.5 flex h-3 w-3 shrink-0 items-center justify-center sm:mt-0">
                    <span className="animate-guide-ping absolute inline-flex h-full w-full rounded-full bg-[#4E9B2A]" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#2D6E15]" />
                  </span>
                  <Router className="mt-0.5 h-4 w-4 shrink-0 text-[#2D6E15] sm:mt-0" />
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 leading-snug text-[#1E2B30]">
                    <span>First time setting up? Start with the</span>
                    <button
                      type="button"
                      onClick={() => {
                        dismissRouterHint();
                        window.dispatchEvent(new Event('motorops:router-guide-opened'));
                        navigate('/pair-device?example=router');
                      }}
                      className="animate-guide-highlight inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[#4E9B2A] bg-[#EAF4E4] px-2.5 py-0.5 font-semibold text-[#21570E] shadow-xs transition hover:bg-[#D9EED0]"
                    >
                      Router Setup Guide
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={dismissRouterHint}
                  aria-label="Dismiss router setup suggestion"
                  className="shrink-0 rounded p-1 text-[#74817B] hover:bg-[#EAF4E4] hover:text-[#1E2B30]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <motion.div
              key={location.pathname}
              className="flex flex-1 flex-col"
              initial={settings.reducedMotionOverride ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
            >
              <Outlet />
            </motion.div>
          </div>
        </main>
      </div>

      {/* Mobile App Bottom Tab Bar (<768px) with iOS/Android safe-area inset */}
      {!isStandaloneAdminView && (
      <nav
        aria-label="Mobile quick navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-flow-col auto-cols-fr border-t border-[#DCE5DA] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xs md:hidden"
      >
        {visibleMobileTabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.to === '/'}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center gap-0.5 py-2 text-[10.5px] font-medium transition-colors ${
                  isActive ? 'text-[#4E9B2A]' : 'text-[#74817B]'
                }`
              }
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
              {tab.to === '/alerts' && activeAlarmCount > 0 && (
                <span className="absolute right-3.5 top-1.5 h-2 w-2 rounded-full bg-[#C82820]" />
              )}
            </NavLink>
          );
        })}
      </nav>
      )}

      <CommandPalette />
      <ToastContainer />
    </div>
  );
};
