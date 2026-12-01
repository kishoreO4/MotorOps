import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  Clock,
  Cpu,
  Droplets,
  FileBarChart2,
  Home,
  BookOpen,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Zap,
  Check,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { AddBlockModal } from './BlockHouseModals';
import { BrandMark } from './BrandMark';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
  children?: Omit<NavItem, 'children'>[];
}

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, onCloseMobile }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    currentUser,
    userTier,
    logout,
    backendStatus,
    hardwareConnected,
    facilities,
    selectedSystemId,
    setSelectedSystemId,
    scadaSystems,
    alarms,
    sidebarCollapsed,
    setSidebarCollapsed,
  } = useApp();

  const initials = (currentUser?.operatorId ?? 'OP').slice(0, 2).toUpperCase();

  const [facilityMenuOpen, setFacilityMenuOpen] = useState(false);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [homeMenuOpen, setHomeMenuOpen] = useState<boolean>(true);
  const activeFacility = facilities.find((f) => f.id === selectedSystemId) ?? facilities[0] ?? null;

  const activeAlarmCount = alarms.filter((a) => a.status === 'Active').length;

  const navGroups: { title: string; items: NavItem[] }[] = [
    {
      title: 'Workspace',
      items: [
        {
          to: '/',
          label: 'Home',
          icon: Home,
          children: [
            { to: '/water-usage', label: 'Water Usage & Limits', icon: Droplets },
            { to: '/schedules', label: 'Scheduled Valves', icon: Clock },
            { to: '/equipment', label: 'Equipment & Nodes', icon: Cpu },
          ],
        },
      ],
    },
    {
      title: 'SCADA & Telemetry',
      items: [
        { to: '/operations', label: 'Live Operations', icon: Activity },
        { to: '/energy', label: 'Energy Monitor', icon: Zap },
        { to: '/analytics', label: 'Analytics', icon: BarChart3 },
        { to: '/alerts', label: 'Alerts', icon: Bell, badgeCount: activeAlarmCount },
      ],
    },
    {
      title: 'Documentation',
      items: [
        { to: '/reports', label: 'Reports', icon: FileBarChart2 },
        { to: '/documents', label: 'Documents', icon: BookOpen },
        { to: '/settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const renderContent = (isMobile = false) => {
    const collapsed = isMobile ? false : sidebarCollapsed;

    return (
      <div className="flex h-full flex-col bg-gradient-to-b from-[#F1F8EE] via-[#E7F3E3] to-[#DCECD6] text-[#26343A] border-r border-[#D0E0CC] select-none">
        {/* Crisp 3px GSV brand accent strip (Green main, Orange & Red minor) */}
        <div className="flex h-[3px] w-full shrink-0">
          <div className="flex-1 bg-[#4E9B2A]" />
          <div className="w-10 bg-[#D1602D]" />
          <div className="w-6 bg-[#C82820]" />
        </div>

        {/* Top brand + collapse control */}
        <div
          className={`flex min-h-[68px] items-center border-b border-[#C8DFBD] border-t-[3px] border-t-[#4E9B2A] bg-gradient-to-r from-white/90 via-[#F3F9EF] to-[#E6F2DF]/75 px-3.5 ${
            collapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <BrandMark collapsed={collapsed} />
          {!collapsed && !isMobile && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              title="Collapse sidebar"
              className="rounded-md p-1.5 text-[#74817B] transition-colors hover:bg-[#E5EBE5] hover:text-[#26343A]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Block Selector + Quick Add Block */}
        <div className="relative border-b border-[#E3E9E4] px-2.5 py-2.5">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title={`${activeFacility?.name ?? 'No blocks added'} (Click to expand)`}
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-md border border-[#DCE3DD] bg-white text-[#26343A] hover:border-[#4E9B2A]"
            >
              <Building2 className="h-4 w-4 text-[#4E9B2A]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setFacilityMenuOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-[#C8DFBD] bg-white px-2.5 py-2 text-left shadow-[0_1px_2px_rgba(38,52,58,0.04)] transition-colors hover:border-[#4E9B2A]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-[#4E9B2A]" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-[11.5px] font-semibold text-[#26343A]">
                      {activeFacility ? activeFacility.name : 'Complex Setup'}
                    </p>
                  </div>
                  <p className="truncate text-[10px] text-[#74817B]">
                    {facilities.length === 0
                      ? '0 Blocks · Click to add'
                      : `${facilities.length} ${facilities.length === 1 ? 'Block' : 'Blocks'} configured`}
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[#74817B] transition-transform duration-150 ${
                  facilityMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          )}

          <AnimatePresence>
            {facilityMenuOpen && !collapsed && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14 }}
                className="absolute left-2.5 right-2.5 top-[58px] z-30 rounded-lg border border-[#DCE5DA] bg-white p-1.5 shadow-lg space-y-0.5"
              >
                <p className="px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-[#74817B]">
                  Configured Blocks ({facilities.length})
                </p>
                {facilities.length === 0 ? (
                  <p className="px-2 py-2 text-[11px] text-[#74817B]">
                    No blocks added yet.
                  </p>
                ) : (
                  facilities.map((fac) => {
                    const active = fac.id === selectedSystemId;
                    const sys = scadaSystems[fac.id];
                    return (
                      <button
                        key={fac.id}
                        type="button"
                        onClick={() => {
                          setSelectedSystemId(fac.id);
                          setFacilityMenuOpen(false);
                          navigate('/operations');
                          if (isMobile) onCloseMobile();
                        }}
                        className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-[#EAF4E4] text-[#26343A] font-semibold'
                            : 'text-[#55625C] hover:bg-[#F6F8F6]'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="block truncate">
                            {sys ? sys.blockCode : fac.name}
                          </span>
                          <p className="truncate text-[10px] text-[#74817B]">{fac.location}</p>
                        </div>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#4E9B2A]" />}
                      </button>
                    );
                  })
                )}
                <div className="border-t border-[#EEF2EE] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setFacilityMenuOpen(false);
                      setAddBlockOpen(true);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-semibold text-[#3C7B1F] hover:bg-[#EAF4E4]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Block
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <AddBlockModal open={addBlockOpen} onClose={() => setAddBlockOpen(false)} />

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
          {navGroups.map((group) => (
            <div key={group.title}>
              {!collapsed && (
                <p className="mb-2 rounded-md border-l-[3px] border-l-[#4E9B2A] bg-gradient-to-r from-[#D9ECD2] via-[#E5F2DF] to-transparent px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[#234817]">
                  {group.title}
                </p>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const hasChildren = Boolean(item.children && item.children.length > 0);
                  const childActive = Boolean(
                    hasChildren &&
                      item.children!.some(
                        (child) =>
                          location.pathname === child.to ||
                          location.pathname.startsWith(`${child.to}/`)
                      )
                  );

                  if (hasChildren) {
                    const isExactRoot = location.pathname === item.to;
                    return (
                      <div key={item.to} className="space-y-1">
                        <div
                          className={`group relative flex items-center rounded-md transition-colors duration-150 ${
                            collapsed ? 'justify-center px-2 py-2' : 'justify-between px-2.5 py-1.5'
                          } ${
                            isExactRoot
                              ? 'bg-[#EAF4E4] text-[#26343A] font-semibold border border-[#C8DFBD] shadow-[inset_3px_0_0_#4E9B2A]'
                              : childActive
                                ? 'bg-[#EAF4E4]/65 text-[#26343A] font-semibold border border-[#C8DFBD]/75'
                                : 'text-[#4F5D57] border border-transparent hover:bg-[#E4ECE2] hover:text-[#26343A]'
                          }`}
                        >
                          <NavLink
                            to={item.to}
                            end
                            onClick={() => {
                              if (isExactRoot) {
                                setHomeMenuOpen((v) => !v);
                              } else {
                                setHomeMenuOpen(true);
                              }
                              if (isMobile) onCloseMobile();
                            }}
                            title={
                              collapsed ? `${item.label} (Overview, Projects & Equipment)` : undefined
                            }
                            className="flex flex-1 items-center gap-2.5 min-w-0"
                          >
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                isExactRoot || childActive
                                  ? 'text-[#3C7B1F]'
                                  : 'text-[#6B7872] group-hover:text-[#26343A]'
                              }`}
                            />
                            {!collapsed && (
                              <span className="truncate text-[13px]">{item.label}</span>
                            )}
                          </NavLink>
                          {!collapsed && (
                            <button
                              type="button"
                              aria-label={
                                homeMenuOpen ? 'Collapse Home sections' : 'Expand Home sections'
                              }
                              aria-expanded={homeMenuOpen}
                              onClick={(e) => {
                                e.stopPropagation();
                                setHomeMenuOpen((v) => !v);
                              }}
                              className="rounded p-0.5 text-[#6B7872] transition-colors hover:bg-[#D5E6CE] hover:text-[#26343A]"
                            >
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                                  homeMenuOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                          )}
                        </div>

                        <AnimatePresence initial={false}>
                          {homeMenuOpen && !collapsed && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.15 }}
                              className="overflow-hidden pl-3.5"
                            >
                              <div className="space-y-0.5 border-l-2 border-[#C8DFBD] pl-2 py-0.5">
                                {item.children!.map((child) => {
                                  const ChildIcon = child.icon;
                                  return (
                                    <NavLink
                                      key={child.to}
                                      to={child.to}
                                      onClick={isMobile ? onCloseMobile : undefined}
                                      className={({ isActive }) =>
                                        `group flex items-center gap-2 rounded-md border px-2 py-1.5 text-[12.5px] transition-colors duration-150 ${
                                          isActive
                                            ? 'bg-[#EAF4E4] text-[#26343A] font-semibold border-[#C8DFBD] shadow-[inset_3px_0_0_#4E9B2A]'
                                            : 'border-transparent text-[#4F5D57] hover:bg-[#E4ECE2] hover:text-[#26343A]'
                                        }`
                                      }
                                    >
                                      {({ isActive }) => (
                                        <>
                                          <ChildIcon
                                            className={`h-3.5 w-3.5 shrink-0 ${
                                              isActive
                                                ? 'text-[#3C7B1F]'
                                                : 'text-[#6B7872] group-hover:text-[#26343A]'
                                            }`}
                                          />
                                          <span className="truncate">{child.label}</span>
                                        </>
                                      )}
                                    </NavLink>
                                  );
                                })}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  }

                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={isMobile ? onCloseMobile : undefined}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        `group relative flex items-center rounded-md transition-colors duration-150 ${
                          collapsed ? 'justify-center px-2 py-2' : 'justify-between px-2.5 py-1.5'
                        } ${
                          isActive
                            ? 'bg-[#EAF4E4] text-[#26343A] font-semibold border border-[#C8DFBD] shadow-[inset_3px_0_0_#4E9B2A]'
                            : 'text-[#4F5D57] border border-transparent hover:bg-[#E4ECE2] hover:text-[#26343A]'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                isActive
                                  ? 'text-[#3C7B1F]'
                                  : 'text-[#6B7872] group-hover:text-[#26343A]'
                              }`}
                            />
                            {!collapsed && (
                              <span className="truncate text-[13px]">{item.label}</span>
                            )}
                          </div>
                          {!collapsed && typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FCEFE8] px-1.5 font-mono text-[10px] font-semibold text-[#D1602D] border border-[#F0CFC0]">
                              {item.badgeCount}
                            </span>
                          )}
                          {collapsed && typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#C82820]" />
                          )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Expand button when collapsed */}
        {collapsed && !isMobile && (
          <div className="flex justify-center border-t border-[#E3E9E4] py-2">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title="Expand sidebar"
              className="rounded-md p-1.5 text-[#74817B] transition-colors hover:bg-[#E5EBE5] hover:text-[#26343A]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Bottom Status & User */}
        <div className="border-t border-[#E3E9E4] p-2.5 space-y-2">
          {!collapsed ? (
            <div className="flex items-center justify-between rounded-md border border-[#DCE3DD] bg-white px-2.5 py-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ring-2 ${
                    hardwareConnected
                      ? 'bg-[#4E9B2A] ring-[#EAF4E4]'
                      : backendStatus === 'connected'
                        ? 'bg-[#D1602D] ring-[#FCEFE8]'
                        : 'bg-[#C82820] ring-[#FDECEA]'
                  }`}
                />
                <span className="text-[11px] font-medium text-[#26343A]">Backend</span>
              </div>
              <span className="font-mono text-[10px] font-medium text-[#74817B]">
                {hardwareConnected
                  ? 'HW LIVE'
                  : backendStatus === 'connected'
                    ? 'CONNECTED'
                    : 'OFFLINE'}
              </span>
            </div>
          ) : (
            <div
              title={`Backend: ${backendStatus}`}
              className="mx-auto flex h-8 w-8 items-center justify-center rounded-md border border-[#DCE3DD] bg-white"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  hardwareConnected
                    ? 'bg-[#4E9B2A]'
                    : backendStatus === 'connected'
                      ? 'bg-[#D1602D]'
                      : 'bg-[#C82820]'
                }`}
              />
            </div>
          )}

          <div
            className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-1 ${
              collapsed ? 'justify-center' : ''
            }`}
            title={
              collapsed
                ? `${currentUser?.operatorId ?? 'OP'} · ${currentUser?.role ?? 'Operator'}`
                : undefined
            }
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#26343A] font-mono text-[10px] font-semibold text-white">
                {initials}
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#26343A]">
                    {currentUser?.username ?? 'Apartment User'}
                  </p>
                  <p className="truncate text-[10.5px] text-[#74817B]">
                    {userTier === 'Admin' ? 'Admin / Manager' : 'Normal User'}
                  </p>
                </div>
              )}
            </div>
            {!collapsed && (
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded p-1 text-[#74817B] transition-colors hover:bg-[#E5EBE5] hover:text-[#C82820]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop rail */}
      <motion.aside
        initial={false}
        animate={{ width: sidebarCollapsed ? 68 : 236 }}
        transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
        className="hidden shrink-0 md:block"
      >
        <div className="sticky top-0 h-screen">{renderContent(false)}</div>
      </motion.aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-[#26343A]/25"
            />
            <motion.aside
              initial={{ x: -248 }}
              animate={{ x: 0 }}
              exit={{ x: -248 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 h-full w-60"
            >
              {renderContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
