import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';

function loadBackendEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'backend', '.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    try {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // ignore unreadable .env
    }
  }
}
loadBackendEnvFile();
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { signJwt, verifyJwt } from './services/authService.js';
import {
  isEmailOtpConfigured,
  normalizeEmailAddress,
  sendPasswordResetOtpEmail,
} from './services/emailOtpService.js';
import {
  isSupabaseConfigured,
  syncAlarmToSupabase,
  syncReportToSupabase,
  syncTelemetrySnapshotToSupabase,
  syncValveLogToSupabase,
} from './services/supabaseSync.js';
import { JsonMotorOpsRepository } from './db/jsonRepository.js';
import { SqliteMotorOpsRepository, type AdminDbTableKey } from './db/sqliteRepository.js';
import { MultiCloudDispatcher } from './db/cloudAdapters.js';
import {
  BOARD_PROFILES,
  buildBoardPinCatalog,
  resolveBoardProfile,
  validateBoardPins,
} from './hardware/boardProfiles.js';
import { OtaService } from './services/otaService.js';
import { VcsCloudSyncService } from './services/vcsSyncService.js';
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
  HardwareCommand,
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
  modAdmin?: AuthUser;
}

const PORT = Number(process.env.PORT ?? 4000);
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
const HARDWARE_TIMEOUT_MS = Number(process.env.HARDWARE_HEARTBEAT_TIMEOUT_MS ?? 15000);
const HARDWARE_DEVICE_KEY = process.env.HARDWARE_DEVICE_KEY?.trim() ?? '';

