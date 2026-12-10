import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StateStore } from '../store/stateStore.js';
import type {
  AuthUser,
  FlowDirection,
  HardwareCommand,
  OperatingMode,
  PumpRunState,
  ValveRole,
  ValveState,
} from '../types.js';

interface VcsCliConfig {
  baseUrl?: string;
  accessToken?: string;
  refreshToken?: string;
  email?: string;
  activeOrganizationId?: string;
}

interface VcsCollectionRecord {
  id: string;
  recordKey: string | null;
  payloadJson: string;
  source?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface VcsRemoteCommandPayload {
  id: string;
  kind: 'PUMP' | 'VALVE' | 'MODE' | 'DIRECTION' | 'AUTO_CONFIG' | 'EMERGENCY_SHUTDOWN' | 'FORGET_WIFI';
  systemId?: string;
  payload?: Record<string, unknown>;
  operatorId?: string;
  userTier?: 'Admin' | 'User';
  createdAt: string;
}

const DEFAULT_VCS_BASE_URL = 'https://vcs.gsvee.in';
const DEFAULT_VCS_SITE_SLUG = 'motorops';
const DEFAULT_VCS_COLLECTION_SLUG = 'motorops-data';
const SNAPSHOT_KEY = 'workspace_snapshot';
const COMMAND_PREFIX = 'cmd_';

const VCS_SYNC_SYSTEM_USER: AuthUser = {
  id: 'VCS-CLOUD-SYNC',
  username: 'vcs-cloud',
  operatorId: 'VCS Live Cloud',
  role: 'SCADA Administrator',
  userTier: 'Admin',
  facilityAccess: 'MotorOps Workspace',
};

/**
 * Syncs live SCADA workspace state & hardware telemetry to the VCS cloud collection
 * (`/sites/motorops/data/motorops-data`) and executes remote control commands posted
 * by browsers viewing https://vcs.gsvee.in/sites/motorops/ without a local backend.
 */
export class VcsCloudSyncService {
  private readonly store: StateStore;
  private readonly vcsBaseUrl: string;
  private readonly dataUrl: string;
  private readonly configFile: string;
  private readonly onHardwareCommand: (systemId: string, command: HardwareCommand) => void;
  private readonly onStateMutated: () => void;
  private readonly onDirectForgetWifi?: (ipAddress: string) => Promise<void>;

  private snapshotRecordId: string | null = null;
  private snapshotDirty = false;
  private lastSyncAtMs = 0;
  private lastSyncError: string | null = null;
  private lastSyncedAtIso: string | null = null;
  private syncInFlight = false;
  private pollInFlight = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly processedCmdIds = new Set<string>();

  constructor(
    store: StateStore,
    options: {
      onHardwareCommand: (systemId: string, command: HardwareCommand) => void;
      onStateMutated: () => void;
      onDirectForgetWifi?: (ipAddress: string) => Promise<void>;
      vcsBaseUrl?: string;
      siteSlug?: string;
      collectionSlug?: string;
      configFile?: string;
    }
  ) {
    this.store = store;
    this.onHardwareCommand = options.onHardwareCommand;
    this.onStateMutated = options.onStateMutated;
    this.onDirectForgetWifi = options.onDirectForgetWifi;
    this.configFile = options.configFile ?? path.join(os.homedir(), '.gsv', 'config.json');
    const cfg = this.readCliConfig();
    this.vcsBaseUrl = (
      options.vcsBaseUrl ??
      process.env.VCS_URL ??
      cfg.baseUrl ??
      DEFAULT_VCS_BASE_URL
    ).replace(/\/+$/, '');
    const siteSlug = options.siteSlug ?? process.env.VCS_SITE_SLUG ?? DEFAULT_VCS_SITE_SLUG;
    const collSlug =
      options.collectionSlug ?? process.env.VCS_COLLECTION_SLUG ?? DEFAULT_VCS_COLLECTION_SLUG;
    this.dataUrl = `${this.vcsBaseUrl}/sites/${siteSlug}/data/${collSlug}`;
  }

  private readCliConfig(): VcsCliConfig {
    try {
      if (!fs.existsSync(this.configFile)) return {};
      return JSON.parse(fs.readFileSync(this.configFile, 'utf8')) as VcsCliConfig;
    } catch {
      return {};
    }
  }

  private writeCliConfig(cfg: VcsCliConfig): void {
    try {
      fs.mkdirSync(path.dirname(this.configFile), { recursive: true });
      fs.writeFileSync(this.configFile, JSON.stringify(cfg, null, 2), 'utf8');
    } catch {
      // ignore read-only home directory
    }
  }

  private getAccessToken(): { accessToken?: string; refreshToken?: string } {
    const envAccess = process.env.VCS_ACCESS_TOKEN?.trim();
    const envRefresh = process.env.VCS_REFRESH_TOKEN?.trim();
    const cfg = this.readCliConfig();
    return {
      accessToken: envAccess || cfg.accessToken,
      refreshToken: envRefresh || cfg.refreshToken,
    };
  }

