import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  DiscoveredEspDevice,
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
import {
  CURRENT_SCHEMA_VERSION,
  createDefaultDatabase,
  createDefaultModConfig,
  normalizeDatabase,
} from './jsonRepository.js';
import type { MotorOpsRepository } from './repository.js';

export type AdminDbTableKey =
  | 'users'
  | 'scada_systems'
  | 'esp_devices'
  | 'alarms'
  | 'valve_logs'
  | 'activities';

/**
 * High-concurrency SQLite WAL persistence backend powered by Node's built-in `node:sqlite`.
 * Replaces full-file `store.json` rewrites with indexed relational tables and differential row writes
 * so the system scales cleanly across thousands of users, SCADA blocks, and history logs.
 */
export class SqliteMotorOpsRepository implements MotorOpsRepository {
  private readonly dbPath: string;
  private readonly legacyJsonPath: string;
  private conn: DatabaseSync | null = null;
  private dbCache: PersistedDatabase = createDefaultDatabase();

  // Per-row serialization caches keep saveSnapshot() O(changed rows) instead of O(total users)
  private cachedUsers = new Map<string, string>();
  private cachedSystems = new Map<string, string>();
  private cachedEsps = new Map<string, string>();
  private cachedMeta = new Map<string, string>();
  private cachedBlockTrends = new Map<string, string>();
  private cachedAlarmsSig = '';
  private cachedValveLogsSig = '';
  private cachedReportsSig = '';
  private cachedProjectsSig = '';
  private cachedActivitiesSig = '';
  private cachedNotificationsSig = '';

