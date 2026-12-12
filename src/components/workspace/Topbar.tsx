import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, ChevronRight, LogOut, Menu, Search, User } from 'lucide-react';
import { useApp } from '../../app/AppContext';

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Home Overview',
  '/water-usage': 'Water Usage & Limits',
  '/schedules': 'Schedules & Timers',
  '/equipment': 'Pumps & Devices',
  '/pair-device': 'Add / Pair Device',
  '/operations': 'Live Operations',
  '/energy': 'Energy Monitoring',
  '/analytics': 'Analytics',
  '/alerts': 'Alerts & Warnings',
  '/reports': 'Reports',
  '/settings': 'Settings',
  '/mod': 'Developer Options',
  '/service-personnel': 'Developer Options',
  '/developer-options': 'Developer Options',
};

interface TopbarProps {
  onOpenMobileMenu: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({ onOpenMobileMenu }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    currentUser,
    userTier,
    logout,
    selectedFacility,
    notifications,
    markAllNotificationsRead,
    setCommandPaletteOpen,
    equipment,
    scadaSystems,
    emergencyShutdown,
    releaseEmergencyStop,
  } = useApp();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);
  const [shuttingDown, setShuttingDown] = useState(false);

  const isEmergencyStopped = Object.values(scadaSystems).some(
    (sys) =>
      sys.hardware?.lcdLine0?.toUpperCase().includes('EMERGENCY ST') ||
      sys.hardware?.tripReason?.toLowerCase().includes('emergency') ||
      sys.autoControl?.lastAutoAction?.toUpperCase().includes('EMERGENCY SHUTDOWN')
  );

  React.useEffect(() => {
    if (!confirmStopOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !shuttingDown) {
        setConfirmStopOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmStopOpen, shuttingDown]);

  const handleConfirmEmergencyAction = async () => {
    if (shuttingDown) return;
    setShuttingDown(true);
    try {
      if (isEmergencyStopped) {
        await releaseEmergencyStop();
      } else {
        await emergencyShutdown();
      }
      setConfirmStopOpen(false);
    } finally {
      setShuttingDown(false);
    }
  };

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
    <header className="sticky top-0 z-30 flex min-h-[64px] items-center justify-between gap-2 border-b border-[#93BD84] border-t-[4px] border-t-[#2B6415] bg-gradient-to-r from-[#E6F0E2] via-[#DAE9D4] to-[#CBE0C3] px-3 pt-[env(safe-area-inset-top)] sm:min-h-[78px] sm:gap-4 sm:px-5">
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

      {/* Right: emergency stop / green release mushroom button (Admin only), global search trigger, notifications, profile */}
      <div className="flex shrink-0 items-center gap-2.5">
        {userTier === 'Admin' && (
        <button
          type="button"
          onClick={() => setConfirmStopOpen(true)}
          disabled={shuttingDown}
          aria-label={isEmergencyStopped ? 'Release Emergency Stop' : 'Emergency Shutdown'}
          title={
            isEmergencyStopped
              ? 'Release Emergency Stop — press to restore motors, valves, timers, and controller standby'
              : 'Emergency Stop — press to immediately stop all pumps, close all valves, and turn off all relays'
          }
          className={`group relative flex shrink-0 cursor-pointer items-center justify-center rounded-[14px] transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 ${
            isEmergencyStopped ? 'focus-visible:ring-[#22C55E]' : 'focus-visible:ring-[#DC2626]'
          } focus-visible:ring-offset-2 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-75`}
        >
          <svg
            viewBox="0 0 100 100"
            aria-hidden="true"
            className="h-[54px] w-[54px] drop-shadow-[0_3px_5px_rgba(15,23,42,0.32)] sm:h-[64px] sm:w-[64px]"
          >
            <defs>
              <linearGradient id="estop-box-yellow" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FDE047" />
                <stop offset="45%" stopColor="#EAB308" />
                <stop offset="100%" stopColor="#CA8A04" />
              </linearGradient>
              <radialGradient id="estop-disc-yellow" cx="42%" cy="38%" r="65%">
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="55%" stopColor="#FACC15" />
                <stop offset="100%" stopColor="#D99B07" />
              </radialGradient>
              <radialGradient id="estop-mushroom-cap" cx="38%" cy="32%" r="68%">
                <stop offset="0%" stopColor={isEmergencyStopped ? '#BBF7D0' : '#FCA5A5'} />
                <stop offset="20%" stopColor={isEmergencyStopped ? '#4ADE80' : '#F87171'} />
                <stop offset="52%" stopColor={isEmergencyStopped ? '#22C55E' : '#EF4444'} />
                <stop offset="84%" stopColor={isEmergencyStopped ? '#16A34A' : '#DC2626'} />
                <stop offset="100%" stopColor={isEmergencyStopped ? '#14532D' : '#991B1B'} />
              </radialGradient>
              <path id="estop-top-legend" d="M 20.5,50 A 29.5,29.5 0 0,1 79.5,50" />
              <path id="estop-bot-legend" d="M 13,50 A 37,37 0 0,0 87,50" />
            </defs>

            {/* Thicker dark outer housing frame */}
            <rect x="1.5" y="1.5" width="97" height="97" rx="15" fill="#1F2937" />
            {/* Classic Industrial Hazard Yellow Faceplate */}
            <rect
              x="6"
              y="6"
              width="88"
              height="88"
              rx="11.5"
              fill="url(#estop-box-yellow)"
              stroke="#A16207"
              strokeWidth="1"
            />
            <rect
              x="7.5"
              y="7.5"
              width="85"
              height="85"
              rx="10"
              fill="none"
              stroke="rgba(255,255,255,0.32)"
              strokeWidth="0.7"
            />

            {/* 4 Black Phillips Corner Screws */}
            {[
              { x: 14, y: 14, rot: 12 },
              { x: 86, y: 14, rot: -18 },
              { x: 14, y: 86, rot: -10 },
              { x: 86, y: 86, rot: 22 },
            ].map((s, idx) => (
              <g key={idx} transform={`translate(${s.x}, ${s.y})`}>
                <circle r="5.0" fill="#854D0E" opacity="0.4" />
                <circle r="4.1" fill="#1F2937" stroke="#030712" strokeWidth="0.7" />
                <g transform={`rotate(${s.rot})`}>
                  <rect x="-2.3" y="-0.65" width="4.6" height="1.3" rx="0.4" fill="#030712" />
                  <rect x="-0.65" y="-2.3" width="1.3" height="4.6" rx="0.4" fill="#030712" />
                </g>
                <circle cx="-1.1" cy="-1.1" r="0.7" fill="rgba(255,255,255,0.2)" />
              </g>
            ))}

            {/* Circular Legend Plate */}
            <circle
              cx="50"
              cy="50"
              r="38.5"
              fill="url(#estop-disc-yellow)"
              stroke="#A16207"
              strokeWidth="0.9"
            />
            <circle
              cx="50"
              cy="50"
              r="37.5"
              fill="none"
              stroke="rgba(255,255,255,0.3)"
              strokeWidth="0.6"
            />

            {/* Curved Legend Text */}
            <text
              fill="#111827"
              fontSize="7.3"
              fontWeight="900"
              letterSpacing="0.85"
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              <textPath href="#estop-top-legend" startOffset="50%" textAnchor="middle">
                EMERGENCY
              </textPath>
            </text>
            <text
              fill="#111827"
              fontSize="7.6"
              fontWeight="900"
              letterSpacing="1.35"
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              <textPath href="#estop-bot-legend" startOffset="50%" textAnchor="middle">
                STOP
              </textPath>
            </text>

            {/* Dark stem shadow under mushroom head */}
            <circle
              cx="51.4"
              cy="52.6"
              r="27.8"
              fill="rgba(17,24,39,0.52)"
              className="transition-opacity duration-100 group-active:opacity-25"
            />

            {/* Raised Mushroom Head (Red for Emergency Stop, Glowing Green for Release Stop) */}
            <g
              style={
                isEmergencyStopped
                  ? {
                      filter:
                        'drop-shadow(0 0 5px rgba(74,222,128,0.85)) drop-shadow(0 0 11px rgba(34,197,94,0.55))',
                    }
                  : undefined
              }
              className={`transition-transform duration-100 group-hover:brightness-105 group-active:translate-x-[0.8px] group-active:translate-y-[1.8px] ${
                shuttingDown ? 'translate-x-[0.8px] translate-y-[1.8px]' : ''
              }`}
            >
              {isEmergencyStopped && (
                <circle
                  cx="50"
                  cy="50"
                  r="27.4"
                  fill="rgba(74, 222, 128, 0.22)"
                  stroke="#86EFAC"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />
              )}
              {/* Cylindrical skirt / knurled grip rim */}
              <circle
                cx="50"
                cy="50"
                r="26.8"
                fill={isEmergencyStopped ? '#15803D' : '#B91C1C'}
                stroke={isEmergencyStopped ? '#14532D' : '#7F1D1D'}
                strokeWidth="0.9"
              />
              <circle
                cx="50"
                cy="50"
                r="25.6"
                fill="none"
                stroke={isEmergencyStopped ? '#14532D' : '#7F1D1D'}
                strokeWidth="2.8"
                strokeDasharray="1.5 1.5"
                opacity="0.78"
              />

              {/* Domed smooth top cap face */}
              <circle
                cx="50"
                cy="50"
                r="23.8"
                fill="url(#estop-mushroom-cap)"
                stroke={isEmergencyStopped ? '#86EFAC' : '#F87171'}
                strokeOpacity="0.48"
                strokeWidth="0.8"
              />

              {/* 3 Molded Circular Twist-Release Arrows on Red Emergency Stop Cap Only */}
              {!isEmergencyStopped &&
                [0, 120, 240].map((deg) => (
                  <g key={deg} transform={`rotate(${deg} 50 50)`}>
                    <path
                      d="M 52.5,35.4 A 14.8,14.8 0 0,1 63.6,44.5"
                      fill="none"
                      stroke="#7F1D1D"
                      strokeOpacity="0.58"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 52.5,34.9 A 14.8,14.8 0 0,1 63.6,44.0"
                      fill="none"
                      stroke="#FCA5A5"
                      strokeOpacity="0.68"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                    />
                    <polygon
                      points="65.2,46.6 60.6,44.4 64.4,41.6"
                      fill="#991B1B"
                      opacity="0.78"
                    />
                    <polygon
                      points="64.8,46.0 60.8,44.0 64.0,41.7"
                      fill="#FCA5A5"
                      opacity="0.68"
                    />
                  </g>
                ))}

              {/* Subtle glossy dome reflection */}
              <ellipse
                cx="42.5"
                cy="40.5"
                rx="9.5"
                ry="4.4"
                transform="rotate(-24 42.5 40.5)"
                fill="rgba(255,255,255,0.24)"
              />
            </g>
          </svg>
        </button>
        )}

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
                alt={currentUser.operatorId || currentUser.username}
                className="h-5 w-5 rounded-full object-cover border border-[#C8DFBD]"
              />
            ) : (
              <User className="h-3.5 w-3.5 text-[#55625C]" />
            )}
            <span className="hidden sm:inline">
              {currentUser?.operatorId || currentUser?.username || 'Apartment User'}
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
                      alt={currentUser.operatorId || currentUser.username}
                      className="h-8 w-8 shrink-0 rounded-full object-cover border border-[#C8DFBD]"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAF4E4] text-xs font-bold text-[#2D6E15]">
                      {(currentUser?.operatorId || currentUser?.username || 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#26343A]">
                      {currentUser?.operatorId || currentUser?.username || 'Apartment User'}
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
                    navigate(userTier === 'Admin' ? '/operations' : '/water-usage');
                  }}
                  className="flex w-full items-center rounded px-2.5 py-1.5 text-left text-xs text-[#26343A] hover:bg-[#F6F8F6]"
                >
                  {userTier === 'Admin' ? 'Open Live Operations' : 'Water Usage & Valve'}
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

      {/* Emergency Stop / Green Release Stop Confirmation Modal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {confirmStopOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                onClick={() => {
                  if (!shuttingDown) setConfirmStopOpen(false);
                }}
                className="fixed inset-0 z-50 flex items-center justify-center bg-[#090E17]/75 p-4 backdrop-blur-[3px]"
                role="dialog"
                aria-modal="true"
                aria-labelledby="estop-confirm-title"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 6 }}
                  transition={{ duration: 0.15 }}
                  onClick={(e) => e.stopPropagation()}
                  className={
                    isEmergencyStopped
                      ? 'w-full max-w-md overflow-hidden rounded-2xl border border-[#22C55E]/60 bg-[#06180E] shadow-[0_24px_64px_rgba(0,0,0,0.72)] ring-4 ring-[#14532D]/85'
                      : 'w-full max-w-md overflow-hidden rounded-2xl border border-[#EAB308]/50 bg-[#111827] shadow-[0_24px_64px_rgba(0,0,0,0.72)] ring-4 ring-[#1F2937]/90'
                  }
                >
                  {/* Legend Header: Green theme for Release, Safety Amber for Emergency Stop */}
                  <div
                    className={
                      isEmergencyStopped
                        ? 'flex items-center justify-between border-b border-[#15803D] bg-gradient-to-r from-[#86EFAC] via-[#4ADE80] to-[#22C55E] px-4 py-3'
                        : 'flex items-center justify-between border-b border-[#A16207] bg-gradient-to-r from-[#FDE047] via-[#FACC15] to-[#EAB308] px-4 py-3'
                    }
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={
                          isEmergencyStopped
                            ? 'flex h-4 w-4 items-center justify-center rounded-full border border-[#052E16] bg-[#064E3B] shadow-inner'
                            : 'flex h-4 w-4 items-center justify-center rounded-full border border-[#111827] bg-[#1F2937] shadow-inner'
                        }
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isEmergencyStopped ? 'bg-[#4ADE80]' : 'bg-[#EF4444]'
                          }`}
                        />
                      </span>
                      <h2
                        id="estop-confirm-title"
                        className={`text-xs font-black uppercase tracking-[0.15em] ${
                          isEmergencyStopped ? 'text-[#052E16]' : 'text-[#111827]'
                        }`}
                      >
                        {isEmergencyStopped ? 'Release Emergency Stop' : 'Emergency Stop'}
                      </h2>
                    </div>
                    <button
                      type="button"
                      disabled={shuttingDown}
                      onClick={() => setConfirmStopOpen(false)}
                      aria-label="Close"
                      className={
                        isEmergencyStopped
                          ? 'flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[#166534] bg-[#064E3B] text-[11px] font-bold text-[#BBF7D0] transition-colors hover:bg-[#052E16] disabled:opacity-50'
                          : 'flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[#854D0E] bg-[#1F2937] text-[11px] font-bold text-[#FEF08A] transition-colors hover:bg-[#111827] disabled:opacity-50'
                      }
                    >
                      ✕
                    </button>
                  </div>

                  {/* Body */}
                  <div
                    className={
                      isEmergencyStopped
                        ? 'bg-gradient-to-b from-[#064E3B] via-[#063A2B] to-[#042318] px-6 py-5 text-center'
                        : 'bg-gradient-to-b from-[#450A0A] via-[#2D0D12] to-[#1A1318] px-6 py-5 text-center'
                    }
                  >
                    <p className="text-[13.5px] font-medium leading-relaxed text-[#F9FAFB]">
                      {isEmergencyStopped
                        ? 'Releases the emergency stop lock and restores ESP motors, pumps, valves, relays, and timers so normal operation can resume.'
                        : 'Immediately shuts off all ESP motors, pumps, valves, relays, and timers while keeping live voltage readings active.'}
                    </p>
                    <p
                      className={`mt-2.5 text-xs font-semibold tracking-wide ${
                        isEmergencyStopped ? 'text-[#86EFAC]' : 'text-[#FDE047]'
                      }`}
                    >
                      {isEmergencyStopped
                        ? 'Are you sure you want to release Emergency Stop?'
                        : 'Are you sure you want to proceed?'}
                    </p>
                  </div>

                  {/* Footer */}
                  <div
                    className={
                      isEmergencyStopped
                        ? 'flex items-center justify-end gap-2.5 border-t border-[#15803D]/50 bg-[#071A10] px-5 py-3.5'
                        : 'flex items-center justify-end gap-2.5 border-t border-[#7F1D1D]/50 bg-[#111827] px-5 py-3.5'
                    }
                  >
                    <button
                      type="button"
                      disabled={shuttingDown}
                      onClick={() => setConfirmStopOpen(false)}
                      className={
                        isEmergencyStopped
                          ? 'cursor-pointer rounded-lg border border-[#166534] bg-[#0D2B1D] px-4 py-2 text-xs font-semibold text-[#DCFCE7] transition-colors hover:bg-[#14432C] disabled:opacity-50'
                          : 'cursor-pointer rounded-lg border border-[#374151] bg-[#1F2937] px-4 py-2 text-xs font-semibold text-[#E5E7EB] transition-colors hover:bg-[#374151] disabled:opacity-50'
                      }
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={shuttingDown}
                      onClick={() => void handleConfirmEmergencyAction()}
                      className={
                        isEmergencyStopped
                          ? 'cursor-pointer rounded-lg border border-[#86EFAC]/60 bg-gradient-to-b from-[#22C55E] via-[#16A34A] to-[#15803D] px-4 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-[0_4px_14px_rgba(34,197,94,0.45)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-65'
                          : 'cursor-pointer rounded-lg border border-[#F87171]/60 bg-gradient-to-b from-[#EF4444] via-[#DC2626] to-[#991B1B] px-4 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-[0_4px_14px_rgba(220,38,38,0.45)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-65'
                      }
                    >
                      {shuttingDown
                        ? isEmergencyStopped
                          ? 'Resuming ESP…'
                          : 'Halting ESP…'
                        : isEmergencyStopped
                          ? 'Confirm Release Stop'
                          : 'Confirm Emergency Stop'}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </header>
  );
};
