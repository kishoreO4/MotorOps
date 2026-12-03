import fs from 'node:fs';
import path from 'node:path';
import type { AlarmItem, ReportItem, ScadaSystemSnapshot, ValveEventLogEntry } from '../types.js';

export type CloudProviderId = 'local' | 'mysql' | 'supabase' | 'firebase' | 'google_sheets';

export interface CloudSyncAdapter {
  readonly providerId: CloudProviderId;
  isConfigured(): boolean;
  healthcheck(): Promise<{ provider: CloudProviderId; configured: boolean; ok: boolean; detail?: string }>;
  syncTelemetry(sys: ScadaSystemSnapshot): Promise<void>;
  syncValveLog(entry: ValveEventLogEntry): Promise<void>;
  syncAlarm(alarm: AlarmItem): Promise<void>;
  syncReport(report: ReportItem): Promise<void>;
}

export class FirebaseRestSyncAdapter implements CloudSyncAdapter {
  public readonly providerId: CloudProviderId = 'firebase';
  private readonly baseUrl: string;
  private readonly authSecret: string;

  constructor(
    baseUrl = process.env.FIREBASE_DATABASE_URL ?? '',
    authSecret = process.env.FIREBASE_AUTH_SECRET ?? ''
  ) {
    this.baseUrl = baseUrl.trim().replace(/\/$/, '');
    this.authSecret = authSecret.trim();
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  private buildUrl(nodePath: string): string {
    const clean = nodePath.replace(/^\/+/, '');
    const suffix = this.authSecret ? `?auth=${encodeURIComponent(this.authSecret)}` : '';
    return `${this.baseUrl}/motorops/${clean}.json${suffix}`;
  }

  public async healthcheck() {
    if (!this.isConfigured()) {
      return { provider: this.providerId, configured: false, ok: false, detail: 'Missing FIREBASE_DATABASE_URL' };
    }
    try {
      const res = await fetch(this.buildUrl('health'), { signal: AbortSignal.timeout(4000) });
      return { provider: this.providerId, configured: true, ok: res.ok };
    } catch (err) {
      return {
        provider: this.providerId,
        configured: true,
        ok: false,
        detail: err instanceof Error ? err.message : 'Firebase unreachable',
      };
    }
  }

  private async put(nodePath: string, data: unknown): Promise<void> {
    if (!this.isConfigured()) return;
    const res = await fetch(this.buildUrl(nodePath), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Firebase PUT ${nodePath} returned ${res.status}`);
  }

  private async post(nodePath: string, data: unknown): Promise<void> {
    if (!this.isConfigured()) return;
    const res = await fetch(this.buildUrl(nodePath), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Firebase POST ${nodePath} returned ${res.status}`);
  }

  public async syncTelemetry(sys: ScadaSystemSnapshot): Promise<void> {
    await this.put(`live_latest/${sys.systemId}`, {
      systemId: sys.systemId,
      voltageV: sys.supplyVoltageVolts,
      currentA: sys.motorCurrentAmps,
      powerKw: sys.motorPowerKw,
      sourceLevelPct: sys.sourceTank.levelPercent,
      destLevelPct: sys.destinationTank.levelPercent,
      pumpState: sys.pumpState,
      updatedAt: new Date().toISOString(),
    });
    await this.post(`telemetry/${sys.systemId}`, {
      recordedAt: new Date().toISOString(),
      voltageV: sys.supplyVoltageVolts,
      currentA: sys.motorCurrentAmps,
      powerKw: sys.motorPowerKw,
      destLevelPct: sys.destinationTank.levelPercent,
      pumpState: sys.pumpState,
    });
  }

  public async syncValveLog(entry: ValveEventLogEntry): Promise<void> {
    await this.put(`valve_logs/${entry.id}`, entry);
  }

  public async syncAlarm(alarm: AlarmItem): Promise<void> {
    await this.put(`alarms/${alarm.id}`, alarm);
  }

  public async syncReport(report: ReportItem): Promise<void> {
    await this.put(`reports/${report.id}`, report);
  }
}

export class GoogleSheetsWebhookSyncAdapter implements CloudSyncAdapter {
  public readonly providerId: CloudProviderId = 'google_sheets';
  private readonly webhookOrBridgeUrl: string;
  private readonly spreadsheetId: string;