  constructor(dbPath?: string, legacyJsonPath?: string) {
    this.dbPath = dbPath ?? path.resolve(process.cwd(), 'data', 'motorops.db');
    this.legacyJsonPath =
      legacyJsonPath ?? path.join(path.dirname(this.dbPath), 'store.json');
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  private requireConn(): DatabaseSync {
    if (!this.conn) {
      throw new Error('SqliteMotorOpsRepository not initialized. Call init() first.');
    }
    return this.conn;
  }

  private createSchema(conn: DatabaseSync): void {
    conn.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;

      CREATE TABLE IF NOT EXISTS kv_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        operator_id TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        user_tier TEXT NOT NULL,
        facility_access TEXT NOT NULL,
        assigned_system_id TEXT,
        assigned_house_id TEXT,
        email TEXT,
        phone_number TEXT,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        last_login_at TEXT,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_users_username_tier ON users(lower(username), user_tier);
      CREATE INDEX IF NOT EXISTS idx_users_operator ON users(lower(operator_id));
      CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone_number);

      CREATE TABLE IF NOT EXISTS scada_systems (
        system_id TEXT PRIMARY KEY,
        block_code TEXT NOT NULL,
        owner_user_id TEXT,
        last_updated TEXT,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_scada_owner ON scada_systems(owner_user_id);

      CREATE TABLE IF NOT EXISTS esp_devices (
        pairing_code TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        paired_system_id TEXT,
        last_seen_at TEXT,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_esp_device_id ON esp_devices(upper(device_id));

      CREATE TABLE IF NOT EXISTS valve_logs (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_valve_logs_order ON valve_logs(sort_order ASC);

      CREATE TABLE IF NOT EXISTS alarms (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alarms_order ON alarms(sort_order ASC);
      CREATE INDEX IF NOT EXISTS idx_alarms_status ON alarms(status);

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reports_order ON reports(sort_order ASC);

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_activities_order ON activities(sort_order ASC);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telemetry_points (
        system_id TEXT PRIMARY KEY,
        points_json TEXT NOT NULL
      );
    `);

    const userCols = conn.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
    if (!userCols.some((c) => c.name === 'email')) {
      conn.exec('ALTER TABLE users ADD COLUMN email TEXT;');
    }
    conn.exec('CREATE INDEX IF NOT EXISTS idx_users_email ON users(lower(email));');
  }

  public async init(): Promise<void> {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.conn = new DatabaseSync(this.dbPath);
    this.createSchema(this.conn);

    const hasMeta = this.conn
      .prepare('SELECT 1 AS ok FROM kv_meta LIMIT 1')
      .get() as { ok?: number } | undefined;

    if (!hasMeta?.ok) {
      let initialDb = createDefaultDatabase();
      if (fs.existsSync(this.legacyJsonPath)) {
        try {
          const raw = fs.readFileSync(this.legacyJsonPath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
          initialDb = normalizeDatabase(parsed).db;
          console.log(
            `[MotorOps SQLite] Migrated ${initialDb.users.length} users and ${Object.keys(initialDb.scadaSystems).length} blocks from store.json into motorops.db`
          );
        } catch (err) {
          console.warn(
            '[MotorOps SQLite] Legacy store.json parse failed; seeding defaults:',
            err instanceof Error ? err.message : err
          );
        }
      }
      await this.saveSnapshot(initialDb);
      return;
    }

    this.dbCache = this.loadFromSqlite(this.conn);
    this.warmCachesFromDb(this.dbCache);
  }

  private loadFromSqlite(conn: DatabaseSync): PersistedDatabase {
    const metaMap = new Map<string, string>();
    const metaRows = conn
      .prepare('SELECT key, value_json FROM kv_meta')
      .all() as Array<{ key: string; value_json: string }>;
    for (const row of metaRows) {
      metaMap.set(row.key, row.value_json);
    }

    const parseMeta = <T>(key: string, fallback: T): T => {
      const raw = metaMap.get(key);
      if (!raw) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };

    const defaults = createDefaultDatabase();
    const defaultMod = createDefaultModConfig();

    const userRows = conn
      .prepare('SELECT data_json FROM users ORDER BY rowid ASC')
      .all() as Array<{ data_json: string }>;
    const users = userRows.map((r) => JSON.parse(r.data_json) as StoredUserRecord);

    const sysRows = conn
      .prepare('SELECT system_id, data_json FROM scada_systems')
      .all() as Array<{ system_id: string; data_json: string }>;
    const scadaSystems: Record<string, ScadaSystemSnapshot> = {};
    for (const r of sysRows) {
      scadaSystems[r.system_id] = JSON.parse(r.data_json) as ScadaSystemSnapshot;
    }

    const espRows = conn
      .prepare('SELECT data_json FROM esp_devices ORDER BY rowid ASC')
      .all() as Array<{ data_json: string }>;
    const discoveredEsps = espRows.map((r) => JSON.parse(r.data_json) as DiscoveredEspDevice);

    const readOrderedList = <T>(table: string): T[] => {
      const rows = conn
        .prepare(`SELECT data_json FROM ${table} ORDER BY sort_order ASC`)
        .all() as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as T);
    };

    const blockTrendsRows = conn
      .prepare('SELECT system_id, points_json FROM telemetry_points')
      .all() as Array<{ system_id: string; points_json: string }>;
    const blockTrends: Record<string, TelemetryTrendPoint[]> = {};
    for (const r of blockTrendsRows) {
      blockTrends[r.system_id] = JSON.parse(r.points_json) as TelemetryTrendPoint[];
    }

    const rawPartial: Partial<PersistedDatabase> = {
      schemaVersion: parseMeta<number>('schemaVersion', CURRENT_SCHEMA_VERSION),
      authSecret: parseMeta<string>('authSecret', defaults.authSecret),
      users: users.length > 0 ? users : defaults.users,
      scadaSystems,
      valveLogs: readOrderedList<ValveEventLogEntry>('valve_logs'),
      alarms: readOrderedList<AlarmItem>('alarms'),
      reports: readOrderedList<ReportItem>('reports'),
      projects: readOrderedList<ProjectItem>('projects'),
      activities: readOrderedList<ActivityItem>('activities'),
      notifications: readOrderedList<NotificationItem>('notifications'),
      settings: parseMeta<AppSettings>('settings', defaults.settings),
      modConfig: parseMeta<ModConfig>('modConfig', defaultMod),
      discoveredEsps,
      trendHistory: parseMeta<TelemetryTrendPoint[]>('trendHistory', []),
      blockTrends,
      passwordResetOtps: parseMeta<Record<string, NonNullable<PersistedDatabase['passwordResetOtps']>[string]>>(
        'passwordResetOtps',
        {}
      ),
    };

    return normalizeDatabase(rawPartial).db;
  }

  private warmCachesFromDb(db: PersistedDatabase): void {
    this.cachedUsers.clear();
    for (const u of db.users) {
      this.cachedUsers.set(u.id, JSON.stringify(u));
    }
    this.cachedSystems.clear();
    for (const [id, sys] of Object.entries(db.scadaSystems)) {
      this.cachedSystems.set(id, JSON.stringify(sys));
    }
    this.cachedEsps.clear();
    for (const dev of db.discoveredEsps ?? []) {
      this.cachedEsps.set(dev.pairingCode, JSON.stringify(dev));
    }
    this.cachedBlockTrends.clear();
    for (const [sysId, pts] of Object.entries(db.blockTrends ?? {})) {
      this.cachedBlockTrends.set(sysId, JSON.stringify(pts));
    }
    this.cachedMeta.set('schemaVersion', JSON.stringify(db.schemaVersion));
    this.cachedMeta.set('authSecret', JSON.stringify(db.authSecret));
    this.cachedMeta.set('settings', JSON.stringify(db.settings));
    this.cachedMeta.set('modConfig', JSON.stringify(db.modConfig));
    this.cachedMeta.set('trendHistory', JSON.stringify(db.trendHistory));
    this.cachedMeta.set('passwordResetOtps', JSON.stringify(db.passwordResetOtps ?? {}));
    this.cachedAlarmsSig = JSON.stringify(db.alarms);
    this.cachedValveLogsSig = JSON.stringify(db.valveLogs);
    this.cachedReportsSig = JSON.stringify(db.reports);
    this.cachedProjectsSig = JSON.stringify(db.projects);
    this.cachedActivitiesSig = JSON.stringify(db.activities);
    this.cachedNotificationsSig = JSON.stringify(db.notifications);
  }

  public async close(): Promise<void> {
    if (!this.conn) return;
    try {
      await this.saveSnapshot(this.dbCache);
      this.conn.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      this.conn.close();
    } finally {
      this.conn = null;
    }
  }

  public async getSnapshot(): Promise<PersistedDatabase> {
    return this.dbCache;
  }

  public async saveSnapshot(db: PersistedDatabase): Promise<void> {
    const conn = this.requireConn();
    this.dbCache = db;

    const metaEntries: Array<[string, string]> = [
      ['schemaVersion', JSON.stringify(db.schemaVersion)],
      ['authSecret', JSON.stringify(db.authSecret)],
      ['settings', JSON.stringify(db.settings)],
      ['modConfig', JSON.stringify(db.modConfig)],
      ['trendHistory', JSON.stringify(db.trendHistory)],
      ['passwordResetOtps', JSON.stringify(db.passwordResetOtps ?? {})],
    ];

    const alarmsSig = JSON.stringify(db.alarms);
    const valveLogsSig = JSON.stringify(db.valveLogs);
    const reportsSig = JSON.stringify(db.reports);
    const projectsSig = JSON.stringify(db.projects);
    const activitiesSig = JSON.stringify(db.activities);
    const notificationsSig = JSON.stringify(db.notifications);

    conn.exec('BEGIN IMMEDIATE');
    try {
      const upsertMeta = conn.prepare(
        'INSERT INTO kv_meta (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
      );
      for (const [k, v] of metaEntries) {
        if (this.cachedMeta.get(k) !== v) {
          upsertMeta.run(k, v);
          this.cachedMeta.set(k, v);
        }
      }

      // Differential Users sync
      const upsertUser = conn.prepare(`
        INSERT INTO users (
          id, username, operator_id, password_hash, role, user_tier, facility_access,
          assigned_system_id, assigned_house_id, email, phone_number, avatar_url, created_at, last_login_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          username = excluded.username,
          operator_id = excluded.operator_id,
          password_hash = excluded.password_hash,
          role = excluded.role,
          user_tier = excluded.user_tier,
          facility_access = excluded.facility_access,
          assigned_system_id = excluded.assigned_system_id,
          assigned_house_id = excluded.assigned_house_id,
          email = excluded.email,
          phone_number = excluded.phone_number,
          avatar_url = excluded.avatar_url,
          created_at = excluded.created_at,
          last_login_at = excluded.last_login_at,
          data_json = excluded.data_json
      `);
      const nextUserIds = new Set<string>();
      for (const u of db.users) {
        nextUserIds.add(u.id);
        const serialized = JSON.stringify(u);
        if (this.cachedUsers.get(u.id) !== serialized) {
          upsertUser.run(
            u.id,
            u.username,
            u.operatorId,
            u.passwordHash,
            u.role,
            u.userTier,
            u.facilityAccess,
            u.assignedSystemId ?? null,
            u.assignedHouseId ?? null,
            u.email ?? null,
            u.phoneNumber ?? null,
            u.avatarUrl ?? null,
            u.createdAt,
            u.lastLoginAt ?? null,
            serialized
          );
          this.cachedUsers.set(u.id, serialized);
        }
      }
      if (this.cachedUsers.size > nextUserIds.size) {
        const delUser = conn.prepare('DELETE FROM users WHERE id = ?');
        for (const oldId of Array.from(this.cachedUsers.keys())) {
          if (!nextUserIds.has(oldId)) {
            delUser.run(oldId);
            this.cachedUsers.delete(oldId);
          }
        }
      }

      // Differential SCADA systems sync
      const upsertSys = conn.prepare(`
        INSERT INTO scada_systems (system_id, block_code, owner_user_id, last_updated, data_json)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(system_id) DO UPDATE SET
          block_code = excluded.block_code,
          owner_user_id = excluded.owner_user_id,
          last_updated = excluded.last_updated,
          data_json = excluded.data_json
      `);
      const nextSysIds = new Set<string>();
      for (const [sysId, sys] of Object.entries(db.scadaSystems)) {
        nextSysIds.add(sysId);
        const serialized = JSON.stringify(sys);
        if (this.cachedSystems.get(sysId) !== serialized) {
          upsertSys.run(
            sysId,
            sys.blockCode,
            sys.ownerUserId ?? null,
            sys.lastUpdated ?? null,
            serialized
          );
          this.cachedSystems.set(sysId, serialized);
        }
      }
      if (this.cachedSystems.size > nextSysIds.size) {
        const delSys = conn.prepare('DELETE FROM scada_systems WHERE system_id = ?');
        for (const oldId of Array.from(this.cachedSystems.keys())) {
          if (!nextSysIds.has(oldId)) {
            delSys.run(oldId);
            this.cachedSystems.delete(oldId);
          }
        }
      }

      // Differential Discovered ESPs sync
      const upsertEsp = conn.prepare(`
        INSERT INTO esp_devices (pairing_code, device_id, paired_system_id, last_seen_at, data_json)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(pairing_code) DO UPDATE SET
          device_id = excluded.device_id,
          paired_system_id = excluded.paired_system_id,
          last_seen_at = excluded.last_seen_at,
          data_json = excluded.data_json
      `);
      const nextEspKeys = new Set<string>();
      for (const dev of db.discoveredEsps ?? []) {
        nextEspKeys.add(dev.pairingCode);
        const serialized = JSON.stringify(dev);
        if (this.cachedEsps.get(dev.pairingCode) !== serialized) {
          upsertEsp.run(
            dev.pairingCode,
            dev.deviceId,
            dev.pairedSystemId ?? null,
            dev.lastSeenAt ?? null,
            serialized
          );
          this.cachedEsps.set(dev.pairingCode, serialized);
        }
      }
      if (this.cachedEsps.size > nextEspKeys.size) {
        const delEsp = conn.prepare('DELETE FROM esp_devices WHERE pairing_code = ?');
        for (const oldKey of Array.from(this.cachedEsps.keys())) {
          if (!nextEspKeys.has(oldKey)) {
            delEsp.run(oldKey);
            this.cachedEsps.delete(oldKey);
          }
        }
      }

      // Differential block trends sync
      const upsertTrend = conn.prepare(`
        INSERT INTO telemetry_points (system_id, points_json)
        VALUES (?, ?)
        ON CONFLICT(system_id) DO UPDATE SET points_json = excluded.points_json
      `);
      const nextTrendIds = new Set<string>();
      for (const [sysId, pts] of Object.entries(db.blockTrends ?? {})) {
        nextTrendIds.add(sysId);
        const serialized = JSON.stringify(pts);
        if (this.cachedBlockTrends.get(sysId) !== serialized) {
          upsertTrend.run(sysId, serialized);
          this.cachedBlockTrends.set(sysId, serialized);
        }
      }
      if (this.cachedBlockTrends.size > nextTrendIds.size) {
        const delTrend = conn.prepare('DELETE FROM telemetry_points WHERE system_id = ?');
        for (const oldId of Array.from(this.cachedBlockTrends.keys())) {
          if (!nextTrendIds.has(oldId)) {
            delTrend.run(oldId);
            this.cachedBlockTrends.delete(oldId);
          }
        }
      }

      if (this.cachedAlarmsSig !== alarmsSig) {
        conn.exec('DELETE FROM alarms');
        const ins = conn.prepare(
          'INSERT INTO alarms (id, sort_order, status, data_json) VALUES (?, ?, ?, ?)'
        );
        db.alarms.forEach((item, idx) => {
          ins.run(item.id, idx, item.status, JSON.stringify(item));
        });
        this.cachedAlarmsSig = alarmsSig;
      }

      if (this.cachedValveLogsSig !== valveLogsSig) {
        conn.exec('DELETE FROM valve_logs');
        const ins = conn.prepare(
          'INSERT INTO valve_logs (id, sort_order, data_json) VALUES (?, ?, ?)'
        );
        db.valveLogs.forEach((item, idx) => {
          ins.run(item.id, idx, JSON.stringify(item));
        });
        this.cachedValveLogsSig = valveLogsSig;
      }

      if (this.cachedReportsSig !== reportsSig) {
        conn.exec('DELETE FROM reports');
        const ins = conn.prepare(
          'INSERT INTO reports (id, sort_order, data_json) VALUES (?, ?, ?)'
        );
        db.reports.forEach((item, idx) => {
          ins.run(item.id, idx, JSON.stringify(item));
        });
        this.cachedReportsSig = reportsSig;
      }

      if (this.cachedProjectsSig !== projectsSig) {
        conn.exec('DELETE FROM projects');
        const ins = conn.prepare(
          'INSERT INTO projects (id, sort_order, data_json) VALUES (?, ?, ?)'
        );
        db.projects.forEach((item, idx) => {
          ins.run(item.id, idx, JSON.stringify(item));
        });
        this.cachedProjectsSig = projectsSig;
      }

      if (this.cachedActivitiesSig !== activitiesSig) {
        conn.exec('DELETE FROM activities');
        const ins = conn.prepare(
          'INSERT INTO activities (id, sort_order, data_json) VALUES (?, ?, ?)'
        );
        db.activities.forEach((item, idx) => {
          ins.run(item.id, idx, JSON.stringify(item));
        });
        this.cachedActivitiesSig = activitiesSig;
      }

      if (this.cachedNotificationsSig !== notificationsSig) {
        conn.exec('DELETE FROM notifications');
        const ins = conn.prepare(
          'INSERT INTO notifications (id, sort_order, is_read, data_json) VALUES (?, ?, ?, ?)'
        );
        db.notifications.forEach((item, idx) => {
          ins.run(item.id, idx, item.read ? 1 : 0, JSON.stringify(item));
        });
        this.cachedNotificationsSig = notificationsSig;
      }

      conn.exec('COMMIT');
    } catch (err) {
      conn.exec('ROLLBACK');
      throw err;
    }
  }

  public async getUserById(id: string): Promise<StoredUserRecord | null> {
    const conn = this.requireConn();
    const row = conn.prepare('SELECT data_json FROM users WHERE id = ?').get(id) as
      | { data_json: string }
      | undefined;
    return row ? (JSON.parse(row.data_json) as StoredUserRecord) : null;
  }

  public async getUserByUsername(username: string): Promise<StoredUserRecord | null> {
    const clean = username.trim().toLowerCase();
    const conn = this.requireConn();
    const row = conn
      .prepare(
        'SELECT data_json FROM users WHERE lower(username) = ? OR lower(email) = ? OR lower(operator_id) = ? LIMIT 1'
      )
      .get(clean, clean, clean) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as StoredUserRecord) : null;
  }

  public async createUser(user: StoredUserRecord): Promise<void> {
    this.dbCache.users.push(user);
    const conn = this.requireConn();
    const serialized = JSON.stringify(user);
    conn
      .prepare(
        `INSERT INTO users (
          id, username, operator_id, password_hash, role, user_tier, facility_access,
          assigned_system_id, assigned_house_id, email, phone_number, avatar_url, created_at, last_login_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`
      )
      .run(
        user.id,
        user.username,
        user.operatorId,
        user.passwordHash,
        user.role,
        user.userTier,
        user.facilityAccess,
        user.assignedSystemId ?? null,
        user.assignedHouseId ?? null,
        user.email ?? null,
        user.phoneNumber ?? null,
        user.avatarUrl ?? null,
        user.createdAt,
        user.lastLoginAt ?? null,
        serialized
      );
    this.cachedUsers.set(user.id, serialized);
  }

  public async updateUserLastLogin(id: string, isoTimestamp: string): Promise<void> {
    const user = this.dbCache.users.find((u) => u.id === id);
    if (!user) return;
    user.lastLoginAt = isoTimestamp;
    const serialized = JSON.stringify(user);
    this.requireConn()
      .prepare('UPDATE users SET last_login_at = ?, data_json = ? WHERE id = ?')
      .run(isoTimestamp, serialized, id);
    this.cachedUsers.set(id, serialized);
  }

  public async getSystem(systemId: string): Promise<ScadaSystemSnapshot | null> {
    const conn = this.requireConn();
    const row = conn
      .prepare('SELECT data_json FROM scada_systems WHERE system_id = ?')
      .get(systemId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as ScadaSystemSnapshot) : null;
  }

  public async saveSystem(system: ScadaSystemSnapshot): Promise<void> {
    this.dbCache.scadaSystems[system.systemId] = system;
    const serialized = JSON.stringify(system);
    this.requireConn()
      .prepare(
        `INSERT INTO scada_systems (system_id, block_code, owner_user_id, last_updated, data_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(system_id) DO UPDATE SET
           block_code = excluded.block_code,
           owner_user_id = excluded.owner_user_id,
           last_updated = excluded.last_updated,
           data_json = excluded.data_json`
      )
      .run(
        system.systemId,
        system.blockCode,
        system.ownerUserId ?? null,
        system.lastUpdated ?? null,
        serialized
      );
    this.cachedSystems.set(system.systemId, serialized);
  }

  public async deleteSystem(systemId: string): Promise<boolean> {
    if (!this.dbCache.scadaSystems[systemId]) return false;
    delete this.dbCache.scadaSystems[systemId];
    delete this.dbCache.blockTrends[systemId];
    const conn = this.requireConn();
    conn.prepare('DELETE FROM scada_systems WHERE system_id = ?').run(systemId);
    conn.prepare('DELETE FROM telemetry_points WHERE system_id = ?').run(systemId);
    this.cachedSystems.delete(systemId);
    this.cachedBlockTrends.delete(systemId);
    return true;
  }

  public async appendTelemetryPoint(systemId: string, point: TelemetryTrendPoint): Promise<void> {
    const existing = this.dbCache.blockTrends[systemId] ?? [];
    const next = [...existing.slice(-239), point];
    this.dbCache.blockTrends[systemId] = next;
    this.dbCache.trendHistory = next.slice(-15);
    const serialized = JSON.stringify(next);
    const conn = this.requireConn();
    conn
      .prepare(
        'INSERT INTO telemetry_points (system_id, points_json) VALUES (?, ?) ON CONFLICT(system_id) DO UPDATE SET points_json = excluded.points_json'
      )
      .run(systemId, serialized);
    conn
      .prepare(
        'INSERT INTO kv_meta (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
      )
      .run('trendHistory', JSON.stringify(this.dbCache.trendHistory));
    this.cachedBlockTrends.set(systemId, serialized);
    this.cachedMeta.set('trendHistory', JSON.stringify(this.dbCache.trendHistory));
  }

  public async listTelemetryPoints(systemId: string, limit = 50): Promise<TelemetryTrendPoint[]> {
    const list = this.dbCache.blockTrends[systemId] ?? [];
    return limit > 0 ? list.slice(-limit) : list;
  }

  public async listValveLogs(limit = 100): Promise<ValveEventLogEntry[]> {
    return limit > 0 ? this.dbCache.valveLogs.slice(0, limit) : this.dbCache.valveLogs;
  }

  public async appendValveLog(entry: ValveEventLogEntry): Promise<void> {
    this.dbCache.valveLogs = [entry, ...this.dbCache.valveLogs.slice(0, 999)];
    await this.saveSnapshot(this.dbCache);
  }

  public async clearValveLogs(): Promise<void> {
    this.dbCache.valveLogs = [];
    this.requireConn().exec('DELETE FROM valve_logs');
    this.cachedValveLogsSig = '[]';
  }

  public async listAlarms(limit = 50): Promise<AlarmItem[]> {
    return limit > 0 ? this.dbCache.alarms.slice(0, limit) : this.dbCache.alarms;
  }

  public async saveAlarm(alarm: AlarmItem): Promise<void> {
    const idx = this.dbCache.alarms.findIndex((a) => a.id === alarm.id);
    if (idx >= 0) {
      this.dbCache.alarms[idx] = alarm;
    } else {
      this.dbCache.alarms = [alarm, ...this.dbCache.alarms.slice(0, 1999)];
    }
    await this.saveSnapshot(this.dbCache);
  }

  public async listReports(limit = 50): Promise<ReportItem[]> {
    return limit > 0 ? this.dbCache.reports.slice(0, limit) : this.dbCache.reports;
  }

  public async saveReport(report: ReportItem): Promise<void> {
    this.dbCache.reports = [report, ...this.dbCache.reports.slice(0, 999)];
    await this.saveSnapshot(this.dbCache);
  }

  public async createProject(project: ProjectItem): Promise<void> {
    this.dbCache.projects = [project, ...this.dbCache.projects];
    await this.saveSnapshot(this.dbCache);
  }

  public async appendActivity(activity: ActivityItem): Promise<void> {
    this.dbCache.activities = [activity, ...this.dbCache.activities.slice(0, 1999)];
    await this.saveSnapshot(this.dbCache);
  }

  public async appendNotification(notification: NotificationItem): Promise<void> {
    this.dbCache.notifications = [notification, ...this.dbCache.notifications.slice(0, 199)];
    await this.saveSnapshot(this.dbCache);
  }

  public async markAllNotificationsRead(): Promise<void> {
    this.dbCache.notifications = this.dbCache.notifications.map((n) => ({ ...n, read: true }));
    await this.saveSnapshot(this.dbCache);
  }

  public async updateSettings(settings: AppSettings): Promise<void> {
    this.dbCache.settings = settings;
    const serialized = JSON.stringify(settings);
    this.requireConn()
      .prepare(
        'INSERT INTO kv_meta (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
      )
      .run('settings', serialized);
    this.cachedMeta.set('settings', serialized);
  }
}
