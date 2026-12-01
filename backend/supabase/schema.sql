-- MotorOps — GSV Electrical Enterprises
-- Supabase PostgreSQL Schema for Phase 2 Cloud Sync

create table if not exists public.telemetry_snapshots (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default now(),
  system_id text not null,
  source_mode text not null check (source_mode in ('SIMULATED', 'LIVE_HARDWARE')),
  voltage_v numeric(6,2) not null,
  current_a numeric(6,2) not null,
  power_kw numeric(6,3) not null,
  power_factor numeric(4,2) not null default 0.85,
  source_tank_pct numeric(5,2) not null,
  dest_tank_pct numeric(5,2) not null,
  pump_state text not null,
  operating_mode text not null,
  suction_valve text not null,
  discharge_valve text not null,
  outlet_valve text not null
);

create table if not exists public.valve_event_logs (
  id text primary key,
  recorded_at timestamptz not null default now(),
  event_time text not null,
  operator_id text not null,
  system_id text not null,
  valve_tag text not null,
  valve_label text not null,
  action text not null check (action in ('OPENED', 'CLOSED')),
  previous_state text not null,
  next_state text not null,
  source_level_pct numeric(5,2) not null,
  dest_level_pct numeric(5,2) not null,
  voltage_v numeric(6,2) not null,
  current_a numeric(6,2) not null,
  power_kw numeric(6,3) not null,
  power_factor numeric(4,2) not null,
  pump_state text not null,
  operating_mode text not null,
  suction_valve text not null,
  discharge_valve text not null,
  outlet_valve text not null
);

create table if not exists public.alarms (
  id text primary key,
  created_at timestamptz not null default now(),
  severity text not null check (severity in ('Critical', 'Warning', 'Info')),
  equipment_id text not null,
  equipment_name text not null,
  description text not null,
  status text not null check (status in ('Active', 'Acknowledged', 'Resolved')),
  acknowledged_by text
);
