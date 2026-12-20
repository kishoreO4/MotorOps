import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from '../services/authService.js';
import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  ModConfig,
  NotificationItem,
  PersistedDatabase,
  ProjectItem,
  ReportItem,
  ScadaSystemSnapshot,
  StoredUserRecord,
  TelemetryTrendPoint,
  ValveEventLogEntry,
} from '../types.js';
import type { MotorOpsRepository } from './repository.js';

export const CURRENT_SCHEMA_VERSION = 6;

export function createDefaultModConfig(): ModConfig {
  return {
    disabledSections: {
      waterUsage: false,
      schedules: false,
      equipment: false,
      pairDevice: false,
      energy: false,
      analytics: false,
      alerts: false,
      reports: false,
    },
    hiddenOptions: {
      routerSetupBanner: false,
      configureToolbar: false,
      valveSnapshotLog: false,
      energySectionOnOps: false,
      trendChartOnOps: false,
      pumpTimingCard: false,
      manualMotorControls: false,
      houseQuotaActions: false,
    },
    espModules: {},
  };
}

export function createDefaultDatabase(): PersistedDatabase {
  const nowIso = new Date().toISOString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    authSecret: process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
    users: [
      {
        id: 'USR-1',
        username: '12345678',
        operatorId: 'Resident User',
        passwordHash: hashPassword(process.env.SEED_USER_PASSWORD || crypto.randomBytes(32).toString('hex')),
        role: 'Plant Operator',
        userTier: 'User',
        facilityAccess: 'MotorOps Workspace',
        createdAt: nowIso,
      },
      {
        id: 'USR-2',
        username: '12345678',
        operatorId: 'Complex Manager',
        passwordHash: hashPassword(process.env.SEED_ADMIN_PASSWORD || crypto.randomBytes(32).toString('hex')),
        role: 'SCADA Administrator',
        userTier: 'Admin',
        facilityAccess: 'MotorOps Workspace',
        createdAt: nowIso,
      },
    ],
    scadaSystems: {},
    valveLogs: [],
    alarms: [],
    reports: [],
    projects: [],
    activities: [],
    notifications: [],
    settings: {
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
    },
    modConfig: createDefaultModConfig(),
    discoveredEsps: [],
    trendHistory: [],
    blockTrends: {},
    passwordResetOtps: {},
  };
}

/** Migrate older store.json schema versions in-place without losing existing users or blocks. */
export function normalizeDatabase(raw: Partial<PersistedDatabase>): { db: PersistedDatabase; migrated: boolean } {
  const defaults = createDefaultDatabase();
  const hasCoreArrays =
    Array.isArray(raw.users) &&
    raw.users.length > 0 &&
    raw.scadaSystems &&
    typeof raw.scadaSystems === 'object';

  if (!hasCoreArrays) {
    return { db: defaults, migrated: true };
  }

  let cleanedLegacyEsp = false;
  const rawActivities = Array.isArray(raw.activities) ? raw.activities : [];
  const activities = rawActivities.map((act) => {
    const cleanAction = act.action.replace(/Paired private ESP(?:\s*\([^)]+\))?/gi, 'Paired personal controller').replace(/\bESP(?:32|8266)?\b/gi, 'controller');
    const cleanTarget = act.target.replace(/\bWIFI-[A-Z0-9]+\b/g, 'Controller').replace(/\bESP(?:32|8266)?\b/gi, 'Controller');
    if (cleanAction !== act.action || cleanTarget !== act.target) {
      cleanedLegacyEsp = true;
      return { ...act, action: cleanAction, target: cleanTarget };
    }
    return act;
  });

  const migrated = raw.schemaVersion !== CURRENT_SCHEMA_VERSION || cleanedLegacyEsp;
  const defaultMod = createDefaultModConfig();
  const db: PersistedDatabase = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    authSecret: raw.authSecret || defaults.authSecret,
    users: raw.users!,
    scadaSystems: raw.scadaSystems!,
    valveLogs: Array.isArray(raw.valveLogs) ? raw.valveLogs : [],
    alarms: Array.isArray(raw.alarms) ? raw.alarms : [],
    reports: Array.isArray(raw.reports) ? raw.reports : [],
    projects: Array.isArray(raw.projects) ? raw.projects : [],
    activities,
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    settings: { ...defaults.settings, ...(raw.settings ?? {}) },
    modConfig: {
      disabledSections: {
        ...defaultMod.disabledSections,
        ...(raw.modConfig?.disabledSections ?? {}),
      },
      hiddenOptions: {
        ...defaultMod.hiddenOptions,
        ...(raw.modConfig?.hiddenOptions ?? {}),
      },
      espModules: raw.modConfig?.espModules && typeof raw.modConfig.espModules === 'object'
        ? raw.modConfig.espModules
        : {},
    },
    discoveredEsps: Array.isArray(raw.discoveredEsps) ? raw.discoveredEsps : [],
    trendHistory: Array.isArray(raw.trendHistory) ? raw.trendHistory : [],
    blockTrends: raw.blockTrends && typeof raw.blockTrends === 'object' ? raw.blockTrends : {},
    passwordResetOtps:
      raw.passwordResetOtps && typeof raw.passwordResetOtps === 'object'
        ? raw.passwordResetOtps
        : {},
  };
  return { db, migrated };
}

export class JsonMotorOpsRepository implements MotorOpsRepository {
  private readonly storePath: string;
  private db: PersistedDatabase;

