import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Droplets,
  Gauge,
  Monitor,
  Play,
  Power,
  RotateCcw,
  Save,
  Sliders,
  Terminal,
  Timer,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  DisplayUnit,
  ProgramSlot,
  ScadaSystemSnapshot,
  StageNormalSubMode,
  StageOperationMode,
  TimingMode,
  WlcSubMode,
} from '../../types/domain';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

export type ServiceConsoleAction =
  | 'opMode'
  | 'normalSub'
  | 'timingMode'
  | 'wlcSub'
  | 'ultraMode'
  | 'displayUnit'
  | 'semiControl'
  | 'triggerStarter'
  | 'testFlow'
  | 'resetFlow'
  | 'toggleLcdPage'
  | 'syncRtc'
  | 'serialCmd'
  | 'factoryReset'
  | 'saveSettings';

type MainMenuSection = 'CURRENT' | 'VOLTAGE' | 'OPERATION' | 'SET_TIME' | 'DELAYS' | 'FACTORY';
type FactoryResetScope = 'KEEP_EEPROM' | 'FULL_WIPE';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

interface ServiceControllerPanelProps {
  blocks: ScadaSystemSnapshot[];
  selectedSystemId?: string;
  onSelectSystemId?: (systemId: string) => void;
  onRunAction: (
    systemId: string,
    input: {
      action: ServiceConsoleAction;
      value?: string | number | boolean;
      cmd?: string;
      payload?: Record<string, unknown>;
    }
  ) => Promise<void>;
}

function defaultPrograms(): ProgramSlot[] {
  return [
    { daysMask: 0x7f, onTime: '06:00', offTime: '07:00', relays: [true, false, false], active: false },
    { daysMask: 0x7f, onTime: '12:00', offTime: '13:00', relays: [true, false, false], active: false },
    { daysMask: 0x7f, onTime: '18:00', offTime: '19:00', relays: [true, false, false], active: false },
  ];
}

function buildFallbackLcd(sys: ScadaSystemSnapshot): { line0: string; line1: string } {
  const op = (sys.autoControl.operationMode ?? 'NORMAL').slice(0, 4);
  const mode = (sys.autoControl.timingMode ?? 'WLC').slice(0, 5);
  const v = Math.round(sys.supplyVoltageVolts);
  const pct = Math.round(sys.destinationTank.levelPercent);
  const flow = (sys.hardware?.flowRateLpm ?? 0).toFixed(1);
  if ((sys.hardware?.lcdPage ?? 0) === 1) {
    const ma = Math.round(sys.motorCurrentAmps * 1000);
    const line0 = `V:${v} ${ma}mA`.padEnd(16, ' ').slice(0, 16);
    const pW = Math.round(sys.motorPowerKw * 1000);
    const m1 = sys.hardware?.motorRelays.motor1On ? 1 : 0;
    const m2 = sys.hardware?.motorRelays.motor2On ? 1 : 0;
    const m3 = sys.hardware?.motorRelays.motor3On ? 1 : 0;
    const line1 = `P:${pW}W M:${m1}${m2}${m3}`.padEnd(16, ' ').slice(0, 16);
    return { line0, line1 };
  }
  return {
    line0: `${op}:${mode} ${v}V`.padEnd(16, ' ').slice(0, 16),
    line1: `T:${pct}% F:${flow}L`.padEnd(16, ' ').slice(0, 16),
  };
}

export const ServiceControllerPanel: React.FC<ServiceControllerPanelProps> = ({
  blocks,
  selectedSystemId: controlledSystemId,
  onSelectSystemId,
  onRunAction,
}) => {
  const [internalSystemId, setInternalSystemId] = useState<string>(blocks[0]?.systemId ?? '');
  const selectedSystemId = controlledSystemId ?? internalSystemId;
  const handleSelectSystemId = (nextId: string) => {
    setInternalSystemId(nextId);
    onSelectSystemId?.(nextId);
  };
  const [mainSection, setMainSection] = useState<MainMenuSection>('OPERATION');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [serialInput, setSerialInput] = useState('');
  const [showSerialMonitor, setShowSerialMonitor] = useState(true);
  const [factoryConfirmStep, setFactoryConfirmStep] = useState<0 | 1 | 2>(0);
  const [factoryResetScope, setFactoryResetScope] = useState<FactoryResetScope | null>(null);

  const activeSystem = useMemo(
    () => blocks.find((b) => b.systemId === selectedSystemId) ?? blocks[0] ?? null,
    [blocks, selectedSystemId]
  );

  if (!activeSystem) {
    return (
      <section className="rounded-lg border border-dashed border-[#C8DFBD] bg-white px-4 py-8 text-center text-xs text-[#74817B]">
        No blocks configured yet. Add a block first to access the Main Menu, Flow Menu, LCD Display, and Service Monitor.
      </section>
    );
  }

  return (
    <ServiceControllerPanelBody
      key={`${activeSystem.systemId}:${activeSystem.eepromSync?.configVersion ?? 1}`}
      blocks={blocks}
      activeSystem={activeSystem}
      selectedSystemId={activeSystem.systemId}
      onSelectSystemId={handleSelectSystemId}
      mainSection={mainSection}
      setMainSection={setMainSection}
      busyKey={busyKey}
      setBusyKey={setBusyKey}
      serialInput={serialInput}
      setSerialInput={setSerialInput}
      showSerialMonitor={showSerialMonitor}
      setShowSerialMonitor={setShowSerialMonitor}
      factoryConfirmStep={factoryConfirmStep}
      setFactoryConfirmStep={setFactoryConfirmStep}
      factoryResetScope={factoryResetScope}
      setFactoryResetScope={setFactoryResetScope}
      onRunAction={onRunAction}
    />
  );
};

interface ServiceControllerPanelBodyProps {
  blocks: ScadaSystemSnapshot[];
  activeSystem: ScadaSystemSnapshot;
  selectedSystemId: string;
  onSelectSystemId: (id: string) => void;
  mainSection: MainMenuSection;
  setMainSection: (next: MainMenuSection) => void;
  busyKey: string | null;
  setBusyKey: (next: string | null) => void;
  serialInput: string;
  setSerialInput: (next: string) => void;
  showSerialMonitor: boolean;
  setShowSerialMonitor: React.Dispatch<React.SetStateAction<boolean>>;
  factoryConfirmStep: 0 | 1 | 2;
  setFactoryConfirmStep: (next: 0 | 1 | 2) => void;
  factoryResetScope: FactoryResetScope | null;
  setFactoryResetScope: (next: FactoryResetScope | null) => void;
  onRunAction: ServiceControllerPanelProps['onRunAction'];
}