  private async refreshAccessToken(): Promise<string | null> {
    const { refreshToken } = this.getAccessToken();
    if (!refreshToken) return null;
    try {
      const res = await fetch(`${this.vcsBaseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        data?: { accessToken?: string; refreshToken?: string; user?: { email?: string; activeOrganizationId?: string } };
      };
      if (!body.data?.accessToken) return null;
      const prev = this.readCliConfig();
      this.writeCliConfig({
        ...prev,
        baseUrl: this.vcsBaseUrl,
        accessToken: body.data.accessToken,
        refreshToken: body.data.refreshToken ?? prev.refreshToken,
        email: body.data.user?.email ?? prev.email,
        activeOrganizationId: body.data.user?.activeOrganizationId ?? prev.activeOrganizationId,
      });
      return body.data.accessToken;
    } catch {
      return null;
    }
  }

  private async authFetch(apiPath: string, init: RequestInit): Promise<Response | null> {
    let { accessToken } = this.getAccessToken();
    if (!accessToken) {
      accessToken = (await this.refreshAccessToken()) ?? undefined;
    }
    if (!accessToken) return null;

    const doReq = (token: string) =>
      fetch(`${this.vcsBaseUrl}${apiPath}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(6000),
      });

    let res = await doReq(accessToken);
    if (res.status === 401) {
      const refreshed = await this.refreshAccessToken();
      if (refreshed) {
        res = await doReq(refreshed);
      }
    }
    return res;
  }

  public isConfigured(): boolean {
    const { accessToken, refreshToken } = this.getAccessToken();
    return Boolean(accessToken || refreshToken);
  }

  public getStatus(): {
    enabled: boolean;
    endpoint: string;
    authenticated: boolean;
    lastSyncedAt: string | null;
    lastError: string | null;
    snapshotRecordId: string | null;
  } {
    return {
      enabled: Boolean(this.timer),
      endpoint: this.dataUrl,
      authenticated: this.isConfigured(),
      lastSyncedAt: this.lastSyncedAtIso,
      lastError: this.lastSyncError,
      snapshotRecordId: this.snapshotRecordId,
    };
  }

  private buildSanitizedSnapshot(): Record<string, unknown> {
    const scoped = this.store.getScopedWorkspaceForUser(VCS_SYNC_SYSTEM_USER);
    const trimmedTrends: typeof scoped.blockTrends = {};
    for (const [sysId, list] of Object.entries(scoped.blockTrends)) {
      trimmedTrends[sysId] = list.slice(-36);
    }
    const anyHardwareLive = Object.keys(this.store.db.scadaSystems).some((id) =>
      this.store.isHardwareLive(id)
    );
    return {
      updatedAt: new Date().toISOString(),
      hardwareConnected: anyHardwareLive,
      scadaSystems: scoped.scadaSystems,
      blockTrends: trimmedTrends,
      trendHistory: scoped.trendHistory.slice(-15),
      valveLogs: scoped.valveLogs.slice(0, 30),
      alarms: scoped.alarms.slice(0, 25),
      reports: scoped.reports.slice(0, 25),
      activities: scoped.activities.slice(0, 20),
      notifications: scoped.notifications.slice(0, 20),
      settings: scoped.settings,
      modConfig: scoped.modConfig,
      discoveredEsps: scoped.discoveredEsps,
      blockDirectory: scoped.blockDirectory,
    };
  }

  private async fetchCollectionRecords(): Promise<VcsCollectionRecord[]> {
    const res = await fetch(this.dataUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`VCS GET ${this.dataUrl} returned ${res.status}`);
    }
    const body = (await res.json()) as { data?: VcsCollectionRecord[] };
    return Array.isArray(body.data) ? body.data : [];
  }

