import React from 'react';
import { Clock, Cpu, Lock, ShieldCheck, Timer } from 'lucide-react';
import { useApp, type ValveRole } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';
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
        <HomeExtensionNav />
        <PageHeader
          eyebrow="Home · Schedules"
          title="Scheduled Valves & WLC"
          subtitle="Automatic valve open/close windows and pump timing modes."
        />
        <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-white px-6 py-10 text-center text-xs text-[#74817B]">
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

  const eeprom = activeScadaSystem.eepromSync;

  return (
    <div className="space-y-5">
      <HomeExtensionNav />

      <PageHeader
        eyebrow="Home · Schedules"
        title="Scheduled Valves & WLC"
        subtitle="Automatic valve open/close windows and pump timing modes."
        infoTitle="ESP32 EEPROM & Role Rules"
        infoText="Valve schedules (VLV-101, VLV-102, VLV-103) and pump timing settings automatically sync to ESP32 NVS Flash so they survive power cuts. Normal User changes to Admin settings trigger an override alert."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={eeprom?.status === 'SYNCED_EEPROM' ? 'green' : 'orange'} dot>
              EEPROM v{eeprom?.configVersion ?? 1} ·{' '}
              {eeprom?.status === 'SYNCED_EEPROM' ? 'Saved' : 'Queued'}
            </Badge>
            <Badge tone={userTier === 'Admin' ? 'green' : 'neutral'}>
              <ShieldCheck className="mr-1 h-3 w-3" />
              {userTier}
            </Badge>
          </div>
        }
      />

      {/* Block Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {blocks.map((blk) => (
            <button
              key={blk.systemId}
              type="button"
              onClick={() => setSelectedSystemId(blk.systemId)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                blk.systemId === selectedSystemId
                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#26343A] font-semibold'
                  : 'border-transparent text-[#55625C] hover:bg-[#F6F8F6]'
              }`}
            >
              {blk.blockCode} Block
              {blk.systemId === 'BLK-CENTRAL' ? ' (HW Rig)' : ''}
            </button>
          ))}
        </div>

        <span className="inline-flex items-center gap-1.5 text-[11px] text-[#74817B]">
          <Lock className="h-3.5 w-3.5 text-[#4E9B2A]" />
          Last Admin Config: <strong className="text-[#26343A]">{auto.lastAdminEditor ?? 'System Manager'}</strong>
        </span>
      </div>

      {/* Scheduled Valve Control Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {(
          [
            {
              role: 'suction' as ValveRole,
              tag: 'VLV-101',
              state: activeScadaSystem.suctionValveState,
              note: 'Controls sump suction flow into pump relay interlock.',
            },
            {
              role: 'discharge' as ValveRole,
              tag: 'VLV-102',
              state: activeScadaSystem.dischargeValveState,
              note: 'Controls pressurized transfer riser from pump to roof tank.',
            },
            {
              role: 'outlet' as ValveRole,
              tag: 'VLV-103',
              state: activeScadaSystem.outletValveState,
              note: 'Controls roof distribution header supplying Houses 1–5.',
            },
          ] as const
        ).map(({ role, tag, state, note }) => {
          const rule = schedules[role];
          return (
            <section
              key={role}
              className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] bg-white p-4 shadow-[0_1px_2px_rgba(38,52,58,0.03)]"
            >
              <div>
                <div className="flex items-start justify-between gap-2 border-b border-[#EEF2EE] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#26343A]">{tag}</span>
                      <Badge tone={state === 'OPEN' ? 'green' : 'red'} dot>
                        {state}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-[#26343A]">{rule.label}</p>
                    <p className="mt-1 text-[11px] text-[#74817B]">{note}</p>
                  </div>
                </div>

                <div className="mt-3 space-y-3">
                  <label className="flex cursor-pointer items-center justify-between rounded-md border border-[#E3E9E4] bg-[#FAFBF9] px-3 py-2">
                    <span className="inline-flex items-center gap-2 text-xs font-medium text-[#26343A]">
                      <Clock className="h-3.5 w-3.5 text-[#4E9B2A]" />
                      Enable Scheduled Valve Control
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
                    <label className="block text-[11px] text-[#55625C]">
                      <span>Open Window Start</span>
                      <input
                        type="time"
                        value={rule.openTime}
                        onChange={(e) =>
                          updateSingleValveRule(role, { openTime: e.target.value })
                        }
                        className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </label>
                    <label className="block text-[11px] text-[#55625C]">
                      <span>Close Window End</span>
                      <input
                        type="time"
                        value={rule.closeTime}
                        onChange={(e) =>
                          updateSingleValveRule(role, { closeTime: e.target.value })
                        }
                        className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#EEF2EE] pt-3">
                <span className="font-mono text-[10.5px] text-[#74817B]">
                  {rule.enabled ? `Auto: ${rule.openTime}–${rule.closeTime}` : 'Manual / WLC'}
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
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-5">
        <div className="gsv-section-head -mx-5 -mt-5 flex flex-wrap items-center justify-between gap-3 rounded-t-[7px] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-[#4E9B2A]" />
            <div>
              <h2 className="gsv-heading">
                {activeScadaSystem.blockCode} Block · Combined WLC &amp; Pump Timing Engine
              </h2>
              <p className="text-[11px] text-[#5E6D66]">
                Active Control Status: {auto.lastAutoAction}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-2.5 py-1 font-mono text-[11px] text-[#26343A]">
            <Cpu className="h-3.5 w-3.5 text-[#4E9B2A]" />
            {activeScadaSystem.controllerTag} · IRL Relay {activeScadaSystem.irlRelayState}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#74817B]">
              Timing Mode
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'WLC', label: 'WLC Auto' },
                  { id: 'CYCLIC', label: 'Cyclic' },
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

          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-[#55625C]">
              <span>WLC Start ≤%</span>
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
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
            <label className="text-[11px] text-[#55625C]">
              <span>WLC Stop ≥%</span>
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
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
            <label className="text-[11px] text-[#55625C]">
              <span>Sump Dry %</span>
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
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-[#55625C]">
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
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
            <label className="text-[11px] text-[#55625C]">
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
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-[#55625C]">
              <span>Pump On</span>
              <input
                type="time"
                value={auto.scheduleOnTime}
                onChange={(e) =>
                  updateAutoControl(activeScadaSystem.systemId, { scheduleOnTime: e.target.value })
                }
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
            <label className="text-[11px] text-[#55625C]">
              <span>Pump Off</span>
              <input
                type="time"
                value={auto.scheduleOffTime}
                onChange={(e) =>
                  updateAutoControl(activeScadaSystem.systemId, { scheduleOffTime: e.target.value })
                }
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A]"
              />
            </label>
          </div>
        </div>
      </section>
    </div>
  );
};