  constructor(storePath?: string) {
    this.storePath = storePath ?? path.resolve(process.cwd(), 'data', 'store.json');
    this.db = createDefaultDatabase();
  }

  private writeAtomic(data: PersistedDatabase): void {
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storePath);
  }

  public async init(): Promise<void> {
    if (!fs.existsSync(this.storePath)) {
      this.db = createDefaultDatabase();
      this.writeAtomic(this.db);
      return;
    }
    try {
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      const { db, migrated } = normalizeDatabase(parsed);
      this.db = db;
      if (migrated) {
        this.writeAtomic(this.db);
      }
    } catch {
      this.db = createDefaultDatabase();
      this.writeAtomic(this.db);
    }
  }

  public async close(): Promise<void> {
    this.writeAtomic(this.db);
  }

  public async getSnapshot(): Promise<PersistedDatabase> {
    return this.db;
  }

  public async saveSnapshot(db: PersistedDatabase): Promise<void> {
    this.db = db;
    this.writeAtomic(this.db);
  }

  public async getUserById(id: string): Promise<StoredUserRecord | null> {
    return this.db.users.find((u) => u.id === id) ?? null;
  }

  public async getUserByUsername(username: string): Promise<StoredUserRecord | null> {
    const clean = username.trim().toLowerCase();
    return (
      this.db.users.find(
        (u) => u.username.toLowerCase() === clean || u.operatorId.toLowerCase() === clean
      ) ?? null
    );
  }

  public async createUser(user: StoredUserRecord): Promise<void> {
    this.db.users.push(user);
    this.writeAtomic(this.db);
  }

  public async updateUserLastLogin(id: string, isoTimestamp: string): Promise<void> {
    const user = this.db.users.find((u) => u.id === id);
    if (user) {
      user.lastLoginAt = isoTimestamp;
      this.writeAtomic(this.db);
    }
  }

  public async getSystem(systemId: string): Promise<ScadaSystemSnapshot | null> {
    return this.db.scadaSystems[systemId] ?? null;
  }

  public async saveSystem(system: ScadaSystemSnapshot): Promise<void> {
    this.db.scadaSystems[system.systemId] = system;
    this.writeAtomic(this.db);
  }

  public async deleteSystem(systemId: string): Promise<boolean> {
    if (!this.db.scadaSystems[systemId]) return false;
    delete this.db.scadaSystems[systemId];
    delete this.db.blockTrends[systemId];
    this.writeAtomic(this.db);
    return true;
  }

  public async appendTelemetryPoint(systemId: string, point: TelemetryTrendPoint): Promise<void> {
    const existing = this.db.blockTrends[systemId] ?? [];
    this.db.blockTrends[systemId] = [...existing.slice(-239), point];
    this.db.trendHistory = this.db.blockTrends[systemId].slice(-15);
    this.writeAtomic(this.db);
  }

  public async listTelemetryPoints(systemId: string, limit = 50): Promise<TelemetryTrendPoint[]> {
    const list = this.db.blockTrends[systemId] ?? [];
    return limit > 0 ? list.slice(-limit) : list;
  }

  public async listValveLogs(limit = 100): Promise<ValveEventLogEntry[]> {
    return limit > 0 ? this.db.valveLogs.slice(0, limit) : this.db.valveLogs;
  }

  public async appendValveLog(entry: ValveEventLogEntry): Promise<void> {
    this.db.valveLogs = [entry, ...this.db.valveLogs.slice(0, 199)];
    this.writeAtomic(this.db);
  }

  public async clearValveLogs(): Promise<void> {
    this.db.valveLogs = [];
    this.writeAtomic(this.db);
  }

  public async listAlarms(limit = 50): Promise<AlarmItem[]> {
    return limit > 0 ? this.db.alarms.slice(0, limit) : this.db.alarms;
  }

  public async saveAlarm(alarm: AlarmItem): Promise<void> {
    const idx = this.db.alarms.findIndex((a) => a.id === alarm.id);
    if (idx >= 0) {
      this.db.alarms[idx] = alarm;
    } else {
      this.db.alarms = [alarm, ...this.db.alarms.slice(0, 99)];
    }
    this.writeAtomic(this.db);
  }

  public async listReports(limit = 50): Promise<ReportItem[]> {
    return limit > 0 ? this.db.reports.slice(0, limit) : this.db.reports;
  }

  public async saveReport(report: ReportItem): Promise<void> {
    this.db.reports = [report, ...this.db.reports.slice(0, 99)];
    this.writeAtomic(this.db);
  }

  public async createProject(project: ProjectItem): Promise<void> {
    this.db.projects = [project, ...this.db.projects];
    this.writeAtomic(this.db);
  }

  public async appendActivity(activity: ActivityItem): Promise<void> {
    this.db.activities = [activity, ...this.db.activities.slice(0, 49)];
    this.writeAtomic(this.db);
  }

  public async appendNotification(notification: NotificationItem): Promise<void> {
    this.db.notifications = [notification, ...this.db.notifications.slice(0, 49)];
    this.writeAtomic(this.db);
  }

  public async markAllNotificationsRead(): Promise<void> {
    this.db.notifications = this.db.notifications.map((n) => ({ ...n, read: true }));
    this.writeAtomic(this.db);
  }

  public async updateSettings(settings: AppSettings): Promise<void> {
    this.db.settings = settings;
    this.writeAtomic(this.db);
  }
}
