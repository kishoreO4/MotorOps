import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  DocumentItem,
  EquipmentItem,
  FloorUserConnection,
  NotificationItem,
  ProjectItem,
  ReportItem,
  ScadaSystemSnapshot,
  TelemetryTrendPoint,
  ValveEventLogEntry,
  ValveSchedulesConfig,
  WorkspaceFacility,
} from '../types/domain';

export const DEMO_FACILITIES: WorkspaceFacility[] = [
  {
    id: 'BLK-CENTRAL',
    name: 'Central Block (Hardware Rig)',
    code: 'Central Block',
    location: 'Central Houses 1–5 (ESP32 Testbed)',
    systemCount: 2,
    connectionMode: 'SIMULATED',
  },
  {
    id: 'BLK-NORTH',
    name: 'North Block',
    code: 'North Block',
    location: 'North Houses 1–5',
    systemCount: 2,
    connectionMode: 'SIMULATED',
  },
  {
    id: 'BLK-SOUTH',
    name: 'South Block',
    code: 'South Block',
    location: 'South Houses 1–5',
    systemCount: 2,
    connectionMode: 'SIMULATED',
  },
  {
    id: 'BLK-EAST',
    name: 'East Block',
    code: 'East Block',
    location: 'East Houses 1–5',
    systemCount: 2,
    connectionMode: 'SIMULATED',
  },
  {
    id: 'BLK-WEST',
    name: 'West Block',
    code: 'West Block',
    location: 'West Houses 1–5',
    systemCount: 2,
    connectionMode: 'SIMULATED',
  },
];

function makeFloorUsers(
  blockCode: 'North' | 'South' | 'East' | 'West' | 'Central',
  blockShort: string,
  tankTag: string,
  activeMask: boolean[]
): FloorUserConnection[] {
  return [1, 2, 3, 4, 5].map((floor, idx) => {
    const drawing = activeMask[idx] ?? false;
    const flowRateLpm = drawing ? Number((5.5 + idx * 0.6).toFixed(1)) : 0;
    const dailyLiters = 420 + idx * 75;
    const shortWindowLiters = drawing ? Number((18 + idx * 4.5).toFixed(1)) : 6;
    return {
      id: `${tankTag}-H${floor}`,
      floorLabel: `Floor ${floor}`,
      unitLabel: `${blockShort}${floor}`,
      userName: `${blockCode} House ${floor}`,
      drawingWater: drawing,
      sharePercent: 20,
      dailyLiters,
      flowRateLpm,
      shortWindowLiters,
      shortWindowLimitLiters: 120,
      assignedLimitLiters: null,
      cutoffActive: false,
    };
  });
}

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

