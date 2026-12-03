import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from '../services/authService.js';
import {
  createDefaultDatabase,
  createDefaultModConfig,
  JsonMotorOpsRepository,
} from '../db/jsonRepository.js';
import type { MotorOpsRepository } from '../db/repository.js';
import type {
  ActivityItem,
  AlarmCategory,
  AlarmItem,
  AlarmSeverity,
  AppSettings,
  AuthUser,
  AutoControlConfig,
  DiscoveredEspDevice,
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
  PersistedDatabase,
  PinAssignment,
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

function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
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

/** Match firmware `calculateWaterLevelPercent` from calibration_code.ino. */
export function calculateWaterLevelPercent(curM: number, level1: number, level2: number): number {
  const dEmpty = Math.max(level1, level2);
  const dFull = Math.min(level1, level2);
  const totalSpan = dEmpty - dFull;
  if (totalSpan <= 0.01) return 0;
  const pct = ((dEmpty - curM) / totalSpan) * 100;
  return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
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
      wlcSubMode: 'ULTRASONIC',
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
  public pendingCommands: HardwareCommand[] = [];
  private readonly hardwareTimeoutMs: number;
  private readonly repo: MotorOpsRepository;

  constructor(repo?: MotorOpsRepository, hardwareTimeoutMs = 15000) {
    this.repo = repo ?? new JsonMotorOpsRepository();
    this.db = createDefaultDatabase();
    this.hardwareTimeoutMs = hardwareTimeoutMs;
  }

  public async init(): Promise<void> {
    await this.repo.init();
    this.db = await this.repo.getSnapshot();
  }

  public async close(): Promise<void> {
    await this.repo.saveSnapshot(this.db);
    await this.repo.close();
  }

  public persist(): void {
    void this.repo.saveSnapshot(this.db).catch((err) => {
      console.error('[StateStore] Persist failed:', err);
    });
  }

  public async flush(): Promise<void> {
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
      avatarUrl: rec.avatarUrl,
    };
  }

  public registerUser(params: {
    username: string;
    password: string;
    userTier?: 'Admin' | 'User';
    assignedSystemId?: string;
    assignedHouseId?: string;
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
    const sys = params.assignedSystemId ? this.db.scadaSystems[params.assignedSystemId] : undefined;
    const house =
      sys && params.assignedHouseId
        ? sys.destinationTank.floorUsers.find((h) => h.id === params.assignedHouseId)
        : undefined;
    const nowIso = new Date().toISOString();
    const record: StoredUserRecord = {
      id: nextId('USR'),
      username: cleanUsername,
      operatorId: cleanUsername,
      passwordHash: hashPassword(params.password),
      role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
      userTier: tier,
      facilityAccess: sys ? `${sys.blockCode} Block${house ? ` · ${house.userName}` : ''}` : 'MotorOps Workspace',
      assignedSystemId: sys?.systemId,
      assignedHouseId: house?.id,
      createdAt: nowIso,
      lastLoginAt: nowIso,
    };
    this.db.users.push(record);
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
    patch: { username?: string; avatarUrl?: string | null }
  ): { user: StoredUserRecord } | { error: string; status: number } {
    const user = this.db.users.find((u) => u.id === userId);
    if (!user) return { error: 'User not found.', status: 404 };

    if (typeof patch.username === 'string') {
      const cleanName = patch.username.trim();
      if (cleanName.length < 2 || cleanName.length > 48) {
        return { error: 'Display name must be between 2 and 48 characters.', status: 400 };
      }
      const conflict = this.db.users.find(
        (u) => u.id !== userId && u.username.toLowerCase() === cleanName.toLowerCase()
      );
      if (conflict) {
        return { error: `Name "${cleanName}" is already taken by another account.`, status: 409 };
      }
      user.username = cleanName;
      user.operatorId = cleanName;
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
    category: ActivityItem['category'],
    meta?: {
      systemId?: string;
      houseId?: string;
      visibility?: ActivityItem['visibility'];
    }
  ): ActivityItem {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const entry: ActivityItem = {
      id: nextId('ACT'),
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
    this.db.activities = [entry, ...this.db.activities.slice(0, 99)];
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
    this.db.alarms = [alarm, ...this.db.alarms.slice(0, 99)];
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

  public resolveAlarm(id: string, operatorId: string): AlarmItem | null {
    const alarm = this.db.alarms.find((a) => a.id === id);
    if (!alarm) return null;
    alarm.status = 'Resolved';
    alarm.acknowledgedBy = alarm.acknowledgedBy ?? operatorId;
    this.addActivity(operatorId, 'Resolved alarm', id, 'alarm');
    this.persist();
    return alarm;
  }

  public createProject(
    body: Omit<ProjectItem, 'id' | 'lastUpdated' | 'createdAt'>,
    operatorId: string
  ): ProjectItem {
    const next: ProjectItem = {
      name: body.name,
      location: body.location,
      status: body.status,
      associatedEquipment: body.associatedEquipment ?? [],
      owner: body.owner,
      summary: body.summary,
      id: nextId('PRJ'),
      createdAt: new Date().toISOString(),
      lastUpdated: 'Just now',
    };
    this.db.projects = [next, ...this.db.projects];
    this.addActivity(operatorId, 'Created project', next.name, 'project');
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

  public getEspConfigBundle(systemId: string): Record<string, unknown> | null {
    const sys = this.db.scadaSystems[systemId];
    if (!sys) return null;
    const protection = sys.hardware?.protection ?? defaultProtectionConfig();
    const { module, device } = this.getLinkedModModuleForSystem(systemId);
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
      // Firmware hardware parameters from calibration_code.ino / prejesh.ino
      wlcSubMode: sys.autoControl.wlcSubMode ?? sys.hardware?.wlcSubMode ?? 'ULTRASONIC',
      floatStartLevelM: sys.autoControl.floatStartLevelM ?? 0.3,
      floatEndLevelM: sys.autoControl.floatEndLevelM ?? 1.2,
      ultraStartLevelM: sys.autoControl.ultraStartLevelM ?? 0.3,
      ultraEndLevelM: sys.autoControl.ultraEndLevelM ?? 1.2,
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
      pinAssignments: device?.pinAssignments ?? [],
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
      sourceCapacityLiters?: number;
      destCapacityLiters?: number;
    },
    operatorId: string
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

    const system = createEmptyBlockSystem({
      systemId,
      blockName: cleanName,
      controllerTag: params.controllerTag,
      sourceCapacityLiters: params.sourceCapacityLiters,
      destCapacityLiters: params.destCapacityLiters,
    });
    this.db.scadaSystems[systemId] = system;
    this.db.blockTrends[systemId] = [];
    if (!this.db.settings.defaultFacilityId) {
      this.db.settings.defaultFacilityId = systemId;
    }
    this.addActivity(operatorId, 'Added block', cleanName, 'system', {
      systemId,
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

    this.checkAdminOverride(sys, 'pumpControl', `Motor/Pump Drive (${nextState})`, operatorId, userTier);

    const valvesOpen =
      sys.suctionValveState === 'OPEN' && sys.dischargeValveState === 'OPEN';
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
    const sysId = pkt.systemId ?? Object.keys(this.db.scadaSystems)[0] ?? '';
    const prev = sysId ? this.db.scadaSystems[sysId] : undefined;
    if (!prev) return null;

    const prevSeenAt = this.lastHardwareSeenAt[sysId];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.lastHardwareSeenAt[sysId] = nowMs;
    const elapsedSec = prevSeenAt ? Math.min(30, Math.max(0.5, (nowMs - prevSeenAt) / 1000)) : 2;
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

    const tripReasons: string[] = [];
    if (vHigh) tripReasons.push(`High Voltage (${voltage}V > ${protection.voltageUpper}V)`);
    if (vLow) tripReasons.push(`Low Voltage (${voltage}V < ${protection.voltageLower}V)`);
    if (iHigh) tripReasons.push(`High Current (${current}A > ${protection.currentUpper}A)`);
    if (iLow) tripReasons.push(`Low Current (${current}A < ${protection.currentLower}A)`);
    const tripReason = tripReasons.length > 0 ? tripReasons.join(', ') : undefined;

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
    }

    const motor1On = pkt.motor1On ?? pkt.motorRunning ?? prevHw.motorRelays.motor1On;
    const motor2On = pkt.motor2On ?? prevHw.motorRelays.motor2On;
    const motor3On = pkt.motor3On ?? prevHw.motorRelays.motor3On;
    const anyRelayOn = hwStatus === 'NORMAL' && (pkt.motorRunning ?? (motor1On || motor2On || motor3On));
    const nextPumpState: PumpRunState = anyRelayOn ? 'RUNNING' : 'STOPPED';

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
    if (Array.isArray(pkt.houseFlows) && pkt.houseFlows.length > 0) {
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

    const updated: ScadaSystemSnapshot = {
      ...prev,
      controllerTag: pkt.deviceId || prev.controllerTag,
      controllerHealth:
        hwStatus === 'TRIP'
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
      operatingMode: pkt.operatingMode ?? prev.operatingMode,
      autoControl: {
        ...prev.autoControl,
        timingMode: pkt.timingMode ?? prev.autoControl.timingMode,
        wlcSubMode: pkt.wlcSubMode ?? prev.autoControl.wlcSubMode,
      },
      hardware: {
        status: hwStatus,
        tripFlags: { vHigh, vLow, iHigh, iLow },
        tripReason,
        motorRelays: { motor1On, motor2On, motor3On },
        wlcSubMode: pkt.wlcSubMode ?? prevHw.wlcSubMode,
        ultrasonicDistanceCm:
          typeof pkt.ultrasonicDistanceCm === 'number'
            ? Number(pkt.ultrasonicDistanceCm.toFixed(1))
            : prevHw.ultrasonicDistanceCm,
        rtcOk: pkt.rtcOk ?? prevHw.rtcOk,
        protection,
        lastHeartbeatAt: nowIso,
      },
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
            : (computedDestFromUltra ?? prev.destinationTank.levelPercent),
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
      flowRateLpm: updated.irlRelayState === 'ON' ? 137.5 : 0,
      consumptionLpm: Number(totalHouseFlow.toFixed(1)),
    };
    const existing = this.db.blockTrends[sysId] ?? [];
    this.db.blockTrends[sysId] = [...existing.slice(-239), point];
    this.db.trendHistory = this.db.blockTrends[sysId].slice(-15);
    this.persist();
    return updated;
  }

  public getBlocksDirectory(): Array<{
    systemId: string;
    blockCode: string;
    houses: Array<{ id: string; userName: string; unitLabel: string; floorLabel: string }>;
  }> {
    return Object.values(this.db.scadaSystems).map((sys) => ({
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
    blockDirectory: ReturnType<StateStore['getBlocksDirectory']>;
  } {
    const blockDirectory = this.getBlocksDirectory();
    const modConfig = this.getModConfig();
    if (user.userTier === 'Admin') {
      return {
        scadaSystems: this.db.scadaSystems,
        trendHistory: this.db.trendHistory,
        blockTrends: this.db.blockTrends,
        valveLogs: this.listValveLogs(100),
        alarms: this.listAlarms(50),
        reports: this.listReports(50),
        projects: this.db.projects,
        activities: this.db.activities,
        notifications: this.db.notifications,
        settings: this.db.settings,
        modConfig,
        blockDirectory,
      };
    }

    const assignedSysId = user.assignedSystemId;
    const assignedHouseId = user.assignedHouseId;
    const assignedSys = assignedSysId ? this.db.scadaSystems[assignedSysId] : undefined;
    const scadaSystems = assignedSys && assignedSysId ? { [assignedSysId]: assignedSys } : {};
    const sysTrends = assignedSysId ? (this.db.blockTrends[assignedSysId] ?? []) : [];
    const blockTrends = assignedSysId ? { [assignedSysId]: sysTrends } : {};

    return {
      scadaSystems,
      trendHistory: sysTrends.slice(-15),
      blockTrends,
      valveLogs: assignedSysId
        ? this.db.valveLogs.filter((l) => l.systemId === assignedSysId).slice(0, 100)
        : [],
      alarms: assignedSysId
        ? this.db.alarms.filter((a) => a.systemId === assignedSysId).slice(0, 50)
        : [],
      reports: assignedSysId
        ? this.db.reports.filter((r) => r.blockId === assignedSysId).slice(0, 50)
        : [],
      projects: this.db.projects,
      activities: this.db.activities.filter((act) => {
        if (act.visibility === 'PRIVATE') {
          return (
            (assignedHouseId && act.houseId === assignedHouseId) || act.actor === user.operatorId
          );
        }
        if (assignedSysId && act.systemId) {
          return act.systemId === assignedSysId;
        }
        return act.actor === user.operatorId;
      }),
      notifications: this.db.notifications,
      settings: this.db.settings,
      modConfig,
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

  public announceEspDevice(params: {
    deviceId: string;
    pairingCode?: string;
    ipAddress?: string;
    macAddress?: string;
    mdnsHost?: string;
    connectionMode?: 'AP' | 'STA';
    firmwareVersion?: string;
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
      pairingCode: existingIdx >= 0 ? list[existingIdx].pairingCode : derivedCode,
      macAddress: params.macAddress ?? list[existingIdx]?.macAddress,
      mdnsHost: params.mdnsHost ?? list[existingIdx]?.mdnsHost,
      connectionMode: params.connectionMode ?? list[existingIdx]?.connectionMode ?? 'STA',
      ipAddress: params.ipAddress ?? list[existingIdx]?.ipAddress,
      firmwareVersion: params.firmwareVersion ?? list[existingIdx]?.firmwareVersion ?? 'ESP8266-1.0',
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
    if (user.userTier === 'Admin') return list;
    return list.filter(
      (d) =>
        !d.ownerUserId ||
        d.ownerUserId === user.id ||
        (user.assignedHouseId && d.pairedHouseId === user.assignedHouseId)
    );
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

    if (device.ownerUserId && device.ownerUserId !== user.id && user.userTier !== 'Admin') {
      return { error: 'This controller is already paired to another user.', status: 403 };
    }

    const targetSystemId =
      user.userTier === 'Admin'
        ? params.systemId || user.assignedSystemId
        : user.assignedSystemId;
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
  ): { device: DiscoveredEspDevice; command?: HardwareCommand } | { error: string; status: number } {
    const code = pairingCode.trim().toUpperCase();
    const device = (this.db.discoveredEsps ?? []).find(
      (d) => d.pairingCode.toUpperCase() === code || d.deviceId.toUpperCase() === code
    );
    if (!device) return { error: 'Device not found.', status: 404 };
    if (device.ownerUserId && device.ownerUserId !== user.id && user.userTier !== 'Admin') {
      return { error: 'Only the device owner or Admin can change pin functions.', status: 403 };
    }
    device.pinAssignments = pinAssignments;
    let queuedCommand: HardwareCommand | undefined;
    if (device.pairedSystemId) {
      queuedCommand = this.queueHardwareCommand(device.pairedSystemId, 'PIN_ASSIGNMENT', {
        deviceId: device.deviceId,
        pairingCode: device.pairingCode,
        macAddress: device.macAddress,
        pinAssignments,
      });
    }
    this.addActivity(
      user.operatorId,
      `Assigned controller pins (${device.pairingCode})`,
      `${pinAssignments.map((p) => `${p.pin}:${p.role}`).join(', ') || 'Default'}`,
      'operation',
      {
        systemId: device.pairedSystemId,
        houseId: device.pairedHouseId,
        visibility: device.scope === 'HOUSE' ? 'PRIVATE' : 'BLOCK',
      }
    );
    this.persist();
    return { device, command: queuedCommand };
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
      macAddress: input.macAddress?.trim() || prevMod?.macAddress,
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
      device = {
        pairingCode: cleanId,
        deviceId: nextModule.name,
        macAddress: nextModule.macAddress,
        ipAddress: nextModule.ipAddress,
        firmwareVersion: nextModule.boardType,
        lastSeenAt: new Date().toISOString(),
        pairedSystemId: nextModule.systemId,
        scope: 'BLOCK',
        pinAssignments: input.pinAssignments ?? [
          { pin: 'GPIO14 (D5)', role: 'MOTOR_1_RELAY', enabled: true, activeLow: false },
          { pin: 'GPIO27', role: 'ULTRASONIC_TRIG', enabled: true, activeLow: false },
          { pin: 'GPIO26', role: 'ULTRASONIC_ECHO', enabled: true, activeLow: false },
        ],
      };
      list.unshift(device);
    } else {
      device.deviceId = nextModule.name;
      device.macAddress = nextModule.macAddress ?? device.macAddress;
      device.ipAddress = nextModule.ipAddress ?? device.ipAddress;
      device.firmwareVersion = nextModule.boardType;
      device.pairedSystemId = nextModule.systemId;
      device.lastSeenAt = new Date().toISOString();
      if (input.pinAssignments) {
        device.pinAssignments = input.pinAssignments;
      }
    }
    this.db.discoveredEsps = list.slice(0, 64);

    const commands: Array<{ systemId: string; command: HardwareCommand }> = [];
    if (nextModule.systemId && this.db.scadaSystems[nextModule.systemId]) {
      const sys = this.db.scadaSystems[nextModule.systemId];
      this.db.scadaSystems[nextModule.systemId] = {
        ...sys,
        controllerTag: device.deviceId,
        pumpState: nextModule.enabled ? sys.pumpState : 'STOPPED',
        motorState: nextModule.enabled ? sys.motorState : 'IDLE',
        irlRelayState: nextModule.enabled ? sys.irlRelayState : 'OFF',
        controllerHealth: nextModule.enabled ? sys.controllerHealth : 'Disabled by Admin Mod',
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
}