  constructor(
    webhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL ?? process.env.FASTAPI_BRIDGE_URL ?? '',
    spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? ''
  ) {
    this.webhookOrBridgeUrl = webhookUrl.trim().replace(/\/$/, '');
    this.spreadsheetId = spreadsheetId.trim();
  }

  public isConfigured(): boolean {
    return Boolean(this.webhookOrBridgeUrl || this.spreadsheetId);
  }

  public async healthcheck() {
    if (!this.isConfigured()) {
      return {
        provider: this.providerId,
        configured: false,
        ok: false,
        detail: 'Set GOOGLE_SHEETS_SPREADSHEET_ID + GOOGLE_SERVICE_ACCOUNT_JSON (FastAPI) or GOOGLE_SHEETS_WEBHOOK_URL',
      };
    }
    return { provider: this.providerId, configured: true, ok: true };
  }

  private async postEvent(sheetName: string, payload: unknown): Promise<void> {
    if (!this.webhookOrBridgeUrl) return;
    const res = await fetch(this.webhookOrBridgeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spreadsheetId: this.spreadsheetId, sheetName, payload }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Google Sheets webhook returned ${res.status}`);
  }

  public async syncTelemetry(sys: ScadaSystemSnapshot): Promise<void> {
    await this.postEvent('Telemetry', {
      recordedAt: new Date().toISOString(),
      systemId: sys.systemId,
      voltageV: sys.supplyVoltageVolts,
      currentA: sys.motorCurrentAmps,
      powerKw: sys.motorPowerKw,
      sourceTankPct: sys.sourceTank.levelPercent,
      destTankPct: sys.destinationTank.levelPercent,
      pumpState: sys.pumpState,
    });
  }

  public async syncValveLog(entry: ValveEventLogEntry): Promise<void> {
    await this.postEvent('ValveEvents', entry);
  }

  public async syncAlarm(alarm: AlarmItem): Promise<void> {
    await this.postEvent('Alarms', alarm);
  }

  public async syncReport(report: ReportItem): Promise<void> {
    await this.postEvent('Reports', report);
  }
}

export class MySqlBridgeSyncAdapter implements CloudSyncAdapter {
  public readonly providerId: CloudProviderId = 'mysql';
  private readonly host: string;
  private readonly database: string;
  private readonly bridgeUrl: string;

  constructor(
    host = process.env.MYSQL_HOST ?? '',
    database = process.env.MYSQL_DATABASE ?? '',
    bridgeUrl = process.env.FASTAPI_BRIDGE_URL ?? ''
  ) {
    this.host = host.trim();
    this.database = database.trim();
    this.bridgeUrl = bridgeUrl.trim().replace(/\/$/, '');
  }

  public isConfigured(): boolean {
    return Boolean(this.host && this.database);
  }

  public async healthcheck() {
    if (!this.isConfigured()) {
      return { provider: this.providerId, configured: false, ok: false, detail: 'Missing MYSQL_HOST/MYSQL_DATABASE' };
    }
    return {
      provider: this.providerId,
      configured: true,
      ok: true,
      detail: `Target ${this.host}/${this.database} (schema: backend/db/mysql_schema.sql)`,
    };
  }

  public async syncTelemetry(sys: ScadaSystemSnapshot): Promise<void> {
    if (!this.bridgeUrl) return;
    await fetch(`${this.bridgeUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: sys.controllerTag,
        system_id: sys.systemId,
        voltage_v: sys.supplyVoltageVolts,
        current_a: sys.motorCurrentAmps,
        source_level_pct: sys.sourceTank.levelPercent,
        dest_level_pct: sys.destinationTank.levelPercent,
        motor_running: sys.pumpState === 'RUNNING',
      }),
      signal: AbortSignal.timeout(4000),
    });
  }

  public async syncValveLog(): Promise<void> {}
  public async syncAlarm(): Promise<void> {}
  public async syncReport(): Promise<void> {}
}

