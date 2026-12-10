-- MotorOps — GSV Electrical Enterprises
-- Complete MySQL 8+ Production Schema (Compatible with Node & Python FastAPI Adapters)

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  operator_id VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(48) NOT NULL,
  user_tier VARCHAR(16) NOT NULL,
  facility_access VARCHAR(128) NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  last_login_at VARCHAR(40) NULL,
  UNIQUE KEY uniq_username_tier (username, user_tier)
);

CREATE TABLE IF NOT EXISTS devices (
  device_id VARCHAR(64) PRIMARY KEY,
  pairing_code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(96) NOT NULL,
  board_type VARCHAR(32) NOT NULL,
  transport VARCHAR(24) NOT NULL,
  system_id VARCHAR(64) NULL,
  house_id VARCHAR(64) NULL,
  ip_address VARCHAR(64) NULL,
  mac_address VARCHAR(32) NULL,
  serial_port VARCHAR(64) NULL,
  firmware_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  pin_assignments_json JSON NOT NULL,
  sensor_config_json JSON NOT NULL,
  relay_config_json JSON NOT NULL,
  last_seen_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS scada_systems (
  system_id VARCHAR(64) PRIMARY KEY,
  block_code VARCHAR(32) NOT NULL,
  system_name VARCHAR(96) NOT NULL,
  controller_tag VARCHAR(64) NOT NULL,
  operating_mode VARCHAR(16) NOT NULL,
  flow_direction VARCHAR(16) NOT NULL,
  pump_state VARCHAR(16) NOT NULL,
  suction_valve VARCHAR(16) NOT NULL,
  discharge_valve VARCHAR(16) NOT NULL,
  outlet_valve VARCHAR(16) NOT NULL,
  snapshot_json JSON NOT NULL,
  updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_snapshots (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  recorded_at VARCHAR(40) NOT NULL,
  system_id VARCHAR(64) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  board_type VARCHAR(32) NOT NULL,
  transport VARCHAR(24) NOT NULL,
  voltage_v DOUBLE NOT NULL,
  current_a DOUBLE NOT NULL,
  power_kw DOUBLE NOT NULL,
  power_factor DOUBLE NOT NULL DEFAULT 0.85,
  source_tank_pct DOUBLE NOT NULL,
  dest_tank_pct DOUBLE NOT NULL,
  ultrasonic_cm DOUBLE NULL,
  flow_rate_lpm DOUBLE NOT NULL DEFAULT 0,
  pump_state VARCHAR(16) NOT NULL,
  hardware_status VARCHAR(16) NOT NULL,
  INDEX idx_telemetry_system_time (system_id, recorded_at)
);

CREATE TABLE IF NOT EXISTS valve_event_logs (
  id VARCHAR(64) PRIMARY KEY,
  recorded_at VARCHAR(40) NOT NULL,
  operator_id VARCHAR(64) NOT NULL,
  system_id VARCHAR(64) NOT NULL,
  valve_tag VARCHAR(24) NOT NULL,
  action VARCHAR(16) NOT NULL,
  snapshot_json JSON NOT NULL,
  INDEX idx_valve_time (recorded_at)
);

CREATE TABLE IF NOT EXISTS alarms (
  id VARCHAR(64) PRIMARY KEY,
  created_at VARCHAR(40) NOT NULL,
  system_id VARCHAR(64) NULL,
  category VARCHAR(48) NULL,
  severity VARCHAR(16) NOT NULL,
  equipment_id VARCHAR(64) NOT NULL,
  description TEXT NOT NULL,
  status VARCHAR(24) NOT NULL
);

CREATE TABLE IF NOT EXISTS ota_releases (
  release_id VARCHAR(64) PRIMARY KEY,
  board_type VARCHAR(32) NOT NULL,
  version VARCHAR(32) NOT NULL,
  filename VARCHAR(128) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  size_bytes INT NOT NULL,
  release_notes TEXT NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS ota_jobs (
  job_id VARCHAR(64) PRIMARY KEY,
  device_id VARCHAR(64) NOT NULL,
  release_id VARCHAR(64) NOT NULL,
  board_type VARCHAR(32) NOT NULL,
  target_version VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL,
  progress_pct INT NOT NULL DEFAULT 0,
  error_message TEXT NULL,
  updated_at VARCHAR(40) NOT NULL
);
