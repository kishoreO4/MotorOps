import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { signJwt, verifyJwt } from './services/authService.js';
import {
  isSupabaseConfigured,
  syncAlarmToSupabase,
  syncReportToSupabase,
  syncTelemetrySnapshotToSupabase,
  syncValveLogToSupabase,
} from './services/supabaseSync.js';
import { JsonMotorOpsRepository } from './db/jsonRepository.js';
import { MultiCloudDispatcher } from './db/cloudAdapters.js';
import { BOARD_PROFILES, resolveBoardProfile, validateBoardPins } from './hardware/boardProfiles.js';
import { OtaService } from './services/otaService.js';
import {
  FILTER_BY_DEVICE_PREFIX_ONLY,
  MOTOROPS_AP_PREFIX,
  WindowsWifiDriver,
  type EspApInfoResponse,
  type WifiDriver,
} from './services/wifiService.js';
import { StateStore } from './store/stateStore.js';
import type {
  AuthUser,
  FlowDirection,
  HardwareProtectionConfig,
  HardwareTelemetryPacket,
  ModConfig,
  ModEspModuleSettings,
  OperatingMode,
  PinAssignment,
  ProjectItem,
  PumpRunState,
  ValveRole,
  ValveState,
} from './types.js';

interface AuthenticatedRequest extends Request<Record<string, string>> {
  authUser?: AuthUser;
}

const PORT = Number(process.env.PORT ?? 4000);
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
const HARDWARE_TIMEOUT_MS = Number(process.env.HARDWARE_HEARTBEAT_TIMEOUT_MS ?? 15000);
const HARDWARE_DEVICE_KEY = process.env.HARDWARE_DEVICE_KEY?.trim() ?? '';

