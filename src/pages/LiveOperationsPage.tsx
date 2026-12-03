import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  Building2,
  Clock,
  Download,
  Droplets,
  Gauge,
  History,
  Plus,
  Power,
  RotateCcw,
  Save,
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
    updateProtectionConfig,
    userTier,
    resetDemoLevels,
    valveLogs,
    clearValveLogs,
    alarms,
    settings,
    updateSettings,
    modConfig,
    pushToast,
  } = useApp();

  const hidden = modConfig.hiddenOptions;
  const [pendingValveRole, setPendingValveRole] = useState<ValveRole | null>(null);
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [addHouseOpen, setAddHouseOpen] = useState(false);
  const [showConfigure, setShowConfigure] = useState(false);
  const [valveLogFilter, setValveLogFilter] = useState<'ALL' | 'VLV-101' | 'VLV-102' | 'VLV-103'>(
    'ALL'
  );
  const [controlFormError, setControlFormError] = useState('');
  const [controlDraft, setControlDraft] = useState<{
    systemId: string;
    destLowStartPct: string;
    destHighStopPct: string;
    sourceLowCutoffPct: string;
    cyclicRunSec: string;
    cyclicRestSec: string;
    scheduleOnTime: string;
    scheduleOffTime: string;
    combineWlcWithTimers: boolean;
    voltageLower: string;
    voltageUpper: string;
    currentUpper: string;
    dirty: boolean;
  } | null>(null);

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
          subtitle="Interactive valves, motor relay, tank levels, and schedule control."
          right={
            <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add Block
            </Button>
          }
        />

        <div className="rounded-xl border border-dashed border-[#C8DFBD] bg-white px-4 py-6 text-center shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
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

  const draftValues =
    controlDraft && controlDraft.systemId === activeScadaSystem.systemId
      ? controlDraft
      : {
          systemId: activeScadaSystem.systemId,
          destLowStartPct: String(activeScadaSystem.autoControl.destLowStartPct),
          destHighStopPct: String(activeScadaSystem.autoControl.destHighStopPct),
          sourceLowCutoffPct: String(activeScadaSystem.autoControl.sourceLowCutoffPct),
          cyclicRunSec: String(activeScadaSystem.autoControl.cyclicRunSec),
          cyclicRestSec: String(activeScadaSystem.autoControl.cyclicRestSec),
          scheduleOnTime: activeScadaSystem.autoControl.scheduleOnTime,
          scheduleOffTime: activeScadaSystem.autoControl.scheduleOffTime,
          combineWlcWithTimers: activeScadaSystem.autoControl.combineWlcWithTimers,
          voltageLower: String(activeScadaSystem.hardware?.protection.voltageLower ?? 180),
          voltageUpper: String(activeScadaSystem.hardware?.protection.voltageUpper ?? 250),
          currentUpper: String(activeScadaSystem.hardware?.protection.currentUpper ?? 15),
          dirty: false,
        };

  const handleSaveControlDraft = (e: React.FormEvent) => {
    e.preventDefault();
    setControlFormError('');
    const startPct = Number(draftValues.destLowStartPct);
    const stopPct = Number(draftValues.destHighStopPct);
    const dryPct = Number(draftValues.sourceLowCutoffPct);
    const runSec = Number(draftValues.cyclicRunSec);
    const restSec = Number(draftValues.cyclicRestSec);
    const vLow = Number(draftValues.voltageLower);
    const vHigh = Number(draftValues.voltageUpper);
    const iMax = Number(draftValues.currentUpper);

    if (
      !Number.isFinite(startPct) ||
      !Number.isFinite(stopPct) ||
      !Number.isFinite(dryPct) ||
      startPct < 5 ||
      stopPct > 98 ||
      startPct >= stopPct
    ) {
      setControlFormError('WLC Start (%) must be lower than WLC Stop (%) within 5–98%.');
      return;
    }
    if (dryPct < 0 || dryPct > 60) {
      setControlFormError('Dry Cutoff (%) must be between 0% and 60%.');
      return;
    }
    if (!Number.isFinite(runSec) || !Number.isFinite(restSec) || runSec < 4 || restSec < 4) {
      setControlFormError('Cyclic Run and Rest timers must be at least 4 seconds.');
      return;
    }
    if (
      userTier === 'Admin' &&
      (!Number.isFinite(vLow) || !Number.isFinite(vHigh) || vLow <= 0 || vLow >= vHigh)
    ) {
      setControlFormError('Voltage Low (V) must be positive and below Voltage High (V).');
      return;
    }
    if (userTier === 'Admin' && (!Number.isFinite(iMax) || iMax <= 0)) {
      setControlFormError('I Max (A) must be greater than 0.');
      return;
    }

    updateAutoControl(activeScadaSystem.systemId, {
      destLowStartPct: Math.round(startPct),
      destHighStopPct: Math.round(stopPct),
      sourceLowCutoffPct: Math.round(dryPct),
      cyclicRunSec: Math.round(runSec),
      cyclicRestSec: Math.round(restSec),
      scheduleOnTime: draftValues.scheduleOnTime || '06:00',
      scheduleOffTime: draftValues.scheduleOffTime || '22:00',
      combineWlcWithTimers: draftValues.combineWlcWithTimers,
    });

    if (userTier === 'Admin') {
      updateProtectionConfig(activeScadaSystem.systemId, {
        voltageLower: Math.round(vLow),
        voltageUpper: Math.round(vHigh),
        currentUpper: Number(iMax.toFixed(1)),
      });
    }

    setControlDraft((prev) => (prev ? { ...prev, dirty: false } : null));
  };

  const handleResetControlDraft = () => {
    setControlFormError('');
    setControlDraft({
      systemId: activeScadaSystem.systemId,
      destLowStartPct: String(activeScadaSystem.autoControl.destLowStartPct),
      destHighStopPct: String(activeScadaSystem.autoControl.destHighStopPct),
      sourceLowCutoffPct: String(activeScadaSystem.autoControl.sourceLowCutoffPct),
      cyclicRunSec: String(activeScadaSystem.autoControl.cyclicRunSec),
      cyclicRestSec: String(activeScadaSystem.autoControl.cyclicRestSec),
      scheduleOnTime: activeScadaSystem.autoControl.scheduleOnTime,
      scheduleOffTime: activeScadaSystem.autoControl.scheduleOffTime,
      combineWlcWithTimers: activeScadaSystem.autoControl.combineWlcWithTimers,
      voltageLower: String(activeScadaSystem.hardware?.protection.voltageLower ?? 180),
      voltageUpper: String(activeScadaSystem.hardware?.protection.voltageUpper ?? 250),
      currentUpper: String(activeScadaSystem.hardware?.protection.currentUpper ?? 15),
      dirty: false,
    });
  };

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow={`${activeScadaSystem.blockCode} · Dual-Tank SCADA`}
        title="Live Operations"
        subtitle="Interactive valves, motor control, tank levels, and schedules."
        infoTitle="Interactive Valves & Motor Control"
        infoText="Hover or click valves (VLV-101, VLV-102, VLV-103) and the pump motor on the schematic to toggle flow or switch operating modes."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={activeScadaSystem.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
              Pump: {activeScadaSystem.pumpState}
            </Badge>
            {activeScadaSystem.dataSource === 'LIVE_HARDWARE' && (
              <Badge tone="green">Live Hardware</Badge>
            )}
            {!hidden.configureToolbar && (
              <Button
                size="sm"
                variant="secondary"
                aria-expanded={showConfigure}
                onClick={() => setShowConfigure((prev) => !prev)}
                className={showConfigure ? '!border-[#C8DFBD] !bg-[#EAF4E4] !text-[#21570E]' : ''}
              >
                <Sliders className="h-3.5 w-3.5 text-[#3A841E]" />
                Configure
              </Button>
            )}
          </div>
        }
      />

      {showConfigure && !hidden.configureToolbar && (
        <>
          {/* Block Selector Strip with Add / Remove Controls */}
          <div className="overflow-hidden rounded-lg border border-[#B7D6AA] bg-white shadow-[0_2px_6px_rgba(38,52,58,0.05)]">
        <div className="gsv-section-head flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">
              Configured Blocks ({systemList.length} {systemList.length === 1 ? 'Block' : 'Blocks'} · {systemList.length * 2} Tanks)
            </h2>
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
        <div className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-3 lg:grid-cols-5">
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

          {!hidden.manualMotorControls && (
            <>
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
            </>
          )}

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
        </>
      )}

      {/* Polished Motor Electrical Parameters & Water Level Cells */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-4">
        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#4E9B2A] bg-white p-3 sm:px-4 sm:py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Line Voltage
            </span>
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md bg-[#EAF4E4]">
              <Zap className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#4E9B2A]" />
            </span>
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.supplyVoltageVolts}{' '}
            <span className="text-[11px] sm:text-xs font-medium text-[#74817B]">V AC</span>
          </p>
          <div className="mt-1 text-[10.5px] font-medium text-[#3C7B1F]">
            {activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? '3-Phase Live' : '3-Phase'}
          </div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#D1602D] bg-white p-3 sm:px-4 sm:py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Motor Current
            </span>
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md bg-[#FCEFE8]">
              <Activity className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#D1602D]" />
            </span>
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.motorCurrentAmps.toFixed(1)}{' '}
            <span className="text-[11px] sm:text-xs font-medium text-[#74817B]">A</span>
          </p>
          <div className="mt-1 text-[10.5px] font-medium text-[#B04B20]">
            Drive: {activeScadaSystem.motorState}
          </div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#4E9B2A] bg-white p-3 sm:px-4 sm:py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Active Power
            </span>
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md bg-[#EAF4E4]">
              <Gauge className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#4E9B2A]" />
            </span>
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.motorPowerKw.toFixed(2)}{' '}
            <span className="text-[11px] sm:text-xs font-medium text-[#74817B]">kW</span>
          </p>
          <div className="mt-1 text-[10.5px] text-[#55625C]">Active Load</div>
        </div>

        <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#C82820] bg-white p-3 sm:px-4 sm:py-3.5 shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
              Water Levels
            </span>
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md bg-[#FDECEA]">
              <Droplets className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#C82820]" />
            </span>
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold tabular-nums text-[#26343A]">
            {activeScadaSystem.sourceTank.levelPercent.toFixed(1)}%{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">/</span>{' '}
            {activeScadaSystem.destinationTank.levelPercent.toFixed(1)}%
          </p>
          <div className="mt-1 truncate text-[10.5px] text-[#55625C]">
            {activeScadaSystem.sourceTank.tag} · {activeScadaSystem.destinationTank.tag}
          </div>
        </div>
      </div>

      {/* Centerpiece Large-Scale Interactive SCADA Engineering Diagram */}
      <WaterSystemDiagram
        system={activeScadaSystem}
        reducedMotionOverride={settings.reducedMotionOverride}
        readOnlyControls={hidden.manualMotorControls}
        onToggleValve={handleValveToggle}
        onTogglePump={(nextState) => setPumpState(activeScadaSystem.systemId, nextState)}
        onToggleDirection={(nextDir) => setFlowDirection(activeScadaSystem.systemId, nextDir)}
        onAddHouse={!hidden.houseQuotaActions ? () => setAddHouseOpen(true) : undefined}
        onRemoveHouse={
          !hidden.houseQuotaActions
            ? (houseId) => void removeHouse(activeScadaSystem.systemId, houseId)
            : undefined
        }
      />

      {/* Block Energy Monitoring Section */}
      {!hidden.energySectionOnOps && (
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
      )}

      {/* Lower Row: Live Trend Chart + Automatic Control Logic & Sensor Health */}
      {(!hidden.trendChartOnOps || !hidden.pumpTimingCard) && (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Trend Chart */}
        {!hidden.trendChartOnOps && (
        <section
          className={`rounded-lg border border-[#D4E2CF] bg-white p-4 ${
            hidden.pumpTimingCard ? 'lg:col-span-12' : 'lg:col-span-7'
          }`}
        >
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
        )}

        {/* Automatic Motor Control + Combined Timing Modes */}
        {!hidden.pumpTimingCard && (
        <section
          className={`rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5 ${
            hidden.trendChartOnOps ? 'lg:col-span-12' : 'lg:col-span-5'
          }`}
        >
          <div className="gsv-section-head -mx-4 -mt-4 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">
                Pump Timing &amp; Control
              </h2>
              <InfoTip
                title="Combined Timing Engine"
                content="Combines valve states (VLV-101/102/103) with WLC level cutoffs, Cyclic run/rest timers, or Daily Schedules."
              />
            </div>
            <Badge
              tone={activeScadaSystem.pumpState === 'RUNNING' ? 'green' : 'neutral'}
              dot
            >
              {activeScadaSystem.operatingMode}
            </Badge>
          </div>

          {/* Timing Mode Selector (WLC / CYCLIC / SEQUENTIAL / SCHEDULE / MANUAL) */}
          <div className="grid grid-cols-3 gap-1.5 rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-1 sm:grid-cols-5">
            {(
              [
                { id: 'WLC', label: 'WLC Auto' },
                { id: 'CYCLIC', label: 'Cyclic' },
                { id: 'SEQUENTIAL', label: 'Sequential' },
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
                            : m.id === 'SEQUENTIAL'
                              ? 'Sequential 3-relay rotation engaged'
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
          <form onSubmit={handleSaveControlDraft} className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-[10.5px] text-[#74817B]">WLC Start (≤%)</label>
                <input
                  type="number"
                  min={5}
                  max={90}
                  value={draftValues.destLowStartPct}
                  onChange={(e) =>
                    setControlDraft({
                      ...draftValues,
                      destLowStartPct: e.target.value,
                      dirty: true,
                    })
                  }
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-[#74817B]">WLC Stop (≥%)</label>
                <input
                  type="number"
                  min={10}
                  max={98}
                  value={draftValues.destHighStopPct}
                  onChange={(e) =>
                    setControlDraft({
                      ...draftValues,
                      destHighStopPct: e.target.value,
                      dirty: true,
                    })
                  }
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-[#74817B]">Dry Cutoff (%)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={draftValues.sourceLowCutoffPct}
                  onChange={(e) =>
                    setControlDraft({
                      ...draftValues,
                      sourceLowCutoffPct: e.target.value,
                      dirty: true,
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
                    value={draftValues.cyclicRunSec}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        cyclicRunSec: e.target.value,
                        dirty: true,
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
                    value={draftValues.cyclicRestSec}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        cyclicRestSec: e.target.value,
                        dirty: true,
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
                    value={draftValues.scheduleOnTime}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        scheduleOnTime: e.target.value,
                        dirty: true,
                      })
                    }
                    className="h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-1.5 font-mono text-[11px] text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                    aria-label="Schedule Start Time"
                  />
                  <input
                    type="time"
                    value={draftValues.scheduleOffTime}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        scheduleOffTime: e.target.value,
                        dirty: true,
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
                checked={draftValues.combineWlcWithTimers}
                onChange={(e) =>
                  setControlDraft({
                    ...draftValues,
                    combineWlcWithTimers: e.target.checked,
                    dirty: true,
                  })
                }
                className="accent-[#4E9B2A]"
              />
              Combine WLC Tank Safety Cutoff with Cyclic &amp; Schedule Timers
            </label>

            {/* Quick Valve Toggles & Hardware V/I Trip Limits */}
            <div className="space-y-3 border-t border-[#EEF2EE] pt-3">
              {!hidden.manualMotorControls && (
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
              )}

              {/* Hardware V/I Trip Limits & 3-Relay State */}
              <div className="space-y-2 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[#26343A]">
                    Hardware Protection &amp; Relays
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-[10px]">
                    <Badge
                      tone={
                        activeScadaSystem.hardware?.status === 'TRIP'
                          ? 'red'
                          : activeScadaSystem.hardware?.status === 'NO_INPUT'
                            ? 'orange'
                            : 'green'
                      }
                    >
                      {activeScadaSystem.hardware?.status ?? 'NORMAL'}
                    </Badge>
                    <span className="text-[#55625C]">
                      M1:{activeScadaSystem.hardware?.motorRelays.motor1On ? 'ON' : 'OFF'} · M2:
                      {activeScadaSystem.hardware?.motorRelays.motor2On ? 'ON' : 'OFF'} · M3:
                      {activeScadaSystem.hardware?.motorRelays.motor3On ? 'ON' : 'OFF'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="text-[10.5px] text-[#74817B]">
                    <span>V Low (V)</span>
                    <input
                      type="number"
                      disabled={userTier !== 'Admin'}
                      value={draftValues.voltageLower}
                      onChange={(e) =>
                        setControlDraft({
                          ...draftValues,
                          voltageLower: e.target.value,
                          dirty: true,
                        })
                      }
                      className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] disabled:opacity-60"
                    />
                  </label>
                  <label className="text-[10.5px] text-[#74817B]">
                    <span>V High (V)</span>
                    <input
                      type="number"
                      disabled={userTier !== 'Admin'}
                      value={draftValues.voltageUpper}
                      onChange={(e) =>
                        setControlDraft({
                          ...draftValues,
                          voltageUpper: e.target.value,
                          dirty: true,
                        })
                      }
                      className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] disabled:opacity-60"
                    />
                  </label>
                  <label className="text-[10.5px] text-[#74817B]">
                    <span>I Max (A)</span>
                    <input
                      type="number"
                      step="0.5"
                      disabled={userTier !== 'Admin'}
                      value={draftValues.currentUpper}
                      onChange={(e) =>
                        setControlDraft({
                          ...draftValues,
                          currentUpper: e.target.value,
                          dirty: true,
                        })
                      }
                      className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] disabled:opacity-60"
                    />
                  </label>
                </div>
              </div>
            </div>

            {controlFormError && (
              <div className="rounded border border-[#F3C4C1] bg-[#FDECEA] px-2.5 py-1.5 text-[11px] text-[#A82019]">
                {controlFormError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#74817B]">
                {draftValues.dirty ? 'Unsaved parameter changes' : 'Parameters synced'}
              </span>
              <div className="flex items-center gap-2">
                {draftValues.dirty && (
                  <Button type="button" size="sm" variant="ghost" onClick={handleResetControlDraft}>
                    Reset
                  </Button>
                )}
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!draftValues.dirty}
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Timing &amp; Limits
                </Button>
              </div>
            </div>
          </form>
        </section>
        )}
      </div>
      )}

      {/* Valve Operations & Full Telemetry Snapshot Log */}
      {!hidden.valveSnapshotLog && (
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

        <div className="bg-[#FAFBF9]/50 p-3.5 sm:p-4">
          {filteredValveLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-white px-4 py-8 text-center text-xs text-[#74817B]">
              No valve events recorded yet. Click any valve on the SCADA diagram above to capture an
              open/close snapshot.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredValveLogs.map((entry) => (
                <article
                  key={entry.id}
                  className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#D4E2CF] bg-white p-3.5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[#26343A]">
                          {entry.valveTag}
                        </span>
                        <Badge tone={entry.action === 'OPENED' ? 'green' : 'red'} dot>
                          {entry.action}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[#74817B]">
                        {entry.valveLabel} ({entry.previousState} → {entry.nextState})
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono">
                      <p className="text-[11px] font-semibold tabular-nums text-[#26343A]">
                        {entry.timestamp}
                      </p>
                      <p className="text-[10px] text-[#74817B]">{entry.operatorId}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-md border border-[#E7EFE4] bg-[#FAFBF9] p-2 font-mono text-[11px]">
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        Tanks 101/102
                      </span>
                      <span className="font-semibold tabular-nums text-[#26343A]">
                        {entry.snapshot.sourceLevelPct.toFixed(0)}% /{' '}
                        {entry.snapshot.destLevelPct.toFixed(0)}%
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        V / A
                      </span>
                      <span className="font-semibold tabular-nums text-[#26343A]">
                        {entry.snapshot.voltageV}V ·{' '}
                        <span className="text-[#B04B20]">
                          {entry.snapshot.currentA.toFixed(1)}A
                        </span>
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        Power (PF)
                      </span>
                      <span className="font-semibold tabular-nums text-[#26343A]">
                        {entry.snapshot.powerKw.toFixed(2)} kW
                      </span>
                      <span className="block text-[10px] text-[#74817B]">
                        PF {entry.snapshot.powerFactor.toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2EE] pt-2 font-mono text-[10.5px]">
                    <div>
                      <span
                        className={`font-semibold ${
                          entry.snapshot.pumpState === 'RUNNING'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#D1602D]'
                        }`}
                      >
                        {entry.snapshot.pumpState}
                      </span>
                      <span className="text-[#74817B]"> · {entry.snapshot.operatingMode}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={
                          entry.snapshot.suctionValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        101:{entry.snapshot.suctionValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>
                      <span className="text-[#B6C4BC]">·</span>
                      <span
                        className={
                          entry.snapshot.dischargeValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        102:{entry.snapshot.dischargeValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>
                      <span className="text-[#B6C4BC]">·</span>
                      <span
                        className={
                          entry.snapshot.outletValve === 'OPEN'
                            ? 'text-[#3C7B1F]'
                            : 'text-[#C82820]'
                        }
                      >
                        103:{entry.snapshot.outletValve === 'OPEN' ? 'OPEN' : 'CLS'}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
      )}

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
