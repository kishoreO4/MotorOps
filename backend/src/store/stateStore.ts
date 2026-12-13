import crypto from 'node:crypto';
import { hashPassword, isValidPasswordHash, verifyPassword } from '../services/authService.js';
import { maskEmailAddress, normalizeEmailAddress } from '../services/emailOtpService.js';
import { normalizeMobileNumber } from '../services/smsOtpService.js';
import {
  inferAssignmentDirection,
  normalizeBoardPins,
  resolveBoardProfile,
  validateBoardPins,
  validateSinglePlcPin,
} from '../hardware/boardProfiles.js';
import {
  createDefaultDatabase,
  createDefaultModConfig,
  JsonMotorOpsRepository,
} from '../db/jsonRepository.js';
import { SqliteMotorOpsRepository, type AdminDbTableKey } from '../db/sqliteRepository.js';
import type { MotorOpsRepository } from '../db/repository.js';
import type {
  ActivityItem,
  AlarmCategory,
  AlarmItem,
  AlarmSeverity,
  AppSettings,
  AuthUser,
  AutoControlConfig,
  CustomTankFlowItem,
  CustomTankFlowKind,
  DiscoveredEspDevice,
  EspPlcChannel,
  FlowDirection,
  FloorUserConnection,
  HardwareCommand,
  HardwareProtectionConfig,
  HardwareSystemStatus,
  HardwareTelemetryPacket,
  HardwareTelemetryState,
  ModConfig,
  ModEspModuleSettings,
  NotificationItem,
  OperatingMode,
  PasswordResetOtpRecord,
  PersistedDatabase,
  PinAssignment,
  PlcChannelBinding,
  PlcChannelDirection,
  ProgramSlot,
  ProjectItem,
  PumpRunState,
  ReportItem,
  ScadaSystemSnapshot,
  StoredUserRecord,
  TankFlowPlacement,
  TankHydraulicModel,
  TelemetryTrendPoint,
  ValveEventLogEntry,
  ValveRole,
  ValveSchedulesConfig,
  ValveState,
} from '../types.js';

function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function mapRoleToPlcBinding(
  role: string,
  direction: PlcChannelDirection
): { binding: PlcChannelBinding; fixedChannelId?: string; defaultTagPrefix: 'DI' | 'DO' } {
  switch (role) {
    case 'MOTOR_1_RELAY':
      return { binding: 'MOTOR_1', fixedChannelId: 'PLC-OUT-1', defaultTagPrefix: 'DO' };
    case 'MOTOR_2_RELAY':
      return { binding: 'MOTOR_2', fixedChannelId: 'PLC-OUT-2', defaultTagPrefix: 'DO' };
    case 'MOTOR_3_RELAY':
      return { binding: 'MOTOR_3', fixedChannelId: 'PLC-OUT-3', defaultTagPrefix: 'DO' };
    case 'VALVE_101_SUCTION':
      return { binding: 'VLV_101', fixedChannelId: 'PLC-OUT-4', defaultTagPrefix: 'DO' };
    case 'VALVE_102_TRANSFER':
      return { binding: 'VLV_102', fixedChannelId: 'PLC-OUT-5', defaultTagPrefix: 'DO' };
    case 'VALVE_103_OUTLET':
      return { binding: 'VLV_103', fixedChannelId: 'PLC-OUT-6', defaultTagPrefix: 'DO' };
    case 'FLOAT_LOW':
      return { binding: 'FLOAT_LOW', fixedChannelId: 'PLC-IN-1', defaultTagPrefix: 'DI' };
    case 'FLOAT_HIGH':
      return { binding: 'FLOAT_HIGH', fixedChannelId: 'PLC-IN-2', defaultTagPrefix: 'DI' };
    case 'FLOW_SENSOR':
      return { binding: 'FLOW_PULSE', fixedChannelId: 'PLC-IN-3', defaultTagPrefix: 'DI' };
    case 'ULTRASONIC_ECHO':
      return { binding: 'ULTRASONIC', fixedChannelId: 'PLC-IN-4', defaultTagPrefix: 'DI' };
    default:
      return { binding: 'CUSTOM', defaultTagPrefix: direction === 'INPUT' ? 'DI' : 'DO' };
  }
}

