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
import { StateStore } from './store/stateStore.js';
import type {
  AuthUser,
  FlowDirection,
  HardwareProtectionConfig,
  HardwareTelemetryPacket,
  OperatingMode,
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

export function createMotorOpsServer(store: StateStore): {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  broadcastState: () => void;
  stopTimers: () => void;
} {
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

  const uiClients = new Set<WebSocket>();
  const hardwareClients = new Map<string, WebSocket>();

  function broadcastState(): void {
    const payload = JSON.stringify({
      type: 'state:update',
      data: {
        scadaSystems: store.db.scadaSystems,
        trendHistory: store.db.trendHistory,
        blockTrends: store.db.blockTrends,
        valveLogs: store.db.valveLogs,
        alarms: store.db.alarms,
        reports: store.db.reports,
        notifications: store.db.notifications,
        activities: store.db.activities,
        hardwareConnected:
          hardwareClients.size > 0 ||
          Object.keys(store.db.scadaSystems).some((id) => store.isHardwareLive(id)),
      },
    });
    for (const client of uiClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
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

      uiClients.add(ws);
      ws.send(
        JSON.stringify({
          type: 'state:init',
          data: {
            scadaSystems: store.db.scadaSystems,
            trendHistory: store.db.trendHistory,
            blockTrends: store.db.blockTrends,
            valveLogs: store.db.valveLogs,
            alarms: store.db.alarms,
            reports: store.db.reports,
            projects: store.db.projects,
            activities: store.db.activities,
            notifications: store.db.notifications,
            settings: store.db.settings,
          },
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
    };
    if (!body.username || !body.password) {
      res.status(400).json({ error: 'Name and password are required.' });
      return;
    }
    const result = store.registerUser({
      username: body.username,
      password: body.password,
      userTier: body.userTier,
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

  app.get('/api/workspace', requireAuth, (_req, res) => {
    res.json({
      scadaSystems: store.db.scadaSystems,
      trendHistory: store.db.trendHistory,
      blockTrends: store.db.blockTrends,
      valveLogs: store.listValveLogs(100),
      alarms: store.listAlarms(50),
      reports: store.listReports(50),
      projects: store.db.projects,
      activities: store.db.activities,
      notifications: store.db.notifications,
      settings: store.db.settings,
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

  app.get('/api/valve-logs', requireAuth, (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    res.json({ valveLogs: store.listValveLogs(limit) });
  });

  app.delete('/api/valve-logs', requireAuth, requireAdmin, (_req, res) => {
    store.clearValveLogs();
    broadcastState();
    res.json({ ok: true });
  });

  app.get('/api/alarms', requireAuth, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    res.json({ alarms: store.listAlarms(limit) });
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

  app.get('/api/reports', requireAuth, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    res.json({ reports: store.listReports(limit) });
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

  // Hardware Telemetry Ingestion & ESP32 Config Endpoints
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
    broadcastState();
    const pendingCommands = store.drainCommands(updated.systemId);
    const configBundle = store.getEspConfigBundle(updated.systemId);
    res.json({ ok: true, systemId: updated.systemId, pendingCommands, configBundle });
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