export const DEMO_EQUIPMENT: EquipmentItem[] = [
  {
    id: 'CTRL-C-01',
    name: 'Central ESP32 WLC Hardware Node',
    type: 'Controller',
    location: 'Central Block · Main Panel',
    facilityId: 'BLK-CENTRAL',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Ready for HW',
    favorite: true,
    scadaSystemId: 'BLK-CENTRAL',
    specs: {
      manufacturer: 'GSV Electrical / Espressif',
      model: 'ESP32-WROOM WLC + EEPROM NVS',
      ratedVoltage: '5 V DC / 415 V AC Sensing',
      firmwareVersion: 'v2.0-EEPROM',
    },
    simulatedMetrics: [
      { label: 'Relay Channel (GPIO 26)', value: 'ACTIVE-LOW', simulated: true },
      { label: 'EEPROM Persistence', value: 'Preferences NVS + CRC16', simulated: true },
      { label: 'Block Assigned', value: 'Central Block (HW Rig)', simulated: true },
    ],
  },
  {
    id: 'MTR-C-101',
    name: 'Central Transfer Motor',
    type: 'Motor',
    location: 'Central Block · Pump Skid',
    facilityId: 'BLK-CENTRAL',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: true,
    scadaSystemId: 'BLK-CENTRAL',
    specs: {
      manufacturer: 'GSV Panel Assembly',
      model: '7.5 kW 3-Phase Induction Drive',
      ratedPower: '7.5 kW',
      ratedVoltage: '415 V AC (3-Phase)',
    },
    simulatedMetrics: [
      { label: 'Line Voltage', value: '415', unit: 'V', simulated: true },
      { label: 'Phase Current', value: '11.4', unit: 'A', simulated: true },
      { label: 'Active Power', value: '6.96', unit: 'kW', simulated: true },
      { label: 'Power Factor', value: '0.85', simulated: true },
    ],
  },
  {
    id: 'PMP-C-101',
    name: 'Central Centrifugal Pump',
    type: 'Pump',
    location: 'Central Block · Sump-to-Roof',
    facilityId: 'BLK-CENTRAL',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: true,
    scadaSystemId: 'BLK-CENTRAL',
    specs: {
      manufacturer: 'Grundfos / GSV Skid',
      model: 'CRN 15-4 Centrifugal',
      ratedPower: '7.5 kW Coupled',
      capacity: '15 m³/h nominal',
    },
    simulatedMetrics: [
      { label: 'Pump State', value: 'RUNNING', simulated: true },
      { label: 'Suction Valve (VLV-101)', value: 'OPEN', simulated: true },
      { label: 'Transfer Valve (VLV-102)', value: 'OPEN', simulated: true },
    ],
  },
  {
    id: 'BLK-CENTRAL',
    name: 'Central Block Dual Tanks (C-SUMP / C-ROOF)',
    type: 'Tank System',
    location: 'Central Houses 1–5',
    facilityId: 'BLK-CENTRAL',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: true,
    scadaSystemId: 'BLK-CENTRAL',
    specs: {
      manufacturer: 'GSV Electrical Enterprises',
      model: '25kL Sump + 20kL Roof System',
      capacity: '45,000 L Total',
      ratedVoltage: '415 V AC',
    },
    simulatedMetrics: [
      { label: 'Central Ground Tank', value: '64.0', unit: '%', simulated: true },
      { label: 'Central Roof Tank', value: '48.0', unit: '%', simulated: true },
      { label: 'House Connections', value: '5 Houses (C1–C5)', simulated: true },
    ],
  },
  {
    id: 'BLK-NORTH',
    name: 'North Block Dual Tanks (N-SUMP / N-ROOF)',
    type: 'Tank System',
    location: 'North Houses 1–5',
    facilityId: 'BLK-NORTH',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: false,
    scadaSystemId: 'BLK-NORTH',
    specs: {
      manufacturer: 'GSV Electrical Enterprises',
      model: '25kL Sump + 20kL Roof System',
      capacity: '45,000 L Total',
      ratedVoltage: '415 V AC',
    },
    simulatedMetrics: [
      { label: 'North Ground Tank', value: '68.5', unit: '%', simulated: true },
      { label: 'North Roof Tank', value: '41.5', unit: '%', simulated: true },
      { label: 'House Connections', value: '5 Houses (N1–N5)', simulated: true },
    ],
  },
  {
    id: 'BLK-SOUTH',
    name: 'South Block Dual Tanks (S-SUMP / S-ROOF)',
    type: 'Tank System',
    location: 'South Houses 1–5',
    facilityId: 'BLK-SOUTH',
    status: 'Standby',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: false,
    scadaSystemId: 'BLK-SOUTH',
    specs: {
      manufacturer: 'GSV Electrical Enterprises',
      model: '25kL Sump + 20kL Roof System',
      capacity: '45,000 L Total',
      ratedVoltage: '415 V AC',
    },
    simulatedMetrics: [
      { label: 'South Ground Tank', value: '74.0', unit: '%', simulated: true },
      { label: 'South Roof Tank', value: '62.0', unit: '%', simulated: true },
      { label: 'House Connections', value: '5 Houses (S1–S5)', simulated: true },
    ],
  },
  {
    id: 'BLK-EAST',
    name: 'East Block Dual Tanks (E-SUMP / E-ROOF)',
    type: 'Tank System',
    location: 'East Houses 1–5',
    facilityId: 'BLK-EAST',
    status: 'Operational',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: false,
    scadaSystemId: 'BLK-EAST',
    specs: {
      manufacturer: 'GSV Electrical Enterprises',
      model: '25kL Sump + 20kL Roof System',
      capacity: '45,000 L Total',
      ratedVoltage: '415 V AC',
    },
    simulatedMetrics: [
      { label: 'East Ground Tank', value: '59.2', unit: '%', simulated: true },
      { label: 'East Roof Tank', value: '34.0', unit: '%', simulated: true },
      { label: 'House Connections', value: '5 Houses (E1–E5)', simulated: true },
    ],
  },
  {
    id: 'BLK-WEST',
    name: 'West Block Dual Tanks (W-SUMP / W-ROOF)',
    type: 'Tank System',
    location: 'West Houses 1–5',
    facilityId: 'BLK-WEST',
    status: 'Standby',
    operatingMode: 'AUTO',
    lastCommunication: 'Simulated · Live',
    favorite: false,
    scadaSystemId: 'BLK-WEST',
    specs: {
      manufacturer: 'GSV Electrical Enterprises',
      model: '25kL Sump + 20kL Roof System',
      capacity: '45,000 L Total',
      ratedVoltage: '415 V AC',
    },
    simulatedMetrics: [
      { label: 'West Ground Tank', value: '80.5', unit: '%', simulated: true },
      { label: 'West Roof Tank', value: '71.0', unit: '%', simulated: true },
      { label: 'House Connections', value: '5 Houses (W1–W5)', simulated: true },
    ],
  },
];

