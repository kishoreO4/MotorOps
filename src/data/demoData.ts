import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  CustomTankFlowItem,
  CustomTankFlowKind,
  EquipmentItem,
  NotificationItem,
  ProjectItem,
  ReportItem,
  ScadaSystemSnapshot,
  TankFlowPlacement,
  TankHydraulicModel,
  TelemetryTrendPoint,
  ValveEventLogEntry,
  ValveSchedulesConfig,
  ValveState,
  WorkspaceFacility,
} from '../types/domain';
import { resolveTankModel } from '../utils/tankModels';

export const DEMO_FACILITIES: WorkspaceFacility[] = [];

export const DEMO_EQUIPMENT: EquipmentItem[] = [];

export const INITIAL_SCADA_SYSTEMS: Record<string, ScadaSystemSnapshot> = {};

export const INITIAL_TREND_POINTS: TelemetryTrendPoint[] = [];

export const INITIAL_ALARMS: AlarmItem[] = [];

export const DEMO_PROJECTS: ProjectItem[] = [];

export const INITIAL_REPORTS: ReportItem[] = [];

export const DEMO_REPORTS: ReportItem[] = [];

export const INITIAL_ACTIVITIES: ActivityItem[] = [];

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [];

export const INITIAL_VALVE_LOGS: ValveEventLogEntry[] = [];

export const DEFAULT_SETTINGS: AppSettings = {
  organizationName: 'GSV Electrical Enterprises',
  defaultFacilityId: '',
  telemetryIntervalSec: 2,
  reducedMotionOverride: false,
  compactTables: false,
  tankLowWarningPct: 20,
  tankHighWarningPct: 85,
  confirmValveToggle: false,
  notifyCriticalAlarms: true,
  notifyModeChanges: true,
  notifyOfflineControllers: true,
  notifyTankThresholds: true,
  notifyQuotaCutoffs: true,
  notifySoundAlerts: false,
  notifyDesktopPush: false,
};

function defaultValveSchedules(): ValveSchedulesConfig {
  return {
    suction: {
      enabled: false,
      openTime: '05:30',
      closeTime: '22:30',
      label: 'VLV-101 · Suction Line',
    },
    discharge: {
      enabled: false,
      openTime: '05:30',
      closeTime: '22:30',
      label: 'VLV-102 · Roof Transfer',
    },
    outlet: {
      enabled: false,
      openTime: '05:00',
      closeTime: '23:00',
      label: 'VLV-103 · House Supply',
    },
  };
}

