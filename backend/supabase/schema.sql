-- MotorOps — GSV Electrical Enterprises
-- Complete PostgreSQL / Supabase Production Schema

create table if not exists public.users (
  id text primary key,
  username text not null unique,
  operator_id text not null,
  password_hash text not null,
  role text not null check (role in ('Plant Operator', 'Electrical Engineer', 'SCADA Administrator')),
  user_tier text not null check (user_tier in ('Admin', 'User')),
  facility_access text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists public.scada_systems (
  system_id text primary key,
  block_code text not null,
  system_name text not null,
  equipment_id text not null,
  facility_name text not null,
  controller_tag text not null,
  controller_health text not null default 'Awaiting Hardware Telemetry',
  operating_mode text not null check (operating_mode in ('AUTO', 'MANUAL')),
  flow_direction text not null check (flow_direction in ('FORWARD', 'REVERSE')),
  suction_valve_state text not null check (suction_valve_state in ('OPEN', 'BLOCKED')),
  discharge_valve_state text not null check (discharge_valve_state in ('OPEN', 'BLOCKED')),
  outlet_valve_state text not null check (outlet_valve_state in ('OPEN', 'BLOCKED')),
  pump_state text not null check (pump_state in ('RUNNING', 'STOPPED')),
  motor_state text not null check (motor_state in ('ENERGIZED', 'IDLE')),
  irl_relay_state text not null check (irl_relay_state in ('ON', 'OFF')),
  supply_voltage_volts numeric(7,2) not null default 0,
  motor_current_amps numeric(7,2) not null default 0,
  motor_power_kw numeric(7,3) not null default 0,
  power_factor numeric(4,2) not null default 0,
  energy jsonb not null default '{}'::jsonb,
  auto_control jsonb not null default '{}'::jsonb,
  eeprom_sync jsonb not null default '{}'::jsonb,
  hardware_state jsonb not null default '{}'::jsonb,
  data_source text not null check (data_source in ('CONFIGURED', 'LIVE_HARDWARE')) default 'CONFIGURED',
  last_updated_at timestamptz not null default now()
);

create table if not exists public.tanks (
  id text primary key,
  system_id text not null references public.scada_systems(system_id) on delete cascade,
  kind text not null check (kind in ('SOURCE', 'DESTINATION')),
  tag text not null,
  name text not null,
  role text not null,
  level_percent numeric(5,2) not null default 0,
  capacity_liters integer not null,
  sensor_tag text not null,
  sensor_status text not null check (sensor_status in ('Nominal', 'Calibrating', 'Fault')),
  low_threshold integer not null,
  high_threshold integer not null
);

create table if not exists public.houses (
  id text primary key,
  system_id text not null references public.scada_systems(system_id) on delete cascade,
  floor_label text not null default '',
  unit_label text not null,
  user_name text not null,
  drawing_water boolean not null default false,
  share_percent numeric(5,2) not null default 0,
  daily_liters numeric(10,2) not null default 0,
  flow_rate_lpm numeric(7,2) not null default 0,
  short_window_liters numeric(10,2) not null default 0,
  short_window_limit_liters numeric(10,2) not null default 120,
  assigned_limit_liters numeric(10,2),
  cutoff_active boolean not null default false,
  violation_report_id text,
  last_reset_at timestamptz
);

create index if not exists idx_houses_system on public.houses(system_id);

create table if not exists public.telemetry_snapshots (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default now(),
  system_id text not null,
  source_mode text not null check (source_mode in ('CONFIGURED', 'SIMULATED', 'LIVE_HARDWARE')),
  voltage_v numeric(7,2) not null,
  current_a numeric(7,2) not null,
  power_kw numeric(7,3) not null,
  power_factor numeric(4,2) not null default 0.85,
  source_tank_pct numeric(5,2) not null,
  dest_tank_pct numeric(5,2) not null,
  ultrasonic_cm numeric(7,2),
  flow_rate_lpm numeric(7,2) not null default 0,
  consumption_lpm numeric(7,2) not null default 0,
  pump_state text not null,
  operating_mode text not null,
  hardware_status text not null default 'NORMAL',
  motor1_on boolean not null default false,
  motor2_on boolean not null default false,
  motor3_on boolean not null default false,
  suction_valve text not null,
  discharge_valve text not null,
  outlet_valve text not null
);

create index if not exists idx_telemetry_system_time
  on public.telemetry_snapshots(system_id, recorded_at desc);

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
  voltage_v numeric(7,2) not null,
  current_a numeric(7,2) not null,
  power_kw numeric(7,3) not null,
  power_factor numeric(4,2) not null,
  pump_state text not null,
  operating_mode text not null,
  suction_valve text not null,
  discharge_valve text not null,
  outlet_valve text not null
);

