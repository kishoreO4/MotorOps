from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..config import Settings
from .base import DatabaseAdapter
from .firebase_adapter import FirebaseDatabaseAdapter
from .google_sheets_adapter import GoogleSheetsDatabaseAdapter
from .local_adapter import LocalSQLiteAdapter
from .mysql_adapter import MySQLDatabaseAdapter
from .supabase_adapter import SupabaseDatabaseAdapter


def create_adapter_for_name(name: str, cfg: Settings) -> DatabaseAdapter:
    clean = name.strip().lower()
    if clean == "mysql":
        schema_path = str(Path(__file__).resolve().parents[3] / "backend" / "db" / "mysql_schema.sql")
        return MySQLDatabaseAdapter(
            host=cfg.mysql_host,
            port=cfg.mysql_port,
            user=cfg.mysql_user,
            password=cfg.mysql_password,
            database=cfg.mysql_database,
            schema_sql_path=schema_path,
        )
    if clean == "supabase":
        return SupabaseDatabaseAdapter(cfg.supabase_url, cfg.supabase_service_role_key)
    if clean == "firebase":
        return FirebaseDatabaseAdapter(cfg.firebase_database_url, cfg.firebase_auth_token)
    if clean == "google_sheets":
        return GoogleSheetsDatabaseAdapter(
            cfg.google_sheets_spreadsheet_id, cfg.google_service_account_json
        )
    return LocalSQLiteAdapter(cfg.local_db_path)


