from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

import pymysql
from pymysql.cursors import DictCursor

from .base import DatabaseAdapter


class MySQLDatabaseAdapter(DatabaseAdapter):
    """MySQL adapter implementing the MotorOps DatabaseAdapter interface."""

    provider_name = "mysql"

    def __init__(
        self,
        host: str,
        port: int,
        user: str,
        password: str,
        database: str,
        schema_sql_path: Optional[str] = None,
    ) -> None:
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self.database = database
        self.schema_sql_path = schema_sql_path
        self._lock = threading.RLock()
        self._conn: Optional[pymysql.connections.Connection] = None

    def _connect(self) -> pymysql.connections.Connection:
        if self._conn is not None:
            try:
                self._conn.ping(reconnect=True)
                return self._conn
            except Exception:
                self._conn = None
        self._conn = pymysql.connect(
            host=self.host,
            port=self.port,
            user=self.user,
            password=self.password,
            database=self.database,
            charset="utf8mb4",
            autocommit=True,
            cursorclass=DictCursor,
            connect_timeout=5,
        )
        return self._conn

    def init(self) -> None:
        conn = self._connect()
        if self.schema_sql_path and Path(self.schema_sql_path).exists():
            sql_text = Path(self.schema_sql_path).read_text(encoding="utf-8")
            with self._lock, conn.cursor() as cur:
                for stmt in [s.strip() for s in sql_text.split(";") if s.strip()]:
                    cur.execute(stmt)

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    def healthcheck(self) -> Dict[str, Any]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT 1 AS ok")
            cur.fetchone()
        return {"provider": self.provider_name, "ok": True, "host": self.host, "database": self.database}

    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            if user_tier:
                cur.execute(
                    "SELECT * FROM users WHERE LOWER(username) = LOWER(%s) AND user_tier = %s LIMIT 1",
                    (username.strip(), user_tier),
                )
            else:
                cur.execute(
                    "SELECT * FROM users WHERE LOWER(username) = LOWER(%s) LIMIT 1",
                    (username.strip(),),
                )
            return cur.fetchone()

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT * FROM users WHERE id = %s LIMIT 1", (user_id,))
            return cur.fetchone()

    def upsert_user(self, user: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO users (id, username, operator_id, password_hash, role, user_tier, facility_access, created_at, last_login_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                  username=VALUES(username),
                  operator_id=VALUES(operator_id),
                  password_hash=VALUES(password_hash),
                  role=VALUES(role),
                  user_tier=VALUES(user_tier),
                  facility_access=VALUES(facility_access),
                  last_login_at=VALUES(last_login_at)
                """,
                (
                    user["id"],
                    user["username"],
                    user["operator_id"],
                    user["password_hash"],
                    user["role"],
                    user["user_tier"],
                    user.get("facility_access", "MotorOps Workspace"),
                    user["created_at"],
                    user.get("last_login_at"),
                ),
            )

    def list_devices(self) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT * FROM devices ORDER BY last_seen_at DESC")
            rows = cur.fetchall()
        return [self._row_to_device(r) for r in rows]

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM devices WHERE UPPER(device_id) = UPPER(%s) OR UPPER(pairing_code) = UPPER(%s) LIMIT 1",
                (device_id, device_id),
            )
            row = cur.fetchone()
        return self._row_to_device(row) if row else None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO devices (
                  device_id, pairing_code, name, board_type, transport, system_id, house_id,
                  ip_address, mac_address, serial_port, firmware_version, enabled,
                  pin_assignments_json, sensor_config_json, relay_config_json, last_seen_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                  name=VALUES(name),
                  board_type=VALUES(board_type),
                  transport=VALUES(transport),
                  system_id=VALUES(system_id),
                  house_id=VALUES(house_id),
                  ip_address=VALUES(ip_address),
                  mac_address=VALUES(mac_address),
                  serial_port=VALUES(serial_port),
                  firmware_version=VALUES(firmware_version),
                  enabled=VALUES(enabled),
                  pin_assignments_json=VALUES(pin_assignments_json),
                  sensor_config_json=VALUES(sensor_config_json),
                  relay_config_json=VALUES(relay_config_json),
                  last_seen_at=VALUES(last_seen_at)
                """,
                (
                    device["device_id"],
                    device["pairing_code"],
                    device["name"],
                    device["board_type"],
                    device.get("transport", "HTTP"),
                    device.get("system_id"),
                    device.get("house_id"),
                    device.get("ip_address"),
                    device.get("mac_address"),
                    device.get("serial_port"),
                    device.get("firmware_version", "1.0.0"),
                    1 if device.get("enabled", True) else 0,
                    json.dumps(device.get("pin_assignments", [])),
                    json.dumps(device.get("sensor_config", {})),
                    json.dumps(device.get("relay_config", {})),
                    device["last_seen_at"],
                ),
            )
        return device

    def delete_device(self, device_id: str) -> bool:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                "DELETE FROM devices WHERE UPPER(device_id) = UPPER(%s) OR UPPER(pairing_code) = UPPER(%s)",
                (device_id, device_id),
            )
            return cur.rowcount > 0

    def list_systems(self) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT snapshot_json FROM scada_systems")
            rows = cur.fetchall()
        return [json.loads(r["snapshot_json"]) for r in rows]

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT snapshot_json FROM scada_systems WHERE system_id = %s LIMIT 1", (system_id,))
            row = cur.fetchone()
        return json.loads(row["snapshot_json"]) if row else None

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO scada_systems (
                  system_id, block_code, system_name, controller_tag, operating_mode, flow_direction,
                  pump_state, suction_valve, discharge_valve, outlet_valve, snapshot_json, updated_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                  block_code=VALUES(block_code),
                  system_name=VALUES(system_name),
                  controller_tag=VALUES(controller_tag),
                  operating_mode=VALUES(operating_mode),
                  flow_direction=VALUES(flow_direction),
                  pump_state=VALUES(pump_state),
                  suction_valve=VALUES(suction_valve),
                  discharge_valve=VALUES(discharge_valve),
                  outlet_valve=VALUES(outlet_valve),
                  snapshot_json=VALUES(snapshot_json),
                  updated_at=VALUES(updated_at)
                """,
                (
                    system["system_id"],
                    system["blockCode"],
                    system["systemName"],
                    system.get("controllerTag", "CTRL"),
                    system["operatingMode"],
                    system["flowDirection"],
                    system["pumpState"],
                    system["suctionValveState"],
                    system["dischargeValveState"],
                    system["outletValveState"],
                    json.dumps(system),
                    system.get("lastUpdated", ""),
                ),
            )
        return system

    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO telemetry_snapshots (
                  recorded_at, system_id, device_id, board_type, transport, voltage_v, current_a,
                  power_kw, power_factor, source_tank_pct, dest_tank_pct, ultrasonic_cm,
                  flow_rate_lpm, pump_state, hardware_status
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (
                    sample["recorded_at"],
                    sample["system_id"],
                    sample["device_id"],
                    sample.get("board_type", "ESP32"),
                    sample.get("transport", "HTTP"),
                    sample["voltage_v"],
                    sample["current_a"],
                    sample["power_kw"],
                    sample.get("power_factor", 0.85),
                    sample["source_tank_pct"],
                    sample["dest_tank_pct"],
                    sample.get("ultrasonic_cm"),
                    sample.get("flow_rate_lpm", 0.0),
                    sample["pump_state"],
                    sample.get("hardware_status", "NORMAL"),
                ),
            )

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM telemetry_snapshots WHERE system_id = %s ORDER BY id DESC LIMIT %s",
                (system_id, max(1, min(1000, limit))),
            )
            rows = cur.fetchall()
        return list(reversed(rows))

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO valve_event_logs (id, recorded_at, operator_id, system_id, valve_tag, action, snapshot_json)
                VALUES (%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE snapshot_json=VALUES(snapshot_json)
                """,
                (
                    entry["id"],
                    entry["recorded_at"],
                    entry["operator_id"],
                    entry["system_id"],
                    entry["valve_tag"],
                    entry["action"],
                    json.dumps(entry),
                ),
            )

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                "SELECT snapshot_json FROM valve_event_logs ORDER BY recorded_at DESC LIMIT %s",
                (max(1, min(1000, limit)),),
            )
            rows = cur.fetchall()
        return [json.loads(r["snapshot_json"]) for r in rows]

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO alarms (id, created_at, system_id, category, severity, equipment_id, description, status)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE status=VALUES(status)
                """,
                (
                    alarm["id"],
                    alarm["created_at"],
                    alarm.get("system_id"),
                    alarm.get("category"),
                    alarm["severity"],
                    alarm["equipment_id"],
                    alarm["description"],
                    alarm["status"],
                ),
            )

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT * FROM alarms ORDER BY created_at DESC LIMIT %s", (max(1, min(500, limit)),))
            return cur.fetchall()

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO ota_releases (release_id, board_type, version, filename, sha256, size_bytes, release_notes, created_by, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE release_notes=VALUES(release_notes)
                """,
                (
                    release["release_id"],
                    release["board_type"],
                    release["version"],
                    release["filename"],
                    release["sha256"],
                    release["size_bytes"],
                    release.get("release_notes", ""),
                    release["created_by"],
                    release["created_at"],
                ),
            )

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            if board_type:
                cur.execute(
                    "SELECT * FROM ota_releases WHERE UPPER(board_type) = UPPER(%s) ORDER BY created_at DESC",
                    (board_type,),
                )
            else:
                cur.execute("SELECT * FROM ota_releases ORDER BY created_at DESC")
            return cur.fetchall()

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute("SELECT * FROM ota_releases WHERE release_id = %s LIMIT 1", (release_id,))
            return cur.fetchone()

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO ota_jobs (job_id, device_id, release_id, board_type, target_version, status, progress_pct, error_message, updated_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                  status=VALUES(status),
                  progress_pct=VALUES(progress_pct),
                  error_message=VALUES(error_message),
                  updated_at=VALUES(updated_at)
                """,
                (
                    job["job_id"],
                    job["device_id"],
                    job["release_id"],
                    job["board_type"],
                    job["target_version"],
                    job["status"],
                    job.get("progress_pct", 0),
                    job.get("error_message"),
                    job["updated_at"],
                ),
            )

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        conn = self._connect()
        with self._lock, conn.cursor() as cur:
            if device_id:
                cur.execute(
                    "SELECT * FROM ota_jobs WHERE UPPER(device_id) = UPPER(%s) ORDER BY updated_at DESC",
                    (device_id,),
                )
            else:
                cur.execute("SELECT * FROM ota_jobs ORDER BY updated_at DESC")
            return cur.fetchall()

    @staticmethod
    def _row_to_device(r: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "device_id": r["device_id"],
            "pairing_code": r["pairing_code"],
            "name": r["name"],
            "board_type": r["board_type"],
            "transport": r["transport"],
            "system_id": r.get("system_id"),
            "house_id": r.get("house_id"),
            "ip_address": r.get("ip_address"),
            "mac_address": r.get("mac_address"),
            "serial_port": r.get("serial_port"),
            "firmware_version": r["firmware_version"],
            "enabled": bool(r["enabled"]),
            "pin_assignments": (
                json.loads(r["pin_assignments_json"])
                if isinstance(r["pin_assignments_json"], str)
                else r["pin_assignments_json"]
            ),
            "sensor_config": (
                json.loads(r["sensor_config_json"])
                if isinstance(r["sensor_config_json"], str)
                else r["sensor_config_json"]
            ),
            "relay_config": (
                json.loads(r["relay_config_json"])
                if isinstance(r["relay_config_json"], str)
                else r["relay_config_json"]
            ),
            "last_seen_at": r["last_seen_at"],
        }
