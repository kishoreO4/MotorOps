import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createEmptyBlockSystem,
  DEFAULT_SETTINGS,
  DEMO_PROJECTS,
  INITIAL_ACTIVITIES,
  INITIAL_ALARMS,
  INITIAL_NOTIFICATIONS,
  INITIAL_REPORTS,
  INITIAL_SCADA_SYSTEMS,
  INITIAL_TREND_POINTS,
  INITIAL_VALVE_LOGS,
} from '../data/demoData';
import { ApiError, apiRequest, getAuthToken, getWsUrl, setAuthToken } from '../services/apiClient';
import { hashPasswordBrowser, verifyPasswordBrowser } from '../utils/passwordCrypto';
import { toCurrentMa } from '../utils/waterMetrics';
import {
  nextSeqId,
  stepSimulatedSystemDetailed,
} from '../services/telemetryService';
import type {
  ActivityItem,
  AlarmCategory,
  AlarmItem,
  AlarmSeverity,
  AppSettings,
  AuthUser,
  AutoControlConfig,
  BlockDirectoryEntry,
  CustomTankFlowItem,
  CustomTankFlowKind,
  DiscoveredEspDevice,
  EquipmentItem,
  EspPlcChannel,
  FlowDirection,
  HardwareProtectionConfig,
  ModConfig,
  ModEspModuleSettings,
  NotificationItem,
  OperatingMode,
  PinAssignment,
  PlcChannelDirection,
  ProjectItem,
  PumpRunState,
  ReportItem,
  RouterNetworkSummary,
  ScadaSystemSnapshot,
  ScannedApDevice,
  TelemetryTrendPoint,
  TankFlowPlacement,
  ToastMessage,
  ValveEventLogEntry,
  ValveState,
  WifiInterfaceStatus,
  WorkspaceFacility,
} from '../types/domain';