  public async syncWorkspaceNow(): Promise<boolean> {
    if (this.syncInFlight || !this.isConfigured()) return false;
    this.syncInFlight = true;
    try {
      const payloadJson = JSON.stringify(this.buildSanitizedSnapshot());
      if (!this.snapshotRecordId) {
        const records = await this.fetchCollectionRecords();
        const existing = records.find((r) => r.recordKey === SNAPSHOT_KEY);
        if (existing) {
          this.snapshotRecordId = existing.id;
        }
      }

      if (this.snapshotRecordId) {
        const putRes = await this.authFetch(`/api/v1/records/${this.snapshotRecordId}`, {
          method: 'PUT',
          body: JSON.stringify({ recordKey: SNAPSHOT_KEY, payloadJson }),
        });
        if (putRes?.ok) {
          this.lastSyncedAtIso = new Date().toISOString();
          this.lastSyncAtMs = Date.now();
          this.lastSyncError = null;
          this.snapshotDirty = false;
          return true;
        }
        if (putRes && putRes.status === 404) {
          this.snapshotRecordId = null;
        }
      }

      if (!this.snapshotRecordId) {
        const postRes = await fetch(this.dataUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ recordKey: SNAPSHOT_KEY, payloadJson }),
          signal: AbortSignal.timeout(6000),
        });
        if (postRes.ok) {
          const created = (await postRes.json()) as { data?: { id?: string } };
          this.snapshotRecordId = created.data?.id ?? null;
          this.lastSyncedAtIso = new Date().toISOString();
          this.lastSyncAtMs = Date.now();
          this.lastSyncError = null;
          this.snapshotDirty = false;
          return true;
        }
      }
      return false;
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : 'VCS sync failed';
      return false;
    } finally {
      this.syncInFlight = false;
    }
  }

  private async executeRemoteCommand(cmd: VcsRemoteCommandPayload): Promise<boolean> {
    const actor = cmd.operatorId?.trim() || 'Remote Web Operator';
    const tier = cmd.userTier === 'Admin' ? 'Admin' : 'User';
    const pl = cmd.payload ?? {};
    const sysId = cmd.systemId || '';

    switch (cmd.kind) {
      case 'PUMP': {
        const state: PumpRunState = pl.state === 'RUNNING' ? 'RUNNING' : 'STOPPED';
        const r = this.store.setPumpState(sysId, state, actor, tier);
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'VALVE': {
        const role = (pl.valveRole as ValveRole) || 'outlet';
        const state: ValveState = pl.state === 'OPEN' ? 'OPEN' : 'BLOCKED';
        const r = this.store.setValveState(sysId, role, state, actor, tier);
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'MODE': {
        const mode: OperatingMode = pl.mode === 'AUTO' ? 'AUTO' : 'MANUAL';
        const r = this.store.setOperatingMode(sysId, mode, actor, tier);
        if (r) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'DIRECTION': {
        const dir: FlowDirection = pl.direction === 'REVERSE' ? 'REVERSE' : 'FORWARD';
        const r = this.store.setFlowDirection(sysId, dir, actor, tier);
        if (r) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'AUTO_CONFIG': {
        const r = this.store.updateAutoControl(sysId, pl, actor, tier);
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'EMERGENCY_SHUTDOWN': {
        const res = this.store.emergencyShutdownAll(actor);
        for (const item of res.commands) {
          this.onHardwareCommand(item.systemId, item.command);
        }
        return true;
      }
      case 'FORGET_WIFI': {
        const pairingCode = String(pl.pairingCode ?? '').trim();
        if (!pairingCode) return false;
        const devBefore = (this.store.db.discoveredEsps ?? []).find(
          (d) =>
            d.pairingCode.toUpperCase() === pairingCode.toUpperCase() ||
            d.deviceId.toUpperCase() === pairingCode.toUpperCase()
        );
        const targetIp = devBefore?.ipAddress;
        const r = this.store.forgetEspWifi(VCS_SYNC_SYSTEM_USER, pairingCode);
        if (!('error' in r)) {
          if (targetIp && this.onDirectForgetWifi) {
            await this.onDirectForgetWifi(targetIp).catch(() => {});
          }
          if (r.command && r.device.pairedSystemId) {
            this.onHardwareCommand(r.device.pairedSystemId, r.command);
          }
          return true;
        }
        return false;
      }
      default:
        return false;
    }
  }

  public async pollRemoteCommands(): Promise<number> {
    if (this.pollInFlight || !this.isConfigured()) return 0;
    this.pollInFlight = true;
    let processed = 0;
    try {
      const records = await this.fetchCollectionRecords();
      const existingSnap = records.find((r) => r.recordKey === SNAPSHOT_KEY);
      if (existingSnap && !this.snapshotRecordId) {
        this.snapshotRecordId = existingSnap.id;
      }

      const cmdRecords = records.filter((r) => r.recordKey?.startsWith(COMMAND_PREFIX));
      for (const rec of cmdRecords) {
        const ageMs = rec.createdAt ? Date.now() - Date.parse(rec.createdAt) : 0;
        let mutated = false;
        if (!this.processedCmdIds.has(rec.id) && ageMs <= 5 * 60 * 1000) {
          try {
            const parsed = JSON.parse(rec.payloadJson) as VcsRemoteCommandPayload;
            mutated = await this.executeRemoteCommand(parsed);
          } catch {
            mutated = false;
          }
          this.processedCmdIds.add(rec.id);
          if (this.processedCmdIds.size > 200) {
            this.processedCmdIds.clear();
          }
        }
        if (mutated) processed += 1;
        await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
      }

      if (processed > 0) {
        this.snapshotDirty = true;
        this.onStateMutated();
      }
      return processed;
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : 'VCS command poll failed';
      return 0;
    } finally {
      this.pollInFlight = false;
    }
  }

  public scheduleSync(): void {
    this.snapshotDirty = true;
  }

  public start(intervalMs = 2500): void {
    if (this.timer || !this.isConfigured()) return;
    void this.syncWorkspaceNow();
    this.timer = setInterval(() => {
      void (async () => {
        await this.pollRemoteCommands();
        const dueKeepalive = Date.now() - this.lastSyncAtMs >= 10000;
        if (this.snapshotDirty || dueKeepalive) {
          await this.syncWorkspaceNow();
        }
      })();
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
