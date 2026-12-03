import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { JsonMotorOpsRepository } from './db/jsonRepository.js';
import { createMotorOpsServer } from './server.js';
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
      body: JSON.stringify({ username: 'manager', password: 'admin123' }),
    });
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as { token: string };
    adminToken = adminBody.token;

    const userRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'resident', password: 'user123' }),
    });
    assert.equal(userRes.status, 200);
    const userBody = (await userRes.json()) as { token: string };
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

  it('shows all nearby Wi-Fi devices while prefix filter is paused, still supports KVIP-VARMAN filter & SoftAP provisioning', async () => {
    const scanRes = await fetch(`${baseUrl}/api/hardware/wifi-scan`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(scanRes.status, 200);
    const scanBody = (await scanRes.json()) as {
      apPrefix: string;
      apDevices: Array<{ ssid: string; pairingCode: string }>;
      wifiStatus: { connectedSsid?: string };
    };
    assert.equal(scanBody.apPrefix, 'KVIP-VARMAN');
    assert.equal(scanBody.apDevices.length, 2);
    assert.equal(scanBody.apDevices[0].ssid, 'KVIP-VARMAN');
    assert.equal(scanBody.apDevices[1].ssid, 'GSV_Electrical_Enterprises');
    assert.equal(scanBody.wifiStatus.connectedSsid, 'GSV_Electrical_Enterprises');

    // Verify prefix-only parser still isolates KVIP-VARMAN when re-enabled
    const strictOnly = parseNetshNetworks(
      'SSID 1 : Neighbor-Router\n  Signal : 70%\nSSID 2 : KVIP-VARMAN\n  Signal : 94%\n',
      true
    );
    assert.equal(strictOnly.length, 1);
    assert.equal(strictOnly[0].ssid, 'KVIP-VARMAN');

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

  it('gates Admin Mod behind Admin credentials and applies section, module, pin, and timing rules', async () => {
    // Non-admin user cannot unlock Mod
    const userUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ username: 'resident', password: 'user123' }),
    });
    assert.equal(userUnlock.status, 403);

    // Wrong password returns 401
    const badUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ username: 'manager', password: 'wrong' }),
    });
    assert.equal(badUnlock.status, 401);

    // Valid Admin User ID + password unlocks Mod
    const okUnlock = await fetch(`${baseUrl}/api/mod/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ username: 'manager', password: 'admin123' }),
    });
    assert.equal(okUnlock.status, 200);
    const { modToken } = (await okUnlock.json()) as { modToken: string };
    assert.ok(modToken);

    // Mod endpoints reject requests without X-Mod-Token
    const lockedState = await fetch(`${baseUrl}/api/mod/state`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(lockedState.status, 403);

    // Toggle Hide Options & Disable Sections
    const cfgRes = await fetch(`${baseUrl}/api/mod/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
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
});
