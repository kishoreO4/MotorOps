from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from .base import DatabaseAdapter


class LocalSQLiteAdapter(DatabaseAdapter):
    """Offline-capable local SQLite persistence adapter (also caches cloud mode writes)."""

    provider_name = "local"

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._conn: Optional[sqlite3.Connection] = None

    def init(self) -> None:
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row
            cur = self._conn.cursor()
            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS devices (
                    device_id TEXT PRIMARY KEY,
                    pairing_code TEXT UNIQUE NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS systems (
                    system_id TEXT PRIMARY KEY,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    system_id TEXT NOT NULL,
                    recorded_at TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS valve_logs (
                    id TEXT PRIMARY KEY,
                    recorded_at TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS alarms (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ota_releases (
                    release_id TEXT PRIMARY KEY,
                    board_type TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ota_jobs (
                    job_id TEXT PRIMARY KEY,
                    device_id TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    data_json TEXT NOT NULL
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    def _require_conn(self) -> sqlite3.Connection:
        if self._conn is None:
            self.init()
        assert self._conn is not None
        return self._conn

    def healthcheck(self) -> Dict[str, Any]:
        conn = self._require_conn()
        with self._lock:
            conn.execute("SELECT 1")
        return {"provider": self.provider_name, "ok": True, "path": self.db_path}

    # Users
    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute(
                "SELECT data_json FROM users WHERE lower(username) = lower(?)", (username.strip(),)
            ).fetchall()
            users = [json.loads(r["data_json"]) for r in rows]
            if user_tier:
                for u in users:
                    if u.get("user_tier") == user_tier:
                        return u
                return None
            return users[0] if users else None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            row = conn.execute("SELECT data_json FROM users WHERE id = ?", (user_id,)).fetchone()
            return json.loads(row["data_json"]) if row else None

    def upsert_user(self, user: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                """
                INSERT INTO users (id, username, data_json) VALUES (?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET username=excluded.username, data_json=excluded.data_json
                """,
                (user["id"], user["username"], json.dumps(user)),
            )
            conn.commit()

    # Devices
    def list_devices(self) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute("SELECT data_json FROM devices ORDER BY rowid DESC").fetchall()
            return [json.loads(r["data_json"]) for r in rows]

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        conn = self._require_conn()
        key = device_id.strip()
        with self._lock:
            row = conn.execute(
                "SELECT data_json FROM devices WHERE upper(device_id) = upper(?) OR upper(pairing_code) = upper(?)",
                (key, key),
            ).fetchone()
            return json.loads(row["data_json"]) if row else None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                """
                INSERT INTO devices (device_id, pairing_code, data_json) VALUES (?, ?, ?)
                ON CONFLICT(device_id) DO UPDATE SET
                  pairing_code=excluded.pairing_code,
                  data_json=excluded.data_json
                """,
                (device["device_id"], device["pairing_code"], json.dumps(device)),
            )
            conn.commit()
        return device

    def delete_device(self, device_id: str) -> bool:
        conn = self._require_conn()
        with self._lock:
            cur = conn.execute(
                "DELETE FROM devices WHERE upper(device_id) = upper(?) OR upper(pairing_code) = upper(?)",
                (device_id, device_id),
            )
            conn.commit()
            return cur.rowcount > 0

    # Systems
    def list_systems(self) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute("SELECT data_json FROM systems").fetchall()
            return [json.loads(r["data_json"]) for r in rows]

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            row = conn.execute(
                "SELECT data_json FROM systems WHERE system_id = ?", (system_id,)
            ).fetchone()
            return json.loads(row["data_json"]) if row else None

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                """
                INSERT INTO systems (system_id, data_json) VALUES (?, ?)
                ON CONFLICT(system_id) DO UPDATE SET data_json=excluded.data_json
                """,
                (system["system_id"], json.dumps(system)),
            )
            conn.commit()
        return system

    # Telemetry
    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                "INSERT INTO telemetry (system_id, recorded_at, data_json) VALUES (?, ?, ?)",
                (sample["system_id"], sample["recorded_at"], json.dumps(sample)),
            )
            conn.commit()

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute(
                "SELECT data_json FROM telemetry WHERE system_id = ? ORDER BY id DESC LIMIT ?",
                (system_id, max(1, min(1000, limit))),
            ).fetchall()
            return [json.loads(r["data_json"]) for r in reversed(rows)]

    # Valve Logs & Alarms
    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                "INSERT OR REPLACE INTO valve_logs (id, recorded_at, data_json) VALUES (?, ?, ?)",
                (entry["id"], entry["recorded_at"], json.dumps(entry)),
            )
            conn.commit()

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute(
                "SELECT data_json FROM valve_logs ORDER BY recorded_at DESC LIMIT ?",
                (max(1, min(1000, limit)),),
            ).fetchall()
            return [json.loads(r["data_json"]) for r in rows]

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                "INSERT OR REPLACE INTO alarms (id, created_at, data_json) VALUES (?, ?, ?)",
                (alarm["id"], alarm["created_at"], json.dumps(alarm)),
            )
            conn.commit()

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            rows = conn.execute(
                "SELECT data_json FROM alarms ORDER BY created_at DESC LIMIT ?",
                (max(1, min(500, limit)),),
            ).fetchall()
            return [json.loads(r["data_json"]) for r in rows]

    # OTA Releases & Jobs
    def save_ota_release(self, release: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                """
                INSERT OR REPLACE INTO ota_releases (release_id, board_type, data_json)
                VALUES (?, ?, ?)
                """,
                (release["release_id"], release["board_type"], json.dumps(release)),
            )
            conn.commit()

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            if board_type:
                rows = conn.execute(
                    "SELECT data_json FROM ota_releases WHERE upper(board_type) = upper(?) ORDER BY rowid DESC",
                    (board_type,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT data_json FROM ota_releases ORDER BY rowid DESC").fetchall()
            return [json.loads(r["data_json"]) for r in rows]

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            row = conn.execute(
                "SELECT data_json FROM ota_releases WHERE release_id = ?", (release_id,)
            ).fetchone()
            return json.loads(row["data_json"]) if row else None

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        conn = self._require_conn()
        with self._lock:
            conn.execute(
                """
                INSERT OR REPLACE INTO ota_jobs (job_id, device_id, updated_at, data_json)
                VALUES (?, ?, ?, ?)
                """,
                (job["job_id"], job["device_id"], job["updated_at"], json.dumps(job)),
            )
            conn.commit()

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        conn = self._require_conn()
        with self._lock:
            if device_id:
                rows = conn.execute(
                    "SELECT data_json FROM ota_jobs WHERE upper(device_id) = upper(?) ORDER BY updated_at DESC",
                    (device_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT data_json FROM ota_jobs ORDER BY updated_at DESC").fetchall()
            return [json.loads(r["data_json"]) for r in rows]
