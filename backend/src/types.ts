export type EquipmentType = 'Motor' | 'Pump' | 'Tank System' | 'Controller';
export type EquipmentStatus = 'Operational' | 'Standby' | 'Warning' | 'Offline';
export type OperatingMode = 'AUTO' | 'MANUAL';
export type TimingMode = 'WLC' | 'CYCLIC' | 'SEQUENTIAL' | 'SCHEDULE' | 'MANUAL';
export type FlowDirection = 'FORWARD' | 'REVERSE';
export type ValveState = 'OPEN' | 'BLOCKED';
export type PumpRunState = 'RUNNING' | 'STOPPED';
export type AlarmSeverity = 'Critical' | 'Warning' | 'Info';
export type AlarmStatus = 'Active' | 'Acknowledged' | 'Resolved';
export type AlarmCategory =
  | 'EXCESS_WATER_USAGE'
  | 'ADMIN_SETTING_OVERRIDE'
  | 'HARDWARE_PROTECTION_TRIP';
export type ProjectStatus = 'Active' | 'Commissioning' | 'Planning' | 'Completed';
export type ValveRole = 'suction' | 'discharge' | 'outlet';
export type HardwareSystemStatus = 'NORMAL' | 'NO_INPUT' | 'TRIP';
export type WlcSubMode = 'FLOAT' | 'ULTRASONIC';

export interface AuthUser {
  id?: string;
  username: string;
  operatorId: string;
  role: 'Plant Operator' | 'Electrical Engineer' | 'SCADA Administrator';
  userTier?: 'Admin' | 'User';
  facilityAccess: string;
  assignedSystemId?: string;
  assignedHouseId?: string;
  avatarUrl?: string;
}

export interface StoredUserRecord {
  id: string;
  username: string;
  operatorId: string;
  passwordHash: string;
  role: AuthUser['role'];
  userTier: 'Admin' | 'User';
  facilityAccess: string;
  assignedSystemId?: string;
  assignedHouseId?: string;
  avatarUrl?: string;
  createdAt: string;
  lastLoginAt?: string;
}

export interface FloorUserConnection {
  id: string;
  floorLabel: string;
  unitLabel: string;
  userName: string;
  drawingWater: boolean;
  sharePercent: number;
  dailyLiters: number;
  flowRateLpm: number;
  shortWindowLiters: number;
  shortWindowLimitLiters: number;
  assignedLimitLiters: number | null;
  cutoffActive: boolean;
  espDeviceCode?: string;
  violationReportId?: string;
  lastResetAt?: string;
}

export interface TankState {
  id: string;
  tag: string;
  name: string;
  role: string;
  levelPercent: number;
  capacityLiters: number;
  sensorTag: string;
  sensorStatus: 'Nominal' | 'Calibrating' | 'Fault';
  lowThreshold: number;
  highThreshold: number;
  floorUsers: FloorUserConnection[];
}

export interface EnergyMetrics {
  activePowerKw: number;
  apparentPowerKva: number;
  powerFactor: number;
  dailyEnergyKwh: number;
  monthlyEnergyKwh: number;
  estimatedMonthlyCostInr: number;
  runtimeHoursToday: number;
}

export interface ValveScheduleRule {
  enabled: boolean;
  openTime: string;
  closeTime: string;
  label: string;
}

export interface ValveSchedulesConfig {
  suction: ValveScheduleRule;
  discharge: ValveScheduleRule;
  outlet: ValveScheduleRule;
}

export interface ProgramSlot {
  daysMask: number;
  onTime: string;
  offTime: string;
  relays: [boolean, boolean, boolean];
  active: boolean;
}

export interface HardwareProtectionConfig {
  voltageUpper: number;
  voltageLower: number;
  currentUpper: number;
  currentLower: number;
  noInputVoltageV: number;
  iCal: number;
  vRefHigh?: number;
  vRefLow?: number;
}

export interface HardwareTelemetryState {
  status: HardwareSystemStatus;
  tripFlags: {
    vHigh: boolean;
    vLow: boolean;
    iHigh: boolean;
    iLow: boolean;
  };
  tripReason?: string;
  motorRelays: {
    motor1On: boolean;
    motor2On: boolean;
    motor3On: boolean;
  };
  wlcSubMode: WlcSubMode;
  ultrasonicDistanceCm?: number;
  rtcOk?: boolean;
  protection: HardwareProtectionConfig;
  lastHeartbeatAt?: string;
}

