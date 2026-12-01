export type EquipmentType = 'Motor' | 'Pump' | 'Tank System' | 'Controller';
export type EquipmentStatus = 'Operational' | 'Standby' | 'Warning' | 'Offline';
export type OperatingMode = 'AUTO' | 'MANUAL';
export type TimingMode = 'WLC' | 'CYCLIC' | 'SCHEDULE' | 'MANUAL';
export type FlowDirection = 'FORWARD' | 'REVERSE';
export type ValveState = 'OPEN' | 'BLOCKED';
export type PumpRunState = 'RUNNING' | 'STOPPED';
export type AlarmSeverity = 'Critical' | 'Warning' | 'Info';
export type AlarmStatus = 'Active' | 'Acknowledged' | 'Resolved';
export type AlarmCategory = 'EXCESS_WATER_USAGE' | 'ADMIN_SETTING_OVERRIDE';
export type ProjectStatus = 'Active' | 'Commissioning' | 'Planning' | 'Completed';
export type ValveRole = 'suction' | 'discharge' | 'outlet';

export interface AuthUser {
  id?: string;
  username: string;
  operatorId: string;
  role: 'Plant Operator' | 'Electrical Engineer' | 'SCADA Administrator';
  userTier?: 'Admin' | 'User';
  facilityAccess: string;
}

export interface StoredUserRecord {
  id: string;
  username: string;
  operatorId: string;
  passwordHash: string;
  role: AuthUser['role'];
  userTier: 'Admin' | 'User';
  facilityAccess: string;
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
  blockCode: 'North' | 'South' | 'East' | 'West' | 'Central';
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
  dataSource: 'BACKEND_SIMULATED' | 'LIVE_HARDWARE';
  isDemo: boolean;
}

export interface ValveEventLogEntry {
  id: string;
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
  isDemo: true;
}

export interface ProjectItem {
  id: string;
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
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  category: 'operation' | 'alarm' | 'project' | 'system';
}

export interface NotificationItem {
  id: string;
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
  motorRunning?: boolean;
  suctionValve?: ValveState;
  dischargeValve?: ValveState;
  outletValve?: ValveState;
  operatingMode?: OperatingMode;
  eepromSaved?: boolean;
  ackConfigVersion?: number;
  bootRestored?: boolean;
}

export interface HardwareCommand {
  id: string;
  systemId: string;
  createdAt: string;
  kind: 'PUMP' | 'VALVE' | 'MODE' | 'DIRECTION' | 'AUTO_CONFIG';
  payload: Record<string, unknown>;
}