function createBlockSystem(params: {
  systemId: string;
  blockCode: 'North' | 'South' | 'East' | 'West' | 'Central';
  short: string;
  srcTag: string;
  dstTag: string;
  srcPct: number;
  dstPct: number;
  running: boolean;
  dailyKwh: number;
  monthlyKwh: number;
  runtimeH: number;
}): ScadaSystemSnapshot {
  const voltage = 415;
  const current = params.running ? 11.4 : 0.0;
  const pf = params.running ? 0.85 : 0.0;
  const powerKw = params.running
    ? Number(((Math.sqrt(3) * voltage * current * pf) / 1000).toFixed(2))
    : 0.0;
  const kva = params.running ? Number((powerKw / pf).toFixed(2)) : 0.0;

  return {
    systemId: params.systemId,
    blockCode: params.blockCode,
    systemName: `${params.blockCode} Block · Dual Tanks`,
    equipmentId: params.systemId,
    facilityName: `${params.blockCode} Block`,
    operatingMode: 'AUTO',
    flowDirection: 'FORWARD',
    suctionValveState: 'OPEN',
    dischargeValveState: 'OPEN',
    outletValveState: 'OPEN',
    pumpState: params.running ? 'RUNNING' : 'STOPPED',
    motorState: params.running ? 'ENERGIZED' : 'IDLE',
    irlRelayState: params.running ? 'ON' : 'OFF',
    eepromSync: {
      configVersion: 1,
      status: 'AWAITING_HARDWARE',
    },
    motorCurrentAmps: current,
    supplyVoltageVolts: voltage,
    motorPowerKw: powerKw,
    powerFactor: pf,
    energy: {
      activePowerKw: powerKw,
      apparentPowerKva: kva,
      powerFactor: pf,
      dailyEnergyKwh: params.dailyKwh,
      monthlyEnergyKwh: params.monthlyKwh,
      estimatedMonthlyCostInr: Math.round(params.monthlyKwh * 8.5),
      runtimeHoursToday: params.runtimeH,
    },
    controllerHealth: 'Nominal (Simulated)',
    controllerTag: `CTRL-${params.short}-01`,
    lastUpdated: 'Just now',
    sourceTank: {
      id: params.srcTag,
      tag: params.srcTag,
      name: `${params.blockCode} Ground Tank`,
      role: 'Ground Sump Tank (25,000 L)',
      levelPercent: params.srcPct,
      capacityLiters: 25000,
      sensorTag: `LT-${params.short}1`,
      sensorStatus: 'Nominal',
      lowThreshold: 20,
      highThreshold: 90,
      floorUsers: makeFloorUsers(params.blockCode, params.short, params.srcTag, [
        true,
        true,
        false,
        true,
        false,
      ]),
    },
    destinationTank: {
      id: params.dstTag,
      tag: params.dstTag,
      name: `${params.blockCode} Roof Tank`,
      role: 'Roof Overhead Tank (20,000 L)',
      levelPercent: params.dstPct,
      capacityLiters: 20000,
      sensorTag: `LT-${params.short}2`,
      sensorStatus: 'Nominal',
      lowThreshold: 30,
      highThreshold: 85,
      floorUsers: makeFloorUsers(params.blockCode, params.short, params.dstTag, [
        true,
        false,
        true,
        true,
        true,
      ]),
    },
    autoControl: {
      destLowStartPct: 35,
      destHighStopPct: 85,
      sourceLowCutoffPct: 20,
      timingMode: 'WLC',
      cyclicRunSec: 24,
      cyclicRestSec: 16,
      cyclePhase: params.running ? 'RUN' : 'REST',
      cycleRemainingSec: params.running ? 24 : 16,
      scheduleOnTime: '06:00',
      scheduleOffTime: '22:00',
      combineWlcWithTimers: true,
      valveSchedules: defaultValveSchedules(),
      adminManagedKeys: ['operatingMode', 'timingMode', 'thresholds', 'valveSchedules'],
      lastAdminEditor: 'System Manager',
      lastAdminEditAt: 'Baseline',
      lastAutoAction: params.running
        ? `WLC Auto active: ${params.dstTag} filling toward 85% target`
        : `WLC Standby: ${params.dstTag} within normal range`,
    },
    dataSource: 'BACKEND_SIMULATED',
    isDemo: true,
  };
}

