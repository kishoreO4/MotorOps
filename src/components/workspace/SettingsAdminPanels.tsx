import React, { useState } from 'react';
import {
  Droplets,
  LayoutGrid,
  Plus,
  ShieldCheck,
  Sliders,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import type {
  AppSectionKey,
  CustomTankFlowKind,
  ModHiddenOptions,
  TankFlowPlacement,
  ValveState,
} from '../../types/domain';
import { getFrontendBoardProfile } from '../../utils/boardPins';
import { getSystemTankPlacementChoices } from '../../utils/tankPlacements';

const SECTION_DEFINITIONS: Array<{
  key: AppSectionKey;
  label: string;
  route: string;
  description: string;
}> = [
  {
    key: 'waterUsage',
    label: 'Water Usage & Limits',
    route: '/water-usage',
    description: 'Disable house consumption counters, burst alerts, and quota cutoff controls.',
  },
  {
    key: 'schedules',
    label: 'Scheduled Valves',
    route: '/schedules',
    description: 'Disable scheduled valve open/close windows and WLC timing page.',
  },
  {
    key: 'equipment',
    label: 'Equipment & Nodes',
    route: '/equipment',
    description: 'Disable asset inventory cards and controller inspection views.',
  },
  {
    key: 'pairDevice',
    label: 'Add / Pair Device',
    route: '/pair-device',
    description: 'Disable Wi-Fi hardware scanning, SoftAP pairing, and router setup tools.',
  },
  {
    key: 'energy',
    label: 'Energy Monitor',
    route: '/energy',
    description: 'Disable multi-block kWh energy cost and power factor analytics.',
  },
  {
    key: 'analytics',
    label: 'Analytics',
    route: '/analytics',
    description: 'Disable historical level, electrical, and pump flow telemetry charts.',
  },
  {
    key: 'alerts',
    label: 'Alerts',
    route: '/alerts',
    description: 'Disable alarm log browsing, acknowledgement, and resolution controls.',
  },
  {
    key: 'reports',
    label: 'Reports',
    route: '/reports',
    description: 'Disable generated CSV/summary reports and excess water notices.',
  },
];

const OPTION_DEFINITIONS: Array<{
  key: keyof ModHiddenOptions;
  label: string;
  description: string;
}> = [
  {
    key: 'configureToolbar',
    label: 'Hide Configure Button & Toolbar (Live Ops)',
    description:
      'Locks Live Operations to read-only telemetry header by hiding Configure, Add Block, and AUTO/MANUAL bar.',
  },
  {
    key: 'manualMotorControls',
    label: 'Hide Manual Motor, Flow & Valve Toggles',
    description:
      'Turns tank valves and pump schematic into display-only monitoring so operators cannot manually toggle hardware.',
  },
  {
    key: 'pumpTimingCard',
    label: 'Hide Pump Timing & Protection Card (Live Ops)',
    description:
      'Hides WLC, Cyclic, Sequential, Schedule, and V/I limit editors on the Live Operations page.',
  },
  {
    key: 'energySectionOnOps',
    label: 'Hide Energy Panel on Live Operations',
    description: 'Hides Apparent Power, Power Factor, kWh, and Runtime summary cards from Live Ops.',
  },
  {
    key: 'trendChartOnOps',
    label: 'Hide Live Trend Chart on Live Operations',
    description: 'Hides the real-time tank & motor power line chart on Live Operations.',
  },
  {
    key: 'valveSnapshotLog',
    label: 'Hide Valve Snapshot Log',
    description: 'Hides valve event history cards and CSV export at the bottom of Live Operations.',
  },
  {
    key: 'houseQuotaActions',
    label: 'Hide House Supply & Quota Action Buttons',
    description:
      'Hides resident supply switches and add/remove house buttons in the tank schematic and Home view.',
  },
  {
    key: 'routerSetupBanner',
    label: 'Hide Top Router Setup Prompt Banner',
    description: 'Suppresses the top "First time setting up? Start with Router Setup Guide" banner.',
  },
];

export const SettingsAdminPanels: React.FC<{
  tab: 'Sections' | 'Options' | 'Valves';
}> = ({ tab }) => {
  const {
    modConfig,
    updateModConfig,
    upsertModTankValve,
    removeModTankValve,
    setCustomValveState,
    scadaSystems,
    pushToast,
  } = useApp();

  const blocks = Object.values(scadaSystems);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [valveSystemId, setValveSystemId] = useState(blocks[0]?.systemId ?? '');
  const [valveKind, setValveKind] = useState<CustomTankFlowKind>('VALVE_AND_FLOW');
  const [valvePlacement, setValvePlacement] = useState<TankFlowPlacement>('SOURCE_INLET');
  const [valveTag, setValveTag] = useState('');
  const [valveLabel, setValveLabel] = useState('');
  const [valveFlowRate, setValveFlowRate] = useState('15');
  const [valveState, setValveStateDraft] = useState<ValveState>('OPEN');
  const [valvePin, setValvePin] = useState('');
  const [savingTankValve, setSavingTankValve] = useState(false);

  const activeValveSystem = blocks.find((b) => b.systemId === valveSystemId) ?? blocks[0];
  const activeValveSystemId = activeValveSystem?.systemId ?? '';
  const valvePlacementOptions = getSystemTankPlacementChoices(activeValveSystem);

  const runAction = async (busy: string, fn: () => Promise<unknown>) => {
    setBusyKey(busy);
    try {
      await fn();
    } catch (err) {
      pushToast({
        title: 'Settings Update Failed',
        description: err instanceof Error ? err.message : 'Could not update workspace settings.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddTankValve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeValveSystemId || !valveLabel.trim()) return;
    setSavingTankValve(true);
    try {
      await upsertModTankValve(activeValveSystemId, {
        tag: valveTag.trim() || undefined,
        label: valveLabel.trim(),
        kind: valveKind,
        placement: valvePlacement,
        state: valveState,
        flowRateLpm: Number(valveFlowRate) || 0,
        pin: valvePin || undefined,
      });
      setValveTag('');
      setValveLabel('');
      setValvePin('');
    } catch (err) {
      pushToast({
        title: 'Add Valve / Flow Failed',
        description: err instanceof Error ? err.message : 'Could not add tank valve or flow line.',
        variant: 'error',
      });
    } finally {
      setSavingTankValve(false);
    }
  };

  if (tab === 'Sections') {
    return (
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <LayoutGrid className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">Workspace Sections (Enable / Disable)</h2>
          </div>
          <Badge tone="neutral">
            {Object.values(modConfig.disabledSections).filter(Boolean).length} Disabled
          </Badge>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {SECTION_DEFINITIONS.map((sec) => {
            const isDisabled = Boolean(modConfig.disabledSections[sec.key]);
            return (
              <div
                key={sec.key}
                className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
                  isDisabled
                    ? 'border-[#F3C4C1] bg-[#FDECEA]/50'
                    : 'border-[#DCE5DA] bg-[#FAFBF9]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#1E2B30]">{sec.label}</span>
                    <Badge tone={isDisabled ? 'red' : 'green'}>
                      {isDisabled ? 'Disabled' : 'Active'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-[#55625C]">{sec.description}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#74817B]">{sec.route}</p>
                </div>
                <Button
                  size="sm"
                  variant={isDisabled ? 'primary' : 'warning'}
                  disabled={busyKey === `sec:${sec.key}`}
                  onClick={() =>
                    void runAction(`sec:${sec.key}`, () =>
                      updateModConfig({
                        disabledSections: {
                          [sec.key]: !modConfig.disabledSections[sec.key],
                        } as Record<AppSectionKey, boolean>,
                      })
                    )
                  }
                >
                  {isDisabled ? 'Enable' : 'Disable'}
                </Button>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  if (tab === 'Options') {
    return (
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">Hide App Options &amp; Controls</h2>
          </div>
          <Badge tone="neutral">
            {Object.values(modConfig.hiddenOptions).filter(Boolean).length} Hidden
          </Badge>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {OPTION_DEFINITIONS.map((opt) => {
            const hidden = Boolean(modConfig.hiddenOptions[opt.key]);
            return (
              <div
                key={opt.key}
                className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
                  hidden
                    ? 'border-[#EDC8B6] bg-[#FCEFE8]/50'
                    : 'border-[#DCE5DA] bg-[#FAFBF9]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#1E2B30]">{opt.label}</span>
                    <Badge tone={hidden ? 'orange' : 'green'}>
                      {hidden ? 'Hidden' : 'Visible'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-[#55625C]">{opt.description}</p>
                </div>
                <Button
                  size="sm"
                  variant={hidden ? 'warning' : 'secondary'}
                  disabled={busyKey === `opt:${opt.key}`}
                  onClick={() =>
                    void runAction(`opt:${opt.key}`, () =>
                      updateModConfig({
                        hiddenOptions: {
                          [opt.key]: !modConfig.hiddenOptions[opt.key],
                        } as Partial<ModHiddenOptions>,
                      })
                    )
                  }
                  title={hidden ? 'Click to show option again' : 'Click to hide option'}
                >
                  {hidden ? 'Hidden' : 'Hide'}
                </Button>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-3.5">
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">Add Tank Valve / Flow Line</h2>
          </div>
          <Badge tone="neutral">Live Schematic Sync</Badge>
        </div>

        {blocks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
            Create a Block first before adding valves or flow lines to a tank.
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleAddTankValve(e)}
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-6"
          >
            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Block / Tank System
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={activeValveSystemId}
                onChange={(e) => setValveSystemId(e.target.value)}
              >
                {blocks.map((b) => (
                  <option key={b.systemId} value={b.systemId}>
                    {b.blockCode} · {b.sourceTank.tag} / {b.destinationTank.tag}
                  </option>
                ))}
              </Select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Tank Placement
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={valvePlacement}
                onChange={(e) => setValvePlacement(e.target.value as TankFlowPlacement)}
              >
                {valvePlacementOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Element Type
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={valveKind}
                onChange={(e) => setValveKind(e.target.value as CustomTankFlowKind)}
              >
                <option value="VALVE_AND_FLOW">Motorized Valve + Flow Line</option>
                <option value="VALVE">Control Valve Only</option>
                <option value="FLOW_LINE">Flow Pipe / Sensor Line</option>
              </Select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Label / Name *
              </label>
              <input
                type="text"
                required
                value={valveLabel}
                onChange={(e) => setValveLabel(e.target.value)}
                placeholder="e.g. Borewell Fill or Flush Drain"
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-1">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Tag (Optional)
              </label>
              <input
                type="text"
                value={valveTag}
                onChange={(e) => setValveTag(e.target.value)}
                placeholder="Auto (VLV-104)"
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-1">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Flow (L/m)
              </label>
              <input
                type="number"
                min={0}
                max={500}
                step={0.5}
                value={valveFlowRate}
                onChange={(e) => setValveFlowRate(e.target.value)}
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-1">
              <label className="block text-[10.5px] font-medium text-[#55625C]">
                Initial State
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={valveState}
                onChange={(e) => setValveStateDraft(e.target.value as ValveState)}
              >
                <option value="OPEN">OPEN</option>
                <option value="BLOCKED">CLOSED</option>
              </Select>
            </div>

            <div className="flex items-end gap-2 sm:col-span-1">
              <div className="flex-1 min-w-0">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  GPIO Pin
                </label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  value={valvePin}
                  onChange={(e) => setValvePin(e.target.value)}
                >
                  <option value="">None</option>
                  {getFrontendBoardProfile(
                    Object.values(modConfig.espModules).find(
                      (m) => m.systemId === activeValveSystemId
                    )?.boardType
                  )
                    .pins.filter((p) => !p.isReserved && p.supportsOutput)
                    .map((p) => (
                      <option key={p.canonicalPin} value={p.pin}>
                        {p.pin}
                      </option>
                    ))}
                </Select>
              </div>
            </div>

            <div className="sm:col-span-6 flex justify-end pt-1">
              <Button type="submit" size="sm" variant="primary" disabled={savingTankValve}>
                <Plus className="h-3.5 w-3.5" />
                {savingTankValve ? 'Adding…' : 'Add Valve / Flow to Tank'}
              </Button>
            </div>
          </form>
        )}
      </section>

      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">
              Added Tank Valves &amp; Flow Lines (
              {blocks.reduce((sum, b) => sum + (b.customValves?.length ?? 0), 0)})
            </h2>
          </div>
          <span className="text-[11px] text-[#55625C]">
            Displayed directly on the tank SCADA schematic in Live Operations
          </span>
        </div>

        {blocks.every((b) => (b.customValves?.length ?? 0) === 0) ? (
          <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
            No custom valves or flow lines added yet. Use the form above to add valves/flow onto any tank.
          </div>
        ) : (
          <div className="space-y-2.5">
            {blocks.flatMap((blk) =>
              (blk.customValves ?? []).map((item) => {
                const isOpen = item.state === 'OPEN';
                const placementLabel =
                  getSystemTankPlacementChoices(blk).find((p) => p.value === item.placement)?.label ??
                  item.placement;
                const kindLabel =
                  item.kind === 'FLOW_LINE'
                    ? 'Flow Line'
                    : item.kind === 'VALVE'
                      ? 'Valve'
                      : 'Valve + Flow';
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{blk.blockCode}</Badge>
                      <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono font-bold text-[#1E2B30]">
                        {item.tag}
                      </span>
                      <span className="font-semibold text-[#1E2B30]">{item.label}</span>
                      <Badge tone="neutral">{kindLabel}</Badge>
                      <span className="text-[11px] text-[#55625C]">{placementLabel}</span>
                      <Badge tone={isOpen ? 'green' : 'red'} dot>
                        {isOpen ? 'OPEN' : 'CLOSED'}
                      </Badge>
                      <span className="font-mono text-[11px] text-[#2D6E15]">
                        {isOpen ? `${item.flowRateLpm.toFixed(1)} L/m` : '0.0 L/m'}
                      </span>
                      {item.pin && (
                        <span className="rounded bg-[#EAF4E4] px-1.5 py-0.5 font-mono text-[10px] text-[#2D6E15]">
                          {item.pin}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant={isOpen ? 'warning' : 'primary'}
                        onClick={() =>
                          setCustomValveState(
                            blk.systemId,
                            item.id,
                            isOpen ? 'BLOCKED' : 'OPEN'
                          )
                        }
                      >
                        {isOpen ? (
                          <>
                            <ToggleRight className="h-3.5 w-3.5" />
                            Close
                          </>
                        ) : (
                          <>
                            <ToggleLeft className="h-3.5 w-3.5" />
                            Open
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyKey === `delv:${item.id}`}
                        onClick={() =>
                          void runAction(`delv:${item.id}`, () =>
                            removeModTankValve(blk.systemId, item.id)
                          )
                        }
                        title="Remove from tank"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
};