export function createEmptyBlockSystem(params: {
  systemId: string;
  blockName: string;
  controllerTag?: string;
  tankCount?: 1 | 2 | 3;
  tankModel?: TankHydraulicModel;
  sourceName?: string;
  reserveName?: string;
  destName?: string;
  sourceCapacityLiters?: number;
  reserveCapacityLiters?: number;
  destCapacityLiters?: number;
  initialCustomValves?: Array<{
    tag?: string;
    label: string;
    kind?: CustomTankFlowKind;
    placement: TankFlowPlacement;
    flowRateLpm?: number;
    state?: ValveState;
  }>;
}): ScadaSystemSnapshot {
  const cleanName = params.blockName.trim();
  const shortCode =
    cleanName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'BLK';
  const tankCount: 1 | 2 | 3 =
    params.tankCount === 1 || params.tankCount === 3 ? params.tankCount : 2;
  const tankModel = resolveTankModel(tankCount, params.tankModel);
  const srcCap = Math.max(500, Number(params.sourceCapacityLiters) || 25000);
  const resCap = Math.max(500, Number(params.reserveCapacityLiters) || 15000);
  const dstCap = Math.max(500, Number(params.destCapacityLiters) || 20000);
  const srcLabel = params.sourceName?.trim() || `${cleanName} Tank 1`;
  const resLabel = params.reserveName?.trim() || `${cleanName} Tank 2`;
  const dstLabel =
    params.destName?.trim() ||
    `${cleanName} Tank ${tankCount === 1 ? '1' : tankCount === 3 ? '3' : '2'}`;
  const srcTag = `${shortCode}-T1`;
  const resTag = `${shortCode}-T2`;
  const dstTag = `${shortCode}-T${tankCount === 1 ? '1' : tankCount === 3 ? '3' : '2'}`;
  const modeLabel =
    tankCount === 1 ? '1 Tank' : tankCount === 3 ? '3 Tanks' : '2 Tanks';
  const nowIso = new Date().toISOString();
  const customValves: CustomTankFlowItem[] = (params.initialCustomValves ?? [])
    .filter((v) => v.label?.trim())
    .map((v, idx) => {
      const kind: CustomTankFlowKind = v.kind ?? 'VALVE_AND_FLOW';
      const prefix = kind === 'FLOW_LINE' ? 'FLW' : 'VLV';
      return {
        id: `CVLV-${shortCode}-${104 + idx}`,
        tag: (v.tag?.trim() || `${prefix}-${104 + idx}`).toUpperCase(),
        label: v.label.trim(),
        kind,
        placement: v.placement,
        state: v.state === 'BLOCKED' ? 'BLOCKED' : 'OPEN',
        flowRateLpm: Math.max(0, Number(v.flowRateLpm) || 15),
        createdAt: nowIso,
      };
    });

  return {
    systemId: params.systemId,
    blockCode: cleanName,
    systemName: `${cleanName} · ${modeLabel}`,
    tankCount,
    tankModel,
    equipmentId: params.systemId,
    facilityName: cleanName,
    operatingMode: 'AUTO',
    flowDirection: 'FORWARD',
    suctionValveState: 'OPEN',
    dischargeValveState: 'OPEN',
    outletValveState: 'OPEN',
    pumpState: 'STOPPED',
    motorState: 'IDLE',
    irlRelayState: 'OFF',
    eepromSync: {
      configVersion: 1,
      status: 'AWAITING_HARDWARE',
    },
    motorCurrentAmps: 0,
    supplyVoltageVolts: 0,
    motorPowerKw: 0,
    powerFactor: 0,
    energy: {
      activePowerKw: 0,
      apparentPowerKva: 0,
      powerFactor: 0,
      dailyEnergyKwh: 0,
      monthlyEnergyKwh: 0,
      estimatedMonthlyCostInr: 0,
      runtimeHoursToday: 0,
    },
    controllerHealth: 'Awaiting Hardware Telemetry',
    controllerTag: params.controllerTag?.trim() || `CTRL-${shortCode}-01`,
    lastUpdated: 'Not synced',
    sourceTank: {
      id: srcTag,
      tag: srcTag,
      name: srcLabel,
      role: `${srcLabel} (${srcCap.toLocaleString()} L)`,
      levelPercent: 0,
      capacityLiters: srcCap,
      sensorTag: `LT-${shortCode}1`,
      sensorStatus: 'Nominal',
      lowThreshold: 20,
      highThreshold: 90,
      floorUsers: [],
    },
    destinationTank: {
      id: dstTag,
      tag: dstTag,
      name: dstLabel,
      role: `${dstLabel} (${dstCap.toLocaleString()} L)`,
      levelPercent: 0,
      capacityLiters: dstCap,
      sensorTag: `LT-${shortCode}${tankCount === 1 ? '1' : tankCount === 3 ? '3' : '2'}`,
      sensorStatus: 'Nominal',
      lowThreshold: 30,
      highThreshold: 85,
      floorUsers: [],
    },
    ...(tankCount === 3
      ? {
          reserveTank: {
            id: resTag,
            tag: resTag,
            name: resLabel,
            role: `${resLabel} (${resCap.toLocaleString()} L)`,
            levelPercent: 0,
            capacityLiters: resCap,
            sensorTag: `LT-${shortCode}2`,
            sensorStatus: 'Nominal' as const,
            lowThreshold: 25,
            highThreshold: 90,
            floorUsers: [],
          },
        }
      : {}),
    customValves,
    autoControl: {
      destLowStartPct: 35,
      destHighStopPct: 85,
      sourceLowCutoffPct: 20,
      timingMode: 'WLC',
      cyclicRunSec: 24,
      cyclicRestSec: 16,
      cyclePhase: 'REST',
      cycleRemainingSec: 16,
      scheduleOnTime: '06:00',
      scheduleOffTime: '22:00',
      combineWlcWithTimers: true,
      valveSchedules: defaultValveSchedules(),
      adminManagedKeys: ['operatingMode', 'timingMode', 'thresholds', 'valveSchedules'],
      lastAdminEditor: 'System',
      lastAdminEditAt: 'Configured',
      lastAutoAction: 'Awaiting live water-level telemetry',
    },
    dataSource: 'CONFIGURED',
    isDemo: false,
  };
}
