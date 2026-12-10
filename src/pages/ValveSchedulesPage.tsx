import React from 'react';
import { Clock, ShieldCheck, Timer } from 'lucide-react';
import { useApp, type ValveRole } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import type { TimingMode, ValveSchedulesConfig } from '../types/domain';

export const ValveSchedulesPage: React.FC = () => {
  const {
    scadaSystems,
    selectedSystemId,
    setSelectedSystemId,
    activeScadaSystem,
    updateAutoControl,
    setValveState,
    userTier,
  } = useApp();

  const blocks = Object.values(scadaSystems);
  if (!activeScadaSystem) {
    return (
      <div className="space-y-5">
        <PageHeader
          eyebrow="Home · Schedules"
          title="Scheduled Valves & WLC"
          subtitle="Automatic valve open/close windows and pump timing modes."
        />
        <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-white px-4 py-6 text-center text-xs text-[#74817B]">
          No blocks added yet. Add a block from Home or Live Operations to configure valve
          schedules.
        </div>
      </div>
    );
  }

  const auto = activeScadaSystem.autoControl;
  const schedules: ValveSchedulesConfig = auto.valveSchedules ?? {
    suction: { enabled: false, openTime: '05:30', closeTime: '22:30', label: 'VLV-101 · Suction Line' },
    discharge: { enabled: false, openTime: '05:30', closeTime: '22:30', label: 'VLV-102 · Roof Transfer' },
    outlet: { enabled: false, openTime: '05:00', closeTime: '23:00', label: 'VLV-103 · House Supply' },
  };

  const updateSingleValveRule = (
    role: ValveRole,
    patch: Partial<ValveSchedulesConfig['suction']>
  ) => {
    const updated: ValveSchedulesConfig = {
      ...schedules,
      [role]: { ...schedules[role], ...patch },
    };
    updateAutoControl(activeScadaSystem.systemId, { valveSchedules: updated });
  };

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow="Home · Schedules"
        title="Schedules & Timers"
        subtitle="Automatic valve open/close windows and pump timing modes."
        infoTitle="Schedules & Access Rules"
        infoText="Valve schedules (VLV-101, VLV-102, VLV-103) and pump timing settings persist automatically. Normal User changes to Admin-configured settings trigger an override alert."
        right={
          <Badge tone={userTier === 'Admin' ? 'green' : 'neutral'}>
            <ShieldCheck className="mr-1 h-3 w-3" />
            {userTier}
          </Badge>
        }
      />

      {/* Block Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#A5C998] bg-gradient-to-r from-[#C5DFBC] via-[#D4E9CC] to-[#E2F0DC] p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {blocks.map((blk) => (
            <button
              key={blk.systemId}
              type="button"
              onClick={() => setSelectedSystemId(blk.systemId)}
              className={`rounded-md border px-3 py-1 text-xs font-semibold transition-colors ${
                blk.systemId === selectedSystemId
                  ? 'border-[#3F8220] bg-[#4E9B2A] text-white shadow-xs'
                  : 'border-[#B5D3AA] bg-white/80 text-[#26343A] hover:bg-white'
              }`}
            >
              {blk.blockCode}
            </button>
          ))}
        </div>
      </div>

      {/* Scheduled Valve Control Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {(
          [
            {
              role: 'suction' as ValveRole,
              tag: 'VLV-101',
              title: 'Suction',
              subtitle: `${activeScadaSystem.sourceTank.tag} → Pump`,
              state: activeScadaSystem.suctionValveState,
            },
            {
              role: 'discharge' as ValveRole,
              tag: 'VLV-102',
              title: 'Transfer',
              subtitle: `Pump → ${activeScadaSystem.destinationTank.tag}`,
              state: activeScadaSystem.dischargeValveState,
            },
            {
              role: 'outlet' as ValveRole,
              tag: 'VLV-103',
              title: 'Outlet',
              subtitle: `${activeScadaSystem.destinationTank.tag} → Houses`,
              state: activeScadaSystem.outletValveState,
            },
          ] as const
        ).map(({ role, tag, title, subtitle, state }) => {
          const rule = schedules[role];
          return (
            <section
              key={role}
              className="flex flex-col justify-between overflow-hidden rounded-lg border border-[#A5C998] bg-[#EDF5EA] shadow-[0_1px_3px_rgba(38,52,58,0.06)]"
            >
              <div>
                <div className="flex items-center justify-between gap-2 border-b border-[#98BF8B] bg-gradient-to-r from-[#BCDAAF] via-[#CCE4C2] to-[#DCECD4] px-4 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#10240C]">
                        {tag} · {title}
                      </span>
                      <Badge tone={state === 'OPEN' ? 'green' : 'red'} dot>
                        {state}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-[#2C4726]">{subtitle}</p>
                  </div>
                </div>

                <div className="space-y-3 p-4">
                  <label className="flex cursor-pointer items-center justify-between rounded-md border border-[#C6DEC0] bg-white/85 px-3 py-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E2B30]">
                      <Clock className="h-3.5 w-3.5 text-[#3C7B1F]" />
                      Scheduled Control
                    </span>
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) =>
                        updateSingleValveRule(role, { enabled: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#4E9B2A]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block text-[11px] font-medium text-[#3F5347]">
                      <span>Open Time</span>
                      <input
                        type="time"
                        value={rule.openTime}
                        onChange={(e) =>
                          updateSingleValveRule(role, { openTime: e.target.value })
                        }
                        className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#3F5347]">
                      <span>Close Time</span>
                      <input
                        type="time"
                        value={rule.closeTime}
                        onChange={(e) =>
                          updateSingleValveRule(role, { closeTime: e.target.value })
                        }
                        className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#C8DFBD] bg-gradient-to-r from-[#DCECD4] to-[#E8F3E3] px-4 py-2.5">
                <span className="text-[11px] font-medium text-[#2C4726]">
                  {rule.enabled ? `Auto ${rule.openTime}–${rule.closeTime}` : 'Manual / Auto Level'}
                </span>
                <Button
                  size="sm"
                  variant={state === 'OPEN' ? 'danger' : 'primary'}
                  onClick={() =>
                    setValveState(
                      activeScadaSystem.systemId,
                      role,
                      state === 'OPEN' ? 'BLOCKED' : 'OPEN'
                    )
                  }
                >
                  {state === 'OPEN' ? 'Close Now' : 'Open Now'}
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      {/* Combined WLC + Cyclic + Pump Schedule Control */}
      <section className="overflow-hidden rounded-lg border border-[#A5C998] bg-[#EDF5EA] shadow-[0_1px_3px_rgba(38,52,58,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#98BF8B] bg-gradient-to-r from-[#BCDAAF] via-[#CCE4C2] to-[#DCECD4] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-[#1E4F0E]" />
            <div>
              <h2 className="gsv-heading">
                {activeScadaSystem.blockCode} · Pump Timing &amp; Auto Level
              </h2>
              <p className="text-[11px] font-medium text-[#2C4726]">{auto.lastAutoAction}</p>
            </div>
          </div>
          <Badge tone={activeScadaSystem.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
            {activeScadaSystem.pumpState}
          </Badge>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#2C4726]">
              Timing Mode
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'WLC', label: 'Auto Level' },
                  { id: 'CYCLIC', label: 'Cyclic' },
                  { id: 'SEQUENTIAL', label: 'Sequential' },
                  { id: 'SCHEDULE', label: 'Schedule' },
                  { id: 'MANUAL', label: 'Manual' },
                ] as { id: TimingMode; label: string }[]
              ).map((m) => (
                <Button
                  key={m.id}
                  size="sm"
                  variant={auto.timingMode === m.id ? 'primary' : 'secondary'}
                  onClick={() =>
                    updateAutoControl(activeScadaSystem.systemId, { timingMode: m.id })
                  }
                >
                  {m.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="grid grid-cols-3 gap-2">
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Start ≤%</span>
                <input
                  type="number"
                  min={10}
                  max={80}
                  value={auto.destLowStartPct}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      destLowStartPct: Number(e.target.value) || 35,
                    })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Stop ≥%</span>
                <input
                  type="number"
                  min={30}
                  max={98}
                  value={auto.destHighStopPct}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      destHighStopPct: Number(e.target.value) || 85,
                    })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Dry Cutoff %</span>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={auto.sourceLowCutoffPct}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      sourceLowCutoffPct: Number(e.target.value) || 20,
                    })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Cyclic Run (s)</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={auto.cyclicRunSec}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      cyclicRunSec: Number(e.target.value) || 24,
                    })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Cyclic Rest (s)</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={auto.cyclicRestSec}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      cyclicRestSec: Number(e.target.value) || 16,
                    })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Pump On</span>
                <input
                  type="time"
                  value={auto.scheduleOnTime}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, { scheduleOnTime: e.target.value })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
              <label className="text-[11px] font-medium text-[#3F5347]">
                <span>Pump Off</span>
                <input
                  type="time"
                  value={auto.scheduleOffTime}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, { scheduleOffTime: e.target.value })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#C6DEC0] bg-white px-2 text-xs text-[#26343A]"
                />
              </label>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
