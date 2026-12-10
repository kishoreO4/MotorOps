import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, RotateCcw, ToggleLeft, ToggleRight, Wrench } from 'lucide-react';
import type { EspPlcChannel, ScadaSystemSnapshot } from '../../types/domain';
import { Badge } from '../ui/Badge';

function buildFallbackChannels(sys: ScadaSystemSnapshot): EspPlcChannel[] {
  const existing = sys.plcChannels ?? [];
  const byId = new Map(existing.map((c) => [c.id, c]));
  const baseDefaults: EspPlcChannel[] = [
    {
      id: 'PLC-IN-1',
      tag: 'DI-01',
      label: 'Sump Low Float',
      direction: 'INPUT',
      pin: 'GPIO32',
      active:
        byId.get('PLC-IN-1')?.overrideMode === 'FORCED'
          ? Boolean(byId.get('PLC-IN-1')?.active)
          : sys.sourceTank.levelPercent <= sys.autoControl.sourceLowCutoffPct,
      overrideMode: byId.get('PLC-IN-1')?.overrideMode ?? 'AUTO',
      binding: 'FLOAT_LOW',
    },
    {
      id: 'PLC-IN-2',
      tag: 'DI-02',
      label: 'Roof High Float',
      direction: 'INPUT',
      pin: 'GPIO33',
      active:
        byId.get('PLC-IN-2')?.overrideMode === 'FORCED'
          ? Boolean(byId.get('PLC-IN-2')?.active)
          : sys.destinationTank.levelPercent >= sys.autoControl.destHighStopPct,
      overrideMode: byId.get('PLC-IN-2')?.overrideMode ?? 'AUTO',
      binding: 'FLOAT_HIGH',
    },
    {
      id: 'PLC-IN-3',
      tag: 'DI-03',
      label: 'Flow Pulse Input',
      direction: 'INPUT',
      pin: 'GPIO18',
      active:
        byId.get('PLC-IN-3')?.overrideMode === 'FORCED'
          ? Boolean(byId.get('PLC-IN-3')?.active)
          : sys.pumpState === 'RUNNING' ||
            sys.destinationTank.floorUsers.some((h) => h.drawingWater && !h.cutoffActive),
      overrideMode: byId.get('PLC-IN-3')?.overrideMode ?? 'AUTO',
      binding: 'FLOW_PULSE',
    },
    {
      id: 'PLC-IN-4',
      tag: 'AI-01',
      label: 'Ultrasonic Level',
      direction: 'INPUT',
      pin: 'GPIO27/26',
      active:
        byId.get('PLC-IN-4')?.overrideMode === 'FORCED'
          ? Boolean(byId.get('PLC-IN-4')?.active)
          : sys.sourceTank.sensorStatus !== 'Fault',
      overrideMode: byId.get('PLC-IN-4')?.overrideMode ?? 'AUTO',
      binding: 'ULTRASONIC',
    },
    {
      id: 'PLC-OUT-1',
      tag: 'DO-01',
      label: 'Motor 1 Relay',
      direction: 'OUTPUT',
      pin: 'GPIO14 (D5)',
      active: sys.hardware?.motorRelays.motor1On ?? sys.pumpState === 'RUNNING',
      binding: 'MOTOR_1',
    },
    {
      id: 'PLC-OUT-2',
      tag: 'DO-02',
      label: 'Motor 2 Relay',
      direction: 'OUTPUT',
      pin: 'GPIO12 (D6)',
      active: sys.hardware?.motorRelays.motor2On ?? false,
      binding: 'MOTOR_2',
    },
    {
      id: 'PLC-OUT-3',
      tag: 'DO-03',
      label: 'Motor 3 Relay',
      direction: 'OUTPUT',
      pin: 'GPIO13 (D7)',
      active: sys.hardware?.motorRelays.motor3On ?? false,
      binding: 'MOTOR_3',
    },
    {
      id: 'PLC-OUT-4',
      tag: 'DO-04',
      label: 'Suction VLV-101',
      direction: 'OUTPUT',
      pin: 'GPIO16',
      active: sys.suctionValveState === 'OPEN',
      binding: 'VLV_101',
    },
    {
      id: 'PLC-OUT-5',
      tag: 'DO-05',
      label: 'Transfer VLV-102',
      direction: 'OUTPUT',
      pin: 'GPIO17',
      active: sys.dischargeValveState === 'OPEN',
      binding: 'VLV_102',
    },
    {
      id: 'PLC-OUT-6',
      tag: 'DO-06',
      label: 'Outlet VLV-103',
      direction: 'OUTPUT',
      pin: 'GPIO19',
      active: sys.outletValveState === 'OPEN',
      binding: 'VLV_103',
    },
  ];

  const defaults: EspPlcChannel[] = baseDefaults.map((def) => {
    const saved = byId.get(def.id);
    return saved
      ? {
          ...def,
          pin: saved.pin || def.pin,
          label: saved.label || def.label,
          activeLow: saved.activeLow,
          commandedActive: saved.commandedActive,
          reportedActive: saved.reportedActive,
          syncStatus: saved.syncStatus,
          devicePairingCode: saved.devicePairingCode,
          lastReportedAt: saved.lastReportedAt,
        }
      : def;
  });

  const customs = existing.filter((c) => !defaults.some((d) => d.id === c.id));
  return [...defaults, ...customs];
}