export function createMotorOpsServer(
  store: StateStore,
  wifiDriver: WifiDriver = new WindowsWifiDriver(),
  options?: { otaDir?: string; cloudQueueFile?: string; enableVcsSync?: boolean }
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
  let vcsSync: VcsCloudSyncService | null = null;
  const app = express();
  const configuredOrigins = new Set(CORS_ORIGIN.split(',').map((s) => s.trim()));

  app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network'] === 'true') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          configuredOrigins.has('*') ||
          configuredOrigins.has(origin) ||
          origin === 'https://vcs.gsvee.in' ||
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

  function ensureSystemAccess(req: AuthenticatedRequest, res: Response, systemId: string): boolean {
    if (!store.db.scadaSystems[systemId]) {
      res.status(404).json({ error: `System ${systemId} not found` });
      return false;
    }
    if (!store.canUserAccessSystem(req.authUser!, systemId)) {
      res.status(403).json({ error: 'Access denied: this block belongs to another user account.' });
      return false;
    }
    return true;
  }

  function broadcastState(): void {
    for (const [client, userId] of uiClients.entries()) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const userRec = store.findUserById(userId);
      if (!userRec) continue;
      const scoped = store.getScopedWorkspaceForUser(store.toPublicAuthUser(userRec));
      const userHardwareLive =
        hardwareClients.size > 0 ||
        Object.keys(scoped.scadaSystems).some((id) => store.isHardwareLive(id));
      client.send(
        JSON.stringify({
          type: 'state:update',
          data: {
            ...scoped,
            hardwareConnected: userHardwareLive,
          },
        })
      );
    }
    vcsSync?.scheduleSync();
  }

  function sendHardwareCommand(systemId: string, command: unknown): void {
    const msg = JSON.stringify({ type: 'hardware:command', systemId, command });
    for (const ws of hardwareClients.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
    const isUrgentEstop =
      Boolean(command && typeof command === 'object' && 'kind' in command) &&
      (command as { kind?: string }).kind === 'EMERGENCY_SHUTDOWN';
    if (
      vcsSync &&
      hardwareClients.size === 0 &&
      (isUrgentEstop || !store.isHardwareLive(systemId)) &&
      command &&
      typeof command === 'object' &&
      'id' in command &&
      'kind' in command
    ) {
      void vcsSync.publishHardwareRelayCommand(systemId, command as HardwareCommand);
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
          store.touchDeviceControlHeartbeat(msg.deviceId, msg.deviceId);
          broadcastState();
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
      res.status(403).json({ error: 'Developer Options authentication required. Enter the Developer Options password.' });
      return;
    }
    const claims = verifyJwt(rawModToken.trim(), store.getJwtSecret());
    if (!claims || claims.modUnlocked !== true || claims.userTier !== 'Admin') {
      res.status(403).json({ error: 'Developer Options session expired or unauthorized. Re-enter the password.' });
      return;
    }
    const adminRec = store.findUserById(claims.sub);
    if (!adminRec || adminRec.userTier !== 'Admin') {
      res.status(403).json({ error: 'Admin account required for Mod access.' });
      return;
    }
    req.modAdmin = store.toPublicAuthUser(adminRec);
    next();
  }

  function requireAdminOrModUnlocked(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const rawModToken = req.headers['x-mod-token'];
    if (typeof rawModToken === 'string' && rawModToken.trim()) {
      requireModUnlocked(req, res, next);
      return;
    }
    if (req.authUser?.userTier === 'Admin') {
      req.modAdmin = req.authUser;
      next();
      return;
    }
    res.status(403).json({ error: 'Administrator privileges or Mod authentication required.' });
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
      vcsSync: vcsSync ? vcsSync.getStatus() : { enabled: false },
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const body = req.body as {
      username?: string;
      displayName?: string;
      email?: string;
      phoneNumber?: string;
      password?: string;
      userTier?: 'Admin' | 'User';
      assignedSystemId?: string;
      assignedHouseId?: string;
    };
    const resolvedEmail = body.email ?? normalizeEmailAddress(body.username) ?? undefined;
    const resolvedUsername = (body.username ?? resolvedEmail ?? '').trim();
    if (!resolvedUsername || !body.password) {
      res.status(400).json({ error: 'Gmail address and password are required.' });
      return;
    }
    if (body.userTier === 'Admin' && (!process.env.ADMIN_REGISTRATION_KEY ||
        req.get('x-admin-registration-key') !== process.env.ADMIN_REGISTRATION_KEY)) {
      res.status(403).json({ error: 'Admin registration requires an invitation.' });
      return;
    }
    const result = store.registerUser({
      username: resolvedUsername,
      displayName: body.displayName,
      email: resolvedEmail,
      phoneNumber: body.phoneNumber,
      password: body.password,
      userTier: body.userTier === 'Admin' ? 'Admin' : 'User',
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
      email?: string;
      username?: string;
      operatorId?: string;
      password?: string;
      userTier?: 'Admin' | 'User';
    };
    const lookupName = body.email ?? body.username ?? body.operatorId ?? '';
    if (!lookupName.trim() || !body.password) {
      res.status(400).json({ error: 'Gmail address and password are required.' });
      return;
    }
    const requestedTier =
      body.userTier === 'Admin' || body.userTier === 'User' ? body.userTier : undefined;
    const record = store.authenticateUser({
      username: lookupName,
      password: body.password,
      userTier: requestedTier,
    });
    if (!record) {
      res.status(401).json({ error: 'Invalid Gmail address or password.' });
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
    const body = req.body as {
      displayName?: string;
      username?: string;
      email?: string | null;
      phoneNumber?: string | null;
      avatarUrl?: string | null;
    };
    const result = store.updateUserProfile(req.authUser!.id!, {
      displayName: body.displayName,
      username: body.username,
      email: body.email,
      phoneNumber: body.phoneNumber,
      avatarUrl: body.avatarUrl,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json({ user: store.toPublicAuthUser(result.user) });
  });

  app.post('/api/auth/forgot-password/request-otp', async (req, res) => {
    const body = req.body as {
      email?: string;
      username?: string;
      userTier?: 'Admin' | 'User';
    };
    const emailInput = body.email?.trim() || '';
    if (!emailInput) {
      res.status(400).json({ error: 'Registered Gmail address is required.' });
      return;
    }
    const tier = body.userTier === 'Admin' || body.userTier === 'User' ? body.userTier : undefined;
    const otpRes = store.createPasswordResetOtp({
      email: emailInput,
      username: body.username,
      userTier: tier,
    });
    if ('error' in otpRes) {
      res.status(otpRes.status).json({ error: otpRes.error });
      return;
    }
    const mailRes = await sendPasswordResetOtpEmail({
      toEmail: otpRes.email,
      otpCode: otpRes.otpCode,
      username: otpRes.user.operatorId || otpRes.user.username,
    });
    const remoteIp = req.socket.remoteAddress ?? '';
    const isLoopback =
      remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
    const verifiedExternal = mailRes.delivered && mailRes.inboxVerified !== false;
    const showDevOtp = isLoopback && (!verifiedExternal || !isEmailOtpConfigured());
    res.json({
      ok: true,
      maskedEmail: otpRes.maskedEmail,
      deliveryMode: mailRes.delivered ? 'EMAIL_SENT' : 'SERVER_LOG_ONLY',
      mailProvider: mailRes.provider,
      fromAddress: mailRes.fromAddress,
      message: verifiedExternal
        ? `6-digit OTP sent to ${otpRes.maskedEmail} from ${mailRes.fromAddress ?? '@vcs.gsvee.in'}. Please check your Gmail Inbox or Spam folder.`
        : mailRes.delivered
          ? `6-digit OTP queued to ${otpRes.maskedEmail} from ${mailRes.fromAddress ?? '@vcs.gsvee.in'}. Please check your Gmail Inbox or Spam folder.`
          : `Email dispatch unavailable (${mailRes.detail}) — OTP logged on backend console.`,
      ...(showDevOtp ? { devOtp: otpRes.otpCode } : {}),
    });
  });

  app.post('/api/auth/forgot-password/reset', (req, res) => {
    const body = req.body as {
      email?: string;
      otpCode?: string;
      newPassword?: string;
      username?: string;
      userTier?: 'Admin' | 'User';
    };
    if (!body.email || !body.otpCode || !body.newPassword) {
      res.status(400).json({ error: 'Gmail address, OTP code, and new password are required.' });
      return;
    }
    const tier = body.userTier === 'Admin' || body.userTier === 'User' ? body.userTier : undefined;
    const resetRes = store.verifyAndResetPassword({
      email: body.email,
      otpCode: body.otpCode,
      newPassword: body.newPassword,
      username: body.username,
      userTier: tier,
    });
    if ('error' in resetRes) {
      res.status(resetRes.status).json({ error: resetRes.error });
      return;
    }
    broadcastState();
    res.json({ ok: true, user: store.toPublicAuthUser(resetRes.user) });
  });

  app.get('/api/blocks/directory', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ blocks: store.getBlocksDirectory(req.authUser!) });
  });

  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      ...store.getScopedWorkspaceForUser(req.authUser!),
      authUser: req.authUser,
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
          kind?: 'VALVE' | 'FLOW_LINE' | 'VALVE_AND_FLOW';
          placement:
            | 'SOURCE_INLET'
            | 'SOURCE_DRAIN'
            | 'TRANSFER_BYPASS'
            | 'RESERVE_INLET'
            | 'RESERVE_OUTLET'
            | 'ROOF_INLET'
            | 'ROOF_OUTLET';
          flowRateLpm?: number;
          state?: ValveState;
        }>;
      };
      const result = store.createBlock(
        {
          name: body.name ?? '',
          controllerTag: body.controllerTag,
          tankCount: body.tankCount,
          tankModel: body.tankModel,
          sourceName: body.sourceName,
          reserveName: body.reserveName,
          destName: body.destName,
          sourceCapacityLiters: body.sourceCapacityLiters,
          reserveCapacityLiters: body.reserveCapacityLiters,
          destCapacityLiters: body.destCapacityLiters,
          initialCustomValves: body.initialCustomValves,
        },
        req.authUser!.operatorId,
        req.authUser!.id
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
    if (!ensureSystemAccess(req, res, req.params.id)) return;
    const ok = store.deleteBlock(req.params.id, req.authUser!.operatorId);
    if (!ok) {
      res.status(404).json({ error: 'Block not found' });
      return;
    }
    broadcastState();
    res.json({ ok: true });
  });

  app.post('/api/systems/:id/houses', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    if (!ensureSystemAccess(req, res, req.params.id)) return;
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
      if (!ensureSystemAccess(req, res, req.params.id)) return;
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
    if (!ensureSystemAccess(req, res, id)) return;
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

  app.post('/api/systems/:id/custom-valves/:valveId/state', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, valveId } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
    const { state } = req.body as { state?: ValveState };
    if (state !== 'OPEN' && state !== 'BLOCKED') {
      res.status(400).json({ error: 'Valid valve state (OPEN or BLOCKED) is required.' });
      return;
    }
    const actor = req.authUser!;
    const result = store.setCustomTankValveState(id, valveId, state, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `Custom valve ${valveId} not found on ${id}` });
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

  app.post('/api/systems/:id/plc-io', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
    const body = req.body as {
      tag?: string;
      label?: string;
      direction?: 'INPUT' | 'OUTPUT';
      pin?: string;
      active?: boolean;
      activeLow?: boolean;
    };
    if (!body.label || !body.pin || (body.direction !== 'INPUT' && body.direction !== 'OUTPUT')) {
      res.status(400).json({ error: 'label, direction (INPUT|OUTPUT), and pin are required.' });
      return;
    }
    const result = store.addCustomPlcChannel(
      id,
      {
        tag: body.tag,
        label: body.label,
        direction: body.direction,
        pin: body.pin,
        active: body.active,
        activeLow: body.activeLow,
      },
      req.authUser!.operatorId
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.status(201).json(result);
  });

  app.put('/api/systems/:id/plc-io/:channelId', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, channelId } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
    const body = req.body as {
      active?: boolean;
      overrideMode?: 'AUTO' | 'FORCED';
      pin?: string;
      activeLow?: boolean;
    };
    const actor = req.authUser!;
    const result = store.controlPlcChannel(id, channelId, body, actor.operatorId, actor.userTier);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found.` });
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

  app.delete('/api/systems/:id/plc-io/:channelId', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, channelId } = req.params;
    const result = store.removeCustomPlcChannel(id, channelId, req.authUser!.operatorId);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json(result);
  });

  app.post('/api/systems/:id/pump', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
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

  app.post('/api/emergency-shutdown', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const result = store.emergencyShutdownAll(actor.operatorId, actor);
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    const scoped = store.getScopedWorkspaceForUser(actor);
    res.json({
      ok: true,
      affectedSystems: result.affectedSystems,
      scadaSystems: scoped.scadaSystems,
      alarms: scoped.alarms,
      activities: scoped.activities,
      notifications: scoped.notifications,
    });
  });

  app.post('/api/emergency-release', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const result = store.releaseEmergencyAll(actor.operatorId, actor);
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    const scoped = store.getScopedWorkspaceForUser(actor);
    res.json({
      ok: true,
      affectedSystems: result.affectedSystems,
      scadaSystems: scoped.scadaSystems,
      alarms: scoped.alarms,
      activities: scoped.activities,
      notifications: scoped.notifications,
    });
  });

  app.post('/api/systems/:id/reset-emergency', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
    const actor = req.authUser!;
    const result = store.resetEmergencyStop(id, actor.operatorId);
    if (!result) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    sendHardwareCommand(id, result.command);
    broadcastState();
    res.json({ ok: true, system: result.system });
  });

  app.post('/api/systems/:id/mode', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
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
    if (!ensureSystemAccess(req, res, id)) return;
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
    if (!ensureSystemAccess(req, res, id)) return;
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
    if (!ensureSystemAccess(req, res, id)) return;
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

  app.get('/api/systems/:id/telemetry', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    res.json({ systemId: id, points: store.getTelemetrySeries(id, limit) });
  });

  app.post('/api/systems/:id/houses/:houseId/toggle-supply', requireAuth, (req: AuthenticatedRequest, res) => {
    const { id, houseId } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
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
    if (!ensureSystemAccess(req, res, id)) return;
    const actor = req.authUser!;
    const updated = store.resetHouseLimit(id, houseId, actor.operatorId, actor.userTier);
    if (!updated) {
      res.status(404).json({ error: `System ${id} not found` });
      return;
    }
    broadcastState();
    res.json({ system: updated });
  });

  app.post('/api/systems/:id/reset', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (!ensureSystemAccess(req, res, id)) return;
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
    const scoped = logs.filter((l) => store.canUserAccessSystem(req.authUser!, l.systemId));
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
    const scoped = list.filter((a) =>
      a.systemId ? store.canUserAccessSystem(req.authUser!, a.systemId) : store.isPrimaryAdmin(req.authUser!)
    );
    res.json({ alarms: scoped });
  });

  app.post('/api/alarms/resolve-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const result = store.resolveAllAlarms(actor.operatorId, actor);
    broadcastState();
    res.json({ ok: true, resolvedCount: result.resolvedCount, alarms: result.alarms });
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

  app.post('/api/alarms/:id/dismiss', requireAuth, (req: AuthenticatedRequest, res) => {
    const alarm = store.dismissAlarm(req.params.id, req.authUser!.operatorId);
    if (!alarm) {
      res.status(404).json({ error: 'Alarm not found' });
      return;
    }
    broadcastState();
    res.json({ alarm });
  });

  app.get('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const list = store.listReports(limit);
    const scoped = list.filter((r) =>
      r.blockId ? store.canUserAccessSystem(req.authUser!, r.blockId) : store.isPrimaryAdmin(req.authUser!)
    );
    res.json({ reports: scoped });
  });

  app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Omit<ProjectItem, 'id' | 'lastUpdated' | 'createdAt'>;
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Project name is required' });
      return;
    }
    const next = store.createProject(body, req.authUser!.operatorId, req.authUser!.id);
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
      deviceName?: string;
      apSsid?: string;
      pairingCode?: string;
      ipAddress?: string;
      macAddress?: string;
      mdnsHost?: string;
      firmwareVersion?: string;
      boardType?: string;
      supportsGpioIo?: boolean;
      gpioProtocolVersion?: number;
      rssiDbm?: number;
    };
    if (!body.deviceId?.trim()) {
      res.status(400).json({ error: 'deviceId is required' });
      return;
    }
    const device = store.announceEspDevice({
      deviceId: body.deviceId,
      deviceName: body.deviceName,
      apSsid: body.apSsid,
      pairingCode: body.pairingCode,
      ipAddress: body.ipAddress ?? req.ip,
      macAddress: body.macAddress,
      mdnsHost: body.mdnsHost,
      connectionMode: 'STA',
      firmwareVersion: body.firmwareVersion,
      boardType: body.boardType,
      supportsGpioIo: body.supportsGpioIo,
      gpioProtocolVersion: body.gpioProtocolVersion,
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
      res.status(result.status).json({ error: result.error, errors: result.errors });
      return;
    }
    const { device, system, command, warnings } = result;
    if (command && device.pairedSystemId) {
      sendHardwareCommand(device.pairedSystemId, command);
    }
    broadcastState();
    res.json({ ok: true, device, system, warnings });
  });

  app.post(
    '/api/hardware/devices/:pairingCode/forget-wifi',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const codeParam = String(req.params.pairingCode ?? '').trim();
      const upperCode = codeParam.toUpperCase();
      const existing = (store.db.discoveredEsps ?? []).find(
        (d) => d.pairingCode.toUpperCase() === upperCode || d.deviceId.toUpperCase() === upperCode
      );
      const targetIp = existing?.ipAddress?.trim() ?? '';

      const result = store.forgetEspWifi(req.authUser!, codeParam);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      let directSent = false;
      if (targetIp && targetIp !== '127.0.0.1' && targetIp !== '::1') {
        const cleanBase = targetIp.startsWith('http') ? targetIp : `http://${targetIp}`;
        for (const method of ['POST', 'GET'] as const) {
          try {
            const directRes = await fetch(`${cleanBase}/forget_wifi`, {
              method,
              signal: AbortSignal.timeout(2200),
            });
            if (directRes.ok) {
              directSent = true;
              break;
            }
          } catch {
            // Device may be reachable only via telemetry poll command queue
          }
        }
      }

      if (result.command && result.device.pairedSystemId) {
        sendHardwareCommand(result.device.pairedSystemId, result.command);
      }
      broadcastState();

      const msg = directSent
        ? `Sent Forget Wi-Fi directly to ${result.device.deviceId} (${targetIp}). It is restarting into setup AP mode.`
        : result.command
          ? `Queued Forget Wi-Fi command for ${result.device.deviceId}. When the controller next checks in, it will erase saved router details and restart into setup AP mode.`
          : `Cleared router details for ${result.device.deviceId} in MotorOps. Power-cycle or reset the controller if it was offline.`;

      res.json({
        ok: true,
        directSent,
        queuedForSystemId: result.command?.systemId ?? null,
        device: result.device,
        message: msg,
      });
    })
  );

  app.delete('/api/hardware/devices/:pairingCode', requireAuth, (req: AuthenticatedRequest, res) => {
    const result = store.removeDiscoveredEsp(req.authUser!, req.params.pairingCode);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json({ ok: true, pairingCode: result.pairingCode });
  });

  // ======================== DEVELOPER OPTIONS (ADMIN MOD) ENDPOINTS ========================
  const adminConsolePassword = process.env.ADMIN_CONSOLE_PASSWORD;
  const developerOptionsPassword = process.env.DEVELOPER_OPTIONS_PASSWORD;

  // Standalone Hardware Admin / Developer Options unlock (accepts User Settings Developer Options scope)
  app.post('/api/admin/unlock', (req, res) => {
    const body = req.body as { password?: string; scope?: string };
    const provided = typeof body.password === 'string' ? body.password : '';
    const isDeveloperScope = body.scope === 'developer';
    if (!provided) {
      res.status(400).json({
        error: isDeveloperScope ? 'Developer Options password is required.' : 'Admin password is required.',
      });
      return;
    }
    const expected = isDeveloperScope ? developerOptionsPassword : adminConsolePassword;
    if (!expected || provided !== expected) {
      res.status(401).json({
        error: isDeveloperScope ? 'Invalid Developer Options password.' : 'Invalid Admin password.',
      });
      return;
    }
    const adminRec =
      store.findUserById('USR-2') ??
      store.listUsers().find((u) => u.userTier === 'Admin') ??
      store.listUsers()[0];
    if (!adminRec) {
      res.status(500).json({ error: 'No admin workspace record available.' });
      return;
    }
    const adminUser = store.toPublicAuthUser(adminRec);
    const authToken = signJwt(
      {
        sub: adminRec.id,
        username: adminRec.username,
        operatorId: adminRec.operatorId,
        userTier: 'Admin',
        role: adminRec.role,
      },
      store.getJwtSecret(),
      2 * 60 * 60
    );
    const modToken = signJwt(
      {
        sub: adminRec.id,
        username: adminRec.username,
        operatorId: adminRec.operatorId,
        userTier: 'Admin',
        role: adminRec.role,
        modUnlocked: true,
      },
      store.getJwtSecret(),
      2 * 60 * 60
    );
    store.addActivity(adminUser.operatorId, 'Opened Standalone Admin Console', 'Security Gate', 'system');
    store.persist();
    res.json({ ok: true, authToken, modToken, admin: adminUser });
  });

  app.post('/api/mod/unlock', requireAuth, (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (authUser.userTier !== 'Admin') {
      res.status(403).json({ error: 'Only Admin accounts can unlock Developer Options.' });
      return;
    }
    const body = req.body as { password?: string };
    const provided = typeof body.password === 'string' ? body.password : '';
    if (!provided) {
      res.status(400).json({ error: 'Developer Options password is required.' });
      return;
    }
    if (!developerOptionsPassword || provided !== developerOptionsPassword) {
      res.status(401).json({ error: 'Invalid Developer Options password.' });
      return;
    }
    const modToken = signJwt(
      {
        sub: authUser.id ?? authUser.username,
        username: authUser.username,
        operatorId: authUser.operatorId,
        userTier: authUser.userTier,
        role: authUser.role,
        modUnlocked: true,
      },
      store.getJwtSecret(),
      2 * 60 * 60
    );
    store.addActivity(authUser.operatorId, 'Unlocked Developer Options console', 'Security Gate', 'system');
    store.persist();
    res.json({ ok: true, modToken, admin: authUser });
  });

  app.get('/api/mod/state', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const scoped = store.getScopedWorkspaceForUser(req.authUser!);
    res.json({
      modConfig: scoped.modConfig,
      discoveredEsps: scoped.discoveredEsps,
      systems: Object.values(scoped.scadaSystems),
    });
  });

  app.put('/api/mod/config', requireAuth, requireAdminOrModUnlocked, (req: AuthenticatedRequest, res) => {
    const patch = req.body as Partial<ModConfig>;
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const result = store.updateModConfig(patch, actor);
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    res.json({ ok: true, modConfig: result.modConfig });
  });

  app.put('/api/mod/modules', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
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
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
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
      actor
    );
    for (const item of result.commands) {
      sendHardwareCommand(item.systemId, item.command);
    }
    broadcastState();
    res.json({ ok: true, module: result.module, device: result.device, modConfig: result.modConfig });
  });

  app.delete('/api/mod/modules/:moduleId', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const result = store.removeModEspModule(req.params.moduleId, actor);
    broadcastState();
    res.json({ ok: true, modConfig: result.modConfig });
  });

  app.post('/api/mod/systems/:systemId/valves', requireAuth, requireAdminOrModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const body = req.body as {
      id?: string;
      tag?: string;
      label?: string;
      kind?: 'VALVE' | 'FLOW_LINE' | 'VALVE_AND_FLOW';
      placement?: 'SOURCE_INLET' | 'SOURCE_DRAIN' | 'TRANSFER_BYPASS' | 'ROOF_INLET' | 'ROOF_OUTLET';
      state?: ValveState;
      flowRateLpm?: number;
      pin?: string;
    };
    if (!body.label || !body.placement) {
      res.status(400).json({ error: 'label and placement are required.' });
      return;
    }
    const result = store.upsertCustomTankValve(
      req.params.systemId,
      {
        id: body.id,
        tag: body.tag,
        label: body.label,
        kind: body.kind,
        placement: body.placement,
        state: body.state,
        flowRateLpm: body.flowRateLpm,
        pin: body.pin,
      },
      actor
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(req.params.systemId, result.command);
    broadcastState();
    res.json({ ok: true, system: result.system, item: result.item });
  });

  app.delete('/api/mod/systems/:systemId/valves/:valveId', requireAuth, requireAdminOrModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const result = store.deleteCustomTankValve(req.params.systemId, req.params.valveId, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendHardwareCommand(req.params.systemId, result.command);
    broadcastState();
    res.json({ ok: true, system: result.system });
  });

  app.post(
    '/api/mod/systems/:systemId/service-action',
    requireAuth,
    requireAdminOrModUnlocked,
    (req: AuthenticatedRequest, res) => {
      const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
      const body = req.body as {
        action?:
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
      };
      if (!body.action) {
        res.status(400).json({ error: 'action is required' });
        return;
      }
      const result = store.runModServiceAction(
        req.params.systemId,
        { action: body.action, value: body.value, cmd: body.cmd, payload: body.payload },
        actor
      );
      if (!result) {
        res.status(404).json({ error: `System ${req.params.systemId} not found.` });
        return;
      }
      sendHardwareCommand(req.params.systemId, result.command);
      broadcastState();
      res.json({
        ok: true,
        system: result.system,
        message: result.message,
      });
    }
  );

  app.put('/api/mod/devices/:pairingCode/pins', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const { pinAssignments } = req.body as { pinAssignments?: PinAssignment[] };
    if (!Array.isArray(pinAssignments)) {
      res.status(400).json({ error: 'pinAssignments array is required.' });
      return;
    }
    const adminActor = req.modAdmin
      ? { ...req.authUser!, operatorId: req.modAdmin.operatorId, userTier: 'Admin' as const }
      : req.authUser!;
    const result = store.assignDevicePins(adminActor, req.params.pairingCode, pinAssignments);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error, errors: result.errors });
      return;
    }
    const { device, system, command, warnings } = result;
    if (command && device.pairedSystemId) {
      sendHardwareCommand(device.pairedSystemId, command);
    }
    broadcastState();
    res.json({ ok: true, device, system, warnings });
  });

  app.put('/api/mod/devices/:pairingCode/metadata', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const body = req.body as {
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
    };
    const result = store.updateEspDeviceMetadata(req.params.pairingCode, body, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.command && result.device.pairedSystemId) {
      sendHardwareCommand(result.device.pairedSystemId, result.command);
    }
    broadcastState();
    res.json({ ok: true, device: result.device, modConfig: store.getModConfig() });
  });

  app.get('/api/mod/database', requireAuth, requireModUnlocked, (req, res) => {
    const validTables = new Set<AdminDbTableKey>([
      'users',
      'scada_systems',
      'esp_devices',
      'alarms',
      'valve_logs',
      'activities',
    ]);
    const rawTable = typeof req.query.table === 'string' ? (req.query.table as AdminDbTableKey) : 'users';
    const table: AdminDbTableKey = validTables.has(rawTable) ? rawTable : 'users';
    const page = typeof req.query.page === 'string' ? Math.max(1, Number.parseInt(req.query.page, 10) || 1) : 1;
    const pageSize =
      typeof req.query.pageSize === 'string'
        ? Math.max(10, Math.min(200, Number.parseInt(req.query.pageSize, 10) || 50))
        : 50;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const exportAll = req.query.exportAll === '1' || req.query.exportAll === 'true';

    const snapshot = store.getAdminDatabaseSnapshot(
      {
        vcsSync: vcsSync ? vcsSync.getStatus() : { enabled: false },
        supabaseConfigured: isSupabaseConfigured(),
        otaReleasesCount: otaService.listReleases().length,
        otaJobsCount: otaService.listJobs().length,
      },
      { table, page, pageSize, q, exportAll }
    );
    res.json(snapshot);
  });

  app.put('/api/mod/database/users/:userId', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const body = req.body as {
      username?: string;
      operatorId?: string;
      email?: string;
      phoneNumber?: string;
      facilityAccess?: string;
      newPassword?: string;
    };
    const result = store.adminUpdateUserRecord(req.params.userId, body, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json(result);
  });

  app.delete('/api/mod/database/users/:userId', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const result = store.adminDeleteUserRecord(req.params.userId, req.authUser?.id ?? '', actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json(result);
  });

  app.put('/api/mod/database/blocks/:systemId', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const body = req.body as { name?: string; blockCode?: string; location?: string };
    const result = store.adminUpdateBlockRecord(req.params.systemId, body, actor);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcastState();
    res.json(result);
  });

  app.delete('/api/mod/database/blocks/:systemId', requireAuth, requireModUnlocked, (req: AuthenticatedRequest, res) => {
    const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
    const deleted = store.deleteBlock(req.params.systemId, actor);
    if (!deleted) {
      res.status(404).json({ error: `Block ${req.params.systemId} not found.` });
      return;
    }
    broadcastState();
    res.json({ ok: true });
  });

  app.post(
    '/api/mod/database/maintenance',
    requireAuth,
    requireModUnlocked,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.modAdmin?.operatorId ?? req.authUser!.operatorId;
      const body = req.body as {
        action?: 'clearValveLogs' | 'resolveAllAlarms' | 'clearActivities' | 'syncVcsNow';
      };
      if (body.action === 'syncVcsNow') {
        if (!vcsSync) {
          res.json({ ok: true, message: 'VCS sync is disabled on this server instance.' });
          return;
        }
        await vcsSync.syncWorkspaceNow();
        res.json({ ok: true, message: 'VCS cloud database sync triggered.', vcsSync: vcsSync.getStatus() });
        return;
      }
      if (
        body.action !== 'clearValveLogs' &&
        body.action !== 'resolveAllAlarms' &&
        body.action !== 'clearActivities'
      ) {
        res.status(400).json({ error: 'Invalid maintenance action.' });
        return;
      }
      const result = store.adminRunDatabaseMaintenance(body.action, actor);
      broadcastState();
      res.json(result);
    })
  );

  app.post(
    '/api/mod/modules/:moduleId/command',
    requireAuth,
    requireModUnlocked,
    asyncHandler(async (req, res) => {
      const moduleId = req.params.moduleId.trim().toUpperCase();
      const { action, ipAddress } = req.body as {
        action?: 'REBOOT' | 'SYNC_CONFIG' | 'FORGET_WIFI';
        ipAddress?: string;
      };
      const mod = store.getModConfig().espModules[moduleId];
      const dev = (store.db.discoveredEsps ?? []).find(
        (d) => d.pairingCode.toUpperCase() === moduleId || d.deviceId.toUpperCase() === moduleId
      );
      const targetIp = (ipAddress || mod?.ipAddress || dev?.ipAddress || '').trim();
      const linkedSystemId = mod?.systemId || dev?.pairedSystemId;

      if (action === 'FORGET_WIFI') {
        const forgetResult = dev ? store.forgetEspWifi(req.authUser!, dev.pairingCode) : null;
        let directSent = false;
        if (targetIp) {
          const cleanBase = targetIp.startsWith('http') ? targetIp : `http://${targetIp}`;
          for (const method of ['POST', 'GET'] as const) {
            try {
              const r = await fetch(`${cleanBase}/forget_wifi`, {
                method,
                signal: AbortSignal.timeout(2500),
              });
              if (r.ok) {
                directSent = true;
                break;
              }
            } catch {
              // fallback to queued telemetry command below
            }
          }
        }
        if (forgetResult && !('error' in forgetResult) && forgetResult.command && linkedSystemId) {
          sendHardwareCommand(linkedSystemId, forgetResult.command);
        } else if (linkedSystemId && store.db.scadaSystems[linkedSystemId]) {
          const queued = store.queueCommand(linkedSystemId, 'FORGET_WIFI', { moduleId });
          sendHardwareCommand(linkedSystemId, queued);
        }
        broadcastState();
        res.json({
          ok: true,
          message: directSent
            ? `Sent Forget Wi-Fi to ${targetIp}; controller is restarting into AP mode.`
            : linkedSystemId
              ? `Queued Forget Wi-Fi for ${moduleId} on ${linkedSystemId}.`
              : `Cleared Wi-Fi state for ${moduleId}.`,
        });
        return;
      }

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
          info = await wifiDriver.fetchApInfo(undefined, 5);
          realHardwareAp = true;
        } else {
          try {
            info = await wifiDriver.fetchApInfo(undefined, 2);
            realHardwareAp = true;
          } catch {
            // Wi-Fi AP connected cleanly on host, but no /info or /api/device endpoint answered
            // (e.g. phone hotspot / Wi-Fi-only test target); open Router Wi-Fi config with honest AP metadata.
            const suffix =
              ssid
                .replace(/[^A-Za-z0-9]/g, '')
                .slice(-4)
                .toUpperCase() || 'NODE';
            info = {
              brand: 'Wi-Fi AP',
              deviceId: ssid,
              pairingCode: `GSV-${suffix}`,
              firmwareVersion: 'WiFi-AP',
              apSsid: ssid,
            };
            realHardwareAp = false;
          }
        }
        const announced = store.announceEspDevice({
          deviceId: info.deviceId,
          deviceName: info.brand,
          apSsid: info.apSsid ?? ssid,
          boardType: info.boardType,
          pairingCode: info.pairingCode,
          macAddress: info.macAddress,
          mdnsHost: info.mdnsHost,
          connectionMode: 'AP',
          ipAddress: realHardwareAp ? '192.168.4.1' : undefined,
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

      const restoreSsid = body.previousSsid?.trim() || session?.previousSsid || routerSsid;
      const removeAp = isAssignedHardwareAp ? targetApSsid : undefined;

      let provRes: { ok: boolean; message?: string };
      try {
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
      } catch (err) {
        if (session && session.realHardwareAp === false) {
          await wifiDriver.reconnectToWifi(restoreSsid, removeAp);
          activeApSession = null;
          broadcastState();
          res.json({
            ok: true,
            deviceResponse: {
              ok: false,
              message: `${targetApSsid} did not expose /provision or /save_net; switched Wi-Fi back to ${restoreSsid}.`,
            },
            reconnectedSsid: restoreSsid,
            serverUrl,
            message: `Reconnected Wi-Fi to ${restoreSsid}. (${targetApSsid} has no HTTP provisioning endpoint.)`,
          });
          return;
        }
        await wifiDriver.reconnectToWifi(restoreSsid, removeAp);
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Controller did not acknowledge Wi-Fi router credentials.',
        });
        return;
      }

      await wifiDriver.reconnectToWifi(restoreSsid, removeAp);
      const updatedDev = store.announceEspDevice({
        deviceId: session?.deviceId || 'ESP8266-NODE',
        pairingCode: session?.pairingCode,
        connectionMode: 'STA',
        wifiSsid: routerSsid,
      });
      if (updatedDev.ipAddress === '192.168.4.1') {
        updatedDev.ipAddress = undefined;
        store.persist();
      }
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

  app.post(
    '/api/hardware/probe-connect',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const body = req.body as {
        ipOrHost?: string;
        pairingCode?: string;
        systemId?: string;
        houseId?: string;
        scope?: 'BLOCK' | 'HOUSE';
      };
      const rawTarget = body.ipOrHost?.trim() ?? '';
      const rawCode = body.pairingCode?.trim() ?? '';
      if (!rawTarget && !rawCode) {
        res.status(400).json({ error: 'Enter a controller IP address, hostname, or pairing code.' });
        return;
      }

      if (rawTarget) {
        const candidateUrl = /^https?:\/\//i.test(rawTarget) ? rawTarget : `http://${rawTarget}`;
        let parsed: URL;
        try {
          parsed = new URL(candidateUrl);
        } catch {
          res.status(400).json({ error: 'Enter a valid IP address or controller hostname (e.g. 192.168.1.120).' });
          return;
        }
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
          res.status(400).json({ error: 'Only http:// or https:// controller endpoints are supported.' });
          return;
        }
        if (parsed.hostname === '169.254.169.254') {
          res.status(400).json({ error: 'Invalid controller address.' });
          return;
        }
        try {
          const info = await wifiDriver.fetchApInfo(parsed.origin, 2);
          const announced = store.announceEspDevice({
            deviceId: info.deviceId,
            deviceName: info.brand,
            apSsid: info.apSsid,
            boardType: info.boardType,
            pairingCode: rawCode || info.pairingCode,
            macAddress: info.macAddress,
            mdnsHost: info.mdnsHost,
            connectionMode: parsed.hostname === '192.168.4.1' ? 'AP' : 'STA',
            ipAddress: parsed.hostname,
            firmwareVersion: info.firmwareVersion ?? 'Controller-LAN',
          });
          const paired = store.pairEspDevice(req.authUser!, {
            pairingCode: announced.pairingCode,
            systemId: body.systemId,
            houseId: body.houseId,
            scope: body.scope,
          });
          if ('error' in paired) {
            res.status(paired.status).json({ error: paired.error });
            return;
          }
          broadcastState();
          res.json({ ok: true, probed: true, ...paired });
          return;
        } catch (err) {
          res.status(502).json({
            error:
              err instanceof Error
                ? err.message
                : `No MotorOps/VARMA controller responded at ${parsed.origin}.`,
          });
          return;
        }
      }

      const result = store.pairEspDevice(req.authUser!, {
        pairingCode: rawCode,
        systemId: body.systemId,
        houseId: body.houseId,
        scope: body.scope,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      broadcastState();
      res.json({ ok: true, probed: false, ...result });
    })
  );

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
    store.touchDeviceControlHeartbeat(targetId, deviceId, { ipAddress: req.ip });
    broadcastState();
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
    const rawBundle = store.getEspConfigBundle(updated.systemId);
    let responsePayload: {
      ok: boolean;
      systemId: string;
      pendingCommands: ReturnType<typeof store.drainCommands>;
      configBundle: ReturnType<typeof store.getEspConfigBundle>;
    } = { ok: true, systemId: updated.systemId, pendingCommands, configBundle: rawBundle };
    if (
      !pkt.supportsGpioIo &&
      pendingCommands.length > 0 &&
      rawBundle &&
      Buffer.byteLength(JSON.stringify(responsePayload), 'utf8') > 3200
    ) {
      const compactBundle = { ...rawBundle };
      delete compactBundle.plcChannels;
      delete compactBundle.valveSchedules;
      delete compactBundle.pinAssignments;
      delete compactBundle.customValves;
      delete compactBundle.programSlots;
      responsePayload = {
        ok: true,
        systemId: updated.systemId,
        pendingCommands,
        configBundle: compactBundle,
      };
    }
    res.json(responsePayload);
  });

  // ======================== UNIVERSAL BOARD HAL, CLOUD DB & OTA ENDPOINTS ========================

  app.get('/api/hal/boards', (_req, res) => {
    res.json({
      boards: Object.values(BOARD_PROFILES).map((b) => ({
        ...b,
        pinCatalog: buildBoardPinCatalog(b.boardId).pins,
      })),
    });
  });

  app.get('/api/hal/boards/:boardType', (req, res) => {
    const { profile, pins } = buildBoardPinCatalog(req.params.boardType);
    res.json({ board: { ...profile, pinCatalog: pins } });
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
        const queued = store.queueCommand(
          dev.pairedSystemId,
          'OTA_UPDATE',
          job as unknown as Record<string, unknown>
        );
        sendHardwareCommand(dev.pairedSystemId, queued);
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

  app.get('/api/ota/github/config', requireAuth, (_req, res) => {
    res.json({ config: otaService.getGitHubConfig() });
  });

  app.post('/api/ota/github/config', requireAuth, requireAdmin, (req, res) => {
    const body = req.body as {
      repo?: string;
      branch?: string;
      manifestPath?: string;
      vcsManifestUrl?: string;
      defaultManifestUrl?: string;
      autoCheckIntervalSec?: number;
    };
    const config = otaService.updateGitHubConfig(body ?? {});
    res.json({ ok: true, config });
  });

  app.post(
    '/api/ota/github/check',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { manifestUrl?: string };
      try {
        const release = await otaService.checkRemoteManifest(body.manifestUrl);
        res.json({ ok: true, release, config: otaService.getGitHubConfig() });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Unable to reach GitHub or cloud OTA manifest.',
          config: otaService.getGitHubConfig(),
        });
      }
    })
  );

  app.get(
    '/api/ota/github/releases',
    requireAuth,
    asyncHandler(async (req, res) => {
      const repoParam = typeof req.query.repo === 'string' ? req.query.repo : undefined;
      try {
        const releases = await otaService.listGitHubReleases(repoParam);
        res.json({
          ok: true,
          repo: repoParam?.trim() || otaService.getGitHubConfig().repo,
          releases,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Unable to fetch GitHub release history.',
          releases: [],
        });
      }
    })
  );

  app.post('/api/ota/devices/:deviceId/deploy-url', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const deviceId = String(req.params.deviceId);
    const body = (req.body ?? {}) as {
      url?: string;
      manifestUrl?: string;
      version?: string;
      sha256?: string;
      force?: boolean;
      pauseAutoOta?: boolean;
      systemId?: string;
    };
    const cfg = otaService.getGitHubConfig();
    const targetUrl = (body.url || body.manifestUrl || cfg.defaultManifestUrl || cfg.vcsManifestUrl).trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'OTA url or manifestUrl is required.' });
      return;
    }
    const dev = (store.db.discoveredEsps ?? []).find(
      (d) =>
        d.deviceId.toUpperCase() === deviceId.toUpperCase() ||
        d.pairingCode.toUpperCase() === deviceId.toUpperCase()
    );
    if (dev && !store.canUserManageDevice(req.authUser!, dev)) {
      res.status(403).json({ error: 'Access denied: controller belongs to another account.' });
      return;
    }
    const targetSystemId =
      body.systemId ??
      dev?.pairedSystemId ??
      Object.keys(store.db.scadaSystems).find((id) => store.canUserAccessSystem(req.authUser!, id)) ??
      '';
    if (
      targetSystemId &&
      store.db.scadaSystems[targetSystemId] &&
      !store.canUserAccessSystem(req.authUser!, targetSystemId)
    ) {
      res.status(403).json({ error: 'Access denied: block belongs to another account.' });
      return;
    }
    const job = otaService.deployRemoteUrlRelease({
      deviceId: dev?.deviceId ?? deviceId,
      deviceBoardType: dev?.boardType ?? 'ESP32',
      url: targetUrl,
      targetVersion: body.version ?? cfg.lastRemoteRelease?.version ?? 'latest',
      sha256: body.sha256,
    });
    let autoOtaPaused = false;
    if (targetSystemId && store.db.scadaSystems[targetSystemId]) {
      if (body.pauseAutoOta === true) {
        const pauseCmd = store.queueCommand(targetSystemId, 'OTA_CONFIG', {
          otaAutoEnabled: false,
          checkNow: false,
          force: false,
        });
        sendHardwareCommand(targetSystemId, pauseCmd);
        autoOtaPaused = true;
      }
      const cmdPayload = {
        ...job,
        url: targetUrl,
        manifestUrl: body.manifestUrl || targetUrl,
        force: body.force ?? true,
      };
      const queued = store.queueCommand(targetSystemId, 'OTA_UPDATE', cmdPayload);
      sendHardwareCommand(targetSystemId, queued);
    }
    broadcastState();
    res.json({ ok: true, job, queuedForSystemId: targetSystemId || null, autoOtaPaused });
  });

  app.post('/api/ota/devices/:deviceId/config', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const deviceId = String(req.params.deviceId);
    const body = (req.body ?? {}) as {
      otaManifestUrl?: string;
      otaAutoEnabled?: boolean;
      backendUrl?: string;
      checkNow?: boolean;
      force?: boolean;
      systemId?: string;
    };
    const dev = (store.db.discoveredEsps ?? []).find(
      (d) =>
        d.deviceId.toUpperCase() === deviceId.toUpperCase() ||
        d.pairingCode.toUpperCase() === deviceId.toUpperCase()
    );
    if (dev && !store.canUserManageDevice(req.authUser!, dev)) {
      res.status(403).json({ error: 'Access denied: controller belongs to another account.' });
      return;
    }
    const targetSystemId =
      body.systemId ??
      dev?.pairedSystemId ??
      Object.keys(store.db.scadaSystems).find((id) => store.canUserAccessSystem(req.authUser!, id)) ??
      '';
    if (!targetSystemId || !store.db.scadaSystems[targetSystemId]) {
      res.status(404).json({ error: 'Target Block/Controller not found for OTA config sync.' });
      return;
    }
    if (!store.canUserAccessSystem(req.authUser!, targetSystemId)) {
      res.status(403).json({ error: 'Access denied: block belongs to another account.' });
      return;
    }
    const cmdPayload: Record<string, unknown> = {
      ...(body.otaManifestUrl?.trim() ? { otaManifestUrl: body.otaManifestUrl.trim() } : {}),
      ...(typeof body.otaAutoEnabled === 'boolean' ? { otaAutoEnabled: body.otaAutoEnabled } : {}),
      ...(body.backendUrl?.trim() ? { backendUrl: body.backendUrl.trim() } : {}),
      checkNow: Boolean(body.checkNow),
      force: Boolean(body.force),
    };
    const command = store.queueCommand(targetSystemId, 'OTA_CONFIG', cmdPayload);
    sendHardwareCommand(targetSystemId, command);
    broadcastState();
    res.json({ ok: true, command, queuedForSystemId: targetSystemId });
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
  let apPollTimer: NodeJS.Timeout | null = null;
  let apPollInFlight = false;

  function scheduleSimulationLoop(): void {
    if (simTimer) clearInterval(simTimer);
    const intervalMs = Math.max(1000, (store.db.settings.telemetryIntervalSec || 2) * 1000);
    simTimer = setInterval(() => {
      store.stepSimulationTick();
      broadcastState();
    }, intervalMs);
  }
  scheduleSimulationLoop();

  // Poll AP-mode ESP (192.168.4.1 or configured AP IP) so live readings work when laptop connects directly to ESP without a router
  apPollTimer = setInterval(() => {
    if (apPollInFlight) return;
    const apHosts = new Set<string>();
    if (activeApSession) apHosts.add('192.168.4.1');
    for (const mod of Object.values(store.db.modConfig?.espModules ?? {})) {
      if (mod.enabled && mod.ipAddress === '192.168.4.1') {
        apHosts.add('192.168.4.1');
      }
    }
    if (apHosts.size === 0) return;

    apPollInFlight = true;
    void (async () => {
      try {
        for (const host of apHosts) {
          const res = await fetch(`http://${host}/api/telemetry`, {
            signal: AbortSignal.timeout(1200),
          });
          if (!res.ok) continue;
          const pkt = (await res.json()) as HardwareTelemetryPacket;
          if (typeof pkt?.voltageV !== 'number' || typeof pkt?.currentA !== 'number') continue;
          const updated = store.ingestHardwareTelemetry(pkt);
          if (updated) {
            void syncTelemetrySnapshotToSupabase(updated);
            broadcastState();
          }
        }
      } catch {
        // AP host unreachable when not connected directly to ESP hotspot
      } finally {
        apPollInFlight = false;
      }
    })();
  }, 2000);

  if (options?.enableVcsSync) {
    vcsSync = new VcsCloudSyncService(store, {
      otaService,
      onHardwareCommand: (sysId, cmd) => sendHardwareCommand(sysId, cmd),
      onStateMutated: () => broadcastState(),
      onDirectForgetWifi: async (targetIp) => {
        const cleanBase = targetIp.startsWith('http') ? targetIp : `http://${targetIp}`;
        for (const method of ['POST', 'GET'] as const) {
          try {
            const res = await fetch(`${cleanBase}/forget_wifi`, {
              method,
              signal: AbortSignal.timeout(2200),
            });
            if (res.ok) break;
          } catch {
            // device will also drain FORGET_WIFI via telemetry poll
          }
        }
      },
    });
    vcsSync.start(2500);
  }

  return {
    app,
    server,
    wss,
    broadcastState,
    stopTimers: () => {
      vcsSync?.stop();
      if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
      }
      if (apPollTimer) {
        clearInterval(apPollTimer);
        apPollTimer = null;
      }
    },
  };
}

async function main(): Promise<void> {
  const useJsonOnly = process.env.STORAGE_ENGINE?.trim().toLowerCase() === 'json';
  const repo = useJsonOnly ? new JsonMotorOpsRepository() : new SqliteMotorOpsRepository();
  const store = new StateStore(repo, HARDWARE_TIMEOUT_MS);
  await store.init();

  if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET?.trim() || !HARDWARE_DEVICE_KEY)) {
    throw new Error('JWT_SECRET and HARDWARE_DEVICE_KEY are required in production.');
  }

  const { server, stopTimers } = createMotorOpsServer(store, undefined, {
    enableVcsSync: process.env.VCS_SYNC_DISABLED !== 'true',
  });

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
      `[MotorOps Backend] Persistence: ${
        useJsonOnly ? 'JsonMotorOpsRepository' : 'SqliteMotorOpsRepository (WAL)'
      } (schema v${store.db.schemaVersion}, Supabase sync: ${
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
