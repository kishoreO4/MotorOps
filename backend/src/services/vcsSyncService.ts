import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StateStore } from '../store/stateStore.js';
import type {
  AuthUser,
  FlowDirection,
  HardwareCommand,
  HardwareProtectionConfig,
  HardwareTelemetryPacket,
  OperatingMode,
  PumpRunState,
  ValveRole,
  ValveState,
} from '../types.js';
import type { OtaService } from './otaService.js';
import {
  isEmailOtpConfigured,
  maskEmailAddress,
  normalizeEmailAddress,
  sendPasswordResetOtpEmail,
} from './emailOtpService.js';
import { maskMobileNumber } from './smsOtpService.js';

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

export type VcsRemoteCommandKind =
  | 'PUMP'
  | 'VALVE'
  | 'MODE'
  | 'DIRECTION'
  | 'AUTO_CONFIG'
  | 'EMERGENCY_SHUTDOWN'
  | 'RESET_EMERGENCY'
  | 'FORGET_WIFI'
  | 'CREATE_BLOCK'
  | 'DELETE_BLOCK'
  | 'ADD_HOUSE'
  | 'REMOVE_HOUSE'
  | 'TOGGLE_HOUSE_SUPPLY'
  | 'RESET_HOUSE_LIMIT'
  | 'RESET_BLOCK'
  | 'UPDATE_PROTECTION'
  | 'ALARM_ACTION'
  | 'OTA_CONFIG'
  | 'OTA_UPDATE'
  | 'SERVICE_CMD'
  | 'UPDATE_SETTINGS'
  | 'REGISTER_USER'
  | 'REQUEST_PASSWORD_OTP'
  | 'RESET_PASSWORD_OTP';

export interface VcsRemoteCommandPayload {
  id: string;
  kind: VcsRemoteCommandKind;
  systemId?: string;
  payload?: Record<string, unknown>;
  ownerUsername?: string;
  operatorId?: string;
  userTier?: 'Admin' | 'User';
  createdAt: string;
}

const DEFAULT_VCS_BASE_URL = 'https://vcs.gsvee.in';
const DEFAULT_VCS_SITE_SLUG = 'motorops';
const DEFAULT_VCS_COLLECTION_SLUG = 'motorops-data';
const DEFAULT_VCS_RELAY_SLUG = 'esp-relay';
const SNAPSHOT_KEY = 'workspace_snapshot';
const AUTH_DIRECTORY_KEY = 'auth_directory';
const ACCT_PREFIX = 'acct_';
const OTP_RES_PREFIX = 'otp_res_';
const COMMAND_PREFIX = 'cmd_';
const HW_TEL_PREFIX = 'hw_tel_';
const HW_CMD_PREFIX = 'hw_cmd_';
const HW_ACK_PREFIX = 'hw_ack_';

