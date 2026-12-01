import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  DocumentItem,
  EquipmentItem,
  NotificationItem,
  ProjectItem,
  ReportItem,
  ScadaSystemSnapshot,
  TelemetryTrendPoint,
  ValveEventLogEntry,
  ValveSchedulesConfig,
  WorkspaceFacility,
} from '../types/domain';

export const DEMO_FACILITIES: WorkspaceFacility[] = [];

export const DEMO_EQUIPMENT: EquipmentItem[] = [];

export const INITIAL_SCADA_SYSTEMS: Record<string, ScadaSystemSnapshot> = {};

export const INITIAL_TREND_POINTS: TelemetryTrendPoint[] = [];

export const INITIAL_ALARMS: AlarmItem[] = [];

export const DEMO_PROJECTS: ProjectItem[] = [];

export const INITIAL_REPORTS: ReportItem[] = [];

export const DEMO_REPORTS: ReportItem[] = [];

export const DEMO_DOCUMENTS: DocumentItem[] = [
  {
    id: 'DOC-101',
    title: 'Dual-Tank WLC Transfer & House Distribution P&ID',
    category: 'Wiring & P&ID',
    equipmentRef: 'Complex Architecture',
    revision: 'Rev 3.0',
    updatedAt: '2026-12-01',
    fileType: 'SVG / SCADA Ref',
    summary:
      'Schematic covering Sump tank, VLV-101 Suction, Pump/Motor IRL Relay, VLV-102 Transfer, Roof tank, VLV-103 Outlet, and configured house connections.',
  },
  {
    id: 'DOC-102',
    title: 'SOP: Short-Period Water Burst Quota & Cutoff Policy',
    category: 'SOP',
    equipmentRef: 'House Meters',
    revision: 'Rev 1.0',
    updatedAt: '2026-12-01',
    fileType: 'Policy Spec',
    summary:
      'Houses exceeding the short monitoring window threshold receive an automated notice report, get assigned a strict limit, and cut off to 0 L/min once reached.',
  },
  {
    id: 'DOC-103',
    title: 'ESP32 WLC Firmware & EEPROM Persistence Guide',
    category: 'Manual',
    equipmentRef: 'ESP32 Node',
    revision: 'Rev 2.0',
    updatedAt: '2026-12-01',
    fileType: 'Arduino / NVS',
    summary:
      'Active-LOW relay GPIO 26 mapping, WLC + Cyclic + Daily Schedule + Valve Schedule EEPROM persistence across power loss.',
  },
];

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
  sourceCapacityLiters?: number;
  destCapacityLiters?: number;
}): ScadaSystemSnapshot {
  const cleanName = params.blockName.trim();
  const shortCode =
    cleanName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'BLK';
  const srcCap = Math.max(500, Number(params.sourceCapacityLiters) || 25000);
  const dstCap = Math.max(500, Number(params.destCapacityLiters) || 20000);
  const srcTag = `${shortCode}-SUMP`;
  const dstTag = `${shortCode}-ROOF`;

  return {
    systemId: params.systemId,
    blockCode: cleanName,
    systemName: `${cleanName} · Dual Tanks`,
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
      name: `${cleanName} Ground Tank`,
      role: `Ground Sump Tank (${srcCap.toLocaleString()} L)`,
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
      name: `${cleanName} Roof Tank`,
      role: `Roof Overhead Tank (${dstCap.toLocaleString()} L)`,
      levelPercent: 0,
      capacityLiters: dstCap,
      sensorTag: `LT-${shortCode}2`,
      sensorStatus: 'Nominal',
      lowThreshold: 30,
      highThreshold: 85,
      floorUsers: [],
    },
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
