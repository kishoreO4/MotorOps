import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../services/authService.js';
import type {
  ActivityItem,
  AlarmCategory,
  AlarmItem,
  AlarmSeverity,
  AppSettings,
  AuthUser,
  AutoControlConfig,
  FlowDirection,
  FloorUserConnection,
  HardwareCommand,
  HardwareTelemetryPacket,
  NotificationItem,
  OperatingMode,
  ProjectItem,
  PumpRunState,
  ReportItem,
  ScadaSystemSnapshot,
  StoredUserRecord,
  TelemetryTrendPoint,
  ValveEventLogEntry,
  ValveRole,
  ValveSchedulesConfig,
  ValveState,
} from '../types.js';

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
  trendHistory: TelemetryTrendPoint[];
  blockTrends: Record<string, TelemetryTrendPoint[]>;
}

const SCHEMA_VERSION = 4;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

let seqCounter = 100;
function nextId(prefix: string): string {
  seqCounter += 1;
  return `${prefix}-${Date.now()}-${seqCounter}`;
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
  const powerKw = params.running ? computePowerKw(voltage, current, pf) : 0.0;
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
    controllerHealth: 'Backend Active (Simulated)',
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

function defaultData(): PersistedDatabase {
  const systems: Record<string, ScadaSystemSnapshot> = {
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

  const blockTrends: Record<string, TelemetryTrendPoint[]> = {};
  for (const [id, sys] of Object.entries(systems)) {
    const drawSum = sys.destinationTank.floorUsers.reduce((a, h) => a + h.flowRateLpm, 0);
    blockTrends[id] = [
      {
        time: 'Boot',
        sourceLevel: sys.sourceTank.levelPercent,
        destinationLevel: sys.destinationTank.levelPercent,
        motorCurrent: sys.motorCurrentAmps,
        motorPowerKw: sys.motorPowerKw,
        supplyVoltageVolts: sys.supplyVoltageVolts,
        flowRateLpm: sys.pumpState === 'RUNNING' ? 137.5 : 0,
        consumptionLpm: Number(drawSum.toFixed(1)),
      },
    ];
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    authSecret: process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
    users: [
      {
        id: 'USR-1',
        username: 'resident',
        operatorId: 'Resident User',
        passwordHash: hashPassword('user123'),
        role: 'Plant Operator',
        userTier: 'User',
        facilityAccess: 'Apartment Complex · 5 Blocks',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'USR-2',
        username: 'manager',
        operatorId: 'Complex Manager',
        passwordHash: hashPassword('admin123'),
        role: 'SCADA Administrator',
        userTier: 'Admin',
        facilityAccess: 'Apartment Complex · 5 Blocks',
        createdAt: new Date().toISOString(),
      },
    ],
    scadaSystems: systems,
    valveLogs: [],
    // Zero fake alarms on startup — only populated by real excess short-period water usage
    // or normal-user modification of Admin/Manager settings.
    alarms: [],
    reports: [
      {
        id: 'RPT-BAL-ALL',
        title: '5-Block Water Balance & Motor Power Summary',
        type: 'Operations Summary',
        date: new Date().toISOString().slice(0, 10),
        equipmentScope: 'North, South, East, West, Central',
        status: 'Ready',
        fileSize: 'Dynamic CSV',
        summary: 'Aggregated sump/roof tank volumes, house totals, and kWh across all 5 blocks.',
        isDemo: true,
      },
    ],
    projects: [],
    activities: [
      {
        id: 'ACT-1',
        timestamp: 'Ready',
        actor: 'WLC Engine',
        action: 'Initialized deterministic SCADA monitoring',
        target: 'Central Block · 5 Blocks / 25 Houses Ready',
        category: 'system',
      },
    ],
    notifications: [],
    settings: {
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
    },
    trendHistory: blockTrends['BLK-CENTRAL'],
    blockTrends,
  };
}

function loadDatabase(): PersistedDatabase {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const initial = defaultData();
      fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
    if (
      parsed.schemaVersion !== SCHEMA_VERSION ||
      !parsed.authSecret ||
      !Array.isArray(parsed.users) ||
      !parsed.reports ||
      !parsed.blockTrends ||
      !parsed.scadaSystems?.['BLK-CENTRAL']?.autoControl?.valveSchedules
    ) {
      const reset = defaultData();
      fs.writeFileSync(STORE_PATH, JSON.stringify(reset, null, 2), 'utf8');
      return reset;
    }
    return parsed as PersistedDatabase;
  } catch {
    return defaultData();
  }
}

function isNowInScheduleWindow(onTime: string, offTime: string): boolean {
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  const [onH, onM] = onTime.split(':').map((v) => Number(v) || 0);
  const [offH, offM] = offTime.split(':').map((v) => Number(v) || 0);
  const onMin = onH * 60 + onM;
  const offMin = offH * 60 + offM;
  if (onMin < offMin) return curMin >= onMin && curMin < offMin;
  if (onMin > offMin) return curMin >= onMin || curMin < offMin;
  return false;
}

function computePowerKw(voltageV: number, currentA: number, pf: number): number {
  if (currentA <= 0.05) return 0;
  return Number(((Math.sqrt(3) * voltageV * currentA * pf) / 1000).toFixed(2));
}

export class StateStore {
  public db: PersistedDatabase;
  public lastHardwareSeenAt: Record<string, number> = {};
  public pendingCommands: HardwareCommand[] = [];
  private hardwareTimeoutMs: number;

  constructor(hardwareTimeoutMs = 15000) {
    this.db = loadDatabase();
    this.hardwareTimeoutMs = hardwareTimeoutMs;
  }

  public persist(): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(this.db, null, 2), 'utf8');
    } catch (err) {
      console.error('[StateStore] Persist failed:', err);
    }
  }

  public getJwtSecret(): string {
    return process.env.JWT_SECRET?.trim() || this.db.authSecret;
  }

  public toPublicAuthUser(rec: StoredUserRecord): AuthUser {
    return {
      id: rec.id,
      username: rec.username,
      operatorId: rec.operatorId,
      role: rec.role,
      userTier: rec.userTier,
      facilityAccess: rec.facilityAccess,
    };
  }

  public registerUser(params: {
    username: string;
    password: string;
    userTier?: 'Admin' | 'User';
  }): { user: StoredUserRecord } | { error: string; status: number } {
    const cleanUsername = params.username.trim();
    if (cleanUsername.length < 2) {
      return { error: 'Name / username must be at least 2 characters.', status: 400 };
    }
    if (params.password.length < 4) {
      return { error: 'Password must be at least 4 characters.', status: 400 };
    }
    const exists = this.db.users.find(
      (u) => u.username.toLowerCase() === cleanUsername.toLowerCase()
    );
    if (exists) {
      return { error: `Account "${cleanUsername}" already exists. Sign in instead.`, status: 409 };
    }

    const tier: 'Admin' | 'User' = params.userTier === 'Admin' ? 'Admin' : 'User';
    const record: StoredUserRecord = {
      id: nextId('USR'),
      username: cleanUsername,
      operatorId: cleanUsername,
      passwordHash: hashPassword(params.password),
      role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
      userTier: tier,
      facilityAccess: 'Apartment Complex · 5 Blocks',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    };
    this.db.users.push(record);
    this.addActivity(record.operatorId, 'Registered new account', `${tier} Access`, 'system');
    this.persist();
    return { user: record };
  }

  public authenticateUser(params: {
    username: string;
    password: string;
  }): StoredUserRecord | null {
    const clean = params.username.trim().toLowerCase();
    const match = this.db.users.find(
      (u) => u.username.toLowerCase() === clean || u.operatorId.toLowerCase() === clean
    );
    if (!match) return null;
    if (!verifyPassword(params.password, match.passwordHash)) return null;
    match.lastLoginAt = new Date().toISOString();
    this.persist();
    return match;
  }

  public findUserById(id: string): StoredUserRecord | null {
    return this.db.users.find((u) => u.id === id) ?? null;
  }

  public isHardwareLive(systemId: string): boolean {
    const lastSeen = this.lastHardwareSeenAt[systemId];
    return typeof lastSeen === 'number' && Date.now() - lastSeen <= this.hardwareTimeoutMs;
  }

  public addActivity(
    actor: string,
    action: string,
    target: string,
    category: ActivityItem['category']
  ): void {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    this.db.activities = [
      {
        id: nextId('ACT'),
        timestamp,
        actor,
        action,
        target,
        category,
      },
      ...this.db.activities.slice(0, 19),
    ];
  }

  public pushStrictAlarm(params: {
    category: AlarmCategory;
    severity: AlarmSeverity;
    equipmentId: string;
    equipmentName: string;
    description: string;
    notifTitle: string;
    notifDetail: string;
  }): AlarmItem {
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const alarm: AlarmItem = {
      id: nextId('ALM'),
      category: params.category,
      severity: params.severity,
      equipmentId: params.equipmentId,
      equipmentName: params.equipmentName,
      description: params.description,
      timestamp: nowLabel,
      status: 'Active',
      isSimulated: true,
    };
    this.db.alarms = [alarm, ...this.db.alarms.slice(0, 49)];
    this.db.notifications = [
      {
        id: nextId('NOTIF'),
        title: params.notifTitle,
        detail: params.notifDetail,
        timestamp: shortTime,
        read: false,
        severity: params.severity === 'Critical' ? 'critical' : 'warning',
      },
      ...this.db.notifications.slice(0, 29),
    ];
    this.addActivity('Alert Engine', params.notifTitle, params.equipmentName, 'alarm');
    return alarm;
  }

  private checkAdminOverride(
    sys: ScadaSystemSnapshot,
    settingKey: string,
    settingLabel: string,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): void {
    const isAdmin = userTier === 'Admin';
    const managed = sys.autoControl.adminManagedKeys ?? [];
    if (isAdmin) {
      const nextKeys = managed.includes(settingKey) ? managed : [...managed, settingKey];
      sys.autoControl = {
        ...sys.autoControl,
        adminManagedKeys: nextKeys,
        lastAdminEditor: operatorId,
        lastAdminEditAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      return;
    }

    // Rule 2: Normal user changed a setting managed/configured by Admin/Manager
    if (managed.includes(settingKey) || managed.length > 0) {
      const adminActor = sys.autoControl.lastAdminEditor ?? 'Admin / Manager';
      this.pushStrictAlarm({
        category: 'ADMIN_SETTING_OVERRIDE',
        severity: 'Warning',
        equipmentId: sys.systemId,
        equipmentName: `${sys.blockCode} Block`,
        description: `Normal user "${operatorId}" changed ${settingLabel} configured by ${adminActor}.`,
        notifTitle: `Admin Setting Changed (${sys.blockCode})`,
        notifDetail: `${operatorId} altered ${settingLabel} set by ${adminActor}.`,
      });
    }
  }

  private queueHardwareCommand(
    systemId: string,
    kind: HardwareCommand['kind'],
    payload: Record<string, unknown>
  ): HardwareCommand {
    const sys = this.db.scadaSystems[systemId];
    const nextVersion = (sys?.eepromSync?.configVersion ?? 1) + 1;
    if (sys) {
      sys.eepromSync = {
        ...sys.eepromSync,
        configVersion: nextVersion,
        status: this.isHardwareLive(systemId) ? 'PENDING_ESP_ACK' : 'AWAITING_HARDWARE',
      };
    }

    const cmd: HardwareCommand = {
      id: nextId('CMD'),
      systemId,
      createdAt: new Date().toISOString(),
      kind,
      payload: {
        ...payload,
        configVersion: nextVersion,
        persistToEeprom: true,
      },
    };
    this.pendingCommands.push(cmd);
    if (this.pendingCommands.length > 50) {
      this.pendingCommands = this.pendingCommands.slice(-50);
    }
    return cmd;
  }

  public getEspConfigBundle(systemId: string): Record<string, unknown> | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    return {
      systemId: sys.systemId,
      configVersion: sys.eepromSync?.configVersion ?? 1,
      persistToEeprom: true,
      operatingMode: sys.operatingMode,
      timingMode: sys.autoControl.timingMode,
      flowDirection: sys.flowDirection,
      pumpEnabled: sys.pumpState === 'RUNNING',
      irlRelayState: sys.irlRelayState,
      suctionValve: sys.suctionValveState,
      dischargeValve: sys.dischargeValveState,
      outletValve: sys.outletValveState,
      destLowStartPct: sys.autoControl.destLowStartPct,
      destHighStopPct: sys.autoControl.destHighStopPct,
      sourceLowCutoffPct: sys.autoControl.sourceLowCutoffPct,
      cyclicRunSec: sys.autoControl.cyclicRunSec,
      cyclicRestSec: sys.autoControl.cyclicRestSec,
      scheduleOnTime: sys.autoControl.scheduleOnTime,
      scheduleOffTime: sys.autoControl.scheduleOffTime,
      combineWlcWithTimers: sys.autoControl.combineWlcWithTimers,
      valveSchedules: sys.autoControl.valveSchedules,
    };
  }

  public drainCommands(systemId?: string): HardwareCommand[] {
    if (!systemId) {
      const all = [...this.pendingCommands];
      this.pendingCommands = [];
      return all;
    }
    const matching = this.pendingCommands.filter((c) => c.systemId === systemId);
    this.pendingCommands = this.pendingCommands.filter((c) => c.systemId !== systemId);
    return matching;
  }

  private evaluateHouseQuota(
    sys: ScadaSystemSnapshot,
    house: FloorUserConnection,
    nextDaily: number,
    nextShortWin: number
  ): FloorUserConnection {
    const todayDate = new Date().toISOString().slice(0, 10);
    let nextLimit = house.assignedLimitLiters;
    let nextCutoff = house.cutoffActive;
    let nextReportId = house.violationReportId;

    if (nextLimit === null && nextShortWin >= house.shortWindowLimitLiters) {
      nextLimit = Math.round(nextDaily + 30);
      nextReportId = nextId('RPT-EXC');
      const report: ReportItem = {
        id: nextReportId,
        title: `Excess Short-Period Water Notice — ${house.userName}`,
        type: 'Excess Usage Notice',
        date: todayDate,
        equipmentScope: `${sys.blockCode} Block · ${house.userName} (${house.floorLabel})`,
        status: 'Action Required',
        fileSize: 'Live Report',
        blockId: sys.systemId,
        houseId: house.id,
        summary: `${house.userName} drew ${nextShortWin.toFixed(1)} L inside the short monitoring window (limit ${house.shortWindowLimitLiters} L). Assigned hard cap: ${nextLimit} L.`,
        metricsSnapshot: {
          block: `${sys.blockCode} Block`,
          house: house.userName,
          shortWindowLiters: nextShortWin,
          totalConsumedLiters: nextDaily,
          assignedLimitLiters: nextLimit,
        },
        isDemo: true,
      };
      this.db.reports = [report, ...this.db.reports.slice(0, 49)];
      this.pushStrictAlarm({
        category: 'EXCESS_WATER_USAGE',
        severity: 'Warning',
        equipmentId: house.unitLabel,
        equipmentName: `${sys.blockCode} Block · ${house.userName}`,
        description: `Excess water used in short window (${nextShortWin.toFixed(0)} L / ${house.shortWindowLimitLiters} L). Report ${nextReportId} issued & limit set to ${nextLimit} L.`,
        notifTitle: `Excess Water Usage: ${house.userName}`,
        notifDetail: `Burst ${nextShortWin.toFixed(0)} L triggered quota limit ${nextLimit} L.`,
      });
    }

    if (nextLimit !== null && nextDaily >= nextLimit && !nextCutoff) {
      nextCutoff = true;
      this.pushStrictAlarm({
        category: 'EXCESS_WATER_USAGE',
        severity: 'Critical',
        equipmentId: house.unitLabel,
        equipmentName: `${sys.blockCode} Block · ${house.userName}`,
        description: `${house.userName} reached assigned limit (${nextLimit} L). Water supply shut off (0 L/min).`,
        notifTitle: `Water Cutoff Active: ${house.userName}`,
        notifDetail: `Reached ${nextLimit} L quota limit — supply closed.`,
      });
    }

    return {
      ...house,
      dailyLiters: nextDaily,
      shortWindowLiters: nextShortWin,
      assignedLimitLiters: nextLimit,
      cutoffActive: nextCutoff,
      drawingWater: nextCutoff ? false : house.drawingWater,
      flowRateLpm: nextCutoff ? 0 : house.flowRateLpm,
      violationReportId: nextReportId,
    };
  }

  public stepSimulationTick(activeSystemId = 'BLK-CENTRAL'): void {
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    for (const [sysId, prev] of Object.entries(this.db.scadaSystems)) {
      if (this.isHardwareLive(sysId)) {
        prev.dataSource = 'LIVE_HARDWARE';
        prev.isDemo = false;
        prev.controllerHealth = 'Live Hardware Connected';
        continue;
      }

      prev.dataSource = 'BACKEND_SIMULATED';
      prev.isDemo = true;
      prev.controllerHealth = 'Backend Active (Simulated)';

      // 1. Evaluate Scheduled Valve Control (VLV-101, VLV-102, VLV-103)
      let nextSuction = prev.suctionValveState;
      let nextDischarge = prev.dischargeValveState;
      let nextOutlet = prev.outletValveState;
      const vs = prev.autoControl.valveSchedules;
      if (vs) {
        if (vs.suction.enabled) {
          nextSuction = isNowInScheduleWindow(vs.suction.openTime, vs.suction.closeTime)
            ? 'OPEN'
            : 'BLOCKED';
        }
        if (vs.discharge.enabled) {
          nextDischarge = isNowInScheduleWindow(vs.discharge.openTime, vs.discharge.closeTime)
            ? 'OPEN'
            : 'BLOCKED';
        }
        if (vs.outlet.enabled) {
          nextOutlet = isNowInScheduleWindow(vs.outlet.openTime, vs.outlet.closeTime)
            ? 'OPEN'
            : 'BLOCKED';
        }
      }

      const valvesOpenForTransfer = nextSuction === 'OPEN' && nextDischarge === 'OPEN';

      let nextPumpState = prev.pumpState;
      let nextAutoAction = prev.autoControl.lastAutoAction;
      let nextSource = prev.sourceTank.levelPercent;
      let nextDest = prev.destinationTank.levelPercent;
      let nextPhase = prev.autoControl.cyclePhase ?? 'RUN';
      let nextRemSec = prev.autoControl.cycleRemainingSec ?? 24;
      const tickSec = Math.max(1, this.db.settings.telemetryIntervalSec || 2);
      const timingMode = prev.autoControl.timingMode ?? 'WLC';
      const combineWlc = prev.autoControl.combineWlcWithTimers ?? true;

      if (prev.operatingMode === 'AUTO' && timingMode !== 'MANUAL') {
        const wlcLowCutoffHit =
          prev.flowDirection === 'FORWARD'
            ? nextSource <= prev.autoControl.sourceLowCutoffPct
            : nextDest <= prev.autoControl.destLowStartPct;
        const wlcHighTargetHit =
          prev.flowDirection === 'FORWARD'
            ? nextDest >= prev.autoControl.destHighStopPct
            : nextSource >= 90;

        if (!valvesOpenForTransfer) {
          nextPumpState = 'STOPPED';
          nextAutoAction = 'UI/Scheduled valve closed → IRL Motor Relay OFF';
        } else if (timingMode === 'CYCLIC') {
          nextRemSec = nextRemSec - tickSec;
          if (nextRemSec <= 0) {
            if (nextPhase === 'RUN') {
              nextPhase = 'REST';
              nextRemSec = Math.max(4, prev.autoControl.cyclicRestSec || 16);
            } else {
              nextPhase = 'RUN';
              nextRemSec = Math.max(4, prev.autoControl.cyclicRunSec || 24);
            }
          }
          if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
            nextPumpState = 'STOPPED';
            nextAutoAction = wlcHighTargetHit
              ? `Cyclic paused by WLC: ${prev.destinationTank.tag} reached ${prev.autoControl.destHighStopPct}%`
              : `Cyclic paused by WLC: ${prev.sourceTank.tag} dry cutoff`;
          } else {
            nextPumpState = nextPhase === 'RUN' ? 'RUNNING' : 'STOPPED';
            nextAutoAction = `Cyclic ${nextPhase} phase · ${nextRemSec}s remaining`;
          }
        } else if (timingMode === 'SCHEDULE') {
          const inWindow = isNowInScheduleWindow(
            prev.autoControl.scheduleOnTime ?? '06:00',
            prev.autoControl.scheduleOffTime ?? '22:00'
          );
          if (!inWindow) {
            nextPumpState = 'STOPPED';
            nextAutoAction = `Outside daily schedule (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
          } else if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
            nextPumpState = 'STOPPED';
            nextAutoAction = `Schedule active · WLC safety cutoff (${prev.destinationTank.tag} at limit)`;
          } else {
            nextPumpState = 'RUNNING';
            nextAutoAction = `Daily schedule active (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
          }
        } else {
          if (wlcLowCutoffHit && nextPumpState === 'RUNNING') {
            nextPumpState = 'STOPPED';
            nextAutoAction = `WLC Auto-stopped: ${prev.sourceTank.tag} low cutoff`;
          } else if (wlcHighTargetHit && nextPumpState === 'RUNNING') {
            nextPumpState = 'STOPPED';
            nextAutoAction = `WLC Auto-stopped: ${prev.destinationTank.tag} reached ${prev.autoControl.destHighStopPct}%`;
          } else if (
            nextDest <= prev.autoControl.destLowStartPct &&
            nextSource > prev.autoControl.sourceLowCutoffPct + 5 &&
            nextPumpState === 'STOPPED'
          ) {
            nextPumpState = 'RUNNING';
            nextAutoAction = `WLC Auto-started: ${prev.destinationTank.tag} ≤ ${prev.autoControl.destLowStartPct}%`;
          }
        }
      }

      const isTransferring = valvesOpenForTransfer && nextPumpState === 'RUNNING';
      const irlRelayState: 'ON' | 'OFF' = isTransferring ? 'ON' : 'OFF';
      if (isTransferring) {
        if (prev.flowDirection === 'REVERSE') {
          nextDest = Math.max(12, nextDest - 0.55);
          nextSource = Math.min(96, nextSource + 0.55);
        } else {
          nextSource = Math.max(12, nextSource - 0.55);
          nextDest = Math.min(96, nextDest + 0.55);
        }
      }

      // 2. Deterministic House Water Consumption & Short-Window Quota Evaluation
      let totalDrawLitersThisTick = 0;
      const nextDestHouses = prev.destinationTank.floorUsers.map((house) => {
        if (house.cutoffActive) {
          return { ...house, drawingWater: false, flowRateLpm: 0 };
        }
        const effectiveFlow =
          nextOutlet === 'OPEN' && house.drawingWater && nextDest > 15 ? house.flowRateLpm : 0;
        const drawLiters = Number(((effectiveFlow * tickSec) / 60).toFixed(2));
        totalDrawLitersThisTick += drawLiters;

        const nextDaily = Number((house.dailyLiters + drawLiters).toFixed(1));
        const nextShortWin = Number(
          Math.max(0, house.shortWindowLiters + drawLiters - 0.35).toFixed(1)
        );
        return this.evaluateHouseQuota(prev, house, nextDaily, nextShortWin);
      });

      if (nextOutlet === 'OPEN' && totalDrawLitersThisTick > 0) {
        const pctDrain = (totalDrawLitersThisTick / prev.destinationTank.capacityLiters) * 100;
        nextDest = Math.max(15, nextDest - Math.max(0.05, pctDrain * 8));
      }
      if (!isTransferring && nextSource < 74) {
        nextSource = Math.min(78, nextSource + 0.5);
      }

      // Deterministic electrical telemetry (NO Math.random)
      const voltage = 415;
      const current = irlRelayState === 'ON' ? 11.4 : 0.0;
      const pf = irlRelayState === 'ON' ? 0.85 : 0.0;
      const powerKw = computePowerKw(voltage, current, pf);
      const kva = pf > 0 ? Number((powerKw / pf).toFixed(2)) : 0;
      const kwhDelta = powerKw > 0 ? Number((powerKw * (tickSec / 3600)).toFixed(4)) : 0;
      const runtimeDelta = irlRelayState === 'ON' ? Number((tickSec / 3600).toFixed(4)) : 0;

      const updatedBlock: ScadaSystemSnapshot = {
        ...prev,
        suctionValveState: nextSuction,
        dischargeValveState: nextDischarge,
        outletValveState: nextOutlet,
        pumpState: nextPumpState,
        motorState: irlRelayState === 'ON' ? 'ENERGIZED' : 'IDLE',
        irlRelayState,
        supplyVoltageVolts: voltage,
        motorCurrentAmps: current,
        motorPowerKw: powerKw,
        powerFactor: pf,
        energy: {
          ...prev.energy,
          activePowerKw: powerKw,
          apparentPowerKva: kva,
          powerFactor: pf,
          dailyEnergyKwh: Number((prev.energy.dailyEnergyKwh + kwhDelta).toFixed(3)),
          monthlyEnergyKwh: Number((prev.energy.monthlyEnergyKwh + kwhDelta).toFixed(2)),
          estimatedMonthlyCostInr: Math.round((prev.energy.monthlyEnergyKwh + kwhDelta) * 8.5),
          runtimeHoursToday: Number((prev.energy.runtimeHoursToday + runtimeDelta).toFixed(2)),
        },
        lastUpdated: nowLabel,
        sourceTank: {
          ...prev.sourceTank,
          levelPercent: Number(nextSource.toFixed(1)),
        },
        destinationTank: {
          ...prev.destinationTank,
          levelPercent: Number(nextDest.toFixed(1)),
          floorUsers: nextDestHouses,
        },
        autoControl: {
          ...prev.autoControl,
          cyclePhase: nextPhase,
          cycleRemainingSec: nextRemSec,
          lastAutoAction: nextAutoAction,
        },
      };

      this.db.scadaSystems[sysId] = updatedBlock;

      const totalHouseFlow = nextDestHouses.reduce((acc, h) => acc + h.flowRateLpm, 0);
      const blockPoint: TelemetryTrendPoint = {
        time: nowLabel,
        sourceLevel: updatedBlock.sourceTank.levelPercent,
        destinationLevel: updatedBlock.destinationTank.levelPercent,
        motorCurrent: updatedBlock.motorCurrentAmps,
        motorPowerKw: updatedBlock.motorPowerKw,
        supplyVoltageVolts: updatedBlock.supplyVoltageVolts,
        flowRateLpm: irlRelayState === 'ON' ? 137.5 : 0,
        consumptionLpm: Number(totalHouseFlow.toFixed(1)),
      };
      const existingSeries = this.db.blockTrends[sysId] ?? [];
      this.db.blockTrends[sysId] = [...existingSeries.slice(-23), blockPoint];
    }

    const activeTrend = this.db.blockTrends[activeSystemId];
    if (activeTrend) {
      this.db.trendHistory = activeTrend.slice(-15);
    }
  }

  public triggerHouseBurst(
    systemId: string,
    houseId: string,
    burstLiters = 130
  ): ScadaSystemSnapshot | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const nextHouses = sys.destinationTank.floorUsers.map((house) => {
      if (house.id !== houseId && house.unitLabel !== houseId) return house;
      const nextDaily = Number((house.dailyLiters + burstLiters).toFixed(1));
      const nextShortWin = Number((house.shortWindowLiters + burstLiters).toFixed(1));
      return this.evaluateHouseQuota(sys, { ...house, drawingWater: true, flowRateLpm: 14.0 }, nextDaily, nextShortWin);
    });

    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: { ...sys.destinationTank, floorUsers: nextHouses },
    };
    this.db.scadaSystems[systemId] = updated;
    this.persist();
    return updated;
  }

  public resetHouseLimit(
    systemId: string,
    houseId: string,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): ScadaSystemSnapshot | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    this.checkAdminOverride(sys, 'houseQuota', `House Quota Cutoff (${houseId})`, operatorId, userTier);

    const nextHouses = sys.destinationTank.floorUsers.map((house) => {
      if (house.id !== houseId && house.unitLabel !== houseId) return house;
      return {
        ...house,
        assignedLimitLiters: null,
        cutoffActive: false,
        shortWindowLiters: 8,
        drawingWater: true,
        flowRateLpm: 6.5,
        lastResetAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    });

    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: { ...sys.destinationTank, floorUsers: nextHouses },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Reset water quota for ${houseId}`, `${sys.blockCode} Block`, 'operation');
    this.persist();
    return updated;
  }

  public setValveState(
    systemId: string,
    valveRole: ValveRole,
    nextState: ValveState,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; logEntry: ValveEventLogEntry; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const valveTag =
      valveRole === 'suction' ? 'VLV-101' : valveRole === 'discharge' ? 'VLV-102' : 'VLV-103';
    const valveLabel =
      valveRole === 'suction' ? 'Suction' : valveRole === 'discharge' ? 'Transfer' : 'Outlet';

    this.checkAdminOverride(sys, 'valveControl', `Valve ${valveTag} (${valveLabel})`, operatorId, userTier);

    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const field =
      valveRole === 'suction'
        ? 'suctionValveState'
        : valveRole === 'discharge'
          ? 'dischargeValveState'
          : 'outletValveState';

    const previousState = sys[field];
    const nextSuction = valveRole === 'suction' ? nextState : sys.suctionValveState;
    const nextDischarge = valveRole === 'discharge' ? nextState : sys.dischargeValveState;
    const nextOutlet = valveRole === 'outlet' ? nextState : sys.outletValveState;

    const logEntry: ValveEventLogEntry = {
      id: nextId('VLOG'),
      timestamp: nowTime,
      operatorId,
      systemId,
      valveTag,
      valveLabel,
      action: nextState === 'OPEN' ? 'OPENED' : 'CLOSED',
      previousState,
      nextState,
      snapshot: {
        sourceLevelPct: sys.sourceTank.levelPercent,
        destLevelPct: sys.destinationTank.levelPercent,
        voltageV: sys.supplyVoltageVolts,
        currentA: sys.motorCurrentAmps,
        powerKw: sys.motorPowerKw,
        powerFactor: sys.powerFactor,
        pumpState: sys.pumpState,
        operatingMode: sys.operatingMode,
        suctionValve: nextSuction,
        dischargeValve: nextDischarge,
        outletValve: nextOutlet,
      },
    };

    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      [field]: nextState,
      irlRelayState:
        sys.pumpState === 'RUNNING' && nextSuction === 'OPEN' && nextDischarge === 'OPEN'
          ? 'ON'
          : 'OFF',
      motorState:
        sys.pumpState === 'RUNNING' && nextSuction === 'OPEN' && nextDischarge === 'OPEN'
          ? 'ENERGIZED'
          : 'IDLE',
      lastUpdated: nowTime,
    };

    this.db.scadaSystems[systemId] = updatedSystem;
    this.db.valveLogs = [logEntry, ...this.db.valveLogs.slice(0, 199)];
    this.addActivity(
      operatorId,
      nextState === 'OPEN' ? `Opened valve ${valveTag}` : `Closed valve ${valveTag}`,
      `${sys.blockCode} Block · ${valveTag}`,
      'operation'
    );
    const command = this.queueHardwareCommand(systemId, 'VALVE', {
      valveRole,
      valveTag,
      state: nextState,
    });
    this.persist();

    return { system: updatedSystem, logEntry, command };
  }

  public setPumpState(
    systemId: string,
    nextState: PumpRunState,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    this.checkAdminOverride(sys, 'pumpControl', `Motor/Pump Drive (${nextState})`, operatorId, userTier);

    const valvesOpen =
      sys.suctionValveState === 'OPEN' && sys.dischargeValveState === 'OPEN';
    const irlOn = nextState === 'RUNNING' && valvesOpen;
    const nextCurrent = irlOn ? 11.4 : 0.0;
    const nextPf = irlOn ? 0.85 : 0.0;
    const nextPower = computePowerKw(sys.supplyVoltageVolts, nextCurrent, nextPf);

    const updated: ScadaSystemSnapshot = {
      ...sys,
      pumpState: nextState,
      motorState: irlOn ? 'ENERGIZED' : 'IDLE',
      irlRelayState: irlOn ? 'ON' : 'OFF',
      motorCurrentAmps: nextCurrent,
      powerFactor: nextPf,
      motorPowerKw: nextPower,
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(
      operatorId,
      nextState === 'RUNNING' ? 'Started motor/pump drive' : 'Stopped motor/pump drive',
      `${sys.blockCode} Block`,
      'operation'
    );
    const command = this.queueHardwareCommand(systemId, 'PUMP', { state: nextState });
    this.persist();
    return { system: updated, command };
  }

  public setOperatingMode(
    systemId: string,
    nextMode: OperatingMode,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    this.checkAdminOverride(sys, 'operatingMode', `Operating Mode (${nextMode})`, operatorId, userTier);

    const updated: ScadaSystemSnapshot = {
      ...sys,
      operatingMode: nextMode,
      autoControl: {
        ...sys.autoControl,
        timingMode:
          nextMode === 'MANUAL'
            ? 'MANUAL'
            : sys.autoControl.timingMode === 'MANUAL'
              ? 'WLC'
              : sys.autoControl.timingMode,
        lastAutoAction:
          nextMode === 'AUTO'
            ? 'Automatic water-level & combined timing loop engaged'
            : 'Switched to manual operator control',
      },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Switched mode to ${nextMode}`, `${sys.blockCode} Block`, 'operation');
    const command = this.queueHardwareCommand(systemId, 'MODE', { mode: nextMode });
    this.persist();
    return { system: updated, command };
  }

  public setFlowDirection(
    systemId: string,
    nextDirection: FlowDirection,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    this.checkAdminOverride(sys, 'flowDirection', `Flow Direction (${nextDirection})`, operatorId, userTier);

    const updated: ScadaSystemSnapshot = {
      ...sys,
      flowDirection: nextDirection,
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Set flow direction to ${nextDirection}`, `${sys.blockCode} Block`, 'operation');
    const command = this.queueHardwareCommand(systemId, 'DIRECTION', { direction: nextDirection });
    this.persist();
    return { system: updated, command };
  }

  public updateAutoControl(
    systemId: string,
    patch: Partial<AutoControlConfig>,
    operatorId = 'Operator',
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const changedKeys: string[] = [];
    if (patch.valveSchedules) changedKeys.push('valveSchedules');
    if (patch.timingMode) changedKeys.push('timingMode');
    if (
      patch.destLowStartPct !== undefined ||
      patch.destHighStopPct !== undefined ||
      patch.sourceLowCutoffPct !== undefined
    ) {
      changedKeys.push('thresholds');
    }
    const label = changedKeys.length > 0 ? changedKeys.join(', ') : 'WLC / Timing settings';
    this.checkAdminOverride(sys, changedKeys[0] ?? 'thresholds', label, operatorId, userTier);

    const nextAuto: AutoControlConfig = {
      ...sys.autoControl,
      ...patch,
      valveSchedules: patch.valveSchedules ?? sys.autoControl.valveSchedules,
    };
    const nextOpMode: OperatingMode =
      nextAuto.timingMode === 'MANUAL' ? 'MANUAL' : 'AUTO';

    const updated: ScadaSystemSnapshot = {
      ...sys,
      operatingMode: nextOpMode,
      autoControl: nextAuto,
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Updated ${label}`, `${sys.blockCode} Block`, 'operation');
    const command = this.queueHardwareCommand(
      systemId,
      'AUTO_CONFIG',
      updated.autoControl as unknown as Record<string, unknown>
    );
    this.persist();
    return { system: updated, command };
  }

  public resetDemoSystem(systemId: string): ScadaSystemSnapshot | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    delete this.lastHardwareSeenAt[systemId];
    const updated: ScadaSystemSnapshot = {
      ...sys,
      suctionValveState: 'OPEN',
      dischargeValveState: 'OPEN',
      outletValveState: 'OPEN',
      pumpState: 'RUNNING',
      motorState: 'ENERGIZED',
      irlRelayState: 'ON',
      dataSource: 'BACKEND_SIMULATED',
      isDemo: true,
      sourceTank: { ...sys.sourceTank, levelPercent: 72.0 },
      destinationTank: { ...sys.destinationTank, levelPercent: 32.0 },
    };
    this.db.scadaSystems[systemId] = updated;
    this.persist();
    return updated;
  }

  public ingestHardwareTelemetry(pkt: HardwareTelemetryPacket): ScadaSystemSnapshot | null {
    const sysId = pkt.systemId ?? 'BLK-CENTRAL';
    const prev = this.db.scadaSystems[sysId];
    if (!prev) return null;

    this.lastHardwareSeenAt[sysId] = Date.now();
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const voltage = Number(pkt.voltageV.toFixed(1));
    const current = Number(pkt.currentA.toFixed(2));
    const pf = pkt.powerFactor ?? prev.powerFactor ?? 0.85;
    const powerKw =
      typeof pkt.powerKw === 'number'
        ? Number(pkt.powerKw.toFixed(2))
        : typeof pkt.powerW === 'number'
          ? Number((pkt.powerW / 1000).toFixed(2))
          : computePowerKw(voltage, current, pf);

    const nextPumpState: PumpRunState =
      typeof pkt.motorRunning === 'boolean'
        ? pkt.motorRunning
          ? 'RUNNING'
          : 'STOPPED'
        : prev.pumpState;

    const nextEepromSync = {
      ...(prev.eepromSync ?? { configVersion: 1, status: 'AWAITING_HARDWARE' as const }),
    };
    if (pkt.bootRestored) {
      nextEepromSync.lastBootRestoredAt = nowLabel;
      nextEepromSync.status = 'SYNCED_EEPROM';
      this.addActivity(pkt.deviceId, 'Booted & restored settings from EEPROM', sysId, 'system');
    }
    if (pkt.eepromSaved) {
      nextEepromSync.status = 'SYNCED_EEPROM';
      nextEepromSync.lastSavedAt = nowLabel;
      if (typeof pkt.ackConfigVersion === 'number') {
        nextEepromSync.configVersion = Math.max(nextEepromSync.configVersion, pkt.ackConfigVersion);
      }
    }

    const updated: ScadaSystemSnapshot = {
      ...prev,
      controllerTag: pkt.deviceId || prev.controllerTag,
      controllerHealth: `Live Hardware (${pkt.deviceId})`,
      dataSource: 'LIVE_HARDWARE',
      isDemo: false,
      supplyVoltageVolts: voltage,
      motorCurrentAmps: current,
      motorPowerKw: powerKw,
      powerFactor: pf,
      pumpState: nextPumpState,
      motorState: nextPumpState === 'RUNNING' ? 'ENERGIZED' : 'IDLE',
      irlRelayState:
        nextPumpState === 'RUNNING' &&
        (pkt.suctionValve ?? prev.suctionValveState) === 'OPEN' &&
        (pkt.dischargeValve ?? prev.dischargeValveState) === 'OPEN'
          ? 'ON'
          : 'OFF',
      eepromSync: nextEepromSync,
      suctionValveState: pkt.suctionValve ?? prev.suctionValveState,
      dischargeValveState: pkt.dischargeValve ?? prev.dischargeValveState,
      outletValveState: pkt.outletValve ?? prev.outletValveState,
      operatingMode: pkt.operatingMode ?? prev.operatingMode,
      lastUpdated: nowLabel,
      sourceTank: {
        ...prev.sourceTank,
        levelPercent:
          typeof pkt.sourceLevelPct === 'number'
            ? Number(pkt.sourceLevelPct.toFixed(1))
            : prev.sourceTank.levelPercent,
      },
      destinationTank: {
        ...prev.destinationTank,
        levelPercent:
          typeof pkt.destLevelPct === 'number'
            ? Number(pkt.destLevelPct.toFixed(1))
            : prev.destinationTank.levelPercent,
      },
    };

    this.db.scadaSystems[sysId] = updated;
    const totalHouseFlow = updated.destinationTank.floorUsers.reduce(
      (acc, h) => acc + h.flowRateLpm,
      0
    );
    const point: TelemetryTrendPoint = {
      time: nowLabel,
      sourceLevel: updated.sourceTank.levelPercent,
      destinationLevel: updated.destinationTank.levelPercent,
      motorCurrent: updated.motorCurrentAmps,
      motorPowerKw: updated.motorPowerKw,
      supplyVoltageVolts: updated.supplyVoltageVolts,
      flowRateLpm: updated.irlRelayState === 'ON' ? 137.5 : 0,
      consumptionLpm: Number(totalHouseFlow.toFixed(1)),
    };
    const existing = this.db.blockTrends[sysId] ?? [];
    this.db.blockTrends[sysId] = [...existing.slice(-23), point];
    this.db.trendHistory = this.db.blockTrends[sysId].slice(-15);
    this.persist();
    return updated;
  }
}
