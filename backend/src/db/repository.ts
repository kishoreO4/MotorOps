import type {
  ActivityItem,
  AlarmItem,
  AppSettings,
  NotificationItem,
  PersistedDatabase,
  ProjectItem,
  ReportItem,
  ScadaSystemSnapshot,
  StoredUserRecord,
  TelemetryTrendPoint,
  ValveEventLogEntry,
} from '../types.js';

/**
 * Pluggable persistence boundary for MotorOps.
 * Implement this interface for PostgreSQL, SQLite, MySQL, or Supabase without changing API routes.
 */
export interface MotorOpsRepository {
  init(): Promise<void>;
  close(): Promise<void>;

  getSnapshot(): Promise<PersistedDatabase>;
  saveSnapshot(db: PersistedDatabase): Promise<void>;

  getUserById(id: string): Promise<StoredUserRecord | null>;
  getUserByUsername(username: string): Promise<StoredUserRecord | null>;
  createUser(user: StoredUserRecord): Promise<void>;
  updateUserLastLogin(id: string, isoTimestamp: string): Promise<void>;

  getSystem(systemId: string): Promise<ScadaSystemSnapshot | null>;
  saveSystem(system: ScadaSystemSnapshot): Promise<void>;
  deleteSystem(systemId: string): Promise<boolean>;

  appendTelemetryPoint(systemId: string, point: TelemetryTrendPoint): Promise<void>;
  listTelemetryPoints(systemId: string, limit?: number): Promise<TelemetryTrendPoint[]>;

  listValveLogs(limit?: number): Promise<ValveEventLogEntry[]>;
  appendValveLog(entry: ValveEventLogEntry): Promise<void>;
  clearValveLogs(): Promise<void>;

  listAlarms(limit?: number): Promise<AlarmItem[]>;
  saveAlarm(alarm: AlarmItem): Promise<void>;

  listReports(limit?: number): Promise<ReportItem[]>;
  saveReport(report: ReportItem): Promise<void>;

  createProject(project: ProjectItem): Promise<void>;
  appendActivity(activity: ActivityItem): Promise<void>;
  appendNotification(notification: NotificationItem): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  updateSettings(settings: AppSettings): Promise<void>;
}
