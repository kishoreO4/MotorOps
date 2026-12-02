import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { JsonMotorOpsRepository } from './db/jsonRepository.js';
import { createMotorOpsServer } from './server.js';
import { calculateWaterLevelPercent, StateStore } from './store/stateStore.js';

describe('MotorOps Backend DB & Hardware Readiness', () => {
  let tmpDir: string;
  let storePath: string;
  let store: StateStore;
  let baseUrl: string;
  let stopServer: () => Promise<void>;
  let adminToken = '';
  let userToken = '';
  let systemId = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motorops-test-'));
    storePath = path.join(tmpDir, 'store.json');
    const repo = new JsonMotorOpsRepository(storePath);
    store = new StateStore(repo, 15000);
    await store.init();

    const { server, stopTimers } = createMotorOpsServer(store);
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
});