interface OfflineSyncItem {
  provider: CloudProviderId;
  kind: 'telemetry' | 'valveLog' | 'alarm' | 'report';
  payload: unknown;
}

export class MultiCloudDispatcher {
  private readonly queueFile: string;
  private queue: OfflineSyncItem[] = [];
  private readonly adapters: CloudSyncAdapter[];

  constructor(
    adapters?: CloudSyncAdapter[],
    queueFile = path.resolve(process.cwd(), 'data', 'offline-sync-queue.json')
  ) {
    this.queueFile = queueFile;
    this.adapters = adapters ?? [
      new FirebaseRestSyncAdapter(),
      new GoogleSheetsWebhookSyncAdapter(),
      new MySqlBridgeSyncAdapter(),
    ];
    this.loadQueue();
  }

  private loadQueue(): void {
    try {
      if (fs.existsSync(this.queueFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.queueFile, 'utf8'));
        this.queue = Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      this.queue = [];
    }
  }

  private saveQueue(): void {
    try {
      fs.mkdirSync(path.dirname(this.queueFile), { recursive: true });
      fs.writeFileSync(this.queueFile, JSON.stringify(this.queue.slice(-1000), null, 2), 'utf8');
    } catch {
      // ignore disk write issues in restricted envs
    }
  }

  public async getStatus(): Promise<{
    primaryProvider: string;
    offlineQueueSize: number;
    adapters: Array<{ provider: CloudProviderId; configured: boolean; ok: boolean; detail?: string }>;
  }> {
    const statuses = await Promise.all(this.adapters.map((a) => a.healthcheck()));
    return {
      primaryProvider: process.env.DB_PROVIDER?.trim().toLowerCase() || 'local',
      offlineQueueSize: this.queue.length,
      adapters: statuses,
    };
  }

  public async dispatch(
    kind: OfflineSyncItem['kind'],
    payload: unknown
  ): Promise<void> {
    const active = this.adapters.filter((a) => a.isConfigured());
    for (const adapter of active) {
      try {
        await this.invoke(adapter, kind, payload);
      } catch {
        this.queue.push({ provider: adapter.providerId, kind, payload });
        this.saveQueue();
      }
    }
  }

  public async flushOfflineQueue(): Promise<{ flushed: number; remaining: number }> {
    if (this.queue.length === 0) return { flushed: 0, remaining: 0 };
    const remaining: OfflineSyncItem[] = [];
    let flushed = 0;
    for (const item of this.queue) {
      const adapter = this.adapters.find((a) => a.providerId === item.provider);
      if (!adapter || !adapter.isConfigured()) continue;
      try {
        await this.invoke(adapter, item.kind, item.payload);
        flushed += 1;
      } catch {
        remaining.push(item);
      }
    }
    this.queue = remaining;
    this.saveQueue();
    return { flushed, remaining: remaining.length };
  }

  private async invoke(
    adapter: CloudSyncAdapter,
    kind: OfflineSyncItem['kind'],
    payload: unknown
  ): Promise<void> {
    if (kind === 'telemetry') await adapter.syncTelemetry(payload as ScadaSystemSnapshot);
    else if (kind === 'valveLog') await adapter.syncValveLog(payload as ValveEventLogEntry);
    else if (kind === 'alarm') await adapter.syncAlarm(payload as AlarmItem);
    else if (kind === 'report') await adapter.syncReport(payload as ReportItem);
  }
}
