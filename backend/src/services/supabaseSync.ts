import type { AlarmItem, ReportItem, ScadaSystemSnapshot, ValveEventLogEntry } from '../types.js';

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
    recorded_at: entry.recordedAt ?? new Date().toISOString(),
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
    source_mode: sys.dataSource === 'LIVE_HARDWARE' ? 'LIVE_HARDWARE' : 'CONFIGURED',
    voltage_v: sys.supplyVoltageVolts,
    current_a: sys.motorCurrentAmps,
    power_kw: sys.motorPowerKw,
    power_factor: sys.powerFactor,
    source_tank_pct: sys.sourceTank.levelPercent,
    dest_tank_pct: sys.destinationTank.levelPercent,
    ultrasonic_cm: sys.hardware?.ultrasonicDistanceCm ?? null,
    pump_state: sys.pumpState,
    operating_mode: sys.operatingMode,
    hardware_status: sys.hardware?.status ?? 'NORMAL',
    motor1_on: sys.hardware?.motorRelays.motor1On ?? sys.pumpState === 'RUNNING',
    motor2_on: sys.hardware?.motorRelays.motor2On ?? false,
    motor3_on: sys.hardware?.motorRelays.motor3On ?? false,
    suction_valve: sys.suctionValveState,
    discharge_valve: sys.dischargeValveState,
    outlet_valve: sys.outletValveState,
  });
}

export async function syncAlarmToSupabase(alarm: AlarmItem): Promise<void> {
  await postRow('alarms', {
    id: alarm.id,
    created_at: alarm.createdAt ?? new Date().toISOString(),
    category: alarm.category ?? null,
    severity: alarm.severity,
    equipment_id: alarm.equipmentId,
    equipment_name: alarm.equipmentName,
    description: alarm.description,
    display_time: alarm.timestamp,
    status: alarm.status,
    acknowledged_by: alarm.acknowledgedBy ?? null,
  });
}

export async function syncReportToSupabase(report: ReportItem): Promise<void> {
  await postRow('reports', {
    id: report.id,
    created_at: report.createdAt ?? new Date().toISOString(),
    title: report.title,
    type: report.type,
    report_date: report.date,
    equipment_scope: report.equipmentScope,
    status: report.status,
    file_size: report.fileSize,
    block_id: report.blockId ?? null,
    house_id: report.houseId ?? null,
    summary: report.summary ?? null,
    metrics_snapshot: report.metricsSnapshot ?? null,
  });
}