function getOutputSyncBadge(ch: EspPlcChannel): {
  label: string;
  tone: 'green' | 'orange' | 'neutral' | 'red';
  title: string;
} {
  if (ch.syncStatus === 'CONFIRMED') {
    return {
      label: 'Confirmed',
      tone: 'green',
      title: `Hardware confirmed ${ch.reportedActive ? 'ON' : 'OFF'}${ch.lastReportedAt ? ` at ${ch.lastReportedAt}` : ''}`,
    };
  }
  if (ch.syncStatus === 'UNSUPPORTED') {
    return {
      label: 'Unsupported FW',
      tone: 'red',
      title: 'Device firmware does not report dynamic GPIO state for this channel.',
    };
  }
  if (ch.syncStatus === 'COMMAND_QUEUED' || ch.syncStatus === 'PENDING_HARDWARE') {
    return {
      label: 'Queued',
      tone: 'orange',
      title: 'Command sent/queued — awaiting hardware telemetry confirmation.',
    };
  }
  return {
    label: 'Offline',
    tone: 'neutral',
    title: 'Controller offline — commanded state not yet confirmed by hardware.',
  };
}

interface EspPlcPanelProps {
  system: ScadaSystemSnapshot;
  disabled?: boolean;
  onControlChannel: (
    channelId: string,
    patch: { active?: boolean; overrideMode?: 'AUTO' | 'FORCED' }
  ) => Promise<void>;
}

