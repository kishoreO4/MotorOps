from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional


class DatabaseAdapter(ABC):
    """Unified persistence contract implemented by Local SQLite, MySQL, Supabase, Firebase, and Google Sheets."""

    provider_name: str = "abstract"

    @abstractmethod
    def init(self) -> None:
        raise NotImplementedError

    @abstractmethod
    def close(self) -> None:
        raise NotImplementedError

    @abstractmethod
    def healthcheck(self) -> Dict[str, Any]:
        raise NotImplementedError

    # Users
    @abstractmethod
    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def upsert_user(self, user: Dict[str, Any]) -> None:
        raise NotImplementedError

    # Devices (Universal HAL)
    @abstractmethod
    def list_devices(self) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def delete_device(self, device_id: str) -> bool:
        raise NotImplementedError

    # SCADA Systems
    @abstractmethod
    def list_systems(self) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    # Sensor Readings & History
    @abstractmethod
    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        raise NotImplementedError

    # Valve Events & Alarms
    @abstractmethod
    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        raise NotImplementedError

    # OTA Releases & Deployment Jobs
    @abstractmethod
    def save_ota_release(self, release: Dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def save_ota_job(self, job: Dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        raise NotImplementedError
