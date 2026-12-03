import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, ChevronRight, LogOut, Menu, Search, User } from 'lucide-react';
import { useApp } from '../../app/AppContext';

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Home Overview',
  '/water-usage': 'Water Usage & Limits',
  '/schedules': 'Scheduled Valves & WLC',
  '/equipment': 'Equipment & Nodes',
  '/pair-device': 'Add / Pair Device',
  '/operations': 'Live Operations',
  '/energy': 'Energy Monitoring',
  '/analytics': 'Analytics',
  '/alerts': 'Alerts & Warnings',
  '/reports': 'Reports',
  '/settings': 'Settings',
  '/mod': 'Mod Console',
};

interface TopbarProps {
  onOpenMobileMenu: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({ onOpenMobileMenu }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    currentUser,
    logout,
    selectedFacility,
    notifications,
    markAllNotificationsRead,
    setCommandPaletteOpen,
    equipment,
  } = useApp();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const path = location.pathname;
  let pageTitle = ROUTE_TITLES[path];
  if (!pageTitle && path.startsWith('/equipment/')) {
    const eqId = path.replace('/equipment/', '');
    const found = equipment.find((e) => e.id === eqId);
    pageTitle = found ? `${found.id} · ${found.name}` : eqId;
  }
  pageTitle = pageTitle ?? 'Workspace';

  return (
    <header className="sticky top-0 z-30 flex min-h-[64px] items-center justify-between gap-2 border-b border-[#A9CD9C] border-t-[4px] border-t-[#367B1B] bg-gradient-to-r from-white via-[#F3FAF0] to-[#E2F2DB] px-3 pt-[env(safe-area-inset-top)] sm:min-h-[78px] sm:gap-4 sm:px-5">
      {/* Left: mobile menu + breadcrumbs */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="shrink-0 rounded-md p-1.5 text-[#55625C] hover:bg-[#F1F4F1] md:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className="hidden shrink-0 whitespace-nowrap font-medium text-[#74817B] sm:inline">
            {selectedFacility?.code ?? 'Complex'}
          </span>
          <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-[#B4C0B7] sm:inline" />
          {(path === '/water-usage' ||
            path === '/schedules' ||
            path === '/equipment' ||
            path.startsWith('/equipment/')) && (
            <>
              <Link
                to="/"
                className="shrink-0 whitespace-nowrap font-medium text-[#74817B] hover:text-[#26343A]"
              >
                Home
              </Link>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#B4C0B7]" />
            </>
          )}
          {path.startsWith('/equipment/') && (
            <>
              <Link
                to="/equipment"
                className="shrink-0 whitespace-nowrap font-medium text-[#74817B] hover:text-[#26343A]"
              >
                Equipment
              </Link>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#B4C0B7]" />
            </>
          )}
          <span className="truncate font-semibold text-[#26343A]">{pageTitle}</span>
        </nav>
      </div>

      {/* Right: global search trigger, notifications, profile */}
      <div className="flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-[#E3E9E4] bg-[#F6F8F6] px-2.5 text-xs text-[#74817B] transition-colors hover:border-[#CFD8D1] hover:text-[#26343A]"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Search equipment, houses…</span>
        </button>

        {/* Notifications */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNotifOpen((v) => !v);
              setProfileOpen(false);
            }}
            aria-label="Notifications"
            className="relative flex h-8 w-8 items-center justify-center rounded-md border border-[#E3E9E4] bg-white text-[#55625C] transition-colors hover:bg-[#F6F8F6] hover:text-[#26343A]"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D1602D]" />
            )}
          </button>

          <AnimatePresence>
            {notifOpen && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.14 }}
                className="absolute right-0 top-10 z-40 w-80 rounded-lg border border-[#E3E9E4] bg-white shadow-lg"
              >
                <div className="flex items-center justify-between border-b border-[#E3E9E4] px-3.5 py-2.5">
                  <span className="text-xs font-semibold text-[#26343A]">
                    Notifications ({unreadCount} unread)
                  </span>
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-[11px] font-medium text-[#4E9B2A] hover:underline"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-72 divide-y divide-[#EEF2EE] overflow-y-auto">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`px-3.5 py-2.5 ${n.read ? 'bg-white' : 'bg-[#FAFBF9]'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#26343A]">{n.title}</span>
                        <span className="font-mono text-[10px] text-[#74817B]">{n.timestamp}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#74817B]">{n.detail}</p>
                    </div>
                  ))}
                </div>
                <div className="border-t border-[#E3E9E4] bg-[#FAFBF9] px-3.5 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen(false);
                      navigate('/alerts');
                    }}
                    className="text-[11px] font-medium text-[#4E9B2A] hover:underline"
                  >
                    Open Alerts Console →
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Profile Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotifOpen(false);
            }}
            aria-label="Profile menu"
            className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-[#E3E9E4] bg-white px-2 text-xs font-medium text-[#26343A] transition-colors hover:bg-[#F6F8F6] sm:px-2.5"
          >
            {currentUser?.avatarUrl ? (
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.username}
                className="h-5 w-5 rounded-full object-cover border border-[#C8DFBD]"
              />
            ) : (
              <User className="h-3.5 w-3.5 text-[#55625C]" />
            )}
            <span className="hidden sm:inline">
              {currentUser?.username ?? 'Apartment User'}
            </span>
          </button>

          <AnimatePresence>
            {profileOpen && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.14 }}
                className="absolute right-0 top-10 z-40 w-56 rounded-lg border border-[#E3E9E4] bg-white p-1.5 shadow-lg"
              >
                <div className="flex items-center gap-2.5 border-b border-[#EEF2EE] px-2.5 py-2">
                  {currentUser?.avatarUrl ? (
                    <img
                      src={currentUser.avatarUrl}
                      alt={currentUser.username}
                      className="h-8 w-8 shrink-0 rounded-full object-cover border border-[#C8DFBD]"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAF4E4] text-xs font-bold text-[#2D6E15]">
                      {(currentUser?.username ?? 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#26343A]">
                      {currentUser?.username ?? 'Apartment User'}
                    </p>
                    <p className="truncate text-[11px] text-[#74817B]">
                      {currentUser?.facilityAccess ?? 'Apartment Dual-Tank System'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    navigate('/settings');
                  }}
                  className="mt-1 flex w-full items-center rounded px-2.5 py-1.5 text-left text-xs text-[#26343A] hover:bg-[#F6F8F6]"
                >
                  Workspace Settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    navigate('/operations');
                  }}
                  className="flex w-full items-center rounded px-2.5 py-1.5 text-left text-xs text-[#26343A] hover:bg-[#F6F8F6]"
                >
                  Open Live Operations
                </button>
                <div className="my-1 border-t border-[#EEF2EE]" />
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    logout();
                  }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium text-[#C82820] hover:bg-[#FDECEA]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
};
