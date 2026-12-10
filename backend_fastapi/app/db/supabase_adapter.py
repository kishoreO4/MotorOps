from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx

from .base import DatabaseAdapter


class SupabaseDatabaseAdapter(DatabaseAdapter):
    """Supabase REST/PostgREST adapter supporting full CRUD & historical telemetry."""

    provider_name = "supabase"

    def __init__(self, url: str, service_role_key: str, client: Optional[httpx.Client] = None) -> None:
        self.url = url.rstrip("/")
        self.key = service_role_key
        self._client = client or httpx.Client(timeout=6.0)
        self._owns_client = client is None

    def _headers(self, prefer: str = "return=representation") -> Dict[str, str]:
        return {
            "apikey": self.key,
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
            "Prefer": prefer,
        }

    def init(self) -> None:
        if not self.url or not self.key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.")

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def healthcheck(self) -> Dict[str, Any]:
        if not self.url or not self.key:
            return {"provider": self.provider_name, "ok": False, "reason": "Missing Supabase env vars"}
        res = self._client.get(f"{self.url}/rest/v1/", headers=self._headers())
        return {"provider": self.provider_name, "ok": res.status_code < 400, "status": res.status_code}

    def _get(self, table: str, params: Dict[str, str]) -> List[Dict[str, Any]]:
        res = self._client.get(f"{self.url}/rest/v1/{table}", headers=self._headers(), params=params)
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, list) else []

    def _upsert(self, table: str, row: Dict[str, Any]) -> None:
        res = self._client.post(
            f"{self.url}/rest/v1/{table}",
            headers=self._headers("resolution=merge-duplicates"),
            json=row,
        )
        res.raise_for_status()

    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        params: Dict[str, str] = {"username": f"eq.{username.strip()}", "limit": "1"}
        if user_tier:
            params["user_tier"] = f"eq.{user_tier}"
        rows = self._get("users", params)
        return rows[0] if rows else None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        rows = self._get("users", {"id": f"eq.{user_id}", "limit": "1"})
        return rows[0] if rows else None

    def upsert_user(self, user: Dict[str, Any]) -> None:
        self._upsert("users", user)

    def list_devices(self) -> List[Dict[str, Any]]:
        return self._get("devices", {"order": "last_seen_at.desc"})

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        rows = self._get(
            "devices",
            {"or": f"(device_id.ilike.{device_id},pairing_code.ilike.{device_id})", "limit": "1"},
        )
        return rows[0] if rows else None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
        self._upsert("devices", device)
        return device

    def delete_device(self, device_id: str) -> bool:
        res = self._client.delete(
            f"{self.url}/rest/v1/devices",
            headers=self._headers(),
            params={"device_id": f"eq.{device_id}"},
        )
        return res.status_code < 400

    def list_systems(self) -> List[Dict[str, Any]]:
        return self._get("scada_systems", {})

    def get_system(self, system_id: str) -> Optional[Dict[str, Any]]:
        rows = self._get("scada_systems", {"system_id": f"eq.{system_id}", "limit": "1"})
        return rows[0] if rows else None

    def upsert_system(self, system: Dict[str, Any]) -> Dict[str, Any]:
        row = {
            "system_id": system["system_id"],
            "block_code": system["blockCode"],
            "system_name": system["systemName"],
            "equipment_id": system.get("equipmentId", system["system_id"]),
            "facility_name": system.get("facilityName", "MotorOps"),
            "controller_tag": system.get("controllerTag", "CTRL"),
            "operating_mode": system["operatingMode"],
            "flow_direction": system["flowDirection"],
            "suction_valve_state": system["suctionValveState"],
            "discharge_valve_state": system["dischargeValveState"],
            "outlet_valve_state": system["outletValveState"],
            "pump_state": system["pumpState"],
            "motor_state": system.get("motorState", "IDLE"),
            "irl_relay_state": system.get("irlRelayState", "OFF"),
            "supply_voltage_volts": system.get("supplyVoltageVolts", 0),
            "motor_current_amps": system.get("motorCurrentAmps", 0),
            "motor_power_kw": system.get("motorPowerKw", 0),
            "power_factor": system.get("powerFactor", 0.85),
            "auto_control": system.get("autoControl", {}),
            "hardware_state": system.get("hardware", {}),
            "data_source": system.get("dataSource", "CONFIGURED"),
        }
        self._upsert("scada_systems", row)
        return system

    def append_telemetry(self, sample: Dict[str, Any]) -> None:
        self._upsert(
            "telemetry_snapshots",
            {
                "recorded_at": sample["recorded_at"],
                "system_id": sample["system_id"],
                "source_mode": "LIVE_HARDWARE",
                "voltage_v": sample["voltage_v"],
                "current_a": sample["current_a"],
                "power_kw": sample["power_kw"],
                "power_factor": sample.get("power_factor", 0.85),
                "source_tank_pct": sample["source_tank_pct"],
                "dest_tank_pct": sample["dest_tank_pct"],
                "ultrasonic_cm": sample.get("ultrasonic_cm"),
                "flow_rate_lpm": sample.get("flow_rate_lpm", 0.0),
                "pump_state": sample["pump_state"],
                "operating_mode": sample.get("operating_mode", "AUTO"),
                "hardware_status": sample.get("hardware_status", "NORMAL"),
                "suction_valve": sample.get("suction_valve", "OPEN"),
                "discharge_valve": sample.get("discharge_valve", "OPEN"),
                "outlet_valve": sample.get("outlet_valve", "OPEN"),
            },
        )

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        rows = self._get(
            "telemetry_snapshots",
            {"system_id": f"eq.{system_id}", "order": "recorded_at.desc", "limit": str(limit)},
        )
        return list(reversed(rows))

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        self._upsert("valve_event_logs", entry)

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        return self._get("valve_event_logs", {"order": "recorded_at.desc", "limit": str(limit)})

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        self._upsert("alarms", alarm)

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        return self._get("alarms", {"order": "created_at.desc", "limit": str(limit)})

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        self._upsert("ota_releases", release)

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        params: Dict[str, str] = {"order": "created_at.desc"}
        if board_type:
            params["board_type"] = f"eq.{board_type}"
        return self._get("ota_releases", params)

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        rows = self._get("ota_releases", {"release_id": f"eq.{release_id}", "limit": "1"})
        return rows[0] if rows else None

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        self._upsert("ota_jobs", job)

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        params: Dict[str, str] = {"order": "updated_at.desc"}
        if device_id:
            params["device_id"] = f"eq.{device_id}"
        return self._get("ota_jobs", params)
