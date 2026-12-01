import type { AlarmItem, ScadaSystemSnapshot, ValveEventLogEntry } from '../types.js';

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, '') ?? '';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

async function postRow(table: string, body: Record<string, unknown>): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn(`[SupabaseSync] ${table} insert returned ${res.status}`);
    }
  } catch (err) {
    console.warn(`[SupabaseSync] Failed to sync ${table}:`, err instanceof Error ? err.message : err);
  }
}

export async function syncValveLogToSupabase(entry: ValveEventLogEntry): Promise<void> {
  await postRow('valve_event_logs', {
    id: entry.id,
    event_time: entry.timestamp,
    operator_id: entry.operatorId,
    system_id: entry.systemId,
    valve_tag: entry.valveTag,
    valve_label: entry.valveLabel,
    action: entry.action,
    previous_state: entry.previousState,
    next_state: entry.nextState,
    source_level_pct: entry.snapshot.sourceLevelPct,
    dest_level_pct: entry.snapshot.destLevelPct,
    voltage_v: entry.snapshot.voltageV,
    current_a: entry.snapshot.currentA,
    power_kw: entry.snapshot.powerKw,
    power_factor: entry.snapshot.powerFactor,
    pump_state: entry.snapshot.pumpState,
    operating_mode: entry.snapshot.operatingMode,
    suction_valve: entry.snapshot.suctionValve,
    discharge_valve: entry.snapshot.dischargeValve,
    outlet_valve: entry.snapshot.outletValve,
  });
}

export async function syncTelemetrySnapshotToSupabase(sys: ScadaSystemSnapshot): Promise<void> {
  await postRow('telemetry_snapshots', {
    system_id: sys.systemId,
    source_mode: sys.dataSource === 'LIVE_HARDWARE' ? 'LIVE_HARDWARE' : 'SIMULATED',
    voltage_v: sys.supplyVoltageVolts,
    current_a: sys.motorCurrentAmps,
    power_kw: sys.motorPowerKw,
    power_factor: sys.powerFactor,
    source_tank_pct: sys.sourceTank.levelPercent,
    dest_tank_pct: sys.destinationTank.levelPercent,
    pump_state: sys.pumpState,
    operating_mode: sys.operatingMode,
    suction_valve: sys.suctionValveState,
    discharge_valve: sys.dischargeValveState,
    outlet_valve: sys.outletValveState,
  });
}

export async function syncAlarmToSupabase(alarm: AlarmItem): Promise<void> {
  await postRow('alarms', {
    id: alarm.id,
    severity: alarm.severity,
    equipment_id: alarm.equipmentId,
    equipment_name: alarm.equipmentName,
    description: alarm.description,
    status: alarm.status,
    acknowledged_by: alarm.acknowledgedBy ?? null,
  });
}