export function toVcsWorkspaceRecordKey(user: {
  id?: string;
  username: string;
  userTier?: 'Admin' | 'User';
}): string {
  const resolvedTier: 'Admin' | 'User' = user.userTier ?? 'User';
  if (
    user.id === 'USR-2' ||
    user.id === 'VCS-CLOUD-SYNC' ||
    (user.username.trim() === '12345678' && resolvedTier === 'Admin')
  ) {
    return SNAPSHOT_KEY;
  }
  const clean = user.username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'user';
  return `ws_${clean}_${resolvedTier.toLowerCase()}`;
}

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
  private readonly relayUrl: string;
  private readonly configFile: string;
  private readonly otaService?: OtaService;
  private readonly onHardwareCommand: (systemId: string, command: HardwareCommand) => void;
  private readonly onStateMutated: () => void;
  private readonly onDirectForgetWifi?: (ipAddress: string) => Promise<void>;

  private snapshotRecordId: string | null = null;
  private readonly snapshotRecordIds: Record<string, string> = {};
  private snapshotDirty = false;
  private lastSyncAtMs = 0;
  private lastSyncError: string | null = null;
  private lastSyncedAtIso: string | null = null;
  private syncInFlight = false;
  private pollInFlight = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly processedCmdIds = new Set<string>();
  private readonly publishedRelayCmdIds = new Set<string>();

  constructor(
    store: StateStore,
    options: {
      otaService?: OtaService;
      onHardwareCommand: (systemId: string, command: HardwareCommand) => void;
      onStateMutated: () => void;
      onDirectForgetWifi?: (ipAddress: string) => Promise<void>;
      vcsBaseUrl?: string;
      siteSlug?: string;
      collectionSlug?: string;
      relayCollectionSlug?: string;
      configFile?: string;
    }
  ) {
    this.store = store;
    this.otaService = options.otaService;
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
    const relaySlug =
      options.relayCollectionSlug ?? process.env.VCS_RELAY_COLLECTION_SLUG ?? DEFAULT_VCS_RELAY_SLUG;
    this.dataUrl = `${this.vcsBaseUrl}/sites/${siteSlug}/data/${collSlug}`;
    this.relayUrl = `${this.vcsBaseUrl}/sites/${siteSlug}/data/${relaySlug}`;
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

  private buildSanitizedSnapshotForUser(user: AuthUser): Record<string, unknown> {
    const scoped = this.store.getScopedWorkspaceForUser(user);
    const trimmedTrends: typeof scoped.blockTrends = {};
    for (const [sysId, list] of Object.entries(scoped.blockTrends)) {
      trimmedTrends[sysId] = list.slice(-36);
    }
    const anyHardwareLive = Object.keys(scoped.scadaSystems).some((id) =>
      this.store.isHardwareLive(id)
    );
    return {
      updatedAt: new Date().toISOString(),
      ownerKey: toVcsWorkspaceRecordKey(user),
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
      otaJobs: (this.otaService?.listJobs() ?? [])
        .filter((job) =>
          scoped.discoveredEsps.some(
            (d) => d.deviceId.toUpperCase() === job.deviceId.toUpperCase()
          ) || this.store.isPrimaryAdmin(user)
        )
        .slice(0, 15),
    };
  }

  private async fetchCollectionRecords(url = this.dataUrl): Promise<VcsCollectionRecord[]> {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`VCS GET ${url} returned ${res.status}`);
    }
    const body = (await res.json()) as { data?: VcsCollectionRecord[] };
    return Array.isArray(body.data) ? body.data : [];
  }

  private async upsertCollectionRecord(
    records: VcsCollectionRecord[],
    recordKey: string,
    payloadJson: string
  ): Promise<string | null> {
    if (!this.snapshotRecordIds[recordKey]) {
      const existing = records.find((r) => r.recordKey === recordKey);
      if (existing) {
        this.snapshotRecordIds[recordKey] = existing.id;
      }
    }
    const knownId = this.snapshotRecordIds[recordKey];
    if (knownId) {
      const putRes = await this.authFetch(`/api/v1/records/${knownId}`, {
        method: 'PUT',
        body: JSON.stringify({ recordKey, payloadJson }),
      });
      if (putRes?.ok) {
        return knownId;
      }
      if (putRes && putRes.status === 404) {
        delete this.snapshotRecordIds[recordKey];
      }
    }
    const postRes = await fetch(this.dataUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ recordKey, payloadJson }),
      signal: AbortSignal.timeout(6000),
    });
    if (postRes.ok) {
      const created = (await postRes.json()) as { data?: { id?: string } };
      const id = created.data?.id ?? null;
      if (id) {
        this.snapshotRecordIds[recordKey] = id;
      }
      return id;
    }
    return null;
  }

  public async publishHardwareRelayCommand(
    systemId: string,
    command: HardwareCommand
  ): Promise<boolean> {
    if (!this.isConfigured()) return false;
    if (this.publishedRelayCmdIds.has(command.id)) return true;
    try {
      const key = `${HW_CMD_PREFIX}${command.id}`;
      const body = {
        id: command.id,
        systemId,
        kind: command.kind,
        payload: command.payload,
        createdAt: command.createdAt,
      };
      const res = await fetch(this.relayUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ recordKey: key, payloadJson: JSON.stringify(body) }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        this.publishedRelayCmdIds.add(command.id);
        if (this.publishedRelayCmdIds.size > 200) {
          this.publishedRelayCmdIds.clear();
        }
      }
      return res.ok;
    } catch {
      return false;
    }
  }

  public async syncWorkspaceNow(): Promise<boolean> {
    if (this.syncInFlight || !this.isConfigured()) return false;
    this.syncInFlight = true;
    try {
      const records = await this.fetchCollectionRecords(this.dataUrl);
      const primaryJson = JSON.stringify(this.buildSanitizedSnapshotForUser(VCS_SYNC_SYSTEM_USER));
      const primaryId = await this.upsertCollectionRecord(records, SNAPSHOT_KEY, primaryJson);
      if (primaryId) {
        this.snapshotRecordId = primaryId;
      }

      // Publish isolated per-user snapshots for every non-primary user workspace
      const seenKeys = new Set<string>([SNAPSHOT_KEY]);
      for (const userRec of this.store.listUsers()) {
        const pubUser = this.store.toPublicAuthUser(userRec);
        const key = toVcsWorkspaceRecordKey(pubUser);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const userSnap = this.buildSanitizedSnapshotForUser(pubUser);
        await this.upsertCollectionRecord(records, key, JSON.stringify(userSnap));
      }

      // Publish sanitized account directory (salted PBKDF2/scrypt verifiers & masked emails/phones)
      const authAccounts = this.store
        .listUsers()
        .filter((u) => !u.passwordHash.startsWith('vcs-pending$'))
        .map((u) => {
          const emailAddr = u.email ?? normalizeEmailAddress(u.username) ?? undefined;
          return {
            id: u.id,
            username: u.username,
            operatorId: u.operatorId,
            userTier: u.userTier,
            role: u.role,
            passwordHash: u.passwordHash,
            email: emailAddr,
            emailMask: emailAddr ? maskEmailAddress(emailAddr) : undefined,
            hasEmail: Boolean(emailAddr),
            phoneMask: u.phoneNumber ? maskMobileNumber(u.phoneNumber) : undefined,
            hasPhone: Boolean(u.phoneNumber),
            facilityAccess: u.facilityAccess,
            assignedSystemId: u.assignedSystemId,
            assignedHouseId: u.assignedHouseId,
          };
        });
      await this.upsertCollectionRecord(
        records,
        AUTH_DIRECTORY_KEY,
        JSON.stringify({ updatedAt: new Date().toISOString(), accounts: authAccounts })
      );

      this.lastSyncedAtIso = new Date().toISOString();
      this.lastSyncAtMs = Date.now();
      this.lastSyncError = null;
      this.snapshotDirty = false;
      return Boolean(primaryId);
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : 'VCS sync failed';
      return false;
    } finally {
      this.syncInFlight = false;
    }
  }

  private resolveActorUser(cmd: VcsRemoteCommandPayload): AuthUser {
    const tier: 'Admin' | 'User' = cmd.userTier === 'Admin' ? 'Admin' : 'User';
    if (cmd.ownerUsername?.trim()) {
      const rec = this.store.findOrCreateVcsUser({
        username: cmd.ownerUsername.trim(),
        operatorId: cmd.operatorId,
        userTier: tier,
      });
      return this.store.toPublicAuthUser(rec);
    }
    if (tier === 'Admin') {
      return VCS_SYNC_SYSTEM_USER;
    }
    const defaultUser = this.store.listUsers().find((u) => u.userTier === 'User');
    return defaultUser
      ? this.store.toPublicAuthUser(defaultUser)
      : {
          id: 'VCS-REMOTE-USER',
          username: 'resident',
          operatorId: cmd.operatorId?.trim() || 'Remote Web Operator',
          role: 'Plant Operator',
          userTier: 'User',
          facilityAccess: 'MotorOps Workspace',
        };
  }

  private async executeRemoteCommand(cmd: VcsRemoteCommandPayload): Promise<boolean> {
    const actorUser = this.resolveActorUser(cmd);
    const actor = cmd.operatorId?.trim() || actorUser.operatorId;
    const tier = actorUser.userTier;
    const pl = cmd.payload ?? {};
    const sysId = cmd.systemId || '';

    const canAccess = !sysId || !this.store.db.scadaSystems[sysId]
      ? true
      : this.store.canUserAccessSystem(actorUser, sysId);

    switch (cmd.kind) {
      case 'CREATE_BLOCK': {
        if (tier !== 'Admin') return false;
        const r = this.store.createBlock(
          {
            name: String(pl.name ?? ''),
            controllerTag: typeof pl.controllerTag === 'string' ? pl.controllerTag : undefined,
            tankCount: pl.tankCount === 1 || pl.tankCount === 2 || pl.tankCount === 3 ? pl.tankCount : undefined,
            tankModel: typeof pl.tankModel === 'string' ? (pl.tankModel as never) : undefined,
            sourceName: typeof pl.sourceName === 'string' ? pl.sourceName : undefined,
            reserveName: typeof pl.reserveName === 'string' ? pl.reserveName : undefined,
            destName: typeof pl.destName === 'string' ? pl.destName : undefined,
            sourceCapacityLiters:
              typeof pl.sourceCapacityLiters === 'number' ? pl.sourceCapacityLiters : undefined,
            reserveCapacityLiters:
              typeof pl.reserveCapacityLiters === 'number' ? pl.reserveCapacityLiters : undefined,
            destCapacityLiters:
              typeof pl.destCapacityLiters === 'number' ? pl.destCapacityLiters : undefined,
          },
          actor,
          actorUser.id
        );
        return !('error' in r);
      }
      case 'DELETE_BLOCK': {
        if (tier !== 'Admin' || !canAccess) return false;
        return this.store.deleteBlock(sysId, actor);
      }
      case 'ADD_HOUSE': {
        if (tier !== 'Admin' || !canAccess) return false;
        const r = this.store.addHouseToBlock(
          sysId,
          {
            houseName: String(pl.houseName ?? ''),
            floorLabel: typeof pl.floorLabel === 'string' ? pl.floorLabel : undefined,
            unitLabel: typeof pl.unitLabel === 'string' ? pl.unitLabel : undefined,
            shortWindowLimitLiters:
              typeof pl.shortWindowLimitLiters === 'number' ? pl.shortWindowLimitLiters : undefined,
          },
          actor
        );
        return Boolean(r && !('error' in r));
      }
      case 'REMOVE_HOUSE': {
        if (tier !== 'Admin' || !canAccess) return false;
        const houseId = String(pl.houseId ?? '');
        if (!houseId) return false;
        return Boolean(this.store.removeHouseFromBlock(sysId, houseId, actor));
      }
      case 'TOGGLE_HOUSE_SUPPLY': {
        const houseId = String(pl.houseId ?? '');
        const drawingWater = Boolean(pl.drawingWater);
        if (!houseId || !canAccess) return false;
        const r = this.store.toggleHouseWaterSupply(sysId, houseId, drawingWater, actorUser);
        return !('error' in r);
      }
      case 'RESET_HOUSE_LIMIT': {
        if (tier !== 'Admin' || !canAccess) return false;
        const houseId = String(pl.houseId ?? '');
        if (!houseId) return false;
        return Boolean(this.store.resetHouseLimit(sysId, houseId, actor, tier));
      }
      case 'RESET_BLOCK': {
        if (tier !== 'Admin' || !canAccess) return false;
        return Boolean(this.store.resetDemoSystem(sysId));
      }
      case 'UPDATE_PROTECTION': {
        if (tier !== 'Admin' || !canAccess) return false;
        const r = this.store.updateProtectionConfig(
          sysId,
          pl as Partial<HardwareProtectionConfig>,
          actor,
          tier
        );
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'ALARM_ACTION': {
        const alarmId = String(pl.alarmId ?? '');
        const action = String(pl.action ?? '');
        if (action === 'resolve_all') {
          this.store.resolveAllAlarms(actor, actorUser);
          return true;
        }
        if (!alarmId) return false;
        if (action === 'acknowledge') return Boolean(this.store.acknowledgeAlarm(alarmId, actor));
        if (action === 'resolve') return Boolean(this.store.resolveAlarm(alarmId, actor));
        if (action === 'dismiss') return Boolean(this.store.dismissAlarm(alarmId, actor));
        return false;
      }
      case 'PUMP': {
        if (!canAccess) return false;
        const state: PumpRunState = pl.state === 'RUNNING' ? 'RUNNING' : 'STOPPED';
        const r = this.store.setPumpState(sysId, state, actor, tier);
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'VALVE': {
        if (!canAccess) return false;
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
        if (!canAccess) return false;
        const mode: OperatingMode = pl.mode === 'AUTO' ? 'AUTO' : 'MANUAL';
        const r = this.store.setOperatingMode(sysId, mode, actor, tier);
        if (r) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'DIRECTION': {
        if (!canAccess) return false;
        const dir: FlowDirection = pl.direction === 'REVERSE' ? 'REVERSE' : 'FORWARD';
        const r = this.store.setFlowDirection(sysId, dir, actor, tier);
        if (r) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'AUTO_CONFIG': {
        if (!canAccess) return false;
        const r = this.store.updateAutoControl(sysId, pl, actor, tier);
        if (r && !('error' in r)) {
          this.onHardwareCommand(sysId, r.command);
          return true;
        }
        return false;
      }
      case 'EMERGENCY_SHUTDOWN': {
        const res = this.store.emergencyShutdownAll(actor, actorUser);
        for (const item of res.commands) {
          this.onHardwareCommand(item.systemId, item.command);
        }
        return true;
      }
      case 'RESET_EMERGENCY': {
        const targetId =
          sysId ||
          Object.keys(this.store.db.scadaSystems).find((id) =>
            this.store.canUserAccessSystem(actorUser, id)
          ) ||
          '';
        if (!targetId || !this.store.canUserAccessSystem(actorUser, targetId)) return false;
        const r = this.store.resetEmergencyStop(targetId, actor);
        if (!r) return false;
        this.onHardwareCommand(targetId, r.command);
        return true;
      }
      case 'OTA_CONFIG': {
        if (tier !== 'Admin') return false;
        const deviceId = String(pl.deviceId ?? 'STAGE7-ESP32-01');
        const dev = (this.store.db.discoveredEsps ?? []).find(
          (d) =>
            d.deviceId.toUpperCase() === deviceId.toUpperCase() ||
            d.pairingCode.toUpperCase() === deviceId.toUpperCase()
        );
        if (dev && !this.store.canUserManageDevice(actorUser, dev)) return false;
        const targetSysId =
          sysId ||
          dev?.pairedSystemId ||
          Object.keys(this.store.db.scadaSystems).find((id) =>
            this.store.canUserAccessSystem(actorUser, id)
          ) ||
          '';
        if (!targetSysId || !this.store.canUserAccessSystem(actorUser, targetSysId)) return false;
        const cmdQueued = this.store.queueCommand(targetSysId, 'OTA_CONFIG', {
          ...(typeof pl.otaManifestUrl === 'string' && pl.otaManifestUrl.trim()
            ? { otaManifestUrl: pl.otaManifestUrl.trim() }
            : {}),
          ...(typeof pl.otaAutoEnabled === 'boolean' ? { otaAutoEnabled: pl.otaAutoEnabled } : {}),
          ...(typeof pl.backendUrl === 'string' && pl.backendUrl.trim()
            ? { backendUrl: pl.backendUrl.trim() }
            : {}),
          checkNow: Boolean(pl.checkNow),
          force: Boolean(pl.force),
        });
        this.onHardwareCommand(targetSysId, cmdQueued);
        return true;
      }
      case 'OTA_UPDATE': {
        if (tier !== 'Admin') return false;
        const deviceId = String(pl.deviceId ?? 'STAGE7-ESP32-01');
        const url = String(pl.url ?? pl.manifestUrl ?? '').trim();
        if (!url) return false;
        const dev = (this.store.db.discoveredEsps ?? []).find(
          (d) =>
            d.deviceId.toUpperCase() === deviceId.toUpperCase() ||
            d.pairingCode.toUpperCase() === deviceId.toUpperCase()
        );
        if (dev && !this.store.canUserManageDevice(actorUser, dev)) return false;
        const targetSysId =
          sysId ||
          dev?.pairedSystemId ||
          Object.keys(this.store.db.scadaSystems).find((id) =>
            this.store.canUserAccessSystem(actorUser, id)
          ) ||
          '';
        if (!targetSysId || !this.store.canUserAccessSystem(actorUser, targetSysId)) return false;
        const job = this.otaService?.deployRemoteUrlRelease({
          deviceId: dev?.deviceId ?? deviceId,
          deviceBoardType: dev?.boardType ?? 'ESP32',
          url,
          targetVersion: typeof pl.version === 'string' ? pl.version : 'latest',
        });
        if (pl.pauseAutoOta === true) {
          const pauseCmd = this.store.queueCommand(targetSysId, 'OTA_CONFIG', {
            otaAutoEnabled: false,
            checkNow: false,
            force: false,
          });
          this.onHardwareCommand(targetSysId, pauseCmd);
        }
        const cmdQueued = this.store.queueCommand(targetSysId, 'OTA_UPDATE', {
          ...(job ?? {}),
          url,
          manifestUrl: url,
          force: pl.force ?? true,
        });
        this.onHardwareCommand(targetSysId, cmdQueued);
        return true;
      }
      case 'REGISTER_USER': {
        const username = String(pl.username ?? cmd.ownerUsername ?? '').trim();
        const passwordHash = String(pl.passwordHash ?? '').trim();
        const displayName = typeof pl.displayName === 'string' ? pl.displayName.trim() : undefined;
        const email = typeof pl.email === 'string' ? pl.email.trim() : undefined;
        const phoneNumber = typeof pl.phoneNumber === 'string' ? pl.phoneNumber.trim() : undefined;
        const regTier: 'Admin' | 'User' =
          pl.userTier === 'Admin' || cmd.userTier === 'Admin' ? 'Admin' : 'User';
        const res = this.store.registerVcsSyncedUser({
          username,
          displayName,
          email,
          phoneNumber,
          userTier: regTier,
          passwordHash,
        });
        return Boolean(res?.changed);
      }
      case 'REQUEST_PASSWORD_OTP': {
        const requestId = String(pl.requestId ?? cmd.id ?? '').trim();
        const email = String(pl.email ?? '').trim();
        const username = typeof pl.username === 'string' ? pl.username.trim() : undefined;
        const tierOpt = pl.userTier === 'Admin' || pl.userTier === 'User' ? pl.userTier : undefined;
        const otpRes = this.store.createPasswordResetOtp({
          email,
          username,
          userTier: tierOpt,
        });
        let statusPayload: Record<string, unknown>;
        if ('error' in otpRes) {
          statusPayload = { ok: false, error: otpRes.error };
        } else {
          const mailRes = await sendPasswordResetOtpEmail({
            toEmail: otpRes.email,
            otpCode: otpRes.otpCode,
            username: otpRes.user.operatorId || otpRes.user.username,
          });
          statusPayload = {
            ok: true,
            maskedEmail: otpRes.maskedEmail,
            deliveryMode: mailRes.delivered ? 'EMAIL_SENT' : 'SERVER_LOG_ONLY',
            mailProvider: mailRes.provider,
            fromAddress: mailRes.fromAddress,
            emailConfigured: isEmailOtpConfigured(),
            message: mailRes.delivered
              ? `6-digit OTP sent to ${otpRes.maskedEmail} from ${mailRes.fromAddress ?? '@vcs.gsvee.in'}. Please check your Gmail Inbox or Spam folder.`
              : `Email dispatch unavailable (${mailRes.detail}) — OTP logged on backend console only.`,
          };
        }
        if (requestId) {
          await fetch(this.dataUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              recordKey: `${OTP_RES_PREFIX}${requestId}`,
              payloadJson: JSON.stringify(statusPayload),
            }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => null);
        }
        return false;
      }
      case 'RESET_PASSWORD_OTP': {
        const requestId = String(pl.requestId ?? cmd.id ?? '').trim();
        const email = String(pl.email ?? '').trim();
        const otpCode = String(pl.otpCode ?? '').trim();
        const newPassword = String(pl.newPassword ?? '');
        const username = typeof pl.username === 'string' ? pl.username.trim() : undefined;
        const tierOpt = pl.userTier === 'Admin' || pl.userTier === 'User' ? pl.userTier : undefined;
        const resetRes = this.store.verifyAndResetPassword({
          email,
          otpCode,
          newPassword,
          username,
          userTier: tierOpt,
        });
        const statusPayload =
          'error' in resetRes
            ? { ok: false, error: resetRes.error }
            : { ok: true, message: `Password updated for ${resetRes.user.username}.` };
        if (requestId) {
          await fetch(this.dataUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              recordKey: `${OTP_RES_PREFIX}${requestId}`,
              payloadJson: JSON.stringify(statusPayload),
            }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => null);
        }
        return !('error' in resetRes);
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
        const r = this.store.forgetEspWifi(actorUser, pairingCode);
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
      case 'SERVICE_CMD': {
        if (!sysId || !canAccess || tier !== 'Admin') return false;
        const action = typeof pl.action === 'string' ? pl.action.trim() : '';
        if (!action) return false;
        const result = this.store.runModServiceAction(
          sysId,
          {
            action: action as Parameters<StateStore['runModServiceAction']>[1]['action'],
            value: pl.value as string | number | boolean | undefined,
            cmd: typeof pl.cmd === 'string' ? pl.cmd : undefined,
            payload:
              pl.payload && typeof pl.payload === 'object' && !Array.isArray(pl.payload)
                ? (pl.payload as Record<string, unknown>)
                : undefined,
          },
          actor
        );
        if (!result) return false;
        this.onHardwareCommand(sysId, result.command);
        return true;
      }
      case 'UPDATE_SETTINGS': {
        if (tier !== 'Admin') return false;
        this.store.updateSettings(pl);
        return true;
      }
      default:
        return false;
    }
  }

  private async pollHardwareRelay(): Promise<number> {
    let ingested = 0;
    try {
      const records = await this.fetchCollectionRecords(this.relayUrl);
      const ackIds = new Set<string>();
      for (const rec of records) {
        if (rec.recordKey?.startsWith(HW_ACK_PREFIX)) {
          try {
            const parsed = JSON.parse(rec.payloadJson) as { id?: string };
            if (parsed.id) ackIds.add(parsed.id);
          } catch {
            // ignore malformed ack
          }
          await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
        }
      }

      for (const rec of records) {
        if (rec.recordKey?.startsWith(HW_CMD_PREFIX)) {
          const ageMs = rec.createdAt ? Date.now() - Date.parse(rec.createdAt) : 0;
          const cmdKeyId = rec.recordKey.slice(HW_CMD_PREFIX.length);
          if (ackIds.has(cmdKeyId) || ageMs > 90 * 1000) {
            await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
          }
          continue;
        }
        if (rec.recordKey?.startsWith(HW_TEL_PREFIX)) {
          try {
            const pkt = JSON.parse(rec.payloadJson) as HardwareTelemetryPacket;
            if (typeof pkt.voltageV === 'number' && typeof pkt.currentA === 'number') {
              const updated = this.store.ingestHardwareTelemetry(pkt);
              if (updated) {
                ingested += 1;
                const drained = this.store.drainCommands(updated.systemId);
                for (const cmd of drained) {
                  await this.publishHardwareRelayCommand(updated.systemId, cmd);
                }
              }
            }
          } catch {
            // ignore malformed hardware telemetry record
          }
          await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
        }
      }
    } catch {
      // Relay collection unreachable temporarily
    }
    return ingested;
  }

  public async pollRemoteCommands(): Promise<number> {
    if (this.pollInFlight || !this.isConfigured()) return 0;
    this.pollInFlight = true;
    let processed = 0;
    try {
      const records = await this.fetchCollectionRecords(this.dataUrl);
      const existingSnap = records.find((r) => r.recordKey === SNAPSHOT_KEY);
      if (existingSnap && !this.snapshotRecordId) {
        this.snapshotRecordId = existingSnap.id;
        this.snapshotRecordIds[SNAPSHOT_KEY] = existingSnap.id;
      }

      // Ingest standalone browser-created accounts (`acct_*`) before remote commands
      const acctRecords = records.filter((r) => r.recordKey?.startsWith(ACCT_PREFIX));
      const existingAuthRec = records.find((r) => r.recordKey === AUTH_DIRECTORY_KEY);
      let authDirHasAccount = new Set<string>();
      if (existingAuthRec) {
        try {
          const parsedDir = JSON.parse(existingAuthRec.payloadJson) as {
            accounts?: Array<{ username?: string; userTier?: string }>;
          };
          for (const a of parsedDir.accounts ?? []) {
            if (a.username) {
              authDirHasAccount.add(`${a.username.toLowerCase()}::${a.userTier ?? 'User'}`);
            }
          }
        } catch {
          // ignore malformed auth directory
        }
      }
      for (const rec of acctRecords) {
        try {
          const acc = JSON.parse(rec.payloadJson) as {
            username?: string;
            displayName?: string;
            operatorId?: string;
            email?: string;
            userTier?: 'Admin' | 'User';
            passwordHash?: string;
          };
          if (acc.username && acc.passwordHash) {
            const regRes = this.store.registerVcsSyncedUser({
              username: acc.username,
              displayName: acc.displayName ?? acc.operatorId,
              email: acc.email,
              userTier: acc.userTier,
              passwordHash: acc.passwordHash,
            });
            if (regRes?.changed) processed += 1;
            const keyTuple = `${acc.username.trim().toLowerCase()}::${acc.userTier === 'Admin' ? 'Admin' : 'User'}`;
            if (authDirHasAccount.has(keyTuple)) {
              await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
            }
          }
        } catch {
          // ignore malformed account record
        }
      }

      for (const rec of records) {
        if (rec.recordKey?.startsWith(OTP_RES_PREFIX)) {
          const ageMs = rec.createdAt ? Date.now() - Date.parse(rec.createdAt) : 0;
          if (ageMs > 2 * 60 * 1000) {
            await this.authFetch(`/api/v1/records/${rec.id}`, { method: 'DELETE' }).catch(() => null);
          }
        }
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

      const relayIngested = await this.pollHardwareRelay();
      processed += relayIngested;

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
