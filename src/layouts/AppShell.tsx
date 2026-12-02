import React, { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Bell, Cpu, Home, Router, Settings, X } from 'lucide-react';
import { Sidebar } from '../components/workspace/Sidebar';
import { Topbar } from '../components/workspace/Topbar';
import { CommandPalette } from '../components/workspace/CommandPalette';
import { ToastContainer } from '../components/ui/ToastContainer';
import { useApp } from '../app/AppContext';

const ROUTER_HINT_STORAGE_KEY = 'motorops_router_setup_hint_dismissed';

const MOBILE_TABS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/operations', label: 'Live Ops', icon: Activity },
  { to: '/pair-device', label: 'Pair', icon: Cpu },
  { to: '/alerts', label: 'Alerts', icon: Bell },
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
  const { settings, alarms } = useApp();
  const activeAlarmCount = alarms.filter((a) => a.status === 'Active').length;

  const dismissRouterHint = () => {
    setShowRouterHint(false);
    try {
      window.localStorage.setItem(ROUTER_HINT_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="gsv-bg-gradient flex min-h-[100dvh] w-full overflow-x-clip text-[#26343A]">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenMobileMenu={() => setMobileOpen(true)} />

        <main className="min-w-0 flex-1 overflow-x-clip px-2.5 pt-2.5 pb-20 sm:px-4 sm:pt-4 md:pb-6 lg:px-6">
          <div className="mx-auto w-full max-w-[1360px] space-y-3 sm:space-y-4">
            {showRouterHint && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#A9CD9C] bg-white/95 px-3 py-2 text-xs shadow-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Router className="h-4 w-4 shrink-0 text-[#2D6E15]" />
                  <p className="text-[#1E2B30]">
                    Setting up hardware Wi-Fi for the first time? Preview the{' '}
                    <button
                      type="button"
                      onClick={() => {
                        dismissRouterHint();
                        navigate('/pair-device?example=router');
                      }}
                      className="cursor-pointer font-semibold text-[#2D6E15] underline underline-offset-2 hover:text-[#21570E]"
                    >
                      Router Setup Example
                    </button>
                    .
                  </p>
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

            <AnimatePresence mode="wait">
              <motion.div
                key={location.pathname}
                initial={settings.reducedMotionOverride ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={settings.reducedMotionOverride ? undefined : { opacity: 0 }}
                transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
              >
                <Outlet />
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>

      {/* Mobile App Bottom Tab Bar (<768px) with iOS/Android safe-area inset */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[#DCE5DA] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xs md:hidden"
      >
        {MOBILE_TABS.map((tab) => {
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

      <CommandPalette />
      <ToastContainer />
    </div>
  );
};