export interface AutoControlConfig {
  destLowStartPct: number;
  destHighStopPct: number;
  sourceLowCutoffPct: number;
  timingMode: TimingMode;
  cyclicRunSec: number;
  cyclicRestSec: number;
  cyclePhase: 'RUN' | 'REST';
  cycleRemainingSec: number;
  scheduleOnTime: string;
  scheduleOffTime: string;
  combineWlcWithTimers: boolean;
  valveSchedules?: ValveSchedulesConfig;
  wlcSubMode?: WlcSubMode;
  floatStartLevelM?: number;
  floatEndLevelM?: number;
  ultraStartLevelM?: number;
  ultraEndLevelM?: number;
  wlcRelays?: [boolean, boolean, boolean];
  cyclicOnTimesSec?: [number, number, number];
  cyclicOffTimesSec?: [number, number, number];
  cyclicEnabled?: [boolean, boolean, boolean];
  seqDurationsSec?: [number, number, number];
  seqMotorOrder?: [number, number, number];
  programSlots?: ProgramSlot[];
  adminManagedKeys?: string[];
  lastAdminEditor?: string;
  lastAdminEditAt?: string;
  lastAutoAction: string;
}

export interface EepromSyncState {
  configVersion: number;
  status: 'SYNCED_EEPROM' | 'PENDING_ESP_ACK' | 'AWAITING_HARDWARE';
  lastSavedAt?: string;
  lastBootRestoredAt?: string;
}

export interface ScadaSystemSnapshot {
  systemId: string;
  blockCode: string;
  systemName: string;
  equipmentId: string;
  facilityName: string;
  operatingMode: OperatingMode;
  flowDirection: FlowDirection;
  suctionValveState: ValveState;
  dischargeValveState: ValveState;
  outletValveState: ValveState;
  pumpState: PumpRunState;
  motorState: 'ENERGIZED' | 'IDLE';
  irlRelayState: 'ON' | 'OFF';
  eepromSync: EepromSyncState;
  motorCurrentAmps: number;
  supplyVoltageVolts: number;
  motorPowerKw: number;
  powerFactor: number;
  energy: EnergyMetrics;
  controllerHealth: string;
  controllerTag: string;
  lastUpdated: string;
  sourceTank: TankState;
  destinationTank: TankState;
  autoControl: AutoControlConfig;
  hardware?: HardwareTelemetryState;
  dataSource: 'CONFIGURED' | 'LIVE_HARDWARE';
  isDemo: boolean;
}

export interface ValveEventLogEntry {
  id: string;
  recordedAt?: string;
  timestamp: string;
  operatorId: string;
  systemId: string;
  valveTag: string;
  valveLabel: string;
  action: 'OPENED' | 'CLOSED';
  previousState: ValveState;
  nextState: ValveState;
  snapshot: {
    sourceLevelPct: number;
    destLevelPct: number;
    voltageV: number;
    currentA: number;
    powerKw: number;
    powerFactor: number;
    pumpState: PumpRunState;
    operatingMode: OperatingMode;
    suctionValve: ValveState;
    dischargeValve: ValveState;
    outletValve: ValveState;
  };
}

export interface TelemetryTrendPoint {
  recordedAt?: string;
  time: string;
  sourceLevel: number;
  destinationLevel: number;
  motorCurrent: number;
  motorPowerKw: number;
  supplyVoltageVolts?: number;
  flowRateLpm?: number;
  consumptionLpm?: number;
}

export interface AlarmItem {
  id: string;
  createdAt?: string;
  systemId?: string;
  category?: AlarmCategory;
  severity: AlarmSeverity;
  equipmentId: string;
  equipmentName: string;
  description: string;
  timestamp: string;
  status: AlarmStatus;
  acknowledgedBy?: string;
  isSimulated: boolean;
}

export interface ReportItem {
  id: string;
  createdAt?: string;
  title: string;
  type: 'Excess Usage Notice' | 'Operations Summary' | 'Pump Runtime' | 'Energy Log';
  date: string;
  equipmentScope: string;
  status: 'Ready' | 'Action Required' | 'Archived';
  fileSize: string;
  blockId?: string;
  houseId?: string;
  summary?: string;
  metricsSnapshot?: Record<string, string | number>;
  isDemo: boolean;
}

export interface ProjectItem {
  id: string;
  createdAt?: string;
  name: string;
  location: string;
  status: ProjectStatus;
  associatedEquipment: string[];
  owner: string;
  lastUpdated: string;
  summary: string;
}

export interface ActivityItem {
  id: string;
  createdAt?: string;
  systemId?: string;
  houseId?: string;
  visibility?: 'BLOCK' | 'PRIVATE' | 'COMPLEX';
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  category: 'operation' | 'alarm' | 'project' | 'system';
}

export interface PinAssignment {
  pin: string;
  role: string;
  label?: string;
  activeLow?: boolean;
  enabled?: boolean;
}