class DatabaseManager:
    """
    Database-independent orchestrator with primary provider switching, multi-cloud mirroring,
    and an automatic persistent offline write-ahead queue.
    """

    def __init__(
        self,
        cfg: Settings,
        primary_override: Optional[DatabaseAdapter] = None,
        mirrors_override: Optional[List[DatabaseAdapter]] = None,
    ) -> None:
        self.cfg = cfg
        self.local_cache = LocalSQLiteAdapter(cfg.local_db_path)
        self.primary: DatabaseAdapter = (
            primary_override
            if primary_override is not None
            else create_adapter_for_name(cfg.db_provider, cfg)
        )
        if mirrors_override is not None:
            self.mirrors = mirrors_override
        else:
            self.mirrors = [
                create_adapter_for_name(p, cfg)
                for p in cfg.cloud_sync_providers
                if p != cfg.db_provider
            ]
        self._queue_path = Path(cfg.offline_queue_path)
        self._queue_lock = threading.RLock()
        self._offline_queue: List[Dict[str, Any]] = []

    def init(self) -> None:
        self.local_cache.init()
        self._load_queue()
        if self.primary is not self.local_cache:
            try:
                self.primary.init()
            except Exception:
                # Keep server bootable offline using local_cache as resilient store
                pass
        for m in self.mirrors:
            try:
                m.init()
            except Exception:
                pass

    def close(self) -> None:
        self.local_cache.close()
        if self.primary is not self.local_cache:
            try:
                self.primary.close()
            except Exception:
                pass
        for m in self.mirrors:
            try:
                m.close()
            except Exception:
                pass

    def _load_queue(self) -> None:
        self._queue_path.parent.mkdir(parents=True, exist_ok=True)
        if self._queue_path.exists():
            try:
                raw = json.loads(self._queue_path.read_text(encoding="utf-8"))
                self._offline_queue = raw if isinstance(raw, list) else []
            except Exception:
                self._offline_queue = []

    def _save_queue(self) -> None:
        self._queue_path.parent.mkdir(parents=True, exist_ok=True)
        self._queue_path.write_text(json.dumps(self._offline_queue, indent=2), encoding="utf-8")

    def _enqueue(self, provider: str, method: str, payload: Dict[str, Any]) -> None:
        with self._queue_lock:
            self._offline_queue.append({"provider": provider, "method": method, "payload": payload})
            if len(self._offline_queue) > 2000:
                self._offline_queue = self._offline_queue[-2000:]
            self._save_queue()

    def _dispatch_write(self, method: str, payload: Dict[str, Any]) -> None:
        getattr(self.local_cache, method)(payload)
        targets: List[DatabaseAdapter] = []
        if self.primary.provider_name != "local":
            targets.append(self.primary)
        targets.extend(self.mirrors)

        for adapter in targets:
            try:
                getattr(adapter, method)(payload)
            except Exception:
                self._enqueue(adapter.provider_name, method, payload)

    def flush_offline_queue(self) -> Dict[str, int]:
        with self._queue_lock:
            if not self._offline_queue:
                return {"flushed": 0, "remaining": 0}
            targets = {a.provider_name: a for a in [self.primary, *self.mirrors]}
            remaining: List[Dict[str, Any]] = []
            flushed = 0
            for item in self._offline_queue:
                adapter = targets.get(item["provider"])
                if not adapter:
                    continue
                try:
                    getattr(adapter, item["method"])(item["payload"])
                    flushed += 1
                except Exception:
                    remaining.append(item)
            self._offline_queue = remaining
            self._save_queue()
            return {"flushed": flushed, "remaining": len(remaining)}

    def queue_size(self) -> int:
        with self._queue_lock:
            return len(self._offline_queue)

    def switch_provider(self, provider_name: str, sync_mirrors: Optional[List[str]] = None) -> Dict[str, Any]:
        new_primary = create_adapter_for_name(provider_name, self.cfg)
        self.cfg.db_provider = provider_name.strip().lower()
        try:
            new_primary.init()
            ok = True
            err = None
        except Exception as exc:
            ok = False
            err = str(exc)
        self.primary = new_primary
        if sync_mirrors is not None:
            self.cfg.cloud_sync_providers = [m.strip().lower() for m in sync_mirrors if m.strip()]
            self.mirrors = [
                create_adapter_for_name(m, self.cfg)
                for m in self.cfg.cloud_sync_providers
                if m != self.cfg.db_provider
            ]
        return {
            "provider": self.primary.provider_name,
            "connected": ok,
            "error": err,
            "mirrors": [m.provider_name for m in self.mirrors],
        }

    # Reads prefer primary, falling back to offline local cache cleanly
    def _read(self, method: str, *args: Any, **kwargs: Any) -> Any:
        if self.primary.provider_name != "local":
            try:
                res = getattr(self.primary, method)(*args, **kwargs)
                if res:
                    return res
            except Exception:
                pass
        return getattr(self.local_cache, method)(*args, **kwargs)

    def healthcheck(self) -> Dict[str, Any]:
        providers: List[Dict[str, Any]] = [self.local_cache.healthcheck()]
        if self.primary.provider_name != "local":
            try:
                providers.append(self.primary.healthcheck())
            except Exception as exc:
                providers.append({"provider": self.primary.provider_name, "ok": False, "error": str(exc)})
        for m in self.mirrors:
            try:
                providers.append(m.healthcheck())
            except Exception as exc:
                providers.append({"provider": m.provider_name, "ok": False, "error": str(exc)})
        return {
            "active_provider": self.primary.provider_name,
            "mirrors": [m.provider_name for m in self.mirrors],
            "offline_queue_size": self.queue_size(),
            "providers": providers,
        }

    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        return self._read("get_user_by_username", username, user_tier)

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        return self._read("get_user_by_id", user_id)

    def upsert_user(self, user: Dict[str, Any]) -> None:
        self._dispatch_write("upsert_user", user)

    def list_devices(self) -> List[Dict[str, Any]]:
        return self._read("list_devices")

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        return self._read("get_device", device_id)

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        self._dispatch_write("upsert_device", device)
        return device

    def delete_device(self, device_id: str) -> bool:
        deleted = self.local_cache.delete_device(device_id)
        if self.primary.provider_name != "local":
            try:
                deleted = self.primary.delete_device(device_id) or deleted
            except Exception:
                pass
        return deleted

    def list_systems(self) -> List[Dict[str, Any]]:
        return self._read("list_systems")

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        return self._read("get_system", system_id)

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        self._dispatch_write("upsert_system", system)
        return system

    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        self._dispatch_write("append_telemetry", sample)

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        return self._read("list_telemetry", system_id, limit)

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        self._dispatch_write("append_valve_log", entry)

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        return self._read("list_valve_logs", limit)

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        self._dispatch_write("append_alarm", alarm)

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        return self._read("list_alarms", limit)

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        self._dispatch_write("save_ota_release", release)

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        return self._read("list_ota_releases", board_type)

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        return self._read("get_ota_release", release_id)

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        self._dispatch_write("save_ota_job", job)

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        return self._read("list_ota_jobs", device_id)
