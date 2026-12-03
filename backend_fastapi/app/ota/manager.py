from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..db.manager import DatabaseManager
from ..hal.boards import resolve_board_profile


class OtaManager:
    """Handles firmware storage, SHA-256 verification, capability checks, and OTA progress tracking."""

    def __init__(self, storage_dir: str, db: DatabaseManager) -> None:
        self.storage_dir = Path(storage_dir)
        self.db = db

    def init(self) -> None:
        self.storage_dir.mkdir(parents=True, exist_ok=True)

    def get_board_ota_capability(self, board_type: str) -> Dict[str, Any]:
        profile = resolve_board_profile(board_type)
        return {
            "board_id": profile.board_id,
            "display_name": profile.display_name,
            "native_ota_supported": profile.native_ota_supported,
            "requires_external_module": profile.requires_external_module_for_ota,
            "ota_method": profile.ota_method,
            "recommended_external_bridge": profile.recommended_external_bridge,
        }

    def register_release(
        self,
        board_type: str,
        version: str,
        filename: str,
        firmware_bytes: bytes,
        created_by: str,
        release_notes: str = "",
    ) -> Dict[str, Any]:
        if not firmware_bytes:
            raise ValueError("Firmware binary cannot be empty.")
        profile = resolve_board_profile(board_type)
        sha256 = hashlib.sha256(firmware_bytes).hexdigest()
        release_id = f"OTA-{secrets.token_hex(4).upper()}"
        safe_name = Path(filename or f"{profile.board_id.lower()}-{version}.bin").name
        file_path = self.storage_dir / f"{release_id}_{safe_name}"
        file_path.write_bytes(firmware_bytes)

        release = {
            "release_id": release_id,
            "board_type": profile.board_id,
            "version": version.strip(),
            "filename": safe_name,
            "stored_path": str(file_path),
            "sha256": sha256,
            "size_bytes": len(firmware_bytes),
            "release_notes": release_notes,
            "created_by": created_by,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self.db.save_ota_release(release)
        return release

    def get_release_binary(self, release_id: str) -> Optional[bytes]:
        rel = self.db.get_ota_release(release_id)
        if not rel:
            return None
        path = Path(rel["stored_path"])
        if not path.exists():
            return None
        return path.read_bytes()

    def deploy_to_device(
        self,
        device_id: str,
        release_id: str,
        use_external_bridge: bool = False,
    ) -> Dict[str, Any]:
        device = self.db.get_device(device_id)
        if not device:
            raise KeyError(f"Device '{device_id}' not found.")
        release = self.db.get_ota_release(release_id)
        if not release:
            raise KeyError(f"OTA release '{release_id}' not found.")

        profile = resolve_board_profile(device.get("board_type", "ESP32"))
        if profile.board_id != release["board_type"]:
            raise ValueError(
                f"Board mismatch: device is {profile.board_id} but firmware release targets {release['board_type']}."
            )

        if not profile.native_ota_supported and not use_external_bridge:
            raise PermissionError(
                f"Board {profile.board_id} does not support native wireless OTA. "
                f"Use USB Serial flashing or attach {profile.recommended_external_bridge} and enable use_external_bridge=true."
            )

        job = {
            "job_id": f"JOB-{secrets.token_hex(4).upper()}",
            "device_id": device["device_id"],
            "release_id": release["release_id"],
            "board_type": profile.board_id,
            "target_version": release["version"],
            "sha256": release["sha256"],
            "download_path": f"/api/ota/download/{release['release_id']}",
            "delivery_mode": (
                "EXTERNAL_WIFI_BRIDGE" if not profile.native_ota_supported else "NATIVE_WIRELESS_OTA"
            ),
            "status": "QUEUED",
            "progress_pct": 0,
            "error_message": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self.db.save_ota_job(job)
        return job

    def update_progress(
        self,
        device_id: str,
        job_id: str,
        status: str,
        progress_pct: int,
        error_message: Optional[str] = None,
        firmware_version: Optional[str] = None,
    ) -> Dict[str, Any]:
        jobs = self.db.list_ota_jobs(device_id)
        existing = next((j for j in jobs if j["job_id"] == job_id), None)
        if not existing:
            raise KeyError(f"OTA job '{job_id}' not found for device '{device_id}'.")
        updated = {
            **existing,
            "status": status,
            "progress_pct": max(0, min(100, progress_pct)),
            "error_message": error_message,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self.db.save_ota_job(updated)

        if status == "VERIFIED":
            dev = self.db.get_device(device_id)
            if dev:
                dev["firmware_version"] = firmware_version or existing["target_version"]
                dev["last_seen_at"] = datetime.now(timezone.utc).isoformat()
                self.db.upsert_device(dev)
        return updated

    def list_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        return self.db.list_ota_jobs(device_id)