export type AppSectionKey =
  | 'waterUsage'
  | 'schedules'
  | 'equipment'
  | 'pairDevice'
  | 'energy'
  | 'analytics'
  | 'alerts'
  | 'reports';

export interface ModHiddenOptions {
  routerSetupBanner: boolean;
  configureToolbar: boolean;
  valveSnapshotLog: boolean;
  energySectionOnOps: boolean;
  trendChartOnOps: boolean;
  pumpTimingCard: boolean;
  manualMotorControls: boolean;
  houseQuotaActions: boolean;
}

export interface ModEspModuleSettings {
  moduleId: string;
  name: string;
  boardType: 'ESP32' | 'ESP8266' | 'RP2040-W';
  enabled: boolean;
  systemId?: string;
  ipAddress?: string;
  macAddress?: string;
  features: {
    ultrasonic: boolean;
    flowSensor: boolean;
    voltageCurrent: boolean;
    relays: boolean;
    valves: boolean;
    eepromSync: boolean;
  };
}

export interface ModConfig {
  disabledSections: Record<AppSectionKey, boolean>;
  hiddenOptions: ModHiddenOptions;
  espModules: Record<string, ModEspModuleSettings>;
}

export interface DiscoveredEspDevice {
  pairingCode: string;
  deviceId: string;
  macAddress?: string;
  mdnsHost?: string;
  ipAddress?: string;
  firmwareVersion?: string;
  rssiDbm?: number;
  lastSeenAt: string;
  connectionMode?: 'AP' | 'STA';
  pairedSystemId?: string;
  pairedHouseId?: string;
  ownerUserId?: string;
  scope: 'BLOCK' | 'HOUSE';
  pinAssignments?: PinAssignment[];
}

export interface NotificationItem {
  id: string;
  createdAt?: string;
  title: string;
  detail: string;
  timestamp: string;
  read: boolean;
  severity: 'info' | 'warning' | 'critical';
}

export interface AppSettings {
  organizationName: string;
  defaultFacilityId: string;
  telemetryIntervalSec: number;
  reducedMotionOverride: boolean;
  compactTables: boolean;
  tankLowWarningPct: number;
  tankHighWarningPct: number;
  confirmValveToggle: boolean;
  notifyCriticalAlarms: boolean;
  notifyModeChanges: boolean;
  notifyOfflineControllers: boolean;
}

export interface HardwareHouseFlowSample {
  houseId?: string;
  unitLabel?: string;
  flowRateLpm: number;
  deltaLiters?: number;
  dailyLiters?: number;
}

export interface HardwareTelemetryPacket {
  systemId?: string;
  deviceId: string;
  voltageV: number;
  currentA: number;
  powerW?: number;
  powerKw?: number;
  powerFactor?: number;
  sourceLevelPct?: number;
  destLevelPct?: number;
  ultrasonicDistanceCm?: number;
  ultrasonicDistanceM?: number;
  ultraStartLevelM?: number;
  ultraEndLevelM?: number;
  motorRunning?: boolean;
  motor1On?: boolean;
  motor2On?: boolean;
  motor3On?: boolean;
  suctionValve?: ValveState;
  dischargeValve?: ValveState;
  outletValve?: ValveState;
  operatingMode?: OperatingMode;
  timingMode?: TimingMode;
  hardwareState?: HardwareSystemStatus;
  vHigh?: boolean;
  vLow?: boolean;
  iHigh?: boolean;
  iLow?: boolean;
  rtcOk?: boolean;
  wlcSubMode?: WlcSubMode;
  houseFlows?: HardwareHouseFlowSample[];
  eepromSaved?: boolean;
  ackConfigVersion?: number;
  bootRestored?: boolean;
}

export interface HardwareCommand {
  id: string;
  systemId: string;
  createdAt: string;
  kind:
    | 'PUMP'
    | 'VALVE'
    | 'MODE'
    | 'DIRECTION'
    | 'AUTO_CONFIG'
    | 'PROTECTION_CONFIG'
    | 'CALIBRATION'
    | 'PIN_ASSIGNMENT'
    | 'ESP_MODULE_CONFIG';
  payload: Record<string, unknown>;
}

export interface PersistedDatabase {
  schemaVersion: number;
  authSecret: string;
  users: StoredUserRecord[];
  scadaSystems: Record<string, ScadaSystemSnapshot>;
  valveLogs: ValveEventLogEntry[];
  alarms: AlarmItem[];
  reports: ReportItem[];
  projects: ProjectItem[];
  activities: ActivityItem[];
  notifications: NotificationItem[];
  settings: AppSettings;
  modConfig?: ModConfig;
  discoveredEsps?: DiscoveredEspDevice[];
  trendHistory: TelemetryTrendPoint[];
  blockTrends: Record<string, TelemetryTrendPoint[]>;
}
