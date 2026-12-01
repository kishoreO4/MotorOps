import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  Building2,
  Clock,
  Cpu,
  Download,
  Droplets,
  Gauge,
  History,
  Plus,
  Power,
  RotateCcw,
  ShieldCheck,
  Sliders,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Zap,
} from 'lucide-react';
import { useApp, type ValveRole } from '../app/AppContext';
import { TelemetryChart } from '../components/charts/TelemetryChart';
import { WaterSystemDiagram } from '../components/tanks/WaterSystemDiagram';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { AddBlockModal, AddHouseModal } from '../components/workspace/BlockHouseModals';

export const LiveOperationsPage: React.FC = () => {
  const {
    scadaSystems,
    setSelectedSystemId,
    activeScadaSystem,
    trendHistory,
    deleteBlock,
    removeHouse,
    setValveState,
    setPumpState,
    setOperatingMode,
    setFlowDirection,
    updateAutoControl,
    resetDemoLevels,
    valveLogs,
    clearValveLogs,
    alarms,
    settings,
    updateSettings,
    pushToast,
  } = useApp();

  const [pendingValveRole, setPendingValveRole] = useState<ValveRole | null>(null);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [addHouseOpen, setAddHouseOpen] = useState(false);
  const [valveLogFilter, setValveLogFilter] = useState<'ALL' | 'VLV-101' | 'VLV-102' | 'VLV-103'>(
    'ALL'
  );

  const filteredValveLogs = useMemo(
    () =>
      valveLogFilter === 'ALL'
        ? valveLogs
        : valveLogs.filter((entry) => entry.valveTag === valveLogFilter),
    [valveLogFilter, valveLogs]
  );

  const systemList = Object.values(scadaSystems);

  if (!activeScadaSystem) {
    return (
      <div className="space-y-5">
        <PageHeader
          eyebrow="Dual-Tank SCADA"
          title="Live Operations"
          subtitle="Interactive valves, motor relay, tank levels, and ESP32 timing sync."
          right={
            <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add Block
            </Button>
          }
        />

        <div className="rounded-xl border border-dashed border-[#C8DFBD] bg-white px-6 py-12 text-center shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <Building2 className="mx-auto h-8 w-8 text-[#4E9B2A]" />
          <h2 className="mt-3 text-sm font-bold text-[#1E2B30]">No Blocks Configured Yet</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#66756F]">
            All demo blocks, houses, and floors have been removed. Add a block to start configuring
            dual tanks, valves, motor controls, and houses.
          </p>
          <div className="mt-4 flex justify-center">
            <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add First Block
            </Button>
          </div>
        </div>

        <AddBlockModal open={addBlockOpen} onClose={() => setAddBlockOpen(false)} />
      </div>
    );
  }

  const exportValveLogCsv = () => {
    const header =
      'Timestamp,Operator,System,Valve,Action,SourceTankPct,DestTankPct,VoltageV,CurrentA,PowerKw,PowerFactor,PumpState,Mode,VLV101,VLV102,VLV103';
    const rows = filteredValveLogs.map((l) =>
      [
        l.timestamp,
        l.operatorId,
        l.systemId,
        `${l.valveTag} (${l.valveLabel})`,
        l.action,
        l.snapshot.sourceLevelPct.toFixed(1),
        l.snapshot.destLevelPct.toFixed(1),
        l.snapshot.voltageV,
        l.snapshot.currentA.toFixed(1),
        l.snapshot.powerKw.toFixed(2),
        l.snapshot.powerFactor.toFixed(2),
        l.snapshot.pumpState,
        l.snapshot.operatingMode,
        l.snapshot.suctionValve,
        l.snapshot.dischargeValve,
        l.snapshot.outletValve,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motorops-valve-snapshots.csv`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      title: 'Valve Snapshot Log Exported',
      description: `Exported ${filteredValveLogs.length} valve event rows to CSV.`,
      variant: 'success',
    });
  };

  const isPumpRunning = activeScadaSystem.pumpState === 'RUNNING';
  const relatedAlarms = alarms.filter(
    (a) =>
      a.status === 'Active' &&
      (a.equipmentId === activeScadaSystem.systemId ||
        a.equipmentId === activeScadaSystem.controllerTag)
  );

  const getValveStateForRole = (role: ValveRole) =>
    role === 'suction'
      ? activeScadaSystem.suctionValveState
      : role === 'discharge'
        ? activeScadaSystem.dischargeValveState
        : activeScadaSystem.outletValveState;

  const getValveTagForRole = (role: ValveRole) =>
    role === 'suction'
      ? 'VLV-101 (Suction)'
      : role === 'discharge'
        ? 'VLV-102 (Transfer)'
        : 'VLV-103 (Outlet)';

  const handleValveToggle = (role: ValveRole) => {
    const current = getValveStateForRole(role);
    const next = current === 'OPEN' ? 'BLOCKED' : 'OPEN';
    if (settings.confirmValveToggle) {
      setPendingValveRole(role);
    } else {
      setValveState(activeScadaSystem.systemId, role, next);
    }
  };

  const confirmValveChange = () => {
    if (!pendingValveRole) return;
    const current = getValveStateForRole(pendingValveRole);
    setValveState(
      activeScadaSystem.systemId,
      pendingValveRole,
      current === 'OPEN' ? 'BLOCKED' : 'OPEN'
    );
    setPendingValveRole(null);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${activeScadaSystem.blockCode} · Dual-Tank SCADA`}
        title="Live Operations"
        subtitle="Interactive valves, motor relay, tank levels, and ESP32 timing sync."
        infoTitle="UI Valves ↔ IRL Relay & EEPROM"
        infoText="Hover or click valves and pump motor directly on the schematic. UI valves combine with WLC/Cyclic/Schedule timers to drive the IRL relay and save to ESP32 EEPROM."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={activeScadaSystem.irlRelayState === 'ON' ? 'green' : 'neutral'} dot>
              IRL Relay: {activeScadaSystem.irlRelayState}
            </Badge>
            <Badge tone={activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? 'green' : 'neutral'}>
              {activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? 'Live HW' : activeScadaSystem.blockCode}
            </Badge>
          </div>
        }
      />

      {/* Block Selector Strip with Add / Remove Controls */}
      <div className="rounded-xl border border-[#DCE5DA] bg-gradient-to-b from-white to-[#F8FBF7] p-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1E2B30]">
            <Building2 className="h-4 w-4 text-[#4E9B2A]" />
            <span>
              Configured Blocks ({systemList.length} {systemList.length === 1 ? 'Block' : 'Blocks'} · {systemList.length * 2} Tanks)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAddHouseOpen(true)}>
              <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Add House
            </Button>
            <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add Block
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {systemList.map((sys) => {
            const active = sys.systemId === activeScadaSystem.systemId;
            return (
              <div
                key={sys.systemId}
                onClick={() => setSelectedSystemId(sys.systemId)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedSystemId(sys.systemId);
                  }
                }}
                className={`group cursor-pointer rounded-md border p-3 text-left transition-all duration-150 ${
                  active
                    ? 'border-[#4E9B2A] bg-[#EAF4E4]/85 shadow-[inset_3px_0_0_#4E9B2A,0_1px_3px_rgba(78,155,42,0.12)]'
                    : 'border-[#E3E9E4] bg-[#FAFBF9] hover:border-[#4E9B2A]/60 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-semibold text-[#26343A]">
                    {sys.blockCode}
                  </span>
                  <div className="flex items-center gap-1">
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                        sys.pumpState === 'RUNNING'
                          ? 'bg-[#EAF4E4] text-[#3C7B1F]'
                          : 'bg-[#F1F4F1] text-[#74817B]'
                      }`}
                    >
                      {sys.pumpState === 'RUNNING' ? 'RUN' : 'IDLE'}
                    </span>
                    <button
                      type="button"
                      title={`Remove ${sys.blockCode}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteBlock(sys.systemId);
                      }}
                      className="rounded p-0.5 text-[#74817B] hover:bg-[#FDECEA] hover:text-[#C82820]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 space-y-1.5">
                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-[#55625C]">
                      <span>{sys.sourceTank.tag}</span>
                      <span className="font-semibold text-[#26343A]">
                        {sys.sourceTank.levelPercent.toFixed(0)}%
                      </span>
                    </div>
                    <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-[#DCE5DA]">
                      <div
                        className="h-full rounded-full bg-[#4E9B2A] transition-all duration-500"
                        style={{ width: `${sys.sourceTank.levelPercent}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-[#55625C]">
                      <span>{sys.destinationTank.tag}</span>
                      <span className="font-semibold text-[#26343A]">
                        {sys.destinationTank.levelPercent.toFixed(0)}%
                      </span>
                    </div>
                    <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-[#DCE5DA]">
                      <div
                        className="h-full rounded-full bg-[#26343A] transition-all duration-500"
                        style={{ width: `${sys.destinationTank.levelPercent}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Operations Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#DCE5DA] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] px-2.5 py-1.5">
            <span className="font-mono text-xs font-bold text-[#26343A]">
              {activeScadaSystem.blockCode}
            </span>
          </div>

          <div>
            <div className="inline-flex rounded-md border border-[#D7E0D8] bg-[#F4F7F4] p-0.5">
              {(['AUTO', 'MANUAL'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setOperatingMode(activeScadaSystem.systemId, mode)}
                  className={`cursor-pointer rounded px-3 py-1 font-mono text-[11px] font-semibold transition-all ${
                    activeScadaSystem.operatingMode === mode
                      ? mode === 'AUTO'
                        ? 'bg-[#4E9B2A] text-white shadow-xs'
                        : 'bg-[#D1602D] text-white shadow-xs'
                      : 'text-[#68756F] hover:text-[#26343A]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <Badge tone={relatedAlarms.length > 0 ? 'orange' : 'green'} dot>
            {relatedAlarms.length > 0
              ? `${relatedAlarms.length} Active Alert`
              : 'All Systems Nominal'}
          </Badge>
        </div>

        {/* Polished Direct Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Sleek Pill Switch for Confirm Valve Click */}
          <button
            type="button"
            role="switch"
            aria-checked={settings.confirmValveToggle}
            onClick={() => updateSettings({ confirmValveToggle: !settings.confirmValveToggle })}
            className={`inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              settings.confirmValveToggle
                ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2B5A16]'
                : 'border-[#D7E0D8] bg-[#FAFBF9] text-[#55625C] hover:bg-white'
            }`}
          >
            <span
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                settings.confirmValveToggle ? 'bg-[#4E9B2A]' : 'bg-[#C4CFC7]'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                  settings.confirmValveToggle ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
            <span>Confirm Valve Click</span>
          </button>

          <Button
            size="sm"
            variant={isPumpRunning ? 'danger' : 'primary'}
            onClick={() =>
              setPumpState(
                activeScadaSystem.systemId,
                isPumpRunning ? 'STOPPED' : 'RUNNING'
              )
            }
          >
            <Power className="h-3.5 w-3.5" />
            {isPumpRunning ? 'Stop Motor' : 'Start Motor'}
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setFlowDirection(
                activeScadaSystem.systemId,
                activeScadaSystem.flowDirection === 'FORWARD' ? 'REVERSE' : 'FORWARD'
              )
            }
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-[#D1602D]" />
            Flow: {activeScadaSystem.flowDirection}
          </Button>

          <Button
            size="sm"
            variant={activeScadaSystem.dischargeValveState === 'OPEN' ? 'secondary' : 'warning'}
            onClick={() => handleValveToggle('discharge')}
          >
            {activeScadaSystem.dischargeValveState === 'OPEN' ? (
              <ToggleRight className="h-3.5 w-3.5 text-[#4E9B2A]" />
            ) : (
              <ToggleLeft className="h-3.5 w-3.5 text-[#C82820]" />
            )}
            VLV-102: {activeScadaSystem.dischargeValveState}
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => resetDemoLevels(activeScadaSystem.systemId)}
            title="Clear tank levels and electrical counters to zero"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Zero Readings
          </Button>
        </div>
      </div>

      {/* Polished Motor Electrical Parameters & Water Level Cells */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#4E9B2A] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Line Voltage
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#EAF4E4]">
              <Zap className="h-4 w-4 text-[#4E9B2A]" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.supplyVoltageVolts}{' '}
            <span className="text-xs font-medium text-[#74817B]">V AC</span>
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px]">
            <span className="text-[#3C7B1F] font-medium">
              {activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? '3-Phase Live' : 'Awaiting HW'}
            </span>
            <span className="rounded bg-[#F5F8E1] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#5B6910]">
              {activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? 'LIVE' : '0 V'}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#D1602D] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Motor Current
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#FCEFE8]">
              <Activity className="h-4 w-4 text-[#D1602D]" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.motorCurrentAmps.toFixed(1)}{' '}
            <span className="text-xs font-medium text-[#74817B]">A</span>
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px]">
            <span className="font-medium text-[#B04B20]">
              Drive: {activeScadaSystem.motorState}
            </span>
            <span className="rounded bg-[#FCEFE8] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#B04B20]">
              CT SENSOR
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#4E9B2A] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Active Power
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#EAF4E4]">
              <Gauge className="h-4 w-4 text-[#4E9B2A]" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.motorPowerKw.toFixed(2)}{' '}
            <span className="text-xs font-medium text-[#74817B]">kW</span>
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px]">
            <span className="text-[#55625C]">Rated 7.5 kW</span>
            <span className="rounded bg-[#EAF4E4] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#3C7B1F]">
              PF {activeScadaSystem.powerFactor.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#C82820] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Water Levels
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#FDECEA]">
              <Droplets className="h-4 w-4 text-[#C82820]" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.sourceTank.levelPercent.toFixed(1)}%{' '}
            <span className="text-sm font-normal text-[#74817B]">/</span>{' '}
            {activeScadaSystem.destinationTank.levelPercent.toFixed(1)}%
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px]">
            <span className="text-[#55625C]">
              {activeScadaSystem.sourceTank.tag} · {activeScadaSystem.destinationTank.tag}
            </span>
            <span className="rounded bg-[#FDECEA] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#A82019]">
              25kL / 20kL
            </span>
          </div>
        </div>
      </div>

      {/* Centerpiece Large-Scale Interactive SCADA Engineering Diagram */}
      <WaterSystemDiagram
        system={activeScadaSystem}
        reducedMotionOverride={settings.reducedMotionOverride}
        onToggleValve={handleValveToggle}
        onTogglePump={(nextState) => setPumpState(activeScadaSystem.systemId, nextState)}
        onToggleDirection={(nextDir) => setFlowDirection(activeScadaSystem.systemId, nextDir)}
        onAddHouse={() => setAddHouseOpen(true)}
        onRemoveHouse={(houseId) => void removeHouse(activeScadaSystem.systemId, houseId)}
      />

      {/* Block Energy Monitoring Section */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#4E9B2A]" />
            <h2 className="gsv-heading">
              Energy — {activeScadaSystem.blockCode} Block
            </h2>
            <InfoTip
              title="Block Energy Tracking"
              content="Live power factor, cumulative kWh consumption, and today's pump runtime."
            />
          </div>
          <Link
            to="/energy"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
          >
            All 5 Blocks Energy <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-md border border-[#DCE5DA] border-t-2 border-t-[#26343A] bg-[#FAFBF9] p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
              Apparent Power
            </p>
            <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#26343A]">
              {(activeScadaSystem.energy?.apparentPowerKva ?? 0).toFixed(2)}{' '}
              <span className="text-xs font-normal text-[#74817B]">kVA</span>
            </p>
          </div>
          <div className="rounded-md border border-[#DCE5DA] border-t-2 border-t-[#4E9B2A] bg-[#FAFBF9] p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
              Power Factor
            </p>
            <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#26343A]">
              {activeScadaSystem.powerFactor.toFixed(2)}{' '}
              <span className="text-xs font-normal text-[#74817B]">PF</span>
            </p>
          </div>
          <div className="rounded-md border border-[#C8DFBD] border-t-2 border-t-[#4E9B2A] bg-[#EAF4E4]/60 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#3C7B1F]">
              Today&apos;s Energy
            </p>
            <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#26343A]">
              {(activeScadaSystem.energy?.dailyEnergyKwh ?? 0).toFixed(2)}{' '}
              <span className="text-xs font-normal text-[#55625C]">kWh</span>
            </p>
          </div>
          <div className="rounded-md border border-[#DCE5DA] border-t-2 border-t-[#4E9B2A] bg-[#FAFBF9] p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
              Monthly Energy
            </p>
            <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#26343A]">
              {(activeScadaSystem.energy?.monthlyEnergyKwh ?? 0).toFixed(1)}{' '}
              <span className="text-xs font-normal text-[#74817B]">kWh</span>
            </p>
          </div>
          <div className="rounded-md border border-[#F0CFC0] border-t-2 border-t-[#D1602D] bg-[#FCEFE8]/50 p-3">
            <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#B04B20]">
              <Clock className="h-3 w-3" />
              Runtime Today
            </p>
            <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#D1602D]">
              {(activeScadaSystem.energy?.runtimeHoursToday ?? 0).toFixed(2)}{' '}
              <span className="text-xs font-normal text-[#B04B20]">hrs</span>
            </p>
          </div>
        </div>
      </section>

      {/* Lower Row: Live Trend Chart + Automatic Control Logic & Sensor Health */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Trend Chart */}
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 lg:col-span-7">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="gsv-heading">
                Live Tank Levels &amp; Power Trend
              </h2>
              <InfoTip
                title="Live Telemetry Chart"
                content="Plots Ground Tank (%), Roof Tank (%), and Motor Active Power (kW) on every tick."
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="flex items-center gap-1.5 text-[#26343A]">
                <span className="h-2 w-2 rounded-full bg-[#26343A]" />
                {activeScadaSystem.sourceTank.tag} (%)
              </span>
              <span className="flex items-center gap-1.5 text-[#4E9B2A]">
                <span className="h-2 w-2 rounded-full bg-[#4E9B2A]" />
                {activeScadaSystem.destinationTank.tag} (%)
              </span>
              <span className="flex items-center gap-1.5 text-[#D1602D]">
                <span className="h-2 w-2 rounded-full bg-[#D1602D]" />
                Power (kW)
              </span>
            </div>
          </div>

          <TelemetryChart
            data={trendHistory as unknown as Record<string, string | number>[]}
            xKey="time"
            yDomain={[0, 100]}
            height={220}
            series={[
              {
                key: 'sourceLevel',
                label: activeScadaSystem.sourceTank.tag,
                color: '#26343A',
                unit: '%',
              },
              {
                key: 'destinationLevel',
                label: activeScadaSystem.destinationTank.tag,
                color: '#4E9B2A',
                unit: '%',
              },
              {
                key: 'motorPowerKw',
                label: 'Motor Power',
                color: '#D1602D',
                unit: 'kW',
              },
            ]}
          />
        </section>

        {/* Automatic Motor Control + Combined Timing Modes & IRL Relay Sync */}
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 lg:col-span-5 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#4E9B2A]" />
              <h2 className="gsv-heading">
                Timing &amp; IRL Relay
              </h2>
              <InfoTip
                title="Combined Timing Engine"
                content="Combines UI valves (VLV-101/102/103) with WLC level cutoffs, Cyclic run/rest timers, or Daily Schedules to drive the ESP32 motor relay and EEPROM."
              />
            </div>
            <Badge
              tone={activeScadaSystem.irlRelayState === 'ON' ? 'green' : 'red'}
              dot
            >
              IRL Relay: {activeScadaSystem.irlRelayState}
            </Badge>
          </div>

          {/* Timing Mode Selector (WLC / CYCLIC / SCHEDULE / MANUAL) */}
          <div className="grid grid-cols-4 gap-1.5 rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-1">
            {(
              [
                { id: 'WLC', label: 'WLC Auto' },
                { id: 'CYCLIC', label: 'Cyclic' },
                { id: 'SCHEDULE', label: 'Schedule' },
                { id: 'MANUAL', label: 'Manual' },
              ] as const
            ).map((m) => {
              const active = (activeScadaSystem.autoControl.timingMode ?? 'WLC') === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      timingMode: m.id,
                      cyclePhase: activeScadaSystem.pumpState === 'RUNNING' ? 'RUN' : 'REST',
                      cycleRemainingSec: activeScadaSystem.autoControl.cyclicRunSec,
                      lastAutoAction:
                        m.id === 'WLC'
                          ? `WLC Auto monitoring active (${activeScadaSystem.autoControl.destLowStartPct}%–${activeScadaSystem.autoControl.destHighStopPct}%)`
                          : m.id === 'CYCLIC'
                            ? `Cyclic timer engaged (${activeScadaSystem.autoControl.cyclicRunSec}s Run / ${activeScadaSystem.autoControl.cyclicRestSec}s Rest)`
                            : m.id === 'SCHEDULE'
                              ? `Daily schedule monitoring (${activeScadaSystem.autoControl.scheduleOnTime}–${activeScadaSystem.autoControl.scheduleOffTime})`
                              : 'Manual operator control enabled',
                    })
                  }
                  className={`rounded px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? m.id === 'MANUAL'
                        ? 'bg-[#D1602D] text-white shadow-xs'
                        : 'bg-[#4E9B2A] text-white shadow-xs'
                      : 'text-[#55625C] hover:text-[#26343A]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] px-3 py-2 text-xs">
            <div className="min-w-0">
              <p className="text-[10.5px] font-medium text-[#74817B]">Active Control Status</p>
              <p className="truncate font-medium text-[#26343A]">
                {activeScadaSystem.autoControl.lastAutoAction}
              </p>
            </div>
            {activeScadaSystem.autoControl.timingMode === 'CYCLIC' && (
              <span className="shrink-0 rounded bg-[#EAF4E4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#3C7B1F]">
                {activeScadaSystem.autoControl.cyclePhase} ·{' '}
                {activeScadaSystem.autoControl.cycleRemainingSec}s
              </span>
            )}
          </div>

          {/* Combined Timing Parameters */}
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="block text-[10.5px] text-[#74817B]">WLC Start (≤%)</label>
              <input
                type="number"
                min={10}
                max={60}
                value={activeScadaSystem.autoControl.destLowStartPct}
                onChange={(e) =>
                  updateAutoControl(activeScadaSystem.systemId, {
                    destLowStartPct: Number(e.target.value) || 35,
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10.5px] text-[#74817B]">WLC Stop (≥%)</label>
              <input
                type="number"
                min={50}
                max={95}
                value={activeScadaSystem.autoControl.destHighStopPct}
                onChange={(e) =>
                  updateAutoControl(activeScadaSystem.systemId, {
                    destHighStopPct: Number(e.target.value) || 85,
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10.5px] text-[#74817B]">Dry Cutoff (%)</label>
              <input
                type="number"
                min={5}
                max={40}
                value={activeScadaSystem.autoControl.sourceLowCutoffPct}
                onChange={(e) =>
                  updateAutoControl(activeScadaSystem.systemId, {
                    sourceLowCutoffPct: Number(e.target.value) || 20,
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[10.5px] text-[#74817B]">Cyclic Run / Rest (sec)</label>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="number"
                  min={4}
                  max={3600}
                  value={activeScadaSystem.autoControl.cyclicRunSec}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      cyclicRunSec: Math.max(4, Number(e.target.value) || 24),
                    })
                  }
                  className="h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  aria-label="Cyclic Run Seconds"
                />
                <span className="text-[#74817B]">/</span>
                <input
                  type="number"
                  min={4}
                  max={3600}
                  value={activeScadaSystem.autoControl.cyclicRestSec}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      cyclicRestSec: Math.max(4, Number(e.target.value) || 16),
                    })
                  }
                  className="h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  aria-label="Cyclic Rest Seconds"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10.5px] text-[#74817B]">Daily Schedule (ON – OFF)</label>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="time"
                  value={activeScadaSystem.autoControl.scheduleOnTime}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      scheduleOnTime: e.target.value,
                    })
                  }
                  className="h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-1.5 font-mono text-[11px] text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  aria-label="Schedule Start Time"
                />
                <input
                  type="time"
                  value={activeScadaSystem.autoControl.scheduleOffTime}
                  onChange={(e) =>
                    updateAutoControl(activeScadaSystem.systemId, {
                      scheduleOffTime: e.target.value,
                    })
                  }
                  className="h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-1.5 font-mono text-[11px] text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  aria-label="Schedule Stop Time"
                />
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded border border-[#EEF2EE] bg-[#FAFBF9] px-2.5 py-1.5 text-[11px] text-[#55625C]">
            <input
              type="checkbox"
              checked={activeScadaSystem.autoControl.combineWlcWithTimers}
              onChange={(e) =>
                updateAutoControl(activeScadaSystem.systemId, {
                  combineWlcWithTimers: e.target.checked,
                })
              }
              className="accent-[#4E9B2A]"
            />
            Combine WLC Tank Safety Cutoff with Cyclic &amp; Schedule Timers
          </label>

          {/* Controller & ESP32 EEPROM Persistence + UI Valve → IRL Relay Status */}
          <div className="border-t border-[#EEF2EE] pt-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#74817B]">
                <Cpu className="h-3.5 w-3.5 text-[#4E9B2A]" />
                {activeScadaSystem.controllerTag} · IRL Pump Relay
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-[#3C7B1F]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {activeScadaSystem.irlRelayState === 'ON' ? 'Energized (D10 LOW)' : 'Off (D10 HIGH)'}
              </span>
            </div>

            {/* ESP32 Non-Volatile EEPROM Sync Status */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E3E9E4] bg-[#FAFBF9] px-2.5 py-1.5 text-[11px]">
              <span className="font-medium text-[#55625C]">
                ESP32 EEPROM Persistence (v{activeScadaSystem.eepromSync?.configVersion ?? 1})
              </span>
              <Badge
                tone={
                  activeScadaSystem.eepromSync?.status === 'SYNCED_EEPROM'
                    ? 'green'
                    : 'orange'
                }
                dot
              >
                {activeScadaSystem.eepromSync?.status === 'SYNCED_EEPROM'
                  ? `Saved in Flash${activeScadaSystem.eepromSync.lastSavedAt ? ` · ${activeScadaSystem.eepromSync.lastSavedAt}` : ''}`
                  : activeScadaSystem.eepromSync?.status === 'PENDING_ESP_ACK'
                    ? 'Writing to ESP EEPROM…'
                    : 'Queued for ESP32 EEPROM'}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {(['suction', 'discharge', 'outlet'] as const).map((role) => {
                  const state = getValveStateForRole(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => handleValveToggle(role)}
                      className={`min-w-[116px] cursor-pointer rounded border px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                        state === 'OPEN'
                          ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#3C7B1F] hover:bg-[#DCEFD2]'
                          : 'border-[#F3C4C1] bg-[#FDECEA] text-[#A82019] hover:bg-[#FADBD8]'
                      }`}
                    >
                      {getValveTagForRole(role).split(' ')[0]}: {state}
                    </button>
                  );
                })}
              </div>
              <Link
                to="/schedules"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4E9B2A] hover:underline"
              >
                <Clock className="h-3 w-3" />
                Scheduled Valves →
              </Link>
            </div>
          </div>
        </section>
      </div>

      {/* Valve Operations & Full Telemetry Snapshot Log */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white">
        <div className="gsv-section-head flex flex-wrap items-center justify-between gap-3 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#4E9B2A]" />
            <h2 className="gsv-heading">
              Valve Snapshot Log
            </h2>
            <InfoTip
              title="Valve Event Snapshots"
              content="Records tank levels, voltage, current, power, pump state, and all valve states at the exact moment a valve is toggled."
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
              {(['ALL', 'VLV-101', 'VLV-102', 'VLV-103'] as const).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setValveLogFilter(tag)}
                  className={`rounded px-2 py-1 font-mono text-[10.5px] font-medium transition-colors ${
                    valveLogFilter === tag
                      ? 'bg-white text-[#26343A] shadow-xs'
                      : 'text-[#74817B] hover:text-[#26343A]'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>

            <Button
              size="sm"
              variant="secondary"
              onClick={exportValveLogCsv}
              disabled={filteredValveLogs.length === 0}
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={clearValveLogs}
              disabled={valveLogs.length === 0}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[10.5px] font-semibold uppercase tracking-wider text-[#74817B]">
                <th className="px-3.5 py-2.5 whitespace-nowrap">Time / Operator</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Valve Action</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Tank Levels (TK-101 / 102)</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Voltage</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Current</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Power (PF)</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Pump / Mode</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">All Valves Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE]">
              {filteredValveLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-[#74817B]">
                    No valve events recorded yet. Click any valve on the SCADA diagram above to
                    capture an open/close snapshot.
                  </td>
                </tr>
              ) : (
                filteredValveLogs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#FAFBF9]">
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <p className="font-mono font-semibold tabular-nums text-[#26343A]">
                        {entry.timestamp}
                      </p>
                      <p className="font-mono text-[10px] text-[#74817B]">{entry.operatorId}</p>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#26343A]">
                          {entry.valveTag}
                        </span>
                        <Badge tone={entry.action === 'OPENED' ? 'green' : 'red'} dot>
                          {entry.action}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-[#74817B]">
                        {entry.valveLabel} ({entry.previousState} → {entry.nextState})
                      </p>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-[#26343A] whitespace-nowrap">
                      {entry.snapshot.sourceLevelPct.toFixed(1)}%{' '}
                      <span className="text-[#74817B]">/</span>{' '}
                      {entry.snapshot.destLevelPct.toFixed(1)}%
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-[#26343A] whitespace-nowrap">
                      {entry.snapshot.voltageV} V
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-[#B04B20] whitespace-nowrap">
                      {entry.snapshot.currentA.toFixed(1)} A
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-[#26343A] whitespace-nowrap">
                      {entry.snapshot.powerKw.toFixed(2)} kW{' '}
                      <span className="text-[10px] text-[#74817B]">
                        ({entry.snapshot.powerFactor.toFixed(2)})
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          entry.snapshot.pumpState === 'RUNNING'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#D1602D]'
                        }`}
                      >
                        {entry.snapshot.pumpState}
                      </span>{' '}
                      <span className="font-mono text-[10.5px] text-[#74817B]">
                        · {entry.snapshot.operatingMode}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[10.5px] whitespace-nowrap">
                      <span
                        className={
                          entry.snapshot.suctionValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        101:{entry.snapshot.suctionValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>{' '}
                      ·{' '}
                      <span
                        className={
                          entry.snapshot.dischargeValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        102:{entry.snapshot.dischargeValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>{' '}
                      ·{' '}
                      <span
                        className={
                          entry.snapshot.outletValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        103:{entry.snapshot.outletValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Optional Confirmation Modal for Valve State Change */}
      <Modal
        open={Boolean(pendingValveRole)}
        onClose={() => setPendingValveRole(null)}
        title={
          pendingValveRole
            ? `Confirm Valve Operation — ${getValveTagForRole(pendingValveRole)}`
            : 'Confirm Valve Operation'
        }
        subtitle={`${activeScadaSystem.systemId} · Interlock Control`}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPendingValveRole(null)}>
              Cancel
            </Button>
            <Button
              variant={
                pendingValveRole && getValveStateForRole(pendingValveRole) === 'OPEN'
                  ? 'danger'
                  : 'primary'
              }
              size="sm"
              onClick={confirmValveChange}
            >
              {pendingValveRole && getValveStateForRole(pendingValveRole) === 'OPEN'
                ? 'Confirm Close Valve'
                : 'Confirm Open Valve'}
            </Button>
          </>
        }
      >
        {pendingValveRole && (
          <p className="text-xs leading-relaxed text-[#55625C]">
            Toggling{' '}
            <strong className="text-[#26343A]">{getValveTagForRole(pendingValveRole)}</strong> will{' '}
            {getValveStateForRole(pendingValveRole) === 'OPEN'
              ? 'close and block fluid flow through that pipe segment immediately.'
              : 'open the valve and restore fluid flow when operating conditions are met.'}
          </p>
        )}
      </Modal>

      <AddBlockModal open={addBlockOpen} onClose={() => setAddBlockOpen(false)} />
      <AddHouseModal
        open={addHouseOpen}
        onClose={() => setAddHouseOpen(false)}
        defaultSystemId={activeScadaSystem.systemId}
      />
    </div>
  );
};
