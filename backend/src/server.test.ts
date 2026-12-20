import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { JsonMotorOpsRepository } from './db/jsonRepository.js';
import { SqliteMotorOpsRepository } from './db/sqliteRepository.js';
import { createMotorOpsServer } from './server.js';
import { hashPassword, isValidPasswordHash, verifyPassword } from './services/authService.js';
import { VcsCloudSyncService } from './services/vcsSyncService.js';
import { parseNetshNetworks, WindowsWifiDriver, type WifiDriver } from './services/wifiService.js';
import { calculateWaterLevelPercent, StateStore } from './store/stateStore.js';

function createMockWifiDriver(): WifiDriver & {
  reconnectedTo: string[];
  provisionedPayloads: Array<{ ssid: string; serverUrl: string; pairingCode: string }>;
} {
  const reconnectedTo: string[] = [];
  const provisionedPayloads: Array<{ ssid: string; serverUrl: string; pairingCode: string }> = [];
  let connectedSsid: string | undefined = 'GSV_Electrical_Enterprises';

  return {
    reconnectedTo,
    provisionedPayloads,
    async getWifiStatus(serverPort: number) {
      return {
        supported: true,
        interfaceName: 'Wi-Fi',
        radioOn: true,
        state: connectedSsid ? 'connected' : 'disconnected',
        connectedSsid,
        signalPct: 89,
        lanServerUrl: `http://192.168.1.50:${serverPort}`,
      };
    },
    async ensureWifiEnabled() {
      return { enabled: true, message: 'Wi-Fi ON' };
    },
    async scanMotorOpsAps() {
      return parseNetshNetworks(`
SSID 1 : GSV_Electrical_Enterprises
    Authentication : WPA2-Personal
    BSSID 1 : aa:bb:cc:dd:ee:01
         Signal : 89%
         Channel : 157
SSID 2 : KVIP-VARMAN
    Authentication : Open
    BSSID 1 : aa:bb:cc:dd:ee:02
         Signal : 94%
         Channel : 6
`);
    },
    async connectToAp(ssid: string) {
      connectedSsid = ssid;
    },
    async fetchApInfo() {
      return {
        brand: 'MotorOps',
        deviceId: 'ESP8266-VARMAN',
        pairingCode: 'GSV-NODE',
        macAddress: '5C:CF:7F:12:4F:9A',
        mdnsHost: 'kvip-varman.local',
        firmwareVersion: '1.0.0',
        apSsid: 'KVIP-VARMAN',
      };
    },
    async sendRouterCredentials(payload) {
      provisionedPayloads.push({
        ssid: payload.ssid,
        serverUrl: payload.serverUrl,
        pairingCode: payload.pairingCode,
      });
      return { ok: true };
    },
    async reconnectToWifi(ssid: string) {
      connectedSsid = ssid;
      reconnectedTo.push(ssid);
    },
  };
}