export function createMotorOpsServer(
  store: StateStore,
  wifiDriver: WifiDriver = new WindowsWifiDriver(),
  options?: { otaDir?: string; cloudQueueFile?: string }
): {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  broadcastState: () => void;
  stopTimers: () => void;
} {
  const cloudDispatcher = new MultiCloudDispatcher(undefined, options?.cloudQueueFile);
  const otaService = new OtaService(options?.otaDir);
  let activeApSession: {
    apSsid: string;
    previousSsid?: string;
    pairingCode: string;
    deviceId: string;
    systemId?: string;
    houseId?: string;
    scope: 'BLOCK' | 'HOUSE';
    realHardwareAp: boolean;
  } | null = null;
  const app = express();
  const configuredOrigins = new Set(CORS_ORIGIN.split(',').map((s) => s.trim()));

  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          configuredOrigins.has('*') ||
          configuredOrigins.has(origin) ||
          origin.startsWith('capacitor://') ||
          origin.startsWith('ionic://') ||
          origin.startsWith('app://') ||
          origin.startsWith('tauri://') ||
          /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(
            origin
          )
        ) {
          callback(null, true);
        } else {
          callback(new Error(`Origin ${origin} not allowed by CORS`));
        }
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '512kb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const uiClients = new Map<WebSocket, string>();
  const hardwareClients = new Map<string, WebSocket>();

  function broadcastState(): void {
    const anyHardwareLive =
      hardwareClients.size > 0 ||
      Object.keys(store.db.scadaSystems).some((id) => store.isHardwareLive(id));

    for (const [client, userId] of uiClients.entries()) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const userRec = store.findUserById(userId);
      if (!userRec) continue;
      const scoped = store.getScopedWorkspaceForUser(store.toPublicAuthUser(userRec));
      client.send(
        JSON.stringify({
          type: 'state:update',
          data: {
            ...scoped,
            hardwareConnected: anyHardwareLive,
          },
        })
      );
    }
  }

  function sendHardwareCommand(systemId: string, command: unknown): void {
    const msg = JSON.stringify({ type: 'hardware:command', systemId, command });
    for (const ws of hardwareClients.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
    const token = reqUrl.searchParams.get('token')?.trim() ?? '';

    if (token) {
      const claims = verifyJwt(token, store.getJwtSecret());
      const stored = claims ? store.findUserById(claims.sub) : null;
      if (!stored) {
        ws.close(1008, 'Unauthorized WebSocket token');
        return;
      }

      uiClients.set(ws, stored.id);
      ws.send(
        JSON.stringify({
          type: 'state:init',
          data: store.getScopedWorkspaceForUser(store.toPublicAuthUser(stored)),
        })
      );
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          deviceId?: string;
          deviceKey?: string;
        } & Record<string, unknown>;
        if (msg.type === 'hardware:hello' && typeof msg.deviceId === 'string') {
          if (HARDWARE_DEVICE_KEY && msg.deviceKey !== HARDWARE_DEVICE_KEY) {
            ws.close(1008, 'Invalid device key');
            return;
          }
          uiClients.delete(ws);
          hardwareClients.set(msg.deviceId, ws);
        } else if (msg.type === 'hardware:telemetry') {
          if (HARDWARE_DEVICE_KEY && msg.deviceKey !== HARDWARE_DEVICE_KEY) {
            return;
          }
          uiClients.delete(ws);
          const pkt = msg as unknown as HardwareTelemetryPacket;
          const updated = store.ingestHardwareTelemetry(pkt);
          if (updated) {
            void syncTelemetrySnapshotToSupabase(updated);
            broadcastState();
          }
        }
      } catch {
        // ignore malformed WebSocket frames
      }
    });

    ws.on('close', () => {
      uiClients.delete(ws);
      for (const [deviceId, socket] of hardwareClients.entries()) {
        if (socket === ws) {
          hardwareClients.delete(deviceId);
        }
      }
    });
  });

  // ======================== AUTH & GUARD MIDDLEWARE ========================

  function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const claims = verifyJwt(token, store.getJwtSecret());
    if (!claims) {
      res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
      return;
    }
    const userRecord = store.findUserById(claims.sub);
    if (!userRecord) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    req.authUser = store.toPublicAuthUser(userRecord);
    next();
  }

  function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    if (req.authUser?.userTier !== 'Admin') {
      res.status(403).json({ error: 'Administrator privileges are required for this action.' });
      return;
    }
    next();
  }

  function requireModUnlocked(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const rawModToken = req.headers['x-mod-token'];
    if (typeof rawModToken !== 'string' || !rawModToken.trim()) {
      res.status(403).json({ error: 'Admin Mod authentication required. Enter Admin User ID and password.' });
      return;
    }
    const claims = verifyJwt(rawModToken.trim(), store.getJwtSecret());
    if (!claims || claims.modUnlocked !== true || claims.userTier !== 'Admin') {
      res.status(403).json({ error: 'Mod session expired or unauthorized. Re-enter Admin User ID and password.' });
      return;
    }
    const adminRec = store.findUserById(claims.sub);
    if (!adminRec || adminRec.userTier !== 'Admin') {
      res.status(403).json({ error: 'Admin account required for Mod access.' });
      return;
    }
    next();
  }

  function requireDeviceKey(req: Request, res: Response, next: NextFunction): void {
    if (!HARDWARE_DEVICE_KEY) {
      next();
      return;
    }
    const provided = req.headers['x-device-key'];
    if (typeof provided !== 'string' || provided !== HARDWARE_DEVICE_KEY) {
      res.status(401).json({ error: 'Invalid hardware device key.' });
      return;
    }
    next();
  }

  function asyncHandler(
    fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void> | void
  ): RequestHandler {
    return (req, res, next) => {
      Promise.resolve(fn(req as AuthenticatedRequest, res, next)).catch(next);
    };
  }

  // ======================== REST ROUTES ========================

  app.get('/api/health', (_req, res) => {
    const anyLive =
      hardwareClients.size > 0 ||
      Object.keys(store.db.scadaSystems).some((id) => store.isHardwareLive(id));

    res.json({
      ok: true,
      service: 'motorops-backend',
      schemaVersion: store.db.schemaVersion,
      authMode: 'JWT_SCRYPT',
      hardwareMode: anyLive ? 'LIVE_HARDWARE' : 'CONFIGURED',
      connectedHardwareNodes: Array.from(hardwareClients.keys()),
      supabaseConfigured: isSupabaseConfigured(),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const body = req.body as {
      username?: string;
      password?: string;
      userTier?: 'Admin' | 'User';
      assignedSystemId?: string;
      assignedHouseId?: string;
    };
    if (!body.username || !body.password) {
      res.status(400).json({ error: 'Name and password are required.' });
      return;
    }
    const result = store.registerUser({
      username: body.username,
      password: body.password,
      userTier: body.userTier,
      assignedSystemId: body.assignedSystemId,
      assignedHouseId: body.assignedHouseId,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const user = store.toPublicAuthUser(result.user);
    const token = signJwt(
      {
        sub: result.user.id,
        username: result.user.username,
        operatorId: result.user.operatorId,
        userTier: result.user.userTier,
        role: result.user.role,
      },
      store.getJwtSecret()
    );
    broadcastState();
    res.status(201).json({ user, token });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = req.body as {
      username?: string;
      operatorId?: string;
      password?: string;
    };
    const lookupName = body.username ?? body.operatorId ?? '';
    if (!lookupName.trim() || !body.password) {
      res.status(400).json({ error: 'Name and password are required.' });
      return;
    }
    const record = store.authenticateUser({
      username: lookupName,
      password: body.password,
    });
    if (!record) {
      res.status(401).json({ error: 'Invalid name or password.' });
      return;
    }
    const user = store.toPublicAuthUser(record);
    const token = signJwt(
      {
        sub: record.id,
        username: record.username,
        operatorId: record.operatorId,
        userTier: record.userTier,
        role: record.role,
      },
      store.getJwtSecret()
    );
    store.addActivity(user.operatorId, 'Signed into workspace', `${user.userTier} Session`, 'system');
    store.persist();
    broadcastState();
    res.json({ user, token });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.put('/api/auth/assignment', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as { userId?: string; systemId?: string; houseId?: string };
    const targetUserId =
      req.authUser!.userTier === 'Admin' && body.userId ? body.userId : req.authUser!.id!;
    if (!body.systemId || !body.houseId) {
      res.status(400).json({ error: 'systemId and houseId are required.' });
      return;
    }
    const result = store.assignUserHouse(targetUserId, body.systemId, body.houseId);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json({ user: store.toPublicAuthUser(result.user) });
  });

  app.put('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as { username?: string; avatarUrl?: string | null };
    const result = store.updateUserProfile(req.authUser!.id!, {
      username: body.username,
      avatarUrl: body.avatarUrl,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json({ user: store.toPublicAuthUser(result.user) });
  });

  app.get('/api/blocks/directory', requireAuth, (_req, res) => {
    res.json({ blocks: store.getBlocksDirectory() });
  });

  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      ...store.getScopedWorkspaceForUser(req.authUser!),
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  app.post(
    '/api/systems',
    requireAuth,
    requireAdmin,
    asyncHandler((req, res) => {
      const body = req.body as {
        name?: string;
        controllerTag?: string;
        sourceCapacityLiters?: number;
        destCapacityLiters?: number;
      };
      const result = store.createBlock(
        {
          name: body.name ?? '',
          controllerTag: body.controllerTag,
          sourceCapacityLiters: body.sourceCapacityLiters,
          destCapacityLiters: body.destCapacityLiters,
        },
        req.authUser!.operatorId
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      broadcastState();
      res.status(201).json(result);
    })
  );

  app.delete('/api/systems/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const ok = store.deleteBlock(req.params.id, req.authUser!.operatorId);
    if (!ok) {
      res.status(404).json({ error: 'Block not found' });
      return;
    }
    broadcastState();
    res.json({ ok: true });
  });

  app.post('/api/systems/:id/houses', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      houseName?: string;
      floorLabel?: string;
      unitLabel?: string;
      shortWindowLimitLiters?: number;
    };
    const result = store.addHouseToBlock(
      req.params.id,
      {
        houseName: body.houseName ?? '',
        floorLabel: body.floorLabel,
        unitLabel: body.unitLabel,
        shortWindowLimitLiters: body.shortWindowLimitLiters,
      },
      req.authUser!.operatorId
    );
    if (result === null) {
      res.status(404).json({ error: 'Block not found' });
      return;
    }
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.status(201).json({ system: result });
  });

  app.delete(
    '/api/systems/:id/houses/:houseId',
    requireAuth,
    requireAdmin,
    (req: AuthenticatedRequest, res) => {
      const updated = store.removeHouseFromBlock(
        req.params.id,
        req.params.houseId,
        req.authUser!.operatorId
      );
      if (!updated) {
        res.status(404).json({ error: 'Block or house not found' });
        return;
      }
      broadcastState();
      res.json({ system: updated });
    }
  );

  app.post('/api/systems/:id/valves', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { valveRole, state } = req.body as {
      valveRole: ValveRole;
      state: ValveState;
    };
    if (!valveRole || !state) {
      res.status(400).json({ error: 'valveRole and state are required' });
      return;
    }
    const actor = req.authUser!;
    const result = store.setValveState(id, valveRole, state, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    void syncValveLogToSupabase(result.logEntry);
    broadcastState();
    res.json(result);
  });

  app.post('/api/systems/:id/pump', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { state } = req.body as { state: PumpRunState };
    if (!state) {
      res.status(400).json({ error: 'state is required' });
      return;
    }
    const actor = req.authUser!;
    const result = store.setPumpState(id, state, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.post('/api/systems/:id/mode', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { mode } = req.body as { mode: OperatingMode };
    if (!mode) {
      res.status(400).json({ error: 'mode is required' });
      return;
    }
    const actor = req.authUser!;
    const result = store.setOperatingMode(id, mode, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.post('/api/systems/:id/direction', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { direction } = req.body as { direction: FlowDirection };
    if (!direction) {
      res.status(400).json({ error: 'direction is required' });
      return;
    }
    const actor = req.authUser!;
    const result = store.setFlowDirection(id, direction, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.put('/api/systems/:id/auto-control', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { operatorId: _op, userTier: _tier, ...patch } = req.body as Record<string, unknown>;
    const actor = req.authUser!;
    const result = store.updateAutoControl(id, patch, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.put('/api/systems/:id/protection', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const patch = req.body as Partial<HardwareProtectionConfig>;
    const actor = req.authUser!;
    const result = store.updateProtectionConfig(id, patch, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.get('/api/systems/:id/telemetry', requireAuth, (req, res) => {
    const { id } = req.params;
    if (!store.db.scadaSystems[id]) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    res.json({ systemId: id, points: store.getTelemetrySeries(id, limit) });
  });

  app.post('/api/systems/:id/houses/:houseId/toggle-supply', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, houseId } = req.params;
    const { drawingWater } = req.body as { drawingWater?: boolean };
    if (typeof drawingWater !== 'boolean') {
      res.status(400).json({ error: 'drawingWater boolean is required' });
      return;
    }
    const result = store.toggleHouseWaterSupply(id, houseId, drawingWater, req.authUser!);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json(result);
  });

  app.post('/api/systems/:id/houses/:houseId/burst', requireAuth, (req, res) => {
    const { id, houseId } = req.params;
    const { burstLiters } = req.body as { burstLiters?: number };
    const updated = store.triggerHouseBurst(id, houseId, burstLiters ?? 130);
    if (!updated) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    for (const rpt of store.db.reports.slice(0, 2)) {
      if (rpt.blockId === id && rpt.houseId === houseId) {
        void syncReportToSupabase(rpt);
      }
    }
    broadcastState();
    res.json({ system: updated });
  });

  app.post('/api/systems/:id/houses/:houseId/reset-limit', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, houseId } = req.params;
    const actor = req.authUser!;
    const updated = store.resetHouseLimit(id, houseId, actor.operatorId, actor.userTier);
    if (!updated) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    broadcastState();
    res.json({ system: updated });
  });

  app.post('/api/systems/:id/reset', requireAuth, requireAdmin, (req, res) => {
    const { id } = req.params;
    const updated = store.resetDemoSystem(id);
    if (!updated) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    broadcastState();
    res.json({ system: updated });
  });

  app.get('/api/valve-logs', requireAuth, (req: AuthenticatedRequest, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const logs = store.listValveLogs(limit);
    const scoped =
      req.authUser!.userTier === 'Admin'
        ? logs
        : logs.filter((l) => l.systemId === req.authUser!.assignedSystemId);
    res.json({ valveLogs: scoped });
  });

  app.delete('/api/valve-logs', requireAuth, requireAdmin, (_req, res) => {
    store.clearValveLogs();
    broadcastState();
    res.json({ ok: true });
  });

  app.get('/api/alarms', requireAuth, (req: AuthenticatedRequest, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const list = store.listAlarms(limit);
    const scoped =
      req.authUser!.userTier === 'Admin'
        ? list
        : list.filter((a) => a.systemId === req.authUser!.assignedSystemId);
    res.json({ alarms: scoped });
  });

  app.post('/api/alarms/:id/acknowledge', requireAuth, (req: AuthenticatedRequest, res) => {
    const alarm = store.acknowledgeAlarm(req.params.id, req.authUser!.operatorId);
    if (!alarm) {
      res.status(404).json({ error: 'Alarm not found' });
      return;
    }
    void syncAlarmToSupabase(alarm);
    broadcastState();
    res.json({ alarm });
  });

  app.post('/api/alarms/:id/resolve', requireAuth, (req: AuthenticatedRequest, res) => {
    const alarm = store.resolveAlarm(req.params.id, req.authUser!.operatorId);
    if (!alarm) {
      res.status(404).json({ error: 'Alarm not found' });
      return;
    }
    void syncAlarmToSupabase(alarm);
    broadcastState();
    res.json({ alarm });
  });

  app.get('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const list = store.listReports(limit);
    const scoped =
      req.authUser!.userTier === 'Admin'
        ? list
        : list.filter((r) => r.blockId === req.authUser!.assignedSystemId);
    res.json({ reports: scoped });
  });

  app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Omit<ProjectItem, 'id' | 'lastUpdated' | 'createdAt'>;
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Project name is required' });
      return;
    }
    const next = store.createProject(body, req.authUser!.operatorId);
    broadcastState();
    res.status(201).json({ project: next });
  });

  app.post('/api/notifications/read-all', requireAuth, (_req, res) => {
    const notifications = store.markAllNotificationsRead();
    broadcastState();
    res.json({ notifications });
  });

  app.put('/api/settings', requireAuth, requireAdmin, (req, res) => {
    const settings = store.updateSettings(req.body as Record<string, unknown>);
    broadcastState();
    res.json({ settings });
  });

  // Hardware Telemetry Ingestion, ESP Discovery & Pairing Endpoints
  app.post('/api/hardware/announce', requireDeviceKey, (req, res) => {
    const body = req.body as {
      deviceId?: string;
      pairingCode?: string;
      ipAddress?: string;
      macAddress?: string;
      mdnsHost?: string;
      firmwareVersion?: string;
      rssiDbm?: number;
    };
    if (!body.deviceId?.trim()) {
      res.status(400).json({ error: 'deviceId is required' });
      return;
    }
    const device = store.announceEspDevice({
      deviceId: body.deviceId,
      pairingCode: body.pairingCode,
      ipAddress: body.ipAddress ?? req.ip,
      macAddress: body.macAddress,
      mdnsHost: body.mdnsHost,
      connectionMode: 'STA',
      firmwareVersion: body.firmwareVersion,
      rssiDbm: body.rssiDbm,
    });
    res.status(201).json({ ok: true, device });
  });

  app.get(
    '/api/hardware/discovered',
    requireAuth,
    asyncHandler(async (req, res) => {
      const devices = store.listDiscoveredEspsForUser(req.authUser!);
      // Resolve mDNS .local hostnames so DHCP IP changes stay transparent
      if (wifiDriver.resolveMdnsHost) {
        await Promise.all(
          devices.map(async (dev) => {
            if (dev.mdnsHost) {
              const resolvedIp = await wifiDriver.resolveMdnsHost!(dev.mdnsHost);
              if (resolvedIp) {
                dev.ipAddress = resolvedIp;
              }
            }
          })
        );
      }
      res.json({ devices });
    })
  );

  app.put('/api/hardware/devices/:pairingCode/pins', requireAuth, (req: AuthenticatedRequest, res) => {
    const { pinAssignments } = req.body as { pinAssignments?: PinAssignment[] };
    if (!Array.isArray(pinAssignments)) {
      res.status(400).json({ error: 'pinAssignments array is required.' });
      return;
    }
    const result = store.assignDevicePins(req.authUser!, req.params.pairingCode, pinAssignments);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { device, command } = result as { device: { pairedSystemId?: string }; command?: unknown };
    if (command && device.pairedSystemId) {
      sendHardwareCommand(device.pairedSystemId, command);
    }
    broadcastState();
    res.json({ ok: true, device });
  });

  // ======================== ADMIN MOD CONSOLE ENDPOINTS ========================

  app.post('/api/mod/unlock', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as { username?: string; userId?: string; password?: string };
    const lookupName = (body.username ?? body.userId ?? '').trim();
    if (!lookupName || !body.password) {
      res.status(400).json({ error: 'Admin User ID and password are required.' });
      return;
    }
    const record = store.authenticateUser({
      username: lookupName,
      password: body.password,
    });
    if (!record) {
      res.status(401).json({ error: 'Invalid User ID or password.' });
      return;
    }
    if (record.userTier !== 'Admin') {
      res.status(403).json({ error: 'Only Admin credentials can unlock the Mod section.' });
      return;
    }
    const modToken = signJwt(
      {
        sub: record.id,
        username: record.username,
        operatorId: record.operatorId,
        userTier: record.userTier,
        role: record.role,
        modUnlocked: true,
      },
      store.getJwtSecret(),
      2 * 60 * 60
    );
    store.addActivity(record.operatorId, 'Unlocked Admin Mod console', 'Security Gate', 'system');
    store.persist();
    res.json({ ok: true, modToken, admin: store.toPublicAuthUser(record) });
  });

  app.get('/api/mod/state', requireAuth, requireAdmin, requireModUnlocked, (_req, res) => {
    res.json({
      modConfig: store.getModConfig(),
      discoveredEsps: store.db.discoveredEsps ?? [],
      systems: Object.values(store.db.scadaSystems),
    });
  });

  app.put('/api/mod/config', requireAuth, requireAdmin, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const patch = req.body as Partial<ModConfig>;
    const result = store.updateModConfig(patch, req.authUser!.operatorId);
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    res.json({ ok: true, modConfig: result.modConfig });
  });

  app.put('/api/mod/modules', requireAuth, requireAdmin, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      moduleId?: string;
      name?: string;
      boardType?: ModEspModuleSettings['boardType'];
      enabled?: boolean;
      systemId?: string;
      ipAddress?: string;
      macAddress?: string;
      features?: Partial<ModEspModuleSettings['features']>;
      pinAssignments?: PinAssignment[];
    };
    if (!body.name?.trim() && !body.moduleId?.trim()) {
      res.status(400).json({ error: 'Module name or ID is required.' });
      return;
    }
    const result = store.upsertModEspModule(
      {
        moduleId: body.moduleId,
        name: body.name ?? body.moduleId ?? 'ESP-MODULE',
        boardType: body.boardType,
        enabled: body.enabled,
        systemId: body.systemId,
        ipAddress: body.ipAddress,
        macAddress: body.macAddress,
        features: body.features,
        pinAssignments: body.pinAssignments,
      },
      req.authUser!.operatorId
    );
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    res.json({ ok: true, module: result.module, device: result.device, modConfig: result.modConfig });
  });

  app.delete('/api/mod/modules/:moduleId', requireAuth, requireAdmin, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const result = store.removeModEspModule(req.params.moduleId, req.authUser!.operatorId);
    broadcastState();
    res.json({ ok: true, modConfig: result.modConfig });
  });

  app.put('/api/mod/devices/:pairingCode/pins', requireAuth, requireAdmin, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const { pinAssignments } = req.body as { pinAssignments?: PinAssignment[] };
    if (!Array.isArray(pinAssignments)) {
      res.status(400).json({ error: 'pinAssignments array is required.' });
      return;
    }
    const result = store.assignDevicePins(req.authUser!, req.params.pairingCode, pinAssignments);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { device, command } = result as { device: { pairedSystemId?: string }; command?: unknown };
    if (command && device.pairedSystemId) {
      sendHardwareCommand(device.pairedSystemId, command);
    }
    broadcastState();
    res.json({ ok: true, device });
  });

  app.post(
    '/api/mod/modules/:moduleId/command',
    requireAuth,
    requireAdmin,
    requireModUnlocked,
    asyncHandler(async (req, res) => {
      const moduleId = req.params.moduleId.trim().toUpperCase();
      const { action, ipAddress } = req.body as { action?: 'REBOOT' | 'SYNC_CONFIG'; ipAddress?: string };
      const mod = store.getModConfig().espModules[moduleId];
      const dev = (store.db.discoveredEsps ?? []).find(
        (d) => d.pairingCode.toUpperCase() === moduleId || d.deviceId.toUpperCase() === moduleId
      );
      const targetIp = (ipAddress || mod?.ipAddress || dev?.ipAddress || '').trim();
      const linkedSystemId = mod?.systemId || dev?.pairedSystemId;

      if (action === 'REBOOT' && targetIp) {
        const cleanBase = targetIp.startsWith('http') ? targetIp : `http://${targetIp}`;
        try {
          const rebootRes = await fetch(`${cleanBase}/reboot?force=1`, {
            method: 'POST',
            signal: AbortSignal.timeout(3000),
          });
          if (!rebootRes.ok) {
            await fetch(`${cleanBase}/reboot?force=1`, { signal: AbortSignal.timeout(3000) });
          }
          res.json({ ok: true, message: `Reboot triggered on ${cleanBase}` });
          return;
        } catch (err) {
          if (!linkedSystemId) {
            res.status(502).json({
              error: `Could not reach device at ${cleanBase}: ${err instanceof Error ? err.message : 'Timeout'}`,
            });
            return;
          }
        }
      }

      if (linkedSystemId && store.db.scadaSystems[linkedSystemId]) {
        const bundle = store.getEspConfigBundle(linkedSystemId) ?? {};
        sendHardwareCommand(linkedSystemId, {
          id: `MOD-${Date.now()}`,
          systemId: linkedSystemId,
          createdAt: new Date().toISOString(),
          kind: action === 'REBOOT' ? 'ESP_MODULE_CONFIG' : 'PIN_ASSIGNMENT',
          payload: { ...bundle, requestedAction: action ?? 'SYNC_CONFIG' },
        });
        res.json({ ok: true, message: `Queued ${action ?? 'SYNC_CONFIG'} for ${linkedSystemId}` });
        return;
      }

      res.status(400).json({ error: 'Assign module to a Block or provide device IP address first.' });
    })
  );

  app.get(
    '/api/hardware/wifi-status',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const status = await wifiDriver.getWifiStatus(PORT);
      res.json({ status });
    })
  );

  app.post(
    '/api/hardware/wifi-enable',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const result = await wifiDriver.ensureWifiEnabled();
      const status = await wifiDriver.getWifiStatus(PORT);
      res.json({ ...result, status });
    })
  );

  app.get(
    '/api/hardware/wifi-scan',
    requireAuth,
    asyncHandler(async (req, res) => {
      const enabled = await wifiDriver.ensureWifiEnabled();
      const wifiStatus = await wifiDriver.getWifiStatus(PORT);
      if (!enabled.enabled) {
        res.status(409).json({
          error: enabled.message,
          wifiStatus,
        });
        return;
      }
      try {
        const apDevices = await wifiDriver.scanMotorOpsAps();
        const pairedDevices = store.listDiscoveredEspsForUser(req.authUser!);
        res.json({
          wifiStatus,
          apPrefix: MOTOROPS_AP_PREFIX,
          apDevices,
          pairedDevices,
        });
      } catch (err) {
        const latestStatus = await wifiDriver.getWifiStatus(PORT);
        res.status(409).json({
          error:
            err instanceof Error
              ? err.message.replace(/^WIFI_OFF:\s*/, '')
              : 'Device Wi-Fi is turned off.',
          wifiStatus: { ...latestStatus, radioOn: false, state: 'disabled' as const },
        });
      }
    })
  );

  app.post(
    '/api/hardware/wifi-pair',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body as {
        ssid?: string;
        apPassword?: string;
        authentication?: string;
        systemId?: string;
        houseId?: string;
        scope?: 'BLOCK' | 'HOUSE';
      };
      const ssid = body.ssid?.trim() ?? '';
      if (!ssid) {
        res.status(400).json({ error: 'Wi-Fi device SSID is required.' });
        return;
      }
      const isAssignedHardwareAp = ssid.toLowerCase().startsWith(MOTOROPS_AP_PREFIX.toLowerCase());
      if (FILTER_BY_DEVICE_PREFIX_ONLY && !isAssignedHardwareAp) {
        res.status(400).json({
          error: `Only ${MOTOROPS_AP_PREFIX}* hardware access points can be paired here.`,
        });
        return;
      }

      const preStatus = await wifiDriver.getWifiStatus(PORT);
      const previousSsid = preStatus.connectedSsid;
      const routerNetworks = wifiDriver.scanRouterNetworksFast
        ? await wifiDriver.scanRouterNetworksFast().catch(() => [])
        : wifiDriver.scanRouterNetworks
          ? await wifiDriver.scanRouterNetworks().catch(() => [])
          : [];

      try {
        await wifiDriver.connectToAp(ssid, body.apPassword, body.authentication);
        let info: EspApInfoResponse;
        let realHardwareAp = false;
        if (isAssignedHardwareAp || FILTER_BY_DEVICE_PREFIX_ONLY) {
          info = await wifiDriver.fetchApInfo();
          realHardwareAp = true;
        } else {
          // While name-only filter is paused for general Wi-Fi testing, probe controller AP (/info or /api/device)
          // and mark realHardwareAp=true whenever actual controller hardware responds.
          try {
            info = await wifiDriver.fetchApInfo(undefined, 4);
            realHardwareAp = true;
          } catch {
            const suffix = ssid.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() || 'NODE';
            info = {
              brand: 'Wi-Fi Device',
              deviceId: `WIFI-${suffix}`,
              pairingCode: `GSV-${suffix}`,
              mdnsHost: `${ssid.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.local`,
              firmwareVersion: 'Wi-Fi Direct Test',
              apSsid: ssid,
            };
          }
        }
        const announced = store.announceEspDevice({
          deviceId: info.deviceId,
          pairingCode: info.pairingCode,
          macAddress: info.macAddress,
          mdnsHost: info.mdnsHost,
          connectionMode: 'AP',
          ipAddress: '192.168.4.1',
          firmwareVersion: info.firmwareVersion ?? 'Controller-AP',
        });
        const paired = store.pairEspDevice(req.authUser!, {
          pairingCode: announced.pairingCode,
          systemId: body.systemId,
          houseId: body.houseId,
          scope: body.scope,
        });
        if ('error' in paired) {
          await wifiDriver.reconnectToWifi(previousSsid ?? '', isAssignedHardwareAp ? ssid : undefined);
          res.status(paired.status).json({ error: paired.error });
          return;
        }

        activeApSession = {
          apSsid: ssid,
          previousSsid,
          pairingCode: paired.device.pairingCode,
          deviceId: paired.device.deviceId,
          systemId: paired.device.pairedSystemId,
          houseId: paired.device.pairedHouseId,
          scope: paired.device.scope,
          realHardwareAp,
        };
        broadcastState();
        res.json({
          ok: true,
          apSsid: ssid,
          previousSsid,
          routerNetworks,
          lanServerUrl: preStatus.lanServerUrl,
          device: paired.device,
          system: paired.system,
        });
      } catch (err) {
        await wifiDriver.reconnectToWifi(
          previousSsid ?? '',
          isAssignedHardwareAp ? ssid : undefined
        );
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : `Could not complete pairing with ${ssid}. Returned to previous Wi-Fi.`,
        });
      }
    })
  );

  app.post(
    '/api/hardware/provision-ap',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body as {
        routerSsid?: string;
        routerPassword?: string;
        serverUrl?: string;
        apSsid?: string;
        previousSsid?: string;
      };
      const routerSsid = body.routerSsid?.trim() ?? '';
      if (!routerSsid) {
        res.status(400).json({ error: 'Router Wi-Fi name (SSID) is required.' });
        return;
      }

      const wifiStatus = await wifiDriver.getWifiStatus(PORT);
      const session = activeApSession;
      const serverUrl = body.serverUrl?.trim() || wifiStatus.lanServerUrl;
      const targetApSsid = body.apSsid?.trim() || session?.apSsid || '';
      const isAssignedHardwareAp = targetApSsid
        .toLowerCase()
        .startsWith(MOTOROPS_AP_PREFIX.toLowerCase());

      let provRes: { ok: boolean; message?: string };
      if (isAssignedHardwareAp || FILTER_BY_DEVICE_PREFIX_ONLY || session?.realHardwareAp) {
        provRes = await wifiDriver.sendRouterCredentials({
          ssid: routerSsid,
          password: body.routerPassword ?? '',
          serverUrl,
          systemId: session?.systemId,
          houseId: session?.houseId,
          scope: session?.scope ?? 'HOUSE',
          pairingCode: session?.pairingCode ?? 'GSV-NODE',
          deviceKey: HARDWARE_DEVICE_KEY || undefined,
        });
      } else {
        provRes = await wifiDriver
          .sendRouterCredentials({
            ssid: routerSsid,
            password: body.routerPassword ?? '',
            serverUrl,
            systemId: session?.systemId,
            houseId: session?.houseId,
            scope: session?.scope ?? 'HOUSE',
            pairingCode: session?.pairingCode ?? 'GSV-NODE',
            deviceKey: HARDWARE_DEVICE_KEY || undefined,
          })
          .catch(() => ({
            ok: true,
            message: `Saved router ${routerSsid} for test session.`,
          }));
      }

      const restoreSsid = body.previousSsid?.trim() || session?.previousSsid || routerSsid;
      const removeAp = isAssignedHardwareAp ? targetApSsid : undefined;
      await wifiDriver.reconnectToWifi(restoreSsid, removeAp);
      store.announceEspDevice({
        deviceId: session?.deviceId || 'ESP8266-NODE',
        pairingCode: session?.pairingCode,
        connectionMode: 'STA',
      });
      activeApSession = null;
      broadcastState();

      res.json({
        ok: true,
        deviceResponse: provRes,
        reconnectedSsid: restoreSsid,
        serverUrl,
        message: 'Router settings saved to device. Reconnecting Wi-Fi.',
      });
    })
  );

  app.post(
    '/api/hardware/wifi-cancel',
    requireAuth,
    asyncHandler(async (_req, res) => {
      if (activeApSession) {
        await wifiDriver.reconnectToWifi(
          activeApSession.previousSsid ?? '',
          activeApSession.apSsid
        );
        activeApSession = null;
      }
      res.json({ ok: true });
    })
  );

  app.post('/api/hardware/pair', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      pairingCode?: string;
      systemId?: string;
      houseId?: string;
      scope?: 'BLOCK' | 'HOUSE';
    };
    const result = store.pairEspDevice(req.authUser!, {
      pairingCode: body.pairingCode ?? '',
      systemId: body.systemId,
      houseId: body.houseId,
      scope: body.scope,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json({ ok: true, ...result });
  });

  app.get('/api/systems/:id/esp-config', requireDeviceKey, (req, res) => {
    const bundle = store.getEspConfigBundle(String(req.params.id));
    if (!bundle) {
      res.status(404).json({ error: 'System not found' });
      return;
    }
    res.json(bundle);
  });

  app.post('/api/hardware/heartbeat', requireDeviceKey, (req, res) => {
    const { systemId, deviceId } = req.body as { systemId?: string; deviceId?: string };
    const targetId = systemId ?? Object.keys(store.db.scadaSystems)[0];
    if (!targetId || !store.db.scadaSystems[targetId]) {
      res.status(404).json({ error: 'Target systemId not found' });
      return;
    }
    store.lastHardwareSeenAt[targetId] = Date.now();
    res.json({
      ok: true,
      systemId: targetId,
      deviceId: deviceId ?? store.db.scadaSystems[targetId].controllerTag,
      pendingCommands: store.drainCommands(targetId),
      configBundle: store.getEspConfigBundle(targetId),
    });
  });

  app.post('/api/hardware/telemetry', requireDeviceKey, (req, res) => {
    const pkt = req.body as HardwareTelemetryPacket;
    if (typeof pkt.voltageV !== 'number' || typeof pkt.currentA !== 'number') {
      res.status(400).json({ error: 'voltageV and currentA numeric fields are required' });
      return;
    }
    const updated = store.ingestHardwareTelemetry(pkt);
    if (!updated) {
      res.status(404).json({ error: 'Target systemId not found' });
      return;
    }
    void syncTelemetrySnapshotToSupabase(updated);
    void cloudDispatcher.dispatch('telemetry', updated);
    broadcastState();
    const pendingCommands = store.drainCommands(updated.systemId);
    const configBundle = store.getEspConfigBundle(updated.systemId);
    res.json({ ok: true, systemId: updated.systemId, pendingCommands, configBundle });
  });

  // ======================== UNIVERSAL BOARD HAL, CLOUD DB & OTA ENDPOINTS ========================

  app.get('/api/hal/boards', (_req, res) => {
    res.json({ boards: Object.values(BOARD_PROFILES) });
  });

  app.get('/api/hal/boards/:boardType', (req, res) => {
    res.json({ board: resolveBoardProfile(req.params.boardType) });
  });

  app.post('/api/hal/validate-pins', requireAuth, (req, res) => {
    const { boardType, pinAssignments } = req.body as {
      boardType?: string;
      pinAssignments?: PinAssignment[];
    };
    const result = validateBoardPins(boardType ?? 'ESP32', Array.isArray(pinAssignments) ? pinAssignments : []);
    res.json(result);
  });

  app.get(
    '/api/db/status',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const status = await cloudDispatcher.getStatus();
      res.json({
        ...status,
        supabaseConfigured: isSupabaseConfigured(),
      });
    })
  );

  app.post(
    '/api/db/flush-offline',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const result = await cloudDispatcher.flushOfflineQueue();
      res.json(result);
    })
  );

  app.get('/api/ota/capabilities/:boardType', (req, res) => {
    const profile = resolveBoardProfile(req.params.boardType);
    res.json({
      boardId: profile.boardId,
      displayName: profile.displayName,
      nativeOtaSupported: profile.nativeOtaSupported,
      requiresExternalModule: profile.requiresExternalModuleForOta,
      otaMethod: profile.otaMethod,
      recommendedExternalBridge: profile.recommendedExternalBridge,
    });
  });

  app.get('/api/ota/releases', requireAuth, (req, res) => {
    const boardType = typeof req.query.boardType === 'string' ? req.query.boardType : undefined;
    res.json({ releases: otaService.listReleases(boardType) });
  });

  app.post('/api/ota/releases', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      boardType?: string;
      version?: string;
      filename?: string;
      binaryBase64?: string;
      releaseNotes?: string;
    };
    if (!body.version?.trim() || !body.binaryBase64?.trim()) {
      res.status(400).json({ error: 'version and binaryBase64 firmware payload are required.' });
      return;
    }
    try {
      const buf = Buffer.from(body.binaryBase64, 'base64');
      const release = otaService.registerRelease({
        boardType: body.boardType ?? 'ESP32',
        version: body.version,
        filename: body.filename ?? 'firmware.bin',
        binaryBuffer: buf,
        createdBy: req.authUser!.operatorId,
        releaseNotes: body.releaseNotes,
      });
      res.status(201).json({ release });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid firmware release.' });
    }
  });

  app.get('/api/ota/download/:releaseId', requireDeviceKey, (req, res) => {
    const release = otaService.getRelease(String(req.params.releaseId));
    if (!release || !fs.existsSync(release.storedPath)) {
      res.status(404).json({ error: 'Firmware release not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${release.filename}"`);
    res.setHeader('X-Checksum-SHA256', release.sha256);
    res.setHeader('X-Firmware-Version', release.version);
    res.sendFile(release.storedPath);
  });

  app.post('/api/ota/devices/:deviceId/deploy', requireAuth, requireAdmin, (req, res) => {
    const deviceId = String(req.params.deviceId);
    const body = req.body as {
      releaseId?: string;
      boardType?: string;
      useExternalBridge?: boolean;
    };
    if (!body.releaseId) {
      res.status(400).json({ error: 'releaseId is required.' });
      return;
    }
    const dev = (store.db.discoveredEsps ?? []).find(
      (d) =>
        d.deviceId.toUpperCase() === deviceId.toUpperCase() ||
        d.pairingCode.toUpperCase() === deviceId.toUpperCase()
    );
    const boardType = body.boardType ?? dev?.firmwareVersion ?? 'ESP32';
    try {
      const job = otaService.deployRelease({
        deviceId: dev?.deviceId ?? deviceId,
        deviceBoardType: boardType,
        releaseId: body.releaseId,
        useExternalBridge: Boolean(body.useExternalBridge),
      });
      if (dev?.pairedSystemId) {
        sendHardwareCommand(dev.pairedSystemId, {
          id: job.jobId,
          systemId: dev.pairedSystemId,
          createdAt: job.updatedAt,
          kind: 'OTA_UPDATE',
          payload: job,
        });
      }
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'OTA deploy failed.' });
    }
  });

  app.post('/api/ota/devices/:deviceId/progress', requireDeviceKey, (req, res) => {
    const deviceId = String(req.params.deviceId);
    const body = req.body as {
      jobId?: string;
      status?: 'QUEUED' | 'DOWNLOADING' | 'FLASHING' | 'VERIFIED' | 'FAILED';
      progressPct?: number;
      errorMessage?: string;
      firmwareVersion?: string;
    };
    if (!body.jobId || !body.status) {
      res.status(400).json({ error: 'jobId and status are required.' });
      return;
    }
    try {
      const job = otaService.updateProgress({
        deviceId,
        jobId: body.jobId,
        status: body.status,
        progressPct: body.progressPct ?? 0,
        errorMessage: body.errorMessage,
      });
      if (body.status === 'VERIFIED') {
        const dev = (store.db.discoveredEsps ?? []).find(
          (d) => d.deviceId.toUpperCase() === deviceId.toUpperCase()
        );
        if (dev) {
          dev.firmwareVersion = body.firmwareVersion ?? job.targetVersion;
          store.persist();
        }
      }
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'OTA job not found.' });
    }
  });

  app.get('/api/ota/jobs', requireAuth, (req, res) => {
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : undefined;
    res.json({ jobs: otaService.listJobs(deviceId) });
  });

  // Central error handler for clean JSON responses on malformed bodies or unexpected errors
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: err.message || 'Internal server error' });
  });

  // Built frontend static hosting
  const distCandidates = [
    path.resolve(process.cwd(), '..', 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  const frontendDistDir = distCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (frontendDistDir) {
    app.use(express.static(frontendDistDir));
    app.get(/^(?!\/api(?:\/|$)|\/ws(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(frontendDistDir, 'index.html'));
    });
  }

  let simTimer: NodeJS.Timeout | null = null;
  function scheduleSimulationLoop(): void {
    if (simTimer) clearInterval(simTimer);
    const intervalMs = Math.max(1000, (store.db.settings.telemetryIntervalSec || 2) * 1000);
    simTimer = setInterval(() => {
      store.stepSimulationTick();
      broadcastState();
    }, intervalMs);
  }
  scheduleSimulationLoop();

  return {
    app,
    server,
    wss,
    broadcastState,
    stopTimers: () => {
      if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
      }
    },
  };
}

async function main(): Promise<void> {
  const repo = new JsonMotorOpsRepository();
  const store = new StateStore(repo, HARDWARE_TIMEOUT_MS);
  await store.init();

  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET?.trim()) {
    console.warn('[MotorOps Backend] WARNING: JWT_SECRET not set in env; using persisted local secret.');
  }

  const { server, stopTimers } = createMotorOpsServer(store);

  const shutdown = async () => {
    stopTimers();
    await store.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  server.listen(PORT, () => {
    console.log(`[MotorOps Backend] HTTP + WebSocket listening on http://localhost:${PORT}`);
    console.log(
      `[MotorOps Backend] Persistence: JsonMotorOpsRepository (schema v${store.db.schemaVersion}, Supabase sync: ${
        isSupabaseConfigured() ? 'ENABLED' : 'OFF - configure .env to enable'
      })`
    );
  });
}

// Only auto-start listener when executed directly (allows unit/integration tests to import createMotorOpsServer)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]).endsWith(`${path.sep}server.js`) ||
  process.argv[1] && path.resolve(process.argv[1]).endsWith(`${path.sep}server.ts`);

if (isDirectRun) {
  void main();
}
