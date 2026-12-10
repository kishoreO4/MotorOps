from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from .base import DatabaseAdapter


class GoogleSheetsDatabaseAdapter(DatabaseAdapter):
    """Google Sheets adapter for sensor telemetry logging, valve history, and audit records."""

    provider_name = "google_sheets"
    SCOPES = ["https://www.googleapis.com/auth/spreadsheets"]

    def __init__(
        self,
        spreadsheet_id: str,
        service_account_json_path: str,
        sheets_service: Any = None,
    ) -> None:
        self.spreadsheet_id = spreadsheet_id.strip()
        self.service_account_json_path = service_account_json_path.strip()
        self._service = sheets_service

    def _build_service(self) -> Any:
        if self._service is not None:
            return self._service
        if not self.spreadsheet_id or not self.service_account_json_path:
            raise RuntimeError("GOOGLE_SHEETS_SPREADSHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON must be set.")
        from google.oauth2 import service_account
        from googleapiclient.discovery import build

        raw_sa = self.service_account_json_path
        if raw_sa.startswith("{"):
            creds = service_account.Credentials.from_service_account_info(
                json.loads(raw_sa), scopes=self.SCOPES
            )
        else:
            creds = service_account.Credentials.from_service_account_file(
                str(Path(raw_sa)), scopes=self.SCOPES
            )
        self._service = build("sheets", "v4", credentials=creds, cache_discovery=False)
        return self._service

    def init(self) -> None:
        self._build_service()

    def close(self) -> None:
        self._service = None

    def healthcheck(self) -> Dict[str, Any]:
        if not self.spreadsheet_id or not self.service_account_json_path:
            return {"provider": self.provider_name, "ok": False, "reason": "Missing Google Sheets config"}
        svc = self._build_service()
        meta = svc.spreadsheets().get(spreadsheetId=self.spreadsheet_id).execute()
        return {
            "provider": self.provider_name,
            "ok": True,
            "spreadsheet_title": meta.get("properties", {}).get("title", "MotorOps Sheet"),
        }

    def _append_row(self, tab_range: str, values: List[Any]) -> None:
        svc = self._build_service()
        svc.spreadsheets().values().append(
            spreadsheetId=self.spreadsheet_id,
            range=tab_range,
            valueInputOption="USER_ENTERED",
            insertDataOption="INSERT_ROWS",
            body={"values": [values]},
        ).execute()

    def _read_rows(self, tab_range: str) -> List[List[Any]]:
        svc = self._build_service()
        res = (
            svc.spreadsheets()
            .values()
            .get(spreadsheetId=self.spreadsheet_id, range=tab_range)
            .execute()
        )
        return res.get("values", [])

    # Google Sheets serves primarily as a cloud historical ledger; key-value queries fall back cleanly when not populated.
    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        return None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        return None

    def upsert_user(self, user: Dict[str, Any]) -> None:
        return None

    def list_devices(self) -> List[Dict[str, Any]]:
        rows = self._read_rows("Devices!A2:H100")
        out = []
        for r in rows:
            if len(r) >= 4:
                out.append(
                    {
                        "device_id": r[0],
                        "pairing_code": r[1],
                        "name": r[2],
                        "board_type": r[3],
                        "transport": r[4] if len(r) > 4 else "HTTP",
                        "firmware_version": r[5] if len(r) > 5 else "1.0.0",
                        "last_seen_at": r[6] if len(r) > 6 else "",
                    }
                )
        return out

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        key = device_id.upper()
        for dev in self.list_devices():
            if dev["device_id"].upper() == key or dev["pairing_code"].upper() == key:
                return dev
        return None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        self._append_row(
            "Devices!A:G",
            [
                device["device_id"],
                device["pairing_code"],
                device["name"],
                device["board_type"],
                device.get("transport", "HTTP"),
                device.get("firmware_version", "1.0.0"),
                device["last_seen_at"],
            ],
        )
        return device

    def delete_device(self, device_id: str) -> bool:
        return False

    def list_systems(self) -> List[Dict[str, Any]]:
        return []

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        return None

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        return system

    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        self._append_row(
            "Telemetry!A:M",
            [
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
                sample["pump_state"],
                sample.get("hardware_status", "NORMAL"),
            ],
        )

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        rows = self._read_rows("Telemetry!A2:M500")
        matched: List[Dict[str, Any]] = []
        for r in rows:
            if len(r) >= 12 and r[1] == system_id:
                matched.append(
                    {
                        "recorded_at": r[0],
                        "system_id": r[1],
                        "device_id": r[2],
                        "board_type": r[3],
                        "transport": r[4],
                        "voltage_v": float(r[5]),
                        "current_a": float(r[6]),
                        "power_kw": float(r[7]),
                        "power_factor": float(r[8]),
                        "source_tank_pct": float(r[9]),
                        "dest_tank_pct": float(r[10]),
                        "pump_state": r[11],
                        "hardware_status": r[12] if len(r) > 12 else "NORMAL",
                    }
                )
        return matched[-limit:]

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        self._append_row(
            "ValveEvents!A:F",
            [
                entry["recorded_at"],
                entry["id"],
                entry["system_id"],
                entry["operator_id"],
                entry["valve_tag"],
                entry["action"],
            ],
        )

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        rows = self._read_rows("ValveEvents!A2:F200")
        out = [
            {
                "recorded_at": r[0],
                "id": r[1],
                "system_id": r[2],
                "operator_id": r[3],
                "valve_tag": r[4],
                "action": r[5],
            }
            for r in rows
            if len(r) >= 6
        ]
        return list(reversed(out))[:limit]

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        self._append_row(
            "Alarms!A:F",
            [
                alarm["created_at"],
                alarm["id"],
                alarm["severity"],
                alarm["equipment_id"],
                alarm["description"],
                alarm["status"],
            ],
        )

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        rows = self._read_rows("Alarms!A2:F200")
        out = [
            {
                "created_at": r[0],
                "id": r[1],
                "severity": r[2],
                "equipment_id": r[3],
                "description": r[4],
                "status": r[5],
            }
            for r in rows
            if len(r) >= 6
        ]
        return list(reversed(out))[:limit]

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        return None

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        return []

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        return None

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        self._append_row(
            "OtaHistory!A:F",
            [
                job["updated_at"],
                job["job_id"],
                job["device_id"],
                job["board_type"],
                job["target_version"],
                job["status"],
            ],
        )

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        return []