export const INITIAL_SCADA_SYSTEMS: Record<string, ScadaSystemSnapshot> = {
  'BLK-NORTH': createBlockSystem({
    systemId: 'BLK-NORTH',
    blockCode: 'North',
    short: 'N',
    srcTag: 'N-SUMP',
    dstTag: 'N-ROOF',
    srcPct: 68.5,
    dstPct: 41.5,
    running: true,
    dailyKwh: 18.4,
    monthlyKwh: 512.0,
    runtimeH: 2.6,
  }),
  'BLK-SOUTH': createBlockSystem({
    systemId: 'BLK-SOUTH',
    blockCode: 'South',
    short: 'S',
    srcTag: 'S-SUMP',
    dstTag: 'S-ROOF',
    srcPct: 74.0,
    dstPct: 62.0,
    running: false,
    dailyKwh: 14.2,
    monthlyKwh: 438.5,
    runtimeH: 2.1,
  }),
  'BLK-EAST': createBlockSystem({
    systemId: 'BLK-EAST',
    blockCode: 'East',
    short: 'E',
    srcTag: 'E-SUMP',
    dstTag: 'E-ROOF',
    srcPct: 59.2,
    dstPct: 34.0,
    running: true,
    dailyKwh: 21.6,
    monthlyKwh: 590.2,
    runtimeH: 3.1,
  }),
  'BLK-WEST': createBlockSystem({
    systemId: 'BLK-WEST',
    blockCode: 'West',
    short: 'W',
    srcTag: 'W-SUMP',
    dstTag: 'W-ROOF',
    srcPct: 80.5,
    dstPct: 71.0,
    running: false,
    dailyKwh: 12.8,
    monthlyKwh: 389.0,
    runtimeH: 1.8,
  }),
  'BLK-CENTRAL': createBlockSystem({
    systemId: 'BLK-CENTRAL',
    blockCode: 'Central',
    short: 'C',
    srcTag: 'C-SUMP',
    dstTag: 'C-ROOF',
    srcPct: 64.0,
    dstPct: 48.0,
    running: true,
    dailyKwh: 24.5,
    monthlyKwh: 684.0,
    runtimeH: 3.5,
  }),
};