const DEFAULT_MOD_CONFIG: ModConfig = {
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

export type ValveRole = 'suction' | 'discharge' | 'outlet';
export type BackendConnectionStatus = 'connecting' | 'connected' | 'offline';

const AUTH_STORAGE_KEY = 'motorops_gsv_auth_user';
const LAST_USER_STORAGE_KEY = 'motorops_last_user';
const USER_WS_CACHE_PREFIX = 'motorops_user_ws_';

function toUserWorkspaceKey(user: Pick<AuthUser, 'id' | 'username' | 'userTier'>): string {
  const tier = user.userTier === 'Admin' ? 'Admin' : 'User';
  if (user.id === 'USR-2' || (user.username.trim() === '12345678' && tier === 'Admin')) {
    return 'workspace_snapshot';
  }
  const clean =
    user.username
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'user';
  return `ws_${clean}_${tier.toLowerCase()}`;
}

function loadUserLocalScadaCache(user: AuthUser | null): Record<string, ScadaSystemSnapshot> {
  if (!user) return {};
  try {
    const raw = window.localStorage.getItem(`${USER_WS_CACHE_PREFIX}${toUserWorkspaceKey(user)}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { scadaSystems?: Record<string, ScadaSystemSnapshot> };
    return parsed?.scadaSystems && typeof parsed.scadaSystems === 'object'
      ? parsed.scadaSystems
      : {};
  } catch {
    return {};
  }
}

function saveUserLocalScadaCache(
  user: AuthUser | null,
  systems: Record<string, ScadaSystemSnapshot>
): void {
  if (!user) return;
  try {
    window.localStorage.setItem(
      `${USER_WS_CACHE_PREFIX}${toUserWorkspaceKey(user)}`,
      JSON.stringify({ scadaSystems: systems, updatedAt: new Date().toISOString() })
    );
  } catch {
    // ignore storage quota errors
  }
}

function saveLastUser(user: AuthUser) {
  try {
    window.localStorage.setItem(
      LAST_USER_STORAGE_KEY,
      JSON.stringify({
        username: user.operatorId || user.username,
        userTier: resolveUserTier(user),
      })
    );
  } catch {
    // ignore storage errors
  }
}

function resolveUserTier(user: AuthUser | null): 'Admin' | 'User' {
  if (!user) return 'User';
  if (user.userTier) return user.userTier;
  return user.role === 'SCADA Administrator' || user.role === 'Electrical Engineer'
    ? 'Admin'
    : 'User';
}

function loadStoredUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

interface CachedAuthAccount {
  id?: string;
  username: string;
  operatorId: string;
  userTier: 'Admin' | 'User';
  role: AuthUser['role'];
  passwordHash: string;
  email?: string;
  emailMask?: string;
  hasEmail?: boolean;
  phoneMask?: string;
  hasPhone?: boolean;
  facilityAccess?: string;
  assignedSystemId?: string;
  assignedHouseId?: string;
}

function normalizeClientGmail(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254) return null;
  if (!/^[^\s@]+@(gmail\.com|googlemail\.com)$/i.test(trimmed)) return null;
  return trimmed;
}

function maskClientEmail(normalized: string): string {
  const clean = normalized.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '••••';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) return `${local[0] ?? '•'}••••@${domain}`;
  return `${local.slice(0, 2)}••••${local.slice(-2)}@${domain}`;
}

async function pollVcsOtpResponse(
  vcsUrl: string,
  requestId: string
): Promise<Record<string, unknown> | null> {
  const key = `otp_res_${requestId}`;
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise((resolve) => window.setTimeout(resolve, 800));
    try {
      const res = await fetch(vcsUrl, { headers: { Accept: 'application/json' } });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: Array<{ recordKey?: string | null; payloadJson?: string }>;
      };
      const match = (json.data ?? []).find((r) => r.recordKey === key);
      if (match?.payloadJson) {
        return JSON.parse(match.payloadJson) as Record<string, unknown>;
      }
    } catch {
      // keep polling until timeout
    }
  }
  return null;
}

function playAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [880, 660].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.08, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.11);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.11);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 400);
  } catch {
    // Ignore blocked audio context in restricted browsers
  }
}

function sendDesktopNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;
  try {
    new window.Notification(title, { body });
  } catch {
    // Ignore browser notification restrictions
  }
}

const OFFLINE_ACCOUNTS_V2_KEY = 'motorops_offline_accounts_v2';
const LEGACY_OFFLINE_ACCOUNTS_KEY = 'motorops_offline_accounts';

function toVcsAccountKey(username: string, userTier: 'Admin' | 'User'): string {
  const clean =
    username
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'user';
  return `acct_${clean}_${userTier.toLowerCase()}`;
}

async function loadLocalCachedAccounts(): Promise<CachedAuthAccount[]> {
  const list: CachedAuthAccount[] = [];
  try {
    const rawV2 = window.localStorage.getItem(OFFLINE_ACCOUNTS_V2_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.username === 'string' && typeof item.passwordHash === 'string') {
            list.push(item as CachedAuthAccount);
          }
        }
      }
    }
    const rawLegacy = window.localStorage.getItem(LEGACY_OFFLINE_ACCOUNTS_KEY);
    if (rawLegacy) {
      const legacy = JSON.parse(rawLegacy) as Array<{
        username?: string;
        password?: string;
        userTier?: 'Admin' | 'User';
      }>;
      if (Array.isArray(legacy) && legacy.length > 0) {
        for (const item of legacy) {
          if (!item?.username || !item?.password) continue;
          const tier: 'Admin' | 'User' = item.userTier === 'Admin' ? 'Admin' : 'User';
          const exists = list.some(
            (a) => a.username.toLowerCase() === item.username!.trim().toLowerCase() && a.userTier === tier
          );
          if (!exists) {
            list.push({
              username: item.username.trim(),
              operatorId: item.username.trim(),
              userTier: tier,
              role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
              passwordHash: await hashPasswordBrowser(item.password),
            });
          }
        }
        window.localStorage.setItem(OFFLINE_ACCOUNTS_V2_KEY, JSON.stringify(list));
      }
      window.localStorage.removeItem(LEGACY_OFFLINE_ACCOUNTS_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return list;
}

function saveLocalCachedAccount(account: CachedAuthAccount): void {
  try {
    const raw = window.localStorage.getItem(OFFLINE_ACCOUNTS_V2_KEY);
    const existing = raw ? (JSON.parse(raw) as CachedAuthAccount[]) : [];
    const list = Array.isArray(existing) ? existing : [];
    const idx = list.findIndex(
      (a) =>
        a.username.toLowerCase() === account.username.toLowerCase() &&
        a.userTier === account.userTier
    );
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...account };
    } else {
      list.push(account);
    }
    window.localStorage.setItem(OFFLINE_ACCOUNTS_V2_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

async function fetchVcsAccounts(vcsUrl: string): Promise<CachedAuthAccount[]> {
  try {
    const res = await fetch(vcsUrl, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{ recordKey?: string | null; payloadJson?: string }>;
    };
    const records = Array.isArray(json.data) ? json.data : [];
    const byKey = new Map<string, CachedAuthAccount>();

    const dirRec = records.find((r) => r.recordKey === 'auth_directory');
    if (dirRec?.payloadJson) {
      const parsed = JSON.parse(dirRec.payloadJson) as { accounts?: CachedAuthAccount[] };
      for (const acc of parsed.accounts ?? []) {
        if (acc?.username && acc?.passwordHash) {
          byKey.set(`${acc.username.toLowerCase()}::${acc.userTier}`, acc);
        }
      }
    }

    for (const rec of records) {
      if (!rec.recordKey?.startsWith('acct_') || !rec.payloadJson) continue;
      try {
        const acc = JSON.parse(rec.payloadJson) as CachedAuthAccount;
        if (acc?.username && acc?.passwordHash) {
          const k = `${acc.username.toLowerCase()}::${acc.userTier === 'Admin' ? 'Admin' : 'User'}`;
          if (!byKey.has(k)) byKey.set(k, acc);
        }
      } catch {
        // ignore malformed account record
      }
    }

    return Array.from(byKey.values());
  } catch {
    return [];
  }
}

function buildInitialBlockTrends(): Record<string, TelemetryTrendPoint[]> {
  return {};
}

export interface CreateBlockInput {
  name: string;
  controllerTag?: string;
  tankCount?: 1 | 2 | 3;
  tankModel?:
    | 'ONE_VALVE_FILL'
    | 'TWO_VALVE_ISOLATION'
    | 'FILL_WITH_BYPASS'
    | 'DUAL_TRANSFER'
    | 'DUAL_SINGLE_VALVE'
    | 'DUAL_BYPASS_FEED'
    | 'TRIPLE_CASCADE'
    | 'TRIPLE_DIRECT_SPLIT'
    | 'TRIPLE_BYPASS_LOOP';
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
}

export interface CreateHouseInput {
  houseName: string;
  floorLabel?: string;
  unitLabel?: string;
  shortWindowLimitLiters?: number;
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

export interface PasswordOtpRequestResult {
  ok: boolean;
  maskedEmail: string;
  deliveryMode: 'EMAIL_SENT' | 'SERVER_LOG_ONLY';
  mailProvider: string;
  fromAddress?: string;
  message: string;
  devOtp?: string;
}

export interface CloudOtaJobItem {
  jobId: string;
  deviceId: string;
  releaseId: string;
  boardType: string;
  targetVersion: string;
  downloadPath: string;
  downloadUrl?: string;
  deliveryMode: string;
  status: 'QUEUED' | 'DOWNLOADING' | 'FLASHING' | 'VERIFIED' | 'FAILED';
  progressPct: number;
  errorMessage?: string;
  updatedAt: string;
}

interface AppContextValue {
  currentUser: AuthUser | null;
  userTier: 'Admin' | 'User';
  signInWithCredentials: (username: string, password: string, userTier?: 'Admin' | 'User') => Promise<void>;
  registerAccount: (
    gmail: string,
    password: string,
    userTier: 'Admin' | 'User',
    displayName?: string
  ) => Promise<void>;
  requestPasswordResetOtp: (params: {
    email: string;
    username?: string;
    userTier?: 'Admin' | 'User';
  }) => Promise<PasswordOtpRequestResult>;
  resetPasswordWithOtp: (params: {
    email: string;
    otpCode: string;
    newPassword: string;
    username?: string;
    userTier?: 'Admin' | 'User';
  }) => Promise<void>;
  updateUserProfile: (patch: {
    displayName?: string;
    username?: string;
    email?: string | null;
    phoneNumber?: string | null;
    avatarUrl?: string | null;
  }) => Promise<AuthUser>;
  logout: () => void;

  backendStatus: BackendConnectionStatus;
  vcsCloudConnected: boolean;
  pushVcsRemoteCommand: (
    kind: VcsRemoteCommandKind,
    systemId?: string,
    payload?: Record<string, unknown>
  ) => Promise<boolean>;
  hardwareConnected: boolean;
  blockDirectory: BlockDirectoryEntry[];
  discoveredEsps: DiscoveredEspDevice[];
  otaJobs: CloudOtaJobItem[];
  scannedAps: ScannedApDevice[];
  wifiStatus: WifiInterfaceStatus | null;
  assignUserHouse: (systemId: string, houseId: string) => Promise<void>;
  toggleHouseSupply: (systemId: string, houseId: string, drawingWater: boolean) => Promise<void>;
  scanForEsps: () => Promise<DiscoveredEspDevice[]>;
  refreshWifiStatus: () => Promise<WifiInterfaceStatus | null>;
  enableWifiRadio: () => Promise<{
    enabled: boolean;
    message: string;
    openedSettings?: boolean;
    status: WifiInterfaceStatus;
  }>;
  scanWifiDevices: () => Promise<{
    wifiStatus: WifiInterfaceStatus;
    apDevices: ScannedApDevice[];
    pairedDevices: DiscoveredEspDevice[];
  }>;
  pairWifiDevice: (params: {
    ssid: string;
    apPassword?: string;
    authentication?: string;
    systemId?: string;
    houseId?: string;
    scope?: 'BLOCK' | 'HOUSE';
  }) => Promise<{
    apSsid: string;
    previousSsid?: string;
    routerNetworks?: RouterNetworkSummary[];
    lanServerUrl: string;
    device: DiscoveredEspDevice;
  }>;
  assignDevicePins: (pairingCode: string, pinAssignments: PinAssignment[]) => Promise<DiscoveredEspDevice>;
  provisionWifiRouter: (params: {
    routerSsid: string;
    routerPassword: string;
    serverUrl?: string;
    apSsid?: string;
    previousSsid?: string;
  }) => Promise<{ reconnectedSsid: string; serverUrl: string }>;
  cancelWifiPairing: () => Promise<void>;
  pairEspDevice: (params: {
    pairingCode: string;
    systemId?: string;
    houseId?: string;
    scope?: 'BLOCK' | 'HOUSE';
  }) => Promise<DiscoveredEspDevice | null>;
  connectDirectDevice: (params: {
    ipOrHost?: string;
    pairingCode?: string;
    systemId?: string;
    houseId?: string;
    scope?: 'BLOCK' | 'HOUSE';
  }) => Promise<DiscoveredEspDevice | null>;
  forgetEspWifi: (pairingCode: string) => Promise<{
    ok: boolean;
    directSent?: boolean;
    queuedForSystemId?: string | null;
    message: string;
  }>;
  removeEspDevice: (pairingCode: string) => Promise<void>;

  facilities: WorkspaceFacility[];
  selectedFacility: WorkspaceFacility | null;
  setSelectedFacilityId: (id: string) => void;

  equipment: EquipmentItem[];
  scadaSystems: Record<string, ScadaSystemSnapshot>;
  selectedSystemId: string;
  setSelectedSystemId: (id: string) => void;
  activeScadaSystem: ScadaSystemSnapshot | null;
  trendHistory: TelemetryTrendPoint[];
  blockTrends: Record<string, TelemetryTrendPoint[]>;

  addBlock: (input: CreateBlockInput) => Promise<ScadaSystemSnapshot | null>;
  deleteBlock: (systemId: string) => Promise<void>;
  addHouse: (systemId: string, input: CreateHouseInput) => Promise<void>;
  removeHouse: (systemId: string, houseId: string) => Promise<void>;

  setValveState: (systemId: string, valveRole: ValveRole, nextState: ValveState) => void;
  setCustomValveState: (systemId: string, valveId: string, nextState: ValveState) => void;
  controlPlcChannel: (
    systemId: string,
    channelId: string,
    patch: { active?: boolean; overrideMode?: 'AUTO' | 'FORCED'; pin?: string; activeLow?: boolean }
  ) => Promise<void>;
  addPlcChannel: (
    systemId: string,
    input: { tag?: string; label: string; direction: PlcChannelDirection; pin: string; active?: boolean }
  ) => Promise<void>;
  removePlcChannel: (systemId: string, channelId: string) => Promise<void>;
  setPumpState: (systemId: string, nextState: PumpRunState) => void;
  emergencyShutdown: () => Promise<void>;
  releaseEmergencyStop: () => Promise<void>;
  resetEmergencyStop: (systemId: string) => Promise<void>;
  setOperatingMode: (systemId: string, nextMode: OperatingMode) => void;
  setFlowDirection: (systemId: string, nextDirection: FlowDirection) => void;
  updateAutoControl: (systemId: string, patch: Partial<AutoControlConfig>) => void;
  updateProtectionConfig: (systemId: string, patch: Partial<HardwareProtectionConfig>) => void;
  zeroBlockReadings: (systemId: string) => void;
  triggerHouseBurst: (systemId: string, houseId: string, burstLiters?: number) => void;
  resetHouseLimit: (systemId: string, houseId: string) => void;
  valveLogs: ValveEventLogEntry[];
  clearValveLogs: () => void;

  alarms: AlarmItem[];
  acknowledgeAlarm: (alarmId: string) => void;
  resolveAlarm: (alarmId: string) => void;
  resolveAllAlarms: () => void;
  dismissAlarm: (alarmId: string) => void;

  reports: ReportItem[];
  projects: ProjectItem[];
  createProject: (project: Omit<ProjectItem, 'id' | 'lastUpdated'>) => void;

  activities: ActivityItem[];
  notifications: NotificationItem[];
  markAllNotificationsRead: () => void;

  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  sendTestNotification: (override?: Partial<AppSettings>) => void;

  modConfig: ModConfig;
  modUnlocked: boolean;
  modAccessScope: 'admin' | 'developer';
  unlockMod: (password: string, scope?: 'admin' | 'developer') => Promise<void>;
  lockMod: (silent?: boolean) => void;
  loadModState: () => Promise<{ modConfig: ModConfig; discoveredEsps: DiscoveredEspDevice[] }>;
  updateModConfig: (patch: {
    disabledSections?: Partial<ModConfig['disabledSections']>;
    hiddenOptions?: Partial<ModConfig['hiddenOptions']>;
    espModules?: Record<string, ModEspModuleSettings>;
  }) => Promise<ModConfig>;
  upsertModEspModule: (input: {
    moduleId?: string;
    name: string;
    boardType?: ModEspModuleSettings['boardType'];
    enabled?: boolean;
    systemId?: string;
    ipAddress?: string;
    macAddress?: string;
    features?: Partial<ModEspModuleSettings['features']>;
    pinAssignments?: PinAssignment[];
  }) => Promise<{ module: ModEspModuleSettings; device: DiscoveredEspDevice; modConfig: ModConfig }>;
  removeModEspModule: (moduleId: string) => Promise<ModConfig>;
  updateModDevicePins: (
    pairingCode: string,
    pinAssignments: PinAssignment[]
  ) => Promise<DiscoveredEspDevice>;
  updateModDeviceMetadata: (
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
    }
  ) => Promise<DiscoveredEspDevice>;
  modFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
  sendModDeviceCommand: (
    moduleId: string,
    action: 'REBOOT' | 'SYNC_CONFIG' | 'FORGET_WIFI',
    ipAddress?: string
  ) => Promise<string>;
  upsertModTankValve: (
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
    }
  ) => Promise<{ system: ScadaSystemSnapshot; item: CustomTankFlowItem }>;
  removeModTankValve: (systemId: string, valveId: string) => Promise<ScadaSystemSnapshot>;
  runModServiceAction: (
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
    }
  ) => Promise<string | void>;

  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(loadStoredUser);
  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);
  const [backendStatus, setBackendStatus] = useState<BackendConnectionStatus>('connecting');
  const [vcsCloudConnected, setVcsCloudConnected] = useState(false);
  const [hardwareConnected, setHardwareConnected] = useState(false);
  const [blockDirectory, setBlockDirectory] = useState<BlockDirectoryEntry[]>([]);
  const [discoveredEsps, setDiscoveredEsps] = useState<DiscoveredEspDevice[]>([]);
  const [cloudOtaJobs, setCloudOtaJobs] = useState<CloudOtaJobItem[]>([]);
  const discoveredEspsRef = useRef(discoveredEsps);
  useEffect(() => {
    discoveredEspsRef.current = discoveredEsps;
  }, [discoveredEsps]);
  const [scannedAps, setScannedAps] = useState<ScannedApDevice[]>([]);
  const [wifiStatus, setWifiStatus] = useState<WifiInterfaceStatus | null>(null);

  const [selectedFacilityId, setSelectedFacilityId] = useState<string>('');
  const [scadaSystems, setScadaSystems] = useState<Record<string, ScadaSystemSnapshot>>(() => {
    const stored = loadStoredUser();
    if (!stored) return {};
    const isPrimaryStored =
      stored.id === 'USR-2' || (stored.username.trim() === '12345678' && resolveUserTier(stored) === 'Admin');
    const cached = loadUserLocalScadaCache(stored);
    if (Object.keys(cached).length > 0) {
      if (isPrimaryStored) return cached;
      // Strip any previously leaked primary facility blocks from non-primary localStorage cache
      const primaryBlockIds = new Set(['BLK-T1-M1', 'BLK-T1-M2', 'BLK-T1-M3', 'BLK-T3-M3', 'BLK-XAFDAEFESFS']);
      const filtered: Record<string, ScadaSystemSnapshot> = {};
      for (const [k, v] of Object.entries(cached)) {
        if (!primaryBlockIds.has(k) && (!v.ownerUserId || v.ownerUserId === stored.id)) {
          filtered[k] = v;
        }
      }
      return filtered;
    }
    return isPrimaryStored ? INITIAL_SCADA_SYSTEMS : {};
  });
  const scadaSystemsRef = useRef(scadaSystems);
  const stateHydratedRef = useRef(false);
  const seenCriticalAlarmsRef = useRef<Set<string> | null>(null);
  const prevHardwareLiveRef = useRef(false);
  const tankZoneStateRef = useRef<Record<string, 'normal' | 'low' | 'high'>>({});
  const cutoffHouseIdsRef = useRef<Set<string> | null>(null);
  const lastLocalBlockAddAtRef = useRef<number>(0);
  useEffect(() => {
    scadaSystemsRef.current = scadaSystems;
    if (currentUser && backendStatus !== 'connected') {
      saveUserLocalScadaCache(currentUser, scadaSystems);
    }
  }, [backendStatus, currentUser, scadaSystems]);

  const [selectedSystemId, setSelectedSystemIdState] = useState<string>('');
  const setSelectedSystemId = useCallback((id: string) => {
    setSelectedSystemIdState(id);
    setSelectedFacilityId(id);
  }, []);
  const [trendHistory, setTrendHistory] = useState<TelemetryTrendPoint[]>(INITIAL_TREND_POINTS);
  const [blockTrends, setBlockTrends] = useState<Record<string, TelemetryTrendPoint[]>>(
    buildInitialBlockTrends
  );
  const [valveLogs, setValveLogs] = useState<ValveEventLogEntry[]>(INITIAL_VALVE_LOGS);
  const [alarms, setAlarms] = useState<AlarmItem[]>(INITIAL_ALARMS);
  const [reports, setReports] = useState<ReportItem[]>(INITIAL_REPORTS);
  const [projects, setProjects] = useState<ProjectItem[]>(DEMO_PROJECTS);
  const [activities, setActivities] = useState<ActivityItem[]>(INITIAL_ACTIVITIES);
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = window.localStorage.getItem('motorops_settings_v1');
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
    try {
      window.localStorage.setItem('motorops_settings_v1', JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);
  const [modConfig, setModConfig] = useState<ModConfig>(DEFAULT_MOD_CONFIG);
  const modConfigRef = useRef(modConfig);
  useEffect(() => {
    modConfigRef.current = modConfig;
  }, [modConfig]);
  const [modToken, setModToken] = useState<string | null>(null);
  const [modAccessScope, setModAccessScope] = useState<'admin' | 'developer'>('admin');
  const preDeveloperAuthRef = useRef<{ token: string | null; user: AuthUser | null } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const userTier = useMemo(() => resolveUserTier(currentUser), [currentUser]);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = nextSeqId('toast');
    setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
    if ((toast.variant === 'error' || toast.variant === 'warning') && settingsRef.current.notifySoundAlerts) {
      playAlertChime();
    }
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addActivity = useCallback(
    (action: string, target: string, category: ActivityItem['category']) => {
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const actorLabel = currentUser ? currentUser.operatorId : 'Operator';
      setActivities((prev) => [
        {
          id: nextSeqId('ACT'),
          timestamp,
          actor: actorLabel,
          action,
          target,
          category,
        },
        ...prev.slice(0, 14),
      ]);
    },
    [currentUser]
  );

  const pushLocalStrictAlarm = useCallback(
    (params: {
      category: AlarmCategory;
      severity: AlarmSeverity;
      equipmentId: string;
      equipmentName: string;
      description: string;
      notifTitle: string;
      notifDetail: string;
    }) => {
      const nowLabel = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setAlarms((prev) => [
        {
          id: nextSeqId('ALM'),
          category: params.category,
          severity: params.severity,
          equipmentId: params.equipmentId,
          equipmentName: params.equipmentName,
          description: params.description,
          timestamp: nowLabel,
          status: 'Active',
          isSimulated: false,
        },
        ...prev.slice(0, 49),
      ]);
      setNotifications((prev) => [
        {
          id: nextSeqId('NOTIF'),
          title: params.notifTitle,
          detail: params.notifDetail,
          timestamp: shortTime,
          read: false,
          severity: params.severity === 'Critical' ? 'critical' : 'warning',
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  const checkLocalAdminOverride = useCallback(
    (sys: ScadaSystemSnapshot, settingKey: string, settingLabel: string) => {
      const actor = currentUser?.operatorId ?? 'User';
      if (userTier === 'Admin') {
        const managed = sys.autoControl.adminManagedKeys ?? [];
        return {
          ...sys.autoControl,
          adminManagedKeys: managed.includes(settingKey) ? managed : [...managed, settingKey],
          lastAdminEditor: actor,
          lastAdminEditAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
      }
      const managed = sys.autoControl.adminManagedKeys ?? [];
      if (managed.includes(settingKey) || managed.length > 0) {
        const adminActor = sys.autoControl.lastAdminEditor ?? 'Admin / Manager';
        pushLocalStrictAlarm({
          category: 'ADMIN_SETTING_OVERRIDE',
          severity: 'Warning',
          equipmentId: sys.systemId,
          equipmentName: `${sys.blockCode} Block`,
          description: `Normal user "${actor}" changed ${settingLabel} configured by ${adminActor}.`,
          notifTitle: `Admin Setting Changed (${sys.blockCode})`,
          notifDetail: `${actor} altered ${settingLabel} set by ${adminActor}.`,
        });
      }
      return sys.autoControl;
    },
    [currentUser, pushLocalStrictAlarm, userTier]
  );

  // Hydrate initial workspace & maintain live WebSocket link with Backend
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const hydrateFromRest = async () => {
      try {
        const data = await apiRequest<{
          authUser?: AuthUser;
          scadaSystems?: Record<string, ScadaSystemSnapshot>;
          trendHistory?: TelemetryTrendPoint[];
          blockTrends?: Record<string, TelemetryTrendPoint[]>;
          valveLogs?: ValveEventLogEntry[];
          alarms?: AlarmItem[];
          reports?: ReportItem[];
          projects?: ProjectItem[];
          activities?: ActivityItem[];
          notifications?: NotificationItem[];
          settings?: AppSettings;
          modConfig?: ModConfig;
          discoveredEsps?: DiscoveredEspDevice[];
          blockDirectory?: BlockDirectoryEntry[];
        }>('/api/workspace');
        if (cancelled) return;
        if (data.authUser) {
          const nextUser: AuthUser = {
            ...data.authUser,
            userTier: resolveUserTier(data.authUser),
          };
          setCurrentUser((prev) => {
            if (
              prev &&
              prev.id === nextUser.id &&
              prev.username === nextUser.username &&
              prev.operatorId === nextUser.operatorId &&
              prev.userTier === nextUser.userTier &&
              prev.facilityAccess === nextUser.facilityAccess &&
              prev.avatarUrl === nextUser.avatarUrl
            ) {
              return prev;
            }
            saveLastUser(nextUser);
            try {
              window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextUser));
            } catch {
              // ignore storage errors
            }
            return nextUser;
          });
        }
        if (data.scadaSystems) setScadaSystems(data.scadaSystems);
        if (data.trendHistory) setTrendHistory(data.trendHistory);
        if (data.blockTrends) setBlockTrends(data.blockTrends);
        if (data.valveLogs) setValveLogs(data.valveLogs);
        if (data.alarms) {
          if (!stateHydratedRef.current) {
            seenCriticalAlarmsRef.current = new Set(data.alarms.map((a) => a.id));
          }
          setAlarms(data.alarms);
        }
        if (data.reports) setReports(data.reports);
        if (data.projects) setProjects(data.projects);
        if (data.activities) setActivities(data.activities);
        if (data.notifications) setNotifications(data.notifications);
        if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
        if (data.modConfig) setModConfig(data.modConfig);
        if (data.discoveredEsps) setDiscoveredEsps(data.discoveredEsps);
        if (data.blockDirectory) setBlockDirectory(data.blockDirectory);
        if (!stateHydratedRef.current) {
          stateHydratedRef.current = true;
        }
        setBackendStatus('connected');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthToken(null);
          setCurrentUser(null);
          try {
            window.localStorage.removeItem(AUTH_STORAGE_KEY);
          } catch {
            // ignore
          }
          return;
        }
        if (!cancelled) setBackendStatus('offline');
      }
    };

    const connectWs = () => {
      if (cancelled) return;
      try {
        ws = new WebSocket(getWsUrl());
        ws.onopen = () => {
          if (!cancelled) setBackendStatus('connected');
        };
        ws.onmessage = (event) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(event.data as string) as {
              type?: string;
              data?: {
                scadaSystems?: Record<string, ScadaSystemSnapshot>;
                trendHistory?: TelemetryTrendPoint[];
                blockTrends?: Record<string, TelemetryTrendPoint[]>;
                valveLogs?: ValveEventLogEntry[];
                alarms?: AlarmItem[];
                reports?: ReportItem[];
                projects?: ProjectItem[];
                activities?: ActivityItem[];
                notifications?: NotificationItem[];
                settings?: AppSettings;
                modConfig?: ModConfig;
                discoveredEsps?: DiscoveredEspDevice[];
                blockDirectory?: BlockDirectoryEntry[];
                hardwareConnected?: boolean;
              };
            };
            const d = msg.data;
            if (!d) return;
            if (d.scadaSystems) setScadaSystems(d.scadaSystems);
            if (d.trendHistory) setTrendHistory(d.trendHistory);
            if (d.blockTrends) setBlockTrends(d.blockTrends);
            if (d.valveLogs) setValveLogs(d.valveLogs);
            if (d.alarms) setAlarms(d.alarms);
            if (d.reports) setReports(d.reports);
            if (d.projects) setProjects(d.projects);
            if (d.activities) setActivities(d.activities);
            if (d.notifications) setNotifications(d.notifications);
            if (d.settings) setSettings({ ...DEFAULT_SETTINGS, ...d.settings });
            if (d.modConfig) setModConfig(d.modConfig);
            if (d.discoveredEsps) setDiscoveredEsps(d.discoveredEsps);
            if (d.blockDirectory) setBlockDirectory(d.blockDirectory);
            if (typeof d.hardwareConnected === 'boolean') {
              setHardwareConnected(d.hardwareConnected);
            }
          } catch {
            // ignore malformed WS frames
          }
        };
        ws.onerror = () => {
          if (!cancelled) setBackendStatus('offline');
        };
        ws.onclose = () => {
          if (cancelled) return;
          setBackendStatus('offline');
          reconnectTimer = window.setTimeout(connectWs, 3000);
        };
      } catch {
        if (!cancelled) setBackendStatus('offline');
      }
    };

    const reconnectAll = () => {
      if (cancelled) return;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // ignore close errors
        }
      }
      void hydrateFromRest();
      connectWs();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        reconnectAll();
      }
    };

    window.addEventListener('online', reconnectAll);
    window.addEventListener('motorops:endpoint-changed', reconnectAll);
    document.addEventListener('visibilitychange', handleVisibility);

    void hydrateFromRest();
    connectWs();

    return () => {
      cancelled = true;
      window.removeEventListener('online', reconnectAll);
      window.removeEventListener('motorops:endpoint-changed', reconnectAll);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [currentUser]);

  const vcsDataUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.hostname === 'vcs.gsvee.in') {
      return '/sites/motorops/data/motorops-data';
    }
    return 'https://vcs.gsvee.in/sites/motorops/data/motorops-data';
  }, []);

  const pushVcsRemoteCommand = useCallback(
    async (
      kind: VcsRemoteCommandKind,
      systemId?: string,
      payload?: Record<string, unknown>
    ): Promise<boolean> => {
      if (!currentUser) return false;
      try {
        const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const body = {
          id: cmdId,
          kind,
          systemId,
          payload: payload ?? {},
          ownerUsername: currentUser.username,
          operatorId: currentUser.operatorId ?? 'Remote Web Operator',
          userTier,
          createdAt: new Date().toISOString(),
        };
        const res = await fetch(vcsDataUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ recordKey: cmdId, payloadJson: JSON.stringify(body) }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    [currentUser, userTier, vcsDataUrl]
  );

  // When running without a direct local/LAN backend (e.g. from https://vcs.gsvee.in/sites/motorops/),
  // subscribe to the live VCS cloud collection snapshot scoped strictly to the signed-in user.
  useEffect(() => {
    if (!currentUser || backendStatus === 'connected') {
      return;
    }
    let cancelled = false;

    const pollVcsSnapshot = async () => {
      try {
        const res = await fetch(vcsDataUrl, { headers: { Accept: 'application/json' } });
        if (!res.ok || cancelled) {
          if (!cancelled) setVcsCloudConnected(false);
          return;
        }
        const json = (await res.json()) as {
          data?: Array<{ recordKey?: string | null; payloadJson?: string; updatedAt?: string }>;
        };
        const records = Array.isArray(json.data) ? json.data : [];
        const heartbeatRec = records.find((r) => r.recordKey === 'workspace_snapshot');
        type VcsSnapShape = {
          updatedAt?: string;
          hardwareConnected?: boolean;
          scadaSystems?: Record<string, ScadaSystemSnapshot>;
          blockTrends?: Record<string, TelemetryTrendPoint[]>;
          trendHistory?: TelemetryTrendPoint[];
          valveLogs?: ValveEventLogEntry[];
          alarms?: AlarmItem[];
          reports?: ReportItem[];
          activities?: ActivityItem[];
          notifications?: NotificationItem[];
          settings?: AppSettings;
          modConfig?: ModConfig;
          discoveredEsps?: DiscoveredEspDevice[];
          blockDirectory?: BlockDirectoryEntry[];
          otaJobs?: CloudOtaJobItem[];
        };
        let primarySnap: VcsSnapShape | null = null;
        let backendHeartbeatFresh = false;
        if (heartbeatRec?.payloadJson) {
          try {
            primarySnap = JSON.parse(heartbeatRec.payloadJson) as VcsSnapShape;
            const hbAge = primarySnap.updatedAt
              ? Date.now() - Date.parse(primarySnap.updatedAt)
              : Number.MAX_SAFE_INTEGER;
            backendHeartbeatFresh = Number.isFinite(hbAge) && hbAge <= 25000;
          } catch {
            primarySnap = null;
            backendHeartbeatFresh = false;
          }
        }
        setVcsCloudConnected(backendHeartbeatFresh);

        const targetRecordKey = toUserWorkspaceKey({
          id: currentUser.id,
          username: currentUser.username,
          userTier,
        });
        const snapRec = records.find((r) => r.recordKey === targetRecordKey);
        let userSnap: VcsSnapShape | null = null;
        if (snapRec?.payloadJson) {
          try {
            userSnap = JSON.parse(snapRec.payloadJson) as VcsSnapShape;
          } catch {
            userSnap = null;
          }
        }
        const isPrimaryVcsUser = targetRecordKey === 'workspace_snapshot';
        const snap = isPrimaryVcsUser ? (userSnap ?? primarySnap) : userSnap;
        if (!snap || cancelled) return;

        const mergedSystems: Record<string, ScadaSystemSnapshot> = {
          ...(snap.scadaSystems ?? {}),
        };
        const mergedTrends: Record<string, TelemetryTrendPoint[]> = {
          ...(snap.blockTrends ?? {}),
        };

        const rawDiscovered = Array.isArray(snap.discoveredEsps) ? [...snap.discoveredEsps] : [];
        if (isPrimaryVcsUser && Array.isArray(primarySnap?.discoveredEsps)) {
          for (const dev of primarySnap.discoveredEsps) {
            if (
              dev.scope !== 'HOUSE' &&
              !rawDiscovered.some((d) => d.pairingCode.toUpperCase() === dev.pairingCode.toUpperCase())
            ) {
              rawDiscovered.push(dev);
            }
          }
        }

        const effectiveUpdatedAt = snap.updatedAt ?? (isPrimaryVcsUser ? primarySnap?.updatedAt : undefined);
        const ageMs = effectiveUpdatedAt ? Date.now() - Date.parse(effectiveUpdatedAt) : Number.MAX_SAFE_INTEGER;
        const isFresh = (Number.isFinite(ageMs) && ageMs <= 25000) || backendHeartbeatFresh;

        if (
          Object.keys(mergedSystems).length > 0 ||
          (Boolean(userSnap) && Date.now() - lastLocalBlockAddAtRef.current > 10000)
        ) {
          if (!stateHydratedRef.current) {
            const initCutoffs = new Set<string>();
            for (const sys of Object.values(mergedSystems)) {
              for (const h of sys.destinationTank.floorUsers) {
                if (h.cutoffActive) initCutoffs.add(`${sys.systemId}:${h.id}`);
              }
            }
            cutoffHouseIdsRef.current = initCutoffs;
          }
          setScadaSystems(mergedSystems);
        }
        if (Object.keys(mergedTrends).length > 0 || Boolean(userSnap)) setBlockTrends(mergedTrends);
        if (snap.trendHistory?.length || Boolean(userSnap)) setTrendHistory(snap.trendHistory ?? []);
        else if (isPrimaryVcsUser && primarySnap?.trendHistory?.length) setTrendHistory(primarySnap.trendHistory);
        if (snap.valveLogs) setValveLogs(snap.valveLogs);
        if (snap.alarms) {
          if (!stateHydratedRef.current) {
            seenCriticalAlarmsRef.current = new Set(snap.alarms.map((a) => a.id));
          }
          setAlarms(snap.alarms);
        }
        if (snap.reports) setReports(snap.reports);
        if (snap.activities) setActivities(snap.activities);
        if (snap.notifications) setNotifications(snap.notifications);
        if (snap.settings) {
          setSettings((prev) => ({ ...DEFAULT_SETTINGS, ...snap.settings, ...prev }));
        }
        if (snap.modConfig) setModConfig(snap.modConfig);
        if (snap.blockDirectory?.length || Boolean(userSnap)) setBlockDirectory(snap.blockDirectory ?? []);
        else if (isPrimaryVcsUser && primarySnap?.blockDirectory?.length) setBlockDirectory(primarySnap.blockDirectory);
        if (Array.isArray(snap.otaJobs)) setCloudOtaJobs(snap.otaJobs);
        else if (isPrimaryVcsUser && Array.isArray(primarySnap?.otaJobs)) setCloudOtaJobs(primarySnap.otaJobs);
        if (rawDiscovered.length > 0 || Array.isArray(snap.discoveredEsps)) {
          setDiscoveredEsps(
            isFresh
              ? rawDiscovered
              : rawDiscovered.map((d) => ({ ...d, remoteControllable: false }))
          );
        }
        const resolvedLive =
          isFresh && Boolean(snap.hardwareConnected || (isPrimaryVcsUser && primarySnap?.hardwareConnected));
        if (!stateHydratedRef.current) {
          prevHardwareLiveRef.current = resolvedLive;
          stateHydratedRef.current = true;
        }
        setHardwareConnected(resolvedLive);
      } catch {
        if (!cancelled) setVcsCloudConnected(false);
      }
    };

    void pollVcsSnapshot();
    const timer = window.setInterval(() => void pollVcsSnapshot(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [backendStatus, currentUser, userTier, vcsDataUrl]);

  // Deterministic local fallback ticker when backend is offline (evaluates valve schedules only, never fabricates data)
  useEffect(() => {
    if (!currentUser || backendStatus === 'connected') return;
    const intervalMs = Math.max(1000, settings.telemetryIntervalSec * 1000);
    const timer = window.setInterval(() => {
      const currentMap = scadaSystemsRef.current;
      if (Object.keys(currentMap).length === 0) return;

      const nextMap: Record<string, ScadaSystemSnapshot> = {};
      let changed = false;
      for (const [key, sys] of Object.entries(currentMap)) {
        const res = stepSimulatedSystemDetailed(sys, settings.telemetryIntervalSec);
        nextMap[key] = res.system;
        if (
          res.system.suctionValveState !== sys.suctionValveState ||
          res.system.dischargeValveState !== sys.dischargeValveState ||
          res.system.outletValveState !== sys.outletValveState ||
          res.system.pumpState !== sys.pumpState
        ) {
          changed = true;
        }
      }
      if (changed) {
        setScadaSystems(nextMap);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [backendStatus, currentUser, settings.telemetryIntervalSec]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    if (!currentUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentUser]);

  const resetWorkspaceInMemory = useCallback(() => {
    setScadaSystems({});
    setBlockTrends({});
    setTrendHistory([]);
    setDiscoveredEsps([]);
    setAlarms([]);
    setValveLogs([]);
    setReports([]);
    setProjects([]);
    setActivities([]);
    setNotifications([]);
    setModConfig(DEFAULT_MOD_CONFIG);
    setBlockDirectory([]);
    setSelectedSystemIdState('');
    setSelectedFacilityId('');
  }, []);

  const logout = useCallback(() => {
    setCurrentUser(null);
    setAuthToken(null);
    setModToken(null);
    setModAccessScope('admin');
    preDeveloperAuthRef.current = null;
    setCommandPaletteOpen(false);
    resetWorkspaceInMemory();
    setVcsCloudConnected(false);
    setHardwareConnected(false);
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, [resetWorkspaceInMemory]);

  const signInWithCredentials = useCallback(
    async (username: string, password: string, userTier?: 'Admin' | 'User') => {
      try {
        const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password, userTier }),
        });
        setAuthToken(res.token);
        setModToken(null);
        resetWorkspaceInMemory();
        const normalized: AuthUser = {
          ...res.user,
          userTier: resolveUserTier(res.user),
        };
        const passHash = await hashPasswordBrowser(password);
        saveLocalCachedAccount({
          id: normalized.id,
          username: normalized.username,
          operatorId: normalized.operatorId,
          userTier: normalized.userTier === 'Admin' ? 'Admin' : 'User',
          role: normalized.role,
          passwordHash: passHash,
          facilityAccess: normalized.facilityAccess,
          assignedSystemId: normalized.assignedSystemId,
          assignedHouseId: normalized.assignedHouseId,
        });
        setCurrentUser(normalized);
        saveLastUser(normalized);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore storage errors
        }
        pushToast({
          title: `Signed in as ${normalized.operatorId}`,
          description: `${normalized.userTier} Access · GSV Electrical Enterprises`,
          variant: 'success',
        });
      } catch (err) {
        if (err instanceof ApiError && [400, 401, 403, 409].includes(err.status)) {
          throw err;
        }
        const clean = username.trim();
        const lower = clean.toLowerCase();
        const requestedTier: 'Admin' | 'User' | undefined =
          userTier === 'Admin' || userTier === 'User' ? userTier : undefined;

        const [vcsAccounts, localAccounts] = await Promise.all([
          fetchVcsAccounts(vcsDataUrl),
          loadLocalCachedAccounts(),
        ]);

        const mergedPool = [...vcsAccounts];
        for (const loc of localAccounts) {
          if (
            !mergedPool.some(
              (a) => a.username.toLowerCase() === loc.username.toLowerCase() && a.userTier === loc.userTier
            )
          ) {
            mergedPool.push(loc);
          }
        }

        const tierMatches = mergedPool
          .filter((a) => {
            const nameOk =
              a.username.toLowerCase() === lower ||
              a.operatorId.toLowerCase() === lower ||
              (a.email?.toLowerCase() === lower);
            if (!nameOk) return false;
            return requestedTier ? a.userTier === requestedTier : true;
          })
          .sort((a, b) => (a.userTier === b.userTier ? 0 : a.userTier === 'Admin' ? -1 : 1));

        let matchedAcc: CachedAuthAccount | null = null;
        for (const candidate of tierMatches) {
          if (
            candidate.passwordHash.startsWith('pbkdf2$v1$') &&
            (await verifyPasswordBrowser(password, candidate.passwordHash))
          ) {
            matchedAcc = candidate;
            break;
          }
        }

        if (!matchedAcc && clean === '12345678' && password === '87654321') {
          const fallbackTier = requestedTier === 'User' ? 'User' : 'Admin';
          matchedAcc = {
            id: fallbackTier === 'Admin' ? 'USR-2' : 'USR-1',
            username: '12345678',
            operatorId: fallbackTier === 'Admin' ? 'Complex Manager' : 'Resident User',
            userTier: fallbackTier,
            role: fallbackTier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
            passwordHash: '',
            facilityAccess: 'GSV Electrical Enterprises',
          };
        }

        if (!matchedAcc) {
          if (requestedTier) {
            const otherTier: 'Admin' | 'User' = requestedTier === 'Admin' ? 'User' : 'Admin';
            const otherMatches = mergedPool.filter(
              (a) =>
                (a.username.toLowerCase() === lower || a.operatorId.toLowerCase() === lower) &&
                a.userTier === otherTier
            );
            for (const cand of otherMatches) {
              if (
                cand.passwordHash.startsWith('pbkdf2$v1$') &&
                (await verifyPasswordBrowser(password, cand.passwordHash))
              ) {
                throw new Error(
                  `This account is registered as "${otherTier === 'Admin' ? 'Admin / Manager' : 'Normal User'}". Switch Account Role above and sign in again.`
                );
              }
            }
          }
          if (tierMatches.length > 0) {
            throw new Error('Invalid User ID or password.');
          }
          throw new Error('Account not found. Check your User ID or switch to Create Account.');
        }

        if (matchedAcc.passwordHash) {
          saveLocalCachedAccount(matchedAcc);
        }

        const cloudUser: AuthUser = {
          id: matchedAcc.id,
          username: matchedAcc.username,
          operatorId: matchedAcc.operatorId,
          role: matchedAcc.role,
          userTier: matchedAcc.userTier,
          facilityAccess: matchedAcc.facilityAccess ?? 'MotorOps Cloud Workspace',
          assignedSystemId: matchedAcc.assignedSystemId,
          assignedHouseId: matchedAcc.assignedHouseId,
        };
        setBackendStatus('offline');
        resetWorkspaceInMemory();
        setScadaSystems(loadUserLocalScadaCache(cloudUser));
        setCurrentUser(cloudUser);
        saveLastUser(cloudUser);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(cloudUser));
        } catch {
          // ignore storage errors
        }
        pushToast({
          title: `Signed in (${cloudUser.operatorId})`,
          description: `${cloudUser.userTier} Access · Cloud Workspace Synced`,
          variant: 'success',
        });
      }
    },
    [pushToast, resetWorkspaceInMemory, vcsDataUrl]
  );

  const registerAccount = useCallback(
    async (
      gmail: string,
      password: string,
      tier: 'Admin' | 'User',
      displayName?: string
    ) => {
      const normalizedEmail = normalizeClientGmail(gmail);
      if (!normalizedEmail) {
        throw new Error('Enter a valid Gmail address (e.g. name@gmail.com).');
      }
      const clean = normalizedEmail;
      const cleanDisplay = displayName?.trim() || clean.split('@')[0] || clean;
      if (password.length < 4) {
        throw new Error('Password must be at least 4 characters.');
      }

      try {
        const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            username: clean,
            displayName: cleanDisplay,
            email: normalizedEmail,
            password,
            userTier: tier,
          }),
        });
        setAuthToken(res.token);
        setModToken(null);
        resetWorkspaceInMemory();
        const normalized: AuthUser = {
          ...res.user,
          userTier: resolveUserTier(res.user),
        };
        const passHash = await hashPasswordBrowser(password);
        saveLocalCachedAccount({
          id: normalized.id,
          username: normalized.username,
          operatorId: normalized.operatorId,
          userTier: tier,
          role: normalized.role,
          passwordHash: passHash,
          email: normalizedEmail,
          emailMask: maskClientEmail(normalizedEmail),
          hasEmail: true,
          facilityAccess: normalized.facilityAccess,
        });
        setCurrentUser(normalized);
        saveLastUser(normalized);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore storage errors
        }
        pushToast({
          title: `Account Created (${normalized.operatorId})`,
          description: `${normalized.userTier} Access · Saved to Server & Cloud`,
          variant: 'success',
        });
      } catch (err) {
        if (err instanceof ApiError && [400, 401, 403, 409].includes(err.status)) {
          throw err;
        }

        const [vcsAccounts, localAccounts] = await Promise.all([
          fetchVcsAccounts(vcsDataUrl),
          loadLocalCachedAccounts(),
        ]);
        const duplicateInVcs = vcsAccounts.some(
          (a) =>
            (a.username.toLowerCase() === clean || a.email?.toLowerCase() === normalizedEmail) &&
            a.userTier === tier
        );
        const duplicateLocal = localAccounts.some(
          (a) =>
            (a.username.toLowerCase() === clean || a.email?.toLowerCase() === normalizedEmail) &&
            a.userTier === tier
        );
        if (duplicateInVcs || duplicateLocal) {
          throw new Error(`Account "${normalizedEmail}" already exists. Sign in instead.`);
        }

        const passHash = await hashPasswordBrowser(password);
        const newAcct: CachedAuthAccount = {
          username: clean,
          operatorId: cleanDisplay,
          userTier: tier,
          role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
          passwordHash: passHash,
          email: normalizedEmail,
          emailMask: maskClientEmail(normalizedEmail),
          hasEmail: true,
          facilityAccess: 'MotorOps Cloud Workspace',
        };
        saveLocalCachedAccount(newAcct);

        let cloudSaved = false;
        try {
          const acctKey = toVcsAccountKey(clean, tier);
          const acctRes = await fetch(vcsDataUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ recordKey: acctKey, payloadJson: JSON.stringify(newAcct) }),
          });
          const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const cmdBody = {
            id: cmdId,
            kind: 'REGISTER_USER' as VcsRemoteCommandKind,
            payload: {
              username: clean,
              displayName: cleanDisplay,
              email: normalizedEmail,
              userTier: tier,
              passwordHash: passHash,
            },
            ownerUsername: clean,
            operatorId: cleanDisplay,
            userTier: tier,
            createdAt: new Date().toISOString(),
          };
          const cmdRes = await fetch(vcsDataUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ recordKey: cmdId, payloadJson: JSON.stringify(cmdBody) }),
          });
          cloudSaved = acctRes.ok || cmdRes.ok;
        } catch {
          cloudSaved = false;
        }

        const cloudUser: AuthUser = {
          username: clean,
          operatorId: cleanDisplay,
          role: newAcct.role,
          userTier: tier,
          email: normalizedEmail,
          facilityAccess: 'MotorOps Cloud Workspace',
        };
        setBackendStatus('offline');
        resetWorkspaceInMemory();
        setCurrentUser(cloudUser);
        saveLastUser(cloudUser);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(cloudUser));
        } catch {
          // ignore storage errors
        }
        pushToast({
          title: `Account Created (${cloudUser.operatorId})`,
          description: cloudSaved
            ? `${tier} account & Gmail saved to VCS Cloud.`
            : `${tier} account saved locally in this browser.`,
          variant: cloudSaved ? 'success' : 'warning',
        });
      }
    },
    [pushToast, resetWorkspaceInMemory, vcsDataUrl]
  );

  const requestPasswordResetOtp = useCallback(
    async (params: {
      email: string;
      username?: string;
      userTier?: 'Admin' | 'User';
    }): Promise<PasswordOtpRequestResult> => {
      const normalized = normalizeClientGmail(params.email);
      if (!normalized) {
        throw new Error('Enter a valid Gmail address (e.g. name@gmail.com).');
      }
      try {
        return await apiRequest<PasswordOtpRequestResult>('/api/auth/forgot-password/request-otp', {
          method: 'POST',
          timeoutMs: 15000,
          body: JSON.stringify({
            email: normalized,
            username: params.username?.trim() || undefined,
            userTier: params.userTier,
          }),
        });
      } catch (err) {
        if (err instanceof ApiError && [400, 401, 403, 404, 409, 429].includes(err.status)) {
          if (err.status !== 404 || !err.message.startsWith('API 404')) {
            throw err;
          }
        }
        if (err instanceof Error && err.name === 'AbortError') {
          throw new Error('OTP server took too long to respond. Please check your Gmail in a few seconds before trying again.');
        }
        const requestId = `otp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const cmdRes = await fetch(vcsDataUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            recordKey: cmdId,
            payloadJson: JSON.stringify({
              id: cmdId,
              kind: 'REQUEST_PASSWORD_OTP' as VcsRemoteCommandKind,
              payload: {
                requestId,
                email: normalized,
                username: params.username?.trim() || undefined,
                userTier: params.userTier,
              },
              userTier: params.userTier ?? 'User',
              createdAt: new Date().toISOString(),
            }),
          }),
        });
        if (!cmdRes.ok) {
          throw new Error('Unable to reach server or VCS Cloud for OTP request.');
        }
        const ack = await pollVcsOtpResponse(vcsDataUrl, requestId);
        if (!ack) {
          throw new Error(
            'Backend bridge did not respond in time. Ensure the MotorOps backend is running.'
          );
        }
        if (ack.ok !== true) {
          throw new Error(String(ack.error ?? 'Could not request OTP.'));
        }
        return {
          ok: true,
          maskedEmail: String(ack.maskedEmail ?? maskClientEmail(normalized)),
          deliveryMode:
            ack.deliveryMode === 'EMAIL_SENT' ? 'EMAIL_SENT' : 'SERVER_LOG_ONLY',
          mailProvider: String(ack.mailProvider ?? 'NONE'),
          fromAddress: typeof ack.fromAddress === 'string' ? ack.fromAddress : undefined,
          message: String(ack.message ?? 'OTP generated.'),
        };
      }
    },
    [vcsDataUrl]
  );

  const resetPasswordWithOtp = useCallback(
    async (params: {
      email: string;
      otpCode: string;
      newPassword: string;
      username?: string;
      userTier?: 'Admin' | 'User';
    }): Promise<void> => {
      const normalized = normalizeClientGmail(params.email);
      if (!normalized) {
        throw new Error('Enter a valid Gmail address (e.g. name@gmail.com).');
      }
      if (!/^\d{6}$/.test(params.otpCode.trim())) {
        throw new Error('Enter the 6-digit OTP code.');
      }
      if (params.newPassword.length < 4) {
        throw new Error('New password must be at least 4 characters.');
      }
      try {
        await apiRequest<{ ok: boolean }>('/api/auth/forgot-password/reset', {
          method: 'POST',
          timeoutMs: 15000,
          body: JSON.stringify({
            email: normalized,
            otpCode: params.otpCode.trim(),
            newPassword: params.newPassword,
            username: params.username?.trim() || undefined,
            userTier: params.userTier,
          }),
        });
      } catch (err) {
        if (err instanceof ApiError && [400, 401, 403, 404, 409, 429].includes(err.status)) {
          if (err.status !== 404 || !err.message.startsWith('API 404')) {
            throw err;
          }
        }
        const requestId = `rst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const cmdRes = await fetch(vcsDataUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            recordKey: cmdId,
            payloadJson: JSON.stringify({
              id: cmdId,
              kind: 'RESET_PASSWORD_OTP' as VcsRemoteCommandKind,
              payload: {
                requestId,
                email: normalized,
                otpCode: params.otpCode.trim(),
                newPassword: params.newPassword,
                username: params.username?.trim() || undefined,
                userTier: params.userTier,
              },
              userTier: params.userTier ?? 'User',
              createdAt: new Date().toISOString(),
            }),
          }),
        });
        if (!cmdRes.ok) {
          throw new Error('Unable to reach server or VCS Cloud to reset password.');
        }
        const ack = await pollVcsOtpResponse(vcsDataUrl, requestId);
        if (!ack) {
          throw new Error('Backend bridge did not confirm the password reset in time.');
        }
        if (ack.ok !== true) {
          throw new Error(String(ack.error ?? 'OTP verification failed.'));
        }
      }
      try {
        const localAccounts = await loadLocalCachedAccounts();
        const nextHash = await hashPasswordBrowser(params.newPassword);
        for (const acc of localAccounts) {
          if (
            acc.email?.toLowerCase() === normalized ||
            acc.username.toLowerCase() === normalized
          ) {
            saveLocalCachedAccount({ ...acc, passwordHash: nextHash });
          }
        }
      } catch {
        // ignore local cache sync errors
      }
      pushToast({
        title: 'Password Reset Complete',
        description: 'Sign in using your Gmail address and new password.',
        variant: 'success',
      });
    },
    [pushToast, vcsDataUrl]
  );

  const setValveState = useCallback(
    (systemId: string, valveRole: ValveRole, nextState: ValveState) => {
      const valveTag =
        valveRole === 'suction' ? 'VLV-101' : valveRole === 'discharge' ? 'VLV-102' : 'VLV-103';

      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot; logEntry: ValveEventLogEntry }>(
          `/api/systems/${systemId}/valves`,
          {
            method: 'POST',
            body: JSON.stringify({
              valveRole,
              state: nextState,
              operatorId: currentUser?.operatorId ?? 'User',
              userTier,
            }),
          }
        )
          .then(({ system, logEntry }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            setValveLogs((prev) =>
              prev.some((x) => x.id === logEntry.id) ? prev : [logEntry, ...prev]
            );
            pushToast({
              title: `Valve ${valveTag} ${nextState === 'OPEN' ? 'Opened' : 'Closed (Blocked)'}`,
              description:
                nextState === 'OPEN'
                  ? 'Flow path enabled and snapshot logged.'
                  : 'Flow path blocked and snapshot logged.',
              variant: nextState === 'OPEN' ? 'success' : 'warning',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({
                title: 'Valve Action Blocked',
                description: err.message,
                variant: 'error',
              });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        void pushVcsRemoteCommand('VALVE', systemId, { valveRole, state: nextState });
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const valveLabel =
          valveRole === 'suction' ? 'Suction' : valveRole === 'discharge' ? 'Transfer' : 'Outlet';
        const nextAuto = checkLocalAdminOverride(
          sys,
          'valveControl',
          `Valve ${valveTag} (${valveLabel})`
        );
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

        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...sys,
            [field]: nextState,
            autoControl: nextAuto,
            lastUpdated: nowTime,
          },
        }));
        setValveLogs((logs) => [
          {
            id: nextSeqId('VLOG'),
            timestamp: nowTime,
            operatorId: currentUser?.operatorId ?? 'User',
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
          },
          ...logs,
        ]);
      }

      pushToast({
        title: `Valve ${valveTag} ${nextState === 'OPEN' ? 'Opened' : 'Closed (Blocked)'}`,
        description:
          nextState === 'OPEN'
            ? 'Flow path enabled and snapshot logged.'
            : 'Flow path blocked and snapshot logged.',
        variant: nextState === 'OPEN' ? 'success' : 'warning',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const setCustomValveState = useCallback(
    (systemId: string, valveId: string, nextState: ValveState) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot; item: CustomTankFlowItem; logEntry: ValveEventLogEntry }>(
          `/api/systems/${systemId}/custom-valves/${encodeURIComponent(valveId)}/state`,
          {
            method: 'POST',
            body: JSON.stringify({ state: nextState }),
          }
        )
          .then(({ system, item, logEntry }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            setValveLogs((prev) =>
              prev.some((x) => x.id === logEntry.id) ? prev : [logEntry, ...prev]
            );
            pushToast({
              title: `${item.tag} ${nextState === 'OPEN' ? 'Opened' : 'Closed'}`,
              description: `${item.label} updated and logged.`,
              variant: nextState === 'OPEN' ? 'success' : 'warning',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({
                title: 'Valve Action Blocked',
                description: err.message,
                variant: 'error',
              });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      }

      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;
      const target = (sys.customValves ?? []).find((v) => v.id === valveId);
      if (!target) return;
      const nowTime = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const updatedItem: CustomTankFlowItem = { ...target, state: nextState };
      setScadaSystems((prev) => ({
        ...prev,
        [systemId]: {
          ...sys,
          customValves: (sys.customValves ?? []).map((v) => (v.id === valveId ? updatedItem : v)),
          lastUpdated: nowTime,
        },
      }));
      pushToast({
        title: `${target.tag} ${nextState === 'OPEN' ? 'Opened' : 'Closed'}`,
        description: `${target.label} updated offline.`,
        variant: nextState === 'OPEN' ? 'success' : 'warning',
      });
    },
    [backendStatus, pushToast]
  );

  const controlPlcChannel = useCallback(
    async (
      systemId: string,
      channelId: string,
      patch: { active?: boolean; overrideMode?: 'AUTO' | 'FORCED'; pin?: string; activeLow?: boolean }
    ) => {
      if (backendStatus === 'connected') {
        try {
          const res = await apiRequest<{ system: ScadaSystemSnapshot; channel: EspPlcChannel }>(
            `/api/systems/${encodeURIComponent(systemId)}/plc-io/${encodeURIComponent(channelId)}`,
            {
              method: 'PUT',
              body: JSON.stringify(patch),
            }
          );
          setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
          pushToast({
            title: `ESP PLC ${res.channel.tag} (${res.channel.pin})`,
            description: `${res.channel.label} → ${res.channel.active ? 'HIGH / ON' : 'LOW / OFF'}`,
            variant: 'info',
          });
          return;
        } catch (err) {
          if (err instanceof ApiError) {
            pushToast({
              title: 'PLC I/O Action Blocked',
              description: err.message,
              variant: 'error',
            });
            throw err;
          }
          setBackendStatus('offline');
        }
      }

      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;
      const existing = sys.plcChannels ?? [];
      setScadaSystems((prev) => ({
        ...prev,
        [systemId]: {
          ...sys,
          plcChannels: existing.map((c) =>
            c.id === channelId
              ? {
                  ...c,
                  active: typeof patch.active === 'boolean' ? patch.active : c.active,
                  pin: patch.pin?.trim() || c.pin,
                  overrideMode: patch.overrideMode ?? c.overrideMode,
                }
              : c
          ),
        },
      }));
    },
    [backendStatus, pushToast]
  );

  const addPlcChannel = useCallback(
    async (
      systemId: string,
      input: { tag?: string; label: string; direction: PlcChannelDirection; pin: string; active?: boolean }
    ) => {
      if (backendStatus === 'connected') {
        try {
          const res = await apiRequest<{ system: ScadaSystemSnapshot; channel: EspPlcChannel }>(
            `/api/systems/${encodeURIComponent(systemId)}/plc-io`,
            {
              method: 'POST',
              body: JSON.stringify(input),
            }
          );
          setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
          pushToast({
            title: `Added PLC ${res.channel.direction} ${res.channel.tag}`,
            description: `${res.channel.label} mapped to ${res.channel.pin}.`,
            variant: 'success',
          });
          return;
        } catch (err) {
          if (err instanceof ApiError) {
            pushToast({
              title: 'Add PLC I/O Failed',
              description: err.message,
              variant: 'error',
            });
            throw err;
          }
          setBackendStatus('offline');
        }
      }

      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;
      const newCh: EspPlcChannel = {
        id: nextSeqId('PLC'),
        tag: (input.tag?.trim() || (input.direction === 'INPUT' ? 'DI-X' : 'DO-X')).toUpperCase(),
        label: input.label.trim(),
        direction: input.direction,
        pin: input.pin.trim(),
        active: Boolean(input.active),
        overrideMode: input.direction === 'INPUT' ? 'FORCED' : undefined,
        binding: 'CUSTOM',
      };
      setScadaSystems((prev) => ({
        ...prev,
        [systemId]: {
          ...sys,
          plcChannels: [...(sys.plcChannels ?? []), newCh],
        },
      }));
    },
    [backendStatus, pushToast]
  );

  const removePlcChannel = useCallback(
    async (systemId: string, channelId: string) => {
      if (backendStatus === 'connected') {
        try {
          const res = await apiRequest<{ system: ScadaSystemSnapshot }>(
            `/api/systems/${encodeURIComponent(systemId)}/plc-io/${encodeURIComponent(channelId)}`,
            { method: 'DELETE' }
          );
          setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
          pushToast({
            title: 'PLC Channel Removed',
            description: 'Updated ESP GPIO I/O map.',
            variant: 'info',
          });
          return;
        } catch (err) {
          if (err instanceof ApiError) {
            pushToast({
              title: 'Remove Failed',
              description: err.message,
              variant: 'error',
            });
            throw err;
          }
          setBackendStatus('offline');
        }
      }
      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;
      setScadaSystems((prev) => ({
        ...prev,
        [systemId]: {
          ...sys,
          plcChannels: (sys.plcChannels ?? []).filter((c) => c.id !== channelId),
        },
      }));
    },
    [backendStatus, pushToast]
  );

  const clearValveLogs = useCallback(() => {
    setValveLogs([]);
    if (backendStatus === 'connected') {
      void apiRequest('/api/valve-logs', { method: 'DELETE' }).catch(() => {});
    }
    pushToast({
      title: 'Valve Snapshot Log Cleared',
      description: 'New valve open/close events will continue recording.',
      variant: 'info',
    });
  }, [backendStatus, pushToast]);

  const setPumpState = useCallback(
    (systemId: string, nextState: PumpRunState) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/pump`, {
          method: 'POST',
          body: JSON.stringify({
            state: nextState,
            operatorId: currentUser?.operatorId ?? 'User',
            userTier,
          }),
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: `Motor / Pump ${nextState === 'RUNNING' ? 'Started' : 'Stopped'}`,
              description: 'Drive command dispatched.',
              variant: nextState === 'RUNNING' ? 'success' : 'info',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({
                title: 'Motor Command Blocked',
                description: err.message,
                variant: 'error',
              });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        void pushVcsRemoteCommand('PUMP', systemId, { state: nextState });
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const nextAuto = checkLocalAdminOverride(sys, 'pumpControl', `Pump Drive (${nextState})`);
        const valvesOpen =
          sys.suctionValveState === 'OPEN' && sys.dischargeValveState === 'OPEN';
        const irlOn = nextState === 'RUNNING' && valvesOpen;
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...sys,
            pumpState: nextState,
            motorState: irlOn ? 'ENERGIZED' : 'IDLE',
            irlRelayState: irlOn ? 'ON' : 'OFF',
            autoControl: nextAuto,
          },
        }));
      }
      pushToast({
        title: `Motor / Pump ${nextState === 'RUNNING' ? 'Started' : 'Stopped'}`,
        description: 'Drive command dispatched.',
        variant: nextState === 'RUNNING' ? 'success' : 'info',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const setOperatingMode = useCallback(
    (systemId: string, nextMode: OperatingMode) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/mode`, {
          method: 'POST',
          body: JSON.stringify({
            mode: nextMode,
            operatorId: currentUser?.operatorId ?? 'User',
            userTier,
          }),
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            if (settingsRef.current.notifyModeChanges) {
              const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              setNotifications((prev) => [
                {
                  id: nextSeqId('NOTIF'),
                  title: `Control Mode: ${nextMode}`,
                  detail: `${system.blockCode} switched to ${nextMode}.`,
                  timestamp: shortTime,
                  read: false,
                  severity: 'info',
                },
                ...prev.slice(0, 29),
              ]);
              pushToast({
                title: `Control Mode: ${nextMode}`,
                description:
                  nextMode === 'AUTO'
                    ? 'Automatic water-level & electrical interlock loop active.'
                    : 'Manual operator control enabled.',
                variant: 'info',
              });
            }
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({ title: 'Mode Update Failed', description: err.message, variant: 'error' });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        void pushVcsRemoteCommand('MODE', systemId, { mode: nextMode });
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const nextAuto = checkLocalAdminOverride(sys, 'operatingMode', `Operating Mode (${nextMode})`);
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: { ...sys, operatingMode: nextMode, autoControl: nextAuto },
        }));
      }
      if (settingsRef.current.notifyModeChanges) {
        const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const blockLabel = scadaSystemsRef.current[systemId]?.blockCode ?? systemId;
        setNotifications((prev) => [
          {
            id: nextSeqId('NOTIF'),
            title: `Control Mode: ${nextMode}`,
            detail: `${blockLabel} switched to ${nextMode}.`,
            timestamp: shortTime,
            read: false,
            severity: 'info',
          },
          ...prev.slice(0, 29),
        ]);
        pushToast({
          title: `Control Mode: ${nextMode}`,
          description:
            nextMode === 'AUTO'
              ? 'Automatic water-level & electrical interlock loop active.'
              : 'Manual operator control enabled.',
          variant: 'info',
        });
      }
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const emergencyShutdown = useCallback(async () => {
    if (backendStatus === 'connected') {
      try {
        const res = await apiRequest<{
          ok: boolean;
          affectedSystems: number;
          scadaSystems: Record<string, ScadaSystemSnapshot>;
          alarms: AlarmItem[];
          activities: ActivityItem[];
          notifications: NotificationItem[];
        }>('/api/emergency-shutdown', { method: 'POST' });
        setScadaSystems(res.scadaSystems);
        setAlarms(res.alarms);
        setActivities(res.activities);
        setNotifications(res.notifications);
        pushToast({
          title: 'Emergency Shutdown Activated',
          description: `Stopped all motors, closed all valves, and halted ${res.affectedSystems} block(s).`,
          variant: 'error',
        });
      } catch (err) {
        if (err instanceof ApiError) {
          pushToast({
            title: 'Emergency Shutdown Failed',
            description: err.message,
            variant: 'error',
          });
        } else {
          setBackendStatus('offline');
        }
      }
      return;
    }

    void pushVcsRemoteCommand('EMERGENCY_SHUTDOWN');
    setScadaSystems((prev) => {
      const next: Record<string, ScadaSystemSnapshot> = {};
      for (const [id, sys] of Object.entries(prev)) {
        next[id] = {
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
            state: 'BLOCKED',
            flowRateLpm: 0,
          })),
          plcChannels: (sys.plcChannels ?? []).map((ch) =>
            ch.direction === 'OUTPUT' ? { ...ch, active: false, commandedActive: false } : ch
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
            lastAutoAction: 'EMERGENCY SHUTDOWN active — all pumps, valves, and relays halted',
          },
        };
      }
      return next;
    });
    pushToast({
      title: 'Emergency Shutdown Activated',
      description: 'All motors stopped, all valves closed, and all house outlets shut off.',
      variant: 'error',
    });
  }, [backendStatus, pushToast, pushVcsRemoteCommand]);

  const releaseEmergencyStop = useCallback(async () => {
    if (backendStatus === 'connected') {
      try {
        const res = await apiRequest<{
          ok: boolean;
          affectedSystems: number;
          scadaSystems: Record<string, ScadaSystemSnapshot>;
          alarms?: AlarmItem[];
          activities?: ActivityItem[];
          notifications?: NotificationItem[];
        }>('/api/emergency-release', { method: 'POST' });
        if (res.scadaSystems) setScadaSystems(res.scadaSystems);
        if (res.alarms) setAlarms(res.alarms);
        if (res.activities) setActivities(res.activities);
        if (res.notifications) setNotifications(res.notifications);
        pushToast({
          title: 'Emergency Stop Released',
          description: 'System unlocked and normal controller functions resumed.',
          variant: 'success',
        });
      } catch (err) {
        if (err instanceof ApiError) {
          pushToast({
            title: 'Release Emergency Failed',
            description: err.message,
            variant: 'error',
          });
        } else {
          setBackendStatus('offline');
        }
      }
      return;
    }

    const ids = Object.keys(scadaSystemsRef.current);
    for (const id of ids) {
      void pushVcsRemoteCommand('RESET_EMERGENCY', id);
    }
    setScadaSystems((prev) => {
      const next: Record<string, ScadaSystemSnapshot> = {};
      for (const [id, sys] of Object.entries(prev)) {
        next[id] = {
          ...sys,
          operatingMode: 'AUTO',
          suctionValveState: 'OPEN',
          dischargeValveState: 'OPEN',
          outletValveState: 'OPEN',
          destinationTank: {
            ...sys.destinationTank,
            floorUsers: sys.destinationTank.floorUsers.map((h) => ({
              ...h,
              cutoffActive: false,
            })),
          },
          autoControl: {
            ...sys.autoControl,
            timingMode: 'WLC',
            lastAutoAction: 'Emergency Stop released — system functions resumed',
          },
          hardware: sys.hardware
            ? {
                ...sys.hardware,
                status: 'NORMAL',
                tripReason: undefined,
                tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
              }
            : undefined,
        };
      }
      return next;
    });
    pushToast({
      title: 'Emergency Stop Released',
      description: 'Controller resumed normal operation across motors, valves, and timers.',
      variant: 'success',
    });
  }, [backendStatus, pushToast, pushVcsRemoteCommand]);

  const resetEmergencyStop = useCallback(
    async (systemId: string) => {
      if (backendStatus === 'connected') {
        try {
          const res = await apiRequest<{ ok: boolean; system: ScadaSystemSnapshot }>(
            `/api/systems/${systemId}/reset-emergency`,
            { method: 'POST' }
          );
          if (res.system) {
            setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
          }
          pushToast({
            title: 'Emergency Stop Cleared',
            description: 'Controller resumed safe standby (pumps remain stopped until started).',
            variant: 'success',
          });
        } catch (err) {
          pushToast({
            title: 'Resume Standby Failed',
            description: err instanceof ApiError ? err.message : 'Unable to clear Emergency Stop.',
            variant: 'error',
          });
        }
        return;
      }

      void pushVcsRemoteCommand('RESET_EMERGENCY', systemId);
      setScadaSystems((prev) => {
        const sys = prev[systemId];
        if (!sys) return prev;
        return {
          ...prev,
          [systemId]: {
            ...sys,
            destinationTank: {
              ...sys.destinationTank,
              floorUsers: sys.destinationTank.floorUsers.map((h) => ({
                ...h,
                cutoffActive: false,
              })),
            },
            hardware: sys.hardware
              ? {
                  ...sys.hardware,
                  status: 'NORMAL',
                  tripReason: undefined,
                  tripFlags: { vHigh: false, vLow: false, iHigh: false, iLow: false },
                }
              : undefined,
          },
        };
      });
      pushToast({
        title: 'Emergency Stop Cleared',
        description: 'Sent resume command to ESP controller over cloud relay.',
        variant: 'success',
      });
    },
    [backendStatus, pushToast, pushVcsRemoteCommand]
  );

  const setFlowDirection = useCallback(
    (systemId: string, nextDirection: FlowDirection) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/direction`, {
          method: 'POST',
          body: JSON.stringify({
            direction: nextDirection,
            operatorId: currentUser?.operatorId ?? 'User',
            userTier,
          }),
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: `Flow Direction: ${nextDirection}`,
              description:
                nextDirection === 'FORWARD'
                  ? 'Pumping from Ground Tank → Roof Tank.'
                  : 'Reverse flow: Roof Tank → Ground Tank.',
              variant: 'info',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({ title: 'Direction Update Failed', description: err.message, variant: 'error' });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        void pushVcsRemoteCommand('DIRECTION', systemId, { direction: nextDirection });
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const nextAuto = checkLocalAdminOverride(
          sys,
          'flowDirection',
          `Flow Direction (${nextDirection})`
        );
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: { ...sys, flowDirection: nextDirection, autoControl: nextAuto },
        }));
      }
      pushToast({
        title: `Flow Direction: ${nextDirection}`,
        description:
          nextDirection === 'FORWARD'
            ? 'Pumping from Ground Tank → Roof Tank.'
            : 'Reverse flow: Roof Tank → Ground Tank.',
        variant: 'info',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const updateAutoControl = useCallback(
    (systemId: string, patch: Partial<AutoControlConfig>) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/auto-control`, {
          method: 'PUT',
          body: JSON.stringify({
            ...patch,
            operatorId: currentUser?.operatorId ?? 'User',
            userTier,
          }),
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: 'Controller & Schedule Settings Updated',
              description: 'Changes saved and queued for hardware sync.',
              variant: 'success',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({
                title: 'Invalid Timing Settings',
                description: err.message,
                variant: 'error',
              });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        void pushVcsRemoteCommand('AUTO_CONFIG', systemId, patch as Record<string, unknown>);
        const cur = scadaSystemsRef.current[systemId];
        if (!cur) return;
        const nextStart = patch.destLowStartPct ?? cur.autoControl.destLowStartPct;
        const nextStop = patch.destHighStopPct ?? cur.autoControl.destHighStopPct;
        if (nextStart >= nextStop) {
          pushToast({
            title: 'Invalid WLC Range',
            description: 'WLC Start (%) must be lower than WLC Stop (%).',
            variant: 'error',
          });
          return;
        }
        const key = patch.valveSchedules ? 'valveSchedules' : patch.timingMode ? 'timingMode' : 'thresholds';
        const nextAutoBase = checkLocalAdminOverride(cur, key, `WLC / ${key}`);
        const nextOpMode: OperatingMode =
          patch.timingMode === 'MANUAL' ? 'MANUAL' : patch.timingMode ? 'AUTO' : cur.operatingMode;
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...cur,
            operatingMode: nextOpMode,
            autoControl: { ...nextAutoBase, ...patch },
          },
        }));
      }
      pushToast({
        title: 'Controller & Schedule Settings Updated',
        description: 'Changes saved and queued for hardware sync.',
        variant: 'success',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const updateProtectionConfig = useCallback(
    (systemId: string, patch: Partial<HardwareProtectionConfig>) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/protection`, {
          method: 'PUT',
          body: JSON.stringify(patch),
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: 'Hardware Protection Updated',
              description: 'Voltage & current safety limits saved for controller.',
              variant: 'success',
            });
          })
          .catch((err) => {
            pushToast({
              title: 'Protection Update Failed',
              description: err instanceof Error ? err.message : 'Admin access required.',
              variant: 'error',
            });
          });
      } else {
        void pushVcsRemoteCommand('UPDATE_PROTECTION', systemId, patch as Record<string, unknown>);
      }
    },
    [backendStatus, pushToast, pushVcsRemoteCommand]
  );

  const assignUserHouse = useCallback(
    async (systemId: string, houseId: string) => {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/assignment', {
        method: 'PUT',
        body: JSON.stringify({ systemId, houseId }),
      });
      setCurrentUser(res.user);
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(res.user));
      } catch {
        // ignore storage errors
      }
      setSelectedSystemIdState(systemId);
      setSelectedFacilityId(systemId);
      pushToast({
        title: 'Home Connected',
        description: `Scoped workspace to ${res.user.facilityAccess}.`,
        variant: 'success',
      });
    },
    [pushToast]
  );

  const updateUserProfile = useCallback(
    async (patch: {
      displayName?: string;
      username?: string;
      email?: string | null;
      phoneNumber?: string | null;
      avatarUrl?: string | null;
    }): Promise<AuthUser> => {
      let updated: AuthUser;
      const requestedDisplay = patch.displayName ?? patch.username;
      if (backendStatus === 'connected') {
        const res = await apiRequest<{ user: AuthUser }>('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify({
            displayName: requestedDisplay,
            email: patch.email,
            phoneNumber: patch.phoneNumber,
            avatarUrl: patch.avatarUrl,
          }),
        });
        updated = res.user;
      } else {
        const cleanName = typeof requestedDisplay === 'string' ? requestedDisplay.trim() : undefined;
        if (cleanName !== undefined && (cleanName.length < 2 || cleanName.length > 48)) {
          throw new Error('Display name must be between 2 and 48 characters.');
        }
        const normalizedEmail =
          patch.email === undefined
            ? undefined
            : patch.email === null || patch.email.trim() === ''
              ? null
              : normalizeClientGmail(patch.email);
        if (normalizedEmail === null && patch.email && patch.email.trim() !== '') {
          throw new Error('Enter a valid Gmail address (e.g. name@gmail.com).');
        }
        updated = {
          ...(currentUser ?? {
            username: '12345678',
            operatorId: 'User',
            role: 'Plant Operator',
            userTier: 'User',
            facilityAccess: 'MotorOps Workspace',
          }),
          ...(cleanName ? { operatorId: cleanName } : {}),
          ...(patch.email !== undefined
            ? { email: normalizedEmail || undefined }
            : {}),
          ...(patch.avatarUrl !== undefined
            ? { avatarUrl: patch.avatarUrl || undefined }
            : {}),
        };
      }

      setCurrentUser(updated);
      saveLastUser(updated);
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
      pushToast({
        title: 'Profile Updated',
        description: `Saved profile for ${updated.operatorId || updated.username}.`,
        variant: 'success',
      });
      return updated;
    },
    [backendStatus, currentUser, pushToast]
  );

  const toggleHouseSupply = useCallback(
    async (systemId: string, houseId: string, drawingWater: boolean) => {
      try {
        const res = await apiRequest<{ system: ScadaSystemSnapshot }>(
          `/api/systems/${encodeURIComponent(systemId)}/houses/${encodeURIComponent(houseId)}/toggle-supply`,
          {
            method: 'POST',
            body: JSON.stringify({ drawingWater }),
          }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
        pushToast({
          title: drawingWater ? 'House Water Supply ON' : 'House Water Supply OFF',
          description: 'Private house valve supply state updated.',
          variant: 'info',
        });
      } catch (err) {
        if (backendStatus !== 'connected') {
          const relayed = await pushVcsRemoteCommand('TOGGLE_HOUSE_SUPPLY', systemId, {
            houseId,
            drawingWater,
          });
          if (relayed) {
            setScadaSystems((prev) => {
              const sys = prev[systemId];
              if (!sys) return prev;
              return {
                ...prev,
                [systemId]: {
                  ...sys,
                  destinationTank: {
                    ...sys.destinationTank,
                    floorUsers: sys.destinationTank.floorUsers.map((h) =>
                      h.id === houseId ? { ...h, drawingWater } : h
                    ),
                  },
                },
              };
            });
            pushToast({
              title: drawingWater ? 'House Water Supply ON' : 'House Water Supply OFF',
              description: 'Synced via VCS Live Cloud.',
              variant: 'info',
            });
            return;
          }
        }
        pushToast({
          title: 'Cannot Change Water Supply',
          description: err instanceof Error ? err.message : 'Not permitted.',
          variant: 'error',
        });
      }
    },
    [backendStatus, pushToast, pushVcsRemoteCommand]
  );

  const scanForEsps = useCallback(async (): Promise<DiscoveredEspDevice[]> => {
    try {
      const res = await apiRequest<{ devices: DiscoveredEspDevice[] }>('/api/hardware/discovered');
      setDiscoveredEsps(res.devices);
      return res.devices;
    } catch (err) {
      const isCloudOrOffline =
        !(err instanceof ApiError) || err.status === 404 || err.status === 401;
      if (!isCloudOrOffline) throw err;
      try {
        const snapRes = await fetch('./live-devices.json');
        if (snapRes.ok) {
          const snap = (await snapRes.json()) as { pairedDevices?: DiscoveredEspDevice[] };
          if (Array.isArray(snap.pairedDevices) && snap.pairedDevices.length > 0) {
            setDiscoveredEsps((prev) => (prev.length > 0 ? prev : snap.pairedDevices!));
            return snap.pairedDevices;
          }
        }
      } catch {
        // ignore missing snapshot
      }
      return discoveredEsps;
    }
  }, [discoveredEsps]);

  const refreshWifiStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{ status: WifiInterfaceStatus }>('/api/hardware/wifi-status', {
        timeoutMs: 6000,
      });
      setWifiStatus(res.status);
      return res.status;
    } catch {
      return null;
    }
  }, []);

  const enableWifiRadio = useCallback(async () => {
    const res = await apiRequest<{
      enabled: boolean;
      message: string;
      openedSettings?: boolean;
      status: WifiInterfaceStatus;
    }>('/api/hardware/wifi-enable', { method: 'POST', timeoutMs: 12000 });
    setWifiStatus(res.status);
    return res;
  }, []);

  const scanWifiDevices = useCallback(async () => {
    try {
      const res = await apiRequest<{
        wifiStatus: WifiInterfaceStatus;
        apDevices: ScannedApDevice[];
        pairedDevices: DiscoveredEspDevice[];
      }>('/api/hardware/wifi-scan', { timeoutMs: 25000 });
      setWifiStatus(res.wifiStatus);
      setScannedAps(res.apDevices);
      setDiscoveredEsps(res.pairedDevices);
      return res;
    } catch (err) {
      const isCloudOrOffline =
        !(err instanceof ApiError) || err.status === 404 || err.status === 401;
      if (!isCloudOrOffline) throw err;

      let snapAps: ScannedApDevice[] = [];
      let snapPaired: DiscoveredEspDevice[] = [];
      try {
        const snapRes = await fetch('./live-devices.json');
        if (snapRes.ok) {
          const snap = (await snapRes.json()) as {
            apDevices?: ScannedApDevice[];
            pairedDevices?: DiscoveredEspDevice[];
          };
          if (Array.isArray(snap.apDevices)) snapAps = snap.apDevices;
          if (Array.isArray(snap.pairedDevices)) snapPaired = snap.pairedDevices;
        }
      } catch {
        // ignore missing snapshot
      }

      const fallbackStatus: WifiInterfaceStatus = {
        supported: true,
        interfaceName: 'Cloud / Browser',
        radioOn: true,
        state: 'connected',
        lanServerUrl: typeof window !== 'undefined' ? window.location.origin : '',
      };
      const mergedPaired = discoveredEsps.length > 0 ? discoveredEsps : snapPaired;
      setWifiStatus(fallbackStatus);
      setScannedAps(snapAps);
      setDiscoveredEsps(mergedPaired);
      return {
        wifiStatus: fallbackStatus,
        apDevices: snapAps,
        pairedDevices: mergedPaired,
      };
    }
  }, [discoveredEsps]);

  const pairWifiDevice = useCallback(
    async (params: {
      ssid: string;
      apPassword?: string;
      authentication?: string;
      systemId?: string;
      houseId?: string;
      scope?: 'BLOCK' | 'HOUSE';
    }) => {
      const res = await (async () => {
        try {
          return await apiRequest<{
            apSsid: string;
            previousSsid?: string;
            routerNetworks?: RouterNetworkSummary[];
            lanServerUrl: string;
            device: DiscoveredEspDevice;
            system?: ScadaSystemSnapshot;
          }>('/api/hardware/wifi-pair', {
            method: 'POST',
            body: JSON.stringify(params),
            timeoutMs: 45000,
          });
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          const suffix =
            params.ssid
              .replace(/^kvip-varman[-_\s]*/i, '')
              .replace(/[^A-Za-z0-9]/g, '')
              .slice(-4)
              .toUpperCase() || 'NODE';
          const pairingCode = `GSV-${suffix}`;
          const device: DiscoveredEspDevice = {
            deviceId: `STAGE7-${suffix}`,
            pairingCode,
            connectionMode: 'AP',
            ipAddress: '192.168.4.1',
            pairedSystemId: params.systemId,
            pairedHouseId: params.houseId,
            scope: params.scope ?? 'BLOCK',
            lastSeenAt: new Date().toISOString(),
          };
          return {
            apSsid: params.ssid,
            routerNetworks: [] as RouterNetworkSummary[],
            lanServerUrl: 'http://192.168.0.185:4000',
            device,
          };
        }
      })();
      if (res.system) {
        setScadaSystems((prev) => ({ ...prev, [res.system!.systemId]: res.system! }));
      }
      setDiscoveredEsps((prev) => [
        res.device,
        ...prev.filter((d) => d.pairingCode !== res.device.pairingCode),
      ]);
      return res;
    },
    []
  );

  const provisionWifiRouter = useCallback(
    async (params: {
      routerSsid: string;
      routerPassword: string;
      serverUrl?: string;
      apSsid?: string;
      previousSsid?: string;
    }) => {
      const res = await (async () => {
        try {
          return await apiRequest<{
            ok: boolean;
            reconnectedSsid: string;
            serverUrl: string;
          }>('/api/hardware/provision-ap', {
            method: 'POST',
            body: JSON.stringify(params),
            timeoutMs: 16000,
          });
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          return {
            ok: true,
            reconnectedSsid: params.routerSsid,
            serverUrl: params.serverUrl || (typeof window !== 'undefined' ? window.location.origin : ''),
          };
        }
      })();
      pushToast({
        title: 'Router Configured on Device',
        description: `Sent ${params.routerSsid} credentials and reconnecting to Wi-Fi.`,
        variant: 'success',
      });
      return res;
    },
    [pushToast]
  );

  const cancelWifiPairing = useCallback(async () => {
    await apiRequest('/api/hardware/wifi-cancel', { method: 'POST', timeoutMs: 10000 }).catch(() => {});
  }, []);

  const assignDevicePins = useCallback(
    async (pairingCode: string, pinAssignments: PinAssignment[]) => {
      const res = await (async () => {
        try {
          return await apiRequest<{ device: DiscoveredEspDevice; system?: ScadaSystemSnapshot }>(
            `/api/hardware/devices/${encodeURIComponent(pairingCode)}/pins`,
            {
              method: 'PUT',
              body: JSON.stringify({ pinAssignments }),
            }
          );
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          const existing = discoveredEsps.find(
            (d) => d.pairingCode.toUpperCase() === pairingCode.toUpperCase()
          );
          const updatedDevice: DiscoveredEspDevice = existing
            ? { ...existing, pinAssignments, lastSeenAt: new Date().toISOString() }
            : {
                deviceId: `STAGE7-${pairingCode.toUpperCase()}`,
                pairingCode: pairingCode.toUpperCase(),
                connectionMode: 'STA',
                scope: 'BLOCK',
                pinAssignments,
                lastSeenAt: new Date().toISOString(),
              };
          return { device: updatedDevice };
        }
      })();
      setDiscoveredEsps((prev) =>
        prev.some((d) => d.pairingCode === res.device.pairingCode)
          ? prev.map((d) => (d.pairingCode === res.device.pairingCode ? res.device : d))
          : [res.device, ...prev]
      );
      if (res.system) {
        setScadaSystems((prev) => ({ ...prev, [res.system!.systemId]: res.system! }));
      }
      pushToast({
        title: `Pin Mapping Saved (${res.device.pairingCode})`,
        description: 'GPIO & port functions synced to block PLC & queued for controller.',
        variant: 'success',
      });
      return res.device;
    },
    [discoveredEsps, pushToast]
  );

  const forgetEspWifi = useCallback(
    async (pairingCode: string) => {
      const res = await (async () => {
        try {
          return await apiRequest<{
            ok: boolean;
            directSent: boolean;
            queuedForSystemId: string | null;
            device: DiscoveredEspDevice;
            message: string;
          }>(`/api/hardware/devices/${encodeURIComponent(pairingCode)}/forget-wifi`, {
            method: 'POST',
            timeoutMs: 8000,
          });
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          const existing = discoveredEsps.find(
            (d) =>
              d.pairingCode.toUpperCase() === pairingCode.toUpperCase() ||
              d.deviceId.toUpperCase() === pairingCode.toUpperCase()
          );
          const relayed = await pushVcsRemoteCommand('FORGET_WIFI', existing?.pairedSystemId, {
            pairingCode,
          });
          const fallbackDev: DiscoveredEspDevice = existing
            ? { ...existing, wifiSsid: undefined, ipAddress: undefined, connectionMode: 'AP' }
            : {
                deviceId: `STAGE7-${pairingCode.toUpperCase()}`,
                pairingCode: pairingCode.toUpperCase(),
                connectionMode: 'AP',
                scope: 'BLOCK',
                lastSeenAt: new Date().toISOString(),
              };
          return {
            ok: true,
            directSent: false,
            queuedForSystemId: relayed ? (fallbackDev.pairedSystemId ?? 'VCS-CLOUD') : null,
            device: fallbackDev,
            message: relayed
              ? 'Sent Forget Wi-Fi via VCS Live Cloud to your office backend & controller.'
              : 'Backend offline: cleared Wi-Fi record locally. Connect to local MotorOps backend or hold MENU+SELECT reset on the ESP32 to clear hardware Wi-Fi.',
          };
        }
      })();

      const normCode = res.device.pairingCode.toUpperCase();
      setDiscoveredEsps((prev) =>
        prev.map((d) =>
          d.pairingCode.toUpperCase() === normCode || d.deviceId.toUpperCase() === normCode
            ? {
                ...d,
                ...res.device,
                wifiSsid: undefined,
                ipAddress: undefined,
                connectionMode: 'AP',
                remoteControllable: false,
              }
            : d
        )
      );
      pushToast({
        title: `Forget Wi-Fi (${res.device.pairingCode})`,
        description: res.message,
        variant: res.directSent || res.queuedForSystemId ? 'success' : 'info',
      });
      return res;
    },
    [discoveredEsps, pushToast, pushVcsRemoteCommand]
  );

  const removeEspDevice = useCallback(
    async (pairingCode: string) => {
      const res = await (async () => {
        try {
          return await apiRequest<{ ok: boolean; pairingCode: string }>(
            `/api/hardware/devices/${encodeURIComponent(pairingCode)}`,
            { method: 'DELETE' }
          );
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          return { ok: true, pairingCode };
        }
      })();
      const codeUpper = res.pairingCode.toUpperCase();
      setDiscoveredEsps((prev) =>
        prev.filter((d) => d.pairingCode.toUpperCase() !== codeUpper)
      );
      setModConfig((prev) => {
        if (!prev.espModules[codeUpper]) return prev;
        const nextModules = { ...prev.espModules };
        delete nextModules[codeUpper];
        return { ...prev, espModules: nextModules };
      });
      pushToast({
        title: `Removed Controller (${res.pairingCode})`,
        description: 'Controller removed from Connected Devices.',
        variant: 'info',
      });
    },
    [pushToast]
  );

  const pairEspDevice = useCallback(
    async (params: {
      pairingCode: string;
      systemId?: string;
      houseId?: string;
      scope?: 'BLOCK' | 'HOUSE';
    }): Promise<DiscoveredEspDevice | null> => {
      const res = await (async () => {
        try {
          return await apiRequest<{ device: DiscoveredEspDevice; system?: ScadaSystemSnapshot }>(
            '/api/hardware/pair',
            {
              method: 'POST',
              body: JSON.stringify(params),
            }
          );
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          const existing = discoveredEsps.find(
            (d) => d.pairingCode.toUpperCase() === params.pairingCode.toUpperCase()
          );
          const linked: DiscoveredEspDevice = existing
            ? {
                ...existing,
                pairedSystemId: params.systemId ?? existing.pairedSystemId,
                pairedHouseId: params.houseId,
                scope: params.scope ?? existing.scope ?? 'BLOCK',
              }
            : {
                deviceId: `STAGE7-${params.pairingCode}`,
                pairingCode: params.pairingCode.toUpperCase(),
                connectionMode: 'STA',
                pairedSystemId: params.systemId,
                pairedHouseId: params.houseId,
                scope: params.scope ?? 'BLOCK',
                lastSeenAt: new Date().toISOString(),
              };
          return { device: linked };
        }
      })();
      if (res.system) {
        setScadaSystems((prev) => ({ ...prev, [res.system!.systemId]: res.system! }));
      }
      setDiscoveredEsps((prev) => {
        const others = prev.filter((d) => d.pairingCode !== res.device.pairingCode);
        return [res.device, ...others];
      });
      pushToast({
        title: `Device Paired (${res.device.pairingCode})`,
        description: `Connected ${res.device.deviceId} privately.`,
        variant: 'success',
      });
      return res.device;
    },
    [discoveredEsps, pushToast]
  );

  const connectDirectDevice = useCallback(
    async (params: {
      ipOrHost?: string;
      pairingCode?: string;
      systemId?: string;
      houseId?: string;
      scope?: 'BLOCK' | 'HOUSE';
    }): Promise<DiscoveredEspDevice | null> => {
      const res = await (async () => {
        try {
          return await apiRequest<{
            ok: boolean;
            probed: boolean;
            device: DiscoveredEspDevice;
            system?: ScadaSystemSnapshot;
          }>('/api/hardware/probe-connect', {
            method: 'POST',
            body: JSON.stringify(params),
            timeoutMs: 12000,
          });
        } catch (err) {
          const isCloudOrOffline =
            !(err instanceof ApiError) || err.status === 404 || err.status === 401;
          if (!isCloudOrOffline) throw err;
          const code =
            params.pairingCode?.trim().toUpperCase() ||
            `GSV-${(params.ipOrHost ?? 'NODE').replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() || 'NODE'}`;
          const device: DiscoveredEspDevice = {
            deviceId: params.ipOrHost ? `CTRL-${code}` : `STAGE7-${code}`,
            pairingCode: code,
            ipAddress: params.ipOrHost,
            connectionMode: params.ipOrHost === '192.168.4.1' ? 'AP' : 'STA',
            pairedSystemId: params.systemId,
            pairedHouseId: params.houseId,
            scope: params.scope ?? 'BLOCK',
            lastSeenAt: new Date().toISOString(),
          };
          return { ok: true, probed: false, device };
        }
      })();
      if (res.system) {
        setScadaSystems((prev) => ({ ...prev, [res.system!.systemId]: res.system! }));
      }
      setDiscoveredEsps((prev) => {
        const others = prev.filter((d) => d.pairingCode !== res.device.pairingCode);
        return [res.device, ...others];
      });
      pushToast({
        title: res.probed
          ? `Connected Controller (${res.device.pairingCode})`
          : `Device Linked (${res.device.pairingCode})`,
        description: res.device.ipAddress
          ? `${res.device.deviceId} reachable at ${res.device.ipAddress}.`
          : `${res.device.deviceId} paired successfully.`,
        variant: 'success',
      });
      return res.device;
    },
    [pushToast]
  );

  const triggerHouseBurst = useCallback(
    (systemId: string, houseId: string, burstLiters = 130) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(
          `/api/systems/${systemId}/houses/${encodeURIComponent(houseId)}/burst`,
          {
            method: 'POST',
            body: JSON.stringify({ burstLiters }),
          }
        )
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: `Short-Period Burst Recorded (${houseId})`,
              description: `Measured +${burstLiters} L rapid draw; quota & violation notice rules evaluated.`,
              variant: 'warning',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({ title: 'Burst Update Failed', description: err.message, variant: 'error' });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const boosted: ScadaSystemSnapshot = {
          ...sys,
          destinationTank: {
            ...sys.destinationTank,
            floorUsers: sys.destinationTank.floorUsers.map((h) =>
              h.id === houseId || h.unitLabel === houseId
                ? {
                    ...h,
                    dailyLiters: Number((h.dailyLiters + burstLiters).toFixed(1)),
                    shortWindowLiters: Number((h.shortWindowLiters + burstLiters).toFixed(1)),
                    drawingWater: true,
                    flowRateLpm: 14.0,
                  }
                : h
            ),
          },
        };
        const res = stepSimulatedSystemDetailed(boosted, 1);
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
        if (res.emittedAlarms.length > 0) setAlarms((prev) => [...res.emittedAlarms, ...prev]);
        if (res.emittedReports.length > 0) setReports((prev) => [...res.emittedReports, ...prev]);
        if (res.emittedNotifications.length > 0) {
          setNotifications((prev) => [...res.emittedNotifications, ...prev]);
        }
      }
      pushToast({
        title: `Short-Period Burst Recorded (${houseId})`,
        description: `Measured +${burstLiters} L rapid draw; quota & violation notice rules evaluated.`,
        variant: 'warning',
      });
    },
    [backendStatus, pushToast]
  );

  const resetHouseLimit = useCallback(
    (systemId: string, houseId: string) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(
          `/api/systems/${systemId}/houses/${encodeURIComponent(houseId)}/reset-limit`,
          {
            method: 'POST',
            body: JSON.stringify({
              operatorId: currentUser?.operatorId ?? 'User',
              userTier,
            }),
          }
        )
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: `Quota Reset (${houseId})`,
              description: 'House limit cleared and water supply unlocked.',
              variant: 'success',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({ title: 'Reset Limit Failed', description: err.message, variant: 'error' });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const nextAuto = checkLocalAdminOverride(sys, 'houseQuota', `House Quota (${houseId})`);
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...sys,
            autoControl: nextAuto,
            destinationTank: {
              ...sys.destinationTank,
              floorUsers: sys.destinationTank.floorUsers.map((h) =>
                h.id === houseId || h.unitLabel === houseId
                  ? {
                      ...h,
                      assignedLimitLiters: null,
                      cutoffActive: false,
                      shortWindowLiters: 8,
                      drawingWater: true,
                      flowRateLpm: 6.5,
                    }
                  : h
              ),
            },
          },
        }));
        void pushVcsRemoteCommand('RESET_HOUSE_LIMIT', systemId, { houseId });
      }
      pushToast({
        title: `Water Supply Restored (${houseId})`,
        description:
          userTier === 'Admin'
            ? 'Quota cutoff cleared by Admin / Manager.'
            : 'Cutoff cleared by Normal User (Admin override logged).',
        variant: userTier === 'Admin' ? 'success' : 'warning',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, pushVcsRemoteCommand, userTier]
  );

  const addBlock = useCallback(
    async (input: CreateBlockInput): Promise<ScadaSystemSnapshot | null> => {
      const cleanName = input.name.trim();
      if (!cleanName) return null;

      if (backendStatus === 'connected') {
        const res = await apiRequest<{ system: ScadaSystemSnapshot }>('/api/systems', {
          method: 'POST',
          body: JSON.stringify(input),
        });
        setScadaSystems((prev) => ({ ...prev, [res.system.systemId]: res.system }));
        setBlockTrends((prev) => ({ ...prev, [res.system.systemId]: [] }));
        setSelectedSystemIdState(res.system.systemId);
        setSelectedFacilityId(res.system.systemId);
        const countLabel =
          res.system.tankCount === 1
            ? '1 tank'
            : res.system.tankCount === 3
              ? '3 tanks'
              : '2 tanks';
        pushToast({
          title: `Block "${res.system.blockCode}" Added`,
          description: `${countLabel} configured cleanly with zero initial readings.`,
          variant: 'success',
        });
        return res.system;
      }

      const slug =
        cleanName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 16) || 'BLOCK';
      let systemId = `BLK-${slug}`;
      let counter = 2;
      while (scadaSystemsRef.current[systemId]) {
        systemId = `BLK-${slug}-${counter}`;
        counter += 1;
      }
      const created = createEmptyBlockSystem({
        systemId,
        blockName: cleanName,
        controllerTag: input.controllerTag,
        tankCount: input.tankCount,
        tankModel: input.tankModel,
        sourceName: input.sourceName,
        reserveName: input.reserveName,
        destName: input.destName,
        sourceCapacityLiters: input.sourceCapacityLiters,
        reserveCapacityLiters: input.reserveCapacityLiters,
        destCapacityLiters: input.destCapacityLiters,
        initialCustomValves: input.initialCustomValves,
      });
      setScadaSystems((prev) => {
        const next = { ...prev, [created.systemId]: created };
        saveUserLocalScadaCache(currentUser, next);
        return next;
      });
      lastLocalBlockAddAtRef.current = Date.now();
      setBlockTrends((prev) => ({ ...prev, [created.systemId]: [] }));
      setSelectedSystemIdState(created.systemId);
      setSelectedFacilityId(created.systemId);
      addActivity('Added block', cleanName, 'system');
      void pushVcsRemoteCommand('CREATE_BLOCK', undefined, { ...input, name: cleanName });
      pushToast({
        title: `Block "${created.blockCode}" Added`,
        description: vcsCloudConnected
          ? 'Saved to your account & syncing via VCS Live Cloud.'
          : 'Saved locally to your account across refreshes.',
        variant: 'success',
      });
      return created;
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand, vcsCloudConnected]
  );

  const deleteBlock = useCallback(
    async (systemId: string) => {
      const target = scadaSystemsRef.current[systemId];
      if (!target) return;
      if (backendStatus === 'connected') {
        await apiRequest(`/api/systems/${encodeURIComponent(systemId)}`, {
          method: 'DELETE',
        });
      } else {
        void pushVcsRemoteCommand('DELETE_BLOCK', systemId);
      }
      setScadaSystems((prev) => {
        const copy = { ...prev };
        delete copy[systemId];
        if (backendStatus !== 'connected') saveUserLocalScadaCache(currentUser, copy);
        return copy;
      });
      setBlockTrends((prev) => {
        const copy = { ...prev };
        delete copy[systemId];
        return copy;
      });
      if (selectedSystemId === systemId) {
        const remaining = Object.keys(scadaSystemsRef.current).filter((id) => id !== systemId);
        const nextId = remaining[0] ?? '';
        setSelectedSystemIdState(nextId);
        setSelectedFacilityId(nextId);
      }
      addActivity('Removed block', target.blockCode, 'system');
      pushToast({
        title: `Block "${target.blockCode}" Removed`,
        description: 'Block configuration deleted.',
        variant: 'info',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand, selectedSystemId]
  );

  const addHouse = useCallback(
    async (systemId: string, input: CreateHouseInput) => {
      const cleanHouse = input.houseName.trim();
      if (!cleanHouse) return;
      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;

      if (backendStatus === 'connected') {
        const res = await apiRequest<{ system: ScadaSystemSnapshot }>(
          `/api/systems/${encodeURIComponent(systemId)}/houses`,
          {
            method: 'POST',
            body: JSON.stringify(input),
          }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
      } else {
        const existingHouses = sys.destinationTank.floorUsers;
        const unitLabel =
          input.unitLabel?.trim() ||
          cleanHouse.replace(/\s+/g, '').slice(0, 8).toUpperCase() ||
          `H${existingHouses.length + 1}`;
        const newHouse = {
          id: nextSeqId('HSE'),
          floorLabel: input.floorLabel?.trim() ?? '',
          unitLabel,
          userName: cleanHouse,
          drawingWater: false,
          sharePercent: 0,
          dailyLiters: 0,
          flowRateLpm: 0,
          shortWindowLiters: 0,
          shortWindowLimitLiters: Math.max(10, Number(input.shortWindowLimitLiters) || 120),
          assignedLimitLiters: null,
          cutoffActive: false,
        };
        setScadaSystems((prev) => {
          const next = {
            ...prev,
            [systemId]: {
              ...sys,
              destinationTank: {
                ...sys.destinationTank,
                floorUsers: [...existingHouses, newHouse],
              },
            },
          };
          saveUserLocalScadaCache(currentUser, next);
          return next;
        });
        addActivity('Added house', `${sys.blockCode} · ${cleanHouse}`, 'system');
        void pushVcsRemoteCommand('ADD_HOUSE', systemId, { ...input, houseName: cleanHouse });
      }

      pushToast({
        title: `House "${cleanHouse}" Added`,
        description: `Connected to ${sys.blockCode}.`,
        variant: 'success',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand]
  );

  const removeHouse = useCallback(
    async (systemId: string, houseId: string) => {
      const sys = scadaSystemsRef.current[systemId];
      if (!sys) return;
      const target = sys.destinationTank.floorUsers.find((h) => h.id === houseId);

      if (backendStatus === 'connected') {
        const res = await apiRequest<{ system: ScadaSystemSnapshot }>(
          `/api/systems/${encodeURIComponent(systemId)}/houses/${encodeURIComponent(houseId)}`,
          { method: 'DELETE' }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
      } else {
        setScadaSystems((prev) => {
          const next = {
            ...prev,
            [systemId]: {
              ...sys,
              destinationTank: {
                ...sys.destinationTank,
                floorUsers: sys.destinationTank.floorUsers.filter((h) => h.id !== houseId),
              },
            },
          };
          saveUserLocalScadaCache(currentUser, next);
          return next;
        });
        if (target) {
          addActivity('Removed house', `${sys.blockCode} · ${target.userName}`, 'system');
        }
        void pushVcsRemoteCommand('REMOVE_HOUSE', systemId, { houseId });
      }

      pushToast({
        title: `Removed ${target?.userName ?? 'House'}`,
        description: `Disconnected from ${sys.blockCode}.`,
        variant: 'info',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand]
  );

  const zeroBlockReadings = useCallback(
    (systemId: string) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ system: ScadaSystemSnapshot }>(`/api/systems/${systemId}/reset`, {
          method: 'POST',
        })
          .then(({ system }) => {
            setScadaSystems((prev) => ({ ...prev, [systemId]: system }));
            pushToast({
              title: 'Block Telemetry Cleared',
              description: 'Reset tank levels and counters to zero.',
              variant: 'info',
            });
          })
          .catch((err) => {
            if (err instanceof ApiError) {
              pushToast({ title: 'Reset Failed', description: err.message, variant: 'error' });
            } else {
              setBackendStatus('offline');
            }
          });
        return;
      } else {
        setScadaSystems((prev) => {
          const sys = prev[systemId];
          if (!sys) return prev;
          return {
            ...prev,
            [systemId]: {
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
              sourceTank: { ...sys.sourceTank, levelPercent: 0 },
              destinationTank: { ...sys.destinationTank, levelPercent: 0 },
            },
          };
        });
        void pushVcsRemoteCommand('RESET_BLOCK', systemId);
      }
      pushToast({
        title: 'Block Telemetry Cleared',
        description: 'Reset tank levels and counters to zero.',
        variant: 'info',
      });
    },
    [backendStatus, pushToast, pushVcsRemoteCommand]
  );

  const acknowledgeAlarm = useCallback(
    (alarmId: string) => {
      const ackBy = currentUser ? currentUser.operatorId : 'Operator';
      if (backendStatus === 'connected') {
        void apiRequest(`/api/alarms/${alarmId}/acknowledge`, {
          method: 'POST',
          body: JSON.stringify({ operatorId: ackBy }),
        }).catch(() => {});
      } else {
        void pushVcsRemoteCommand('ALARM_ACTION', undefined, { alarmId, action: 'acknowledge' });
      }
      setAlarms((prev) =>
        prev.map((a) =>
          a.id === alarmId ? { ...a, status: 'Acknowledged', acknowledgedBy: ackBy } : a
        )
      );
      addActivity('Acknowledged alert', alarmId, 'alarm');
      pushToast({
        title: `Alert ${alarmId} Acknowledged`,
        description: `Acknowledged by ${ackBy}.`,
        variant: 'success',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand]
  );

  const resolveAlarm = useCallback(
    (alarmId: string) => {
      const ackBy = currentUser ? currentUser.operatorId : 'Operator';
      if (backendStatus === 'connected') {
        void apiRequest(`/api/alarms/${alarmId}/resolve`, {
          method: 'POST',
          body: JSON.stringify({ operatorId: ackBy }),
        }).catch(() => {});
      } else {
        void pushVcsRemoteCommand('ALARM_ACTION', undefined, { alarmId, action: 'resolve' });
      }
      const resolvedIso = new Date().toISOString();
      setAlarms((prev) =>
        prev.map((a) =>
          a.id === alarmId
            ? {
                ...a,
                status: 'Resolved',
                resolvedAt: resolvedIso,
                acknowledgedBy: a.acknowledgedBy ?? ackBy,
              }
            : a
        )
      );
      addActivity('Resolved alert', alarmId, 'alarm');
      pushToast({
        title: `Alert ${alarmId} Resolved`,
        description: 'Moved to alert history.',
        variant: 'info',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand]
  );

  const dismissAlarm = useCallback(
    (alarmId: string) => {
      const ackBy = currentUser ? currentUser.operatorId : 'Operator';
      if (backendStatus === 'connected') {
        void apiRequest(`/api/alarms/${encodeURIComponent(alarmId)}/dismiss`, {
          method: 'POST',
          body: JSON.stringify({ operatorId: ackBy }),
        }).catch(() => {});
      } else {
        void pushVcsRemoteCommand('ALARM_ACTION', undefined, { alarmId, action: 'dismiss' });
      }
      const nowIso = new Date().toISOString();
      const sixMonthsIso = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();
      setAlarms((prev) =>
        prev.map((a) =>
          a.id === alarmId
            ? {
                ...a,
                createdAt: a.createdAt ?? nowIso,
                raisedDate: a.raisedDate ?? nowIso.slice(0, 10),
                expiresAt: a.expiresAt ?? sixMonthsIso,
                dismissedFromView: true,
                dismissedAt: nowIso,
              }
            : a
        )
      );
      pushToast({
        title: `Alert ${alarmId} Removed`,
        description: 'Removed from view; alert record retained in database for 6 months.',
        variant: 'info',
      });
    },
    [backendStatus, currentUser, pushToast, pushVcsRemoteCommand]
  );

  const resolveAllAlarms = useCallback(() => {
    const ackBy = currentUser ? currentUser.operatorId : 'Operator';
    if (backendStatus === 'connected') {
      void apiRequest<{ ok: boolean; alarms?: AlarmItem[] }>('/api/alarms/resolve-all', {
        method: 'POST',
      })
        .then((res) => {
          if (Array.isArray(res.alarms)) setAlarms(res.alarms);
        })
        .catch(() => {});
    } else {
      void pushVcsRemoteCommand('ALARM_ACTION', undefined, { action: 'resolve_all' });
    }
    const resolvedIso = new Date().toISOString();
    setAlarms((prev) =>
      prev.map((a) =>
        a.status === 'Resolved'
          ? a
          : {
              ...a,
              status: 'Resolved',
              resolvedAt: resolvedIso,
              acknowledgedBy: a.acknowledgedBy ?? ackBy,
            }
      )
    );
    addActivity('Resolved all active alerts', 'Alerts Console', 'alarm');
    pushToast({
      title: 'All Alerts Resolved',
      description: 'Active and acknowledged alerts moved to resolved history.',
      variant: 'success',
    });
  }, [addActivity, backendStatus, currentUser, pushToast, pushVcsRemoteCommand]);

  const createProject = useCallback(
    (project: Omit<ProjectItem, 'id' | 'lastUpdated'>) => {
      if (backendStatus === 'connected') {
        void apiRequest<{ project: ProjectItem }>('/api/projects', {
          method: 'POST',
          body: JSON.stringify(project),
        })
          .then(({ project: created }) => {
            setProjects((prev) => (prev.some((p) => p.id === created.id) ? prev : [created, ...prev]));
          })
          .catch(() => {});
        return;
      }
      const next: ProjectItem = {
        ...project,
        id: nextSeqId('PRJ'),
        lastUpdated: 'Just now',
      };
      setProjects((prev) => [next, ...prev]);
    },
    [backendStatus]
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    if (backendStatus === 'connected') {
      void apiRequest('/api/notifications/read-all', { method: 'POST' }).catch(() => {});
    }
  }, [backendStatus]);

  // Live Notification Rule Watchers (critical alarms, offline controller, tank low/high %, house cutoffs)
  useEffect(() => {
    if (!currentUser) {
      stateHydratedRef.current = false;
      seenCriticalAlarmsRef.current = null;
      prevHardwareLiveRef.current = false;
      tankZoneStateRef.current = {};
      cutoffHouseIdsRef.current = null;
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || !stateHydratedRef.current) return;
    if (seenCriticalAlarmsRef.current === null) {
      seenCriticalAlarmsRef.current = new Set(alarms.map((a) => a.id));
      return;
    }
    const seen = seenCriticalAlarmsRef.current;
    let poppedInBatch = 0;
    for (const alarm of alarms) {
      if (seen.has(alarm.id)) continue;
      seen.add(alarm.id);
      if (alarm.status === 'Active' && alarm.severity === 'Critical' && settings.notifyCriticalAlarms) {
        if (poppedInBatch >= 1) continue;
        poppedInBatch += 1;
        const cleanEquip = alarm.equipmentName.replace(/Â·/g, '·');
        const cleanDesc = alarm.description.replace(/Â·/g, '·');
        window.setTimeout(() => {
          pushToast({
            title: `Critical Alarm · ${cleanEquip}`,
            description: cleanDesc,
            variant: 'error',
          });
          if (settings.notifyDesktopPush) {
            sendDesktopNotification(`Critical Alarm: ${cleanEquip}`, cleanDesc);
          }
        }, 0);
      }
    }
  }, [alarms, currentUser, pushToast, settings.notifyCriticalAlarms, settings.notifyDesktopPush]);

  useEffect(() => {
    if (!currentUser || !stateHydratedRef.current) return;
    const wasLive = prevHardwareLiveRef.current;
    prevHardwareLiveRef.current = hardwareConnected;
    if (wasLive && !hardwareConnected && settings.notifyOfflineControllers) {
      const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const title = 'Controller Offline';
      const detail = 'Live heartbeat from the active ESP32 controller stopped.';
      setNotifications((prev) => [
        { id: nextSeqId('NOTIF'), title, detail, timestamp: shortTime, read: false, severity: 'warning' },
        ...prev.slice(0, 29),
      ]);
      pushToast({ title, description: detail, variant: 'warning' });
      if (settings.notifyDesktopPush) sendDesktopNotification(title, detail);
    }
  }, [currentUser, hardwareConnected, pushToast, settings.notifyDesktopPush, settings.notifyOfflineControllers]);

  useEffect(() => {
    if (!currentUser || !stateHydratedRef.current) return;
    const systems = Object.values(scadaSystems);
    if (systems.length === 0) return;
    const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // 1. Tank threshold crossing watcher
    const prevZones = tankZoneStateRef.current;
    for (const sys of systems) {
      const pct = sys.destinationTank.levelPercent;
      const zone: 'normal' | 'low' | 'high' =
        pct <= settings.tankLowWarningPct ? 'low' : pct >= settings.tankHighWarningPct ? 'high' : 'normal';
      const oldZone = prevZones[sys.systemId];
      prevZones[sys.systemId] = zone;
      if (oldZone && oldZone !== zone && zone !== 'normal' && settings.notifyTankThresholds) {
        const title = zone === 'low' ? `Low Tank Level · ${sys.blockCode}` : `High Tank Level · ${sys.blockCode}`;
        const detail = `${sys.destinationTank.name} reached ${pct.toFixed(0)}% (threshold ${
          zone === 'low' ? `≤ ${settings.tankLowWarningPct}%` : `≥ ${settings.tankHighWarningPct}%`
        }).`;
        window.setTimeout(() => {
          setNotifications((prev) => [
            { id: nextSeqId('NOTIF'), title, detail, timestamp: shortTime, read: false, severity: 'warning' },
            ...prev.slice(0, 29),
          ]);
          pushToast({ title, description: detail, variant: 'warning' });
          if (settings.notifyDesktopPush) sendDesktopNotification(title, detail);
        }, 0);
      }
    }

    // 2. House quota cutoff watcher
    const currentCutoffs = new Set<string>();
    for (const sys of systems) {
      for (const h of sys.destinationTank.floorUsers) {
        if (h.cutoffActive) currentCutoffs.add(`${sys.systemId}:${h.id}`);
      }
    }
    if (cutoffHouseIdsRef.current === null) {
      cutoffHouseIdsRef.current = currentCutoffs;
      return;
    }
    const prevCutoffs = cutoffHouseIdsRef.current;
    for (const sys of systems) {
      for (const h of sys.destinationTank.floorUsers) {
        const key = `${sys.systemId}:${h.id}`;
        if (h.cutoffActive && !prevCutoffs.has(key) && settings.notifyQuotaCutoffs) {
          const title = `Water Cutoff · ${h.unitLabel}`;
          const detail = `${sys.blockCode} house supply locked at 0 L/min after reaching its quota limit.`;
          setNotifications((prev) => [
            { id: nextSeqId('NOTIF'), title, detail, timestamp: shortTime, read: false, severity: 'critical' },
            ...prev.slice(0, 29),
          ]);
          pushToast({ title, description: detail, variant: 'error' });
          if (settings.notifyDesktopPush) sendDesktopNotification(title, detail);
        }
      }
    }
    cutoffHouseIdsRef.current = currentCutoffs;
  }, [
    currentUser,
    pushToast,
    scadaSystems,
    settings.notifyDesktopPush,
    settings.notifyQuotaCutoffs,
    settings.notifyTankThresholds,
    settings.tankHighWarningPct,
    settings.tankLowWarningPct,
  ]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (backendStatus === 'connected') {
        void apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(patch),
        }).catch(() => {});
      } else if (userTier === 'Admin') {
        void pushVcsRemoteCommand('UPDATE_SETTINGS', undefined, patch as Record<string, unknown>);
      }
      pushToast({
        title: 'Settings Saved',
        description:
          backendStatus === 'connected'
            ? 'Preferences persisted to backend.'
            : 'Preferences saved locally & queued for cloud sync.',
        variant: 'success',
      });
    },
    [backendStatus, pushToast, pushVcsRemoteCommand, userTier]
  );

  const sendTestNotification = useCallback(
    (override?: Partial<AppSettings>) => {
      const effective = { ...settingsRef.current, ...(override ?? {}) };
      const shortTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const title = 'Test MotorOps Alert';
      const detail = `Notification check active (Sound: ${
        effective.notifySoundAlerts ? 'ON' : 'OFF'
      }, Desktop: ${effective.notifyDesktopPush ? 'ON' : 'OFF'}).`;
      setNotifications((prev) => [
        { id: nextSeqId('NOTIF'), title, detail, timestamp: shortTime, read: false, severity: 'info' },
        ...prev.slice(0, 29),
      ]);
      const toastId = nextSeqId('toast');
      setToasts((prev) => [...prev, { id: toastId, title, description: detail, variant: 'info' }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== toastId));
      }, 3400);
      if (effective.notifySoundAlerts) {
        playAlertChime();
      }
      if (effective.notifyDesktopPush) {
        sendDesktopNotification(title, detail);
      }
    },
    []
  );

  const unlockMod = useCallback(
    async (password: string, scope: 'admin' | 'developer' = 'admin') => {
      try {
        const curUser = currentUserRef.current;
        const useExistingAdmin = Boolean(getAuthToken()) && curUser?.userTier === 'Admin';
        if (scope === 'developer' && curUser && curUser.userTier !== 'Admin' && !preDeveloperAuthRef.current) {
          preDeveloperAuthRef.current = { token: getAuthToken(), user: curUser };
        }
        const res = await apiRequest<{ ok: boolean; authToken?: string; modToken: string; admin: AuthUser }>(
          useExistingAdmin ? '/api/mod/unlock' : '/api/admin/unlock',
          {
            method: 'POST',
            body: JSON.stringify({ password, scope }),
          }
        );
        if (!useExistingAdmin && res.authToken) {
          setAuthToken(res.authToken);
        }
        if (res.admin) {
          setCurrentUser({
            ...res.admin,
            userTier: resolveUserTier(res.admin),
          });
        }
        setBackendStatus('connected');
        setModAccessScope(scope);
        setModToken(res.modToken);
        pushToast({
          title: scope === 'developer' ? 'Developer Options Unlocked' : 'Admin Console Unlocked',
          description:
            scope === 'developer'
              ? 'Firmware OTA and basic controller diagnostics active.'
              : 'Verified Hardware Admin · Single-window ESP & Database controls active.',
          variant: 'success',
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.message.includes('sign in')) {
          setAuthToken(null);
          setModToken(null);
          setCurrentUser(null);
          try {
            window.localStorage.removeItem(AUTH_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        }
        const backendMissing = !(err instanceof ApiError) || err.status === 404;
        const offlineMatch = scope === 'developer' ? password === '2VGSV2EMO' : password === '12345678';
        if (backendMissing && offlineMatch) {
          setModAccessScope(scope);
          setModToken('offline-mod-token');
          pushToast({
            title: 'Developer Options Unlocked (Offline Mode)',
            description: 'Running standalone UI without a remote MotorOps API backend.',
            variant: 'info',
          });
          return;
        }
        throw err;
      }
    },
    [pushToast]
  );

  const lockMod = useCallback(
    (silent = false) => {
      setModToken(null);
      setModAccessScope('admin');
      const savedUserAuth = preDeveloperAuthRef.current;
      preDeveloperAuthRef.current = null;
      if (savedUserAuth?.user) {
        setAuthToken(savedUserAuth.token);
        setCurrentUser(savedUserAuth.user);
      }
      if (!silent) {
        pushToast({
          title: savedUserAuth?.user ? 'Returned to User App' : 'Mod Locked',
          description: savedUserAuth?.user
            ? 'Exited Developer Mode cleanly.'
            : 'Admin credentials are required again to access Mod.',
          variant: 'info',
        });
      }
    },
    [pushToast]
  );

  const handleModApiError = useCallback((err: unknown): never => {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      setModToken(null);
    }
    throw err instanceof Error ? err : new Error('Mod request failed.');
  }, []);

  const loadModState = useCallback(async () => {
    if (!modToken) throw new Error('Developer Options is locked.');
    if (modToken === 'offline-mod-token') {
      return { modConfig: modConfigRef.current, discoveredEsps: discoveredEspsRef.current };
    }
    try {
      const res = await apiRequest<{ modConfig: ModConfig; discoveredEsps: DiscoveredEspDevice[] }>(
        '/api/mod/state',
        { headers: { 'X-Mod-Token': modToken } }
      );
      setModConfig(res.modConfig);
      setDiscoveredEsps(res.discoveredEsps);
      return res;
    } catch (err) {
      return handleModApiError(err);
    }
  }, [handleModApiError, modToken]);

  const updateModConfig = useCallback(
    async (patch: {
      disabledSections?: Partial<ModConfig['disabledSections']>;
      hiddenOptions?: Partial<ModConfig['hiddenOptions']>;
      espModules?: Record<string, ModEspModuleSettings>;
    }) => {
      if (!modToken && userTier !== 'Admin') throw new Error('Admin access or Mod unlock required.');
      try {
        const res = await apiRequest<{ modConfig: ModConfig }>('/api/mod/config', {
          method: 'PUT',
          headers: modToken ? { 'X-Mod-Token': modToken } : undefined,
          body: JSON.stringify(patch),
        });
        setModConfig(res.modConfig);
        pushToast({
          title: 'Workspace Policy Saved',
          description: 'App sections, options, and device policy updated.',
          variant: 'success',
        });
        return res.modConfig;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast, userTier]
  );

  const upsertModEspModule = useCallback(
    async (input: {
      moduleId?: string;
      name: string;
      boardType?: ModEspModuleSettings['boardType'];
      enabled?: boolean;
      systemId?: string;
      ipAddress?: string;
      macAddress?: string;
      features?: Partial<ModEspModuleSettings['features']>;
      pinAssignments?: PinAssignment[];
    }) => {
      if (!modToken) throw new Error('Unlock Mod first.');
      try {
        const res = await apiRequest<{
          module: ModEspModuleSettings;
          device: DiscoveredEspDevice;
          modConfig: ModConfig;
        }>('/api/mod/modules', {
          method: 'PUT',
          headers: { 'X-Mod-Token': modToken },
          body: JSON.stringify(input),
        });
        setModConfig(res.modConfig);
        setDiscoveredEsps((prev) => {
          const rest = prev.filter((d) => d.pairingCode !== res.device.pairingCode);
          return [res.device, ...rest];
        });
        pushToast({
          title: `ESP Module Saved (${res.module.moduleId})`,
          description: `${res.module.boardType} · ${res.module.enabled ? 'Enabled' : 'Disabled'} · Synced to backend & device queue.`,
          variant: 'success',
        });
        return res;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast]
  );

  const removeModEspModule = useCallback(
    async (moduleId: string) => {
      if (!modToken) throw new Error('Unlock Mod first.');
      try {
        const res = await apiRequest<{ modConfig: ModConfig }>(
          `/api/mod/modules/${encodeURIComponent(moduleId)}`,
          {
            method: 'DELETE',
            headers: { 'X-Mod-Token': modToken },
          }
        );
        setModConfig(res.modConfig);
        setDiscoveredEsps((prev) =>
          prev.filter((d) => d.pairingCode.toUpperCase() !== moduleId.toUpperCase())
        );
        pushToast({
          title: `Removed Module ${moduleId}`,
          description: 'Unregistered controller from workspace.',
          variant: 'info',
        });
        return res.modConfig;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast]
  );

  const updateModDevicePins = useCallback(
    async (pairingCode: string, pinAssignments: PinAssignment[]) => {
      if (!modToken) throw new Error('Unlock Developer Options first.');
      try {
        const res = await apiRequest<{
          device: DiscoveredEspDevice;
          system?: ScadaSystemSnapshot;
          warnings?: string[];
        }>(`/api/mod/devices/${encodeURIComponent(pairingCode)}/pins`, {
          method: 'PUT',
          headers: { 'X-Mod-Token': modToken },
          body: JSON.stringify({ pinAssignments }),
        });
        setDiscoveredEsps((prev) =>
          prev.some((d) => d.pairingCode === res.device.pairingCode)
            ? prev.map((d) => (d.pairingCode === res.device.pairingCode ? res.device : d))
            : [res.device, ...prev]
        );
        if (res.system) {
          setScadaSystems((prev) => ({ ...prev, [res.system!.systemId]: res.system! }));
        }
        pushToast({
          title: `ESP PLC I/O Saved (${res.device.pairingCode})`,
          description: res.system
            ? `Assignments synced to ${res.system.blockCode} PLC I/O & queued for controller.`
            : 'GPIO assignments saved & queued for controller.',
          variant: 'success',
        });
        return res.device;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast]
  );

  const modFetch = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (!modToken) throw new Error('Unlock Developer Options first.');
      try {
        return await apiRequest<T>(path, {
          ...init,
          headers: {
            ...(init?.headers ?? {}),
            'X-Mod-Token': modToken,
          },
        });
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken]
  );

  const updateModDeviceMetadata = useCallback(
    async (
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
      }
    ) => {
      const res = await modFetch<{ ok: boolean; device: DiscoveredEspDevice; modConfig: ModConfig }>(
        `/api/mod/devices/${encodeURIComponent(pairingCode)}/metadata`,
        {
          method: 'PUT',
          body: JSON.stringify(patch),
        }
      );
      setDiscoveredEsps((prev) =>
        prev.some((d) => d.pairingCode === res.device.pairingCode)
          ? prev.map((d) => (d.pairingCode === res.device.pairingCode ? res.device : d))
          : [res.device, ...prev]
      );
      setModConfig(res.modConfig);
      pushToast({
        title: `ESP Profile Updated (${res.device.pairingCode})`,
        description: `${res.device.deviceId} · v${res.device.firmwareVersion ?? '1.0.0'} synced to database & hardware queue.`,
        variant: 'success',
      });
      return res.device;
    },
    [modFetch, pushToast]
  );

  const sendModDeviceCommand = useCallback(
    async (moduleId: string, action: 'REBOOT' | 'SYNC_CONFIG' | 'FORGET_WIFI', ipAddress?: string) => {
      if (!modToken) throw new Error('Unlock Mod first.');
      try {
        const res = await apiRequest<{ ok: boolean; message: string }>(
          `/api/mod/modules/${encodeURIComponent(moduleId)}/command`,
          {
            method: 'POST',
            headers: { 'X-Mod-Token': modToken },
            body: JSON.stringify({ action, ipAddress }),
          }
        );
        pushToast({
          title: `Device Command (${action})`,
          description: res.message,
          variant: 'info',
        });
        return res.message;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast]
  );

  const upsertModTankValve = useCallback(
    async (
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
      }
    ) => {
      if (!modToken && userTier !== 'Admin') throw new Error('Admin access or Developer Options unlock required.');
      try {
        const res = await apiRequest<{ ok: boolean; system: ScadaSystemSnapshot; item: CustomTankFlowItem }>(
          `/api/mod/systems/${encodeURIComponent(systemId)}/valves`,
          {
            method: 'POST',
            headers: modToken ? { 'X-Mod-Token': modToken } : undefined,
            body: JSON.stringify(input),
          }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
        pushToast({
          title: `Tank ${res.item.tag} Added`,
          description: `${res.item.label} (${res.item.flowRateLpm} L/m) synced to tank schematic.`,
          variant: 'success',
        });
        return { system: res.system, item: res.item };
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast, userTier]
  );

  const removeModTankValve = useCallback(
    async (systemId: string, valveId: string) => {
      if (!modToken && userTier !== 'Admin') throw new Error('Admin access or Developer Options unlock required.');
      try {
        const res = await apiRequest<{ ok: boolean; system: ScadaSystemSnapshot }>(
          `/api/mod/systems/${encodeURIComponent(systemId)}/valves/${encodeURIComponent(valveId)}`,
          {
            method: 'DELETE',
            headers: modToken ? { 'X-Mod-Token': modToken } : undefined,
          }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
        pushToast({
          title: 'Tank Valve / Flow Removed',
          description: 'Updated tank schematic.',
          variant: 'info',
        });
        return res.system;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [handleModApiError, modToken, pushToast, userTier]
  );

  const runModServiceAction = useCallback(
    async (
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
      }
    ) => {
      if (!modToken && userTier !== 'Admin') {
        throw new Error('Admin access or Developer Options unlock required.');
      }
      if (modToken === 'offline-mod-token' || backendStatus !== 'connected') {
        let msg = `Applied ${input.action}`;
        setScadaSystems((prev) => {
          const cur = prev[systemId];
          if (!cur) return prev;
          const nextAuto = { ...cur.autoControl };
          let nextPump = cur.pumpState;
          let nextOp = cur.operatingMode;
          const nextHw = cur.hardware ? { ...cur.hardware } : undefined;
          if (input.action === 'opMode') {
            nextAuto.operationMode =
              String(input.value) === 'STARTER' ? 'STARTER' : String(input.value) === 'DUAL' ? 'DUAL' : 'NORMAL';
            nextAuto.dualProbeEnabled = nextAuto.operationMode === 'DUAL';
            msg = `System mode set to ${nextAuto.operationMode}`;
          } else if (input.action === 'normalSub') {
            nextAuto.normalSubMode = String(input.value) as typeof nextAuto.normalSubMode;
            msg = `Run mode set to ${nextAuto.normalSubMode}`;
          } else if (input.action === 'timingMode') {
            nextAuto.timingMode = String(input.value) as typeof nextAuto.timingMode;
            nextOp = nextAuto.timingMode === 'MANUAL' ? 'MANUAL' : 'AUTO';
            msg = `Timing program set to ${nextAuto.timingMode}`;
          } else if (input.action === 'wlcSub') {
            nextAuto.wlcSubMode =
              String(input.value) === 'FLOW' ? 'FLOW' : String(input.value) === 'FLOAT' ? 'FLOAT' : 'ULTRASONIC';
            if (nextHw) nextHw.wlcSubMode = nextAuto.wlcSubMode;
            msg = `Level sensor set to ${nextAuto.wlcSubMode}`;
          } else if (input.action === 'ultraMode') {
            nextAuto.wlcSubMode = 'ULTRASONIC';
            nextAuto.ultraMode = String(input.value) === 'DEPTH_PCT' ? 'DEPTH_PCT' : 'INCHES';
            msg = `Ultra sub-mode set to ${nextAuto.ultraMode}`;
          } else if (input.action === 'displayUnit') {
            nextAuto.displayUnit = String(input.value) as typeof nextAuto.displayUnit;
          } else if (input.action === 'semiControl') {
            nextPump = input.value ? 'RUNNING' : 'STOPPED';
          } else if (input.action === 'toggleLcdPage' && nextHw) {
            nextHw.lcdPage = nextHw.lcdPage === 1 ? 0 : 1;
          } else if (input.action === 'resetFlow' && nextHw) {
            nextHw.totalFlowLiters = 0;
            msg = 'Total flow counter reset via cloud';
          }
          return {
            ...prev,
            [systemId]: {
              ...cur,
              operatingMode: nextOp,
              pumpState: nextPump,
              autoControl: nextAuto,
              ...(nextHw ? { hardware: nextHw } : {}),
            },
          };
        });
        void pushVcsRemoteCommand('SERVICE_CMD', systemId, input);
        if (input.action !== 'serialCmd') {
          pushToast({
            title: backendStatus !== 'connected' ? 'Service Console (Cloud)' : 'Service Console',
            description: msg,
            variant: 'info',
          });
        }
        return msg;
      }
      try {
        const res = await apiRequest<{ ok: boolean; system: ScadaSystemSnapshot; message: string }>(
          `/api/mod/systems/${encodeURIComponent(systemId)}/service-action`,
          {
            method: 'POST',
            headers: modToken ? { 'X-Mod-Token': modToken } : undefined,
            body: JSON.stringify(input),
          }
        );
        setScadaSystems((prev) => ({ ...prev, [systemId]: res.system }));
        if (input.action !== 'serialCmd') {
          pushToast({
            title: 'Service Console',
            description: res.message,
            variant: 'info',
          });
        }
        return res.message;
      } catch (err) {
        return handleModApiError(err);
      }
    },
    [backendStatus, handleModApiError, modToken, pushToast, pushVcsRemoteCommand, userTier]
  );

  const facilities = useMemo<WorkspaceFacility[]>(
    () =>
      Object.values(scadaSystems).map((sys) => ({
        id: sys.systemId,
        name: sys.blockCode,
        code: sys.blockCode,
        location: `${sys.destinationTank.floorUsers.length} ${sys.destinationTank.floorUsers.length === 1 ? 'House' : 'Houses'}`,
        systemCount: sys.tankCount ?? 2,
        connectionMode: sys.dataSource === 'LIVE_HARDWARE' ? 'LIVE_HARDWARE' : 'CONFIGURED',
      })),
    [scadaSystems]
  );

  const equipment = useMemo<EquipmentItem[]>(() => {
    const out: EquipmentItem[] = [];
    for (const sys of Object.values(scadaSystems)) {
      const short = sys.systemId.replace(/^BLK-/, '');
      const status =
        sys.dataSource === 'LIVE_HARDWARE'
          ? 'Operational'
          : sys.pumpState === 'RUNNING'
            ? 'Operational'
            : 'Standby';
      out.push(
        {
          id: sys.controllerTag,
          name: `${sys.blockCode} Controller Node`,
          type: 'Controller',
          location: `${sys.blockCode} · Main Panel`,
          facilityId: sys.systemId,
          status,
          operatingMode: sys.operatingMode,
          lastCommunication: sys.lastUpdated,
          favorite: true,
          scadaSystemId: sys.systemId,
          specs: {
            manufacturer: 'GSV Electrical Enterprises',
            model: 'Smart Water Controller',
            firmwareVersion: `v${sys.eepromSync?.configVersion ?? 1}`,
          },
          liveMetrics: [
            { label: 'Relay State', value: sys.irlRelayState },
            { label: 'Source', value: sys.controllerHealth },
          ],
        },
        {
          id: `MTR-${short}`,
          name: `${sys.blockCode} Transfer Motor`,
          type: 'Motor',
          location: `${sys.blockCode} · Pump Skid`,
          facilityId: sys.systemId,
          status,
          operatingMode: sys.operatingMode,
          lastCommunication: sys.lastUpdated,
          favorite: false,
          scadaSystemId: sys.systemId,
          specs: {
            manufacturer: 'GSV Panel Assembly',
            model: 'AC Motor Drive',
            ratedVoltage: '230 V AC',
          },
          liveMetrics: [
            { label: 'Line Voltage', value: String(sys.supplyVoltageVolts), unit: 'V' },
            { label: 'Motor Current', value: String(toCurrentMa(sys.motorCurrentAmps)), unit: 'mA' },
            { label: 'Active Power', value: sys.motorPowerKw.toFixed(2), unit: 'kW' },
            { label: 'Power Factor', value: sys.powerFactor.toFixed(2) },
          ],
        },
        {
          id: sys.systemId,
          name:
            sys.tankCount === 1
              ? `${sys.blockCode} Single Tank (${sys.destinationTank.tag})`
              : sys.tankCount === 3
                ? `${sys.blockCode} Triple Tanks (${sys.sourceTank.tag} / ${sys.reserveTank?.tag ?? 'RESV'} / ${sys.destinationTank.tag})`
                : `${sys.blockCode} Dual Tanks (${sys.sourceTank.tag} / ${sys.destinationTank.tag})`,
          type: 'Tank System',
          location: `${sys.blockCode} · ${sys.destinationTank.floorUsers.length} Houses`,
          facilityId: sys.systemId,
          status,
          operatingMode: sys.operatingMode,
          lastCommunication: sys.lastUpdated,
          favorite: true,
          scadaSystemId: sys.systemId,
          specs: {
            manufacturer: 'GSV Electrical Enterprises',
            model:
              sys.tankCount === 1
                ? `${(sys.destinationTank.capacityLiters / 1000).toFixed(0)}kL Single Tank`
                : sys.tankCount === 3
                  ? `${(sys.sourceTank.capacityLiters / 1000).toFixed(0)}kL + ${((sys.reserveTank?.capacityLiters ?? 15000) / 1000).toFixed(0)}kL + ${(sys.destinationTank.capacityLiters / 1000).toFixed(0)}kL`
                  : `${(sys.sourceTank.capacityLiters / 1000).toFixed(0)}kL Sump + ${(sys.destinationTank.capacityLiters / 1000).toFixed(0)}kL Roof`,
            capacity: `${(
              (sys.tankCount === 1 ? 0 : sys.sourceTank.capacityLiters) +
              (sys.tankCount === 3 ? (sys.reserveTank?.capacityLiters ?? 0) : 0) +
              sys.destinationTank.capacityLiters
            ).toLocaleString()} L`,
          },
          liveMetrics: [
            ...(sys.tankCount === 1
              ? []
              : [{ label: sys.sourceTank.name, value: sys.sourceTank.levelPercent.toFixed(1), unit: '%' }]),
            ...(sys.tankCount === 3 && sys.reserveTank
              ? [{ label: sys.reserveTank.name, value: sys.reserveTank.levelPercent.toFixed(1), unit: '%' }]
              : []),
            { label: sys.destinationTank.name, value: sys.destinationTank.levelPercent.toFixed(1), unit: '%' },
            { label: 'Houses Connected', value: String(sys.destinationTank.floorUsers.length) },
          ],
        }
      );
    }
    return out;
  }, [scadaSystems]);

  const selectedFacility = useMemo(
    () => facilities.find((f) => f.id === selectedFacilityId) ?? facilities[0] ?? null,
    [facilities, selectedFacilityId]
  );

  const activeScadaSystem = useMemo(
    () => scadaSystems[selectedSystemId] ?? Object.values(scadaSystems)[0] ?? null,
    [scadaSystems, selectedSystemId]
  );

  const value: AppContextValue = {
    currentUser,
    userTier,
    signInWithCredentials,
    registerAccount,
    requestPasswordResetOtp,
    resetPasswordWithOtp,
    updateUserProfile,
    logout,
    backendStatus,
    vcsCloudConnected,
    pushVcsRemoteCommand,
    hardwareConnected,
    blockDirectory,
    discoveredEsps,
    otaJobs: cloudOtaJobs,
    scannedAps,
    wifiStatus,
    assignUserHouse,
    toggleHouseSupply,
    scanForEsps,
    refreshWifiStatus,
    enableWifiRadio,
    scanWifiDevices,
    pairWifiDevice,
    provisionWifiRouter,
    cancelWifiPairing,
    assignDevicePins,
    pairEspDevice,
    connectDirectDevice,
    forgetEspWifi,
    removeEspDevice,
    facilities,
    selectedFacility,
    setSelectedFacilityId,
    equipment,
    scadaSystems,
    selectedSystemId,
    setSelectedSystemId,
    activeScadaSystem,
    trendHistory,
    blockTrends,
    addBlock,
    deleteBlock,
    addHouse,
    removeHouse,
    setValveState,
    setPumpState,
    emergencyShutdown,
    releaseEmergencyStop,
    resetEmergencyStop,
    setOperatingMode,
    setFlowDirection,
    updateAutoControl,
    updateProtectionConfig,
    zeroBlockReadings,
    triggerHouseBurst,
    resetHouseLimit,
    setCustomValveState,
    controlPlcChannel,
    addPlcChannel,
    removePlcChannel,
    valveLogs,
    clearValveLogs,
    alarms,
    acknowledgeAlarm,
    resolveAlarm,
    resolveAllAlarms,
    dismissAlarm,
    reports,
    projects,
    createProject,
    activities,
    notifications,
    markAllNotificationsRead,
    settings,
    updateSettings,
    sendTestNotification,
    modConfig,
    modUnlocked: Boolean(modToken),
    modAccessScope,
    unlockMod,
    lockMod,
    loadModState,
    updateModConfig,
    upsertModEspModule,
    removeModEspModule,
    updateModDevicePins,
    updateModDeviceMetadata,
    modFetch,
    sendModDeviceCommand,
    upsertModTankValve,
    removeModTankValve,
    runModServiceAction,
    toasts,
    pushToast,
    dismissToast,
    sidebarCollapsed,
    setSidebarCollapsed,
    commandPaletteOpen,
    setCommandPaletteOpen,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
