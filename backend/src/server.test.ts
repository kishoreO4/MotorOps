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
});
