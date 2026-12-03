import React from 'react';
import { NavLink } from 'react-router-dom';
import { Clock, Cpu, Droplets, Home } from 'lucide-react';
import { useApp } from '../../app/AppContext';

import type { AppSectionKey } from '../../types/domain';

export const HomeExtensionNav: React.FC = () => {
  const { equipment, scadaSystems, modConfig } = useApp();
  const blocks = Object.values(scadaSystems);
  const totalHouses = blocks.reduce(
    (sum, b) => sum + b.destinationTank.floorUsers.length,
    0
  );
  const cutoffCount = blocks.reduce(
    (sum, b) => sum + b.destinationTank.floorUsers.filter((h) => h.cutoffActive).length,
    0
  );
  const enabledValveSchedules = blocks.reduce((sum, b) => {
    const vs = b.autoControl.valveSchedules;
    if (!vs) return sum;
    return (
      sum +
      (vs.suction.enabled ? 1 : 0) +
      (vs.discharge.enabled ? 1 : 0) +
      (vs.outlet.enabled ? 1 : 0)
    );
  }, 0);

  const tabs = [
    {
      to: '/',
      label: 'Home Overview',
      meta: `${blocks.length} ${blocks.length === 1 ? 'Block' : 'Blocks'}`,
      icon: Home,
      end: true,
    },
    {
      to: '/water-usage',
      label: 'Water Usage & Limits',
      meta: cutoffCount > 0 ? `${cutoffCount} Cutoff` : `${totalHouses} ${totalHouses === 1 ? 'House' : 'Houses'}`,
      icon: Droplets,
      end: false,
      alertTone: cutoffCount > 0,
      sectionKey: 'waterUsage' as AppSectionKey,
    },
    {
      to: '/schedules',
      label: 'Scheduled Valves & WLC',
      meta: `${enabledValveSchedules} Auto`,
      icon: Clock,
      end: false,
      sectionKey: 'schedules' as AppSectionKey,
    },
    {
      to: '/equipment',
      label: 'Equipment & Nodes',
      meta: `${equipment.length}`,
      icon: Cpu,
      end: false,
      sectionKey: 'equipment' as AppSectionKey,
    },
  ].filter((t) => !('sectionKey' in t && t.sectionKey && modConfig.disabledSections[t.sectionKey]));

  return (
    <div
      role="navigation"
      aria-label="Home workspace sections"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE5DA] bg-white/95 px-2.5 py-2 shadow-[0_1px_2px_rgba(38,52,58,0.04)]"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-all ${
                  isActive
                    ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#26343A] font-semibold shadow-[inset_0_-2px_0_#4E9B2A]'
                    : 'border-transparent text-[#55625C] hover:border-[#E3E9E4] hover:bg-[#F6F8F6] hover:text-[#26343A]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      tab.alertTone
                        ? 'text-[#C82820]'
                        : isActive
                          ? 'text-[#3C7B1F]'
                          : 'text-[#74817B]'
                    }`}
                  />
                  <span>{tab.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      tab.alertTone
                        ? 'bg-[#FDECEA] text-[#A82019] border border-[#F3C4C1]'
                        : isActive
                          ? 'bg-white text-[#3C7B1F] border border-[#C8DFBD]'
                          : 'bg-[#F3F6F3] text-[#74817B]'
                    }`}
                  >
                    {tab.meta}
                  </span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </div>
  );
};