const ServiceControllerPanelBody: React.FC<ServiceControllerPanelBodyProps> = ({
  blocks,
  activeSystem,
  onSelectSystemId,
  mainSection,
  setMainSection,
  busyKey,
  setBusyKey,
  serialInput,
  setSerialInput,
  showSerialMonitor,
  setShowSerialMonitor,
  factoryConfirmStep,
  setFactoryConfirmStep,
  factoryResetScope,
  setFactoryResetScope,
  onRunAction,
}) => {
  const hw = activeSystem.hardware;
  const auto = activeSystem.autoControl;
  const prot = hw?.protection;

  const [currUpper, setCurrUpper] = useState(() => String(prot?.currentUpper ?? 15));
  const [currLower, setCurrLower] = useState(() => String(prot?.currentLower ?? 0));
  const [voltUpper, setVoltUpper] = useState(() => String(prot?.voltageUpper ?? 250));
  const [voltLower, setVoltLower] = useState(() => String(prot?.voltageLower ?? 180));

  const [yieldMin, setYieldMin] = useState(() => String(auto.yieldingTimeMin ?? 40));
  const [preM3Sec, setPreM3Sec] = useState(() => String(auto.preM3DelaySec ?? 10));
  const [postM3Sec, setPostM3Sec] = useState(() => String(auto.postM3DelaySec ?? 3));
  const [dryDelaySec, setDryDelaySec] = useState(() => String(auto.dryRunDelaySec ?? 13));
  const [semiSec, setSemiSec] = useState(() => String(auto.semiCountdownSec ?? 60));

  const [floatLowM, setFloatLowM] = useState(() => String(auto.floatStartLevelM ?? 0.3));
  const [floatHighM, setFloatHighM] = useState(() => String(auto.floatEndLevelM ?? 1.2));
  const [ultraDepthIn, setUltraDepthIn] = useState(() => String(auto.ultraTankDepthIn ?? 60));
  const [ultraLowPct, setUltraLowPct] = useState(() =>
    String(auto.ultraLowPct ?? auto.destLowStartPct ?? 25)
  );
  const [ultraHighPct, setUltraHighPct] = useState(() =>
    String(auto.ultraHighPct ?? auto.destHighStopPct ?? 80)
  );
  const [ultraStartIn, setUltraStartIn] = useState(() => String(auto.ultraStartLevelIn ?? 12));
  const [ultraEndIn, setUltraEndIn] = useState(() => String(auto.ultraEndLevelIn ?? 48));
  const [wlcRelays, setWlcRelays] = useState<[boolean, boolean, boolean]>(
    () => auto.wlcRelays ?? [true, true, true]
  );

  const [cyclicEn, setCyclicEn] = useState<[boolean, boolean, boolean]>(
    () => auto.cyclicEnabled ?? [true, true, true]
  );
  const [cyclicOn, setCyclicOn] = useState<[string, string, string]>(() => [
    String(auto.cyclicOnTimesSec?.[0] ?? 2),
    String(auto.cyclicOnTimesSec?.[1] ?? 2),
    String(auto.cyclicOnTimesSec?.[2] ?? 2),
  ]);
  const [cyclicOff, setCyclicOff] = useState<[string, string, string]>(() => [
    String(auto.cyclicOffTimesSec?.[0] ?? 2),
    String(auto.cyclicOffTimesSec?.[1] ?? 2),
    String(auto.cyclicOffTimesSec?.[2] ?? 2),
  ]);

  const [seqMotors, setSeqMotors] = useState<[number, number, number]>(
    () => auto.seqMotorOrder ?? [0, 1, 2]
  );
  const [seqDur, setSeqDur] = useState<[string, string, string]>(() => [
    String(auto.seqDurationsSec?.[0] ?? 5),
    String(auto.seqDurationsSec?.[1] ?? 5),
    String(auto.seqDurationsSec?.[2] ?? 5),
  ]);

  const [progIdx, setProgIdx] = useState(0);
  const [programs, setPrograms] = useState<ProgramSlot[]>(() => {
    const baseProgs = defaultPrograms();
    const savedProgs = auto.programSlots ?? [];
    return baseProgs.map((d, idx) => savedProgs[idx] ?? d);
  });

  const [rtcHour, setRtcHour] = useState(() => String(new Date().getHours()));
  const [rtcMin, setRtcMin] = useState(() => String(new Date().getMinutes()));
  const [rtcDow, setRtcDow] = useState(() => String(new Date().getDay()));

  const runAction = async (
    key: string,
    input: {
      action: ServiceConsoleAction;
      value?: string | number | boolean;
      cmd?: string;
      payload?: Record<string, unknown>;
    }
  ) => {
    setBusyKey(key);
    try {
      await onRunAction(activeSystem.systemId, input);
    } finally {
      setBusyKey(null);
    }
  };

  const fallbackLcd = buildFallbackLcd(activeSystem);
  const lcd0 = hw?.lcdLine0 || fallbackLcd.line0;
  const lcd1 = hw?.lcdLine1 || fallbackLcd.line1;
  const lcdPage = (hw?.lcdPage ?? 0) + 1;
  const logs = hw?.serviceLogs ?? [];
  const activeUnit: DisplayUnit = auto.displayUnit ?? hw?.displayUnit ?? 'PCT';

  const opMode: StageOperationMode = auto.operationMode ?? 'NORMAL';
  const subMode: StageNormalSubMode = auto.normalSubMode ?? 'SEMI';
  const isStarterOp = opMode === 'STARTER';
  const isDualOp = opMode === 'DUAL';
  const hasTimerMenu = subMode === 'TIMER' || subMode === 'TIMER_FULLY';
  const hasSensorMenu = subMode !== 'TIMER';
  const activeTimer: TimingMode =
    auto.timingMode === 'SEQUENTIAL' || auto.timingMode === 'SCHEDULE'
      ? auto.timingMode
      : 'CYCLIC';
  const rawSensor: WlcSubMode = auto.wlcSubMode ?? hw?.wlcSubMode ?? 'FLOAT';
  const activeSensor: WlcSubMode =
    rawSensor === 'FLOAT' ? 'FLOAT' : rawSensor === 'FLOW' ? 'FLOW' : 'ULTRASONIC';
  const activeUltraMode: 'INCHES' | 'DEPTH_PCT' = auto.ultraMode ?? 'INCHES';

  const opLabel = isStarterOp ? 'Starter' : isDualOp ? 'Dual' : 'Normal';
  const subLabel =
    subMode === 'SEMI'
      ? 'Semi'
      : subMode === 'TIMER'
        ? 'Timer'
        : subMode === 'TIMER_FULLY'
          ? 'Timer Fully'
          : subMode === 'SEMI_TIMER'
            ? 'Semi Timer'
            : isStarterOp
              ? 'Full'
              : 'Fully';
  const timerLabel =
    activeTimer === 'SEQUENTIAL'
      ? 'Sequential'
      : activeTimer === 'SCHEDULE'
        ? 'Program'
        : 'Cyclic';
  const sensorLabel = isDualOp
    ? subMode === 'SEMI_TIMER' && activeSensor === 'FLOAT'
      ? 'Float'
      : 'Secondary Probe'
    : activeSensor === 'FLOAT'
      ? 'Float Opt'
      : activeSensor === 'FLOW'
        ? 'Flow Sensor (YF-S201)'
        : activeUltraMode === 'DEPTH_PCT'
          ? 'Ultra Opt (Tank Depth %)'
          : 'Ultra Opt (Level in)';

  const pathParts = [opLabel, subLabel];
  if (hasTimerMenu) pathParts.push(timerLabel);
  if (hasSensorMenu) pathParts.push(sensorLabel);

  // Stage 7 WLC / Dual Motor Relay visibility rules (matches therealstage4.ino lines 1995-2040 & 1603-1684):
  const showDualMotorToggles =
    isDualOp && (subMode === 'SEMI' || subMode === 'SEMI_TIMER');
  const showWlcMotorToggles =
    !isStarterOp &&
    !isDualOp &&
    (activeSensor === 'FLOAT' ||
      activeSensor === 'FLOW' ||
      activeUltraMode === 'INCHES' ||
      subMode === 'SEMI' ||
      subMode === 'SEMI_TIMER');

  const curProg = programs[progIdx] ?? defaultPrograms()[0];
  const updateCurProg = (patch: Partial<ProgramSlot>) => {
    setPrograms((prev) => prev.map((p, i) => (i === progIdx ? { ...p, ...patch } : p)));
  };

  return (
    <div className="space-y-4">
      {/* Target Block & Hardware Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D4E2CF] bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-semibold text-[#26343A]">Target Block:</span>
          {blocks.map((blk) => (
            <button
              key={blk.systemId}
              type="button"
              onClick={() => onSelectSystemId(blk.systemId)}
              className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                blk.systemId === activeSystem.systemId
                  ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                  : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A] hover:border-[#4E9B2A]'
              }`}
            >
              {blk.blockCode}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <Badge tone={hw?.status === 'TRIP' ? 'red' : hw?.status === 'NO_INPUT' ? 'orange' : 'green'} dot>
            {hw?.status ?? 'NORMAL'}
          </Badge>
          <Badge tone={hw?.rtcOk ? 'green' : 'neutral'}>
            {hw?.rtcOk ? 'RTC OK' : 'Soft Clock'}
          </Badge>
          <Badge tone="neutral">EEPROM v{activeSystem.eepromSync?.configVersion ?? 1}</Badge>
        </div>
      </div>

      {/* Controller Main Menu (Matches Stage 7 Firmware MAIN_MENU 1:1) */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-4">
        <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">Controller Main Menu ({activeSystem.blockCode})</h2>
          </div>
          <Badge tone={activeSystem.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
            Pump: {activeSystem.pumpState} · {pathParts.join(' › ')}
          </Badge>
        </div>

        {/* 6 Top-Level Firmware Menu Items */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              { id: 'CURRENT', label: '1. Current', icon: Activity },
              { id: 'VOLTAGE', label: '2. Voltage', icon: Zap },
              { id: 'OPERATION', label: '3. Operation', icon: Sliders },
              { id: 'SET_TIME', label: '4. Set Time', icon: Clock },
              { id: 'DELAYS', label: '5. Delay Settings', icon: Timer },
              { id: 'FACTORY', label: '6. Factory Default', icon: RotateCcw },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mainSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMainSection(item.id);
                  if (item.id !== 'FACTORY') {
                    setFactoryConfirmStep(0);
                    setFactoryResetScope(null);
                  }
                }}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? item.id === 'FACTORY'
                      ? 'border-[#B04B20] bg-[#D1602D] text-white'
                      : 'border-[#3F8220] bg-[#4E9B2A] text-white'
                    : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A] hover:border-[#4E9B2A]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 1. CURRENT MENU */}
        {mainSection === 'CURRENT' && (
          <div className="space-y-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
                Current Menu (Upper / Lower / Reset)
              </h3>
              <span className="font-mono text-xs text-[#55625C]">
                Live: {Math.round(activeSystem.motorCurrentAmps * 1000)} mA
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-[#3F5347]">
                <span>Current Upper (A)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={50}
                  value={currUpper}
                  onChange={(e) => setCurrUpper(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A]"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                <span>Current Lower (A)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={30}
                  value={currLower}
                  onChange={(e) => setCurrLower(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A]"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={busyKey === 'save:curr'}
                onClick={() =>
                  void runAction('save:curr', {
                    action: 'saveSettings',
                    payload: {
                      section: 'CURRENT',
                      currentUpper: Number(currUpper) || 15,
                      currentLower: Number(currLower) || 0,
                    },
                  })
                }
              >
                <Save className="h-3.5 w-3.5" />
                Set Current Limits
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey === 'reset:curr'}
                onClick={() => {
                  setCurrUpper('15');
                  setCurrLower('0');
                  void runAction('reset:curr', {
                    action: 'saveSettings',
                    payload: { section: 'CURRENT', currentUpper: 15, currentLower: 0 },
                  });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset (0.0 – 15.0 A)
              </Button>
            </div>
          </div>
        )}

        {/* 2. VOLTAGE MENU */}
        {mainSection === 'VOLTAGE' && (
          <div className="space-y-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
                Voltage Menu (Upper / Lower / Reset)
              </h3>
              <span className="font-mono text-xs text-[#55625C]">
                Live: {activeSystem.supplyVoltageVolts} V
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-[#3F5347]">
                <span>Voltage Upper (V)</span>
                <input
                  type="number"
                  min={100}
                  max={350}
                  value={voltUpper}
                  onChange={(e) => setVoltUpper(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A]"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                <span>Voltage Lower (V)</span>
                <input
                  type="number"
                  min={50}
                  max={300}
                  value={voltLower}
                  onChange={(e) => setVoltLower(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A]"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={busyKey === 'save:volt'}
                onClick={() =>
                  void runAction('save:volt', {
                    action: 'saveSettings',
                    payload: {
                      section: 'VOLTAGE',
                      voltageUpper: Number(voltUpper) || 250,
                      voltageLower: Number(voltLower) || 180,
                    },
                  })
                }
              >
                <Save className="h-3.5 w-3.5" />
                Set Voltage Limits
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey === 'reset:volt'}
                onClick={() => {
                  setVoltUpper('250');
                  setVoltLower('180');
                  void runAction('reset:volt', {
                    action: 'saveSettings',
                    payload: { section: 'VOLTAGE', voltageUpper: 250, voltageLower: 180 },
                  });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset (180 – 250 V)
              </Button>
            </div>
          </div>
        )}

        {/* 3. OPERATION MENU (Exact Nested Stage 7 Hierarchy + Parameter Sub-Menus) */}
        {mainSection === 'OPERATION' && (
          <div className="space-y-3">
            {/* Step 1: System Mode (NORMAL / STARTER / DUAL) */}
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
                Operation Mode
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'NORMAL', label: 'Normal' },
                    { id: 'STARTER', label: 'Starter' },
                    { id: 'DUAL', label: 'Dual' },
                  ] as Array<{ id: StageOperationMode; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busyKey === `op:${item.id}`}
                    onClick={() => void runAction(`op:${item.id}`, { action: 'opMode', value: item.id })}
                    className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      opMode === item.id
                        ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                        : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A] hover:border-[#4E9B2A]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Step 2: Sub-Menu (Exact STARTER_MENU vs NORMAL_MENU order & names) */}
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
                Under {opLabel} — Sub-Mode
              </p>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                {(isStarterOp
                  ? ([
                      { id: 'SEMI', label: 'Semi' },
                      { id: 'FULLY', label: 'Full' },
                      { id: 'TIMER', label: 'Timer' },
                      { id: 'SEMI_TIMER', label: 'Semi Timer' },
                      { id: 'TIMER_FULLY', label: 'Timer Fully' },
                    ] as Array<{ id: StageNormalSubMode; label: string }>)
                  : ([
                      { id: 'SEMI', label: 'Semi' },
                      { id: 'FULLY', label: 'Fully' },
                      { id: 'TIMER', label: 'Timer' },
                      { id: 'TIMER_FULLY', label: 'Timer Fully' },
                      { id: 'SEMI_TIMER', label: 'Semi Timer' },
                    ] as Array<{ id: StageNormalSubMode; label: string }>)
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busyKey === `sub:${item.id}`}
                    onClick={() => void runAction(`sub:${item.id}`, { action: 'normalSub', value: item.id })}
                    className={`cursor-pointer rounded-md border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                      subMode === item.id
                        ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                        : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A] hover:border-[#4E9B2A]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Nested Sub-Menu Box */}
            <div className="space-y-3 rounded-md border border-[#C8DFBD] bg-[#F4F9F2] p-3.5">
              {/* Timer Selection & Inline Timer Sub-Menu */}
              {hasTimerMenu && (
                <div className="space-y-2.5">
                  <div>
                    <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                      Under {subLabel} — Select Timer (Cyclic / Sequential / Program)
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'CYCLIC', label: 'Cyclic' },
                          { id: 'SEQUENTIAL', label: 'Sequential' },
                          { id: 'SCHEDULE', label: 'Program (1–3)' },
                        ] as Array<{ id: TimingMode; label: string }>
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busyKey === `tm:${item.id}`}
                          onClick={() => void runAction(`tm:${item.id}`, { action: 'timingMode', value: item.id })}
                          className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            activeTimer === item.id && auto.timingMode !== 'MANUAL'
                              ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                              : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* CYCLIC_MENU (M1/M2/M3 En, Run s, Rest s) */}
                  {activeTimer === 'CYCLIC' && (
                    <div className="space-y-2 rounded-md border border-[#DCE5DA] bg-white p-3">
                      <p className="text-[11px] font-bold text-[#1E2B30]">
                        Cyclic Settings (M1 / M2 / M3)
                      </p>
                      <div className="space-y-1.5">
                        {[0, 1, 2].map((mIdx) => (
                          <div key={mIdx} className="grid grid-cols-4 items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setCyclicEn((prev) =>
                                  prev.map((v, i) => (i === mIdx ? !v : v)) as [boolean, boolean, boolean]
                                )
                              }
                              className={`cursor-pointer rounded border px-2 py-1 font-semibold ${
                                cyclicEn[mIdx]
                                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                  : 'border-[#E3E9E4] bg-[#FAFBF9] text-[#74817B]'
                              }`}
                            >
                              M{mIdx + 1}: {cyclicEn[mIdx] ? 'ON' : 'OFF'}
                            </button>
                            <label className="col-span-1 text-[10.5px] text-[#55625C]">
                              Run (s)
                              <input
                                type="number"
                                min={1}
                                value={cyclicOn[mIdx]}
                                onChange={(e) =>
                                  setCyclicOn((prev) =>
                                    prev.map((v, i) => (i === mIdx ? e.target.value : v)) as [string, string, string]
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                            <label className="col-span-1 text-[10.5px] text-[#55625C]">
                              Rest (s)
                              <input
                                type="number"
                                min={1}
                                value={cyclicOff[mIdx]}
                                onChange={(e) =>
                                  setCyclicOff((prev) =>
                                    prev.map((v, i) => (i === mIdx ? e.target.value : v)) as [string, string, string]
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                          </div>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyKey === 'save:cyclic'}
                        onClick={() =>
                          void runAction('save:cyclic', {
                            action: 'saveSettings',
                            payload: {
                              section: 'CYCLIC',
                              cyclicEnabled: cyclicEn,
                              cyclicOnTimesSec: cyclicOn.map((x) => Number(x) || 2),
                              cyclicOffTimesSec: cyclicOff.map((x) => Number(x) || 2),
                            },
                          })
                        }
                      >
                        <Save className="h-3.5 w-3.5" />
                        Set Cyclic Timers
                      </Button>
                    </div>
                  )}

                  {/* SEQUENTIAL_MENU (Step 1/2/3 Motor & Time) */}
                  {activeTimer === 'SEQUENTIAL' && (
                    <div className="space-y-2 rounded-md border border-[#DCE5DA] bg-white p-3">
                      <p className="text-[11px] font-bold text-[#1E2B30]">
                        Sequential Steps (S1 / S2 / S3)
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {[0, 1, 2].map((sIdx) => (
                          <div key={sIdx} className="space-y-1.5 rounded border border-[#E3E9E4] bg-[#FAFBF9] p-2">
                            <span className="text-[11px] font-bold text-[#26343A]">Step {sIdx + 1}</span>
                            <select
                              value={seqMotors[sIdx]}
                              onChange={(e) =>
                                setSeqMotors((prev) =>
                                  prev.map((v, i) => (i === sIdx ? Number(e.target.value) : v)) as [number, number, number]
                                )
                              }
                              className="h-7 w-full rounded border border-[#DCE3DD] bg-white px-2 text-xs"
                            >
                              <option value={0}>Motor M1</option>
                              <option value={1}>Motor M2</option>
                              <option value={2}>Motor M3</option>
                              <option value={3}>Off (--)</option>
                            </select>
                            <input
                              type="number"
                              min={1}
                              value={seqDur[sIdx]}
                              onChange={(e) =>
                                setSeqDur((prev) =>
                                  prev.map((v, i) => (i === sIdx ? e.target.value : v)) as [string, string, string]
                                )
                              }
                              aria-label={`Step ${sIdx + 1} duration seconds`}
                              className="h-7 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs"
                            />
                          </div>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyKey === 'save:seq'}
                        onClick={() =>
                          void runAction('save:seq', {
                            action: 'saveSettings',
                            payload: {
                              section: 'SEQUENTIAL',
                              seqMotorOrder: seqMotors,
                              seqDurationsSec: seqDur.map((x) => Number(x) || 5),
                            },
                          })
                        }
                      >
                        <Save className="h-3.5 w-3.5" />
                        Set Sequential Steps
                      </Button>
                    </div>
                  )}

                  {/* PROGRAM_MENU (Program 1..3 + Days + On/Off + M1..M3) */}
                  {activeTimer === 'SCHEDULE' && (
                    <div className="space-y-2.5 rounded-md border border-[#DCE5DA] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex gap-1.5">
                          {[0, 1, 2].map((pi) => (
                            <button
                              key={pi}
                              type="button"
                              onClick={() => setProgIdx(pi)}
                              className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-semibold ${
                                progIdx === pi
                                  ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                  : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A]'
                              }`}
                            >
                              Program {pi + 1}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => updateCurProg({ active: !curProg.active })}
                          className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-semibold ${
                            curProg.active
                              ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                              : 'border-[#E3E9E4] bg-[#FAFBF9] text-[#74817B]'
                          }`}
                        >
                          Active: {curProg.active ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateCurProg({ daysMask: 0x7f })}
                          className="cursor-pointer rounded border border-[#DCE5DA] bg-[#FAFBF9] px-2 py-0.5 text-[10.5px] font-semibold"
                        >
                          Everyday
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCurProg({ daysMask: 0b0111110 })}
                          className="cursor-pointer rounded border border-[#DCE5DA] bg-[#FAFBF9] px-2 py-0.5 text-[10.5px] font-semibold"
                        >
                          Weekdays
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCurProg({ daysMask: 0b1000001 })}
                          className="cursor-pointer rounded border border-[#DCE5DA] bg-[#FAFBF9] px-2 py-0.5 text-[10.5px] font-semibold"
                        >
                          Weekend
                        </button>
                        {DAY_LABELS.map((dName, di) => {
                          const on = Boolean(curProg.daysMask & (1 << di));
                          return (
                            <button
                              key={dName}
                              type="button"
                              onClick={() => updateCurProg({ daysMask: curProg.daysMask ^ (1 << di) })}
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[10.5px] font-semibold ${
                                on
                                  ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                  : 'border-[#DCE5DA] bg-white text-[#74817B]'
                              }`}
                            >
                              {dName}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        <label className="text-[10.5px] text-[#55625C]">
                          On Time
                          <input
                            type="time"
                            value={curProg.onTime}
                            onChange={(e) => updateCurProg({ onTime: e.target.value })}
                            className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                          />
                        </label>
                        <label className="text-[10.5px] text-[#55625C]">
                          Off Time
                          <input
                            type="time"
                            value={curProg.offTime}
                            onChange={(e) => updateCurProg({ offTime: e.target.value })}
                            className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                          />
                        </label>
                        {[0, 1, 2].map((rIdx) => (
                          <button
                            key={rIdx}
                            type="button"
                            onClick={() => {
                              const nextRelays = [...curProg.relays] as [boolean, boolean, boolean];
                              nextRelays[rIdx] = !nextRelays[rIdx];
                              updateCurProg({ relays: nextRelays });
                            }}
                            className={`mt-4 h-8 cursor-pointer rounded border text-xs font-semibold ${
                              curProg.relays[rIdx]
                                ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                : 'border-[#E3E9E4] bg-[#FAFBF9] text-[#74817B]'
                            }`}
                          >
                            M{rIdx + 1}: {curProg.relays[rIdx] ? 'ON' : 'OFF'}
                          </button>
                        ))}
                      </div>

                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyKey === 'save:prog'}
                        onClick={() =>
                          void runAction('save:prog', {
                            action: 'saveSettings',
                            payload: { section: `PROGRAM ${progIdx + 1}`, programSlots: programs },
                          })
                        }
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save Program {progIdx + 1}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* SEMI_COUNTDOWN_MENU */}
              {subMode === 'SEMI_TIMER' && (
                <div className="flex flex-wrap items-end gap-2 rounded-md border border-[#DCE5DA] bg-white p-3">
                  <label className="text-xs font-medium text-[#3F5347]">
                    <span>Semi Countdown Time (sec)</span>
                    <input
                      type="number"
                      min={1}
                      max={3600}
                      value={semiSec}
                      onChange={(e) => setSemiSec(e.target.value)}
                      className="mt-1 block h-8 w-36 rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyKey === 'save:semiSec'}
                    onClick={() =>
                      void runAction('save:semiSec', {
                        action: 'saveSettings',
                        payload: {
                          section: 'SEMI COUNTDOWN',
                          semiCountdownSec: Number(semiSec) || 60,
                          wlcRelays,
                        },
                      })
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Countdown
                  </Button>
                </div>
              )}

              {/* WLC_MENU / DUAL_MENU (1:1 Stage 7 therealstage4.ino) */}
              {hasSensorMenu ? (
                <div className="space-y-2.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                    {hasTimerMenu
                      ? `Under ${timerLabel} — ${isDualOp ? 'Dual Probe' : 'WLC Mode'}`
                      : `Under ${subLabel} — ${isDualOp ? 'Dual Probe' : 'WLC Mode'}`}
                  </p>
                  {isDualOp ? (
                    <div className="space-y-2">
                      {subMode === 'SEMI_TIMER' ? (
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === 'wlc:FLOAT'}
                            onClick={() => void runAction('wlc:FLOAT', { action: 'wlcSub', value: 'FLOAT' })}
                            className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                              activeSensor === 'FLOAT'
                                ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                            }`}
                          >
                            Sensor: Float
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === 'wlc:ULTRASONIC'}
                            onClick={() =>
                              void runAction('wlc:ULTRASONIC', { action: 'wlcSub', value: 'ULTRASONIC' })
                            }
                            className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                              activeSensor !== 'FLOAT'
                                ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                            }`}
                          >
                            Sensor: Secondary Probe
                          </button>
                        </div>
                      ) : (
                        <div className="rounded-md border border-[#C8DFBD] bg-white px-3 py-2 text-xs font-medium text-[#1E4F0E]">
                          Secondary Probe (GPIO 34) + Ultrasonic Sensor Active
                        </div>
                      )}

                      {showDualMotorToggles && (
                        <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#DCE5DA] bg-white p-2.5">
                          <span className="text-[11px] font-semibold text-[#55625C]">Dual Motors:</span>
                          {[0, 1, 2].map((rIdx) => (
                            <button
                              key={rIdx}
                              type="button"
                              onClick={() =>
                                setWlcRelays((prev) =>
                                  prev.map((v, i) => (i === rIdx ? !v : v)) as [boolean, boolean, boolean]
                                )
                              }
                              className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-semibold ${
                                wlcRelays[rIdx]
                                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                  : 'border-[#E3E9E4] bg-[#FAFBF9] text-[#74817B]'
                              }`}
                            >
                              M{rIdx + 1}: {wlcRelays[rIdx] ? 'ON' : 'OFF'}
                            </button>
                          ))}
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyKey === 'save:dual'}
                            onClick={() =>
                              void runAction('save:dual', {
                                action: 'saveSettings',
                                payload: { section: 'DUAL MENU', wlcRelays },
                              })
                            }
                          >
                            <Save className="h-3.5 w-3.5" />
                            Save Motors
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Live Sensor Readings Bar right inside WLC Mode */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#DCE5DA] bg-white px-3 py-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[#26343A]">
                          <span>
                            <strong className="font-sans text-[10.5px] text-[#55625C]">Ultrasonic:</strong>{' '}
                            {activeSystem.destinationTank.levelPercent.toFixed(1)}%
                            {typeof hw?.ultrasonicDistanceCm === 'number' && hw.ultrasonicDistanceCm > 0
                              ? ` (${hw.ultrasonicDistanceCm.toFixed(1)} cm)`
                              : ''}
                          </span>
                          <span>
                            <strong className="font-sans text-[10.5px] text-[#55625C]">Flow (YF-S201):</strong>{' '}
                            {(hw?.flowRateLpm ?? 0).toFixed(2)} L/m ({hw?.flowPulses ?? 0} Hz ·{' '}
                            {(hw?.totalFlowLiters ?? 0).toFixed(1)} L)
                          </span>
                          <span>
                            <strong className="font-sans text-[10.5px] text-[#55625C]">Probe:</strong>{' '}
                            {hw?.dualProbeOk === false ? 'DRY' : 'WET'}
                          </span>
                        </div>
                        <Badge
                          tone={activeSystem.dataSource === 'LIVE_HARDWARE' ? 'green' : 'neutral'}
                          dot
                        >
                          {activeSystem.dataSource === 'LIVE_HARDWARE' ? 'Live Hardware' : 'Standby'}
                        </Badge>
                      </div>

                      {/* WLC_MENU: Float Opt | Ultra Opt | Flow Sensor */}
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={busyKey === 'wlc:FLOAT'}
                          onClick={() => void runAction('wlc:FLOAT', { action: 'wlcSub', value: 'FLOAT' })}
                          className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            activeSensor === 'FLOAT'
                              ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                              : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                          }`}
                        >
                          Float Opt
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === 'wlc:ULTRASONIC'}
                          onClick={() =>
                            void runAction('wlc:ULTRASONIC', { action: 'wlcSub', value: 'ULTRASONIC' })
                          }
                          className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            activeSensor === 'ULTRASONIC'
                              ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                              : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                          }`}
                        >
                          Ultra Opt
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === 'wlc:FLOW'}
                          onClick={() => void runAction('wlc:FLOW', { action: 'wlcSub', value: 'FLOW' })}
                          className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            activeSensor === 'FLOW'
                              ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                              : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                          }`}
                        >
                          Flow Opt
                        </button>
                      </div>

                      {/* ULTRA_SUBMENU: Level (in) | Tank Depth % (when Ultra Opt active) */}
                      {activeSensor === 'ULTRASONIC' && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === 'ultra:INCHES'}
                            onClick={() =>
                              void runAction('ultra:INCHES', { action: 'ultraMode', value: 'INCHES' })
                            }
                            className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                              activeUltraMode === 'INCHES'
                                ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                            }`}
                          >
                            Level (in)
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === 'ultra:DEPTH_PCT'}
                            onClick={() =>
                              void runAction('ultra:DEPTH_PCT', {
                                action: 'ultraMode',
                                value: 'DEPTH_PCT',
                              })
                            }
                            className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                              activeUltraMode === 'DEPTH_PCT'
                                ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                                : 'border-[#DCE5DA] bg-white text-[#26343A] hover:border-[#4E9B2A]'
                            }`}
                          >
                            Tank Depth %
                          </button>
                        </div>
                      )}

                      {/* Sensor Thresholds + Motor Relay Mask */}
                      <div className="space-y-2 rounded-md border border-[#DCE5DA] bg-white p-3">
                        {activeSensor === 'FLOW' ? (
                          <div className="grid grid-cols-3 gap-2 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5 text-xs">
                            <div>
                              <span className="block text-[10px] uppercase text-[#55625C]">Live Flow</span>
                              <span className="font-mono font-bold text-[#1E2B30]">
                                {(hw?.flowRateLpm ?? 0).toFixed(2)} L/m
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] uppercase text-[#55625C]">Pulses</span>
                              <span className="font-mono font-bold text-[#1E2B30]">
                                {hw?.flowPulses ?? 0} Hz
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px] uppercase text-[#55625C]">Total Volume</span>
                              <span className="font-mono font-bold text-[#1E2B30]">
                                {(hw?.totalFlowLiters ?? 0).toFixed(1)} L
                              </span>
                            </div>
                          </div>
                        ) : activeSensor === 'FLOAT' ? (
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <label className="text-[10.5px] text-[#55625C]">
                              FLT Low (m)
                              <input
                                type="number"
                                step="0.05"
                                value={floatLowM}
                                onChange={(e) => setFloatLowM(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                            <label className="text-[10.5px] text-[#55625C]">
                              FLT Full (m)
                              <input
                                type="number"
                                step="0.05"
                                value={floatHighM}
                                onChange={(e) => setFloatHighM(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                          </div>
                        ) : activeUltraMode === 'INCHES' ? (
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <label className="text-[10.5px] text-[#55625C]">
                              Low (in)
                              <input
                                type="number"
                                step="0.5"
                                value={ultraStartIn}
                                onChange={(e) => setUltraStartIn(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                            <label className="text-[10.5px] text-[#55625C]">
                              Full (in)
                              <input
                                type="number"
                                step="0.5"
                                value={ultraEndIn}
                                onChange={(e) => setUltraEndIn(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                          </div>
                        ) : (
                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <label className="text-[10.5px] text-[#55625C]">
                              Tank Depth (in)
                              <input
                                type="number"
                                step="0.5"
                                value={ultraDepthIn}
                                onChange={(e) => setUltraDepthIn(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                            <label className="text-[10.5px] text-[#55625C]">
                              LOW % (ON)
                              <input
                                type="number"
                                value={ultraLowPct}
                                onChange={(e) => setUltraLowPct(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                            <label className="text-[10.5px] text-[#55625C]">
                              HIGH % (OFF)
                              <input
                                type="number"
                                value={ultraHighPct}
                                onChange={(e) => setUltraHighPct(e.target.value)}
                                className="mt-0.5 h-8 w-full rounded border border-[#DCE3DD] px-2 font-mono text-xs"
                              />
                            </label>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {showWlcMotorToggles && (
                            <>
                              <span className="text-[11px] font-semibold text-[#55625C]">Relays:</span>
                              {[0, 1, 2].map((rIdx) => (
                                <button
                                  key={rIdx}
                                  type="button"
                                  onClick={() =>
                                    setWlcRelays((prev) =>
                                      prev.map((v, i) => (i === rIdx ? !v : v)) as [boolean, boolean, boolean]
                                    )
                                  }
                                  className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-semibold ${
                                    wlcRelays[rIdx]
                                      ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                      : 'border-[#E3E9E4] bg-[#FAFBF9] text-[#74817B]'
                                  }`}
                                >
                                  M{rIdx + 1}: {wlcRelays[rIdx] ? 'ON' : 'OFF'}
                                </button>
                              ))}
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyKey === 'save:wlc'}
                            onClick={() =>
                              void runAction('save:wlc', {
                                action: 'saveSettings',
                                payload: {
                                  section: 'WLC SENSOR',
                                  floatStartLevelM: Number(floatLowM) || 0.3,
                                  floatEndLevelM: Number(floatHighM) || 1.2,
                                  ultraTankDepthIn: Number(ultraDepthIn) || 60,
                                  ultraLowPct: Number(ultraLowPct) || 25,
                                  ultraHighPct: Number(ultraHighPct) || 80,
                                  ultraStartLevelIn: Number(ultraStartIn) || 12,
                                  ultraEndLevelIn: Number(ultraEndIn) || 48,
                                  wlcRelays,
                                },
                              })
                            }
                          >
                            <Save className="h-3.5 w-3.5" />
                            Save WLC
                          </Button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-[#55625C]">
                  Timer-only mode runs strictly on the {timerLabel} configuration above (WLC level sensor bypassed).
                </p>
              )}
            </div>

            {/* Direct Run Controls */}
            <div className="flex flex-wrap items-center gap-2 border-t border-[#EEF2EE] pt-3">
              <Button
                size="sm"
                variant="primary"
                disabled={busyKey === 'semi:on'}
                onClick={() => void runAction('semi:on', { action: 'semiControl', value: true })}
              >
                <Power className="h-3.5 w-3.5" />
                Start Pump
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={busyKey === 'semi:off'}
                onClick={() => void runAction('semi:off', { action: 'semiControl', value: false })}
              >
                <Power className="h-3.5 w-3.5" />
                Stop Pump
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey === 'starter'}
                onClick={() => void runAction('starter', { action: 'triggerStarter' })}
              >
                <Play className="h-3.5 w-3.5 text-[#4E9B2A]" />
                Trigger Starter Sequence
              </Button>
            </div>
          </div>
        )}

        {/* 4. SET TIME (RTC / Soft Clock) */}
        {mainSection === 'SET_TIME' && (
          <div className="space-y-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
              Set Date &amp; Time (DS3231 / HW-111 RTC + Soft Clock)
            </h3>
            <div className="grid grid-cols-3 gap-2.5">
              <label className="text-xs font-medium text-[#3F5347]">
                Hour (0–23)
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={rtcHour}
                  onChange={(e) => setRtcHour(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                Minute (0–59)
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={rtcMin}
                  onChange={(e) => setRtcMin(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                Day of Week
                <select
                  value={rtcDow}
                  onChange={(e) => setRtcDow(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-2 text-xs"
                >
                  {DAY_LABELS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={busyKey === 'syncRtc'}
                onClick={() =>
                  void runAction('syncRtc', {
                    action: 'syncRtc',
                    payload: {
                      hour: Number(rtcHour) || 0,
                      minute: Number(rtcMin) || 0,
                      dayOfWeek: Number(rtcDow) || 0,
                    },
                  })
                }
              >
                <Clock className="h-3.5 w-3.5" />
                Save &amp; Sync Time
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const now = new Date();
                  setRtcHour(String(now.getHours()));
                  setRtcMin(String(now.getMinutes()));
                  setRtcDow(String(now.getDay()));
                  void runAction('syncRtcNow', {
                    action: 'syncRtc',
                    payload: { hour: now.getHours(), minute: now.getMinutes(), dayOfWeek: now.getDay() },
                  });
                }}
              >
                Use Current PC Time
              </Button>
            </div>
          </div>
        )}

        {/* 5. DELAY SETTINGS */}
        {mainSection === 'DELAYS' && (
          <div className="space-y-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#26343A]">
              Delay Settings (Yielding / Pre-M3 / Post-M3 / Dry-Run)
            </h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <label className="text-xs font-medium text-[#3F5347]">
                Yielding Time (min)
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={yieldMin}
                  onChange={(e) => setYieldMin(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                Pre M3 Delay (sec)
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={preM3Sec}
                  onChange={(e) => setPreM3Sec(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                Post M3 Delay (sec)
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={postM3Sec}
                  onChange={(e) => setPostM3Sec(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
              <label className="text-xs font-medium text-[#3F5347]">
                Dry Run Delay (sec)
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={dryDelaySec}
                  onChange={(e) => setDryDelaySec(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs"
                />
              </label>
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={busyKey === 'save:delays'}
              onClick={() =>
                void runAction('save:delays', {
                  action: 'saveSettings',
                  payload: {
                    section: 'DELAY SETTINGS',
                    yieldingTimeMin: Number(yieldMin) || 40,
                    preM3DelaySec: Number(preM3Sec) || 10,
                    postM3DelaySec: Number(postM3Sec) || 3,
                    dryRunDelaySec: Number(dryDelaySec) || 13,
                  },
                })
              }
            >
              <Save className="h-3.5 w-3.5" />
              Save Delay Settings
            </Button>
          </div>
        )}

        {/* 6. FACTORY DEFAULT (Two Reset Types: Keep EEPROM+Router vs Complete Reset+Router) */}
        {mainSection === 'FACTORY' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-2.5 rounded-lg border border-[#F0D9B5] bg-[#FEF9EC] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#9A5B13]">
                    1. Soft Reset (Keep EEPROM &amp; Router)
                  </h3>
                  <Badge tone="yellow">Preserves Settings</Badge>
                </div>
                <p className="text-xs text-[#55625C]">
                  Resets live motors/relays, cycle progress, flow counters, house burst flags, and alerts while keeping{' '}
                  <strong>EEPROM settings</strong>, <strong>saved router/Wi-Fi config</strong>, and{' '}
                  <strong>V Varma</strong> branding intact.
                </p>
                {factoryResetScope === 'KEEP_EEPROM' && factoryConfirmStep >= 1 ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busyKey === 'factory-keep'}
                      onClick={() => {
                        setFactoryConfirmStep(0);
                        setFactoryResetScope(null);
                        void runAction('factory-keep', {
                          action: 'factoryReset',
                          payload: { resetScope: 'KEEP_EEPROM' },
                        });
                      }}
                    >
                      Confirm Keep EEPROM &amp; Router
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setFactoryConfirmStep(0);
                        setFactoryResetScope(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setFactoryResetScope('KEEP_EEPROM');
                      setFactoryConfirmStep(1);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Runtime (Keep EEPROM &amp; Router)
                  </Button>
                )}
              </div>

              <div className="space-y-2.5 rounded-lg border border-[#F3C4C1] bg-[#FDECEA]/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#A82019]">
                    2. Complete Reset (EEPROM &amp; Router)
                  </h3>
                  <Badge tone="red">Full Wipe</Badge>
                </div>
                <p className="text-xs text-[#55625C]">
                  Restores Stage 7 EEPROM defaults (180–250V, 0–15A, Normal/Semi/Float, 40m/10s/3s/13s) and clears{' '}
                  <strong>saved router Wi-Fi config &amp; ESP pairing</strong>. Hardware identity (
                  <strong>V Varma</strong>) stays untouched.
                </p>
                {factoryResetScope === 'FULL_WIPE' && factoryConfirmStep === 1 && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setFactoryConfirmStep(2)}
                    >
                      Step 1 OK — Wipe EEPROM &amp; Router?
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setFactoryConfirmStep(0);
                        setFactoryResetScope(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
                {factoryResetScope === 'FULL_WIPE' && factoryConfirmStep === 2 && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busyKey === 'factory-full'}
                      onClick={() => {
                        setFactoryConfirmStep(0);
                        setFactoryResetScope(null);
                        void runAction('factory-full', {
                          action: 'factoryReset',
                          payload: { resetScope: 'FULL_WIPE' },
                        });
                      }}
                    >
                      Confirm Complete Wipe Now
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setFactoryConfirmStep(0);
                        setFactoryResetScope(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
                {(factoryResetScope !== 'FULL_WIPE' || factoryConfirmStep === 0) && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setFactoryResetScope('FULL_WIPE');
                      setFactoryConfirmStep(1);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Complete Reset (Wipe EEPROM &amp; Router)
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Bottom Grid: 16x2 LCD Display + Serial Monitor (left) & Flow Menu (right) */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          {/* 16x2 LCD Display Mirror */}
          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
            <div className="gsv-section-head -mx-4 -mt-4 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">16×2 LCD Display</h2>
              </div>
              <Badge tone="neutral">Page {lcdPage} / 2</Badge>
            </div>

            <div className="rounded-lg border-2 border-[#2D501E] bg-[#1D3514] p-3.5 shadow-inner">
              <div className="rounded border border-[#4E7E37] bg-[#8FD14F]/20 px-3 py-2.5 font-mono text-base font-bold tracking-[0.14em] text-[#D7F9A9] sm:text-lg">
                <div className="whitespace-pre">{lcd0}</div>
                <div className="mt-1 whitespace-pre">{lcd1}</div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10.5px] font-mono text-[#A6C98E]">
                <span>Relays M1:{hw?.motorRelays.motor1On ? 'ON' : 'OFF'} M2:{hw?.motorRelays.motor2On ? 'ON' : 'OFF'} M3:{hw?.motorRelays.motor3On ? 'ON' : 'OFF'}</span>
                <span>I2C 0x27</span>
              </div>
            </div>

            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#55625C]">
                Display Unit
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'PCT', label: 'Percent (%)' },
                    { id: 'IN', label: 'Inches (in)' },
                    { id: 'CM', label: 'Centimeters (cm)' },
                  ] as Array<{ id: DisplayUnit; label: string }>
                ).map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={busyKey === `unit:${u.id}`}
                    onClick={() => void runAction(`unit:${u.id}`, { action: 'displayUnit', value: u.id })}
                    className={`cursor-pointer rounded-md border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                      activeUnit === u.id
                        ? 'border-[#3F8220] bg-[#4E9B2A] text-white'
                        : 'border-[#DCE5DA] bg-[#FAFBF9] text-[#26343A] hover:border-[#4E9B2A]'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>
            </div>

            <Button
              size="sm"
              variant="secondary"
              disabled={busyKey === 'lcdPage'}
              onClick={() => void runAction('lcdPage', { action: 'toggleLcdPage' })}
            >
              <Monitor className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Toggle LCD Page
            </Button>
          </section>

          {/* Serial Monitor & Diagnostics (enabled directly under 16x2 LCD Display) */}
          <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white">
            <div
              className={`gsv-section-head flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${
                showSerialMonitor ? 'border-b border-[#D4E2CF]' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">Serial Monitor</h2>
                {logs.length > 0 && (
                  <Badge tone="neutral">{logs.length} logs</Badge>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {showSerialMonitor && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyKey === 'serial:clear'}
                    onClick={() => void runAction('serial:clear', { action: 'serialCmd', cmd: 'clear' })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear Log
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  aria-expanded={showSerialMonitor}
                  onClick={() => setShowSerialMonitor((prev) => !prev)}
                >
                  {showSerialMonitor ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      Hide Serial Monitor
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Show Serial Monitor
                    </>
                  )}
                </Button>
              </div>
            </div>

            {showSerialMonitor && (
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap gap-1.5">
                  {['status', 'i2c', 'ultra', 'flow', 'pins', 'eeprom', 'help'].map((cmdName) => (
                    <button
                      key={cmdName}
                      type="button"
                      disabled={busyKey === `cmd:${cmdName}`}
                      onClick={() => void runAction(`cmd:${cmdName}`, { action: 'serialCmd', cmd: cmdName })}
                      className="cursor-pointer rounded border border-[#C8DFBD] bg-[#EAF4E4] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#2D6E15] transition-colors hover:bg-[#DCEFD2]"
                    >
                      {cmdName}
                    </button>
                  ))}
                </div>

                <div className="h-44 overflow-y-auto rounded-md border border-[#26343A] bg-[#162024] p-3 font-mono text-[11px] leading-relaxed text-[#CDE8B5]">
                  {logs.length === 0 ? (
                    <p className="text-[#7E948A]">
                      Serial Monitor ready. Click a diagnostic button above or type a command (`help`, `status`, `i2c`, `flow`, `pins`, `eeprom`).
                    </p>
                  ) : (
                    logs.map((line, i) => (
                      <div key={`${i}-${line.slice(0, 12)}`} className="whitespace-pre-wrap break-all">
                        {line}
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = serialInput.trim();
                    if (!trimmed) return;
                    setSerialInput('');
                    void runAction('cmd:custom', { action: 'serialCmd', cmd: trimmed });
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={serialInput}
                    onChange={(e) => setSerialInput(e.target.value)}
                    placeholder="Enter command (e.g. status, i2c, flow, ultra, pins, eeprom)..."
                    className="h-8 min-w-0 flex-1 rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                  <Button type="submit" size="sm" variant="primary" disabled={busyKey === 'cmd:custom'}>
                    Send
                  </Button>
                </form>
              </div>
            )}
          </section>
        </div>

        {/* Flow Menu (YF-S201) */}
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5 lg:col-span-7">
          <div className="gsv-section-head -mx-4 -mt-4 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Droplets className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Flow Menu (YF-S201 &amp; Probes)</h2>
            </div>
            {hw?.dryRunTripped ? (
              <Badge tone="red" dot>
                Dry-Run Fault
              </Badge>
            ) : (
              <Badge tone="green" dot>
                Flow Normal
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Flow Rate
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-[#26343A]">
                {(hw?.flowRateLpm ?? 0).toFixed(2)} <span className="text-xs font-normal text-[#74817B]">L/m</span>
              </p>
            </div>
            <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Total Flow
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-[#26343A]">
                {(hw?.totalFlowLiters ?? 0).toFixed(1)} <span className="text-xs font-normal text-[#74817B]">L</span>
              </p>
            </div>
            <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Pulses / Sec
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-[#26343A]">
                {hw?.flowPulses ?? 0} <span className="text-xs font-normal text-[#74817B]">Hz</span>
              </p>
            </div>
            <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Probe / Ultra
              </p>
              <p className="mt-1 flex items-center gap-1 font-mono text-sm font-bold text-[#26343A]">
                <Gauge className="h-3.5 w-3.5 text-[#4E9B2A]" />
                {hw?.dualProbeOk === false ? 'DRY' : 'WET'} · {Math.round(activeSystem.destinationTank.levelPercent)}%
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={busyKey === 'testFlow'}
              onClick={() => void runAction('testFlow', { action: 'testFlow' })}
            >
              <Droplets className="h-3.5 w-3.5" />
              Test Flow Sensor
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busyKey === 'resetFlow'}
              onClick={() => void runAction('resetFlow', { action: 'resetFlow' })}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Flow Total
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
};
