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
import { ApiError, apiRequest, getWsUrl, setAuthToken } from '../services/apiClient';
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
  DiscoveredEspDevice,
  EquipmentItem,
  FlowDirection,
  HardwareProtectionConfig,
  ModConfig,
  ModEspModuleSettings,
  NotificationItem,
  OperatingMode,
  PinAssignment,
  ProjectItem,
  PumpRunState,
  ReportItem,
  RouterNetworkSummary,
  ScadaSystemSnapshot,
  ScannedApDevice,
  TelemetryTrendPoint,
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

function saveLastUser(user: AuthUser) {
  try {
    window.localStorage.setItem(
      LAST_USER_STORAGE_KEY,
      JSON.stringify({
        username: user.username,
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

function buildInitialBlockTrends(): Record<string, TelemetryTrendPoint[]> {
  return {};
}

export interface CreateBlockInput {
  name: string;
  controllerTag?: string;
  sourceCapacityLiters?: number;
  destCapacityLiters?: number;
}

export interface CreateHouseInput {
  houseName: string;
  floorLabel?: string;
  unitLabel?: string;
  shortWindowLimitLiters?: number;
}

interface AppContextValue {
  currentUser: AuthUser | null;
  userTier: 'Admin' | 'User';
  login: (user: AuthUser) => void;
  signInWithCredentials: (username: string, password: string) => Promise<void>;
  registerAccount: (username: string, password: string, userTier: 'Admin' | 'User') => Promise<void>;
  updateUserProfile: (patch: { username?: string; avatarUrl?: string | null }) => Promise<AuthUser>;
  logout: () => void;

  backendStatus: BackendConnectionStatus;
  hardwareConnected: boolean;
  blockDirectory: BlockDirectoryEntry[];
  discoveredEsps: DiscoveredEspDevice[];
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
  setPumpState: (systemId: string, nextState: PumpRunState) => void;
  setOperatingMode: (systemId: string, nextMode: OperatingMode) => void;
  setFlowDirection: (systemId: string, nextDirection: FlowDirection) => void;
  updateAutoControl: (systemId: string, patch: Partial<AutoControlConfig>) => void;
  updateProtectionConfig: (systemId: string, patch: Partial<HardwareProtectionConfig>) => void;
  resetDemoLevels: (systemId: string) => void;
  triggerHouseBurst: (systemId: string, houseId: string, burstLiters?: number) => void;
  resetHouseLimit: (systemId: string, houseId: string) => void;
  valveLogs: ValveEventLogEntry[];
  clearValveLogs: () => void;

  alarms: AlarmItem[];
  acknowledgeAlarm: (alarmId: string) => void;
  resolveAlarm: (alarmId: string) => void;

  reports: ReportItem[];
  projects: ProjectItem[];
  createProject: (project: Omit<ProjectItem, 'id' | 'lastUpdated'>) => void;

  activities: ActivityItem[];
  notifications: NotificationItem[];
  markAllNotificationsRead: () => void;

  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;

  modConfig: ModConfig;
  modUnlocked: boolean;
  unlockMod: (username: string, password: string) => Promise<void>;
  lockMod: () => void;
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
  sendModDeviceCommand: (
    moduleId: string,
    action: 'REBOOT' | 'SYNC_CONFIG',
    ipAddress?: string
  ) => Promise<string>;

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
  const [backendStatus, setBackendStatus] = useState<BackendConnectionStatus>('connecting');
  const [hardwareConnected, setHardwareConnected] = useState(false);
  const [blockDirectory, setBlockDirectory] = useState<BlockDirectoryEntry[]>([]);
  const [discoveredEsps, setDiscoveredEsps] = useState<DiscoveredEspDevice[]>([]);
  const [scannedAps, setScannedAps] = useState<ScannedApDevice[]>([]);
  const [wifiStatus, setWifiStatus] = useState<WifiInterfaceStatus | null>(null);

  const [selectedFacilityId, setSelectedFacilityId] = useState<string>('');
  const [scadaSystems, setScadaSystems] = useState<Record<string, ScadaSystemSnapshot>>(
    INITIAL_SCADA_SYSTEMS
  );
  const scadaSystemsRef = useRef(scadaSystems);
  useEffect(() => {
    scadaSystemsRef.current = scadaSystems;
  }, [scadaSystems]);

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
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [modConfig, setModConfig] = useState<ModConfig>(DEFAULT_MOD_CONFIG);
  const [modToken, setModToken] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const userTier = useMemo(() => resolveUserTier(currentUser), [currentUser]);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = nextSeqId('toast');
    setToasts((prev) => [...prev, { ...toast, id }]);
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
          isSimulated: true,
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
          blockDirectory?: BlockDirectoryEntry[];
        }>('/api/workspace');
        if (cancelled) return;
        if (data.scadaSystems) setScadaSystems(data.scadaSystems);
        if (data.trendHistory) setTrendHistory(data.trendHistory);
        if (data.blockTrends) setBlockTrends(data.blockTrends);
        if (data.valveLogs) setValveLogs(data.valveLogs);
        if (data.alarms) setAlarms(data.alarms);
        if (data.reports) setReports(data.reports);
        if (data.projects) setProjects(data.projects);
        if (data.activities) setActivities(data.activities);
        if (data.notifications) setNotifications(data.notifications);
        if (data.settings) setSettings(data.settings);
        if (data.modConfig) setModConfig(data.modConfig);
        if (data.blockDirectory) setBlockDirectory(data.blockDirectory);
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
            if (d.settings) setSettings(d.settings);
            if (d.modConfig) setModConfig(d.modConfig);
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

  const login = useCallback(
    (user: AuthUser) => {
      const normalized: AuthUser = {
        ...user,
        userTier: resolveUserTier(user),
      };
      setCurrentUser(normalized);
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // ignore storage errors
      }
      void apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(normalized),
      }).catch(() => {});
      pushToast({
        title: `Signed in as ${normalized.operatorId}`,
        description: `${normalized.userTier} Access · GSV Electrical Enterprises`,
        variant: 'success',
      });
    },
    [pushToast]
  );

  const logout = useCallback(() => {
    setCurrentUser(null);
    setAuthToken(null);
    setModToken(null);
    setCommandPaletteOpen(false);
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const signInWithCredentials = useCallback(
    async (username: string, password: string) => {
      try {
        const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        const normalized: AuthUser = {
          ...res.user,
          userTier: resolveUserTier(res.user),
        };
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
        if (err instanceof ApiError) throw err;

        // Offline / standalone fallback if backend server is unreachable
        const clean = username.trim();
        const lower = clean.toLowerCase();
        let offlineTier: 'Admin' | 'User' | null = null;
        let displayOp = clean;
        if (lower === 'manager' && password === 'admin123') {
          offlineTier = 'Admin';
          displayOp = 'Complex Manager';
        } else if (lower === 'resident' && password === 'user123') {
          offlineTier = 'User';
          displayOp = 'Resident User';
        } else {
          try {
            const rawLocal = window.localStorage.getItem('motorops_offline_accounts');
            const parsed = rawLocal
              ? (JSON.parse(rawLocal) as Array<{ username: string; password: string; userTier: 'Admin' | 'User' }>)
              : [];
            const found = parsed.find(
              (a) => a.username.toLowerCase() === lower && a.password === password
            );
            if (found) offlineTier = found.userTier;
          } catch {
            // ignore
          }
        }
        if (!offlineTier) {
          throw new Error('Backend offline: use resident/user123 or manager/admin123 (or create a local account).');
        }
        const offlineUser: AuthUser = {
          username: clean,
          operatorId: displayOp,
          role: offlineTier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
          userTier: offlineTier,
          facilityAccess: 'Apartment Complex · Offline Mode',
        };
        setBackendStatus('offline');
        setCurrentUser(offlineUser);
        saveLastUser(offlineUser);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(offlineUser));
        } catch {
          // ignore
        }
        pushToast({
          title: `Signed in Offline (${offlineUser.operatorId})`,
          description: 'Backend not reached; running standalone simulation mode.',
          variant: 'warning',
        });
      }
    },
    [pushToast]
  );

  const registerAccount = useCallback(
    async (username: string, password: string, tier: 'Admin' | 'User') => {
      try {
        const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ username, password, userTier: tier }),
        });
        setAuthToken(res.token);
        const normalized: AuthUser = {
          ...res.user,
          userTier: resolveUserTier(res.user),
        };
        setCurrentUser(normalized);
        saveLastUser(normalized);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore storage errors
        }
        pushToast({
          title: `Account Created (${normalized.operatorId})`,
          description: `${normalized.userTier} Access · Saved to Backend`,
          variant: 'success',
        });
      } catch (err) {
        if (err instanceof ApiError) throw err;

        const clean = username.trim();
        if (clean.length < 2 || password.length < 4) {
          throw new Error('Name (min 2 chars) and password (min 4 chars) are required.');
        }
        try {
          const rawLocal = window.localStorage.getItem('motorops_offline_accounts');
          const list = rawLocal
            ? (JSON.parse(rawLocal) as Array<{ username: string; password: string; userTier: 'Admin' | 'User' }>)
            : [];
          list.push({ username: clean, password, userTier: tier });
          window.localStorage.setItem('motorops_offline_accounts', JSON.stringify(list));
        } catch {
          // ignore
        }
        const offlineUser: AuthUser = {
          username: clean,
          operatorId: clean,
          role: tier === 'Admin' ? 'SCADA Administrator' : 'Plant Operator',
          userTier: tier,
          facilityAccess: 'Apartment Complex · Offline Mode',
        };
        setBackendStatus('offline');
        setCurrentUser(offlineUser);
        saveLastUser(offlineUser);
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(offlineUser));
        } catch {
          // ignore
        }
        pushToast({
          title: `Offline Account Created (${offlineUser.operatorId})`,
          description: 'Backend unreachable; running standalone mode.',
          variant: 'warning',
        });
      }
    },
    [pushToast]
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
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
            pushToast({
              title: `Control Mode: ${nextMode}`,
              description:
                nextMode === 'AUTO'
                  ? 'Automatic water-level & electrical interlock loop active.'
                  : 'Manual operator control enabled.',
              variant: 'info',
            });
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
        const sys = scadaSystemsRef.current[systemId];
        if (!sys) return;
        const nextAuto = checkLocalAdminOverride(sys, 'operatingMode', `Operating Mode (${nextMode})`);
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: { ...sys, operatingMode: nextMode, autoControl: nextAuto },
        }));
      }
      pushToast({
        title: `Control Mode: ${nextMode}`,
        description:
          nextMode === 'AUTO'
            ? 'Automatic water-level & electrical interlock loop active.'
            : 'Manual operator control enabled.',
        variant: 'info',
      });
    },
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
      }
    },
    [backendStatus, pushToast]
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
    async (patch: { username?: string; avatarUrl?: string | null }): Promise<AuthUser> => {
      let updated: AuthUser;
      if (backendStatus === 'connected') {
        const res = await apiRequest<{ user: AuthUser }>('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify(patch),
        });
        updated = res.user;
      } else {
        const cleanName = typeof patch.username === 'string' ? patch.username.trim() : undefined;
        if (cleanName !== undefined && (cleanName.length < 2 || cleanName.length > 48)) {
          throw new Error('Display name must be between 2 and 48 characters.');
        }
        updated = {
          ...(currentUser ?? {
            username: 'User',
            operatorId: 'User',
            role: 'Plant Operator',
            userTier: 'User',
            facilityAccess: 'MotorOps Workspace',
          }),
          ...(cleanName ? { username: cleanName, operatorId: cleanName } : {}),
          ...(patch.avatarUrl !== undefined
            ? { avatarUrl: patch.avatarUrl || undefined }
            : {}),
        };
      }

      setCurrentUser(updated);
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
      pushToast({
        title: 'Profile Updated',
        description: `Saved profile for ${updated.username}.`,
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
        pushToast({
          title: 'Cannot Change Water Supply',
          description: err instanceof Error ? err.message : 'Not permitted.',
          variant: 'error',
        });
      }
    },
    [pushToast]
  );

  const scanForEsps = useCallback(async (): Promise<DiscoveredEspDevice[]> => {
    const res = await apiRequest<{ devices: DiscoveredEspDevice[] }>('/api/hardware/discovered');
    setDiscoveredEsps(res.devices);
    return res.devices;
  }, []);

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
    const res = await apiRequest<{
      wifiStatus: WifiInterfaceStatus;
      apDevices: ScannedApDevice[];
      pairedDevices: DiscoveredEspDevice[];
    }>('/api/hardware/wifi-scan', { timeoutMs: 25000 });
    setWifiStatus(res.wifiStatus);
    setScannedAps(res.apDevices);
    setDiscoveredEsps(res.pairedDevices);
    return res;
  }, []);

  const pairWifiDevice = useCallback(
    async (params: {
      ssid: string;
      apPassword?: string;
      authentication?: string;
      systemId?: string;
      houseId?: string;
      scope?: 'BLOCK' | 'HOUSE';
    }) => {
      const res = await apiRequest<{
        apSsid: string;
        previousSsid?: string;
        routerNetworks?: RouterNetworkSummary[];
        lanServerUrl: string;
        device: DiscoveredEspDevice;
        system?: ScadaSystemSnapshot;
      }>('/api/hardware/wifi-pair', {
        method: 'POST',
        body: JSON.stringify(params),
        timeoutMs: 30000,
      });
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
      const res = await apiRequest<{
        ok: boolean;
        reconnectedSsid: string;
        serverUrl: string;
      }>('/api/hardware/provision-ap', {
        method: 'POST',
        body: JSON.stringify(params),
        timeoutMs: 16000,
      });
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
      const res = await apiRequest<{ device: DiscoveredEspDevice }>(
        `/api/hardware/devices/${encodeURIComponent(pairingCode)}/pins`,
        {
          method: 'PUT',
          body: JSON.stringify({ pinAssignments }),
        }
      );
      setDiscoveredEsps((prev) =>
        prev.map((d) => (d.pairingCode === res.device.pairingCode ? res.device : d))
      );
      pushToast({
        title: `Pin Mapping Saved (${res.device.pairingCode})`,
        description: 'GPIO & port functions queued for controller.',
        variant: 'success',
      });
      return res.device;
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
      const res = await apiRequest<{ device: DiscoveredEspDevice; system?: ScadaSystemSnapshot }>(
        '/api/hardware/pair',
        {
          method: 'POST',
          body: JSON.stringify(params),
        }
      );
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
    [backendStatus, checkLocalAdminOverride, currentUser, pushToast, userTier]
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
        pushToast({
          title: `Block "${res.system.blockCode}" Added`,
          description: 'Dual tanks configured cleanly with zero initial readings.',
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
        sourceCapacityLiters: input.sourceCapacityLiters,
        destCapacityLiters: input.destCapacityLiters,
      });
      setScadaSystems((prev) => ({ ...prev, [created.systemId]: created }));
      setBlockTrends((prev) => ({ ...prev, [created.systemId]: [] }));
      setSelectedSystemIdState(created.systemId);
      setSelectedFacilityId(created.systemId);
      addActivity('Added block', cleanName, 'system');
      pushToast({
        title: `Block "${created.blockCode}" Added`,
        description: 'Ready for house connections & hardware telemetry.',
        variant: 'success',
      });
      return created;
    },
    [addActivity, backendStatus, pushToast]
  );

  const deleteBlock = useCallback(
    async (systemId: string) => {
      const target = scadaSystemsRef.current[systemId];
      if (!target) return;
      if (backendStatus === 'connected') {
        await apiRequest(`/api/systems/${encodeURIComponent(systemId)}`, {
          method: 'DELETE',
        });
      }
      setScadaSystems((prev) => {
        const copy = { ...prev };
        delete copy[systemId];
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
    [addActivity, backendStatus, pushToast, selectedSystemId]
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
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...sys,
            destinationTank: {
              ...sys.destinationTank,
              floorUsers: [...existingHouses, newHouse],
            },
          },
        }));
        addActivity('Added house', `${sys.blockCode} · ${cleanHouse}`, 'system');
      }

      pushToast({
        title: `House "${cleanHouse}" Added`,
        description: `Connected to ${sys.blockCode}.`,
        variant: 'success',
      });
    },
    [addActivity, backendStatus, pushToast]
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
        setScadaSystems((prev) => ({
          ...prev,
          [systemId]: {
            ...sys,
            destinationTank: {
              ...sys.destinationTank,
              floorUsers: sys.destinationTank.floorUsers.filter((h) => h.id !== houseId),
            },
          },
        }));
        if (target) {
          addActivity('Removed house', `${sys.blockCode} · ${target.userName}`, 'system');
        }
      }

      pushToast({
        title: `Removed ${target?.userName ?? 'House'}`,
        description: `Disconnected from ${sys.blockCode}.`,
        variant: 'info',
      });
    },
    [addActivity, backendStatus, pushToast]
  );

  const resetDemoLevels = useCallback(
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
      }
      pushToast({
        title: 'Block Telemetry Cleared',
        description: 'Reset tank levels and counters to zero.',
        variant: 'info',
      });
    },
    [backendStatus, pushToast]
  );

  const acknowledgeAlarm = useCallback(
    (alarmId: string) => {
      const ackBy = currentUser ? currentUser.operatorId : 'Operator';
      if (backendStatus === 'connected') {
        void apiRequest(`/api/alarms/${alarmId}/acknowledge`, {
          method: 'POST',
          body: JSON.stringify({ operatorId: ackBy }),
        }).catch(() => {});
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
    [addActivity, backendStatus, currentUser, pushToast]
  );

  const resolveAlarm = useCallback(
    (alarmId: string) => {
      const ackBy = currentUser ? currentUser.operatorId : 'Operator';
      if (backendStatus === 'connected') {
        void apiRequest(`/api/alarms/${alarmId}/resolve`, {
          method: 'POST',
          body: JSON.stringify({ operatorId: ackBy }),
        }).catch(() => {});
      }
      setAlarms((prev) =>
        prev.map((a) =>
          a.id === alarmId ? { ...a, status: 'Resolved', acknowledgedBy: a.acknowledgedBy ?? ackBy } : a
        )
      );
      addActivity('Resolved alert', alarmId, 'alarm');
      pushToast({
        title: `Alert ${alarmId} Resolved`,
        description: 'Moved to alert history.',
        variant: 'info',
      });
    },
    [addActivity, backendStatus, currentUser, pushToast]
  );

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

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (backendStatus === 'connected') {
        void apiRequest('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(patch),
        }).catch(() => {});
      }
      pushToast({
        title: 'Settings Saved',
        description: 'Preferences persisted to backend.',
        variant: 'success',
      });
    },
    [backendStatus, pushToast]
  );

  const unlockMod = useCallback(
    async (username: string, password: string) => {
      const res = await apiRequest<{ ok: boolean; modToken: string; admin: AuthUser }>(
        '/api/mod/unlock',
        {
          method: 'POST',
          body: JSON.stringify({ username: username.trim(), password }),
        }
      );
      setModToken(res.modToken);
      pushToast({
        title: 'Admin Mod Unlocked',
        description: `Verified ${res.admin.operatorId} · Full system & controller controls active.`,
        variant: 'success',
      });
    },
    [pushToast]
  );

  const lockMod = useCallback(() => {
    setModToken(null);
    pushToast({
      title: 'Mod Locked',
      description: 'Admin credentials are required again to access Mod.',
      variant: 'info',
    });
  }, [pushToast]);

  const loadModState = useCallback(async () => {
    if (!modToken) throw new Error('Mod is locked.');
    const res = await apiRequest<{ modConfig: ModConfig; discoveredEsps: DiscoveredEspDevice[] }>(
      '/api/mod/state',
      { headers: { 'X-Mod-Token': modToken } }
    );
    setModConfig(res.modConfig);
    setDiscoveredEsps(res.discoveredEsps);
    return res;
  }, [modToken]);

  const updateModConfig = useCallback(
    async (patch: {
      disabledSections?: Partial<ModConfig['disabledSections']>;
      hiddenOptions?: Partial<ModConfig['hiddenOptions']>;
      espModules?: Record<string, ModEspModuleSettings>;
    }) => {
      if (!modToken) throw new Error('Unlock Mod first.');
      const res = await apiRequest<{ modConfig: ModConfig }>('/api/mod/config', {
        method: 'PUT',
        headers: { 'X-Mod-Token': modToken },
        body: JSON.stringify(patch),
      });
      setModConfig(res.modConfig);
      pushToast({
        title: 'Mod Policy Saved',
        description: 'App sections, options, and device policy updated.',
        variant: 'success',
      });
      return res.modConfig;
    },
    [modToken, pushToast]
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
    },
    [modToken, pushToast]
  );

  const removeModEspModule = useCallback(
    async (moduleId: string) => {
      if (!modToken) throw new Error('Unlock Mod first.');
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
    },
    [modToken, pushToast]
  );

  const updateModDevicePins = useCallback(
    async (pairingCode: string, pinAssignments: PinAssignment[]) => {
      if (!modToken) throw new Error('Unlock Mod first.');
      const res = await apiRequest<{ device: DiscoveredEspDevice }>(
        `/api/mod/devices/${encodeURIComponent(pairingCode)}/pins`,
        {
          method: 'PUT',
          headers: { 'X-Mod-Token': modToken },
          body: JSON.stringify({ pinAssignments }),
        }
      );
      setDiscoveredEsps((prev) =>
        prev.map((d) => (d.pairingCode === res.device.pairingCode ? res.device : d))
      );
      pushToast({
        title: `Pins Updated (${res.device.pairingCode})`,
        description: 'GPIO mapping persisted & dispatched to device.',
        variant: 'success',
      });
      return res.device;
    },
    [modToken, pushToast]
  );

  const sendModDeviceCommand = useCallback(
    async (moduleId: string, action: 'REBOOT' | 'SYNC_CONFIG', ipAddress?: string) => {
      if (!modToken) throw new Error('Unlock Mod first.');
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
    },
    [modToken, pushToast]
  );

  const facilities = useMemo<WorkspaceFacility[]>(
    () =>
      Object.values(scadaSystems).map((sys) => ({
        id: sys.systemId,
        name: sys.blockCode,
        code: sys.blockCode,
        location: `${sys.destinationTank.floorUsers.length} ${sys.destinationTank.floorUsers.length === 1 ? 'House' : 'Houses'}`,
        systemCount: 2,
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
          simulatedMetrics: [
            { label: 'Relay State', value: sys.irlRelayState, simulated: true },
            { label: 'Source', value: sys.controllerHealth, simulated: true },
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
            model: '3-Phase Induction Drive',
            ratedVoltage: '415 V AC',
          },
          simulatedMetrics: [
            { label: 'Line Voltage', value: String(sys.supplyVoltageVolts), unit: 'V', simulated: true },
            { label: 'Phase Current', value: sys.motorCurrentAmps.toFixed(1), unit: 'A', simulated: true },
            { label: 'Active Power', value: sys.motorPowerKw.toFixed(2), unit: 'kW', simulated: true },
            { label: 'Power Factor', value: sys.powerFactor.toFixed(2), simulated: true },
          ],
        },
        {
          id: sys.systemId,
          name: `${sys.blockCode} Dual Tanks (${sys.sourceTank.tag} / ${sys.destinationTank.tag})`,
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
            model: `${(sys.sourceTank.capacityLiters / 1000).toFixed(0)}kL Sump + ${(sys.destinationTank.capacityLiters / 1000).toFixed(0)}kL Roof`,
            capacity: `${(sys.sourceTank.capacityLiters + sys.destinationTank.capacityLiters).toLocaleString()} L`,
          },
          simulatedMetrics: [
            { label: sys.sourceTank.name, value: sys.sourceTank.levelPercent.toFixed(1), unit: '%', simulated: true },
            { label: sys.destinationTank.name, value: sys.destinationTank.levelPercent.toFixed(1), unit: '%', simulated: true },
            { label: 'Houses Connected', value: String(sys.destinationTank.floorUsers.length), simulated: true },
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
    login,
    signInWithCredentials,
    registerAccount,
    updateUserProfile,
    logout,
    backendStatus,
    hardwareConnected,
    blockDirectory,
    discoveredEsps,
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
    setOperatingMode,
    setFlowDirection,
    updateAutoControl,
    updateProtectionConfig,
    resetDemoLevels,
    triggerHouseBurst,
    resetHouseLimit,
    valveLogs,
    clearValveLogs,
    alarms,
    acknowledgeAlarm,
    resolveAlarm,
    reports,
    projects,
    createProject,
    activities,
    notifications,
    markAllNotificationsRead,
    settings,
    updateSettings,
    modConfig,
    modUnlocked: Boolean(modToken),
    unlockMod,
    lockMod,
    loadModState,
    updateModConfig,
    upsertModEspModule,
    removeModEspModule,
    updateModDevicePins,
    sendModDeviceCommand,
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