function defaultRoleLabel(role: string): string {
  return role
    .split('_')
    .map((part) => (part ? `${part[0]}${part.slice(1).toLowerCase()}` : ''))
    .join(' ');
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

export function defaultProtectionConfig(): HardwareProtectionConfig {
  return {
    voltageUpper: 250.0,
    voltageLower: 180.0,
    currentUpper: 15.0,
    currentLower: 0.0,
    noInputVoltageV: 41.0,
    iCal: 8.2,
    vRefHigh: 3.4895,
    vRefLow: 3.65,
  };
}

function formatStage7LcdLines(
  sys: Pick<
    ScadaSystemSnapshot,
    | 'supplyVoltageVolts'
    | 'motorCurrentAmps'
    | 'motorPowerKw'
    | 'pumpState'
    | 'destinationTank'
    | 'autoControl'
    | 'hardware'
  >,
  pageOverride?: number
): { line0: string; line1: string; page: number } {
  const page = typeof pageOverride === 'number' ? pageOverride % 2 : sys.hardware?.lcdPage ?? 0;
  const op = sys.autoControl.operationMode ?? 'NORMAL';
  const mode = sys.autoControl.timingMode ?? 'WLC';
  const pct = Math.round(sys.destinationTank.levelPercent);
  const flow = (sys.hardware?.flowRateLpm ?? 0).toFixed(1);
  const v = Math.round(sys.supplyVoltageVolts);
  const ma = Math.round(sys.motorCurrentAmps * 1000);
  const p = Math.round(sys.motorPowerKw * 1000);
  const m1 = sys.hardware?.motorRelays.motor1On ? 1 : 0;
  const m2 = sys.hardware?.motorRelays.motor2On ? 1 : 0;
  const m3 = sys.hardware?.motorRelays.motor3On ? 1 : 0;

  let raw0: string;
  let raw1: string;
  if (sys.hardware?.dryRunTripped) {
    raw0 = 'DRY RUN FAULT!  ';
    raw1 = sys.hardware.yieldingActive
      ? `COOLDOWN ${Math.ceil((sys.hardware.yieldingRemainingSec ?? 0) / 60)}m`
      : 'PUMPS STOPPED   ';
  } else if (page === 1) {
    raw0 = `V:${v} ${ma}mA`;
    raw1 = `P:${p}W M:${m1}${m2}${m3}`;
  } else {
    const unit = sys.autoControl.displayUnit ?? sys.hardware?.displayUnit ?? 'PCT';
    const distCm = sys.hardware?.ultrasonicDistanceCm ?? 0;
    const lvlStr =
      unit === 'IN'
        ? `${(distCm / 2.54).toFixed(0)}in`
        : unit === 'CM'
          ? `${distCm.toFixed(0)}cm`
          : `${pct}%`;
    raw0 = `${op.slice(0, 4)}:${mode.slice(0, 5)} ${v}V`;
    raw1 = `T:${lvlStr} F:${flow}L`;
  }
  return {
    line0: raw0.padEnd(16, ' ').slice(0, 16),
    line1: raw1.padEnd(16, ' ').slice(0, 16),
    page,
  };
}

export function sanitizeMacAddress(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return undefined;
  const hexOnly = trimmed.replace(/[^0-9A-F]/g, '');
  if (hexOnly.length === 12) {
    if (hexOnly === '000000000000' || hexOnly === 'FFFFFFFFFFFF') return undefined;
    return hexOnly.match(/.{2}/g)!.join(':');
  }
  if (/^0{2}([:-]0{2}){5}$/.test(trimmed) || /^F{2}([:-]F{2}){5}$/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/** Match firmware `calculateWaterLevelPercent` from calibration_code.ino. */
export function calculateWaterLevelPercent(curM: number, level1: number, level2: number): number {
  const dEmpty = Math.max(level1, level2);
  const dFull = Math.min(level1, level2);
  const totalSpan = dEmpty - dFull;
  if (totalSpan <= 0.01) return 0;
  const pct = ((dEmpty - curM) / totalSpan) * 100;
  return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
}

function resolveTankModel(
  tankCount: 1 | 2 | 3,
  requested?: TankHydraulicModel
): TankHydraulicModel {
  const validByCount: Record<1 | 2 | 3, TankHydraulicModel[]> = {
    1: ['ONE_VALVE_FILL', 'TWO_VALVE_ISOLATION', 'FILL_WITH_BYPASS'],
    2: ['DUAL_TRANSFER', 'DUAL_SINGLE_VALVE', 'DUAL_BYPASS_FEED'],
    3: ['TRIPLE_CASCADE', 'TRIPLE_DIRECT_SPLIT', 'TRIPLE_BYPASS_LOOP'],
  };
  if (requested && validByCount[tankCount].includes(requested)) {
    return requested;
  }
  return validByCount[tankCount][0];
}

function arePumpLineValvesOpen(
  tankModel: TankHydraulicModel | undefined,
  suctionState: ValveState,
  dischargeState: ValveState
): boolean {
  const singleMainPumpValve =
    tankModel === 'ONE_VALVE_FILL' ||
    tankModel === 'FILL_WITH_BYPASS' ||
    tankModel === 'DUAL_SINGLE_VALVE' ||
    tankModel === 'DUAL_BYPASS_FEED';
  return singleMainPumpValve
    ? suctionState === 'OPEN'
    : suctionState === 'OPEN' && dischargeState === 'OPEN';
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
        id: `CVLV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        tag: (v.tag?.trim() || `${prefix}-${104 + idx}`).toUpperCase(),
        label: v.label.trim(),
        kind,
        placement: v.placement,
        state: v.state === 'BLOCKED' ? 'BLOCKED' : 'OPEN',
        flowRateLpm: Math.max(0, Math.min(500, Number(v.flowRateLpm) || 15)),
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
      wlcSubMode: 'ULTRASONIC',
      operationMode: 'NORMAL',
      normalSubMode: 'FULLY',
      semiCountdownSec: 60,
      preM3DelaySec: 10,
      postM3DelaySec: 3,
      yieldingTimeMin: 40,
      dryRunDelaySec: 13,
      dualProbeEnabled: false,
      floatStartLevelM: 0.3,
      floatEndLevelM: 1.2,
      ultraStartLevelM: 0.3,
      ultraEndLevelM: 1.2,
      wlcRelays: [true, true, true],
      cyclicOnTimesSec: [2, 2, 2],
      cyclicOffTimesSec: [2, 2, 2],
      cyclicEnabled: [true, true, true],
      seqDurationsSec: [5, 5, 5],
      seqMotorOrder: [0, 1, 2],
      programSlots: [],
      adminManagedKeys: ['operatingMode', 'timingMode', 'thresholds', 'valveSchedules', 'protection'],
      lastAdminEditor: 'System',
      lastAdminEditAt: 'Configured',
      lastAutoAction: 'Awaiting live water-level telemetry',
    },
    hardware: {
      status: 'NORMAL',
      tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
      motorRelays: { motor1On: false, motor2On: false, motor3On: false },
      wlcSubMode: 'ULTRASONIC',
      protection: defaultProtectionConfig(),
    },
    dataSource: 'CONFIGURED',
    isDemo: false,
  };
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
  public lastDeviceControlAt: Record<string, number> = {};
  public pendingCommands: HardwareCommand[] = [];
  private readonly hardwareTimeoutMs: number;
  private readonly repo: MotorOpsRepository;
  private readonly resetOtps = new Map<string, PasswordResetOtpRecord>();

  private persistTimer: NodeJS.Timeout | null = null;
  private usersIndexCount = -1;
  private usersById = new Map<string, StoredUserRecord>();
  private usersByLookup = new Map<string, StoredUserRecord[]>();
  private readonly preEmergencyRestore = new Map<
    string,
    {
      operatingMode: OperatingMode;
      timingMode: AutoControlConfig['timingMode'];
      suctionValveState: ValveState;
      dischargeValveState: ValveState;
      outletValveState: ValveState;
      customValves: Record<string, ValveState>;
    }
  >();

  constructor(repo?: MotorOpsRepository, hardwareTimeoutMs = 15000) {
    this.repo = repo ?? new JsonMotorOpsRepository();
    this.db = createDefaultDatabase();
    this.hardwareTimeoutMs = hardwareTimeoutMs;
  }

  private isSqliteBacked(): boolean {
    return this.repo instanceof SqliteMotorOpsRepository;
  }

  private ensureUserIndexes(): void {
    if (this.usersIndexCount === this.db.users.length) return;
    this.invalidateUserIndexes();
  }

  private invalidateUserIndexes(): void {
    this.usersById.clear();
    this.usersByLookup.clear();
    for (const u of this.db.users) {
      this.usersById.set(u.id, u);
      const uKey = u.username.trim().toLowerCase();
      if (uKey) {
        const list = this.usersByLookup.get(uKey);
        if (list) list.push(u);
        else this.usersByLookup.set(uKey, [u]);
      }
      const opKey = u.operatorId.trim().toLowerCase();
      if (opKey && opKey !== uKey) {
        const opList = this.usersByLookup.get(opKey);
        if (opList) opList.push(u);
        else this.usersByLookup.set(opKey, [u]);
      }
      const emKey = u.email?.trim().toLowerCase();
      if (emKey && emKey !== uKey && emKey !== opKey) {
        const emList = this.usersByLookup.get(emKey);
        if (emList) emList.push(u);
        else this.usersByLookup.set(emKey, [u]);
      }
    }
    this.usersIndexCount = this.db.users.length;
  }

  public async init(): Promise<void> {
    await this.repo.init();
    this.db = await this.repo.getSnapshot();
    let scrubbed = false;
    for (const u of this.db.users ?? []) {
      if (!u.email) {
        const inferred = normalizeEmailAddress(u.username);
        if (inferred) {
          u.email = inferred;
          scrubbed = true;
        }
      }
    }
    this.invalidateUserIndexes();
    for (const dev of this.db.discoveredEsps ?? []) {
      const clean = sanitizeMacAddress(dev.macAddress);
      if (dev.macAddress && clean !== dev.macAddress) {
        dev.macAddress = clean;
        scrubbed = true;
      }
    }
    for (const mod of Object.values(this.db.modConfig?.espModules ?? {})) {
      const clean = sanitizeMacAddress(mod.macAddress);
      if (mod.macAddress && clean !== mod.macAddress) {
        mod.macAddress = clean;
        scrubbed = true;
      }
    }
    if (scrubbed) {
      this.persist();
    }
  }

  public async close(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.repo.saveSnapshot(this.db);
    await this.repo.close();
  }

  public persist(): void {
    if (!this.isSqliteBacked()) {
      void this.repo.saveSnapshot(this.db).catch((err) => {
        console.error('[StateStore] Persist failed:', err);
      });
      return;
    }
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.repo.saveSnapshot(this.db).catch((err) => {
        console.error('[StateStore] SQLite persist failed:', err);
      });
    }, 100);
  }

  public async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.repo.saveSnapshot(this.db);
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
      assignedSystemId: rec.assignedSystemId,
      assignedHouseId: rec.assignedHouseId,
      email: rec.email ?? normalizeEmailAddress(rec.username) ?? undefined,
      phoneNumber: rec.phoneNumber,
      avatarUrl: rec.avatarUrl,
    };
  }

  public isPrimaryAdmin(user: AuthUser): boolean {
    return user.userTier === 'Admin' && (user.id === 'USR-2' || user.id === 'VCS-CLOUD-SYNC');
  }

  public canUserAccessSystem(user: AuthUser, systemId: string): boolean {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return false;
    if (user.id === 'VCS-CLOUD-SYNC') return true;
    if (sys.ownerUserId) {
      if (sys.ownerUserId === user.id) return true;
      return Boolean(user.assignedSystemId && user.assignedSystemId === systemId);
    }
    if (user.userTier === 'Admin') {
      return this.isPrimaryAdmin(user);
    }
    return Boolean(user.assignedSystemId && user.assignedSystemId === systemId);
  }

  public canUserManageDevice(user: AuthUser, device: DiscoveredEspDevice): boolean {
    if (device.scope === 'HOUSE') {
      if (device.ownerUserId && device.ownerUserId !== user.id && !this.isPrimaryAdmin(user)) {
        return false;
      }
      if (user.assignedHouseId && device.pairedHouseId && device.pairedHouseId !== user.assignedHouseId) {
        return false;
      }
    }
    if (device.pairedSystemId && this.db.scadaSystems[device.pairedSystemId]) {
      if (!this.canUserAccessSystem(user, device.pairedSystemId)) {
        return false;
      }
    }
    if (user.userTier === 'Admin') {
      if (!device.ownerUserId) return this.isPrimaryAdmin(user);
      return device.ownerUserId === user.id || user.id === 'VCS-CLOUD-SYNC';
    }
    if (device.scope === 'BLOCK') return false;
    if (device.ownerUserId && device.ownerUserId !== user.id) return false;
    return !device.ownerUserId || device.ownerUserId === user.id;
  }

  public listUsers(): StoredUserRecord[] {
    return this.db.users;
  }

  public findOrCreateVcsUser(params: {
    username: string;
    operatorId?: string;
    userTier: 'Admin' | 'User';
  }): StoredUserRecord {
    const cleanUsername = params.username.trim() || 'Remote Operator';
    const tier: 'Admin' | 'User' = params.userTier === 'User' ? 'User' : 'Admin';
    const existing = this.db.users.find(
      (u) => u.username.toLowerCase() === cleanUsername.toLowerCase() && u.userTier === tier
    );
    if (existing) return existing;
    const nowIso = new Date().toISOString();
    const record: StoredUserRecord = {
      id: nextId('USR'),
      username: cleanUsername,
      operatorId: params.operatorId?.trim() || cleanUsername,
      passwordHash: `vcs-pending$${crypto.randomUUID()}`,
      role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
      userTier: tier,
      facilityAccess: 'MotorOps Workspace',
      createdAt: nowIso,
      lastLoginAt: nowIso,
    };
    this.db.users.push(record);
    this.invalidateUserIndexes();
    this.persist();
    return record;
  }

  public registerVcsSyncedUser(params: {
    username: string;
    displayName?: string;
    email?: string;
    phoneNumber?: string;
    userTier?: 'Admin' | 'User';
    passwordHash: string;
  }): { user: StoredUserRecord; changed: boolean } | null {
    const cleanUsername = params.username.trim();
    if (cleanUsername.length < 2 || !isValidPasswordHash(params.passwordHash)) {
      return null;
    }
    const cleanEmail =
      normalizeEmailAddress(params.email) ?? normalizeEmailAddress(cleanUsername) ?? undefined;
    const cleanPhone = params.phoneNumber ? normalizeMobileNumber(params.phoneNumber) ?? undefined : undefined;
    const tier: 'Admin' | 'User' = params.userTier === 'User' ? 'User' : 'Admin';
    const existing = this.db.users.find(
      (u) =>
        (u.username.toLowerCase() === cleanUsername.toLowerCase() ||
          (cleanEmail && (u.email?.toLowerCase() === cleanEmail || u.username.toLowerCase() === cleanEmail))) &&
        u.userTier === tier
    );
    if (existing) {
      let modified = false;
      if (existing.passwordHash.startsWith('vcs-pending$')) {
        existing.passwordHash = params.passwordHash;
        if (params.displayName?.trim()) {
          existing.operatorId = params.displayName.trim().slice(0, 48);
        }
        modified = true;
      }
      if (cleanEmail && !existing.email) {
        existing.email = cleanEmail;
        modified = true;
      }
      if (cleanPhone && !existing.phoneNumber) {
        existing.phoneNumber = cleanPhone;
        modified = true;
      }
      if (modified) {
        this.invalidateUserIndexes();
        this.persist();
      }
      return { user: existing, changed: modified };
    }
    const res = this.registerUser({
      username: cleanUsername,
      displayName: params.displayName,
      email: cleanEmail,
      phoneNumber: cleanPhone,
      password: '',
      passwordHash: params.passwordHash,
      userTier: tier,
    });
    if ('error' in res) return null;
    return { user: res.user, changed: true };
  }

  public registerUser(params: {
    username: string;
    displayName?: string;
    email?: string;
    phoneNumber?: string;
    password: string;
    passwordHash?: string;
    userTier?: 'Admin' | 'User';
    assignedSystemId?: string;
    assignedHouseId?: string;
  }): { user: StoredUserRecord } | { error: string; status: number } {
    const cleanUsername = params.username.trim();
    if (cleanUsername.length < 2) {
      return { error: 'Gmail address or User ID must be at least 2 characters.', status: 400 };
    }
    const hasPreHash = Boolean(params.passwordHash && isValidPasswordHash(params.passwordHash));
    if (!hasPreHash && params.password.length < 4) {
      return { error: 'Password must be at least 4 characters.', status: 400 };
    }
    let normalizedEmail: string | undefined;
    if (typeof params.email === 'string' && params.email.trim().length > 0) {
      const parsedEmail = normalizeEmailAddress(params.email);
      if (!parsedEmail) {
        return { error: 'Enter a valid Gmail address (e.g. name@gmail.com).', status: 400 };
      }
      normalizedEmail = parsedEmail;
    } else {
      normalizedEmail = normalizeEmailAddress(cleanUsername) ?? undefined;
    }
    let normalizedPhone: string | undefined;
    if (typeof params.phoneNumber === 'string' && params.phoneNumber.trim().length > 0) {
      const parsed = normalizeMobileNumber(params.phoneNumber);
      if (!parsed) {
        return { error: 'Enter a valid 10 to 15 digit mobile number.', status: 400 };
      }
      normalizedPhone = parsed;
    }
    const tier: 'Admin' | 'User' = params.userTier === 'User' ? 'User' : 'Admin';
    const exists = this.db.users.find(
      (u) =>
        (u.username.toLowerCase() === cleanUsername.toLowerCase() ||
          (normalizedEmail &&
            (u.email?.toLowerCase() === normalizedEmail ||
              u.username.toLowerCase() === normalizedEmail))) &&
        u.userTier === tier
    );
    if (exists) {
      return { error: `Account "${normalizedEmail ?? cleanUsername}" already exists. Sign in instead.`, status: 409 };
    }
    const sys = params.assignedSystemId ? this.db.scadaSystems[params.assignedSystemId] : undefined;
    const house =
      sys && params.assignedHouseId
        ? sys.destinationTank.floorUsers.find((h) => h.id === params.assignedHouseId)
        : undefined;
    const cleanDisplay = params.displayName?.trim().slice(0, 48) || cleanUsername;
    const nowIso = new Date().toISOString();
    const record: StoredUserRecord = {
      id: nextId('USR'),
      username: cleanUsername,
      operatorId: cleanDisplay,
      passwordHash: hasPreHash ? params.passwordHash! : hashPassword(params.password),
      role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
      userTier: tier,
      facilityAccess: sys ? `${sys.blockCode} Block${house ? ` · ${house.userName}` : ''}` : 'MotorOps Workspace',
      assignedSystemId: sys?.systemId,
      assignedHouseId: house?.id,
      email: normalizedEmail,
      phoneNumber: normalizedPhone,
      createdAt: nowIso,
      lastLoginAt: nowIso,
    };
    this.db.users.push(record);
    this.invalidateUserIndexes();
    this.addActivity(record.operatorId, 'Registered new account', `${tier} Access`, 'system', {
      systemId: sys?.systemId,
      houseId: house?.id,
      visibility: 'PRIVATE',
    });
    this.persist();
    return { user: record };
  }

  public assignUserHouse(
    userId: string,
    systemId: string,
    houseId: string
  ): { user: StoredUserRecord } | { error: string; status: number } {
    const user = this.db.users.find((u) => u.id === userId);
    if (!user) return { error: 'User not found.', status: 404 };
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: 'Selected block not found.', status: 404 };
    const house = sys.destinationTank.floorUsers.find((h) => h.id === houseId);
    if (!house) return { error: 'Selected house not found in this block.', status: 404 };

    user.assignedSystemId = sys.systemId;
    user.assignedHouseId = house.id;
    user.facilityAccess = `${sys.blockCode} Block · ${house.userName}`;
    this.addActivity(user.operatorId, 'Connected account to house', `${sys.blockCode} · ${house.userName}`, 'system', {
      systemId: sys.systemId,
      houseId: house.id,
      visibility: 'PRIVATE',
    });
    this.persist();
    return { user };
  }

  public updateUserProfile(
    userId: string,
    patch: {
      displayName?: string;
      username?: string;
      email?: string | null;
      phoneNumber?: string | null;
      avatarUrl?: string | null;
    }
  ): { user: StoredUserRecord } | { error: string; status: number } {
    const user = this.db.users.find((u) => u.id === userId);
    if (!user) return { error: 'User not found.', status: 404 };

    const rawDisplay = typeof patch.displayName === 'string' ? patch.displayName : patch.username;
    if (typeof rawDisplay === 'string') {
      const cleanName = rawDisplay.trim();
      if (cleanName.length < 2 || cleanName.length > 48) {
        return { error: 'Display name must be between 2 and 48 characters.', status: 400 };
      }
      user.operatorId = cleanName;
    }

    if (patch.email !== undefined) {
      if (patch.email === null || patch.email.trim() === '') {
        user.email = undefined;
      } else {
        const parsedEmail = normalizeEmailAddress(patch.email);
        if (!parsedEmail) {
          return { error: 'Enter a valid Gmail address (e.g. name@gmail.com).', status: 400 };
        }
        user.email = parsedEmail;
      }
    }

    if (patch.phoneNumber !== undefined) {
      if (patch.phoneNumber === null || patch.phoneNumber.trim() === '') {
        user.phoneNumber = undefined;
      } else {
        const parsed = normalizeMobileNumber(patch.phoneNumber);
        if (!parsed) {
          return { error: 'Enter a valid 10 to 15 digit mobile number.', status: 400 };
        }
        user.phoneNumber = parsed;
      }
    }

    if (patch.avatarUrl !== undefined) {
      if (patch.avatarUrl === null || patch.avatarUrl === '') {
        user.avatarUrl = undefined;
      } else if (typeof patch.avatarUrl === 'string') {
        const trimmed = patch.avatarUrl.trim();
        const isSafeImage =
          /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed) ||
          /^https?:\/\/\S+$/.test(trimmed);
        if (!isSafeImage || trimmed.length > 450_000) {
          return { error: 'Profile image must be PNG/JPG/WebP/GIF under 350 KB.', status: 400 };
        }
        user.avatarUrl = trimmed;
      }
    }

    this.invalidateUserIndexes();
    this.addActivity(user.operatorId, 'Updated profile', user.userTier, 'system', {
      systemId: user.assignedSystemId,
      houseId: user.assignedHouseId,
      visibility: 'PRIVATE',
    });
    this.persist();
    return { user };
  }

  public authenticateUser(params: {
    username: string;
    password: string;
    userTier?: 'Admin' | 'User';
  }): StoredUserRecord | null {
    this.ensureUserIndexes();
    const clean = params.username.trim().toLowerCase();
    const indexed = this.usersByLookup.get(clean) ?? [];
    const candidates = indexed
      .filter((u) => {
        const nameMatch =
          u.username.toLowerCase() === clean ||
          u.operatorId.toLowerCase() === clean ||
          (u.email?.toLowerCase() === clean);
        if (!nameMatch) return false;
        return params.userTier ? u.userTier === params.userTier : true;
      })
      .sort((a, b) => (a.userTier === b.userTier ? 0 : a.userTier === 'Admin' ? -1 : 1));
    const match = candidates.find((u) => verifyPassword(params.password, u.passwordHash));
    if (!match) return null;
    match.lastLoginAt = new Date().toISOString();
    this.persist();
    return match;
  }

  public findUserById(id: string): StoredUserRecord | null {
    this.ensureUserIndexes();
    return this.usersById.get(id) ?? this.db.users.find((u) => u.id === id) ?? null;
  }

  private resolveAccountForOtp(params: {
    email?: string;
    phoneNumber?: string;
    username?: string;
    userTier?: 'Admin' | 'User';
  }): { user: StoredUserRecord; email: string } | { error: string; status: number } {
    const normalizedEmail = params.email ? normalizeEmailAddress(params.email) : null;
    if (!normalizedEmail) {
      return { error: 'Enter a valid registered Gmail address.', status: 400 };
    }
    const cleanUser = params.username?.trim().toLowerCase();
    const candidates = this.db.users.filter((u) => {
      const userEmail = u.email?.trim().toLowerCase() ?? normalizeEmailAddress(u.username);
      if (userEmail !== normalizedEmail) return false;
      if (params.userTier && u.userTier !== params.userTier) return false;
      if (cleanUser) {
        return (
          u.username.toLowerCase() === cleanUser ||
          u.operatorId.toLowerCase() === cleanUser ||
          userEmail === cleanUser
        );
      }
      return true;
    });
    if (candidates.length === 0) {
      return {
        error: 'No account found with that Gmail address.',
        status: 404,
      };
    }
    if (candidates.length > 1) {
      return {
        error: 'Multiple accounts use this Gmail address. Please select the exact account.',
        status: 409,
      };
    }
    return { user: candidates[0], email: normalizedEmail };
  }

  private syncResetOtpsFromDb(): void {
    this.resetOtps.clear();
    const now = Date.now();
    const saved = this.db.passwordResetOtps ?? {};
    for (const [uid, rec] of Object.entries(saved)) {
      if (rec && rec.expiresAtMs > now && Array.isArray(rec.otpHashes) && rec.otpHashes.length > 0) {
        this.resetOtps.set(uid, rec);
      }
    }
  }

  private persistResetOtpsToDb(): void {
    const out: Record<string, PasswordResetOtpRecord> = {};
    const now = Date.now();
    for (const [uid, rec] of this.resetOtps.entries()) {
      if (rec.expiresAtMs > now && rec.otpHashes.length > 0) {
        out[uid] = rec;
      }
    }
    this.db.passwordResetOtps = out;
    this.persist();
  }

  public createPasswordResetOtp(params: {
    email: string;
    username?: string;
    userTier?: 'Admin' | 'User';
  }): { user: StoredUserRecord; email: string; maskedEmail: string; otpCode: string } | { error: string; status: number } {
    const found = this.resolveAccountForOtp(params);
    if ('error' in found) return found;
    const { user, email } = found;

    if (this.resetOtps.size === 0 && this.db.passwordResetOtps) {
      this.syncResetOtpsFromDb();
    }

    const nowMs = Date.now();
    const prev = this.resetOtps.get(user.id) ?? this.db.passwordResetOtps?.[user.id];
    if (prev && nowMs - prev.requestedAtMs < 20_000) {
      return { error: 'Please wait a few seconds before requesting another OTP.', status: 429 };
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const prevValidHashes =
      prev && prev.expiresAtMs > nowMs && Array.isArray(prev.otpHashes) ? prev.otpHashes.slice(-1) : [];
    const entry: PasswordResetOtpRecord = {
      userId: user.id,
      username: user.username,
      userTier: user.userTier,
      email,
      otpHashes: [...prevValidHashes, hashPassword(otpCode)],
      expiresAtMs: nowMs + 10 * 60 * 1000,
      attempts: 0,
      requestedAtMs: nowMs,
    };
    this.resetOtps.set(user.id, entry);
    this.persistResetOtpsToDb();
    return {
      user,
      email,
      maskedEmail: maskEmailAddress(email),
      otpCode,
    };
  }

  public verifyAndResetPassword(params: {
    email: string;
    otpCode: string;
    newPassword: string;
    username?: string;
    userTier?: 'Admin' | 'User';
  }): { user: StoredUserRecord } | { error: string; status: number } {
    if (!params.newPassword || params.newPassword.length < 4) {
      return { error: 'New password must be at least 4 characters.', status: 400 };
    }
    const cleanOtp = params.otpCode.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return { error: 'Enter the 6-digit OTP code.', status: 400 };
    }
    const found = this.resolveAccountForOtp(params);
    if ('error' in found) return found;
    const { user } = found;

    if (this.resetOtps.size === 0 && this.db.passwordResetOtps) {
      this.syncResetOtpsFromDb();
    }
    const entry = this.resetOtps.get(user.id) ?? this.db.passwordResetOtps?.[user.id];
    if (!entry) {
      return { error: 'No active OTP found. Request a new OTP first.', status: 400 };
    }
    if (Date.now() > entry.expiresAtMs) {
      this.resetOtps.delete(user.id);
      this.persistResetOtpsToDb();
      return { error: 'OTP expired. Request a new OTP.', status: 401 };
    }
    if (entry.attempts >= 5) {
      this.resetOtps.delete(user.id);
      this.persistResetOtpsToDb();
      return { error: 'Too many invalid OTP attempts. Request a new OTP.', status: 429 };
    }
    const hashes = Array.isArray(entry.otpHashes) ? entry.otpHashes : [];
    const matched = hashes.some((h) => verifyPassword(cleanOtp, h));
    if (!matched) {
      entry.attempts += 1;
      this.resetOtps.set(user.id, entry);
      this.persistResetOtpsToDb();
      return { error: 'Invalid OTP code.', status: 401 };
    }

    this.resetOtps.delete(user.id);
    if (this.db.passwordResetOtps) {
      delete this.db.passwordResetOtps[user.id];
    }
    user.passwordHash = hashPassword(params.newPassword);
    this.addActivity(user.operatorId, 'Reset password via Gmail OTP', `${user.userTier} Access`, 'system', {
      systemId: user.assignedSystemId,
      houseId: user.assignedHouseId,
      visibility: 'PRIVATE',
    });
    this.persist();
    return { user };
  }

  public isHardwareLive(systemId: string): boolean {
    const lastSeen = this.lastHardwareSeenAt[systemId];
    return typeof lastSeen === 'number' && Date.now() - lastSeen <= this.hardwareTimeoutMs;
  }

  public addActivity(
    actor: string,
    action: string,
    target: string,
    category: ActivityItem['category'],
    meta?: {
      systemId?: string;
      houseId?: string;
      ownerUserId?: string;
      visibility?: ActivityItem['visibility'];
    }
  ): ActivityItem {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const entry: ActivityItem = {
      id: nextId('ACT'),
      ownerUserId:
        meta?.ownerUserId ??
        (meta?.systemId ? this.db.scadaSystems[meta.systemId]?.ownerUserId : undefined),
      createdAt: new Date().toISOString(),
      systemId: meta?.systemId,
      houseId: meta?.houseId,
      visibility: meta?.visibility ?? (meta?.systemId ? 'BLOCK' : 'COMPLEX'),
      timestamp,
      actor,
      action,
      target,
      category,
    };
    const maxActs = this.isSqliteBacked() ? 1999 : 99;
    this.db.activities = [entry, ...this.db.activities.slice(0, maxActs)];
    return entry;
  }

  public pushStrictAlarm(params: {
    systemId?: string;
    category: AlarmCategory;
    severity: AlarmSeverity;
    equipmentId: string;
    equipmentName: string;
    description: string;
    notifTitle: string;
    notifDetail: string;
    isSimulated?: boolean;
  }): AlarmItem {
    const nowIso = new Date().toISOString();
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const alarm: AlarmItem = {
      id: nextId('ALM'),
      createdAt: nowIso,
      systemId: params.systemId,
      category: params.category,
      severity: params.severity,
      equipmentId: params.equipmentId,
      equipmentName: params.equipmentName,
      description: params.description,
      timestamp: nowLabel,
      status: 'Active',
      isSimulated: params.isSimulated ?? false,
    };
    const maxAlms = this.isSqliteBacked() ? 1999 : 99;
    this.db.alarms = [alarm, ...this.db.alarms.slice(0, maxAlms)];
    this.db.notifications = [
      {
        id: nextId('NOTIF'),
        createdAt: nowIso,
        title: params.notifTitle,
        detail: params.notifDetail,
        timestamp: shortTime,
        read: false,
        severity: params.severity === 'Critical' ? 'critical' : 'warning',
      },
      ...this.db.notifications.slice(0, 49),
    ];
    this.addActivity('Alert Engine', params.notifTitle, params.equipmentName, 'alarm', {
      systemId: params.systemId,
      visibility: params.systemId ? 'BLOCK' : 'COMPLEX',
    });
    return alarm;
  }

  public acknowledgeAlarm(id: string, operatorId: string): AlarmItem | null {
    const alarm = this.db.alarms.find((a) => a.id === id);
    if (!alarm) return null;
    alarm.status = 'Acknowledged';
    alarm.acknowledgedBy = operatorId;
    this.addActivity(operatorId, 'Acknowledged alarm', id, 'alarm');
    this.persist();
    return alarm;
  }

  private static readonly ALERT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

  private ensureAlertRetentionFields(alarm: AlarmItem): AlarmItem {
    const nowIso = new Date().toISOString();
    const createdAt = alarm.createdAt ?? nowIso;
    const createdMs = Date.parse(createdAt);
    const baseMs = Number.isFinite(createdMs) ? createdMs : Date.now();
    return {
      ...alarm,
      createdAt,
      raisedDate: alarm.raisedDate ?? new Date(baseMs).toISOString().slice(0, 10),
      expiresAt:
        alarm.expiresAt ?? new Date(baseMs + StateStore.ALERT_RETENTION_MS).toISOString(),
    };
  }

  public pruneExpiredAlerts(): number {
    const now = Date.now();
    const before = this.db.alarms.length;
    this.db.alarms = this.db.alarms
      .map((a) => this.ensureAlertRetentionFields(a))
      .filter((a) => {
        const expMs = a.expiresAt ? Date.parse(a.expiresAt) : NaN;
        if (Number.isFinite(expMs)) return expMs > now;
        const createdMs = a.createdAt ? Date.parse(a.createdAt) : NaN;
        return !Number.isFinite(createdMs) || now - createdMs < StateStore.ALERT_RETENTION_MS;
      });
    return before - this.db.alarms.length;
  }

  public resolveAlarm(id: string, operatorId: string): AlarmItem | null {
    const alarm = this.db.alarms.find((a) => a.id === id);
    if (!alarm) return null;
    const enriched = this.ensureAlertRetentionFields(alarm);
    Object.assign(alarm, enriched);
    alarm.status = 'Resolved';
    alarm.resolvedAt = new Date().toISOString();
    alarm.acknowledgedBy = alarm.acknowledgedBy ?? operatorId;
    this.addActivity(operatorId, 'Resolved alarm', id, 'alarm');
    this.persist();
    return alarm;
  }

  public dismissAlarm(id: string, operatorId: string): AlarmItem | null {
    const alarm = this.db.alarms.find((a) => a.id === id);
    if (!alarm) return null;
    const enriched = this.ensureAlertRetentionFields(alarm);
    Object.assign(alarm, enriched);
    alarm.dismissedFromView = true;
    alarm.dismissedAt = new Date().toISOString();
    this.addActivity(operatorId, 'Dismissed alert from view (saved 6 months)', id, 'alarm');
    this.persist();
    return alarm;
  }

  public resolveAllAlarms(operatorId: string, actor?: AuthUser): { resolvedCount: number; alarms: AlarmItem[] } {
    const nowIso = new Date().toISOString();
    let resolvedCount = 0;
    this.db.alarms = this.db.alarms.map((a) => {
      const canTouch =
        !actor ||
        (a.systemId ? this.canUserAccessSystem(actor, a.systemId) : this.isPrimaryAdmin(actor));
      if (!canTouch || a.status === 'Resolved') return a;
      resolvedCount += 1;
      const enriched = this.ensureAlertRetentionFields(a);
      return {
        ...enriched,
        status: 'Resolved' as const,
        resolvedAt: nowIso,
        acknowledgedBy: a.acknowledgedBy ?? operatorId,
      };
    });
    if (resolvedCount > 0) {
      this.addActivity(operatorId, `Resolved ${resolvedCount} alert(s)`, 'Alerts Console', 'alarm');
      this.persist();
    }
    return {
      resolvedCount,
      alarms: actor
        ? this.listAlarms(100).filter((a) =>
            a.systemId ? this.canUserAccessSystem(actor, a.systemId) : this.isPrimaryAdmin(actor)
          )
        : this.db.alarms,
    };
  }

  public createProject(
    body: Omit<ProjectItem, 'id' | 'lastUpdated' | 'createdAt'>,
    operatorId: string,
    ownerUserId?: string
  ): ProjectItem {
    const next: ProjectItem = {
      name: body.name,
      location: body.location,
      status: body.status,
      associatedEquipment: body.associatedEquipment ?? [],
      owner: body.owner,
      ownerUserId: ownerUserId ?? body.ownerUserId,
      summary: body.summary,
      id: nextId('PRJ'),
      createdAt: new Date().toISOString(),
      lastUpdated: 'Just now',
    };
    this.db.projects = [next, ...this.db.projects];
    this.addActivity(operatorId, 'Created project', next.name, 'project', {
      ownerUserId: next.ownerUserId,
    });
    this.persist();
    return next;
  }

  public markAllNotificationsRead(): NotificationItem[] {
    this.db.notifications = this.db.notifications.map((n) => ({ ...n, read: true }));
    this.persist();
    return this.db.notifications;
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.db.settings = { ...this.db.settings, ...patch };
    this.persist();
    return this.db.settings;
  }

  public clearValveLogs(): void {
    this.db.valveLogs = [];
    this.persist();
  }

  public listValveLogs(limit = 100): ValveEventLogEntry[] {
    return limit > 0 ? this.db.valveLogs.slice(0, limit) : this.db.valveLogs;
  }

  public listAlarms(limit = 50): AlarmItem[] {
    if (this.pruneExpiredAlerts() > 0) {
      this.persist();
    }
    return limit > 0 ? this.db.alarms.slice(0, limit) : this.db.alarms;
  }

  public listReports(limit = 50): ReportItem[] {
    return limit > 0 ? this.db.reports.slice(0, limit) : this.db.reports;
  }

  public getTelemetrySeries(systemId: string, limit = 50): TelemetryTrendPoint[] {
    const series = this.db.blockTrends[systemId] ?? [];
    return limit > 0 ? series.slice(-limit) : series;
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

    if (managed.includes(settingKey) || managed.length > 0) {
      const adminActor = sys.autoControl.lastAdminEditor ?? 'Admin / Manager';
      this.pushStrictAlarm({
        systemId: sys.systemId,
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

  public queueCommand(
    systemId: string,
    kind: HardwareCommand['kind'],
    payload: Record<string, unknown>
  ): HardwareCommand {
    return this.queueHardwareCommand(systemId, kind, payload);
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

  public runModServiceAction(
    systemId: string,
    input: {
      action:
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
      value?: string | number | boolean;
      cmd?: string;
      payload?: Record<string, unknown>;
    },
    operatorId = 'Admin'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand; message: string } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const prevHw: HardwareTelemetryState = sys.hardware ?? {
      status: 'NORMAL',
      tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
      motorRelays: { motor1On: sys.pumpState === 'RUNNING', motor2On: false, motor3On: false },
      wlcSubMode: sys.autoControl.wlcSubMode ?? 'ULTRASONIC',
      protection: defaultProtectionConfig(),
    };

    const nextAuto = { ...sys.autoControl };
    const nextHw: HardwareTelemetryState = { ...prevHw };
    let nextPumpState = sys.pumpState;
    let nextOpMode = sys.operatingMode;
    let logs = [...(prevHw.serviceLogs ?? [])];
    const appendLog = (...entries: string[]) => {
      logs = [...logs, ...entries].slice(-50);
    };

    let message = 'Service action applied';

    switch (input.action) {
      case 'opMode': {
        const val = String(input.value ?? 'NORMAL').toUpperCase();
        nextAuto.operationMode =
          val === 'STARTER' ? 'STARTER' : val === 'DUAL' ? 'DUAL' : 'NORMAL';
        nextAuto.dualProbeEnabled = nextAuto.operationMode === 'DUAL';
        if (nextAuto.timingMode === 'MANUAL') {
          nextAuto.timingMode =
            nextAuto.normalSubMode === 'TIMER' || nextAuto.normalSubMode === 'TIMER_FULLY'
              ? 'CYCLIC'
              : 'WLC';
          nextOpMode = 'AUTO';
        }
        nextHw.dryRunTripped = false;
        nextHw.yieldingActive = false;
        message = `System mode set to ${nextAuto.operationMode}`;
        appendLog(`[${nowLabel}] SYSTEM MODE -> ${nextAuto.operationMode}`);
        break;
      }
      case 'normalSub': {
        const val = String(input.value ?? 'FULLY').toUpperCase();
        const allowed = ['SEMI', 'FULLY', 'TIMER', 'TIMER_FULLY', 'SEMI_TIMER'] as const;
        const nextSub = allowed.includes(val as (typeof allowed)[number])
          ? (val as (typeof allowed)[number])
          : 'FULLY';
        nextAuto.normalSubMode = nextSub;
        if (nextSub === 'SEMI' || nextSub === 'FULLY' || nextSub === 'SEMI_TIMER') {
          nextAuto.timingMode = 'WLC';
          nextAuto.combineWlcWithTimers = true;
          nextOpMode = 'AUTO';
        } else if (nextSub === 'TIMER') {
          nextAuto.combineWlcWithTimers = false;
          if (nextAuto.timingMode === 'WLC' || nextAuto.timingMode === 'MANUAL') {
            nextAuto.timingMode = 'CYCLIC';
          }
          nextOpMode = 'AUTO';
        } else if (nextSub === 'TIMER_FULLY') {
          nextAuto.combineWlcWithTimers = true;
          if (nextAuto.timingMode === 'WLC' || nextAuto.timingMode === 'MANUAL') {
            nextAuto.timingMode = 'CYCLIC';
          }
          nextOpMode = 'AUTO';
        }
        message = `Run mode set to ${nextSub}`;
        appendLog(`[${nowLabel}] RUN MODE -> ${nextSub} (timer=${nextAuto.timingMode}, sensorCutoff=${nextAuto.combineWlcWithTimers ? 'ON' : 'OFF'})`);
        break;
      }
      case 'timingMode': {
        const val = String(input.value ?? 'WLC').toUpperCase();
        const allowed = ['WLC', 'CYCLIC', 'SEQUENTIAL', 'SCHEDULE', 'MANUAL'] as const;
        nextAuto.timingMode = allowed.includes(val as (typeof allowed)[number])
          ? (val as (typeof allowed)[number])
          : 'WLC';
        nextOpMode = nextAuto.timingMode === 'MANUAL' ? 'MANUAL' : 'AUTO';
        message = `Timing program set to ${nextAuto.timingMode}`;
        appendLog(`[${nowLabel}] TIMING PROGRAM -> ${nextAuto.timingMode}`);
        break;
      }
      case 'wlcSub': {
        const val = String(input.value ?? 'ULTRASONIC').toUpperCase();
        nextAuto.wlcSubMode =
          val === 'FLOW' ? 'FLOW' : val === 'FLOAT' ? 'FLOAT' : 'ULTRASONIC';
        nextHw.wlcSubMode = nextAuto.wlcSubMode;
        if (nextAuto.normalSubMode === 'TIMER') {
          nextAuto.normalSubMode = 'TIMER_FULLY';
          nextAuto.combineWlcWithTimers = true;
        }
        message = `Level sensor set to ${nextAuto.wlcSubMode}`;
        appendLog(`[${nowLabel}] WLC MENU -> ${nextAuto.wlcSubMode}`);
        break;
      }
      case 'ultraMode': {
        const val = String(input.value ?? 'INCHES').toUpperCase();
        nextAuto.wlcSubMode = 'ULTRASONIC';
        nextHw.wlcSubMode = 'ULTRASONIC';
        nextAuto.ultraMode = val === 'DEPTH_PCT' ? 'DEPTH_PCT' : 'INCHES';
        if (nextAuto.normalSubMode === 'TIMER') {
          nextAuto.normalSubMode = 'TIMER_FULLY';
          nextAuto.combineWlcWithTimers = true;
        }
        message =
          nextAuto.ultraMode === 'DEPTH_PCT'
            ? 'Ultra Sub-Mode: Tank Depth %'
            : 'Ultra Sub-Mode: Level (in)';
        appendLog(`[${nowLabel}] ULTRA SUB-MODE -> ${nextAuto.ultraMode}`);
        break;
      }
      case 'displayUnit': {
        const val = String(input.value ?? 'PCT').toUpperCase();
        const unit = val === 'IN' ? 'IN' : val === 'CM' ? 'CM' : 'PCT';
        nextAuto.displayUnit = unit;
        nextHw.displayUnit = unit;
        message = `Display unit set to ${unit}`;
        appendLog(`[${nowLabel}] DISPLAY UNIT -> ${unit}`);
        break;
      }
      case 'semiControl': {
        const turnOn = Boolean(input.value);
        nextPumpState = turnOn ? 'RUNNING' : 'STOPPED';
        nextHw.motorRelays = {
          ...nextHw.motorRelays,
          motor1On: turnOn,
          motor2On: turnOn,
          motor3On: turnOn && nextAuto.operationMode === 'STARTER',
        };
        nextHw.dryRunTripped = false;
        nextHw.yieldingActive = false;
        message = turnOn ? 'Pump started from Service Console' : 'Pump stopped from Service Console';
        appendLog(`[${nowLabel}] PUMP CONTROL -> ${turnOn ? 'STARTED' : 'STOPPED'}`);
        break;
      }
      case 'triggerStarter': {
        nextAuto.operationMode = 'STARTER';
        nextOpMode = 'AUTO';
        nextPumpState = 'RUNNING';
        nextHw.starterStage = 'PRE_M3';
        nextHw.motorRelays = { motor1On: true, motor2On: true, motor3On: false };
        nextHw.dryRunTripped = false;
        nextHw.yieldingActive = false;
        message = `Starter sequence started (Pre-M3: ${nextAuto.preM3DelaySec ?? 10}s, Post-M3: ${nextAuto.postM3DelaySec ?? 3}s)`;
        appendLog(`[${nowLabel}] STARTER SEQ STARTED (PR:${nextAuto.preM3DelaySec ?? 10}s PT:${nextAuto.postM3DelaySec ?? 3}s)`);
        break;
      }
      case 'testFlow': {
        const flowLpm = nextHw.flowRateLpm ?? 0;
        const pulses = nextHw.flowPulses ?? Math.round(flowLpm * 7.5);
        message =
          flowLpm > 0.1
            ? `FLOW PASS: ${flowLpm.toFixed(2)} L/m (${pulses} pulses)`
            : 'FLOW TEST QUEUED: Run water or blow into YF-S201 (GPIO19)';
        appendLog(
          `[${nowLabel}] FLOW TEST (YF-S201 G19) | rate=${flowLpm.toFixed(2)} L/m pulses=${pulses} total=${(nextHw.totalFlowLiters ?? 0).toFixed(2)} L`
        );
        break;
      }
      case 'resetFlow': {
        nextHw.flowRateLpm = 0;
        nextHw.totalFlowLiters = 0;
        nextHw.flowPulses = 0;
        nextHw.dryRunTripped = false;
        nextHw.yieldingActive = false;
        nextHw.yieldingRemainingSec = 0;
        message = 'Flow counters & dry-run trip cleared';
        appendLog(`[${nowLabel}] FLOW COUNTER RESET -> 0.00 L (pulses=0)`);
        break;
      }
      case 'toggleLcdPage': {
        const nextPage = (nextHw.lcdPage ?? 0) === 0 ? 1 : 0;
        nextHw.lcdPage = nextPage;
        message = `LCD page toggled to Page ${nextPage + 1}`;
        appendLog(`[${nowLabel}] LCD PAGE -> ${nextPage + 1}`);
        break;
      }
      case 'syncRtc': {
        const pl = input.payload ?? {};
        const h = typeof pl.hour === 'number' ? pl.hour : new Date().getHours();
        const m = typeof pl.minute === 'number' ? pl.minute : new Date().getMinutes();
        const d = typeof pl.dayOfWeek === 'number' ? pl.dayOfWeek : new Date().getDay();
        const hh = String(Math.max(0, Math.min(23, Math.round(h)))).padStart(2, '0');
        const mm = String(Math.max(0, Math.min(59, Math.round(m)))).padStart(2, '0');
        nextHw.rtcOk = nextHw.rtcOk ?? false;
        message = nextHw.rtcOk
          ? `Hardware RTC synced to ${hh}:${mm} (Day ${d})`
          : `Soft Clock synced to ${hh}:${mm} (Day ${d})`;
        appendLog(`[${nowLabel}] SET TIME -> ${hh}:${mm} (DOW=${d}, ${nextHw.rtcOk ? 'HW RTC' : 'SOFT'})`);
        break;
      }
      case 'saveSettings': {
        const pl = input.payload ?? {};
        const nextProt = { ...(nextHw.protection ?? defaultProtectionConfig()) };
        if (typeof pl.voltageLower === 'number') nextProt.voltageLower = Math.max(50, Math.min(300, pl.voltageLower));
        if (typeof pl.voltageUpper === 'number') nextProt.voltageUpper = Math.max(nextProt.voltageLower + 5, Math.min(350, pl.voltageUpper));
        if (typeof pl.currentLower === 'number') nextProt.currentLower = Math.max(0, Math.min(30, pl.currentLower));
        if (typeof pl.currentUpper === 'number') nextProt.currentUpper = Math.max(nextProt.currentLower + 0.5, Math.min(50, pl.currentUpper));
        nextHw.protection = nextProt;

        if (typeof pl.yieldingTimeMin === 'number') nextAuto.yieldingTimeMin = Math.max(0, Math.min(3600, Math.round(pl.yieldingTimeMin)));
        if (typeof pl.preM3DelaySec === 'number') nextAuto.preM3DelaySec = Math.max(0, Math.min(3600, Math.round(pl.preM3DelaySec)));
        if (typeof pl.postM3DelaySec === 'number') nextAuto.postM3DelaySec = Math.max(0, Math.min(3600, Math.round(pl.postM3DelaySec)));
        if (typeof pl.dryRunDelaySec === 'number') nextAuto.dryRunDelaySec = Math.max(0, Math.min(3600, Math.round(pl.dryRunDelaySec)));
        if (typeof pl.semiCountdownSec === 'number') nextAuto.semiCountdownSec = Math.max(1, Math.min(3600, Math.round(pl.semiCountdownSec)));
        if (typeof pl.floatStartLevelM === 'number') nextAuto.floatStartLevelM = Number(pl.floatStartLevelM);
        if (typeof pl.floatEndLevelM === 'number') nextAuto.floatEndLevelM = Number(pl.floatEndLevelM);
        if (typeof pl.ultraStartLevelIn === 'number') nextAuto.ultraStartLevelIn = Number(pl.ultraStartLevelIn);
        if (typeof pl.ultraEndLevelIn === 'number') nextAuto.ultraEndLevelIn = Number(pl.ultraEndLevelIn);
        if (typeof pl.ultraTankDepthIn === 'number') nextAuto.ultraTankDepthIn = Math.max(4, Math.min(400, Number(pl.ultraTankDepthIn)));
        if (typeof pl.ultraLowPct === 'number') {
          nextAuto.ultraLowPct = Math.max(1, Math.min(98, Math.round(pl.ultraLowPct)));
          nextAuto.destLowStartPct = nextAuto.ultraLowPct;
        }
        if (typeof pl.ultraHighPct === 'number') {
          nextAuto.ultraHighPct = Math.max((nextAuto.ultraLowPct ?? 25) + 1, Math.min(99, Math.round(pl.ultraHighPct)));
          nextAuto.destHighStopPct = nextAuto.ultraHighPct;
        }
        if (Array.isArray(pl.wlcRelays) && pl.wlcRelays.length === 3) {
          nextAuto.wlcRelays = [Boolean(pl.wlcRelays[0]), Boolean(pl.wlcRelays[1]), Boolean(pl.wlcRelays[2])];
        }
        if (Array.isArray(pl.cyclicEnabled) && pl.cyclicEnabled.length === 3) {
          nextAuto.cyclicEnabled = [Boolean(pl.cyclicEnabled[0]), Boolean(pl.cyclicEnabled[1]), Boolean(pl.cyclicEnabled[2])];
        }
        if (Array.isArray(pl.cyclicOnTimesSec) && pl.cyclicOnTimesSec.length === 3) {
          nextAuto.cyclicOnTimesSec = [
            Math.max(1, Number(pl.cyclicOnTimesSec[0]) || 1),
            Math.max(1, Number(pl.cyclicOnTimesSec[1]) || 1),
            Math.max(1, Number(pl.cyclicOnTimesSec[2]) || 1),
          ];
          nextAuto.cyclicRunSec = nextAuto.cyclicOnTimesSec[0];
        }
        if (Array.isArray(pl.cyclicOffTimesSec) && pl.cyclicOffTimesSec.length === 3) {
          nextAuto.cyclicOffTimesSec = [
            Math.max(1, Number(pl.cyclicOffTimesSec[0]) || 1),
            Math.max(1, Number(pl.cyclicOffTimesSec[1]) || 1),
            Math.max(1, Number(pl.cyclicOffTimesSec[2]) || 1),
          ];
          nextAuto.cyclicRestSec = nextAuto.cyclicOffTimesSec[0];
        }
        if (Array.isArray(pl.seqDurationsSec) && pl.seqDurationsSec.length === 3) {
          nextAuto.seqDurationsSec = [
            Math.max(1, Number(pl.seqDurationsSec[0]) || 1),
            Math.max(1, Number(pl.seqDurationsSec[1]) || 1),
            Math.max(1, Number(pl.seqDurationsSec[2]) || 1),
          ];
        }
        if (Array.isArray(pl.seqMotorOrder) && pl.seqMotorOrder.length === 3) {
          nextAuto.seqMotorOrder = [
            Number(pl.seqMotorOrder[0]) || 0,
            Number(pl.seqMotorOrder[1]) || 0,
            Number(pl.seqMotorOrder[2]) || 0,
          ];
        }
        if (Array.isArray(pl.programSlots)) {
          nextAuto.programSlots = pl.programSlots as ProgramSlot[];
        }
        const sectionTag = typeof pl.section === 'string' ? pl.section : 'SETTINGS';
        message = `${sectionTag} parameters saved to controller`;
        appendLog(`[${nowLabel}] SAVED ${sectionTag} SETTINGS`);
        break;
      }
      case 'factoryReset': {
        const resetScope =
          String(input.payload?.resetScope ?? input.value ?? 'FULL_WIPE').toUpperCase() === 'KEEP_EEPROM'
            ? 'KEEP_EEPROM'
            : 'FULL_WIPE';

        // Reset runtime motor/pump, trip, LCD page, and flow telemetry in both reset modes
        nextPumpState = 'STOPPED';
        nextHw.status = 'NORMAL';
        nextHw.tripFlags = { vHigh: false, vLow: false, iHigh: false, iLow: false };
        nextHw.tripReason = undefined;
        nextHw.motorRelays = { motor1On: false, motor2On: false, motor3On: false };
        nextHw.flowRateLpm = 0;
        nextHw.totalFlowLiters = 0;
        nextHw.flowPulses = 0;
        nextHw.dryRunTripped = false;
        nextHw.yieldingActive = false;
        nextHw.lcdPage = 0;

        this.db.alarms = this.db.alarms.filter((a) => a.systemId !== systemId);
        this.db.valveLogs = this.db.valveLogs.filter((v) => v.systemId !== systemId);

        if (resetScope === 'KEEP_EEPROM') {
          // Soft / Operational Reset: keeps EEPROM limits, schedules, WLC, router config, and V Varma identity
          message =
            'Operational Reset complete — runtime, flow & alerts cleared (EEPROM & router config preserved)';
          appendLog(`[${nowLabel}] SOFT RESET OK (EEPROM & SAVED ROUTER CONFIG KEPT)`);
        } else {
          // Full Wipe: restores Stage 7 DEFAULT_SETTINGS + clears saved router/ESP bindings (preserves V Varma identity)
          nextOpMode = 'AUTO';
          nextAuto.operationMode = 'NORMAL';
          nextAuto.normalSubMode = 'SEMI';
          nextAuto.timingMode = 'CYCLIC';
          nextAuto.wlcSubMode = 'FLOAT';
          nextAuto.ultraMode = 'INCHES';
          nextAuto.displayUnit = 'PCT';
          nextAuto.floatStartLevelM = 0.3;
          nextAuto.floatEndLevelM = 1.2;
          nextAuto.ultraStartLevelIn = 12.0;
          nextAuto.ultraEndLevelIn = 48.0;
          nextAuto.ultraTankDepthIn = 60.0;
          nextAuto.ultraLowPct = 25;
          nextAuto.ultraHighPct = 80;
          nextAuto.destLowStartPct = 25;
          nextAuto.destHighStopPct = 80;
          nextAuto.wlcRelays = [true, true, true];
          nextAuto.cyclicEnabled = [true, true, true];
          nextAuto.cyclicOnTimesSec = [2, 2, 2];
          nextAuto.cyclicOffTimesSec = [2, 2, 2];
          nextAuto.seqDurationsSec = [5, 5, 5];
          nextAuto.seqMotorOrder = [0, 1, 2];
          nextAuto.semiCountdownSec = 60;
          nextAuto.preM3DelaySec = 10;
          nextAuto.postM3DelaySec = 3;
          nextAuto.yieldingTimeMin = 40;
          nextAuto.dryRunDelaySec = 13;
          nextAuto.dualProbeEnabled = false;
          nextHw.protection = defaultProtectionConfig();
          nextHw.wlcSubMode = 'FLOAT';
          nextHw.displayUnit = 'PCT';

          this.db.discoveredEsps = (this.db.discoveredEsps ?? []).filter(
            (dev) => dev.pairedSystemId !== systemId
          );
          if (this.db.modConfig?.espModules) {
            for (const [modKey, modEntry] of Object.entries(this.db.modConfig.espModules)) {
              if (modEntry.systemId === systemId) {
                delete this.db.modConfig.espModules[modKey];
              }
            }
          }

          message =
            'Complete Reset applied — Stage 7 EEPROM defaults restored & saved router/Wi-Fi config cleared (V Varma identity kept)';
          appendLog(`[${nowLabel}] COMPLETE RESET OK (EEPROM DEFAULTS + ROUTER CONFIG CLEARED)`);
        }
        break;
      }
      case 'serialCmd': {
        const rawCmd = (input.cmd ?? '').trim();
        const cmdLower = rawCmd.toLowerCase();
        if (cmdLower === 'clear') {
          logs = [];
          message = 'Service monitor log cleared';
        } else {
          appendLog(`> ${rawCmd || 'status'}`);
          if (cmdLower === 'help') {
            appendLog('Commands: help, i2c, ultra, flow, eeprom, pins, status, clear');
          } else if (cmdLower === 'i2c') {
            appendLog(`I2C BUS (SDA=GPIO21, SCL=GPIO22) | LCD=0x27 | RTC(0x68)=${nextHw.rtcOk ? 'DETECTED' : 'SOFT_CLOCK'}`);
          } else if (cmdLower === 'ultra') {
            const cm = nextHw.ultrasonicDistanceCm ?? 0;
            appendLog(`ULTRA (TRIG=G27, ECHO=G14) | dist=${cm.toFixed(1)}cm (${(cm / 2.54).toFixed(2)}in) level=${sys.destinationTank.levelPercent.toFixed(1)}%`);
          } else if (cmdLower === 'flow') {
            appendLog(`FLOW (YF-S201 G19) | rate=${(nextHw.flowRateLpm ?? 0).toFixed(2)} L/m | total=${(nextHw.totalFlowLiters ?? 0).toFixed(2)} L`);
          } else if (cmdLower === 'eeprom') {
            appendLog(`EEPROM/NVS | ver=${sys.eepromSync?.configVersion ?? 1} status=${sys.eepromSync?.status ?? 'AWAITING_HARDWARE'} | semi=${nextAuto.semiCountdownSec ?? 60}s pre=${nextAuto.preM3DelaySec ?? 10}s post=${nextAuto.postM3DelaySec ?? 3}s yld=${nextAuto.yieldingTimeMin ?? 40}m dry=${nextAuto.dryRunDelaySec ?? 13}s`);
          } else if (cmdLower === 'pins') {
            appendLog(`PINS | Relays=G16/17/18 Flow=G19 Ultra=G27/G14 Probe=G34 V=G36 I=G39 I2C=G21/G22`);
          } else if (cmdLower === 'status') {
            appendLog(`STATUS | op=${nextAuto.operationMode ?? 'NORMAL'} mode=${nextAuto.timingMode} wlc=${nextAuto.wlcSubMode ?? 'ULTRASONIC'} | V=${sys.supplyVoltageVolts}V I=${Math.round(sys.motorCurrentAmps * 1000)}mA P=${Math.round(sys.motorPowerKw * 1000)}W | RTC=${nextHw.rtcOk ? 1 : 0}`);
          } else {
            appendLog(`Queued hardware command "${rawCmd}" — awaiting ESP32 response.`);
          }
          message = `Executed monitor command "${rawCmd || 'status'}"`;
        }
        break;
      }
    }

    const lcd = formatStage7LcdLines(
      {
        supplyVoltageVolts: sys.supplyVoltageVolts,
        motorCurrentAmps: sys.motorCurrentAmps,
        motorPowerKw: sys.motorPowerKw,
        pumpState: nextPumpState,
        destinationTank: sys.destinationTank,
        autoControl: nextAuto,
        hardware: nextHw,
      },
      nextHw.lcdPage
    );
    nextHw.lcdLine0 = lcd.line0;
    nextHw.lcdLine1 = lcd.line1;
    nextHw.lcdPage = lcd.page;
    nextHw.serviceLogs = logs;

    const isFactoryAction = input.action === 'factoryReset';
    const isFullWipe =
      isFactoryAction &&
      String(input.payload?.resetScope ?? input.value ?? 'FULL_WIPE').toUpperCase() !== 'KEEP_EEPROM';
    const resetFloorUsers = (users: FloorUserConnection[]) =>
      users.map((u) => ({
        ...u,
        drawingWater: false,
        dailyLiters: 0,
        flowRateLpm: 0,
        shortWindowLiters: 0,
        cutoffActive: false,
        espDeviceCode: isFullWipe ? undefined : u.espDeviceCode,
      }));

    const updated: ScadaSystemSnapshot = {
      ...sys,
      operatingMode: nextOpMode,
      pumpState: nextPumpState,
      motorState: nextPumpState === 'RUNNING' ? 'ENERGIZED' : 'IDLE',
      irlRelayState: isFactoryAction ? 'OFF' : sys.irlRelayState,
      eepromSync: isFullWipe
        ? {
            configVersion: (sys.eepromSync?.configVersion ?? 1) + 1,
            status: 'AWAITING_HARDWARE',
            lastSavedAt: nowLabel,
          }
        : sys.eepromSync,
      destinationTank: isFactoryAction
        ? {
            ...sys.destinationTank,
            floorUsers: resetFloorUsers(sys.destinationTank.floorUsers),
          }
        : sys.destinationTank,
      autoControl: nextAuto,
      hardware: nextHw,
      lastUpdated: nowLabel,
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Service Console: ${message}`, `${sys.blockCode} Block`, 'system', {
      systemId,
      visibility: 'BLOCK',
    });
    const command = this.queueHardwareCommand(systemId, 'SERVICE_CMD', {
      action: input.action,
      value: input.value,
      cmd: input.cmd,
      payload: input.payload,
      timeIso: new Date().toISOString(),
    });
    this.persist();
    return { system: updated, command, message };
  }

  public getModConfig(): ModConfig {
    const defaults = createDefaultModConfig();
    if (!this.db.modConfig) {
      this.db.modConfig = defaults;
    }
    return {
      disabledSections: {
        ...defaults.disabledSections,
        ...(this.db.modConfig.disabledSections ?? {}),
      },
      hiddenOptions: {
        ...defaults.hiddenOptions,
        ...(this.db.modConfig.hiddenOptions ?? {}),
      },
      espModules: this.db.modConfig.espModules ?? {},
    };
  }

  public getLinkedModModuleForSystem(systemId: string): {
    module?: ModEspModuleSettings;
    device?: DiscoveredEspDevice;
  } {
    const sys = this.db.scadaSystems[systemId];
    const mod = this.getModConfig();
    const devices = this.db.discoveredEsps ?? [];
    const device = devices.find(
      (d) =>
        d.pairedSystemId === systemId ||
        (sys && (d.deviceId === sys.controllerTag || d.pairingCode === sys.controllerTag))
    );
    const modEntry = Object.values(mod.espModules).find(
      (m) =>
        m.systemId === systemId ||
        (device && (m.moduleId === device.pairingCode || m.moduleId === device.deviceId)) ||
        (sys && m.moduleId === sys.controllerTag)
    );
    return { module: modEntry, device };
  }

  public isSystemModuleDisabled(systemId: string): boolean {
    const { module } = this.getLinkedModModuleForSystem(systemId);
    return Boolean(module && module.enabled === false);
  }

  public isSystemFeatureEnabled(
    systemId: string,
    feature: keyof ModEspModuleSettings['features']
  ): boolean {
    const { module } = this.getLinkedModModuleForSystem(systemId);
    if (!module) return true;
    return module.enabled !== false && module.features[feature] !== false;
  }

  public getEspConfigBundle(systemId: string): Record<string, unknown> | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    const protection = sys.hardware?.protection ?? defaultProtectionConfig();
    const { module, device } = this.getLinkedModModuleForSystem(systemId);
    return {
      systemId: sys.systemId,
      tankCount: sys.tankCount ?? 2,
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
      // Firmware hardware parameters from calibration_code.ino / prejesh.ino
      wlcSubMode: sys.autoControl.wlcSubMode ?? sys.hardware?.wlcSubMode ?? 'ULTRASONIC',
      operationMode: sys.autoControl.operationMode ?? 'NORMAL',
      normalSubMode: sys.autoControl.normalSubMode ?? 'FULLY',
      semiCountdownSec: sys.autoControl.semiCountdownSec ?? 60,
      preM3DelaySec: sys.autoControl.preM3DelaySec ?? 10,
      postM3DelaySec: sys.autoControl.postM3DelaySec ?? 3,
      yieldingTimeMin: sys.autoControl.yieldingTimeMin ?? 40,
      dryRunDelaySec: sys.autoControl.dryRunDelaySec ?? 13,
      dualProbeEnabled: sys.autoControl.dualProbeEnabled ?? false,
      displayUnit: sys.autoControl.displayUnit ?? 'PCT',
      floatStartLevelM: sys.autoControl.floatStartLevelM ?? 0.3,
      floatEndLevelM: sys.autoControl.floatEndLevelM ?? 1.2,
      ultraStartLevelM: sys.autoControl.ultraStartLevelM ?? 0.3,
      ultraEndLevelM: sys.autoControl.ultraEndLevelM ?? 1.2,
      ultraMode: sys.autoControl.ultraMode ?? 'INCHES',
      ultraTankDepthIn: sys.autoControl.ultraTankDepthIn ?? 60.0,
      ultraLowPct: sys.autoControl.ultraLowPct ?? sys.autoControl.destLowStartPct,
      ultraHighPct: sys.autoControl.ultraHighPct ?? sys.autoControl.destHighStopPct,
      ultraStartLevelIn: sys.autoControl.ultraStartLevelIn ?? 12.0,
      ultraEndLevelIn: sys.autoControl.ultraEndLevelIn ?? 48.0,
      wlcRelays: sys.autoControl.wlcRelays ?? [true, true, true],
      cyclicOnTimesSec: sys.autoControl.cyclicOnTimesSec ?? [2, 2, 2],
      cyclicOffTimesSec: sys.autoControl.cyclicOffTimesSec ?? [2, 2, 2],
      cyclicEnabled: sys.autoControl.cyclicEnabled ?? [true, true, true],
      seqDurationsSec: sys.autoControl.seqDurationsSec ?? [5, 5, 5],
      seqMotorOrder: sys.autoControl.seqMotorOrder ?? [0, 1, 2],
      programSlots: sys.autoControl.programSlots ?? [],
      protection,
      moduleEnabled: module ? module.enabled : true,
      espModule: module ?? null,
      boardType: resolveBoardProfile(module?.boardType ?? device?.boardType ?? device?.firmwareVersion).boardId,
      gpioProtocolVersion: 1,
      pinAssignments: device?.pinAssignments ?? [],
      customValves: sys.customValves ?? [],
      plcChannels: this.resolvePlcChannels(sys),
    };
  }

  private getLinkedBoardTypeForSystem(systemId: string): string {
    const { module, device } = this.getLinkedModModuleForSystem(systemId);
    return resolveBoardProfile(module?.boardType ?? device?.boardType ?? device?.firmwareVersion).boardId;
  }

  private isSystemDeviceOnline(systemId: string): boolean {
    const seen = this.lastHardwareSeenAt[systemId];
    return Boolean(seen && Date.now() - seen <= 60_000);
  }

  private lookupGpioMapValue(
    map: Record<string, boolean> | undefined,
    boardType: string,
    ch: Pick<EspPlcChannel, 'id' | 'tag' | 'pin'>
  ): boolean | undefined {
    if (!map || typeof map !== 'object') return undefined;
    if (typeof map[ch.pin] === 'boolean') return map[ch.pin];
    if (typeof map[ch.tag] === 'boolean') return map[ch.tag];
    if (typeof map[ch.id] === 'boolean') return map[ch.id];
    const canonPins = normalizeBoardPins(boardType, ch.pin);
    for (const [k, v] of Object.entries(map)) {
      if (typeof v !== 'boolean') continue;
      if (k.toUpperCase() === ch.pin.toUpperCase() || k.toUpperCase() === ch.tag.toUpperCase()) {
        return v;
      }
      const kCanon = normalizeBoardPins(boardType, k);
      if (kCanon.some((tok) => canonPins.includes(tok))) {
        return v;
      }
    }
    return undefined;
  }

  private syncDevicePinsToSystem(device: DiscoveredEspDevice, modEntry?: ModEspModuleSettings): void {
    const sysId = device.pairedSystemId ?? modEntry?.systemId;
    if (!sysId || !this.db.scadaSystems[sysId]) return;
    const sys = this.db.scadaSystems[sysId];
    const boardType = resolveBoardProfile(
      modEntry?.boardType ?? device.boardType ?? device.firmwareVersion
    ).boardId;
    const currentChannels = this.resolvePlcChannels(sys);
    const channelById = new Map(currentChannels.map((c) => [c.id, c]));
    const updatedBuiltInIds = new Set<string>();
    const nextCustomPinChannels: EspPlcChannel[] = [];
    const customTagCounts = {
      INPUT: currentChannels.filter((c) => c.direction === 'INPUT').length,
      OUTPUT: currentChannels.filter((c) => c.direction === 'OUTPUT').length,
    };

    const nextAssignments: PinAssignment[] = (device.pinAssignments ?? []).map((rawRow) => {
      const direction = inferAssignmentDirection(rawRow);
      const mapped = mapRoleToPlcBinding(rawRow.role, direction);
      const canon = normalizeBoardPins(boardType, rawRow.pin)[0] ?? rawRow.pin.trim().toUpperCase();
      const label = rawRow.label?.trim() || defaultRoleLabel(rawRow.role);

      if (mapped.fixedChannelId && channelById.has(mapped.fixedChannelId)) {
        const existingBuiltIn = channelById.get(mapped.fixedChannelId)!;
        if (rawRow.enabled !== false) {
          channelById.set(mapped.fixedChannelId, {
            ...existingBuiltIn,
            pin: rawRow.pin.trim(),
            label: rawRow.label?.trim() || existingBuiltIn.label,
            activeLow: rawRow.activeLow ?? existingBuiltIn.activeLow,
            devicePairingCode: device.pairingCode,
          });
          updatedBuiltInIds.add(mapped.fixedChannelId);
        }
        return {
          ...rawRow,
          direction,
          label,
          channelId: mapped.fixedChannelId,
          tag: existingBuiltIn.tag,
        };
      }

      const stableId =
        rawRow.channelId?.trim() ||
        rawRow.id?.trim() ||
        `PLC-PIN-${device.pairingCode.replace(/[^A-Z0-9]/g, '')}-${canon}`;
      const existingCustom = channelById.get(stableId);
      let tag = rawRow.tag?.trim().toUpperCase() || existingCustom?.tag;
      if (!tag) {
        customTagCounts[direction] += 1;
        tag = `${mapped.defaultTagPrefix}-${String(customTagCounts[direction]).padStart(2, '0')}`;
      }

      if (rawRow.enabled !== false) {
        nextCustomPinChannels.push({
          id: stableId,
          tag,
          label,
          direction,
          pin: rawRow.pin.trim(),
          active: existingCustom?.active ?? false,
          commandedActive: existingCustom?.commandedActive,
          reportedActive: existingCustom?.reportedActive ?? rawRow.reportedActive,
          syncStatus: existingCustom?.syncStatus,
          overrideMode: direction === 'INPUT' ? existingCustom?.overrideMode ?? 'AUTO' : undefined,
          binding: mapped.binding,
          activeLow: Boolean(rawRow.activeLow),
          devicePairingCode: device.pairingCode,
          lastReportedAt: existingCustom?.lastReportedAt ?? rawRow.lastReportedAt,
        });
      }

      return {
        ...rawRow,
        id: rawRow.id ?? stableId,
        channelId: stableId,
        tag,
        direction,
        label,
      };
    });

    device.pinAssignments = nextAssignments;
    const isBuiltInId = (id: string) =>
      id.startsWith('PLC-IN-') || id.startsWith('PLC-OUT-');
    const keptExistingCustoms = currentChannels.filter(
      (c) =>
        !isBuiltInId(c.id) &&
        c.devicePairingCode?.toUpperCase() !== device.pairingCode.toUpperCase() &&
        !c.id.startsWith(`PLC-PIN-${device.pairingCode.replace(/[^A-Z0-9]/g, '')}-`)
    );
    const builtIns = Array.from(channelById.values()).filter((c) => isBuiltInId(c.id));

    this.db.scadaSystems[sysId] = {
      ...sys,
      plcChannels: [...builtIns, ...keptExistingCustoms, ...nextCustomPinChannels],
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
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
        createdAt: new Date().toISOString(),
        title: `Excess Short-Period Water Notice — ${house.userName}`,
        type: 'Excess Usage Notice',
        date: todayDate,
        equipmentScope: `${sys.blockCode} Block · ${house.userName}${house.floorLabel ? ` (${house.floorLabel})` : ''}`,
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
        isDemo: false,
      };
      this.db.reports = [report, ...this.db.reports.slice(0, 99)];
      this.pushStrictAlarm({
        systemId: sys.systemId,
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
        systemId: sys.systemId,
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

  public createBlock(
    params: {
      name: string;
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
    },
    operatorId: string,
    ownerUserId?: string
  ): { system: ScadaSystemSnapshot } | { error: string; status: number } {
    const cleanName = params.name.trim();
    if (cleanName.length < 1) {
      return { error: 'Block name is required.', status: 400 };
    }
    const slug =
      cleanName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 16) || 'BLOCK';
    let systemId = `BLK-${slug}`;
    let counter = 2;
    while (this.db.scadaSystems[systemId]) {
      systemId = `BLK-${slug}-${counter}`;
      counter += 1;
    }

    const system: ScadaSystemSnapshot = {
      ...createEmptyBlockSystem({
        systemId,
        blockName: cleanName,
        controllerTag: params.controllerTag,
        tankCount: params.tankCount,
        tankModel: params.tankModel,
        sourceName: params.sourceName,
        reserveName: params.reserveName,
        destName: params.destName,
        sourceCapacityLiters: params.sourceCapacityLiters,
        reserveCapacityLiters: params.reserveCapacityLiters,
        destCapacityLiters: params.destCapacityLiters,
        initialCustomValves: params.initialCustomValves,
      }),
      ownerUserId: ownerUserId ?? 'USR-2',
    };
    this.db.scadaSystems[systemId] = system;
    this.db.blockTrends[systemId] = [];
    if (!this.db.settings.defaultFacilityId) {
      this.db.settings.defaultFacilityId = systemId;
    }
    this.addActivity(operatorId, 'Added block', cleanName, 'system', {
      systemId,
      ownerUserId: system.ownerUserId,
      visibility: 'BLOCK',
    });
    this.persist();
    return { system };
  }

  public deleteBlock(systemId: string, operatorId: string): boolean {
    const existing = this.db.scadaSystems[systemId];
    if (!existing) return false;
    delete this.db.scadaSystems[systemId];
    delete this.db.blockTrends[systemId];
    delete this.lastHardwareSeenAt[systemId];
    if (this.db.settings.defaultFacilityId === systemId) {
      this.db.settings.defaultFacilityId = Object.keys(this.db.scadaSystems)[0] ?? '';
    }
    this.addActivity(operatorId, 'Removed block', existing.blockCode, 'system', {
      systemId,
      visibility: 'COMPLEX',
    });
    this.persist();
    return true;
  }

  public addHouseToBlock(
    systemId: string,
    params: {
      houseName: string;
      floorLabel?: string;
      unitLabel?: string;
      shortWindowLimitLiters?: number;
    },
    operatorId: string
  ): ScadaSystemSnapshot | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    const cleanHouse = params.houseName.trim();
    if (cleanHouse.length < 1) {
      return { error: 'House name is required.', status: 400 };
    }
    const existingHouses = sys.destinationTank.floorUsers;
    const nextIdx = existingHouses.length + 1;
    const unitLabel =
      params.unitLabel?.trim() ||
      cleanHouse.replace(/\s+/g, '').slice(0, 8).toUpperCase() ||
      `H${nextIdx}`;
    const newHouse: FloorUserConnection = {
      id: nextId('HSE'),
      floorLabel: params.floorLabel?.trim() ?? '',
      unitLabel,
      userName: cleanHouse,
      drawingWater: false,
      sharePercent: 0,
      dailyLiters: 0,
      flowRateLpm: 0,
      shortWindowLiters: 0,
      shortWindowLimitLiters: Math.max(10, Number(params.shortWindowLimitLiters) || 120),
      assignedLimitLiters: null,
      cutoffActive: false,
    };

    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: {
        ...sys.destinationTank,
        floorUsers: [...existingHouses, newHouse],
      },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, 'Added house', `${sys.blockCode} · ${cleanHouse}`, 'system', {
      systemId,
      houseId: newHouse.id,
      visibility: 'BLOCK',
    });
    this.persist();
    return updated;
  }

  public removeHouseFromBlock(
    systemId: string,
    houseId: string,
    operatorId: string
  ): ScadaSystemSnapshot | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    const target = sys.destinationTank.floorUsers.find((h) => h.id === houseId);
    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: {
        ...sys.destinationTank,
        floorUsers: sys.destinationTank.floorUsers.filter((h) => h.id !== houseId),
      },
    };
    this.db.scadaSystems[systemId] = updated;
    if (target) {
      this.addActivity(operatorId, 'Removed house', `${sys.blockCode} · ${target.userName}`, 'system', {
        systemId,
        houseId: target.id,
        visibility: 'BLOCK',
      });
    }
    this.persist();
    return updated;
  }

  public stepSimulationTick(activeSystemId?: string): void {
    const tickSec = Math.max(1, this.db.settings.telemetryIntervalSec || 2);
    for (const [sysId, prev] of Object.entries(this.db.scadaSystems)) {
      if (this.isHardwareLive(sysId)) {
        prev.dataSource = 'LIVE_HARDWARE';
        prev.isDemo = false;
        continue;
      }

      if (this.isSystemModuleDisabled(sysId)) {
        prev.dataSource = 'CONFIGURED';
        prev.isDemo = false;
        prev.controllerHealth = 'Disabled by Admin Mod';
        continue;
      }

      prev.dataSource = 'CONFIGURED';
      prev.isDemo = false;
      prev.controllerHealth = 'Awaiting Hardware Telemetry';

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
      let nextPhase = prev.autoControl.cyclePhase;
      let nextRemSec = prev.autoControl.cycleRemainingSec;
      let nextAutoAction = prev.autoControl.lastAutoAction;
      const timingMode = prev.autoControl.timingMode ?? 'WLC';
      const combineWlc = prev.autoControl.combineWlcWithTimers ?? true;

      if (prev.operatingMode === 'AUTO' && timingMode !== 'MANUAL') {
        const wlcLowCutoffHit =
          prev.flowDirection === 'FORWARD'
            ? prev.sourceTank.levelPercent <= prev.autoControl.sourceLowCutoffPct
            : prev.destinationTank.levelPercent <= prev.autoControl.destLowStartPct;
        const wlcHighTargetHit =
          prev.flowDirection === 'FORWARD'
            ? prev.destinationTank.levelPercent >= prev.autoControl.destHighStopPct
            : prev.sourceTank.levelPercent >= 90;

        if (!valvesOpenForTransfer) {
          nextPumpState = 'STOPPED';
          nextAutoAction = 'Valve closed -> IRL Motor Relay OFF';
        } else if (timingMode === 'CYCLIC') {
          nextRemSec = nextRemSec - tickSec;
          if (nextRemSec <= 0) {
            if (nextPhase === 'RUN') {
              nextPhase = 'REST';
              nextRemSec = Math.max(4, prev.autoControl.cyclicRestSec);
            } else {
              nextPhase = 'RUN';
              nextRemSec = Math.max(4, prev.autoControl.cyclicRunSec);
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
            prev.autoControl.scheduleOnTime,
            prev.autoControl.scheduleOffTime
          );
          if (!inWindow) {
            nextPumpState = 'STOPPED';
            nextAutoAction = `Outside daily schedule (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
          } else if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
            nextPumpState = 'STOPPED';
            nextAutoAction = `Schedule active · WLC cutoff at limit`;
          } else {
            nextPumpState = 'RUNNING';
            nextAutoAction = `Daily schedule active (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
          }
        } else if (timingMode === 'SEQUENTIAL') {
          nextRemSec = nextRemSec - tickSec;
          if (nextRemSec <= 0) {
            nextRemSec = Math.max(4, prev.autoControl.seqDurationsSec?.[0] ?? prev.autoControl.cyclicRunSec ?? 15);
          }
          if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
            nextPumpState = 'STOPPED';
            nextAutoAction = `Sequential paused by WLC safety cutoff`;
          } else {
            nextPumpState = 'RUNNING';
            nextAutoAction = `Sequential relay rotation active · ${nextRemSec}s step`;
          }
        } else {
          // WLC Auto
          const needsStart =
            prev.destinationTank.levelPercent <= prev.autoControl.destLowStartPct &&
            prev.sourceTank.levelPercent > prev.autoControl.sourceLowCutoffPct;
          if (wlcLowCutoffHit || wlcHighTargetHit) {
            nextPumpState = 'STOPPED';
            nextAutoAction = wlcHighTargetHit
              ? `WLC Auto stopped: ${prev.destinationTank.tag} ≥ ${prev.autoControl.destHighStopPct}%`
              : `WLC Auto dry cutoff: ${prev.sourceTank.tag} ≤ ${prev.autoControl.sourceLowCutoffPct}%`;
          } else if (needsStart && prev.sourceTank.levelPercent > 0) {
            nextPumpState = 'RUNNING';
            nextAutoAction = `WLC Auto active (${prev.autoControl.destLowStartPct}%–${prev.autoControl.destHighStopPct}%)`;
          }
        }
      }

      const changed =
        nextSuction !== prev.suctionValveState ||
        nextDischarge !== prev.dischargeValveState ||
        nextOutlet !== prev.outletValveState ||
        nextPumpState !== prev.pumpState ||
        nextPhase !== prev.autoControl.cyclePhase ||
        nextRemSec !== prev.autoControl.cycleRemainingSec ||
        nextAutoAction !== prev.autoControl.lastAutoAction;

      if (changed) {
        const irlOn = nextPumpState === 'RUNNING' && valvesOpenForTransfer;
        this.db.scadaSystems[sysId] = {
          ...prev,
          suctionValveState: nextSuction,
          dischargeValveState: nextDischarge,
          outletValveState: nextOutlet,
          pumpState: nextPumpState,
          irlRelayState: irlOn ? 'ON' : 'OFF',
          motorState: irlOn ? 'ENERGIZED' : 'IDLE',
          autoControl: {
            ...prev.autoControl,
            cyclePhase: nextPhase,
            cycleRemainingSec: nextRemSec,
            lastAutoAction: nextAutoAction,
          },
        };
      }
    }

    const activeId = activeSystemId || Object.keys(this.db.scadaSystems)[0];
    const activeTrend = activeId ? this.db.blockTrends[activeId] : undefined;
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
      return this.evaluateHouseQuota(
        sys,
        { ...house, drawingWater: true, flowRateLpm: 14.0 },
        nextDaily,
        nextShortWin
      );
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
        shortWindowLiters: 0,
        drawingWater: false,
        flowRateLpm: 0,
        lastResetAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    });

    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: { ...sys.destinationTank, floorUsers: nextHouses },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Reset water quota for ${houseId}`, `${sys.blockCode} Block`, 'operation', {
      systemId,
      houseId,
      visibility: 'BLOCK',
    });
    this.persist();
    return updated;
  }

  public setValveState(
    systemId: string,
    valveRole: ValveRole,
    nextState: ValveState,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; logEntry: ValveEventLogEntry; command: HardwareCommand } | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    if (this.isSystemModuleDisabled(systemId)) {
      return { error: 'Controller module is disabled in Admin Mod.', status: 409 };
    }
    if (!this.isSystemFeatureEnabled(systemId, 'valves')) {
      return { error: 'Solenoid valves are disabled for this module in Admin Mod.', status: 409 };
    }

    const valveTag =
      valveRole === 'suction' ? 'VLV-101' : valveRole === 'discharge' ? 'VLV-102' : 'VLV-103';
    const valveLabel =
      valveRole === 'suction' ? 'Suction' : valveRole === 'discharge' ? 'Transfer' : 'Outlet';

    this.checkAdminOverride(sys, 'valveControl', `Valve ${valveTag} (${valveLabel})`, operatorId, userTier);

    const nowIso = new Date().toISOString();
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
      recordedAt: nowIso,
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

    const pumpValvesReady =
      sys.pumpState === 'RUNNING' && arePumpLineValvesOpen(sys.tankModel, nextSuction, nextDischarge);

    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      [field]: nextState,
      irlRelayState: pumpValvesReady ? 'ON' : 'OFF',
      motorState: pumpValvesReady ? 'ENERGIZED' : 'IDLE',
      lastUpdated: nowTime,
    };

    this.db.scadaSystems[systemId] = updatedSystem;
    const maxValves = this.isSqliteBacked() ? 999 : 199;
    this.db.valveLogs = [logEntry, ...this.db.valveLogs.slice(0, maxValves)];
    this.addActivity(
      operatorId,
      nextState === 'OPEN' ? `Opened valve ${valveTag}` : `Closed valve ${valveTag}`,
      `${sys.blockCode} Block · ${valveTag}`,
      'operation',
      { systemId, visibility: 'BLOCK' }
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
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    if (nextState === 'RUNNING' && this.isSystemModuleDisabled(systemId)) {
      return { error: 'Controller module is disabled in Admin Mod.', status: 409 };
    }
    if (nextState === 'RUNNING' && !this.isSystemFeatureEnabled(systemId, 'relays')) {
      return { error: 'Motor relays are disabled for this module in Admin Mod.', status: 409 };
    }

    this.checkAdminOverride(sys, 'pumpControl', `Motor/Pump Drive (${nextState})`, operatorId, userTier);

    const valvesOpen = arePumpLineValvesOpen(
      sys.tankModel,
      sys.suctionValveState,
      sys.dischargeValveState
    );
    const irlOn = nextState === 'RUNNING' && valvesOpen;

    const updated: ScadaSystemSnapshot = {
      ...sys,
      pumpState: nextState,
      motorState: irlOn ? 'ENERGIZED' : 'IDLE',
      irlRelayState: irlOn ? 'ON' : 'OFF',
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
      'operation',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'PUMP', { state: nextState });
    this.persist();
    return { system: updated, command };
  }

  public emergencyShutdownAll(
    operatorId = 'Operator',
    actor?: AuthUser
  ): {
    affectedSystems: number;
    commands: Array<{ systemId: string; command: HardwareCommand }>;
    scadaSystems: Record<string, ScadaSystemSnapshot>;
  } {
    const nowIso = new Date().toISOString();
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const commands: Array<{ systemId: string; command: HardwareCommand }> = [];
    const systemIds = Object.keys(this.db.scadaSystems).filter((id) =>
      actor ? this.canUserAccessSystem(actor, id) : true
    );

    for (const systemId of systemIds) {
      const sys = this.db.scadaSystems[systemId];
      if (!sys) continue;
      const isLiveDev = this.isSystemDeviceOnline(systemId);

      // Clear stale queued start commands so shutdown takes immediate precedence
      this.pendingCommands = this.pendingCommands.filter((c) => c.systemId !== systemId);

      if (!this.preEmergencyRestore.has(systemId)) {
        const customMap: Record<string, ValveState> = {};
        for (const cv of sys.customValves ?? []) {
          customMap[cv.id] = cv.state;
        }
        this.preEmergencyRestore.set(systemId, {
          operatingMode: sys.operatingMode,
          timingMode: sys.autoControl?.timingMode ?? 'MANUAL',
          suctionValveState: sys.suctionValveState,
          dischargeValveState: sys.dischargeValveState,
          outletValveState: sys.outletValveState,
          customValves: customMap,
        });
      }

      const updated: ScadaSystemSnapshot = {
        ...sys,
        operatingMode: 'MANUAL',
        pumpState: 'STOPPED',
        motorState: 'IDLE',
        irlRelayState: 'OFF',
        motorCurrentAmps: 0,
        motorPowerKw: 0,
        suctionValveState: 'BLOCKED',
        dischargeValveState: 'BLOCKED',
        outletValveState: 'BLOCKED',
        customValves: (sys.customValves ?? []).map((v) => ({
          ...v,
          state: 'BLOCKED' as ValveState,
          flowRateLpm: 0,
        })),
        plcChannels: (sys.plcChannels ?? []).map((ch) =>
          ch.direction === 'OUTPUT'
            ? {
                ...ch,
                active: false,
                commandedActive: false,
                syncStatus: isLiveDev ? ('COMMAND_QUEUED' as const) : ('OFFLINE' as const),
              }
            : ch
        ),
        destinationTank: {
          ...sys.destinationTank,
          floorUsers: sys.destinationTank.floorUsers.map((h) => ({
            ...h,
            drawingWater: false,
            flowRateLpm: 0,
            cutoffActive: true,
          })),
        },
        autoControl: {
          ...sys.autoControl,
          timingMode: 'MANUAL',
          lastAutoAction: `EMERGENCY SHUTDOWN by ${operatorId} — all pumps, valves, and relays halted`,
        },
        hardware: sys.hardware
          ? {
              ...sys.hardware,
              status: 'TRIP',
              tripReason: `Emergency Shutdown triggered by ${operatorId}`,
              motorRelays: { motor1On: false, motor2On: false, motor3On: false },
              starterStage: 'IDLE',
              flowRateLpm: 0,
            }
          : undefined,
        lastUpdated: nowTime,
      };
      this.db.scadaSystems[systemId] = updated;

      const command = this.queueHardwareCommand(systemId, 'EMERGENCY_SHUTDOWN', {
        triggeredBy: operatorId,
        triggeredAt: nowIso,
        pumpState: 'STOPPED',
        operatingMode: 'MANUAL',
        suctionValve: 'BLOCKED',
        dischargeValve: 'BLOCKED',
        outletValve: 'BLOCKED',
        motor1On: false,
        motor2On: false,
        motor3On: false,
      });
      commands.push({ systemId, command });

      this.pushStrictAlarm({
        systemId,
        category: 'HARDWARE_PROTECTION_TRIP',
        severity: 'Critical',
        equipmentId: sys.controllerTag || systemId,
        equipmentName: `${sys.blockCode} Block · Emergency Shutdown`,
        description: `Emergency Shutdown triggered by "${operatorId}": all motors stopped, all valves closed, and all relays turned OFF.`,
        notifTitle: `EMERGENCY SHUTDOWN (${sys.blockCode})`,
        notifDetail: `All pumps & valves stopped by ${operatorId}.`,
      });

      this.addActivity(
        operatorId,
        'EMERGENCY SHUTDOWN: halted all motors, valves, and house supply',
        `${sys.blockCode} Block`,
        'operation',
        { systemId, visibility: 'BLOCK' }
      );
    }

    if (systemIds.length === 0) {
      this.addActivity(operatorId, 'EMERGENCY SHUTDOWN triggered (0 active blocks)', 'Complex Workspace', 'operation', {
        visibility: 'COMPLEX',
      });
    }

    this.persist();
    return {
      affectedSystems: systemIds.length,
      commands,
      scadaSystems: this.db.scadaSystems,
    };
  }

  public resetEmergencyStop(
    systemId: string,
    operatorId = 'Operator'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const nowIso = new Date().toISOString();
    const saved = this.preEmergencyRestore.get(systemId);
    this.preEmergencyRestore.delete(systemId);
    const restoredOpMode: OperatingMode = saved?.operatingMode ?? 'AUTO';
    const restoredTimingMode = saved?.timingMode ?? 'WLC';
    const restoredSuction: ValveState = saved?.suctionValveState ?? 'OPEN';
    const restoredDischarge: ValveState = saved?.dischargeValveState ?? 'OPEN';
    const restoredOutlet: ValveState = saved?.outletValveState ?? 'OPEN';

    const updated: ScadaSystemSnapshot = {
      ...sys,
      operatingMode: restoredOpMode,
      suctionValveState: restoredSuction,
      dischargeValveState: restoredDischarge,
      outletValveState: restoredOutlet,
      customValves: (sys.customValves ?? []).map((v) => ({
        ...v,
        state: saved?.customValves[v.id] ?? v.state,
      })),
      destinationTank: {
        ...sys.destinationTank,
        floorUsers: sys.destinationTank.floorUsers.map((h) => ({
          ...h,
          cutoffActive: false,
        })),
      },
      autoControl: {
        ...sys.autoControl,
        timingMode: restoredTimingMode,
        lastAutoAction: `Emergency Stop released by ${operatorId} — resumed ${restoredOpMode} operation`,
      },
      hardware: sys.hardware
        ? {
            ...sys.hardware,
            status: 'NORMAL',
            tripReason: undefined,
            tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
          }
        : undefined,
      lastUpdated: nowTime,
    };
    this.db.scadaSystems[systemId] = updated;
    this.db.alarms = this.db.alarms.map((a) =>
      a.systemId === systemId &&
      a.status !== 'Resolved' &&
      a.equipmentName.includes('Emergency Shutdown')
        ? {
            ...this.ensureAlertRetentionFields(a),
            status: 'Resolved' as const,
            resolvedAt: nowIso,
            acknowledgedBy: a.acknowledgedBy ?? operatorId,
          }
        : a
    );
    const command = this.queueHardwareCommand(systemId, 'RESET_EMERGENCY', {
      clearedBy: operatorId,
      clearedAt: nowIso,
      mode: restoredOpMode,
      timingMode: restoredTimingMode,
    });
    this.addActivity(
      operatorId,
      'Released Emergency Stop and resumed system functions',
      `${sys.blockCode} Block`,
      'operation',
      { systemId, visibility: 'BLOCK' }
    );
    this.persist();
    return { system: updated, command };
  }

  public releaseEmergencyAll(
    operatorId = 'Operator',
    actor?: AuthUser
  ): {
    affectedSystems: number;
    commands: Array<{ systemId: string; command: HardwareCommand }>;
    scadaSystems: Record<string, ScadaSystemSnapshot>;
  } {
    const commands: Array<{ systemId: string; command: HardwareCommand }> = [];
    const systemIds = Object.keys(this.db.scadaSystems).filter((id) =>
      actor ? this.canUserAccessSystem(actor, id) : true
    );
    let affected = 0;
    for (const systemId of systemIds) {
      const sys = this.db.scadaSystems[systemId];
      if (!sys) continue;
      const isHalted =
        this.preEmergencyRestore.has(systemId) ||
        Boolean(sys.hardware?.tripReason?.toLowerCase().includes('emergency')) ||
        Boolean(sys.hardware?.lcdLine0?.toUpperCase().includes('EMERGENCY ST')) ||
        Boolean(sys.autoControl?.lastAutoAction?.toUpperCase().includes('EMERGENCY SHUTDOWN'));
      if (!isHalted && systemIds.length > 1) continue;
      const res = this.resetEmergencyStop(systemId, operatorId);
      if (res) {
        affected++;
        commands.push({ systemId, command: res.command });
      }
    }
    return {
      affectedSystems: affected,
      commands,
      scadaSystems: this.db.scadaSystems,
    };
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
    this.addActivity(operatorId, `Switched mode to ${nextMode}`, `${sys.blockCode} Block`, 'operation', {
      systemId,
      visibility: 'BLOCK',
    });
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
    this.addActivity(operatorId, `Set flow direction to ${nextDirection}`, `${sys.blockCode} Block`, 'operation', {
      systemId,
      visibility: 'BLOCK',
    });
    const command = this.queueHardwareCommand(systemId, 'DIRECTION', { direction: nextDirection });
    this.persist();
    return { system: updated, command };
  }

  public updateAutoControl(
    systemId: string,
    patch: Partial<AutoControlConfig>,
    operatorId = 'Operator',
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const mergedStart = patch.destLowStartPct ?? sys.autoControl.destLowStartPct;
    const mergedStop = patch.destHighStopPct ?? sys.autoControl.destHighStopPct;
    if (mergedStart >= mergedStop) {
      return { error: 'WLC Start (%) must be lower than WLC Stop (%).', status: 400 };
    }
    if ((patch.cyclicRunSec ?? sys.autoControl.cyclicRunSec) < 4 || (patch.cyclicRestSec ?? sys.autoControl.cyclicRestSec) < 4) {
      return { error: 'Cyclic Run and Rest timers must be at least 4 seconds.', status: 400 };
    }
    if ((patch.dryRunDelaySec ?? sys.autoControl.dryRunDelaySec ?? 13) < 3) {
      return { error: 'Dry-run delay must be at least 3 seconds.', status: 400 };
    }
    if ((patch.yieldingTimeMin ?? sys.autoControl.yieldingTimeMin ?? 40) < 1) {
      return { error: 'Cooldown yielding time must be at least 1 minute.', status: 400 };
    }
    if ((patch.semiCountdownSec ?? sys.autoControl.semiCountdownSec ?? 60) < 5) {
      return { error: 'Semi countdown must be at least 5 seconds.', status: 400 };
    }
    if ((patch.preM3DelaySec ?? sys.autoControl.preM3DelaySec ?? 10) < 0 || (patch.postM3DelaySec ?? sys.autoControl.postM3DelaySec ?? 3) < 0) {
      return { error: 'Starter M3 pre/post delays cannot be negative.', status: 400 };
    }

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
      hardware: sys.hardware && patch.wlcSubMode
        ? { ...sys.hardware, wlcSubMode: patch.wlcSubMode }
        : sys.hardware,
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, `Updated ${label}`, `${sys.blockCode} Block`, 'operation', {
      systemId,
      visibility: 'BLOCK',
    });
    const command = this.queueHardwareCommand(
      systemId,
      'AUTO_CONFIG',
      this.getEspConfigBundle(systemId) ?? (updated.autoControl as unknown as Record<string, unknown>)
    );
    this.persist();
    return { system: updated, command };
  }

  public updateProtectionConfig(
    systemId: string,
    patch: Partial<HardwareProtectionConfig>,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;

    const baseProt = sys.hardware?.protection ?? defaultProtectionConfig();
    const nextProtection: HardwareProtectionConfig = {
      ...baseProt,
      ...patch,
    };
    if (nextProtection.voltageLower >= nextProtection.voltageUpper) {
      return { error: 'Voltage Low limit (V) must be below Voltage High limit (V).', status: 400 };
    }
    if (nextProtection.currentUpper <= 0) {
      return { error: 'Max Current (A) must be greater than 0.', status: 400 };
    }

    this.checkAdminOverride(sys, 'protection', 'Hardware V/I Protection & Calibration', operatorId, userTier);

    const prevHw: HardwareTelemetryState = sys.hardware ?? {
      status: 'NORMAL',
      tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
      motorRelays: { motor1On: false, motor2On: false, motor3On: false },
      wlcSubMode: sys.autoControl.wlcSubMode ?? 'ULTRASONIC',
      protection: defaultProtectionConfig(),
    };

    const updated: ScadaSystemSnapshot = {
      ...sys,
      hardware: {
        ...prevHw,
        protection: nextProtection,
      },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(operatorId, 'Updated V/I protection limits', `${sys.blockCode} Block`, 'operation', {
      systemId,
      visibility: 'BLOCK',
    });
    const command = this.queueHardwareCommand(
      systemId,
      'PROTECTION_CONFIG',
      nextProtection as unknown as Record<string, unknown>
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
      pumpState: 'STOPPED',
      motorState: 'IDLE',
      irlRelayState: 'OFF',
      supplyVoltageVolts: 0,
      motorCurrentAmps: 0,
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
      dataSource: 'CONFIGURED',
      isDemo: false,
      sourceTank: { ...sys.sourceTank, levelPercent: 0 },
      destinationTank: { ...sys.destinationTank, levelPercent: 0 },
      hardware: {
        ...(sys.hardware ?? {
          tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
          motorRelays: { motor1On: false, motor2On: false, motor3On: false },
          wlcSubMode: 'ULTRASONIC',
          protection: defaultProtectionConfig(),
        }),
        status: 'NORMAL',
        tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
        tripReason: undefined,
        motorRelays: { motor1On: false, motor2On: false, motor3On: false },
      },
    };
    this.db.scadaSystems[systemId] = updated;
    this.persist();
    return updated;
  }

  public ingestHardwareTelemetry(pkt: HardwareTelemetryPacket): ScadaSystemSnapshot | null {
    const knownEsps = this.db.discoveredEsps ?? [];
    const linkedByDevice = pkt.deviceId
      ? knownEsps.find(
          (d) =>
            d.deviceId.toLowerCase() === pkt.deviceId.toLowerCase() &&
            d.pairedSystemId &&
            Boolean(this.db.scadaSystems[d.pairedSystemId])
        )
      : undefined;
    const requestedExists = Boolean(pkt.systemId && this.db.scadaSystems[pkt.systemId]);
    const sysId =
      linkedByDevice?.pairedSystemId ??
      (requestedExists ? pkt.systemId! : undefined) ??
      Object.keys(this.db.scadaSystems)[0] ??
      '';
    const prev = sysId ? this.db.scadaSystems[sysId] : undefined;
    if (!prev) return null;

    if (
      pkt.deviceId &&
      !knownEsps.some((d) => d.deviceId.toLowerCase() === pkt.deviceId.toLowerCase())
    ) {
      const announced = this.announceEspDevice({
        deviceId: pkt.deviceId,
        deviceName: pkt.deviceName,
        apSsid: pkt.apSsid,
        macAddress: sanitizeMacAddress(pkt.macAddress),
        mdnsHost: pkt.mdnsHost,
        rssiDbm: pkt.rssiDbm,
        boardType: pkt.boardType,
        firmwareVersion: pkt.firmwareVersion,
        ipAddress: pkt.ipAddress,
        wifiSsid: pkt.wifiSsid,
        otaManifestUrl: pkt.otaManifestUrl,
        otaAutoEnabled: pkt.otaAutoEnabled,
        otaStatus: pkt.otaStatus,
        connectionMode: 'STA',
      });
      announced.pairedSystemId = sysId;
      announced.scope = 'BLOCK';
    }

    const prevSeenAt = this.lastHardwareSeenAt[sysId];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.lastHardwareSeenAt[sysId] = nowMs;
    if (pkt.deviceId) {
      this.lastDeviceControlAt[pkt.deviceId.trim().toUpperCase()] = nowMs;
    }
    const elapsedSec = prevSeenAt ? Math.min(30, Math.max(0.5, (nowMs - prevSeenAt) / 1000)) : 2;
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const { module: linkedMod, device: linkedDevice } = this.getLinkedModModuleForSystem(sysId);
    const boardType = resolveBoardProfile(
      pkt.boardType ?? linkedMod?.boardType ?? linkedDevice?.boardType ?? linkedDevice?.firmwareVersion
    ).boardId;
    if (linkedDevice) {
      this.lastDeviceControlAt[linkedDevice.pairingCode.toUpperCase()] = nowMs;
      this.lastDeviceControlAt[linkedDevice.deviceId.toUpperCase()] = nowMs;
      linkedDevice.lastTelemetryAt = nowIso;
      if (pkt.deviceName) linkedDevice.deviceName = pkt.deviceName;
      if (pkt.apSsid) linkedDevice.apSsid = pkt.apSsid;
      const cleanTelMac = sanitizeMacAddress(pkt.macAddress);
      if (cleanTelMac) {
        linkedDevice.macAddress = cleanTelMac;
      } else {
        linkedDevice.macAddress = sanitizeMacAddress(linkedDevice.macAddress);
      }
      if (pkt.mdnsHost) linkedDevice.mdnsHost = pkt.mdnsHost;
      if (typeof pkt.rssiDbm === 'number') linkedDevice.rssiDbm = pkt.rssiDbm;
      if (pkt.boardType) linkedDevice.boardType = pkt.boardType;
      if (pkt.firmwareVersion) linkedDevice.firmwareVersion = pkt.firmwareVersion;
      if (pkt.ipAddress) linkedDevice.ipAddress = pkt.ipAddress;
      if (pkt.wifiSsid) linkedDevice.wifiSsid = pkt.wifiSsid;
      if (pkt.wifiSsid || (pkt.ipAddress && pkt.ipAddress !== '192.168.4.1')) {
        linkedDevice.connectionMode = 'STA';
      }
      if (pkt.otaManifestUrl) linkedDevice.otaManifestUrl = pkt.otaManifestUrl;
      if (typeof pkt.otaAutoEnabled === 'boolean') linkedDevice.otaAutoEnabled = pkt.otaAutoEnabled;
      if (pkt.otaStatus) linkedDevice.otaStatus = pkt.otaStatus;
      if (typeof pkt.supportsGpioIo === 'boolean') {
        linkedDevice.supportsGpioIo = pkt.supportsGpioIo;
      } else if (pkt.gpioInputs || pkt.gpioOutputs) {
        linkedDevice.supportsGpioIo = true;
      } else if (linkedDevice.supportsGpioIo === undefined) {
        // Legacy telemetry packet with no dynamic GPIO map
        linkedDevice.supportsGpioIo = false;
      }
      if (typeof pkt.gpioProtocolVersion === 'number') {
        linkedDevice.gpioProtocolVersion = pkt.gpioProtocolVersion;
      }
      linkedDevice.lastSeenAt = nowIso;
    }
    const modDisabled = Boolean(linkedMod && linkedMod.enabled === false);
    const voltageCurrentOn = !modDisabled && (!linkedMod || linkedMod.features.voltageCurrent !== false);
    const relaysOn = !modDisabled && (!linkedMod || linkedMod.features.relays !== false);
    const ultrasonicOn = !modDisabled && (!linkedMod || linkedMod.features.ultrasonic !== false);
    const flowSensorOn = !modDisabled && (!linkedMod || linkedMod.features.flowSensor !== false);

    const voltage = voltageCurrentOn ? Number(pkt.voltageV.toFixed(1)) : 0;
    const current = voltageCurrentOn ? Number(pkt.currentA.toFixed(3)) : 0;
    const pf = voltageCurrentOn
      ? (pkt.powerFactor ?? (prev.powerFactor > 0 ? prev.powerFactor : 0.85))
      : 0;
    const powerKw = !voltageCurrentOn
      ? 0
      : typeof pkt.powerKw === 'number'
        ? Number(pkt.powerKw.toFixed(2))
        : typeof pkt.powerW === 'number'
          ? Number((pkt.powerW / 1000).toFixed(2))
          : computePowerKw(voltage, current, pf);

    const prevHw = prev.hardware ?? {
      status: 'NORMAL' as HardwareSystemStatus,
      tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
      motorRelays: { motor1On: false, motor2On: false, motor3On: false },
      wlcSubMode: prev.autoControl.wlcSubMode ?? 'ULTRASONIC',
      protection: defaultProtectionConfig(),
    };
    const protection = prevHw.protection ?? defaultProtectionConfig();

    const vHigh = pkt.vHigh ?? voltage > protection.voltageUpper;
    const vLow = pkt.vLow ?? (voltage >= protection.noInputVoltageV && voltage < protection.voltageLower);
    const iHigh = pkt.iHigh ?? current > protection.currentUpper;
    const iLow =
      pkt.iLow ??
      (protection.currentLower > 0 && voltage >= protection.noInputVoltageV && current < protection.currentLower);

    let hwStatus: HardwareSystemStatus =
      pkt.hardwareState ??
      (voltage < protection.noInputVoltageV
        ? 'NO_INPUT'
        : vHigh || vLow || iHigh || iLow
          ? 'TRIP'
          : 'NORMAL');

    const dryRunTripped = Boolean(pkt.dryRunTripped);
    const yieldingActive = Boolean(pkt.yieldingActive);
    const tripReasons: string[] = [];
    if (vHigh) tripReasons.push(`High Voltage (${voltage}V > ${protection.voltageUpper}V)`);
    if (vLow) tripReasons.push(`Low Voltage (${voltage}V < ${protection.voltageLower}V)`);
    if (iHigh) tripReasons.push(`High Current (${current}A > ${protection.currentUpper}A)`);
    if (iLow) tripReasons.push(`Low Current (${current}A < ${protection.currentLower}A)`);
    if (dryRunTripped) tripReasons.push('Dry-Run Flow Fault (Pump Protected)');
    const tripReason = tripReasons.length > 0 ? tripReasons.join(', ') : undefined;
    if (dryRunTripped && hwStatus === 'NORMAL') {
      hwStatus = 'TRIP';
    }

    if (hwStatus === 'TRIP' && prevHw.status !== 'TRIP') {
      this.pushStrictAlarm({
        systemId: sysId,
        category: 'HARDWARE_PROTECTION_TRIP',
        severity: 'Critical',
        equipmentId: pkt.deviceId || prev.controllerTag,
        equipmentName: `${prev.blockCode} Block · Hardware Protection`,
        description: `Controller tripped relays OFF: ${tripReason ?? `V=${voltage}V, I=${current}A`}.`,
        notifTitle: `Hardware Trip (${prev.blockCode})`,
        notifDetail: tripReason ?? `${voltage}V / ${current}A outside safe limits.`,
      });
    } else if (hwStatus === 'NORMAL' && prevHw.status === 'TRIP') {
      const recoveredIso = new Date().toISOString();
      this.db.alarms = this.db.alarms.map((a) =>
        a.systemId === sysId &&
        a.status !== 'Resolved' &&
        a.category === 'HARDWARE_PROTECTION_TRIP' &&
        !a.equipmentName.includes('Emergency Shutdown')
          ? {
              ...this.ensureAlertRetentionFields(a),
              status: 'Resolved' as const,
              resolvedAt: recoveredIso,
            }
          : a
      );
    }

    const motor1On = relaysOn && (pkt.motor1On ?? pkt.motorRunning ?? prevHw.motorRelays.motor1On);
    const motor2On = relaysOn && (pkt.motor2On ?? prevHw.motorRelays.motor2On);
    const motor3On = relaysOn && (pkt.motor3On ?? prevHw.motorRelays.motor3On);
    const anyRelayOn =
      relaysOn && hwStatus === 'NORMAL' && (pkt.motorRunning ?? (motor1On || motor2On || motor3On));
    const hasPendingCmds = this.pendingCommands.some((c) => c.systemId === sysId);
    const nextPumpState: PumpRunState = hasPendingCmds
      ? prev.pumpState
      : anyRelayOn
        ? 'RUNNING'
        : 'STOPPED';

    const nextEepromSync = {
      ...(prev.eepromSync ?? { configVersion: 1, status: 'AWAITING_HARDWARE' as const }),
    };
    if (pkt.bootRestored) {
      nextEepromSync.lastBootRestoredAt = nowLabel;
      nextEepromSync.status = 'SYNCED_EEPROM';
      this.addActivity(pkt.deviceId, 'Booted & restored settings from EEPROM', `${prev.blockCode} Block`, 'system', {
        systemId: sysId,
        visibility: 'BLOCK',
      });
    }
    if (pkt.eepromSaved) {
      nextEepromSync.status = 'SYNCED_EEPROM';
      nextEepromSync.lastSavedAt = nowLabel;
      if (typeof pkt.ackConfigVersion === 'number') {
        nextEepromSync.configVersion = Math.max(nextEepromSync.configVersion, pkt.ackConfigVersion);
      }
    }

    const ultraM =
      typeof pkt.ultrasonicDistanceM === 'number'
        ? pkt.ultrasonicDistanceM
        : typeof pkt.ultrasonicDistanceCm === 'number' && pkt.ultrasonicDistanceCm > 0
          ? pkt.ultrasonicDistanceCm / 100
          : undefined;
    const computedDestFromUltra =
      typeof ultraM === 'number'
        ? calculateWaterLevelPercent(
            ultraM,
            pkt.ultraStartLevelM ?? prev.autoControl.ultraStartLevelM ?? 0.3,
            pkt.ultraEndLevelM ?? prev.autoControl.ultraEndLevelM ?? 1.2
          )
        : undefined;

    let nextFloorUsers = prev.destinationTank.floorUsers;
    if (flowSensorOn && Array.isArray(pkt.houseFlows) && pkt.houseFlows.length > 0) {
      nextFloorUsers = prev.destinationTank.floorUsers.map((house) => {
        const match = pkt.houseFlows!.find(
          (hf) =>
            (hf.houseId && hf.houseId === house.id) ||
            (hf.unitLabel && hf.unitLabel.toLowerCase() === house.unitLabel.toLowerCase())
        );
        if (!match) return house;
        const delta =
          typeof match.deltaLiters === 'number'
            ? match.deltaLiters
            : (Math.max(0, match.flowRateLpm) * elapsedSec) / 60;
        const nextDaily =
          typeof match.dailyLiters === 'number'
            ? Number(match.dailyLiters.toFixed(1))
            : Number((house.dailyLiters + delta).toFixed(1));
        const nextShort = Number((house.shortWindowLiters + delta).toFixed(1));
        return this.evaluateHouseQuota(
          prev,
          {
            ...house,
            drawingWater: match.flowRateLpm > 0.1 && !house.cutoffActive,
            flowRateLpm: house.cutoffActive ? 0 : Number(match.flowRateLpm.toFixed(2)),
          },
          nextDaily,
          nextShort
        );
      });
    }

    const nextSuction = pkt.suctionValve ?? prev.suctionValveState;
    const nextDischarge = pkt.dischargeValve ?? prev.dischargeValveState;
    const nextOutlet = pkt.outletValve ?? prev.outletValveState;

    const existingPlc = this.resolvePlcChannels({
      ...prev,
      pumpState: nextPumpState,
      suctionValveState: nextSuction,
      dischargeValveState: nextDischarge,
      outletValveState: nextOutlet,
      hardware: {
        status: hwStatus,
        tripFlags: { vHigh, vLow, iHigh, iLow },
        tripReason,
        motorRelays: { motor1On, motor2On, motor3On },
        wlcSubMode: hasPendingCmds ? prevHw.wlcSubMode : (pkt.wlcSubMode ?? prevHw.wlcSubMode),
        protection,
        lastHeartbeatAt: nowIso,
      },
    });
    const nextPlcChannels: EspPlcChannel[] = existingPlc.map((ch) => {
      if (ch.direction === 'INPUT') {
        const reportedIn = this.lookupGpioMapValue(pkt.gpioInputs, boardType, ch);
        if (typeof reportedIn === 'boolean') {
          return {
            ...ch,
            reportedActive: reportedIn,
            lastReportedAt: nowLabel,
            syncStatus: 'CONFIRMED',
            active: ch.overrideMode === 'FORCED' ? ch.active : reportedIn,
          };
        }
        return {
          ...ch,
          syncStatus:
            ch.binding === 'CUSTOM' && linkedDevice?.supportsGpioIo === false
              ? 'UNSUPPORTED'
              : ch.syncStatus,
        };
      }
      let reportedOut = this.lookupGpioMapValue(pkt.gpioOutputs, boardType, ch);
      if (typeof reportedOut !== 'boolean') {
        if (ch.binding === 'MOTOR_1' && (typeof pkt.motor1On === 'boolean' || typeof pkt.motorRunning === 'boolean')) {
          reportedOut = motor1On;
        } else if (ch.binding === 'MOTOR_2' && typeof pkt.motor2On === 'boolean') {
          reportedOut = motor2On;
        } else if (ch.binding === 'MOTOR_3' && typeof pkt.motor3On === 'boolean') {
          reportedOut = motor3On;
        } else if (ch.binding === 'VLV_101' && typeof pkt.suctionValve === 'string') {
          reportedOut = nextSuction === 'OPEN';
        } else if (ch.binding === 'VLV_102' && typeof pkt.dischargeValve === 'string') {
          reportedOut = nextDischarge === 'OPEN';
        } else if (ch.binding === 'VLV_103' && typeof pkt.outletValve === 'string') {
          reportedOut = nextOutlet === 'OPEN';
        }
      }
      if (typeof reportedOut === 'boolean') {
        const expectedCmd = ch.commandedActive ?? ch.active;
        return {
          ...ch,
          reportedActive: reportedOut,
          lastReportedAt: nowLabel,
          syncStatus: reportedOut === expectedCmd ? 'CONFIRMED' : 'PENDING_HARDWARE',
        };
      }
      return {
        ...ch,
        syncStatus:
          ch.binding === 'CUSTOM' && linkedDevice?.supportsGpioIo === false
            ? 'UNSUPPORTED'
            : ch.syncStatus,
      };
    });

    if (linkedDevice?.pinAssignments) {
      linkedDevice.pinAssignments = linkedDevice.pinAssignments.map((pa) => {
        const dir = inferAssignmentDirection(pa);
        const match = nextPlcChannels.find(
          (ch) =>
            ch.id === pa.channelId ||
            (pa.tag && ch.tag === pa.tag) ||
            normalizeBoardPins(boardType, ch.pin)[0] === normalizeBoardPins(boardType, pa.pin)[0]
        );
        const rawReported =
          match?.reportedActive ??
          this.lookupGpioMapValue(
            dir === 'INPUT' ? pkt.gpioInputs : pkt.gpioOutputs,
            boardType,
            { id: pa.channelId ?? '', tag: pa.tag ?? '', pin: pa.pin }
          );
        return typeof rawReported === 'boolean'
          ? { ...pa, reportedActive: rawReported, lastReportedAt: nowLabel }
          : pa;
      });
    }

    const updated: ScadaSystemSnapshot = {
      ...prev,
      controllerTag: pkt.deviceId || prev.controllerTag,
      controllerHealth:
        modDisabled
          ? `Disabled by Admin Mod (${pkt.deviceId})`
          : hwStatus === 'TRIP'
            ? `TRIP: ${tripReason ?? 'Fault'} (${pkt.deviceId})`
            : hwStatus === 'NO_INPUT'
              ? `No Input Voltage (${pkt.deviceId})`
              : `Live Hardware (${pkt.deviceId})`,
      dataSource: 'LIVE_HARDWARE',
      isDemo: false,
      supplyVoltageVolts: voltage,
      motorCurrentAmps: current,
      motorPowerKw: powerKw,
      powerFactor: pf,
      energy: {
        activePowerKw: powerKw,
        apparentPowerKva: pf > 0 ? Number((powerKw / pf).toFixed(2)) : 0,
        powerFactor: pf,
        dailyEnergyKwh: Number(
          (prev.energy.dailyEnergyKwh + (powerKw * elapsedSec) / 3600).toFixed(3)
        ),
        monthlyEnergyKwh: Number(
          (prev.energy.monthlyEnergyKwh + (powerKw * elapsedSec) / 3600).toFixed(2)
        ),
        estimatedMonthlyCostInr: Math.round(
          (prev.energy.monthlyEnergyKwh + (powerKw * elapsedSec) / 3600) * 8.5
        ),
        runtimeHoursToday: Number(
          (
            prev.energy.runtimeHoursToday +
            (nextPumpState === 'RUNNING' ? elapsedSec / 3600 : 0)
          ).toFixed(3)
        ),
      },
      pumpState: nextPumpState,
      motorState: nextPumpState === 'RUNNING' ? 'ENERGIZED' : 'IDLE',
      irlRelayState:
        nextPumpState === 'RUNNING' && nextSuction === 'OPEN' && nextDischarge === 'OPEN'
          ? 'ON'
          : 'OFF',
      eepromSync: nextEepromSync,
      suctionValveState: nextSuction,
      dischargeValveState: nextDischarge,
      outletValveState: nextOutlet,
      plcChannels: nextPlcChannels,
      operatingMode: hasPendingCmds ? prev.operatingMode : (pkt.operatingMode ?? prev.operatingMode),
      autoControl: {
        ...prev.autoControl,
        timingMode: hasPendingCmds ? prev.autoControl.timingMode : (pkt.timingMode ?? prev.autoControl.timingMode),
        wlcSubMode: hasPendingCmds ? prev.autoControl.wlcSubMode : (pkt.wlcSubMode ?? prev.autoControl.wlcSubMode),
        operationMode: hasPendingCmds ? prev.autoControl.operationMode : (pkt.operationMode ?? prev.autoControl.operationMode),
        normalSubMode: hasPendingCmds ? prev.autoControl.normalSubMode : (pkt.normalSubMode ?? prev.autoControl.normalSubMode),
      },
      hardware: {
        status: hwStatus,
        tripFlags: { vHigh, vLow, iHigh, iLow },
        tripReason,
        motorRelays: { motor1On, motor2On, motor3On },
        wlcSubMode: hasPendingCmds ? prevHw.wlcSubMode : (pkt.wlcSubMode ?? prevHw.wlcSubMode),
        ultrasonicDistanceCm:
          typeof pkt.ultrasonicDistanceCm === 'number'
            ? Number(pkt.ultrasonicDistanceCm.toFixed(1))
            : prevHw.ultrasonicDistanceCm,
        rtcOk: pkt.rtcOk ?? prevHw.rtcOk,
        flowRateLpm: !flowSensorOn
          ? 0
          : typeof pkt.flowRateLpm === 'number'
            ? Number(pkt.flowRateLpm.toFixed(2))
            : prevHw.flowRateLpm,
        totalFlowLiters: !flowSensorOn
          ? 0
          : typeof pkt.totalFlowLiters === 'number'
            ? Number(pkt.totalFlowLiters.toFixed(1))
            : prevHw.totalFlowLiters,
        dryRunTripped,
        yieldingActive,
        yieldingRemainingSec:
          typeof pkt.yieldingRemainingSec === 'number'
            ? Math.max(0, Math.round(pkt.yieldingRemainingSec))
            : prevHw.yieldingRemainingSec,
        dualProbeOk:
          typeof pkt.dualProbeOk === 'boolean' ? pkt.dualProbeOk : prevHw.dualProbeOk,
        starterStage: pkt.starterStage ?? prevHw.starterStage,
        lcdPage: typeof pkt.lcdPage === 'number' ? pkt.lcdPage : (prevHw.lcdPage ?? 0),
        displayUnit: pkt.displayUnit ?? prevHw.displayUnit ?? prev.autoControl.displayUnit ?? 'PCT',
        flowPulses: !flowSensorOn
          ? 0
          : typeof pkt.flowPulses === 'number'
            ? pkt.flowPulses
            : prevHw.flowPulses,
        serviceLogs:
          Array.isArray(pkt.serviceLogs) && pkt.serviceLogs.length > 0
            ? pkt.serviceLogs.slice(-50)
            : prevHw.serviceLogs,
        lcdLine0:
          typeof pkt.lcdLine0 === 'string' && pkt.lcdLine0.length > 0
            ? pkt.lcdLine0.padEnd(16, ' ').slice(0, 16)
            : formatStage7LcdLines(
                {
                  supplyVoltageVolts: voltage,
                  motorCurrentAmps: current,
                  motorPowerKw: powerKw,
                  pumpState: nextPumpState,
                  destinationTank: prev.destinationTank,
                  autoControl: {
                    ...prev.autoControl,
                    timingMode: pkt.timingMode ?? prev.autoControl.timingMode,
                    wlcSubMode: pkt.wlcSubMode ?? prev.autoControl.wlcSubMode,
                    operationMode: pkt.operationMode ?? prev.autoControl.operationMode,
                    displayUnit: pkt.displayUnit ?? prev.autoControl.displayUnit,
                  },
                  hardware: {
                    ...prevHw,
                    motorRelays: { motor1On, motor2On, motor3On },
                    flowRateLpm: pkt.flowRateLpm ?? prevHw.flowRateLpm,
                    dryRunTripped,
                    yieldingActive,
                    yieldingRemainingSec: pkt.yieldingRemainingSec ?? prevHw.yieldingRemainingSec,
                  },
                },
                pkt.lcdPage ?? prevHw.lcdPage
              ).line0,
        lcdLine1:
          typeof pkt.lcdLine1 === 'string' && pkt.lcdLine1.length > 0
            ? pkt.lcdLine1.padEnd(16, ' ').slice(0, 16)
            : formatStage7LcdLines(
                {
                  supplyVoltageVolts: voltage,
                  motorCurrentAmps: current,
                  motorPowerKw: powerKw,
                  pumpState: nextPumpState,
                  destinationTank: prev.destinationTank,
                  autoControl: {
                    ...prev.autoControl,
                    timingMode: pkt.timingMode ?? prev.autoControl.timingMode,
                    wlcSubMode: pkt.wlcSubMode ?? prev.autoControl.wlcSubMode,
                    operationMode: pkt.operationMode ?? prev.autoControl.operationMode,
                    displayUnit: pkt.displayUnit ?? prev.autoControl.displayUnit,
                  },
                  hardware: {
                    ...prevHw,
                    motorRelays: { motor1On, motor2On, motor3On },
                    flowRateLpm: pkt.flowRateLpm ?? prevHw.flowRateLpm,
                    dryRunTripped,
                    yieldingActive,
                    yieldingRemainingSec: pkt.yieldingRemainingSec ?? prevHw.yieldingRemainingSec,
                  },
                },
                pkt.lcdPage ?? prevHw.lcdPage
              ).line1,
        protection,
        lastHeartbeatAt: nowIso,
      },
      lastUpdated: nowLabel,
      sourceTank: {
        ...prev.sourceTank,
        levelPercent: ultrasonicOn
          ? typeof pkt.sourceLevelPct === 'number'
            ? Number(pkt.sourceLevelPct.toFixed(1))
            : prev.sourceTank.levelPercent
          : 0,
      },
      destinationTank: {
        ...prev.destinationTank,
        levelPercent: ultrasonicOn
          ? typeof pkt.destLevelPct === 'number'
            ? Number(pkt.destLevelPct.toFixed(1))
            : (computedDestFromUltra ?? prev.destinationTank.levelPercent)
          : 0,
        floorUsers: nextFloorUsers,
      },
    };

    this.db.scadaSystems[sysId] = updated;
    const totalHouseFlow = updated.destinationTank.floorUsers.reduce(
      (acc, h) => acc + h.flowRateLpm,
      0
    );
    const point: TelemetryTrendPoint = {
      recordedAt: nowIso,
      time: nowLabel,
      sourceLevel: updated.sourceTank.levelPercent,
      destinationLevel: updated.destinationTank.levelPercent,
      motorCurrent: updated.motorCurrentAmps,
      motorPowerKw: updated.motorPowerKw,
      supplyVoltageVolts: updated.supplyVoltageVolts,
      flowRateLpm:
        flowSensorOn && typeof updated.hardware?.flowRateLpm === 'number'
          ? Number(updated.hardware.flowRateLpm.toFixed(2))
          : updated.irlRelayState === 'ON'
            ? 137.5
            : 0,
      consumptionLpm: Number(totalHouseFlow.toFixed(1)),
    };
    const existing = this.db.blockTrends[sysId] ?? [];
    this.db.blockTrends[sysId] = [...existing.slice(-239), point];
    this.db.trendHistory = this.db.blockTrends[sysId].slice(-15);
    this.persist();
    return updated;
  }

  public getBlocksDirectory(user?: AuthUser): Array<{
    systemId: string;
    blockCode: string;
    houses: Array<{ id: string; userName: string; unitLabel: string; floorLabel: string }>;
  }> {
    return Object.values(this.db.scadaSystems)
      .filter((sys) => (user ? this.canUserAccessSystem(user, sys.systemId) : false))
      .map((sys) => ({
        systemId: sys.systemId,
        blockCode: sys.blockCode,
        houses: sys.destinationTank.floorUsers.map((h) => ({
          id: h.id,
          userName: h.userName,
          unitLabel: h.unitLabel,
          floorLabel: h.floorLabel,
        })),
      }));
  }

  public getScopedWorkspaceForUser(user: AuthUser): {
    scadaSystems: Record<string, ScadaSystemSnapshot>;
    trendHistory: TelemetryTrendPoint[];
    blockTrends: Record<string, TelemetryTrendPoint[]>;
    valveLogs: ValveEventLogEntry[];
    alarms: AlarmItem[];
    reports: ReportItem[];
    projects: ProjectItem[];
    activities: ActivityItem[];
    notifications: NotificationItem[];
    settings: AppSettings;
    modConfig: ModConfig;
    discoveredEsps: DiscoveredEspDevice[];
    blockDirectory: ReturnType<StateStore['getBlocksDirectory']>;
  } {
    const rawModConfig = this.getModConfig();
    const discoveredEsps = this.listDiscoveredEspsForUser(user);
    const accessibleIds = new Set(
      Object.keys(this.db.scadaSystems).filter((id) => this.canUserAccessSystem(user, id))
    );
    const accessibleDeviceKeys = new Set<string>();
    for (const d of discoveredEsps) {
      accessibleDeviceKeys.add(d.pairingCode.toUpperCase());
      accessibleDeviceKeys.add(d.deviceId.toUpperCase());
    }
    const scopedEspModules: ModConfig['espModules'] = {};
    for (const [key, mod] of Object.entries(rawModConfig.espModules)) {
      const ownedBySystem = mod.systemId ? accessibleIds.has(mod.systemId) : false;
      const ownedByDevice =
        accessibleDeviceKeys.has(key.toUpperCase()) ||
        accessibleDeviceKeys.has(mod.moduleId.toUpperCase());
      if (ownedBySystem || ownedByDevice || (!mod.systemId && this.isPrimaryAdmin(user))) {
        scopedEspModules[key] = mod;
      }
    }
    const modConfig: ModConfig = {
      ...rawModConfig,
      espModules: scopedEspModules,
    };
    const scadaSystems: Record<string, ScadaSystemSnapshot> = {};
    const blockTrends: Record<string, TelemetryTrendPoint[]> = {};
    for (const sysId of accessibleIds) {
      const sys = this.db.scadaSystems[sysId];
      if (sys) scadaSystems[sysId] = sys;
      blockTrends[sysId] = this.db.blockTrends[sysId] ?? [];
    }
    const primarySysId =
      (user.assignedSystemId && accessibleIds.has(user.assignedSystemId)
        ? user.assignedSystemId
        : Array.from(accessibleIds)[0]) ?? '';
    const trendHistory = primarySysId ? (blockTrends[primarySysId] ?? []).slice(-15) : [];

    const valveLogs = this.listValveLogs(200)
      .filter((l) => accessibleIds.has(l.systemId))
      .slice(0, 100);
    const alarms = this.listAlarms(100)
      .filter((a) => (a.systemId ? accessibleIds.has(a.systemId) : this.isPrimaryAdmin(user)))
      .slice(0, 50);
    const reports = this.listReports(100)
      .filter((r) => (r.blockId ? accessibleIds.has(r.blockId) : this.isPrimaryAdmin(user)))
      .slice(0, 50);
    const projects = this.db.projects.filter((p) =>
      p.ownerUserId ? p.ownerUserId === user.id || user.id === 'VCS-CLOUD-SYNC' : this.isPrimaryAdmin(user) || user.userTier !== 'Admin'
    );

    const blockCodes = Object.values(scadaSystems).map((s) => s.blockCode.toLowerCase());
    const notifications = this.isPrimaryAdmin(user)
      ? this.db.notifications
      : this.db.notifications.filter((n) => {
          const hay = `${n.title} ${n.detail}`.toLowerCase();
          return blockCodes.some((code) => code && hay.includes(code));
        });

    if (user.userTier === 'Admin') {
      const blockDirectory = this.getBlocksDirectory(user);
      const activities = this.db.activities.filter((act) => {
        if (act.ownerUserId) return act.ownerUserId === user.id || user.id === 'VCS-CLOUD-SYNC';
        if (act.systemId) return accessibleIds.has(act.systemId);
        return this.isPrimaryAdmin(user) || act.actor === user.operatorId;
      });
      return {
        scadaSystems,
        trendHistory,
        blockTrends,
        valveLogs,
        alarms,
        reports,
        projects,
        activities,
        notifications,
        settings: this.db.settings,
        modConfig,
        discoveredEsps,
        blockDirectory,
      };
    }

    const assignedHouseId = user.assignedHouseId;
    const blockDirectory = this.getBlocksDirectory(user);
    return {
      scadaSystems,
      trendHistory,
      blockTrends,
      valveLogs,
      alarms,
      reports,
      projects,
      activities: this.db.activities.filter((act) => {
        if (act.visibility === 'PRIVATE') {
          return (
            (assignedHouseId && act.houseId === assignedHouseId) || act.actor === user.operatorId
          );
        }
        if (act.systemId) {
          return accessibleIds.has(act.systemId);
        }
        return act.actor === user.operatorId;
      }),
      notifications,
      settings: this.db.settings,
      modConfig,
      discoveredEsps,
      blockDirectory,
    };
  }

  public toggleHouseWaterSupply(
    systemId: string,
    houseId: string,
    drawingWater: boolean,
    actor: AuthUser
  ): { system: ScadaSystemSnapshot } | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found`, status: 404 };

    const isOwner =
      actor.userTier === 'Admin' ||
      (actor.assignedSystemId === systemId && actor.assignedHouseId === houseId);
    if (!isOwner) {
      return {
        error: 'Private control: you can only switch water supply for your own assigned house.',
        status: 403,
      };
    }

    const target = sys.destinationTank.floorUsers.find((h) => h.id === houseId);
    if (!target) return { error: 'House not found in block.', status: 404 };
    if (drawingWater && target.cutoffActive) {
      return {
        error: 'Supply is locked due to quota cutoff. Contact Admin to reset limit.',
        status: 409,
      };
    }

    const nextHouses = sys.destinationTank.floorUsers.map((h) =>
      h.id === houseId
        ? {
            ...h,
            drawingWater,
            flowRateLpm: drawingWater && sys.outletValveState === 'OPEN' ? 8.5 : 0,
          }
        : h
    );
    const updated: ScadaSystemSnapshot = {
      ...sys,
      destinationTank: { ...sys.destinationTank, floorUsers: nextHouses },
    };
    this.db.scadaSystems[systemId] = updated;
    this.addActivity(
      actor.operatorId,
      drawingWater ? `Turned water ON (${target.userName})` : `Turned water OFF (${target.userName})`,
      `${sys.blockCode} · ${target.unitLabel}`,
      'operation',
      { systemId, houseId, visibility: 'PRIVATE' }
    );
    this.persist();
    return { system: updated };
  }

  public touchDeviceControlHeartbeat(
    systemId: string,
    deviceId?: string,
    extra?: { ipAddress?: string }
  ): void {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.lastHardwareSeenAt[systemId] = nowMs;
    const cleanId = deviceId?.trim();
    if (cleanId) {
      this.lastDeviceControlAt[cleanId.toUpperCase()] = nowMs;
    }
    const dev = (this.db.discoveredEsps ?? []).find(
      (d) =>
        (cleanId &&
          (d.deviceId.toUpperCase() === cleanId.toUpperCase() ||
            d.pairingCode.toUpperCase() === cleanId.toUpperCase())) ||
        d.pairedSystemId === systemId
    );
    if (dev) {
      this.lastDeviceControlAt[dev.deviceId.toUpperCase()] = nowMs;
      this.lastDeviceControlAt[dev.pairingCode.toUpperCase()] = nowMs;
      dev.lastSeenAt = nowIso;
      dev.lastTelemetryAt = nowIso;
      if (extra?.ipAddress && extra.ipAddress !== '127.0.0.1' && extra.ipAddress !== '::1') {
        dev.ipAddress = extra.ipAddress.replace(/^::ffff:/, '');
      }
    }
  }

  private resolveDeviceDisplayName(dev: DiscoveredEspDevice, mod?: ModEspModuleSettings): string {
    const modName = mod?.name?.trim();
    if (modName && modName.toUpperCase() !== dev.deviceId.toUpperCase()) {
      return modName;
    }
    const explicit = dev.deviceName?.trim();
    if (
      explicit &&
      explicit !== 'V-VARMA Controller' &&
      explicit !== 'Wi-Fi AP' &&
      !explicit.startsWith('KVIP ESP32 (')
    ) {
      return explicit;
    }
    const boardLabel = dev.boardType || resolveBoardProfile(dev.firmwareVersion).boardId;
    if (dev.apSsid?.trim()) {
      const cleanAp = dev.apSsid.trim();
      if (cleanAp.toUpperCase() === 'KVIP01_VARMA') return cleanAp;
      return cleanAp.toUpperCase().includes('KVIP')
        ? `KVIP ${boardLabel} (${cleanAp})`
        : `${cleanAp} (${boardLabel})`;
    }
    if (
      dev.deviceId.toUpperCase().startsWith('STAGE7') ||
      dev.pairingCode.toUpperCase().startsWith('GSV-')
    ) {
      return `KVIP ${boardLabel} (${dev.deviceId})`;
    }
    return dev.deviceId;
  }

  public isDeviceRemoteControllable(dev: DiscoveredEspDevice): boolean {
    if (dev.firmwareVersion === 'WiFi-AP') return false;
    const mod = this.getModConfig().espModules[dev.pairingCode.toUpperCase()];
    if (mod && mod.enabled === false) return false;
    const now = Date.now();
    const byId = this.lastDeviceControlAt[dev.deviceId.toUpperCase()] ?? 0;
    const byCode = this.lastDeviceControlAt[dev.pairingCode.toUpperCase()] ?? 0;
    const latest = Math.max(byId, byCode);
    return latest > 0 && now - latest <= this.hardwareTimeoutMs;
  }

  public announceEspDevice(params: {
    deviceId: string;
    deviceName?: string;
    apSsid?: string;
    pairingCode?: string;
    ipAddress?: string;
    wifiSsid?: string;
    macAddress?: string;
    mdnsHost?: string;
    connectionMode?: 'AP' | 'STA';
    firmwareVersion?: string;
    boardType?: string;
    otaManifestUrl?: string;
    otaAutoEnabled?: boolean;
    otaStatus?: string;
    supportsGpioIo?: boolean;
    gpioProtocolVersion?: number;
    rssiDbm?: number;
  }): DiscoveredEspDevice {
    const list = this.db.discoveredEsps ?? [];
    const cleanDeviceId = params.deviceId.trim();
    const existingIdx = list.findIndex(
      (d) =>
        d.deviceId.toLowerCase() === cleanDeviceId.toLowerCase() ||
        (params.pairingCode && d.pairingCode.toUpperCase() === params.pairingCode.trim().toUpperCase())
    );
    const derivedCode =
      params.pairingCode?.trim().toUpperCase() ||
      `GSV-${crypto.createHash('sha1').update(cleanDeviceId).digest('hex').slice(0, 4).toUpperCase()}`;

    const updated: DiscoveredEspDevice = {
      ...(existingIdx >= 0 ? list[existingIdx] : {}),
      deviceId: cleanDeviceId,
      deviceName: params.deviceName ?? list[existingIdx]?.deviceName,
      apSsid: params.apSsid ?? list[existingIdx]?.apSsid,
      pairingCode: existingIdx >= 0 ? list[existingIdx].pairingCode : derivedCode,
      macAddress:
        sanitizeMacAddress(params.macAddress) ??
        sanitizeMacAddress(list[existingIdx]?.macAddress),
      mdnsHost: params.mdnsHost ?? list[existingIdx]?.mdnsHost,
      connectionMode: params.connectionMode ?? list[existingIdx]?.connectionMode ?? 'STA',
      ipAddress: params.ipAddress ?? list[existingIdx]?.ipAddress,
      wifiSsid: params.wifiSsid ?? list[existingIdx]?.wifiSsid,
      firmwareVersion: params.firmwareVersion ?? list[existingIdx]?.firmwareVersion ?? 'ESP8266-1.0',
      boardType:
        params.boardType ??
        list[existingIdx]?.boardType ??
        resolveBoardProfile(params.firmwareVersion ?? list[existingIdx]?.firmwareVersion).boardId,
      otaManifestUrl: params.otaManifestUrl ?? list[existingIdx]?.otaManifestUrl,
      otaAutoEnabled:
        typeof params.otaAutoEnabled === 'boolean'
          ? params.otaAutoEnabled
          : list[existingIdx]?.otaAutoEnabled,
      otaStatus: params.otaStatus ?? list[existingIdx]?.otaStatus,
      supportsGpioIo:
        typeof params.supportsGpioIo === 'boolean'
          ? params.supportsGpioIo
          : list[existingIdx]?.supportsGpioIo,
      gpioProtocolVersion:
        typeof params.gpioProtocolVersion === 'number'
          ? params.gpioProtocolVersion
          : list[existingIdx]?.gpioProtocolVersion,
      rssiDbm: params.rssiDbm ?? list[existingIdx]?.rssiDbm,
      lastSeenAt: new Date().toISOString(),
      scope: existingIdx >= 0 ? list[existingIdx].scope : 'HOUSE',
    };

    if (existingIdx >= 0) {
      list[existingIdx] = updated;
    } else {
      list.unshift(updated);
    }
    this.db.discoveredEsps = list.slice(0, 64);
    this.persist();
    return updated;
  }

  public listDiscoveredEspsForUser(user: AuthUser): DiscoveredEspDevice[] {
    const list = this.db.discoveredEsps ?? [];
    const modModules = this.getModConfig().espModules;
    const filtered = list.filter((d) => this.canUserManageDevice(user, d));
    return filtered.map((d) => ({
      ...d,
      deviceName: this.resolveDeviceDisplayName(d, modModules[d.pairingCode.toUpperCase()]),
      remoteControllable: this.isDeviceRemoteControllable(d),
    }));
  }

  public pairEspDevice(
    user: AuthUser,
    params: { pairingCode: string; systemId?: string; houseId?: string; scope?: 'BLOCK' | 'HOUSE' }
  ): { device: DiscoveredEspDevice; system?: ScadaSystemSnapshot } | { error: string; status: number } {
    const code = params.pairingCode.trim().toUpperCase();
    if (code.length < 3) {
      return { error: 'Enter a valid pairing code.', status: 400 };
    }

    const list = this.db.discoveredEsps ?? [];
    let device = list.find(
      (d) => d.pairingCode.toUpperCase() === code || d.deviceId.toUpperCase() === code
    );
    if (!device) {
      device = {
        pairingCode: code,
        deviceId: `CTRL-${code.replace(/[^A-Z0-9]/g, '')}`,
        firmwareVersion: 'Smart-Controller',
        lastSeenAt: new Date().toISOString(),
        scope: 'HOUSE',
      };
      list.unshift(device);
      this.db.discoveredEsps = list.slice(0, 64);
    }

    if (device.ownerUserId && device.ownerUserId !== user.id && !this.isPrimaryAdmin(user)) {
      return { error: 'This controller is already paired to another user.', status: 403 };
    }

    const targetSystemId =
      user.userTier === 'Admin'
        ? params.systemId || user.assignedSystemId
        : user.assignedSystemId;
    if (targetSystemId && !this.canUserAccessSystem(user, targetSystemId)) {
      return { error: 'You cannot pair this controller to another user\'s block.', status: 403 };
    }
    const targetHouseId =
      user.userTier === 'Admin'
        ? params.houseId
        : user.assignedHouseId;
    const scope: 'BLOCK' | 'HOUSE' =
      user.userTier === 'Admin' && (params.scope === 'BLOCK' || !targetHouseId) ? 'BLOCK' : 'HOUSE';

    if (scope === 'HOUSE' && (!targetSystemId || !targetHouseId)) {
      return { error: 'Connect your account to your Block & House before pairing a personal device.', status: 400 };
    }

    device.ownerUserId = user.id;
    device.pairedSystemId = targetSystemId;
    device.pairedHouseId = targetHouseId;
    device.scope = scope;
    device.lastSeenAt = new Date().toISOString();

    let updatedSystem: ScadaSystemSnapshot | undefined;
    if (targetSystemId && this.db.scadaSystems[targetSystemId]) {
      const sys = this.db.scadaSystems[targetSystemId];
      if (scope === 'HOUSE' && targetHouseId) {
        updatedSystem = {
          ...sys,
          destinationTank: {
            ...sys.destinationTank,
            floorUsers: sys.destinationTank.floorUsers.map((h) =>
              h.id === targetHouseId ? { ...h, espDeviceCode: device!.pairingCode } : h
            ),
          },
        };
      } else {
        updatedSystem = {
          ...sys,
          controllerTag: device.deviceId,
        };
      }
      this.db.scadaSystems[targetSystemId] = updatedSystem;
      if (scope === 'BLOCK' && device.pinAssignments && device.pinAssignments.length > 0) {
        this.syncDevicePinsToSystem(device);
        updatedSystem = this.db.scadaSystems[targetSystemId];
      }
    }

    const modConfig = this.getModConfig();
    const modKey = device.pairingCode.toUpperCase();
    if (modConfig.espModules[modKey]) {
      modConfig.espModules[modKey] = {
        ...modConfig.espModules[modKey],
        systemId: targetSystemId,
      };
      this.db.modConfig = modConfig;
    }

    this.addActivity(
      user.operatorId,
      'Paired personal controller',
      targetHouseId ? `${updatedSystem?.blockCode ?? ''} · Controller` : `${updatedSystem?.blockCode ?? 'Block'} · Controller`,
      'system',
      {
        systemId: targetSystemId,
        houseId: targetHouseId,
        visibility: scope === 'HOUSE' ? 'PRIVATE' : 'BLOCK',
      }
    );
    this.persist();
    return { device, system: updatedSystem };
  }

  public assignDevicePins(
    user: AuthUser,
    pairingCode: string,
    pinAssignments: PinAssignment[]
  ):
    | { device: DiscoveredEspDevice; system?: ScadaSystemSnapshot; command?: HardwareCommand; warnings: string[] }
    | { error: string; errors?: string[]; status: number } {
    const code = pairingCode.trim().toUpperCase();
    const device = (this.db.discoveredEsps ?? []).find(
      (d) => d.pairingCode.toUpperCase() === code || d.deviceId.toUpperCase() === code
    );
    if (!device) return { error: 'Device not found.', status: 404 };
    if (device.scope === 'BLOCK' && user.userTier !== 'Admin') {
      return {
        error: 'Only Service Personnel / Admin can modify block controller GPIO assignments.',
        status: 403,
      };
    }
    if (device.ownerUserId && device.ownerUserId !== user.id && !this.isPrimaryAdmin(user)) {
      return { error: 'Only the device owner or primary Admin can change pin functions.', status: 403 };
    }

    const linkedMod = this.getModConfig().espModules[device.pairingCode.toUpperCase()];
    const boardType = resolveBoardProfile(
      linkedMod?.boardType ?? device.boardType ?? device.firmwareVersion
    ).boardId;

    const normalizedInput: PinAssignment[] = pinAssignments.map((p) => ({
      ...p,
      pin: (p.pin ?? '').trim(),
      role: (p.role ?? '').trim() || (p.direction === 'INPUT' ? 'CUSTOM_INPUT' : 'CUSTOM_OUTPUT'),
      direction: inferAssignmentDirection(p),
      label: p.label?.trim() || defaultRoleLabel((p.role ?? '').trim() || 'GPIO'),
      enabled: p.enabled !== false,
      activeLow: Boolean(p.activeLow),
    }));

    const validation = validateBoardPins(boardType, normalizedInput);
    if (!validation.valid) {
      return {
        error: validation.errors[0] ?? 'Invalid GPIO pin assignment.',
        errors: validation.errors,
        status: 400,
      };
    }

    device.boardType = validation.profile.boardId;
    device.pinAssignments = normalizedInput;
    if (device.pairedSystemId) {
      this.syncDevicePinsToSystem(device, linkedMod);
    }

    const updatedSystem = device.pairedSystemId ? this.db.scadaSystems[device.pairedSystemId] : undefined;
    let queuedCommand: HardwareCommand | undefined;
    if (device.pairedSystemId) {
      queuedCommand = this.queueHardwareCommand(device.pairedSystemId, 'PIN_ASSIGNMENT', {
        deviceId: device.deviceId,
        pairingCode: device.pairingCode,
        macAddress: device.macAddress,
        boardType: validation.profile.boardId,
        pinAssignments: device.pinAssignments,
        plcChannels: updatedSystem?.plcChannels ?? [],
      });
    }
    this.addActivity(
      user.operatorId,
      `Assigned controller pins (${device.pairingCode})`,
      `${device.pinAssignments.map((p) => `${p.pin}:${p.direction}:${p.label ?? p.role}`).join(', ') || 'Cleared'}`,
      'operation',
      {
        systemId: device.pairedSystemId,
        houseId: device.pairedHouseId,
        visibility: device.scope === 'HOUSE' ? 'PRIVATE' : 'BLOCK',
      }
    );
    this.persist();
    return {
      device,
      system: updatedSystem,
      command: queuedCommand,
      warnings: validation.warnings,
    };
  }

  public forgetEspWifi(
    user: AuthUser,
    pairingCode: string
  ):
    | { device: DiscoveredEspDevice; command?: HardwareCommand }
    | { error: string; status: number } {
    const code = pairingCode.trim().toUpperCase();
    const list = this.db.discoveredEsps ?? [];
    const device = list.find(
      (d) => d.pairingCode.toUpperCase() === code || d.deviceId.toUpperCase() === code
    );
    if (!device) {
      return { error: 'Controller not found.', status: 404 };
    }
    if (device.scope === 'BLOCK' && user.userTier !== 'Admin') {
      return {
        error: 'Only Service Personnel / Admin can reset block controller Wi-Fi.',
        status: 403,
      };
    }
    if (device.ownerUserId && device.ownerUserId !== user.id && !this.isPrimaryAdmin(user)) {
      return { error: 'Only the device owner or primary Admin can forget Wi-Fi on this controller.', status: 403 };
    }

    const previousRouter = device.wifiSsid || device.ipAddress || 'saved router';
    device.wifiSsid = undefined;
    device.ipAddress = undefined;
    device.connectionMode = 'AP';
    device.lastSeenAt = new Date().toISOString();
    delete this.lastDeviceControlAt[device.pairingCode.toUpperCase()];
    delete this.lastDeviceControlAt[device.deviceId.toUpperCase()];

    const modKey = device.pairingCode.toUpperCase();
    if (this.db.modConfig?.espModules?.[modKey]) {
      this.db.modConfig.espModules[modKey] = {
        ...this.db.modConfig.espModules[modKey],
        ipAddress: undefined,
      };
    }

    let queuedCommand: HardwareCommand | undefined;
    if (device.pairedSystemId && this.db.scadaSystems[device.pairedSystemId]) {
      queuedCommand = this.queueHardwareCommand(device.pairedSystemId, 'FORGET_WIFI', {
        deviceId: device.deviceId,
        pairingCode: device.pairingCode,
        reason: 'USER_FORGET_WIFI',
      });
    }

    this.addActivity(
      user.operatorId,
      `Cleared saved Wi-Fi router (${device.pairingCode})`,
      previousRouter,
      'system',
      {
        systemId: device.pairedSystemId,
        houseId: device.pairedHouseId,
        visibility: device.scope === 'HOUSE' ? 'PRIVATE' : 'BLOCK',
      }
    );
    this.persist();
    return { device, command: queuedCommand };
  }

  public removeDiscoveredEsp(
    user: AuthUser,
    pairingCode: string
  ): { ok: true; pairingCode: string } | { error: string; status: number } {
    const code = pairingCode.trim().toUpperCase();
    const list = this.db.discoveredEsps ?? [];
    const target = list.find(
      (d) => d.pairingCode.toUpperCase() === code || d.deviceId.toUpperCase() === code
    );
    if (!target) {
      return { error: 'Controller not found.', status: 404 };
    }
    if (target.ownerUserId && target.ownerUserId !== user.id && !this.isPrimaryAdmin(user)) {
      return { error: 'Only the device owner or primary Admin can remove this controller.', status: 403 };
    }
    const normCode = target.pairingCode.toUpperCase();
    const normId = target.deviceId.toUpperCase();
    this.db.discoveredEsps = list.filter(
      (d) => d.pairingCode.toUpperCase() !== normCode && d.deviceId.toUpperCase() !== normId
    );
    if (this.db.modConfig?.espModules) {
      delete this.db.modConfig.espModules[normCode];
      delete this.db.modConfig.espModules[normId];
    }
    for (const sys of Object.values(this.db.scadaSystems)) {
      if (sys.destinationTank.floorUsers.some((h) => h.espDeviceCode?.toUpperCase() === normCode)) {
        sys.destinationTank = {
          ...sys.destinationTank,
          floorUsers: sys.destinationTank.floorUsers.map((h) =>
            h.espDeviceCode?.toUpperCase() === normCode ? { ...h, espDeviceCode: undefined } : h
          ),
        };
      }
    }
    this.addActivity(
      user.operatorId,
      `Removed controller (${target.pairingCode})`,
      target.deviceId,
      'system',
      {
        systemId: target.pairedSystemId,
        houseId: target.pairedHouseId,
        visibility: target.scope === 'HOUSE' ? 'PRIVATE' : 'BLOCK',
      }
    );
    this.persist();
    return { ok: true, pairingCode: target.pairingCode };
  }

  public updateModConfig(
    patch: {
      disabledSections?: Partial<ModConfig['disabledSections']>;
      hiddenOptions?: Partial<ModConfig['hiddenOptions']>;
      espModules?: Record<string, ModEspModuleSettings>;
    },
    operatorId: string
  ): { modConfig: ModConfig; commands: Array<{ systemId: string; command: HardwareCommand }> } {
    const current = this.getModConfig();
    const next: ModConfig = {
      disabledSections: {
        ...current.disabledSections,
        ...(patch.disabledSections ?? {}),
      },
      hiddenOptions: {
        ...current.hiddenOptions,
        ...(patch.hiddenOptions ?? {}),
      },
      espModules: patch.espModules ?? current.espModules,
    };
    this.db.modConfig = next;

    const commands: Array<{ systemId: string; command: HardwareCommand }> = [];
    for (const mod of Object.values(next.espModules)) {
      if (mod.systemId && this.db.scadaSystems[mod.systemId]) {
        const sys = this.db.scadaSystems[mod.systemId];
        if (!mod.enabled && sys.pumpState === 'RUNNING') {
          this.db.scadaSystems[mod.systemId] = {
            ...sys,
            pumpState: 'STOPPED',
            motorState: 'IDLE',
            irlRelayState: 'OFF',
            controllerHealth: 'Disabled by Admin Mod',
          };
        }
        const cmd = this.queueHardwareCommand(mod.systemId, 'ESP_MODULE_CONFIG', {
          moduleId: mod.moduleId,
          enabled: mod.enabled,
          boardType: mod.boardType,
          features: mod.features,
        });
        commands.push({ systemId: mod.systemId, command: cmd });
      }
    }

    this.addActivity(operatorId, 'Updated Admin Mod configuration', 'Workspace & Hardware Policy', 'system', {
      visibility: 'COMPLEX',
    });
    this.persist();
    return { modConfig: next, commands };
  }

  public upsertModEspModule(
    input: {
      moduleId?: string;
      name: string;
      boardType?: ModEspModuleSettings['boardType'];
      enabled?: boolean;
      systemId?: string;
      ipAddress?: string;
      macAddress?: string;
      features?: Partial<ModEspModuleSettings['features']>;
      pinAssignments?: PinAssignment[];
    },
    operatorId: string
  ): {
    module: ModEspModuleSettings;
    device: DiscoveredEspDevice;
    modConfig: ModConfig;
    commands: Array<{ systemId: string; command: HardwareCommand }>;
  } {
    const modConfig = this.getModConfig();
    const cleanId =
      input.moduleId?.trim().toUpperCase() ||
      `ESP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const prevMod = modConfig.espModules[cleanId];
    const cleanSystemId = input.systemId?.trim() || prevMod?.systemId || '';

    const nextModule: ModEspModuleSettings = {
      moduleId: cleanId,
      name: input.name.trim() || prevMod?.name || cleanId,
      boardType: input.boardType ?? prevMod?.boardType ?? 'ESP32',
      enabled: input.enabled ?? prevMod?.enabled ?? true,
      systemId: cleanSystemId || undefined,
      ipAddress: input.ipAddress?.trim() || prevMod?.ipAddress,
      macAddress:
        sanitizeMacAddress(input.macAddress) ?? sanitizeMacAddress(prevMod?.macAddress),
      features: {
        ultrasonic: input.features?.ultrasonic ?? prevMod?.features.ultrasonic ?? true,
        flowSensor: input.features?.flowSensor ?? prevMod?.features.flowSensor ?? true,
        voltageCurrent: input.features?.voltageCurrent ?? prevMod?.features.voltageCurrent ?? true,
        relays: input.features?.relays ?? prevMod?.features.relays ?? true,
        valves: input.features?.valves ?? prevMod?.features.valves ?? true,
        eepromSync: input.features?.eepromSync ?? prevMod?.features.eepromSync ?? true,
      },
    };
    modConfig.espModules[cleanId] = nextModule;
    this.db.modConfig = modConfig;

    const list = this.db.discoveredEsps ?? [];
    let device = list.find(
      (d) => d.pairingCode.toUpperCase() === cleanId || d.deviceId.toUpperCase() === cleanId
    );
    if (!device) {
      const profile = resolveBoardProfile(nextModule.boardType);
      device = {
        pairingCode: cleanId,
        deviceId: nextModule.name,
        macAddress: nextModule.macAddress,
        ipAddress: nextModule.ipAddress,
        boardType: nextModule.boardType,
        firmwareVersion: nextModule.boardType,
        lastSeenAt: new Date().toISOString(),
        pairedSystemId: nextModule.systemId,
        scope: 'BLOCK',
        pinAssignments:
          input.pinAssignments ?? profile.defaultPins.map((p) => ({ ...p })),
      };
      list.unshift(device);
    } else {
      device.deviceId = nextModule.name;
      device.macAddress = nextModule.macAddress ?? device.macAddress;
      device.ipAddress = nextModule.ipAddress ?? device.ipAddress;
      device.boardType = nextModule.boardType;
      device.firmwareVersion = nextModule.boardType;
      device.pairedSystemId = nextModule.systemId;
      device.scope = 'BLOCK';
      device.lastSeenAt = new Date().toISOString();
      if (input.pinAssignments) {
        device.pinAssignments = input.pinAssignments;
      }
    }
    if (device.pairedSystemId && device.pinAssignments && device.pinAssignments.length > 0) {
      this.syncDevicePinsToSystem(device, nextModule);
    }
    this.db.discoveredEsps = list.slice(0, 64);

    const commands: Array<{ systemId: string; command: HardwareCommand }> = [];
    if (nextModule.systemId && this.db.scadaSystems[nextModule.systemId]) {
      const sys = this.db.scadaSystems[nextModule.systemId];
      const forceStop = !nextModule.enabled || !nextModule.features.relays;
      this.db.scadaSystems[nextModule.systemId] = {
        ...sys,
        controllerTag: device.deviceId,
        pumpState: forceStop ? 'STOPPED' : sys.pumpState,
        motorState: forceStop ? 'IDLE' : sys.motorState,
        irlRelayState: forceStop ? 'OFF' : sys.irlRelayState,
        controllerHealth: !nextModule.enabled
          ? 'Disabled by Admin Mod'
          : !nextModule.features.relays
            ? 'Motor Relays Disabled (Mod)'
            : sys.controllerHealth,
      };
      commands.push({
        systemId: nextModule.systemId,
        command: this.queueHardwareCommand(nextModule.systemId, 'ESP_MODULE_CONFIG', {
          moduleId: nextModule.moduleId,
          enabled: nextModule.enabled,
          boardType: nextModule.boardType,
          features: nextModule.features,
          pinAssignments: device.pinAssignments ?? [],
        }),
      });
    }

    this.addActivity(
      operatorId,
      `Configured ESP module ${nextModule.moduleId}`,
      `${nextModule.boardType} · ${nextModule.enabled ? 'ENABLED' : 'DISABLED'}`,
      'system',
      { systemId: nextModule.systemId, visibility: 'COMPLEX' }
    );
    this.persist();
    return { module: nextModule, device, modConfig, commands };
  }

  public removeModEspModule(moduleId: string, operatorId: string): { modConfig: ModConfig } {
    const cleanId = moduleId.trim().toUpperCase();
    const modConfig = this.getModConfig();
    delete modConfig.espModules[cleanId];
    this.db.modConfig = modConfig;
    this.db.discoveredEsps = (this.db.discoveredEsps ?? []).filter(
      (d) => d.pairingCode.toUpperCase() !== cleanId && d.deviceId.toUpperCase() !== cleanId
    );
    this.addActivity(operatorId, `Removed ESP module ${cleanId}`, 'Admin Mod', 'system', {
      visibility: 'COMPLEX',
    });
    this.persist();
    return { modConfig };
  }

  public upsertCustomTankValve(
    systemId: string,
    input: {
      id?: string;
      tag?: string;
      label: string;
      kind?: CustomTankFlowKind;
      placement: TankFlowPlacement;
      state?: ValveState;
      flowRateLpm?: number;
      pin?: string;
    },
    operatorId: string
  ):
    | { system: ScadaSystemSnapshot; item: CustomTankFlowItem; command: HardwareCommand }
    | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found.`, status: 404 };

    const cleanLabel = input.label.trim();
    if (!cleanLabel) return { error: 'Valve or flow label is required.', status: 400 };

    const kind: CustomTankFlowKind =
      input.kind === 'VALVE' || input.kind === 'FLOW_LINE' || input.kind === 'VALVE_AND_FLOW'
        ? input.kind
        : 'VALVE_AND_FLOW';

    const validPlacements: TankFlowPlacement[] = [
      'SOURCE_INLET',
      'SOURCE_DRAIN',
      'TRANSFER_BYPASS',
      'RESERVE_INLET',
      'RESERVE_OUTLET',
      'ROOF_INLET',
      'ROOF_OUTLET',
    ];
    if (!validPlacements.includes(input.placement)) {
      return { error: 'Invalid tank placement.', status: 400 };
    }

    const existing = sys.customValves ?? [];
    const prev = input.id ? existing.find((v) => v.id === input.id) : undefined;
    const prefix = kind === 'FLOW_LINE' ? 'FLW' : 'VLV';
    const nextNum = 104 + existing.length;
    const cleanTag = (input.tag?.trim() || prev?.tag || `${prefix}-${nextNum}`).toUpperCase();
    const id = prev?.id || `CVLV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const flowRate = Number.isFinite(Number(input.flowRateLpm))
      ? Math.max(0, Math.min(500, Number(input.flowRateLpm)))
      : (prev?.flowRateLpm ?? 15);

    const item: CustomTankFlowItem = {
      id,
      tag: cleanTag,
      label: cleanLabel,
      kind,
      placement: input.placement,
      state: input.state === 'BLOCKED' ? 'BLOCKED' : 'OPEN',
      flowRateLpm: flowRate,
      pin: input.pin?.trim() || undefined,
      createdAt: prev?.createdAt ?? new Date().toISOString(),
    };

    const nextList = prev ? existing.map((v) => (v.id === id ? item : v)) : [...existing, item];
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      customValves: nextList,
      lastUpdated: nowTime,
    };
    this.db.scadaSystems[systemId] = updatedSystem;

    this.addActivity(
      operatorId,
      `${prev ? 'Updated' : 'Added'} ${item.tag} (${item.label}) on tank`,
      `${sys.blockCode} · ${item.placement}`,
      'system',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'CUSTOM_VALVE', {
      action: 'UPSERT',
      item,
    });
    this.persist();
    return { system: updatedSystem, item, command };
  }

  public deleteCustomTankValve(
    systemId: string,
    valveId: string,
    operatorId: string
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found.`, status: 404 };

    const existing = sys.customValves ?? [];
    const target = existing.find((v) => v.id === valveId);
    if (!target) return { error: `Custom valve/flow ${valveId} not found.`, status: 404 };

    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      customValves: existing.filter((v) => v.id !== valveId),
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.db.scadaSystems[systemId] = updatedSystem;
    this.addActivity(
      operatorId,
      `Removed ${target.tag} (${target.label}) from tank`,
      `${sys.blockCode} · ${target.placement}`,
      'system',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'CUSTOM_VALVE', {
      action: 'DELETE',
      valveId,
      tag: target.tag,
    });
    this.persist();
    return { system: updatedSystem, command };
  }

  public setCustomTankValveState(
    systemId: string,
    valveId: string,
    nextState: ValveState,
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ):
    | { system: ScadaSystemSnapshot; item: CustomTankFlowItem; logEntry: ValveEventLogEntry; command: HardwareCommand }
    | { error: string; status: number }
    | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    if (this.isSystemModuleDisabled(systemId)) {
      return { error: 'Controller module is disabled in Admin Mod.', status: 409 };
    }
    if (!this.isSystemFeatureEnabled(systemId, 'valves')) {
      return { error: 'Solenoid valves are disabled for this module in Admin Mod.', status: 409 };
    }

    const existing = sys.customValves ?? [];
    const target = existing.find((v) => v.id === valveId);
    if (!target) return null;

    this.checkAdminOverride(sys, 'valveControl', `Tank Valve ${target.tag} (${target.label})`, operatorId, userTier);

    const nowIso = new Date().toISOString();
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const previousState = target.state;
    const updatedItem: CustomTankFlowItem = { ...target, state: nextState };
    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      customValves: existing.map((v) => (v.id === valveId ? updatedItem : v)),
      lastUpdated: nowTime,
    };

    const logEntry: ValveEventLogEntry = {
      id: nextId('VLOG'),
      recordedAt: nowIso,
      timestamp: nowTime,
      operatorId,
      systemId,
      valveTag: target.tag,
      valveLabel: target.label,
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
        suctionValve: sys.suctionValveState,
        dischargeValve: sys.dischargeValveState,
        outletValve: sys.outletValveState,
      },
    };

    this.db.scadaSystems[systemId] = updatedSystem;
    const maxValves = this.isSqliteBacked() ? 999 : 199;
    this.db.valveLogs = [logEntry, ...this.db.valveLogs.slice(0, maxValves)];
    this.addActivity(
      operatorId,
      nextState === 'OPEN' ? `Opened ${target.tag}` : `Closed ${target.tag}`,
      `${sys.blockCode} · ${target.label}`,
      'operation',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'CUSTOM_VALVE', {
      action: 'STATE',
      valveId: target.id,
      tag: target.tag,
      pin: target.pin,
      state: nextState,
    });
    this.persist();
    return { system: updatedSystem, item: updatedItem, logEntry, command };
  }

  public resolvePlcChannels(sys: ScadaSystemSnapshot): EspPlcChannel[] {
    const existing = sys.plcChannels ?? [];
    const byId = new Map(existing.map((c) => [c.id, c]));
    const baseDefaults: EspPlcChannel[] = [
      {
        id: 'PLC-IN-1',
        tag: 'DI-01',
        label: 'Sump Low Float',
        direction: 'INPUT',
        pin: 'GPIO32',
        active:
          byId.get('PLC-IN-1')?.overrideMode === 'FORCED'
            ? Boolean(byId.get('PLC-IN-1')?.active)
            : sys.sourceTank.levelPercent <= sys.autoControl.sourceLowCutoffPct,
        overrideMode: byId.get('PLC-IN-1')?.overrideMode ?? 'AUTO',
        binding: 'FLOAT_LOW',
      },
      {
        id: 'PLC-IN-2',
        tag: 'DI-02',
        label: 'Roof High Float',
        direction: 'INPUT',
        pin: 'GPIO33',
        active:
          byId.get('PLC-IN-2')?.overrideMode === 'FORCED'
            ? Boolean(byId.get('PLC-IN-2')?.active)
            : sys.destinationTank.levelPercent >= sys.autoControl.destHighStopPct,
        overrideMode: byId.get('PLC-IN-2')?.overrideMode ?? 'AUTO',
        binding: 'FLOAT_HIGH',
      },
      {
        id: 'PLC-IN-3',
        tag: 'DI-03',
        label: 'Flow Pulse Input',
        direction: 'INPUT',
        pin: 'GPIO18',
        active:
          byId.get('PLC-IN-3')?.overrideMode === 'FORCED'
            ? Boolean(byId.get('PLC-IN-3')?.active)
            : sys.pumpState === 'RUNNING' ||
              sys.destinationTank.floorUsers.some((h) => h.drawingWater && !h.cutoffActive),
        overrideMode: byId.get('PLC-IN-3')?.overrideMode ?? 'AUTO',
        binding: 'FLOW_PULSE',
      },
      {
        id: 'PLC-IN-4',
        tag: 'AI-01',
        label: 'Ultrasonic Level',
        direction: 'INPUT',
        pin: 'GPIO27/26',
        active:
          byId.get('PLC-IN-4')?.overrideMode === 'FORCED'
            ? Boolean(byId.get('PLC-IN-4')?.active)
            : sys.sourceTank.sensorStatus !== 'Fault',
        overrideMode: byId.get('PLC-IN-4')?.overrideMode ?? 'AUTO',
        binding: 'ULTRASONIC',
      },
      {
        id: 'PLC-OUT-1',
        tag: 'DO-01',
        label: 'Motor 1 Relay',
        direction: 'OUTPUT',
        pin: 'GPIO14 (D5)',
        active: sys.hardware?.motorRelays.motor1On ?? sys.pumpState === 'RUNNING',
        binding: 'MOTOR_1',
      },
      {
        id: 'PLC-OUT-2',
        tag: 'DO-02',
        label: 'Motor 2 Relay',
        direction: 'OUTPUT',
        pin: 'GPIO12 (D6)',
        active: sys.hardware?.motorRelays.motor2On ?? false,
        binding: 'MOTOR_2',
      },
      {
        id: 'PLC-OUT-3',
        tag: 'DO-03',
        label: 'Motor 3 Relay',
        direction: 'OUTPUT',
        pin: 'GPIO13 (D7)',
        active: sys.hardware?.motorRelays.motor3On ?? false,
        binding: 'MOTOR_3',
      },
      {
        id: 'PLC-OUT-4',
        tag: 'DO-04',
        label: 'Suction VLV-101',
        direction: 'OUTPUT',
        pin: 'GPIO16',
        active: sys.suctionValveState === 'OPEN',
        binding: 'VLV_101',
      },
      {
        id: 'PLC-OUT-5',
        tag: 'DO-05',
        label: 'Transfer VLV-102',
        direction: 'OUTPUT',
        pin: 'GPIO17',
        active: sys.dischargeValveState === 'OPEN',
        binding: 'VLV_102',
      },
      {
        id: 'PLC-OUT-6',
        tag: 'DO-06',
        label: 'Outlet VLV-103',
        direction: 'OUTPUT',
        pin: 'GPIO19',
        active: sys.outletValveState === 'OPEN',
        binding: 'VLV_103',
      },
    ];

    const defaults: EspPlcChannel[] = baseDefaults.map((def) => {
      const saved = byId.get(def.id);
      return saved
        ? {
            ...def,
            pin: saved.pin || def.pin,
            label: saved.label || def.label,
            activeLow: saved.activeLow,
            commandedActive: saved.commandedActive,
            reportedActive: saved.reportedActive,
            syncStatus: saved.syncStatus,
            devicePairingCode: saved.devicePairingCode,
            lastReportedAt: saved.lastReportedAt,
          }
        : def;
    });

    const customs = existing.filter((c) => !defaults.some((d) => d.id === c.id));
    const { device } = this.getLinkedModModuleForSystem(sys.systemId);
    const online = this.isSystemDeviceOnline(sys.systemId);

    return [...defaults, ...customs].map((ch) => {
      let syncStatus = ch.syncStatus;
      if (ch.binding === 'CUSTOM' && device?.supportsGpioIo === false) {
        syncStatus = 'UNSUPPORTED';
      } else if (typeof ch.reportedActive === 'boolean') {
        const expected = ch.direction === 'OUTPUT' ? (ch.commandedActive ?? ch.active) : ch.active;
        syncStatus = ch.reportedActive === expected ? 'CONFIRMED' : 'PENDING_HARDWARE';
      } else if (!online) {
        syncStatus = 'OFFLINE';
      } else if (!syncStatus) {
        syncStatus = 'PENDING_HARDWARE';
      }
      return {
        ...ch,
        devicePairingCode: ch.devicePairingCode ?? device?.pairingCode,
        syncStatus,
      };
    });
  }

  public controlPlcChannel(
    systemId: string,
    channelId: string,
    patch: {
      active?: boolean;
      overrideMode?: 'AUTO' | 'FORCED';
      pin?: string;
      activeLow?: boolean;
    },
    operatorId: string,
    userTier?: 'Admin' | 'User'
  ): { system: ScadaSystemSnapshot; channel: EspPlcChannel; command: HardwareCommand } | { error: string; status: number } | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    if (this.isSystemModuleDisabled(systemId)) {
      return { error: 'Controller module is disabled in Admin Mod.', status: 409 };
    }

    const channels = this.resolvePlcChannels(sys);
    const target = channels.find((c) => c.id === channelId);
    if (!target) return { error: `PLC channel ${channelId} not found.`, status: 404 };

    const nextActive = typeof patch.active === 'boolean' ? patch.active : target.active;
    const nextPin = patch.pin?.trim() || target.pin;
    if (patch.pin && patch.pin.trim() !== target.pin) {
      const boardType = this.getLinkedBoardTypeForSystem(systemId);
      const pinCheck = validateSinglePlcPin(boardType, channels, {
        id: channelId,
        pin: nextPin,
        direction: target.direction,
        label: target.label,
      });
      if (!pinCheck.valid) {
        return { error: pinCheck.errors[0] ?? 'Invalid GPIO pin assignment.', status: 400 };
      }
    }
    const nextOverride =
      target.direction === 'INPUT'
        ? patch.overrideMode ?? (typeof patch.active === 'boolean' ? 'FORCED' : target.overrideMode ?? 'AUTO')
        : undefined;

    let updatedSys: ScadaSystemSnapshot = { ...sys };

    // Apply physical bindings for outputs and inputs
    if (target.direction === 'OUTPUT') {
      if (target.binding === 'MOTOR_1' || target.binding === 'MOTOR_2' || target.binding === 'MOTOR_3') {
        if (!this.isSystemFeatureEnabled(systemId, 'relays')) {
          return { error: 'Motor relays are disabled in Admin Mod.', status: 409 };
        }
        const prevRelays = updatedSys.hardware?.motorRelays ?? {
          motor1On: updatedSys.pumpState === 'RUNNING',
          motor2On: false,
          motor3On: false,
        };
        const nextRelays = {
          ...prevRelays,
          motor1On: target.binding === 'MOTOR_1' ? nextActive : prevRelays.motor1On,
          motor2On: target.binding === 'MOTOR_2' ? nextActive : prevRelays.motor2On,
          motor3On: target.binding === 'MOTOR_3' ? nextActive : prevRelays.motor3On,
        };
        const anyMotorOn = nextRelays.motor1On || nextRelays.motor2On || nextRelays.motor3On;
        updatedSys = {
          ...updatedSys,
          pumpState: anyMotorOn ? 'RUNNING' : 'STOPPED',
          motorState: anyMotorOn ? 'ENERGIZED' : 'IDLE',
          irlRelayState: anyMotorOn ? 'ON' : 'OFF',
          hardware: {
            status: updatedSys.hardware?.status ?? 'NORMAL',
            tripFlags: updatedSys.hardware?.tripFlags ?? {
              vHigh: false,
              vLow: false,
              iHigh: false,
              iLow: false,
            },
            wlcSubMode: updatedSys.hardware?.wlcSubMode ?? 'ULTRASONIC',
            protection: updatedSys.hardware?.protection ?? defaultProtectionConfig(),
            ...updatedSys.hardware,
            motorRelays: nextRelays,
          },
        };
      } else if (
        target.binding === 'VLV_101' ||
        target.binding === 'VLV_102' ||
        target.binding === 'VLV_103'
      ) {
        if (!this.isSystemFeatureEnabled(systemId, 'valves')) {
          return { error: 'Solenoid valves are disabled in Admin Mod.', status: 409 };
        }
        const valveState: ValveState = nextActive ? 'OPEN' : 'BLOCKED';
        if (target.binding === 'VLV_101') updatedSys.suctionValveState = valveState;
        if (target.binding === 'VLV_102') updatedSys.dischargeValveState = valveState;
        if (target.binding === 'VLV_103') updatedSys.outletValveState = valveState;
      }
    } else if (target.binding === 'FLOAT_LOW' && nextOverride === 'FORCED' && nextActive) {
      updatedSys.pumpState = 'STOPPED';
      updatedSys.motorState = 'IDLE';
      updatedSys.irlRelayState = 'OFF';
    }

    const { device } = this.getLinkedModModuleForSystem(systemId);
    const online = this.isSystemDeviceOnline(systemId);
    const isUnsupportedCustom = target.binding === 'CUSTOM' && device?.supportsGpioIo === false;
    const nextSyncStatus =
      target.direction === 'OUTPUT'
        ? isUnsupportedCustom
          ? ('UNSUPPORTED' as const)
          : online
            ? ('COMMAND_QUEUED' as const)
            : ('OFFLINE' as const)
        : nextOverride === 'FORCED'
          ? target.syncStatus ?? (online ? 'CONFIRMED' : 'OFFLINE')
          : typeof target.reportedActive === 'boolean'
            ? ('CONFIRMED' as const)
            : online
              ? ('PENDING_HARDWARE' as const)
              : ('OFFLINE' as const);

    const updatedChannel: EspPlcChannel = {
      ...target,
      pin: nextPin,
      active: nextActive,
      commandedActive: target.direction === 'OUTPUT' ? nextActive : target.commandedActive,
      syncStatus: nextSyncStatus,
      overrideMode: nextOverride,
      activeLow: patch.activeLow ?? target.activeLow,
    };

    updatedSys.plcChannels = channels.map((c) => (c.id === channelId ? updatedChannel : c));
    if (device?.pinAssignments && patch.pin && patch.pin.trim() !== target.pin) {
      device.pinAssignments = device.pinAssignments.map((pa) =>
        pa.channelId === channelId || pa.tag === target.tag
          ? { ...pa, pin: nextPin, activeLow: updatedChannel.activeLow }
          : pa
      );
    }
    updatedSys.lastUpdated = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    this.checkAdminOverride(
      updatedSys,
      'plcIo',
      `ESP PLC ${updatedChannel.tag} (${updatedChannel.label})`,
      operatorId,
      userTier
    );
    this.db.scadaSystems[systemId] = updatedSys;
    this.addActivity(
      operatorId,
      `PLC ${updatedChannel.tag} ${updatedChannel.pin} → ${updatedChannel.active ? 'HIGH/ON' : 'LOW/OFF'}`,
      `${updatedSys.blockCode} · ${updatedChannel.label}`,
      'operation',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'PLC_IO', {
      action: 'SET_IO',
      channelId: updatedChannel.id,
      tag: updatedChannel.tag,
      direction: updatedChannel.direction,
      pin: updatedChannel.pin,
      active: updatedChannel.active,
      overrideMode: updatedChannel.overrideMode,
      activeLow: updatedChannel.activeLow ?? false,
    });
    this.persist();
    return { system: updatedSys, channel: updatedChannel, command };
  }

  public addCustomPlcChannel(
    systemId: string,
    input: {
      tag?: string;
      label: string;
      direction: PlcChannelDirection;
      pin: string;
      active?: boolean;
      activeLow?: boolean;
      binding?: PlcChannelBinding;
    },
    operatorId: string
  ): { system: ScadaSystemSnapshot; channel: EspPlcChannel; command: HardwareCommand } | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found.`, status: 404 };
    const cleanLabel = input.label.trim();
    const cleanPin = input.pin.trim();
    if (!cleanLabel || !cleanPin) {
      return { error: 'Channel label and ESP GPIO pin are required.', status: 400 };
    }

    const existing = this.resolvePlcChannels(sys);
    const boardType = this.getLinkedBoardTypeForSystem(systemId);
    const pinCheck = validateSinglePlcPin(boardType, existing, {
      pin: cleanPin,
      direction: input.direction === 'INPUT' ? 'INPUT' : 'OUTPUT',
      label: cleanLabel,
    });
    if (!pinCheck.valid) {
      return { error: pinCheck.errors[0] ?? 'Invalid GPIO pin assignment.', status: 400 };
    }

    const { device } = this.getLinkedModModuleForSystem(systemId);
    const online = this.isSystemDeviceOnline(systemId);
    const dirCount = existing.filter((c) => c.direction === input.direction).length + 1;
    const defaultPrefix = input.direction === 'INPUT' ? 'DI' : 'DO';
    const cleanTag = (input.tag?.trim() || `${defaultPrefix}-${String(dirCount).padStart(2, '0')}`).toUpperCase();
    const channel: EspPlcChannel = {
      id: `PLC-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      tag: cleanTag,
      label: cleanLabel,
      direction: input.direction === 'INPUT' ? 'INPUT' : 'OUTPUT',
      pin: cleanPin,
      active: Boolean(input.active),
      commandedActive: input.direction === 'OUTPUT' ? Boolean(input.active) : undefined,
      syncStatus:
        device?.supportsGpioIo === false
          ? 'UNSUPPORTED'
          : online
            ? 'COMMAND_QUEUED'
            : 'OFFLINE',
      overrideMode: input.direction === 'INPUT' ? 'FORCED' : undefined,
      binding: input.binding ?? 'CUSTOM',
      activeLow: Boolean(input.activeLow),
      devicePairingCode: device?.pairingCode,
    };

    const nextChannels = [...existing, channel];
    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      plcChannels: nextChannels,
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.db.scadaSystems[systemId] = updatedSystem;
    this.addActivity(
      operatorId,
      `Added ESP PLC ${channel.direction} ${channel.tag} (${channel.pin})`,
      `${sys.blockCode} · ${channel.label}`,
      'system',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'PLC_IO', {
      action: 'ADD_CHANNEL',
      channel,
    });
    this.persist();
    return { system: updatedSystem, channel, command };
  }

  public removeCustomPlcChannel(
    systemId: string,
    channelId: string,
    operatorId: string
  ): { system: ScadaSystemSnapshot; command: HardwareCommand } | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found.`, status: 404 };
    if (channelId.startsWith('PLC-IN-') || channelId.startsWith('PLC-OUT-')) {
      return { error: 'Built-in controller I/O channels cannot be deleted.', status: 400 };
    }
    const existing = sys.plcChannels ?? [];
    const target = existing.find((c) => c.id === channelId);
    if (!target) return { error: `PLC channel ${channelId} not found.`, status: 404 };

    const updatedSystem: ScadaSystemSnapshot = {
      ...sys,
      plcChannels: existing.filter((c) => c.id !== channelId),
      lastUpdated: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.db.scadaSystems[systemId] = updatedSystem;
    this.addActivity(
      operatorId,
      `Removed ESP PLC ${target.tag} (${target.pin})`,
      `${sys.blockCode} · ${target.label}`,
      'system',
      { systemId, visibility: 'BLOCK' }
    );
    const command = this.queueHardwareCommand(systemId, 'PLC_IO', {
      action: 'DELETE_CHANNEL',
      channelId,
      tag: target.tag,
    });
    this.persist();
    return { system: updatedSystem, command };
  }

  public updateEspDeviceMetadata(
    pairingCode: string,
    patch: {
      deviceName?: string;
      deviceId?: string;
      firmwareVersion?: string;
      boardType?: string;
      serialPort?: string;
      mdnsHost?: string;
      ipAddress?: string;
      connectionMode?: 'STA' | 'AP';
      wifiSsid?: string;
      apSsid?: string;
      pairedSystemId?: string | null;
      enabled?: boolean;
    },
    operatorId: string
  ): { device: DiscoveredEspDevice; command?: HardwareCommand } | { error: string; status: number } {
    const cleanCode = pairingCode.trim().toUpperCase();
    const list = this.db.discoveredEsps ?? [];
    const device = list.find(
      (d) =>
        d.pairingCode.toUpperCase() === cleanCode ||
        d.deviceId.toUpperCase() === cleanCode
    );
    if (!device) {
      return { error: `Controller ${pairingCode} not found.`, status: 404 };
    }

    if (typeof patch.deviceName === 'string') {
      const cleanName = patch.deviceName.trim();
      if (cleanName) device.deviceName = cleanName.slice(0, 64);
    }
    if (typeof patch.deviceId === 'string') {
      const cleanDevId = patch.deviceId.trim();
      if (cleanDevId) device.deviceId = cleanDevId.slice(0, 48);
    }
    if (typeof patch.firmwareVersion === 'string') {
      const cleanVer = patch.firmwareVersion.trim();
      if (cleanVer) device.firmwareVersion = cleanVer.replace(/^v/i, '').slice(0, 32);
    }
    if (typeof patch.boardType === 'string' && patch.boardType.trim()) {
      device.boardType = patch.boardType.trim().slice(0, 24);
    }
    if (typeof patch.serialPort === 'string') {
      device.serialPort = patch.serialPort.trim().slice(0, 48) || undefined;
    }
    if (typeof patch.mdnsHost === 'string') {
      device.mdnsHost = patch.mdnsHost.trim().slice(0, 64) || undefined;
    }
    if (typeof patch.ipAddress === 'string') {
      device.ipAddress = patch.ipAddress.trim().slice(0, 64) || undefined;
    }
    if (patch.connectionMode === 'STA' || patch.connectionMode === 'AP') {
      device.connectionMode = patch.connectionMode;
    }
    if (typeof patch.wifiSsid === 'string') {
      device.wifiSsid = patch.wifiSsid.trim().slice(0, 64) || undefined;
    }
    if (typeof patch.apSsid === 'string') {
      device.apSsid = patch.apSsid.trim().slice(0, 64) || undefined;
    }
    if (patch.pairedSystemId !== undefined) {
      const nextSysId = patch.pairedSystemId ? patch.pairedSystemId.trim() : '';
      if (nextSysId && !this.db.scadaSystems[nextSysId]) {
        return { error: `Block ${nextSysId} not found.`, status: 404 };
      }
      device.pairedSystemId = nextSysId || undefined;
    }

    const modConfig = this.getModConfig();
    const modKey = device.pairingCode.toUpperCase();
    const existingMod = modConfig.espModules[modKey];
    if (existingMod || typeof patch.enabled === 'boolean') {
      const nextEnabled =
        typeof patch.enabled === 'boolean' ? patch.enabled : existingMod?.enabled ?? true;
      modConfig.espModules[modKey] = {
        moduleId: modKey,
        name: device.deviceName || device.deviceId,
        boardType: (device.boardType as ModEspModuleSettings['boardType']) || 'ESP32',
        enabled: nextEnabled,
        systemId: device.pairedSystemId,
        ipAddress: device.ipAddress,
        macAddress: device.macAddress,
        features: existingMod?.features ?? {
          ultrasonic: true,
          flowSensor: true,
          voltageCurrent: true,
          relays: true,
          valves: true,
          eepromSync: true,
        },
      };
      this.db.modConfig = modConfig;
    }

    let command: HardwareCommand | undefined;
    if (device.pairedSystemId) {
      command = this.queueHardwareCommand(device.pairedSystemId, 'ESP_MODULE_CONFIG', {
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        pairingCode: device.pairingCode,
        firmwareVersion: device.firmwareVersion,
        mdnsHost: device.mdnsHost,
        systemId: device.pairedSystemId,
      });
    }

    this.addActivity(
      operatorId,
      `Updated ESP metadata (${device.pairingCode})`,
      `${device.deviceId} · v${device.firmwareVersion ?? '1.0.0'}`,
      'system',
      { systemId: device.pairedSystemId, visibility: 'COMPLEX' }
    );
    this.persist();
    return { device, command };
  }

  public getAdminDatabaseSnapshot(
    meta?: {
      vcsSync?: unknown;
      supabaseConfigured?: boolean;
      otaReleasesCount?: number;
      otaJobsCount?: number;
    },
    opts?: {
      table?: AdminDbTableKey;
      page?: number;
      pageSize?: number;
      q?: string;
      exportAll?: boolean;
    }
  ) {
    const systemsList = Object.values(this.db.scadaSystems ?? {});
    const totalHouses = systemsList.reduce(
      (sum, s) => sum + (s.destinationTank?.floorUsers?.length ?? 0),
      0
    );
    const activeAlarmsCount = (this.db.alarms ?? []).filter((a) => a.status === 'Active').length;
    const allUsers = (this.db.users ?? []).map((u) => ({
      id: u.id,
      username: u.username,
      operatorId: u.operatorId,
      email: u.email ?? normalizeEmailAddress(u.username) ?? '',
      phoneNumber: u.phoneNumber ?? '',
      userTier: u.userTier,
      role: u.role,
      facilityAccess: u.facilityAccess,
      assignedSystemId: u.assignedSystemId ?? null,
      assignedHouseId: u.assignedHouseId ?? null,
      passwordScheme: u.passwordHash.split('$').slice(0, 2).join('$') || 'legacy',
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    }));
    const allBlocks = systemsList.map((s) => {
      const pairedDev = (this.db.discoveredEsps ?? []).find((d) => d.pairedSystemId === s.systemId);
      return {
        id: s.systemId,
        blockCode: s.blockCode,
        name: s.systemName || s.blockCode,
        location: s.facilityName || '',
        ownerUserId: s.ownerUserId ?? null,
        operatingMode: s.operatingMode,
        pumpState: s.pumpState,
        tankLevelPct: Math.round(s.destinationTank?.levelPercent ?? 0),
        housesCount: s.destinationTank?.floorUsers?.length ?? 0,
        pairedPairingCode: pairedDev?.pairingCode ?? null,
        pairedDeviceId: pairedDev?.deviceId ?? null,
        eepromVersion: s.eepromSync?.configVersion ?? 1,
        lastUpdated: s.lastUpdated,
      };
    });
    const allDevices = this.db.discoveredEsps ?? [];
    const allAlarms = this.db.alarms ?? [];
    const allValveLogs = this.db.valveLogs ?? [];
    const allActivities = this.db.activities ?? [];

    const activeTable: AdminDbTableKey = opts?.table ?? 'users';
    const pageSize = Math.max(10, Math.min(200, Number(opts?.pageSize) || 50));
    const queryStr = (opts?.q ?? '').trim();
    const qLower = queryStr.toLowerCase();

    const paginateRows = <T,>(rows: T[], targetTable: AdminDbTableKey): { sliced: T[]; totalRows: number } => {
      if (opts?.exportAll) {
        return { sliced: rows, totalRows: rows.length };
      }
      if (activeTable !== targetTable) {
        return { sliced: rows.slice(0, 50), totalRows: rows.length };
      }
      const filtered = qLower
        ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(qLower))
        : rows;
      const totalPagesLocal = Math.max(1, Math.ceil(filtered.length / pageSize));
      const safePage = Math.max(1, Math.min(totalPagesLocal, Number(opts?.page) || 1));
      const start = (safePage - 1) * pageSize;
      return {
        sliced: filtered.slice(start, start + pageSize),
        totalRows: filtered.length,
      };
    };

    const pagedUsers = paginateRows(allUsers, 'users');
    const pagedBlocks = paginateRows(allBlocks, 'scada_systems');
    const pagedDevices = paginateRows(allDevices, 'esp_devices');
    const pagedAlarms = paginateRows(allAlarms, 'alarms');
    const pagedValveLogs = paginateRows(allValveLogs, 'valve_logs');
    const pagedActivities = paginateRows(allActivities, 'activities');

    const activeTotal =
      activeTable === 'users'
        ? pagedUsers.totalRows
        : activeTable === 'scada_systems'
          ? pagedBlocks.totalRows
          : activeTable === 'esp_devices'
            ? pagedDevices.totalRows
            : activeTable === 'alarms'
              ? pagedAlarms.totalRows
              : activeTable === 'valve_logs'
                ? pagedValveLogs.totalRows
                : pagedActivities.totalRows;

    const totalPages = Math.max(1, Math.ceil(activeTotal / pageSize));
    const safePage = Math.max(1, Math.min(totalPages, Number(opts?.page) || 1));

    const engineBase = this.isSqliteBacked() ? 'SQLite WAL' : 'JSON Repository';
    const storageEngine = meta?.supabaseConfigured
      ? `${engineBase} + Supabase + VCS Sync`
      : `${engineBase} + VCS Sync`;

    return {
      summary: {
        schemaVersion: this.db.schemaVersion,
        storageEngine,
        usersCount: allUsers.length,
        systemsCount: allBlocks.length,
        housesCount: totalHouses,
        devicesCount: allDevices.length,
        activeAlarmsCount,
        totalAlarmsCount: allAlarms.length,
        valveLogsCount: allValveLogs.length,
        activitiesCount: allActivities.length,
        otaReleasesCount: meta?.otaReleasesCount ?? 0,
        otaJobsCount: meta?.otaJobsCount ?? 0,
        vcsSync: meta?.vcsSync ?? null,
        supabaseConfigured: Boolean(meta?.supabaseConfigured),
      },
      pagination: {
        table: activeTable,
        page: safePage,
        pageSize,
        totalRows: activeTotal,
        totalPages,
        query: queryStr,
      },
      users: pagedUsers.sliced,
      blocks: pagedBlocks.sliced,
      devices: pagedDevices.sliced,
      alarms: pagedAlarms.sliced,
      valveLogs: pagedValveLogs.sliced,
      activities: pagedActivities.sliced,
    };
  }

  public adminUpdateUserRecord(
    userId: string,
    patch: {
      username?: string;
      operatorId?: string;
      email?: string;
      phoneNumber?: string;
      facilityAccess?: string;
      newPassword?: string;
    },
    actor: string
  ): { ok: true; userId: string } | { error: string; status: number } {
    const rec = this.db.users.find((u) => u.id === userId);
    if (!rec) return { error: `Account ${userId} not found.`, status: 404 };

    if (typeof patch.username === 'string') {
      const cleanName = patch.username.trim();
      if (cleanName.length < 2) {
        return { error: 'Username must be at least 2 characters.', status: 400 };
      }
      const dup = this.db.users.find(
        (u) => u.id !== rec.id && u.username.toLowerCase() === cleanName.toLowerCase() && u.userTier === rec.userTier
      );
      if (dup) {
        return { error: `Another account already uses "${cleanName}".`, status: 409 };
      }
      rec.username = cleanName;
      if (!rec.email) {
        const inferred = normalizeEmailAddress(cleanName);
        if (inferred) rec.email = inferred;
      }
    }

    if (typeof patch.operatorId === 'string' && patch.operatorId.trim()) {
      rec.operatorId = patch.operatorId.trim().slice(0, 48);
    }

    if (typeof patch.email === 'string') {
      const trimmedEmail = patch.email.trim();
      if (!trimmedEmail) {
        rec.email = undefined;
      } else {
        const normalized = normalizeEmailAddress(trimmedEmail);
        if (!normalized) {
          return { error: 'Enter a valid Gmail address.', status: 400 };
        }
        rec.email = normalized;
      }
    }

    if (typeof patch.facilityAccess === 'string' && patch.facilityAccess.trim()) {
      rec.facilityAccess = patch.facilityAccess.trim().slice(0, 64);
    }

    if (typeof patch.phoneNumber === 'string') {
      const trimmedPhone = patch.phoneNumber.trim();
      if (!trimmedPhone) {
        rec.phoneNumber = undefined;
      } else {
        const normalized = normalizeMobileNumber(trimmedPhone);
        if (!normalized) {
          return { error: 'Enter a valid 10 to 15 digit mobile number.', status: 400 };
        }
        rec.phoneNumber = normalized;
      }
    }

    if (typeof patch.newPassword === 'string' && patch.newPassword.length > 0) {
      if (patch.newPassword.length < 4) {
        return { error: 'New password must be at least 4 characters.', status: 400 };
      }
      rec.passwordHash = hashPassword(patch.newPassword);
    }

    this.invalidateUserIndexes();
    this.addActivity(actor, `Updated DB account "${rec.username}"`, rec.id, 'system', {
      visibility: 'COMPLEX',
    });
    this.persist();
    return { ok: true, userId: rec.id };
  }

  public adminDeleteUserRecord(
    userId: string,
    actorId: string,
    actor: string
  ): { ok: true } | { error: string; status: number } {
    if (userId === actorId) {
      return { error: 'You cannot delete the currently signed-in account.', status: 400 };
    }
    const idx = this.db.users.findIndex((u) => u.id === userId);
    if (idx < 0) return { error: `Account ${userId} not found.`, status: 404 };
    const [removed] = this.db.users.splice(idx, 1);
    this.invalidateUserIndexes();
    this.addActivity(actor, `Deleted DB account "${removed.username}"`, removed.id, 'system', {
      visibility: 'COMPLEX',
    });
    this.persist();
    return { ok: true };
  }

  public adminUpdateBlockRecord(
    systemId: string,
    patch: { name?: string; blockCode?: string; location?: string },
    actor: string
  ): { ok: true; systemId: string } | { error: string; status: number } {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return { error: `Block ${systemId} not found.`, status: 404 };
    if (typeof patch.name === 'string' && patch.name.trim()) {
      sys.systemName = patch.name.trim().slice(0, 64);
    }
    if (typeof patch.blockCode === 'string' && patch.blockCode.trim()) {
      sys.blockCode = patch.blockCode.trim().toUpperCase().slice(0, 24);
    }
    if (typeof patch.location === 'string' && patch.location.trim()) {
      sys.facilityName = patch.location.trim().slice(0, 64);
    }
    sys.lastUpdated = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    this.addActivity(actor, `Updated DB block ${sys.blockCode}`, sys.systemName, 'system', {
      systemId,
      visibility: 'COMPLEX',
    });
    this.persist();
    return { ok: true, systemId };
  }

  public adminRunDatabaseMaintenance(
    action: 'clearValveLogs' | 'resolveAllAlarms' | 'clearActivities',
    actor: string
  ): { ok: true; message: string } {
    if (action === 'clearValveLogs') {
      this.clearValveLogs();
      return { ok: true, message: 'Cleared all valve event logs.' };
    }
    if (action === 'resolveAllAlarms') {
      let count = 0;
      for (const alarm of this.db.alarms ?? []) {
        if (alarm.status === 'Active') {
          alarm.status = 'Resolved';
          count++;
        }
      }
      this.addActivity(actor, `Resolved ${count} active alert(s) from DB Console`, 'Database', 'system', {
        visibility: 'COMPLEX',
      });
      this.persist();
      return { ok: true, message: `Marked ${count} active alert(s) as Resolved.` };
    }
    this.db.activities = [];
    this.addActivity(actor, 'Cleared activity log history from DB Console', 'Database', 'system', {
      visibility: 'COMPLEX',
    });
    this.persist();
    return { ok: true, message: 'Cleared activity log history.' };
  }
}