export const INITIAL_TREND_POINTS: TelemetryTrendPoint[] = [
  {
    time: 'Boot',
    sourceLevel: 64.0,
    destinationLevel: 48.0,
    motorCurrent: 11.4,
    motorPowerKw: 6.96,
    supplyVoltageVolts: 415,
    flowRateLpm: 137.5,
    consumptionLpm: 28.0,
  },
];

// Strictly empty by default — alerts only trigger on excess short-period house water usage
// or when a normal user overrides an Admin/Manager setting.
export const INITIAL_ALARMS: AlarmItem[] = [];

export const DEMO_PROJECTS: ProjectItem[] = [];

export const INITIAL_REPORTS: ReportItem[] = [
  {
    id: 'RPT-BAL-ALL',
    title: '5-Block Water Balance & Motor Power Summary',
    type: 'Operations Summary',
    date: 'Live Calculated',
    equipmentScope: 'North, South, East, West, Central',
    status: 'Ready',
    fileSize: 'Dynamic CSV',
    summary: 'Aggregated sump/roof tank volumes, house totals, and kWh across all 5 blocks.',
    isDemo: true,
  },
];

export const DEMO_REPORTS: ReportItem[] = INITIAL_REPORTS;

export const DEMO_DOCUMENTS: DocumentItem[] = [
  {
    id: 'DOC-101',
    title: 'Dual-Tank WLC Transfer & Multi-House Pipe P&ID',
    category: 'Wiring & P&ID',
    equipmentRef: 'Central Block Rig',
    revision: 'Rev 3.0',
    updatedAt: '2026-12-01',
    fileType: 'SVG / SCADA Ref',
    summary:
      'Complete schematic covering Sump tank, VLV-101 Suction, Pump/Motor IRL Relay, VLV-102 Transfer, Roof tank, VLV-103 Outlet, and 5 Floor Houses.',
  },
  {
    id: 'DOC-102',
    title: 'SOP: Short-Period Water Burst Quota & Cutoff Policy',
    category: 'SOP',
    equipmentRef: 'Houses 1–5',
    revision: 'Rev 1.0',
    updatedAt: '2026-12-01',
    fileType: 'Policy Spec',
    summary:
      'Houses exceeding 120 L inside the short monitoring window receive an automated notice report, get assigned a strict limit, and cut off to 0 L/min once reached.',
  },
  {
    id: 'DOC-103',
    title: 'ESP32 WLC Firmware & EEPROM Persistence Guide',
    category: 'Manual',
    equipmentRef: 'CTRL-C-01',
    revision: 'Rev 2.0',
    updatedAt: '2026-12-01',
    fileType: 'Arduino / NVS',
    summary:
      'Active-LOW relay GPIO 26 mapping, WLC + Cyclic + Daily Schedule + Valve Schedule EEPROM persistence across power loss.',
  },
];

export const INITIAL_ACTIVITIES: ActivityItem[] = [
  {
    id: 'ACT-1',
    timestamp: 'Ready',
    actor: 'WLC Engine',
    action: 'Initialized deterministic monitoring',
    target: 'Central Block · 5 Blocks / 25 Houses Ready',
    category: 'system',
  },
];

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [];

export const INITIAL_VALVE_LOGS: ValveEventLogEntry[] = [];

export const DEFAULT_SETTINGS: AppSettings = {
  organizationName: 'GSV Electrical Enterprises',
  defaultFacilityId: 'BLK-CENTRAL',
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
