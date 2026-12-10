from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx

from .base import DatabaseAdapter


class FirebaseDatabaseAdapter(DatabaseAdapter):
    """Firebase Realtime Database REST adapter for real-time sync & cloud storage."""

    provider_name = "firebase"

    def __init__(
        self,
        database_url: str,
        auth_token: str = "",
        client: Optional[httpx.Client] = None,
    ) -> None:
        self.database_url = database_url.rstrip("/")
        self.auth_token = auth_token.strip()
        self._client = client or httpx.Client(timeout=6.0)
        self._owns_client = client is None

    def init(self) -> None:
        if not self.database_url:
            raise RuntimeError("FIREBASE_DATABASE_URL must be configured.")

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def _url(self, node_path: str) -> str:
        clean = node_path.strip("/")
        base = f"{self.database_url}/motorops/{clean}.json"
        if self.auth_token:
            return f"{base}?auth={self.auth_token}"
        return base

    def healthcheck(self) -> Dict[str, Any]:
        if not self.database_url:
            return {"provider": self.provider_name, "ok": False, "reason": "Missing FIREBASE_DATABASE_URL"}
        res = self._client.get(self._url("health"))
        return {"provider": self.provider_name, "ok": res.status_code < 400, "status": res.status_code}

    def _get_dict(self, node_path: str) -> Dict[str, Any]:
        res = self._client.get(self._url(node_path))
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, dict) else {}

    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        users = self._get_dict("users")
        target = username.strip().lower()
        for rec in users.values():
            if not isinstance(rec, dict) or str(rec.get("username", "")).lower() != target:
                continue
            if user_tier and rec.get("user_tier") != user_tier:
                continue
            return rec
        return None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        res = self._client.get(self._url(f"users/{user_id}"))
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, dict) else None

    def upsert_user(self, user: Dict[str, Any]) -> None:
        self._client.put(self._url(f"users/{user['id']}"), json=user).raise_for_status()

    def list_devices(self) -> List[Dict[str, Any]]:
        return list(self._get_dict("devices").values())

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        key = device_id.strip().upper()
        for dev in self.list_devices():
            if str(dev.get("device_id", "")).upper() == key or str(dev.get("pairing_code", "")).upper() == key:
                return dev
        return None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        self._client.put(self._url(f"devices/{device['device_id']}"), json=device).raise_for_status()
        return device

    def delete_device(self, device_id: str) -> bool:
        res = self._client.delete(self._url(f"devices/{device_id}"))
        return res.status_code < 400

    def list_systems(self) -> List[Dict[str, Any]]:
        return list(self._get_dict("scada_systems").values())

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        res = self._client.get(self._url(f"scada_systems/{system_id}"))
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, dict) else None

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        self._client.put(
            self._url(f"scada_systems/{system['system_id']}"), json=system
        ).raise_for_status()
        return system

    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        sys_id = sample["system_id"]
        self._client.post(self._url(f"telemetry/{sys_id}"), json=sample).raise_for_status()
        self._client.put(self._url(f"live_latest/{sys_id}"), json=sample).raise_for_status()

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        rows = list(self._get_dict(f"telemetry/{system_id}").values())
        return rows[-limit:]

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        self._client.put(self._url(f"valve_logs/{entry['id']}"), json=entry).raise_for_status()

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        rows = list(self._get_dict("valve_logs").values())
        rows.sort(key=lambda r: str(r.get("recorded_at", "")), reverse=True)
        return rows[:limit]

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        self._client.put(self._url(f"alarms/{alarm['id']}"), json=alarm).raise_for_status()

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        rows = list(self._get_dict("alarms").values())
        rows.sort(key=lambda r: str(r.get("created_at", "")), reverse=True)
        return rows[:limit]

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        self._client.put(
            self._url(f"ota_releases/{release['release_id']}"), json=release
        ).raise_for_status()

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        rows = list(self._get_dict("ota_releases").values())
        if board_type:
            rows = [r for r in rows if str(r.get("board_type", "")).upper() == board_type.upper()]
        rows.sort(key=lambda r: str(r.get("created_at", "")), reverse=True)
        return rows

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        res = self._client.get(self._url(f"ota_releases/{release_id}"))
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, dict) else None

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        self._client.put(self._url(f"ota_jobs/{job['job_id']}"), json=job).raise_for_status()

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        rows = list(self._get_dict("ota_jobs").values())
        if device_id:
            rows = [r for r in rows if str(r.get("device_id", "")).upper() == device_id.upper()]
        rows.sort(key=lambda r: str(r.get("updated_at", "")), reverse=True)
        return rows