create index if not exists idx_valve_logs_time
  on public.valve_event_logs(recorded_at desc);

create table if not exists public.alarms (
  id text primary key,
  created_at timestamptz not null default now(),
  category text,
  severity text not null check (severity in ('Critical', 'Warning', 'Info')),
  equipment_id text not null,
  equipment_name text not null,
  description text not null,
  display_time text not null,
  status text not null check (status in ('Active', 'Acknowledged', 'Resolved')),
  acknowledged_by text
);

create index if not exists idx_alarms_status_time
  on public.alarms(status, created_at desc);

create table if not exists public.reports (
  id text primary key,
  created_at timestamptz not null default now(),
  title text not null,
  type text not null,
  report_date text not null,
  equipment_scope text not null,
  status text not null check (status in ('Ready', 'Action Required', 'Archived')),
  file_size text not null,
  block_id text,
  house_id text,
  summary text,
  metrics_snapshot jsonb
);

create table if not exists public.projects (
  id text primary key,
  created_at timestamptz not null default now(),
  name text not null,
  location text not null,
  status text not null check (status in ('Active', 'Commissioning', 'Planning', 'Completed')),
  associated_equipment jsonb not null default '[]'::jsonb,
  owner text not null,
  last_updated text not null,
  summary text not null default ''
);

create table if not exists public.activities (
  id text primary key,
  created_at timestamptz not null default now(),
  display_time text not null,
  actor text not null,
  action text not null,
  target text not null,
  category text not null check (category in ('operation', 'alarm', 'project', 'system'))
);

create table if not exists public.notifications (
  id text primary key,
  created_at timestamptz not null default now(),
  display_time text not null,
  title text not null,
  detail text not null,
  read boolean not null default false,
  severity text not null check (severity in ('info', 'warning', 'critical'))
);

create table if not exists public.app_settings (
  id integer primary key check (id = 1),
  organization_name text not null default 'GSV Electrical Enterprises',
  default_facility_id text not null default '',
  telemetry_interval_sec integer not null default 2,
  reduced_motion_override boolean not null default false,
  compact_tables boolean not null default false,
  tank_low_warning_pct integer not null default 20,
  tank_high_warning_pct integer not null default 85,
  confirm_valve_toggle boolean not null default false,
  notify_critical_alarms boolean not null default true,
  notify_mode_changes boolean not null default true,
  notify_offline_controllers boolean not null default true
);

-- Backend-only sync. Apply this block separately to existing deployments.
-- Review existing policies first. A service role is required for server writes.
begin;
alter table public.users enable row level security;
alter table public.scada_systems enable row level security;
alter table public.tanks enable row level security;
alter table public.houses enable row level security;
alter table public.telemetry_snapshots enable row level security;
alter table public.valve_event_logs enable row level security;
alter table public.alarms enable row level security;
alter table public.reports enable row level security;
alter table public.projects enable row level security;
alter table public.activities enable row level security;
alter table public.notifications enable row level security;
alter table public.app_settings enable row level security;
revoke all privileges on table
  public.users,
  public.scada_systems,
  public.tanks,
  public.houses,
  public.telemetry_snapshots,
  public.valve_event_logs,
  public.alarms,
  public.reports,
  public.projects,
  public.activities,
  public.notifications,
  public.app_settings
from anon, authenticated, public;
commit;
