import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Bell, Cpu, Home, Settings } from 'lucide-react';
import { Sidebar } from '../components/workspace/Sidebar';
import { Topbar } from '../components/workspace/Topbar';
import { CommandPalette } from '../components/workspace/CommandPalette';
import { ToastContainer } from '../components/ui/ToastContainer';
import { useApp } from '../app/AppContext';

const MOBILE_TABS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/operations', label: 'Live Ops', icon: Activity },
  { to: '/equipment', label: 'Devices', icon: Cpu },
  { to: '/alerts', label: 'Alerts', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const AppShell: React.FC = () => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { settings, alarms } = useApp();
  const activeAlarmCount = alarms.filter((a) => a.status === 'Active').length;

  return (
    <div className="gsv-bg-gradient flex min-h-[100dvh] text-[#26343A]">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenMobileMenu={() => setMobileOpen(true)} />

        <main className="min-w-0 flex-1 px-2.5 pt-3 pb-24 sm:px-5 sm:pt-4 md:pb-8 lg:px-7">
          <div className="mx-auto max-w-[1360px]">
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
