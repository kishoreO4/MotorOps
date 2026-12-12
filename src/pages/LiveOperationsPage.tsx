import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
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
  ShieldAlert,
  Sliders,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Zap,
} from 'lucide-react';
import { useApp, type ValveRole } from '../app/AppContext';
import { toCurrentMa } from '../utils/waterMetrics';
import { TelemetryChart } from '../components/charts/TelemetryChart';
import { WaterSystemDiagram } from '../components/tanks/WaterSystemDiagram';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import type { StageOperationMode, WlcSubMode } from '../types/domain';
import { AddBlockModal, AddHouseModal } from '../components/workspace/BlockHouseModals';
import { EspPlcPanel } from '../components/workspace/EspPlcPanel';
import { ServiceControllerPanel } from '../components/workspace/ServiceControllerPanel';

export const LiveOperationsPage: React.FC = () => {
  const {
    scadaSystems,
    setSelectedSystemId,
    activeScadaSystem,
    trendHistory,
    deleteBlock,
    removeHouse,
    setValveState,
    setCustomValveState,
    controlPlcChannel,
    setPumpState,
    resetEmergencyStop,
    setOperatingMode,
    setFlowDirection,
    updateAutoControl,
    updateProtectionConfig,
    userTier,
    zeroBlockReadings,
    runModServiceAction,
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
  const [showAllValveLogs, setShowAllValveLogs] = useState(false);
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
    wlcSubMode: WlcSubMode;
    operationMode: StageOperationMode;
    dryRunDelaySec: string;
    yieldingTimeMin: string;
    preM3DelaySec: string;
    postM3DelaySec: string;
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
          eyebrow="Pump & Tank Control"
          title="Live Operations"
          subtitle="Monitor tank levels, flow, valves, and motor timers."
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
            No blocks, houses, or floors are configured yet. Add a block to start configuring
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
        l.snapshot.currentA.toFixed(3),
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
          wlcSubMode:
            activeScadaSystem.autoControl.wlcSubMode ??
            activeScadaSystem.hardware?.wlcSubMode ??
            'ULTRASONIC',
          operationMode: activeScadaSystem.autoControl.operationMode ?? 'NORMAL',
          dryRunDelaySec: String(activeScadaSystem.autoControl.dryRunDelaySec ?? 13),
          yieldingTimeMin: String(activeScadaSystem.autoControl.yieldingTimeMin ?? 40),
          preM3DelaySec: String(activeScadaSystem.autoControl.preM3DelaySec ?? 10),
          postM3DelaySec: String(activeScadaSystem.autoControl.postM3DelaySec ?? 3),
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
    const dryDelaySec = Number(draftValues.dryRunDelaySec);
    const yieldMin = Number(draftValues.yieldingTimeMin);
    const preM3Sec = Number(draftValues.preM3DelaySec);
    const postM3Sec = Number(draftValues.postM3DelaySec);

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
    if (!Number.isFinite(dryDelaySec) || dryDelaySec < 3 || !Number.isFinite(yieldMin) || yieldMin < 1) {
      setControlFormError('Dry-run delay must be ≥ 3s and cooldown must be ≥ 1 minute.');
      return;
    }
    if (!Number.isFinite(preM3Sec) || preM3Sec < 0 || !Number.isFinite(postM3Sec) || postM3Sec < 0) {
      setControlFormError('Starter M3 pre/post delays must be 0 seconds or higher.');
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
      wlcSubMode: draftValues.wlcSubMode,
      operationMode: draftValues.operationMode,
      dryRunDelaySec: Math.round(dryDelaySec),
      yieldingTimeMin: Math.round(yieldMin),
      preM3DelaySec: Math.round(preM3Sec),
      postM3DelaySec: Math.round(postM3Sec),
      dualProbeEnabled: draftValues.operationMode === 'DUAL',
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
      wlcSubMode:
        activeScadaSystem.autoControl.wlcSubMode ??
        activeScadaSystem.hardware?.wlcSubMode ??
        'ULTRASONIC',
      operationMode: activeScadaSystem.autoControl.operationMode ?? 'NORMAL',
      dryRunDelaySec: String(activeScadaSystem.autoControl.dryRunDelaySec ?? 13),
      yieldingTimeMin: String(activeScadaSystem.autoControl.yieldingTimeMin ?? 40),
      preM3DelaySec: String(activeScadaSystem.autoControl.preM3DelaySec ?? 10),
      postM3DelaySec: String(activeScadaSystem.autoControl.postM3DelaySec ?? 3),
      dirty: false,
    });
  };

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow={`${activeScadaSystem.blockCode} · Live Control`}
        title="Live Operations"
        subtitle="Monitor tank levels, flow, valves, and motor timers."
        infoTitle="Controller Menu & Live Tank View"
        infoText="Use the controller menu, 16×2 LCD mirror, and flow diagnostics at the top to change modes or test sensors. Scroll down to view live electrical gauges, tank levels, and clickable schematic valves."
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

      {/* Controller Main Menu, 16x2 LCD, Flow Menu & Service Monitor — always first view before scrolling to the tank schematic */}
      <ServiceControllerPanel
        blocks={systemList}
        selectedSystemId={activeScadaSystem.systemId}
        onSelectSystemId={setSelectedSystemId}
        onRunAction={async (sysId, input) => {
          await runModServiceAction(sysId, input);
        }}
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
              : 'System Normal'}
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
            onClick={() => zeroBlockReadings(activeScadaSystem.systemId)}
            title="Clear tank levels and electrical counters to zero"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Counters
          </Button>
        </div>
      </div>

      {(activeScadaSystem.hardware?.lcdLine0?.toUpperCase().includes('EMERGENCY STOP') ||
        activeScadaSystem.hardware?.tripReason?.toLowerCase().includes('emergency shutdown')) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#F3C4C1] bg-[#FDECEA] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[#8F1F18]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#C82820]" />
            <span>
              <strong>Emergency Stop Active:</strong> Motors, relays, and valves are halted on{' '}
              <span className="font-mono font-semibold">{activeScadaSystem.blockCode}</span> (live
              voltage monitoring remains active).
            </span>
          </div>
          <Button
            size="sm"
            variant="danger"
            onClick={() => void resetEmergencyStop(activeScadaSystem.systemId)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Resume Standby
          </Button>
        </div>
      )}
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
            {activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? 'Single-Phase Live' : 'Single-Phase'}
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
            {toCurrentMa(activeScadaSystem.motorCurrentAmps)}{' '}
            <span className="text-[11px] sm:text-xs font-medium text-[#74817B]">mA</span>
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

      {/* Live Connected Sensor Readings Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE5DA] bg-white px-3.5 py-2.5 text-xs shadow-[0_1px_2px_rgba(38,52,58,0.03)]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[#74817B]">
              Flow Sensor:
            </span>
            <span className="font-mono font-bold tabular-nums text-[#26343A]">
              {(activeScadaSystem.hardware?.flowRateLpm ?? 0).toFixed(2)} L/m
            </span>
            <span className="font-mono text-[10.5px] text-[#55625C]">
              ({activeScadaSystem.hardware?.flowPulses ?? 0} Hz ·{' '}
              {(activeScadaSystem.hardware?.totalFlowLiters ?? 0).toFixed(1)} L total)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[#74817B]">
              Ultrasonic:
            </span>
            <span className="font-mono font-bold tabular-nums text-[#26343A]">
              {activeScadaSystem.destinationTank.levelPercent.toFixed(1)}%
            </span>
            {typeof activeScadaSystem.hardware?.ultrasonicDistanceCm === 'number' &&
              activeScadaSystem.hardware.ultrasonicDistanceCm > 0 && (
                <span className="font-mono text-[10.5px] text-[#55625C]">
                  ({activeScadaSystem.hardware.ultrasonicDistanceCm.toFixed(1)} cm)
                </span>
              )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[#74817B]">
              Dual Probe:
            </span>
            <span
              className={`font-mono font-semibold ${
                activeScadaSystem.hardware?.dualProbeOk === false
                  ? 'text-[#C82820]'
                  : 'text-[#2D6E15]'
              }`}
            >
              {activeScadaSystem.hardware?.dualProbeOk === false ? 'DRY' : 'WET'}
            </span>
          </div>
        </div>
        <Badge
          tone={activeScadaSystem.dataSource === 'LIVE_HARDWARE' ? 'green' : 'neutral'}
          dot
        >
          {activeScadaSystem.dataSource === 'LIVE_HARDWARE'
            ? 'Live Sensor Telemetry'
            : 'Awaiting Hardware'}
        </Badge>
      </div>

      {/* Centerpiece Large-Scale Interactive SCADA Engineering Diagram */}
      <WaterSystemDiagram
        system={activeScadaSystem}
        reducedMotionOverride={settings.reducedMotionOverride}
        readOnlyControls={hidden.manualMotorControls}
        onToggleValve={handleValveToggle}
        onToggleCustomValve={(valveId, nextState) =>
          setCustomValveState(activeScadaSystem.systemId, valveId, nextState)
        }
        onTogglePump={(nextState) => setPumpState(activeScadaSystem.systemId, nextState)}
        onToggleDirection={(nextDir) => setFlowDirection(activeScadaSystem.systemId, nextDir)}
        onAddHouse={!hidden.houseQuotaActions ? () => setAddHouseOpen(true) : undefined}
        onRemoveHouse={
          !hidden.houseQuotaActions
            ? (houseId) => void removeHouse(activeScadaSystem.systemId, houseId)
            : undefined
        }
      />

      {/* Interactive ESP PLC Input & Output Control */}
      <EspPlcPanel
        system={activeScadaSystem}
        disabled={hidden.manualMotorControls}
        onControlChannel={(channelId, patch) =>
          controlPlcChannel(activeScadaSystem.systemId, channelId, patch)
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
            All Blocks Energy <ArrowRight className="h-3.5 w-3.5" />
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
                title="Automatic Timer Rules"
                content="Combines valve states with auto level cutoffs, cyclic timers, or daily schedules."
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
                { id: 'WLC', label: 'Auto Level' },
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
                <label className="block text-[10.5px] text-[#74817B]">Auto Start (≤%)</label>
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
                <label className="block text-[10.5px] text-[#74817B]">Auto Stop (≥%)</label>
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
                <label className="block text-[10.5px] text-[#74817B]">Low Cutoff (%)</label>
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
              Include low/full tank safety cutoff with timers
            </label>

            {/* Stage 7 Sensor Source, Operation Stage & Dry-Run / Yielding Cooldown */}
            <div className="space-y-2.5 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-2.5">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Level / Flow Sensor</span>
                  <select
                    value={draftValues.wlcSubMode}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        wlcSubMode: e.target.value as WlcSubMode,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  >
                    <option value="ULTRASONIC">Ultrasonic</option>
                    <option value="FLOAT">Float Switch</option>
                    <option value="FLOW">Flow (YF-S201)</option>
                  </select>
                </label>
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Starter Mode</span>
                  <select
                    value={draftValues.operationMode}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        operationMode: e.target.value as StageOperationMode,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="STARTER">Staged Starter (M3)</option>
                    <option value="DUAL">Dual Tank Probe</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-4 gap-2 text-xs">
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Dry Delay (s)</span>
                  <input
                    type="number"
                    min={3}
                    max={300}
                    value={draftValues.dryRunDelaySec}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        dryRunDelaySec: e.target.value,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A]"
                  />
                </label>
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Cooldown (m)</span>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={draftValues.yieldingTimeMin}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        yieldingTimeMin: e.target.value,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A]"
                  />
                </label>
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Pre M3 (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={draftValues.preM3DelaySec}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        preM3DelaySec: e.target.value,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A]"
                  />
                </label>
                <label className="text-[10.5px] text-[#74817B]">
                  <span>Post M3 (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={draftValues.postM3DelaySec}
                    onChange={(e) =>
                      setControlDraft({
                        ...draftValues,
                        postM3DelaySec: e.target.value,
                        dirty: true,
                      })
                    }
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A]"
                  />
                </label>
              </div>
            </div>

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
                    Safety Limits &amp; Relays
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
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
                    {typeof activeScadaSystem.hardware?.flowRateLpm === 'number' && (
                      <Badge tone="neutral">
                        {activeScadaSystem.hardware.flowRateLpm.toFixed(1)} L/m
                      </Badge>
                    )}
                    {activeScadaSystem.hardware?.dryRunTripped && (
                      <Badge tone="red">DRY RUN</Badge>
                    )}
                    {activeScadaSystem.hardware?.yieldingActive && (
                      <Badge tone="orange">
                        COOLDOWN {Math.ceil((activeScadaSystem.hardware.yieldingRemainingSec ?? 0) / 60)}m
                      </Badge>
                    )}
                    {typeof activeScadaSystem.hardware?.rtcOk === 'boolean' && (
                      <Badge tone={activeScadaSystem.hardware.rtcOk ? 'green' : 'neutral'}>
                        {activeScadaSystem.hardware.rtcOk ? 'RTC OK' : 'Soft Clock'}
                      </Badge>
                    )}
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

      {/* Simple Recent Valve Activity List */}
      {!hidden.valveSnapshotLog && (
      <section className="rounded-lg border border-[#D4E2CF] bg-white">
        <div className="gsv-section-head flex flex-wrap items-center justify-between gap-3 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#4E9B2A]" />
            <h2 className="gsv-heading">
              Recent Valve Activity
            </h2>
            <Badge tone="neutral">{filteredValveLogs.length}</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'VLV-101', label: 'Suction' },
                  { id: 'VLV-102', label: 'Transfer' },
                  { id: 'VLV-103', label: 'Outlet' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setValveLogFilter(tab.id)}
                  className={`cursor-pointer rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    valveLogFilter === tab.id
                      ? 'bg-white text-[#26343A] shadow-xs'
                      : 'text-[#74817B] hover:text-[#26343A]'
                  }`}
                >
                  {tab.label}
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

        <div className="p-3 sm:p-4">
          {filteredValveLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-[#FAFBF9] px-4 py-6 text-center text-xs text-[#74817B]">
              No valve changes yet. Opening or closing a valve will appear here.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF2EE] rounded-lg border border-[#DCE5DA] bg-[#FAFBF9]/60">
              {(showAllValveLogs ? filteredValveLogs : filteredValveLogs.slice(0, 5)).map((entry) => {
                const friendlyValve =
                  entry.valveTag === 'VLV-101'
                    ? 'Suction Valve'
                    : entry.valveTag === 'VLV-102'
                      ? 'Transfer Valve'
                      : entry.valveTag === 'VLV-103'
                        ? 'Outlet Valve'
                        : entry.valveLabel;
                const isOpened = entry.action === 'OPENED';
                return (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Badge tone={isOpened ? 'green' : 'red'} dot>
                        {isOpened ? 'Opened' : 'Closed'}
                      </Badge>
                      <span className="font-semibold text-[#1E2B30]">{friendlyValve}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#74817B]">
                      <span>{entry.operatorId}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums text-[#26343A]">
                        {entry.timestamp}
                      </span>
                    </div>
                  </div>
                );
              })}
              {filteredValveLogs.length > 5 && (
                <div className="flex justify-center bg-white px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setShowAllValveLogs((v) => !v)}
                    className="cursor-pointer text-xs font-semibold text-[#3C7B1F] hover:underline"
                  >
                    {showAllValveLogs
                      ? 'Show fewer'
                      : `Show all ${filteredValveLogs.length} events`}
                  </button>
                </div>
              )}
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