export const EspPlcPanel: React.FC<EspPlcPanelProps> = ({
  system,
  disabled = false,
  onControlChannel,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const channels = useMemo(() => buildFallbackChannels(system), [system]);
  const inputChannels = channels.filter((c) => c.direction === 'INPUT');
  const outputChannels = channels.filter((c) => c.direction === 'OUTPUT');

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyId(key);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const renderChannelRow = (ch: EspPlcChannel) => {
    const isForcedInput = ch.direction === 'INPUT' && ch.overrideMode === 'FORCED';
    const outputSync = ch.direction === 'OUTPUT' ? getOutputSyncBadge(ch) : null;

    return (
      <div
        key={ch.id}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs ${
          ch.active
            ? 'border-[#C8DFBD] bg-[#EAF4E4]/65'
            : 'border-[#E3E9E4] bg-[#FAFBF9]'
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="shrink-0 rounded border border-[#DCE3DD] bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1E2B30]">
            {ch.tag}
          </span>
          <span className="truncate font-semibold text-[#1E2B30]">{ch.label}</span>
          <span className="rounded border border-[#E3E9E4] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#55625C]">
            {ch.pin}
          </span>
          {ch.direction === 'INPUT' && (
            <>
              <Badge tone={isForcedInput ? 'orange' : 'neutral'}>
                {isForcedInput ? 'FORCED' : 'AUTO'}
              </Badge>
              {typeof ch.reportedActive === 'boolean' ? (
                <Badge tone={ch.reportedActive ? 'green' : 'neutral'}>
                  HW: {ch.reportedActive ? 'HIGH' : 'LOW'}
                </Badge>
              ) : (
                <span className="text-[10px] text-[#74817B]">
                  {ch.syncStatus === 'UNSUPPORTED' ? 'FW Unconfirmed' : 'No HW Report'}
                </span>
              )}
            </>
          )}
          {outputSync && (
            <span title={outputSync.title}>
              <Badge tone={outputSync.tone}>{outputSync.label}</Badge>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {ch.direction === 'INPUT' && isForcedInput && (
            <button
              type="button"
              disabled={disabled || busyId === ch.id}
              onClick={() =>
                void runAction(ch.id, () => onControlChannel(ch.id, { overrideMode: 'AUTO' }))
              }
              title="Return input to AUTO sensor"
              className="inline-flex items-center gap-1 rounded border border-[#D4E2CF] bg-white px-2 py-1 text-[10.5px] font-semibold text-[#55625C] hover:border-[#4E9B2A] hover:text-[#1E2B30]"
            >
              <RotateCcw className="h-3 w-3" />
              Auto
            </button>
          )}

          <button
            type="button"
            disabled={disabled || busyId === ch.id}
            onClick={() =>
              void runAction(ch.id, () =>
                onControlChannel(ch.id, {
                  active: !ch.active,
                  ...(ch.direction === 'INPUT' ? { overrideMode: 'FORCED' } : {}),
                })
              )
            }
            title={
              ch.direction === 'OUTPUT'
                ? 'Toggle commanded output state'
                : 'Force digital input HIGH / LOW'
            }
            className={`inline-flex min-w-[68px] cursor-pointer items-center justify-center gap-1 rounded px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white transition-colors disabled:opacity-50 ${
              ch.active
                ? 'bg-[#4E9B2A] hover:bg-[#3F8021]'
                : 'bg-[#55625C] hover:bg-[#3B4641]'
            }`}
          >
            {ch.active ? (
              <>
                <ToggleRight className="h-3.5 w-3.5" />
                {ch.direction === 'INPUT' ? 'HIGH' : 'ON'}
              </>
            ) : (
              <>
                <ToggleLeft className="h-3.5 w-3.5" />
                {ch.direction === 'INPUT' ? 'LOW' : 'OFF'}
              </>
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
      <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-[#2D6E15]" />
          <h2 className="gsv-heading">
            Controller Inputs &amp; Relays — {system.blockCode}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <Badge tone="green">
            {outputChannels.filter((o) => o.active).length}/{outputChannels.length} Outputs ON
          </Badge>
          <span className="font-mono text-[#55625C]">{system.controllerTag}</span>
          <Link
            to="/mod?tab=pins"
            className="inline-flex items-center gap-1 rounded-md border border-[#C8DFBD] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#2D6E15] transition-colors hover:bg-[#EAF4E4]"
          >
            <Wrench className="h-3 w-3" />
            Configure Pins
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* ESP Digital / Analog Inputs */}
        <div className="space-y-2">
          <div className="flex items-center justify-between border-b border-[#EEF2EE] pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
              Sensor Inputs ({inputChannels.length})
            </h3>
            <span className="text-[11px] text-[#74817B]">Live readings or manual override</span>
          </div>
          <div className="space-y-1.5">{inputChannels.map(renderChannelRow)}</div>
        </div>

        {/* ESP Relay & Solenoid Outputs */}
        <div className="space-y-2">
          <div className="flex items-center justify-between border-b border-[#EEF2EE] pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
              Relays &amp; Valves ({outputChannels.length})
            </h3>
            <span className="text-[11px] text-[#74817B]">Requested &amp; device-confirmed states</span>
          </div>
          <div className="space-y-1.5">{outputChannels.map(renderChannelRow)}</div>
        </div>
      </div>
    </section>
  );
};