describe('MotorOps Backend DB & Hardware Readiness', () => {
  let tmpDir: string;
  let storePath: string;
  let store: StateStore;
  let baseUrl: string;
  let stopServer: () => Promise<void>;
  let mockWifi: ReturnType<typeof createMockWifiDriver>;
  let adminToken = '';
  let userToken = '';
  let systemId = '';

  before(async () => {
    process.env.SEED_ADMIN_PASSWORD = randomUUID();
    process.env.SEED_USER_PASSWORD = randomUUID();
    process.env.ADMIN_REGISTRATION_KEY = randomUUID();
    process.env.DEVELOPER_OPTIONS_PASSWORD = randomUUID();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motorops-test-'));
    storePath = path.join(tmpDir, 'store.json');
    const repo = new JsonMotorOpsRepository(storePath);
    store = new StateStore(repo, 15000);
    await store.init();

    mockWifi = createMockWifiDriver();
    const { server, stopTimers } = createMotorOpsServer(store, mockWifi, {
      otaDir: path.join(tmpDir, 'ota'),
      cloudQueueFile: path.join(tmpDir, 'cloud-queue.json'),
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
    stopServer = async () => {
      stopTimers();
      await store.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
  });

  after(async () => {
    await stopServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('computes ultrasonic tank fill percentage identically to calibration_code.ino', () => {
    assert.equal(calculateWaterLevelPercent(1.2, 0.3, 1.2), 0);
    assert.equal(calculateWaterLevelPercent(0.3, 0.3, 1.2), 100);
    assert.equal(calculateWaterLevelPercent(0.75, 0.3, 1.2), 50);
  });

  it('authenticates Admin & User accounts and enforces Admin-only mutations', async () => {
    const adminRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '12345678', password: process.env.SEED_ADMIN_PASSWORD, userTier: 'Admin' }),
    });
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as { token: string; user: { userTier: string } };
    assert.equal(adminBody.user.userTier, 'Admin');
    adminToken = adminBody.token;

    const userRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '12345678', password: process.env.SEED_USER_PASSWORD, userTier: 'User' }),
    });
    assert.equal(userRes.status, 200);
    const userBody = (await userRes.json()) as { token: string; user: { userTier: string } };
    assert.equal(userBody.user.userTier, 'User');
    userToken = userBody.token;

    // Normal user cannot create blocks or alter hardware protection limits
    const forbiddenBlock = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ name: 'Unauthorized Block' }),
    });
    assert.equal(forbiddenBlock.status, 403);

    // Profile changes must preserve login.
    const profRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ displayName: 'Custom Admin Name' }),
    });
    assert.equal(profRes.status, 200);
    const profBody = (await profRes.json()) as { user: { username: string; operatorId: string } };
    assert.equal(profBody.user.username, '12345678');
    assert.equal(profBody.user.operatorId, 'Custom Admin Name');

    const reLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '12345678', password: process.env.SEED_ADMIN_PASSWORD, userTier: 'Admin' }),
    });
    assert.equal(reLoginRes.status, 200);
  });

  it('creates a block, adds a house, updates protection limits, and drains ESP32 commands', async () => {
    const createRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Block A' }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { system: { systemId: string } };
    systemId = created.system.systemId;

    const addHouseRes = await fetch(`${baseUrl}/api/systems/${systemId}/houses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ houseName: 'House 1', unitLabel: 'H-101', shortWindowLimitLiters: 100 }),
    });
    assert.equal(addHouseRes.status, 201);

    const protRes = await fetch(`${baseUrl}/api/systems/${systemId}/protection`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ voltageUpper: 245, voltageLower: 185, currentUpper: 12 }),
    });
    assert.equal(protRes.status, 200);

    const cfgRes = await fetch(`${baseUrl}/api/systems/${systemId}/esp-config`);
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as {
      protection: { voltageUpper: number };
      wlcRelays: boolean[];
    };
    assert.equal(cfg.protection.voltageUpper, 245);
    assert.deepEqual(cfg.wlcRelays, [true, true, true]);
  });

  it('ingests ultrasonic, 3-relay, houseFlow & protection trip packets from hardware', async () => {
    // 1) Normal reading with 75cm ultrasonic level (50% between 0.3m & 1.2m) and house flow exceeding 100L window
    const normalRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'CTRL-BLO-01',
        voltageV: 231.5,
        currentA: 6.4,
        ultrasonicDistanceCm: 75,
        motor1On: true,
        motor2On: false,
        motor3On: false,
        rtcOk: true,
        eepromSaved: true,
        houseFlows: [{ unitLabel: 'H-101', flowRateLpm: 12.5, deltaLiters: 115 }],
      }),
    });
    assert.equal(normalRes.status, 200);
    const normalBody = (await normalRes.json()) as { pendingCommands: unknown[] };
    assert.ok(Array.isArray(normalBody.pendingCommands));

    const wsRes = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const ws = (await wsRes.json()) as {
      scadaSystems: Record<
        string,
        {
          destinationTank: {
            levelPercent: number;
            floorUsers: Array<{ assignedLimitLiters: number | null }>;
          };
          hardware?: { status: string; motorRelays: { motor1On: boolean } };
        }
      >;
      reports: Array<{ type: string }>;
    };
    const sys = ws.scadaSystems[systemId];
    assert.equal(sys.destinationTank.levelPercent, 50);
    assert.equal(sys.hardware?.status, 'NORMAL');
    assert.equal(sys.hardware?.motorRelays.motor1On, true);
    assert.ok(sys.destinationTank.floorUsers[0].assignedLimitLiters !== null);
    assert.ok(ws.reports.some((r) => r.type === 'Excess Usage Notice'));

    // 2) Over-voltage trip (> 245V configured above) should emit HARDWARE_PROTECTION_TRIP alarm
    const tripRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'CTRL-BLO-01',
        voltageV: 258,
        currentA: 6.1,
      }),
    });
    assert.equal(tripRes.status, 200);

    const alarmsRes = await fetch(`${baseUrl}/api/alarms`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const alarmsBody = (await alarmsRes.json()) as { alarms: Array<{ category?: string }> };
    assert.ok(alarmsBody.alarms.some((a) => a.category === 'HARDWARE_PROTECTION_TRIP'));

    // 3) Telemetry query endpoint & notification read-all work
    const telRes = await fetch(`${baseUrl}/api/systems/${systemId}/telemetry?limit=10`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(telRes.status, 200);
    const telBody = (await telRes.json()) as { points: unknown[] };
    assert.equal(telBody.points.length, 2);

    const readAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(readAllRes.status, 200);

    // 4) Flush and verify data survives restart from JsonMotorOpsRepository
    await store.flush();
    const repo2 = new JsonMotorOpsRepository(storePath);
    const store2 = new StateStore(repo2);
    await store2.init();
    assert.ok(store2.db.scadaSystems[systemId]);
    assert.equal(store2.db.scadaSystems[systemId].hardware?.status, 'TRIP');
    await store2.close();
  });

  it('isolates block activity logs and enforces private house water & ESP pairing controls', async () => {
    // Admin creates Block B and toggles Block B pump ON + adds House 2 to Block A
    const blockBRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Block B' }),
    });
    assert.equal(blockBRes.status, 201);
    const blockB = (await blockBRes.json()) as { system: { systemId: string } };
    const blockBId = blockB.system.systemId;

    await fetch(`${baseUrl}/api/systems/${blockBId}/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ state: 'RUNNING' }),
    });

    await fetch(`${baseUrl}/api/systems/${systemId}/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ state: 'RUNNING' }),
    });

    const addH2Res = await fetch(`${baseUrl}/api/systems/${systemId}/houses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ houseName: 'House 2', unitLabel: 'H-102' }),
    });
    const h2Body = (await addH2Res.json()) as {
      system: { destinationTank: { floorUsers: Array<{ id: string; userName: string }> } };
    };
    const house1Id = h2Body.system.destinationTank.floorUsers[0].id;
    const house2Id = h2Body.system.destinationTank.floorUsers[1].id;

    // Bind resident to Block A · House 1
    const assignRes = await fetch(`${baseUrl}/api/auth/assignment`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ systemId, houseId: house1Id }),
    });
    assert.equal(assignRes.status, 200);

    // Resident sees Block A motor activity & water limits, NOT Block B
    const resWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    const ws = (await resWs.json()) as {
      scadaSystems: Record<string, unknown>;
      activities: Array<{ systemId?: string; target: string }>;
    };
    assert.ok(ws.scadaSystems[systemId]);
    assert.equal(ws.scadaSystems[blockBId], undefined);
    assert.ok(ws.activities.some((a) => a.systemId === systemId));
    assert.equal(ws.activities.some((a) => a.systemId === blockBId), false);

    // Register resident2 in Block A · House 2
    const reg2Res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'resident2',
        password: 'user123',
        userTier: 'User',
        assignedSystemId: systemId,
        assignedHouseId: house2Id,
      }),
    });
    assert.equal(reg2Res.status, 201);
    const { token: user2Token } = (await reg2Res.json()) as { token: string };

    // Resident1 cannot toggle House 2's private water supply (403)
    const forbiddenWater = await fetch(`${baseUrl}/api/systems/${systemId}/houses/${house2Id}/toggle-supply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ drawingWater: true }),
    });
    assert.equal(forbiddenWater.status, 403);

    // Resident2 CAN toggle their own House 2 water supply (200)
    const ownWater = await fetch(`${baseUrl}/api/systems/${systemId}/houses/${house2Id}/toggle-supply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user2Token}` },
      body: JSON.stringify({ drawingWater: true }),
    });
    assert.equal(ownWater.status, 200);

    // ESP announces pairing code -> Resident1 scans & pairs -> Resident2 cannot see or claim it
    const annRes = await fetch(`${baseUrl}/api/hardware/announce`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'ESP-1122', pairingCode: 'GSV-48A2', ipAddress: '192.168.1.45' }),
    });
    assert.equal(annRes.status, 201);

    const disc1 = await fetch(`${baseUrl}/api/hardware/discovered`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    const disc1Body = (await disc1.json()) as { devices: Array<{ pairingCode: string }> };
    assert.ok(disc1Body.devices.some((d) => d.pairingCode === 'GSV-48A2'));

    const pair1 = await fetch(`${baseUrl}/api/hardware/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ pairingCode: 'GSV-48A2' }),
    });
    assert.equal(pair1.status, 200);

    const disc2 = await fetch(`${baseUrl}/api/hardware/discovered`, {
      headers: { Authorization: `Bearer ${user2Token}` },
    });
    const disc2Body = (await disc2.json()) as { devices: Array<{ pairingCode: string }> };
    assert.equal(disc2Body.devices.some((d) => d.pairingCode === 'GSV-48A2'), false);

    const hijack = await fetch(`${baseUrl}/api/hardware/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user2Token}` },
      body: JSON.stringify({ pairingCode: 'GSV-48A2' }),
    });
    assert.equal(hijack.status, 403);
  });

  it('filters nearby Wi-Fi devices strictly to KVIP controllers & supports SoftAP provisioning', async () => {
    const scanRes = await fetch(`${baseUrl}/api/hardware/wifi-scan`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(scanRes.status, 200);
    const scanBody = (await scanRes.json()) as {
      apPrefix: string;
      apDevices: Array<{ ssid: string; pairingCode: string }>;
      wifiStatus: { connectedSsid?: string };
    };
    assert.equal(scanBody.apPrefix, 'KVIP');
    assert.equal(scanBody.apDevices.length, 1);
    assert.equal(scanBody.apDevices[0].ssid, 'KVIP-VARMAN');
    assert.equal(scanBody.wifiStatus.connectedSsid, 'GSV_Electrical_Enterprises');

    // Verify KVIP keyword filter allows KVIP01_VARMA & KVIP-VARMAN while rejecting non-KVIP networks
    const strictOnly = parseNetshNetworks(
      'SSID 1 : Neighbor-Router\n  Signal : 70%\nSSID 2 : KVIP01_VARMA\n  Signal : 94%\nSSID 3 : KVIP-VARMAN\n  Signal : 88%\n',
      true
    );
    assert.equal(strictOnly.length, 2);
    assert.equal(strictOnly[0].ssid, 'KVIP01_VARMA');
    assert.equal(strictOnly[1].ssid, 'KVIP-VARMAN');

    // Pair with KVIP-VARMAN SoftAP
    const pairRes = await fetch(`${baseUrl}/api/hardware/wifi-pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ ssid: 'KVIP-VARMAN' }),
    });
    assert.equal(pairRes.status, 200);
    const pairBody = (await pairRes.json()) as {
      apSsid: string;
      previousSsid?: string;
      device: { pairingCode: string };
    };
    assert.equal(pairBody.apSsid, 'KVIP-VARMAN');
    assert.equal(pairBody.previousSsid, 'GSV_Electrical_Enterprises');
    assert.equal(pairBody.device.pairingCode, 'GSV-NODE');

    // Feed router Wi-Fi credentials into ESP8266 and verify laptop reconnects
    const provRes = await fetch(`${baseUrl}/api/hardware/provision-ap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        routerSsid: 'GSV_Electrical_Enterprises',
        routerPassword: 'secret-wifi-password',
      }),
    });
    assert.equal(provRes.status, 200);
    const provBody = (await provRes.json()) as { reconnectedSsid: string; serverUrl: string };
    assert.equal(provBody.reconnectedSsid, 'GSV_Electrical_Enterprises');
    assert.equal(mockWifi.provisionedPayloads[0].ssid, 'GSV_Electrical_Enterprises');
    assert.equal(mockWifi.provisionedPayloads[0].pairingCode, 'GSV-NODE');
    assert.equal(mockWifi.reconnectedTo.at(-1), 'GSV_Electrical_Enterprises');

    // Choose paired ESP by pairingCode/MAC and assign pin functions
    const pinsRes = await fetch(`${baseUrl}/api/hardware/devices/GSV-NODE/pins`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        pinAssignments: [
          { pin: 'D5 (GPIO14)', role: 'MOTOR_1_RELAY', label: 'Primary Pump Relay' },
          { pin: 'D6 (GPIO12)', role: 'HOUSE_SUPPLY_VALVE', label: 'House Outlet Valve' },
        ],
      }),
    });
    assert.equal(pinsRes.status, 200);
    const pinsBody = (await pinsRes.json()) as {
      device: { macAddress?: string; mdnsHost?: string; pinAssignments?: Array<{ pin: string; role: string }> };
    };
    assert.equal(pinsBody.device.macAddress, '5C:CF:7F:12:4F:9A');
    assert.equal(pinsBody.device.mdnsHost, 'kvip-varman.local');
    assert.equal(pinsBody.device.pinAssignments?.length, 2);

    // Owner/Admin can delete a controller cleanly via DELETE /api/hardware/devices/:pairingCode
    const delRes = await fetch(`${baseUrl}/api/hardware/devices/GSV-NODE`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(delRes.status, 200);
    const delResAgain = await fetch(`${baseUrl}/api/hardware/devices/GSV-NODE`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(delResAgain.status, 404);
  });

  it('supports esp32_firmware_v4 /api/device, /save_net, and forced /reboot?force=1 reset flow', async () => {
    const requests: Array<{ method: string; url: string; body: string }> = [];
    const mockFirmware = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const url = req.url ?? '/';
        const method = req.method ?? 'GET';
        requests.push({ method, url, body });

        if (method === 'GET' && url === '/api/device') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              device_id: 'GSV-RFID-01',
              device_name: 'VARMA RFID SYSTEM',
              mac_address: 'AA:BB:CC:DD:EE:FF',
              firmware_version: '4.0.0',
              wifi_ssid: '',
              ip_address: '192.168.4.1',
            })
          );
          return;
        }

        if (method === 'POST' && url === '/save_net') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'saved', message: 'WiFi Credentials Saved' }));
          return;
        }

        if (url === '/reboot?force=1') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'rebooting' }));
          return;
        }

        if (url === '/reboot') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'suppressed', reason: 'ONLINE_MAINTAINED' }));
          return;
        }

        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
      });
    });

    await new Promise<void>((resolve) => mockFirmware.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = mockFirmware.address();
      assert.ok(addr && typeof addr === 'object');
      const gatewayUrl = `http://127.0.0.1:${addr.port}`;
      const driver = new WindowsWifiDriver();

      const info = await driver.fetchApInfo(gatewayUrl, 1);
      assert.equal(info.deviceId, 'GSV-RFID-01');
      assert.equal(info.protocol, 'varma_v4');
      assert.equal(info.macAddress, 'AA:BB:CC:DD:EE:FF');

      const result = await driver.sendRouterCredentials(
        {
          ssid: 'HomeRouter',
          password: 'router-secret-password',
          serverUrl: 'http://192.168.1.50:4000',
          scope: 'HOUSE',
          pairingCode: '123456',
        },
        gatewayUrl
      );
      assert.equal(result.ok, true);

      const saveNetReq = requests.find((entry) => entry.method === 'POST' && entry.url === '/save_net');
      assert.ok(saveNetReq);
      const parsedSave = JSON.parse(saveNetReq.body) as { ssid?: string; pass?: string; password?: string };
      assert.equal(parsedSave.ssid, 'HomeRouter');
      assert.equal(parsedSave.pass, 'router-secret-password');
      assert.equal(parsedSave.password, 'router-secret-password');

      const rebootForcedReq = requests.find((entry) => entry.url === '/reboot?force=1');
      assert.ok(rebootForcedReq);
    } finally {
      await new Promise<void>((resolve, reject) => mockFirmware.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('gates Developer Options behind Admin session + password and applies section, module, pin, and timing rules', async () => {
    // Non-admin user cannot unlock Developer Options even with the password
    const userUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    assert.equal(userUnlock.status, 403);

    // Wrong password returns 401
    const badUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badUnlock.status, 401);

    // Password-only Developer Options unlock works for Admin session
    const okUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    assert.equal(okUnlock.status, 200);
    const { modToken } = (await okUnlock.json()) as { modToken: string };
    assert.ok(modToken);

    // Mod endpoints reject requests without X-Mod-Token
    const lockedState = await fetch(`${baseUrl}/api/mod/state`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(lockedState.status, 403);

    // Toggle Hide Options & Disable Sections even from a Normal User session holding a valid Admin X-Mod-Token
    const cfgRes = await fetch(`${baseUrl}/api/mod/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        disabledSections: { reports: true, analytics: true },
        hiddenOptions: { configureToolbar: true },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgBody = (await cfgRes.json()) as {
      modConfig: { disabledSections: { reports: boolean }; hiddenOptions: { configureToolbar: boolean } };
    };
    assert.equal(cfgBody.modConfig.disabledSections.reports, true);
    assert.equal(cfgBody.modConfig.hiddenOptions.configureToolbar, true);

    // Register & disable an ESP module linked to systemId, then verify pump start is blocked
    const modUpsert = await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: 'MOD-ESP-99',
        name: 'ESP32-TEST-MOD',
        boardType: 'ESP32',
        enabled: false,
        systemId,
        ipAddress: '192.168.1.99',
      }),
    });
    assert.equal(modUpsert.status, 200);

    const blockedPump = await fetch(`${baseUrl}/api/systems/${systemId}/pump`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ state: 'RUNNING' }),
    });
    assert.equal(blockedPump.status, 409);

    // Assign GPIO pin via Mod & verify esp-config reflects module + pin assignments
    const pinSave = await fetch(`${baseUrl}/api/mod/devices/MOD-ESP-99/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        pinAssignments: [{ pin: 'GPIO25', role: 'MOTOR_1_RELAY', enabled: true, activeLow: true }],
      }),
    });
    assert.equal(pinSave.status, 200);

    const espCfgRes = await fetch(`${baseUrl}/api/systems/${systemId}/esp-config`);
    assert.equal(espCfgRes.status, 200);
    const espCfg = (await espCfgRes.json()) as {
      moduleEnabled: boolean;
      pinAssignments: Array<{ pin: string; role: string; activeLow?: boolean }>;
    };
    assert.equal(espCfg.moduleEnabled, false);
    assert.equal(espCfg.pinAssignments[0]?.pin, 'GPIO25');
    assert.equal(espCfg.pinAssignments[0]?.activeLow, true);

    // Invalid WLC / Voltage ranges rejected cleanly with 400
    const badAuto = await fetch(`${baseUrl}/api/systems/${systemId}/auto-control`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ destLowStartPct: 90, destHighStopPct: 50 }),
    });
    assert.equal(badAuto.status, 400);

    const badProt = await fetch(`${baseUrl}/api/systems/${systemId}/protection`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ voltageLower: 260, voltageUpper: 220 }),
    });
    assert.equal(badProt.status, 400);
  });

  it('exposes Universal Board HAL, DB status, and OTA capabilities/deploy guards in Node backend', async () => {
    const boardsRes = await fetch(`${baseUrl}/api/hal/boards`);
    assert.equal(boardsRes.status, 200);
    const boardsBody = (await boardsRes.json()) as { boards: Array<{ boardId: string; nativeOtaSupported: boolean }> };
    const ids = new Set(boardsBody.boards.map((b) => b.boardId));
    assert.ok(ids.has('ESP32'));
    assert.ok(ids.has('ESP8266'));
    assert.ok(ids.has('ARDUINO_UNO'));
    assert.ok(ids.has('ARDUINO_MEGA'));
    assert.ok(ids.has('ARDUINO_NANO'));

    const unoCap = await fetch(`${baseUrl}/api/ota/capabilities/ARDUINO_UNO`);
    assert.equal(unoCap.status, 200);
    const unoBody = (await unoCap.json()) as { nativeOtaSupported: boolean; requiresExternalModule: boolean };
    assert.equal(unoBody.nativeOtaSupported, false);
    assert.equal(unoBody.requiresExternalModule, true);

    const dbRes = await fetch(`${baseUrl}/api/db/status`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dbRes.status, 200);
    const dbBody = (await dbRes.json()) as { primaryProvider: string; adapters: unknown[] };
    assert.equal(dbBody.primaryProvider, 'local');
    assert.ok(Array.isArray(dbBody.adapters));

    const payload = Buffer.from('ESP32_FIRMWARE_BIN_DATA');
    const relRes = await fetch(`${baseUrl}/api/ota/releases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        boardType: 'ESP32',
        version: '3.0.1',
        filename: 'esp32_v301.bin',
        binaryBase64: payload.toString('base64'),
      }),
    });
    assert.equal(relRes.status, 201);
    const relBody = (await relRes.json()) as { release: { releaseId: string } };

    const depRes = await fetch(`${baseUrl}/api/ota/devices/MOD-ESP-99/deploy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ releaseId: relBody.release.releaseId, boardType: 'ESP32' }),
    });
    assert.equal(depRes.status, 200);
    const depBody = (await depRes.json()) as { job: { jobId: string; status: string } };
    assert.equal(depBody.job.status, 'QUEUED');

    const dlRes = await fetch(`${baseUrl}/api/ota/download/${relBody.release.releaseId}`);
    assert.equal(dlRes.status, 200);
    assert.equal(Buffer.from(await dlRes.arrayBuffer()).toString('utf8'), 'ESP32_FIRMWARE_BIN_DATA');
  });

  it('adds, toggles, syncs, and removes custom tank valves & flow lines from Admin Mod', async () => {
    const unlockRes = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    assert.equal(unlockRes.status, 200);
    const { modToken } = (await unlockRes.json()) as { modToken: string };

    await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: 'MOD-ESP-99',
        name: 'ESP32-TEST-MOD',
        boardType: 'ESP32',
        enabled: true,
        systemId,
      }),
    });

    const addValveRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/valves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        label: 'Borewell Fill',
        kind: 'VALVE_AND_FLOW',
        placement: 'SOURCE_INLET',
        flowRateLpm: 22.5,
        state: 'OPEN',
        pin: 'GPIO18',
      }),
    });
    assert.equal(addValveRes.status, 200);
    const added = (await addValveRes.json()) as {
      item: { id: string; tag: string; state: string };
      system: { customValves: Array<{ id: string }> };
    };
    assert.equal(added.system.customValves.length, 1);

    const toggleRes = await fetch(
      `${baseUrl}/api/systems/${systemId}/custom-valves/${added.item.id}/state`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ state: 'BLOCKED' }),
      }
    );
    assert.equal(toggleRes.status, 200);
    const toggled = (await toggleRes.json()) as { item: { state: string } };
    assert.equal(toggled.item.state, 'BLOCKED');

    const espCfgRes = await fetch(`${baseUrl}/api/systems/${systemId}/esp-config`);
    assert.equal(espCfgRes.status, 200);
    const espCfg = (await espCfgRes.json()) as {
      customValves: Array<{ id: string; state: string; pin?: string }>;
    };
    assert.equal(espCfg.customValves[0]?.id, added.item.id);
    assert.equal(espCfg.customValves[0]?.state, 'BLOCKED');
    assert.equal(espCfg.customValves[0]?.pin, 'GPIO18');

    const delRes = await fetch(
      `${baseUrl}/api/mod/systems/${systemId}/valves/${added.item.id}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Mod-Token': modToken,
        },
      }
    );
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as { system: { customValves: unknown[] } };
    assert.equal(delBody.system.customValves.length, 0);
  });

  it('controls built-in and custom ESP PLC input/output channels inside the app', async () => {
    const addIoRes = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        label: 'Aux Boost Relay',
        direction: 'OUTPUT',
        pin: 'GPIO21',
        active: false,
      }),
    });
    assert.equal(addIoRes.status, 201);
    const addedIo = (await addIoRes.json()) as {
      channel: { id: string; tag: string; pin: string; active: boolean };
    };
    assert.equal(addedIo.channel.pin, 'GPIO21');

    // Toggle built-in Motor 1 Relay output ON
    const motorOutRes = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io/PLC-OUT-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(motorOutRes.status, 200);
    const motorBody = (await motorOutRes.json()) as {
      system: { pumpState: string; hardware?: { motorRelays: { motor1On: boolean } } };
    };
    assert.equal(motorBody.system.pumpState, 'RUNNING');
    assert.equal(motorBody.system.hardware?.motorRelays.motor1On, true);

    // Toggle Suction Valve Output OFF
    const valveOutRes = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io/PLC-OUT-4`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(valveOutRes.status, 200);
    const valveBody = (await valveOutRes.json()) as { system: { suctionValveState: string } };
    assert.equal(valveBody.system.suctionValveState, 'BLOCKED');

    // Force Float Low Input HIGH -> trips/stops pump cleanly
    const inRes = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io/PLC-IN-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ active: true, overrideMode: 'FORCED' }),
    });
    assert.equal(inRes.status, 200);
    const inBody = (await inRes.json()) as {
      system: { pumpState: string };
      channel: { overrideMode?: string; active: boolean };
    };
    assert.equal(inBody.channel.overrideMode, 'FORCED');
    assert.equal(inBody.channel.active, true);
    assert.equal(inBody.system.pumpState, 'STOPPED');

    // Delete custom PLC channel cleanly
    const delIoRes = await fetch(
      `${baseUrl}/api/systems/${systemId}/plc-io/${addedIo.channel.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userToken}` },
      }
    );
    assert.equal(delIoRes.status, 200);
  });

  it('creates 1-tank and 3-tank blocks with user-defined tank names & custom valves', async () => {
    const oneRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Single Block',
        tankCount: 1,
        destName: 'Main Cistern',
        destCapacityLiters: 18000,
        initialCustomValves: [
          { label: 'Rain Fill', placement: 'ROOF_INLET', flowRateLpm: 14 },
        ],
      }),
    });
    assert.equal(oneRes.status, 201);
    const oneBody = (await oneRes.json()) as {
      system: {
        systemId: string;
        tankCount: number;
        reserveTank?: unknown;
        destinationTank: { name: string };
        customValves: Array<{ label: string }>;
      };
    };
    assert.equal(oneBody.system.tankCount, 1);
    assert.equal(oneBody.system.reserveTank, undefined);
    assert.equal(oneBody.system.destinationTank.name, 'Main Cistern');
    assert.equal(oneBody.system.customValves[0]?.label, 'Rain Fill');

    const threeRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Triple Block',
        tankCount: 3,
        sourceName: 'Borewell Buffer',
        reserveName: 'Filter Tank',
        destName: 'East Storage',
        sourceCapacityLiters: 25000,
        reserveCapacityLiters: 15000,
        destCapacityLiters: 20000,
        initialCustomValves: [
          { label: 'Reserve Mix', placement: 'RESERVE_INLET', flowRateLpm: 20 },
        ],
      }),
    });
    assert.equal(threeRes.status, 201);
    const threeBody = (await threeRes.json()) as {
      system: {
        systemId: string;
        tankCount: number;
        sourceTank: { name: string };
        reserveTank?: { name: string; capacityLiters: number };
        destinationTank: { name: string };
        customValves: Array<{ placement: string }>;
      };
    };
    assert.equal(threeBody.system.tankCount, 3);
    assert.equal(threeBody.system.sourceTank.name, 'Borewell Buffer');
    assert.equal(threeBody.system.reserveTank?.name, 'Filter Tank');
    assert.equal(threeBody.system.reserveTank?.capacityLiters, 15000);
    assert.equal(threeBody.system.destinationTank.name, 'East Storage');
    assert.equal(threeBody.system.customValves[0]?.placement, 'RESERVE_INLET');

    // Verify 9 tankModel validation & single-valve pump gating (ONE_VALVE_FILL)
    const model1Res = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Single Valve Model',
        tankCount: 1,
        tankModel: 'FILL_WITH_BYPASS',
        destName: 'Cistern',
      }),
    });
    assert.equal(model1Res.status, 201);
    const model1Body = (await model1Res.json()) as {
      system: { systemId: string; tankModel?: string; suctionValveState: string };
    };
    assert.equal(model1Body.system.tankModel, 'FILL_WITH_BYPASS');

    // Invalid model for tankCount=3 should normalize safely to default TRIPLE_CASCADE
    const splitRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Split Header Block',
        tankCount: 3,
        tankModel: 'TRIPLE_DIRECT_SPLIT',
      }),
    });
    assert.equal(splitRes.status, 201);
    const splitBody = (await splitRes.json()) as { system: { tankModel?: string } };
    assert.equal(splitBody.system.tankModel, 'TRIPLE_DIRECT_SPLIT');

    // In FILL_WITH_BYPASS, closing VLV-102 (bypass / discharge role) must NOT block pump run
    const closeBypassRes = await fetch(
      `${baseUrl}/api/systems/${model1Body.system.systemId}/valves`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ valveRole: 'discharge', state: 'BLOCKED' }),
      }
    );
    assert.equal(closeBypassRes.status, 200);
    const runPumpRes = await fetch(
      `${baseUrl}/api/systems/${model1Body.system.systemId}/pump`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ state: 'RUNNING' }),
      }
    );
    assert.equal(runPumpRes.status, 200);
    const runPumpBody = (await runPumpRes.json()) as { system: { irlRelayState: string } };
    assert.equal(runPumpBody.system.irlRelayState, 'ON');
  });

  it('validates, authorizes, persists, and confirms GPIO input/output assignments across telemetry and restart', async () => {
    const okUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    assert.equal(okUnlock.status, 200);
    const { modToken } = (await okUnlock.json()) as { modToken: string };
    assert.ok(modToken);

    const devCode = 'MOD-GPIO-1';
    // Register an ESP32 module linked to systemId
    const modReg = await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: devCode,
        name: 'GPIO Test ESP32',
        boardType: 'ESP32',
        enabled: true,
        systemId,
      }),
    });
    assert.equal(modReg.status, 200);

    // 1) Unauthorized user cannot modify Service Personnel or BLOCK controller GPIO assignments
    const unauthModPins = await fetch(`${baseUrl}/api/mod/devices/${devCode}/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ pinAssignments: [] }),
    });
    assert.ok(unauthModPins.status === 401 || unauthModPins.status === 403);

    const unauthBlockPins = await fetch(`${baseUrl}/api/hardware/devices/${devCode}/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ pinAssignments: [] }),
    });
    assert.equal(unauthBlockPins.status, 403);

    // 2) Reject invalid pin-direction combinations (ESP32 GPIO34 input-only as OUTPUT)
    const inputOnlyOut = await fetch(`${baseUrl}/api/mod/devices/${devCode}/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        pinAssignments: [
          { pin: 'GPIO34', direction: 'OUTPUT', role: 'CUSTOM_OUTPUT', label: 'Bad Output' },
        ],
      }),
    });
    assert.equal(inputOnlyOut.status, 400);

    // 3) Reject duplicate pin aliases on the same device
    const dupPin = await fetch(`${baseUrl}/api/mod/devices/${devCode}/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        pinAssignments: [
          { pin: 'GPIO14', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Relay 1' },
          { pin: 'GPIO14 (D5)', direction: 'OUTPUT', role: 'CUSTOM_OUTPUT', label: 'Dup Relay' },
        ],
      }),
    });
    assert.equal(dupPin.status, 400);

    // 4) Reject reserved UART/Flash pins & wrong board pins via /api/systems/:id/plc-io too
    const badPlcIo = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        label: 'Flash Clock Conflict',
        direction: 'OUTPUT',
        pin: 'GPIO6',
      }),
    });
    assert.equal(badPlcIo.status, 400);

    // 5) Save valid digital input & digital output assignments as Admin
    const validSave = await fetch(`${baseUrl}/api/mod/devices/${devCode}/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        pinAssignments: [
          {
            pin: 'GPIO35',
            direction: 'INPUT',
            role: 'CUSTOM_INPUT',
            label: 'Aux Dry Switch',
            tag: 'DI-09',
            enabled: true,
          },
          {
            pin: 'GPIO22',
            direction: 'OUTPUT',
            role: 'CUSTOM_OUTPUT',
            label: 'Dosing Pump',
            tag: 'DO-09',
            enabled: true,
          },
        ],
      }),
    });
    assert.equal(validSave.status, 200);
    const validBody = (await validSave.json()) as {
      system?: {
        plcChannels?: Array<{
          id: string;
          tag: string;
          pin: string;
          direction: string;
          syncStatus?: string;
          reportedActive?: boolean;
        }>;
      };
    };
    const inCh = validBody.system?.plcChannels?.find((c) => c.tag === 'DI-09');
    const outCh = validBody.system?.plcChannels?.find((c) => c.tag === 'DO-09');
    assert.ok(inCh && outCh, 'Assigned pins must sync to system plcChannels');
    assert.equal(inCh.pin, 'GPIO35');
    assert.equal(outCh.pin, 'GPIO22');

    // 6) Command DO-09 ON before hardware confirms -> must NOT be marked CONFIRMED
    const cmdOut = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io/${outCh.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(cmdOut.status, 200);
    const cmdOutBody = (await cmdOut.json()) as {
      channel: { active: boolean; reportedActive?: boolean; syncStatus?: string };
    };
    assert.equal(cmdOutBody.channel.active, true);
    assert.notEqual(cmdOutBody.channel.syncStatus, 'CONFIRMED');
    assert.equal(cmdOutBody.channel.reportedActive, undefined);

    // 7) Hardware telemetry confirms DO-09 and reports DI-09 HIGH -> both CONFIRMED
    const telRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'GPIO Test ESP32',
        boardType: 'ESP32',
        supportsGpioIo: true,
        gpioProtocolVersion: 1,
        voltageV: 230,
        currentA: 4.5,
        gpioInputs: { GPIO35: true },
        gpioOutputs: { GPIO22: true },
      }),
    });
    assert.equal(telRes.status, 200);
    const telBody = (await telRes.json()) as {
      configBundle: {
        plcChannels: Array<{ tag: string; active: boolean; reportedActive?: boolean; syncStatus?: string }>;
      };
    };
    const telIn = telBody.configBundle.plcChannels.find((c) => c.tag === 'DI-09');
    const telOut = telBody.configBundle.plcChannels.find((c) => c.tag === 'DO-09');
    assert.equal(telIn?.active, true);
    assert.equal(telIn?.reportedActive, true);
    assert.equal(telIn?.syncStatus, 'CONFIRMED');
    assert.equal(telOut?.reportedActive, true);
    assert.equal(telOut?.syncStatus, 'CONFIRMED');

    // 8) Force DI-09 LOW -> stays FORCED even when telemetry still reports HIGH
    const forceRes = await fetch(`${baseUrl}/api/systems/${systemId}/plc-io/${inCh.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ active: false, overrideMode: 'FORCED' }),
    });
    assert.equal(forceRes.status, 200);
    const tel2Res = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'GPIO Test ESP32',
        supportsGpioIo: true,
        voltageV: 230,
        currentA: 4.5,
        gpioInputs: { GPIO35: true },
        gpioOutputs: { GPIO22: true },
      }),
    });
    assert.equal(tel2Res.status, 200);
    const tel2Body = (await tel2Res.json()) as {
      configBundle: {
        plcChannels: Array<{ tag: string; active: boolean; reportedActive?: boolean; overrideMode?: string }>;
      };
    };
    const tel2In = tel2Body.configBundle.plcChannels.find((c) => c.tag === 'DI-09');
    assert.equal(tel2In?.overrideMode, 'FORCED');
    assert.equal(tel2In?.active, false);
    assert.equal(tel2In?.reportedActive, true);

    // 9) Unsupported board pin rejected cleanly for Arduino UNO
    await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: 'MOD-UNO-1',
        name: 'UNO Bridge',
        boardType: 'ARDUINO_UNO',
        enabled: true,
      }),
    });
    const badUno = await fetch(`${baseUrl}/api/mod/devices/MOD-UNO-1/pins`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        pinAssignments: [{ pin: 'GPIO32', direction: 'INPUT', role: 'CUSTOM_INPUT', label: 'Invalid' }],
      }),
    });
    assert.equal(badUno.status, 400);

    // 10) Flush and reload StateStore to prove persistence across server restart
    await store.flush();
    const restartedStore = new StateStore(new JsonMotorOpsRepository(storePath));
    await restartedStore.init();
    const restoredDev = restartedStore.db.discoveredEsps?.find((d) => d.pairingCode === devCode);
    assert.ok(restoredDev?.pinAssignments?.some((p) => p.pin === 'GPIO35' && p.tag === 'DI-09'));
    assert.ok(restoredDev?.pinAssignments?.some((p) => p.pin === 'GPIO22' && p.tag === 'DO-09'));
    const restoredSys = restartedStore.db.scadaSystems[systemId];
    assert.ok(restoredSys?.plcChannels?.some((c) => c.tag === 'DO-09' && c.pin === 'GPIO22'));
  });

  it('connects and reassigns new and already-paired devices directly by IP, hostname, or pairing code', async () => {
    const modUnlockRes = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    assert.equal(modUnlockRes.status, 200);
    const { modToken } = (await modUnlockRes.json()) as { modToken: string };

    // Create a second block to verify reassigning an already-paired device
    const block2Res = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Direct Pair Block', tankCount: 1, tankModel: 'ONE_VALVE_FILL' }),
    });
    assert.equal(block2Res.status, 201);
    const { system: block2 } = (await block2Res.json()) as { system: { systemId: string } };

    // Pre-register a paired module in Service Personnel linked to original block
    await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: 'GSV-DIRECT-1',
        name: 'Direct Test Node',
        boardType: 'ESP32',
        systemId,
        enabled: true,
      }),
    });

    // Reject metadata SSRF IP cleanly
    const badIpRes = await fetch(`${baseUrl}/api/hardware/probe-connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ipOrHost: '169.254.169.254', systemId: block2.systemId, scope: 'BLOCK' }),
    });
    assert.equal(badIpRes.status, 400);

    // Connect/reassign already-paired module to block2 via pairingCode
    const reassignRes = await fetch(`${baseUrl}/api/hardware/probe-connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ pairingCode: 'GSV-DIRECT-1', systemId: block2.systemId, scope: 'BLOCK' }),
    });
    assert.equal(reassignRes.status, 200);
    const reassignBody = (await reassignRes.json()) as {
      ok: boolean;
      probed: boolean;
      device: { pairedSystemId?: string };
    };
    assert.equal(reassignBody.ok, true);
    assert.equal(reassignBody.probed, false);
    assert.equal(reassignBody.device.pairedSystemId, block2.systemId);
    assert.equal(store.getModConfig().espModules['GSV-DIRECT-1']?.systemId, block2.systemId);

    // Connect a new device by LAN IP using probe-connect
    const ipConnectRes = await fetch(`${baseUrl}/api/hardware/probe-connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ipOrHost: '192.168.1.145', systemId: block2.systemId, scope: 'BLOCK' }),
    });
    assert.equal(ipConnectRes.status, 200);
    const ipBody = (await ipConnectRes.json()) as {
      ok: boolean;
      probed: boolean;
      device: { ipAddress?: string; pairedSystemId?: string };
    };
    assert.equal(ipBody.ok, true);
    assert.equal(ipBody.probed, true);
    assert.equal(ipBody.device.ipAddress, '192.168.1.145');
    assert.equal(ipBody.device.pairedSystemId, block2.systemId);
  });

  it('persists Stage 7 autoControl parameters and ingests flow/dry-run/yielding/dual-probe telemetry', async () => {
    const autoRes = await fetch(`${baseUrl}/api/systems/${systemId}/auto-control`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        wlcSubMode: 'FLOW',
        operationMode: 'STARTER',
        normalSubMode: 'SEMI_TIMER',
        semiCountdownSec: 60,
        preM3DelaySec: 10,
        postM3DelaySec: 3,
        yieldingTimeMin: 40,
        dryRunDelaySec: 13,
        dualProbeEnabled: true,
      }),
    });
    assert.equal(autoRes.status, 200);

    const telRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'STAGE7-TEST-01',
        boardType: 'ESP32',
        voltageV: 229.5,
        currentA: 4.8,
        wlcSubMode: 'FLOW',
        operationMode: 'STARTER',
        normalSubMode: 'SEMI_TIMER',
        flowRateLpm: 14.2,
        totalFlowLiters: 215.4,
        dryRunTripped: false,
        yieldingActive: false,
        dualProbeOk: true,
        starterStage: 'RUNNING',
        rtcOk: true,
        motor1On: true,
        motor2On: true,
        motor3On: true,
      }),
    });
    assert.equal(telRes.status, 200);
    const telBody = (await telRes.json()) as {
      ok: boolean;
      configBundle: {
        wlcSubMode: string;
        operationMode: string;
        dryRunDelaySec: number;
        yieldingTimeMin: number;
        preM3DelaySec: number;
        postM3DelaySec: number;
      };
    };
    assert.equal(telBody.ok, true);
    assert.equal(telBody.configBundle.wlcSubMode, 'FLOW');
    assert.equal(telBody.configBundle.operationMode, 'STARTER');
    assert.equal(telBody.configBundle.dryRunDelaySec, 13);
    assert.equal(telBody.configBundle.yieldingTimeMin, 40);
    assert.equal(telBody.configBundle.preM3DelaySec, 10);
    assert.equal(telBody.configBundle.postM3DelaySec, 3);

    const storedSys = store.db.scadaSystems[systemId];
    assert.equal(storedSys.hardware?.flowRateLpm, 14.2);
    assert.equal(storedSys.hardware?.totalFlowLiters, 215.4);
    assert.equal(storedSys.hardware?.dualProbeOk, true);
    assert.equal(storedSys.hardware?.starterStage, 'RUNNING');
    assert.equal(storedSys.hardware?.rtcOk, true);
  });

  it('triggers global emergency shutdown stopping all pumps, valves, houses, relays, and queuing ESP E-STOP', async () => {
    // Ensure pump is running first
    await fetch(`${baseUrl}/api/systems/${systemId}/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'AUTO' }),
    });
    await fetch(`${baseUrl}/api/systems/${systemId}/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ state: 'RUNNING' }),
    });

    const estopRes = await fetch(`${baseUrl}/api/emergency-shutdown`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(estopRes.status, 200);
    const estopBody = (await estopRes.json()) as {
      ok: boolean;
      affectedSystems: number;
      scadaSystems: Record<string, {
        operatingMode: string;
        pumpState: string;
        suctionValveState: string;
        dischargeValveState: string;
        outletValveState: string;
        autoControl: { timingMode: string };
        hardware?: { motorRelays: { motor1On: boolean; motor2On: boolean; motor3On: boolean } };
      }>;
    };
    assert.equal(estopBody.ok, true);
    assert.ok(estopBody.affectedSystems >= 1);
    const sys = estopBody.scadaSystems[systemId];
    assert.equal(sys.operatingMode, 'MANUAL');
    assert.equal(sys.autoControl.timingMode, 'MANUAL');
    assert.equal(sys.pumpState, 'STOPPED');
    assert.equal(sys.suctionValveState, 'BLOCKED');
    assert.equal(sys.dischargeValveState, 'BLOCKED');
    assert.equal(sys.outletValveState, 'BLOCKED');
    assert.equal(sys.hardware?.motorRelays.motor1On, false);

    // Hardware telemetry poll receives EMERGENCY_SHUTDOWN pending command & stopped bundle
    const pollRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ systemId, deviceId: 'ESTOP-TEST', voltageV: 230, currentA: 0 }),
    });
    const pollBody = (await pollRes.json()) as {
      pendingCommands: Array<{ kind: string }>;
      configBundle: { pumpEnabled: boolean; suctionValve: string; timingMode: string };
    };
    assert.ok(pollBody.pendingCommands.some((c) => c.kind === 'EMERGENCY_SHUTDOWN'));
    assert.equal(pollBody.configBundle.pumpEnabled, false);
    assert.equal(pollBody.configBundle.suctionValve, 'BLOCKED');
    assert.equal(pollBody.configBundle.timingMode, 'MANUAL');
  });

  it('allows Admin & Mod Auth for Mode Switching, Flow Menu, LCD Display & Service Monitor while blocking unprivileged Users', async () => {
    // 1. Resident User without X-Mod-Token is blocked (403)
    const deniedRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ action: 'opMode', value: 'STARTER' }),
    });
    assert.equal(deniedRes.status, 403);

    // 2. Admin can call directly without X-Mod-Token from main Live Operations workspace
    const adminDirectRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'opMode', value: 'DUAL' }),
    });
    assert.equal(adminDirectRes.status, 200);

    // Unlock Mod
    const unlockRes = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ password: process.env.DEVELOPER_OPTIONS_PASSWORD }),
    });
    const { modToken } = (await unlockRes.json()) as { modToken: string };

    // 3. Mode Switching + Display Unit + LCD Toggle + Flow Reset + Serial Monitor cmd
    const opRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'opMode', value: 'STARTER' }),
    });
    assert.equal(opRes.status, 200);

    await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'toggleLcdPage' }),
    });

    const serialRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'serialCmd', cmd: 'i2c' }),
    });
    assert.equal(serialRes.status, 200);
    const serialBody = (await serialRes.json()) as {
      ok: boolean;
      system: {
        autoControl: { operationMode: string };
        hardware?: {
          lcdLine0?: string;
          lcdLine1?: string;
          lcdPage?: number;
          serviceLogs?: string[];
        };
      };
    };
    assert.equal(serialBody.ok, true);
    assert.equal(serialBody.system.autoControl.operationMode, 'STARTER');
    assert.equal(serialBody.system.hardware?.lcdPage, 1);
    assert.equal(serialBody.system.hardware?.lcdLine0?.length, 16);
    assert.equal(serialBody.system.hardware?.lcdLine1?.length, 16);
    assert.ok(serialBody.system.hardware?.serviceLogs?.some((l) => l.includes('I2C BUS')));

    // 3. Stage 7 nested mode hierarchy: Normal -> Timer Fully -> Cyclic -> Float & Ultrasonic
    await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'opMode', value: 'NORMAL' }),
    });
    const timerOnlyRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'normalSub', value: 'TIMER' }),
    });
    const timerOnlyBody = (await timerOnlyRes.json()) as {
      system: { autoControl: { timingMode: string; combineWlcWithTimers: boolean } };
    };
    assert.equal(timerOnlyBody.system.autoControl.combineWlcWithTimers, false);
    assert.equal(timerOnlyBody.system.autoControl.timingMode, 'CYCLIC');

    const timerFullyRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'normalSub', value: 'TIMER_FULLY' }),
    });
    const timerFullyBody = (await timerFullyRes.json()) as {
      system: { autoControl: { normalSubMode: string; timingMode: string; combineWlcWithTimers: boolean } };
    };
    assert.equal(timerFullyBody.system.autoControl.normalSubMode, 'TIMER_FULLY');
    assert.equal(timerFullyBody.system.autoControl.combineWlcWithTimers, true);
    assert.equal(timerFullyBody.system.autoControl.timingMode, 'CYCLIC');

    // 4. Main Menu Current / Voltage / Delays / Tank Depth % save via service-action
    const saveMenuRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        action: 'saveSettings',
        payload: {
          section: 'CURRENT',
          currentUpper: 18,
          currentLower: 1.5,
          voltageUpper: 255,
          voltageLower: 175,
          yieldingTimeMin: 45,
          ultraTankDepthIn: 72,
          ultraLowPct: 20,
          ultraHighPct: 88,
        },
      }),
    });
    assert.equal(saveMenuRes.status, 200);
    const saveMenuBody = (await saveMenuRes.json()) as {
      system: {
        autoControl: { yieldingTimeMin?: number; ultraTankDepthIn?: number; destLowStartPct: number };
        hardware?: { protection: { currentUpper: number; voltageLower: number } };
      };
    };
    assert.equal(saveMenuBody.system.hardware?.protection.currentUpper, 18);
    assert.equal(saveMenuBody.system.hardware?.protection.voltageLower, 175);
    assert.equal(saveMenuBody.system.autoControl.yieldingTimeMin, 45);
    assert.equal(saveMenuBody.system.autoControl.ultraTankDepthIn, 72);
    assert.equal(saveMenuBody.system.autoControl.destLowStartPct, 20);

    const ultraDepthRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'ultraMode', value: 'DEPTH_PCT' }),
    });
    assert.equal(ultraDepthRes.status, 200);
    const ultraDepthBody = (await ultraDepthRes.json()) as {
      system: { autoControl: { ultraMode?: string; wlcSubMode?: string } };
    };
    assert.equal(ultraDepthBody.system.autoControl.wlcSubMode, 'ULTRASONIC');
    assert.equal(ultraDepthBody.system.autoControl.ultraMode, 'DEPTH_PCT');

    // 5. Pair an ESP router binding and test both Factory Reset scopes
    const pairEspRes = await fetch(`${baseUrl}/api/mod/modules`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({
        moduleId: 'ESP-RST-01',
        name: 'Stage 7 Router Test Node',
        boardType: 'ESP32',
        systemId,
        ipAddress: '192.168.1.188',
      }),
    });
    assert.equal(pairEspRes.status, 200);

    // 5a. Operational Reset (KEEP_EEPROM) preserves EEPROM limits/depths & router binding
    const softResetRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'factoryReset', payload: { resetScope: 'KEEP_EEPROM' } }),
    });
    assert.equal(softResetRes.status, 200);
    const softResetBody = (await softResetRes.json()) as {
      system: {
        pumpState: string;
        autoControl: { ultraTankDepthIn?: number; yieldingTimeMin?: number };
        hardware?: { flowRateLpm?: number; protection: { currentUpper: number } };
      };
    };
    assert.equal(softResetBody.system.pumpState, 'STOPPED');
    assert.equal(softResetBody.system.hardware?.flowRateLpm, 0);
    assert.equal(softResetBody.system.hardware?.protection.currentUpper, 18);
    assert.equal(softResetBody.system.autoControl.ultraTankDepthIn, 72);
    assert.equal(softResetBody.system.autoControl.yieldingTimeMin, 45);

    const modAfterSoft = (await (
      await fetch(`${baseUrl}/api/mod/state`, {
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Mod-Token': modToken },
      })
    ).json()) as {
      discoveredEsps: Array<{ pairedSystemId?: string }>;
      modConfig: { espModules: Record<string, { systemId?: string }> };
    };
    assert.ok(modAfterSoft.modConfig.espModules['ESP-RST-01']);

    // 5b. Complete Reset (FULL_WIPE) restores Stage 7 defaults & clears saved router/ESP bindings while preserving block name
    const fullWipeRes = await fetch(`${baseUrl}/api/mod/systems/${systemId}/service-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'X-Mod-Token': modToken,
      },
      body: JSON.stringify({ action: 'factoryReset', payload: { resetScope: 'FULL_WIPE' } }),
    });
    assert.equal(fullWipeRes.status, 200);
    const fullWipeBody = (await fullWipeRes.json()) as {
      system: {
        systemName: string;
        autoControl: { operationMode?: string; normalSubMode?: string; ultraTankDepthIn?: number; yieldingTimeMin?: number };
        hardware?: { protection: { currentUpper: number; voltageLower: number } };
      };
    };
    assert.ok(fullWipeBody.system.systemName.length > 0);
    assert.equal(fullWipeBody.system.autoControl.operationMode, 'NORMAL');
    assert.equal(fullWipeBody.system.autoControl.normalSubMode, 'SEMI');
    assert.equal(fullWipeBody.system.hardware?.protection.currentUpper, 15);
    assert.equal(fullWipeBody.system.hardware?.protection.voltageLower, 180);
    assert.equal(fullWipeBody.system.autoControl.yieldingTimeMin, 40);
    assert.equal(fullWipeBody.system.autoControl.ultraTankDepthIn, 60);

    const modAfterFull = (await (
      await fetch(`${baseUrl}/api/mod/state`, {
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Mod-Token': modToken },
      })
    ).json()) as {
      discoveredEsps: Array<{ pairedSystemId?: string }>;
      modConfig: { espModules: Record<string, { systemId?: string }> };
    };
    assert.equal(modAfterFull.modConfig.espModules['ESP-RST-01'], undefined);
    assert.equal(
      modAfterFull.discoveredEsps.filter((d) => d.pairedSystemId === systemId).length,
      0
    );
  });

  it('configures GitHub/cloud OTA sources and queues OTA_CONFIG & OTA_UPDATE commands to ESP32', async () => {
    // 1. Telemetry from Stage 7 ESP32 populates firmwareVersion & OTA fields
    const tel1 = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'STAGE7-ESP32-01',
        boardType: 'ESP32',
        firmwareVersion: '7.1.0',
        ipAddress: '192.168.0.144',
        wifiSsid: 'GSV_Electrical_Enterprises',
        otaManifestUrl: 'https://vcs.gsvee.in/sites/motorops/firmware/version.json',
        otaAutoEnabled: true,
        otaStatus: 'IDLE',
        voltageV: 230,
        currentA: 0,
      }),
    });
    assert.equal(tel1.status, 200);

    // 2. Update GitHub OTA config
    const cfgRes = await fetch(`${baseUrl}/api/ota/github/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        repo: 'kishoreO4/MotorOps',
        branch: 'main',
        manifestPath: 'firmware/ota/stage7/version.json',
        defaultManifestUrl: 'https://raw.githubusercontent.com/kishoreO4/MotorOps/main/firmware/ota/stage7/version.json',
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgBody = (await cfgRes.json()) as { config: { repo: string; defaultManifestUrl: string } };
    assert.equal(cfgBody.config.repo, 'kishoreO4/MotorOps');

    // 3. Push OTA_CONFIG and OTA_UPDATE commands & verify ESP receives them on next telemetry poll
    const pushCfgRes = await fetch(`${baseUrl}/api/ota/devices/STAGE7-ESP32-01/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        systemId,
        otaManifestUrl: 'https://raw.githubusercontent.com/kishoreO4/MotorOps/main/firmware/ota/stage7/version.json',
        otaAutoEnabled: true,
      }),
    });
    assert.equal(pushCfgRes.status, 200);

    const deployUrlRes = await fetch(`${baseUrl}/api/ota/devices/STAGE7-ESP32-01/deploy-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        systemId,
        url: 'https://github.com/kishoreO4/MotorOps/releases/download/v7.1.1/motorops_esp32_stage7.bin',
        version: '7.1.1',
        force: true,
        pauseAutoOta: true,
      }),
    });
    assert.equal(deployUrlRes.status, 200);
    const deployBody = (await deployUrlRes.json()) as {
      job: { jobId: string; status: string };
      autoOtaPaused?: boolean;
    };
    assert.equal(deployBody.job.status, 'QUEUED');
    assert.equal(deployBody.autoOtaPaused, true);

    const tel2 = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'STAGE7-ESP32-01',
        boardType: 'ESP32',
        firmwareVersion: '7.1.2',
        voltageV: 230,
        currentA: 0,
      }),
    });
    assert.equal(tel2.status, 200);
    const tel2Body = (await tel2.json()) as {
      pendingCommands: Array<{ kind: string; payload: { url?: string; otaAutoEnabled?: boolean; force?: boolean } }>;
    };
    assert.ok(
      Buffer.byteLength(JSON.stringify(tel2Body), 'utf8') < 3800,
      'OTA command delivery payload must fit comfortably inside ESP32 4KB HTTP buffer'
    );
    assert.ok(tel2Body.pendingCommands.some((c) => c.kind === 'OTA_CONFIG' && c.payload.otaAutoEnabled === false));
    assert.ok(
      tel2Body.pendingCommands.some(
        (c) => c.kind === 'OTA_UPDATE' && c.payload.url?.includes('v7.1.1') && c.payload.force === true
      )
    );

    // 4. Progress reporting marks job VERIFIED
    const progRes = await fetch(`${baseUrl}/api/ota/devices/STAGE7-ESP32-01/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: deployBody.job.jobId,
        status: 'VERIFIED',
        progressPct: 100,
        firmwareVersion: '7.1.1',
      }),
    });
    assert.equal(progRes.status, 200);
    const progBody = (await progRes.json()) as { job: { status: string; progressPct: number } };
    assert.equal(progBody.job.status, 'VERIFIED');
    assert.equal(progBody.job.progressPct, 100);
  });

  it('forgets saved ESP Wi-Fi router credentials and queues FORGET_WIFI reboot command', async () => {
    const sysRes = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Forget WiFi Block', tankCount: 1 }),
    });
    assert.equal(sysRes.status, 201);
    const sysId = ((await sysRes.json()) as { system: { systemId: string } }).system.systemId;

    // Simulate ESP checking in on LAN Wi-Fi router
    const tel1 = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId: sysId,
        deviceId: 'STAGE7-TEST-WF',
        boardType: 'ESP32',
        firmwareVersion: '7.1.1',
        ipAddress: '192.168.0.199',
        wifiSsid: 'OldRouter_WiFi',
        voltageV: 230,
        currentA: 0,
      }),
    });
    assert.equal(tel1.status, 200);

    // Find device pairingCode from /api/hardware/discovered
    const discRes = await fetch(`${baseUrl}/api/hardware/discovered`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(discRes.status, 200);
    const discBody = (await discRes.json()) as {
      devices: Array<{ deviceId: string; pairingCode: string; wifiSsid?: string }>;
    };
    const dev = discBody.devices.find((d) => d.deviceId === 'STAGE7-TEST-WF');
    assert.ok(dev);
    assert.equal(dev.wifiSsid, 'OldRouter_WiFi');

    // Trigger Forget Wi-Fi
    const forgetRes = await fetch(
      `${baseUrl}/api/hardware/devices/${encodeURIComponent(dev.pairingCode)}/forget-wifi`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(forgetRes.status, 200);
    const forgetBody = (await forgetRes.json()) as {
      ok: boolean;
      queuedForSystemId: string | null;
      device: { wifiSsid?: string; ipAddress?: string; connectionMode?: string };
    };
    assert.equal(forgetBody.ok, true);
    assert.equal(forgetBody.queuedForSystemId, sysId);
    assert.equal(forgetBody.device.wifiSsid, undefined);
    assert.equal(forgetBody.device.ipAddress, undefined);
    assert.equal(forgetBody.device.connectionMode, 'AP');

    // Verify telemetry poll delivers FORGET_WIFI command to ESP
    const tel2 = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId: sysId,
        deviceId: 'STAGE7-TEST-WF',
        voltageV: 230,
        currentA: 0,
      }),
    });
    assert.equal(tel2.status, 200);
    const tel2Body = (await tel2.json()) as {
      pendingCommands: Array<{ kind: string; payload: { reason?: string } }>;
    };
    assert.ok(
      tel2Body.pendingCommands.some(
        (c) => c.kind === 'FORGET_WIFI' && c.payload.reason === 'USER_FORGET_WIFI'
      )
    );
  });

  it('marks ESP remoteControllable with hardware display name only when actively polling for control', async () => {
    // 1. Offline / announced-only device must report remoteControllable: false
    const annRes = await fetch(`${baseUrl}/api/hardware/announce`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'STAGE7-OFFLINE-NODE',
        pairingCode: 'GSV-OFF1',
        apSsid: 'KVIP-VARMAN-OFF1',
        boardType: 'ESP32',
        ipAddress: '192.168.0.190',
      }),
    });
    assert.equal(annRes.status, 201);

    const discBefore = await fetch(`${baseUrl}/api/hardware/discovered`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(discBefore.status, 200);
    const beforeBody = (await discBefore.json()) as {
      devices: Array<{ deviceId: string; deviceName?: string; remoteControllable?: boolean }>;
    };
    const offlineDev = beforeBody.devices.find((d) => d.deviceId === 'STAGE7-OFFLINE-NODE');
    assert.ok(offlineDev);
    assert.equal(offlineDev.remoteControllable, false);
    assert.equal(offlineDev.deviceName, 'KVIP ESP32 (KVIP-VARMAN-OFF1)');

    // 2. Device actively sending telemetry becomes remoteControllable: true with KVIP device name
    const telRes = await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        deviceId: 'STAGE7-LIVE-KVIP',
        deviceName: 'KVIP ESP32 (KVIP-VARMAN-1B70)',
        apSsid: 'KVIP-VARMAN-1B70',
        boardType: 'ESP32',
        firmwareVersion: '7.1.1',
        ipAddress: '192.168.0.173',
        wifiSsid: 'GSV_Electrical_Enterprises',
        voltageV: 230,
        currentA: 0,
      }),
    });
    assert.equal(telRes.status, 200);

    const discAfter = await fetch(`${baseUrl}/api/hardware/discovered`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(discAfter.status, 200);
    const afterBody = (await discAfter.json()) as {
      devices: Array<{ deviceId: string; deviceName?: string; remoteControllable?: boolean }>;
    };
    const liveDev = afterBody.devices.find((d) => d.deviceId === 'STAGE7-LIVE-KVIP');
    assert.ok(liveDev);
    assert.equal(liveDev.remoteControllable, true);
    assert.equal(liveDev.deviceName, 'KVIP ESP32 (KVIP-VARMAN-1B70)');
  });

  it('syncs sanitized workspace snapshot to VCS collection and executes remote cloud commands', async () => {
    const records: Array<{ id: string; recordKey: string | null; payloadJson: string; createdAt: string }> = [];
    let nextRec = 1;
    const mockVcs = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        const url = req.url ?? '/';
        const method = req.method ?? 'GET';
        if (method === 'GET' && url === '/sites/motorops/data/motorops-data') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: records }));
          return;
        }
        if (method === 'POST' && url === '/sites/motorops/data/motorops-data') {
          const parsed = JSON.parse(bodyStr) as { recordKey?: string; payloadJson: string };
          const rec = {
            id: `rec-${nextRec++}`,
            recordKey: parsed.recordKey ?? null,
            payloadJson: parsed.payloadJson,
            createdAt: new Date().toISOString(),
          };
          records.push(rec);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: rec }));
          return;
        }
        if (method === 'PUT' && url.startsWith('/api/v1/records/')) {
          const id = url.split('/').pop();
          const rec = records.find((r) => r.id === id);
          if (!rec) {
            res.writeHead(404);
            res.end();
            return;
          }
          const parsed = JSON.parse(bodyStr) as { payloadJson: string };
          rec.payloadJson = parsed.payloadJson;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: rec }));
          return;
        }
        if (method === 'DELETE' && url.startsWith('/api/v1/records/')) {
          const id = url.split('/').pop();
          const idx = records.findIndex((r) => r.id === id);
          if (idx >= 0) records.splice(idx, 1);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, deleted: true }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    const cfgPath = path.join(os.tmpdir(), `vcs-cfg-test-${Date.now()}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify({ accessToken: 'test-token', refreshToken: 'test-ref' }), 'utf8');
    await new Promise<void>((resolve) => mockVcs.listen(0, '127.0.0.1', () => resolve()));

    try {
      const addr = mockVcs.address();
      assert.ok(addr && typeof addr === 'object');
      const dispatched: Array<{ systemId: string; kind: string }> = [];
      let mutated = 0;

      const vcsSync = new VcsCloudSyncService(store, {
        vcsBaseUrl: `http://127.0.0.1:${addr.port}`,
        configFile: cfgPath,
        onHardwareCommand: (sysId, cmd) => dispatched.push({ systemId: sysId, kind: cmd.kind }),
        onStateMutated: () => {
          mutated += 1;
        },
      });

      const ok = await vcsSync.syncWorkspaceNow();
      assert.equal(ok, true);
      const mainSnapRec = records.find((r) => r.recordKey === 'workspace_snapshot');
      assert.ok(mainSnapRec);
      const snap = JSON.parse(mainSnapRec.payloadJson) as Record<string, unknown>;
      assert.ok(snap.scadaSystems);
      assert.equal('users' in snap, false);
      assert.equal('authSecret' in snap, false);

      // Push a remote PUMP RUNNING command from hosted UI and ensure pollRemoteCommands executes & deletes it
      records.push({
        id: 'rec-cmd-1',
        recordKey: 'cmd_test_pump',
        createdAt: new Date().toISOString(),
        payloadJson: JSON.stringify({
          id: 'cmd_test_pump',
          kind: 'PUMP',
          systemId,
          payload: { state: 'RUNNING' },
          operatorId: 'Remote User',
          userTier: 'Admin',
          createdAt: new Date().toISOString(),
        }),
      });

      const processedCount = await vcsSync.pollRemoteCommands();
      assert.equal(processedCount, 1);
      assert.equal(mutated, 1);
      assert.ok(dispatched.some((d) => d.systemId === systemId && d.kind === 'PUMP'));
      assert.equal(store.db.scadaSystems[systemId].pumpState, 'RUNNING');
      assert.equal(records.some((r) => r.recordKey === 'cmd_test_pump'), false);
    } finally {
      fs.rmSync(cfgPath, { force: true });
      await new Promise<void>((resolve, reject) => mockVcs.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it('isolates blocks per unique user account and relays hardware telemetry/commands via esp-relay', async () => {
    // 1. Register two independent Admin accounts ('teacher_a' and 'teacher_b')
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'x-admin-registration-key': process.env.ADMIN_REGISTRATION_KEY!, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'teacher_a',
        password: 'password123',
        displayName: 'Teacher A',
        userTier: 'Admin',
      }),
    });
    assert.equal(regA.status, 201);
    const bodyA = (await regA.json()) as { token: string; user: { id: string } };

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'x-admin-registration-key': process.env.ADMIN_REGISTRATION_KEY!, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'teacher_b',
        password: 'password123',
        displayName: 'Teacher B',
        userTier: 'Admin',
      }),
    });
    assert.equal(regB.status, 201);
    const bodyB = (await regB.json()) as { token: string; user: { id: string } };

    // Teacher A must not see primary Admin's pre-existing system or receive access to it
    const wsA0 = (await (
      await fetch(`${baseUrl}/api/workspace`, { headers: { Authorization: `Bearer ${bodyA.token}` } })
    ).json()) as { scadaSystems: Record<string, { systemName: string }> };
    assert.equal(Object.keys(wsA0.scadaSystems).includes(systemId), false);

    const forbiddenControl = await fetch(`${baseUrl}/api/systems/${systemId}/pump`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bodyA.token}`,
      },
      body: JSON.stringify({ state: 'RUNNING' }),
    });
    assert.equal(forbiddenControl.status, 403);

    // Teacher A creates their own block; Teacher B must not see or delete it
    const createA = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bodyA.token}`,
      },
      body: JSON.stringify({ name: 'Lab Block A' }),
    });
    assert.equal(createA.status, 201);
    const createdABody = (await createA.json()) as { system: { systemId: string; ownerUserId?: string } };
    const teacherBlockId = createdABody.system.systemId;
    assert.equal(createdABody.system.ownerUserId, bodyA.user.id);

    const wsA1 = (await (
      await fetch(`${baseUrl}/api/workspace`, { headers: { Authorization: `Bearer ${bodyA.token}` } })
    ).json()) as { scadaSystems: Record<string, unknown> };
    assert.equal(teacherBlockId in wsA1.scadaSystems, true);

    const wsB = (await (
      await fetch(`${baseUrl}/api/workspace`, { headers: { Authorization: `Bearer ${bodyB.token}` } })
    ).json()) as { scadaSystems: Record<string, unknown> };
    assert.equal(teacherBlockId in wsB.scadaSystems, false);

    const crossDelete = await fetch(`${baseUrl}/api/systems/${teacherBlockId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bodyB.token}` },
    });
    assert.equal(crossDelete.status, 403);

    // Primary LIVE_HARDWARE block (BLK-T1-M1 / T1 M1) must never leak to new Admin or User accounts
    const t1m1Create = await fetch(`${baseUrl}/api/systems`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'T1 M1' }),
    });
    assert.equal(t1m1Create.status, 201);
    const t1m1Id = ((await t1m1Create.json()) as { system: { systemId: string } }).system.systemId;
    await fetch(`${baseUrl}/api/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId: t1m1Id,
        deviceId: 'STAGE7-ESP32-ISOLATION',
        voltageV: 224.0,
        currentA: 0.112,
      }),
    });
    const wsBCheck = (await (
      await fetch(`${baseUrl}/api/workspace`, { headers: { Authorization: `Bearer ${bodyB.token}` } })
    ).json()) as {
      scadaSystems: Record<string, unknown>;
      blockDirectory: Array<{ systemId: string }>;
    };
    assert.equal(t1m1Id in wsBCheck.scadaSystems, false);
    assert.equal(wsBCheck.blockDirectory.some((b) => b.systemId === t1m1Id), false);

    // 2. Test per-user VCS snapshots + esp-relay hardware telemetry & command round-trip
    const dataRecords: Array<{ id: string; recordKey: string | null; payloadJson: string; createdAt: string }> = [];
    const relayRecords: Array<{ id: string; recordKey: string | null; payloadJson: string; createdAt: string }> = [];
    let nextId = 1;

    const mockVcs = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        const url = req.url ?? '/';
        const method = req.method ?? 'GET';
        if (method === 'GET' && url === '/sites/motorops/data/motorops-data') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: dataRecords }));
          return;
        }
        if (method === 'GET' && url === '/sites/motorops/data/esp-relay') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: relayRecords }));
          return;
        }
        if (method === 'POST' && (url === '/sites/motorops/data/motorops-data' || url === '/sites/motorops/data/esp-relay')) {
          const parsed = JSON.parse(bodyStr) as { recordKey?: string; payloadJson: string };
          const rec = {
            id: `rel-${nextId++}`,
            recordKey: parsed.recordKey ?? null,
            payloadJson: parsed.payloadJson,
            createdAt: new Date().toISOString(),
          };
          (url.endsWith('/esp-relay') ? relayRecords : dataRecords).push(rec);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: rec }));
          return;
        }
        if (method === 'PUT' && url.startsWith('/api/v1/records/')) {
          const id = url.split('/').pop();
          const rec = dataRecords.find((r) => r.id === id) ?? relayRecords.find((r) => r.id === id);
          if (!rec) {
            res.writeHead(404);
            res.end();
            return;
          }
          rec.payloadJson = (JSON.parse(bodyStr) as { payloadJson: string }).payloadJson;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, data: rec }));
          return;
        }
        if (method === 'DELETE' && url.startsWith('/api/v1/records/')) {
          const id = url.split('/').pop();
          for (const arr of [dataRecords, relayRecords]) {
            const idx = arr.findIndex((r) => r.id === id);
            if (idx >= 0) arr.splice(idx, 1);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, deleted: true }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    const cfgPath = path.join(os.tmpdir(), `vcs-relay-test-${Date.now()}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify({ accessToken: 'test-token', refreshToken: 'test-ref' }), 'utf8');
    await new Promise<void>((resolve) => mockVcs.listen(0, '127.0.0.1', () => resolve()));

    try {
      const addr = mockVcs.address();
      assert.ok(addr && typeof addr === 'object');
      const vcsSync = new VcsCloudSyncService(store, {
        vcsBaseUrl: `http://127.0.0.1:${addr.port}`,
        configFile: cfgPath,
        onHardwareCommand: () => {},
        onStateMutated: () => {},
      });

      await vcsSync.syncWorkspaceNow();
      const teacherKeyRec = dataRecords.find((r) => r.recordKey === 'ws_teacher_a_admin');
      const peerKeyRec = dataRecords.find((r) => r.recordKey === 'ws_teacher_b_admin');
      assert.ok(teacherKeyRec);
      assert.ok(peerKeyRec);
      const teacherSnap = JSON.parse(teacherKeyRec.payloadJson) as { scadaSystems: Record<string, unknown> };
      const peerSnap = JSON.parse(peerKeyRec.payloadJson) as { scadaSystems: Record<string, unknown> };
      assert.equal(teacherBlockId in teacherSnap.scadaSystems, true);
      assert.equal(teacherBlockId in peerSnap.scadaSystems, false);

      // Queue an OTA command for systemId, simulate ESP telemetry over esp-relay, verify relay publishes hw_cmd_
      const queuedCmd = store.queueCommand(systemId, 'OTA_UPDATE', {
        version: '1.1.5',
        url: 'https://vcs.gsvee.in/sites/motorops/firmware/motorops_esp32_stage7.bin',
      });
      relayRecords.push({
        id: 'rel-tel-1',
        recordKey: 'hw_tel_stage7_1',
        createdAt: new Date().toISOString(),
        payloadJson: JSON.stringify({
          systemId,
          deviceId: 'STAGE7-ESP32-01',
          voltageV: 234.5,
          currentA: 4.2,
          firmwareVersion: '1.1.5',
          remoteControllable: true,
        }),
      });

      const ingested = await vcsSync.pollRemoteCommands();
      assert.ok(ingested >= 1);
      assert.equal(store.db.scadaSystems[systemId].supplyVoltageVolts, 234.5);
      assert.equal(store.db.scadaSystems[systemId].dataSource, 'LIVE_HARDWARE');
      assert.equal(relayRecords.some((r) => r.recordKey === 'hw_tel_stage7_1'), false);
      const cmdRelayRec = relayRecords.find((r) => r.recordKey === `hw_cmd_${queuedCmd.id}`);
      assert.ok(cmdRelayRec);

      // ESP acknowledges command execution; next poll deletes both ack and cmd
      relayRecords.push({
        id: 'rel-ack-1',
        recordKey: `hw_ack_${queuedCmd.id}`,
        createdAt: new Date().toISOString(),
        payloadJson: JSON.stringify({ id: queuedCmd.id }),
      });
      await vcsSync.pollRemoteCommands();
      assert.equal(relayRecords.some((r) => r.recordKey === `hw_cmd_${queuedCmd.id}`), false);
      assert.equal(relayRecords.some((r) => r.recordKey === `hw_ack_${queuedCmd.id}`), false);

      // 3. Test VCS REGISTER_USER + auth_directory sync with salted PBKDF2 password hashes
      const saltedHash = hashPassword('secret99');
      assert.ok(saltedHash.startsWith('pbkdf2$v1$'));
      assert.equal(isValidPasswordHash(saltedHash), true);
      assert.equal(verifyPassword('secret99', saltedHash), true);
      assert.equal(verifyPassword('wrongpass', saltedHash), false);

      dataRecords.push({
        id: 'rel-acct-cloud',
        recordKey: 'acct_cloud_user_admin',
        createdAt: new Date().toISOString(),
        payloadJson: JSON.stringify({
          username: 'cloud_user',
          displayName: 'Cloud Teacher',
          userTier: 'Admin',
          passwordHash: saltedHash,
        }),
      });
      await vcsSync.pollRemoteCommands();
      await vcsSync.syncWorkspaceNow();

      const authDirRec = dataRecords.find((r) => r.recordKey === 'auth_directory');
      assert.ok(authDirRec);
      const authDir = JSON.parse(authDirRec.payloadJson) as {
        accounts: Array<{ username: string; operatorId: string; userTier: string; passwordHash: string }>;
      };
      const syncedCloudAcc = authDir.accounts.find((a) => a.username === 'cloud_user');
      assert.ok(syncedCloudAcc);
      assert.equal(syncedCloudAcc.operatorId, 'Cloud Teacher');
      assert.equal(syncedCloudAcc.userTier, 'Admin');
      assert.equal(syncedCloudAcc.passwordHash, saltedHash);

      const cloudLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'cloud_user', password: 'secret99', userTier: 'Admin' }),
      });
      assert.equal(cloudLoginRes.status, 200);
    } finally {
      fs.rmSync(cfgPath, { force: true });
      await new Promise<void>((resolve, reject) => mockVcs.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it('stores Gmail addresses privately and completes 6-digit Gmail OTP password reset cleanly', async () => {
    const prevDisableMail = process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL;
    process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL = '1';
    try {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'otpresident@gmail.com',
          displayName: 'OTP Resident',
          email: 'otpresident@gmail.com',
          password: 'oldpass123',
          userTier: 'User',
        }),
      });
      assert.equal(regRes.status, 201);
      const regBody = (await regRes.json()) as { user: { email?: string } };
      assert.equal(regBody.user.email, 'otpresident@gmail.com');

      // Request OTP over loopback (external mail disabled in test env -> returns devOtp)
      const reqOtpRes = await fetch(`${baseUrl}/api/auth/forgot-password/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'otpresident@gmail.com', userTier: 'User' }),
      });
      assert.equal(reqOtpRes.status, 200);
      const reqOtpBody = (await reqOtpRes.json()) as {
        ok: boolean;
        maskedEmail: string;
        devOtp?: string;
      };
      assert.equal(reqOtpBody.ok, true);
      assert.ok(reqOtpBody.maskedEmail.endsWith('@gmail.com'));
      assert.ok(reqOtpBody.devOtp && /^\d{6}$/.test(reqOtpBody.devOtp));

      // Reject wrong OTP
      const badReset = await fetch(`${baseUrl}/api/auth/forgot-password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'otpresident@gmail.com',
          otpCode: '000000',
          newPassword: 'newpass456',
          userTier: 'User',
        }),
      });
      assert.equal(badReset.status, 401);

      // Accept valid OTP and update password
      const goodReset = await fetch(`${baseUrl}/api/auth/forgot-password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'otpresident@gmail.com',
          otpCode: reqOtpBody.devOtp,
          newPassword: 'newpass456',
          userTier: 'User',
        }),
      });
      assert.equal(goodReset.status, 200);

      // Old password rejected, new password works
      const oldLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'otpresident@gmail.com', password: 'oldpass123', userTier: 'User' }),
      });
      assert.equal(oldLogin.status, 401);

      const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'otpresident@gmail.com', password: 'newpass456', userTier: 'User' }),
      });
      assert.equal(newLogin.status, 200);
    } finally {
      if (prevDisableMail === undefined) delete process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL;
      else process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL = prevDisableMail;
    }
  });

  it('migrates store.json to SQLite WAL, scales to 2,500+ users, and supports server pagination', async () => {
    const sqliteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motorops-sqlite-test-'));
    const legacyJson = path.join(sqliteDir, 'store.json');
    const sqliteFile = path.join(sqliteDir, 'motorops.db');
    try {
      const seedRepo = new JsonMotorOpsRepository(legacyJson);
      await seedRepo.init();
      await seedRepo.createUser({
        id: 'USR-MIGRATED',
        username: 'migrated_resident',
        operatorId: 'Migrated User',
        passwordHash: hashPassword('pass1234'),
        role: 'Plant Operator',
        userTier: 'User',
        facilityAccess: 'MotorOps Workspace',
        createdAt: new Date().toISOString(),
      });
      await seedRepo.close();

      const sqliteRepo = new SqliteMotorOpsRepository(sqliteFile, legacyJson);
      const scaleStore = new StateStore(sqliteRepo, 15000);
      await scaleStore.init();

      assert.ok(fs.existsSync(sqliteFile), 'motorops.db must be created during migration');
      assert.ok(scaleStore.listUsers().some((u) => u.id === 'USR-MIGRATED'));

      const preHash = hashPassword('pass1234');
      for (let i = 0; i < 2500; i++) {
        scaleStore.db.users.push({
          id: `USR-BULK-${i}`,
          username: `resident_${i}`,
          operatorId: `Resident ${i}`,
          passwordHash: preHash,
          role: 'Plant Operator',
          userTier: 'User',
          facilityAccess: 'MotorOps Workspace',
          createdAt: new Date().toISOString(),
        });
      }
      await scaleStore.flush();

      const t0 = performance.now();
      const page2 = scaleStore.getAdminDatabaseSnapshot(
        { supabaseConfigured: false },
        { table: 'users', page: 2, pageSize: 25, q: 'resident_1' }
      );
      const authRec = scaleStore.authenticateUser({
        username: 'resident_2499',
        password: 'pass1234',
        userTier: 'User',
      });
      const elapsedMs = performance.now() - t0;

      assert.ok(authRec && authRec.id === 'USR-BULK-2499');
      assert.equal(page2.summary.storageEngine, 'SQLite WAL + VCS Sync');
      assert.equal(page2.users.length, 25);
      assert.equal(page2.pagination.page, 2);
      assert.ok(page2.pagination.totalRows > 1000);
      assert.ok(elapsedMs < 500, `Expected fast indexed lookup + pagination, took ${elapsedMs}ms`);

      await scaleStore.close();

      // Re-open from SQLite file and confirm all 2,500+ users persisted
      const verifyRepo = new SqliteMotorOpsRepository(sqliteFile, legacyJson);
      const verifyStore = new StateStore(verifyRepo, 15000);
      await verifyStore.init();
      assert.ok(verifyStore.listUsers().length >= 2503);
      assert.ok(verifyStore.findUserById('USR-BULK-2499'));
      await verifyStore.close();
    } finally {
      fs.rmSync(sqliteDir, { recursive: true, force: true });
    }
  });
});
