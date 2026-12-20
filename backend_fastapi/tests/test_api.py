from __future__ import annotations

import hashlib
import secrets
import json
from typing import Any, Dict, List, Optional
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.base import DatabaseAdapter
from app.db.firebase_adapter import FirebaseDatabaseAdapter
from app.db.google_sheets_adapter import GoogleSheetsDatabaseAdapter
from app.db.manager import DatabaseManager
from app.db.supabase_adapter import SupabaseDatabaseAdapter
from app.main import create_app
from app.transports.mqtt_bridge import MqttBridge
from app.transports.serial_bridge import SerialBridge


class FailingCloudAdapter(DatabaseAdapter):
    """Simulates a temporarily offline cloud adapter to test offline queue & replay."""

    provider_name = "mock_cloud"

    def __init__(self) -> None:
        self.online = False
        self.telemetry_rows: List[Dict[str, Any]] = []

    def init(self) -> None:
        return None

    def close(self) -> None:
        return None

    def healthcheck(self) -> Dict[str, Any]:
        return {"provider": self.provider_name, "ok": self.online}

    def get_user_by_username(
        self, username: str, user_tier: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        return None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        return None

    def upsert_user(self, user: Dict[str, Any]) -> None:
        return None

    def list_devices(self) -> List[Dict[str, Any]]:
        return []

    def get_device(self, device_id: str) -> Optional[Dict[str, Any]]:
        return None

    def upsert_device(self, device: Dict[str, Any]) -> Dict[str, Any]:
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
        if not self.online:
            raise ConnectionError("Cloud unreachable")
        self.telemetry_rows.append(sample)

    def list_telemetry(self, system_id: str, limit: int = 100) -> List[Dict[str, Any]]:
        return self.telemetry_rows[-limit:]

    def append_valve_log(self, entry: Dict[str, Any]) -> None:
        return None

    def list_valve_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        return []

    def append_alarm(self, alarm: Dict[str, Any]) -> None:
        return None

    def list_alarms(self, limit: int = 100) -> List[Dict[str, Any]]:
        return []

    def save_ota_release(self, release: Dict[str, Any]) -> None:
        return None

    def list_ota_releases(self, board_type: Optional[str] = None) -> List[Dict[str, Any]]:
        return []

    def get_ota_release(self, release_id: str) -> Optional[Dict[str, Any]]:
        return None

    def save_ota_job(self, job: Dict[str, Any]) -> None:
        return None

    def list_ota_jobs(self, device_id: Optional[str] = None) -> List[Dict[str, Any]]:
        return []


@pytest.fixture()
def client(tmp_path, monkeypatch):
    password = secrets.token_urlsafe(24)
    monkeypatch.setenv("SEED_ADMIN_PASSWORD", password)
    monkeypatch.setenv("SEED_USER_PASSWORD", password)
    cfg = Settings(
        db_provider="local",
        local_db_path=str(tmp_path / "test.db"),
        offline_queue_path=str(tmp_path / "offline_queue.json"),
        ota_storage_dir=str(tmp_path / "ota"),
        jwt_secret="test-secret-key-motorops",
    )
    app = create_app(cfg=cfg)
    with TestClient(app) as tc:
        tc.seed_password = password
        yield tc


def _login(tc: TestClient, username: str, password: str, user_tier: str = "Admin") -> str:
    res = tc.post(
        "/api/auth/login",
        json={"username": username, "password": password, "user_tier": user_tier},
    )
    assert res.status_code == 200
    return res.json()["token"]


def test_hal_boards_and_device_registration(client: TestClient):
    token = _login(client, "12345678", client.seed_password, "Admin")
    headers = {"Authorization": f"Bearer {token}"}

    boards_res = client.get("/api/hal/boards")
    assert boards_res.status_code == 200
    board_ids = {b["board_id"] for b in boards_res.json()["boards"]}
    assert {"ESP32", "ESP8266", "ARDUINO_UNO", "ARDUINO_MEGA", "ARDUINO_NANO"} <= board_ids

    # Register an ESP32 and an Arduino UNO
    esp_res = client.post(
        "/api/devices",
        headers=headers,
        json={"device_id": "ESP32-MAIN", "name": "Block A ESP32", "board_type": "ESP32", "transport": "WIFI"},
    )
    assert esp_res.status_code == 201
    assert esp_res.json()["device"]["native_ota_supported"] is True

    uno_res = client.post(
        "/api/devices",
        headers=headers,
        json={"device_id": "UNO-01", "name": "Pump House UNO", "board_type": "ARDUINO_UNO", "transport": "SERIAL"},
    )
    assert uno_res.status_code == 201
    assert uno_res.json()["device"]["native_ota_supported"] is False
    assert uno_res.json()["device"]["requires_external_module_for_ota"] is True

    # Reject ESP32 flash pin conflict (GPIO1)
    bad_pins = client.put(
        "/api/devices/ESP32-MAIN/pins",
        headers=headers,
        json=[{"pin": "GPIO1", "role": "MOTOR_1_RELAY", "enabled": True}],
    )
    assert bad_pins.status_code == 400


def test_sensors_motor_control_and_trip_automation(client: TestClient):
    admin_token = _login(client, "12345678", client.seed_password, "Admin")
    headers = {"Authorization": f"Bearer {admin_token}"}

    sys_res = client.post("/api/systems", headers=headers, json={"name": "North Wing"})
    assert sys_res.status_code == 201
    sys_id = sys_res.json()["system"]["system_id"]

    # Normal telemetry + ultrasonic tank calculation
    pkt = client.post(
        "/api/hardware/telemetry",
        json={
            "device_id": "CTRL-NW",
            "system_id": sys_id,
            "voltage_v": 230.0,
            "current_a": 5.2,
            "ultrasonic_distance_m": 0.75,
            "motor1_on": True,
        },
    )
    assert pkt.status_code == 200
    sys = pkt.json()["system"]
    assert sys["destinationTank"]["levelPercent"] == 50.0
    assert sys["hardware"]["status"] == "NORMAL"
    assert sys["pumpState"] == "RUNNING"

    # Over-voltage trip cuts relay & logs critical alarm
    trip = client.post(
        "/api/hardware/telemetry",
        json={
            "device_id": "CTRL-NW",
            "system_id": sys_id,
            "voltage_v": 275.0,
            "current_a": 6.0,
            "motor1_on": True,
        },
    )
    assert trip.status_code == 200
    assert trip.json()["system"]["hardware"]["status"] == "TRIP"
    assert trip.json()["system"]["pumpState"] == "STOPPED"

    alarms = client.get("/api/history/alarms", headers=headers)
    assert alarms.status_code == 200
    assert len(alarms.json()["alarms"]) >= 1

    # Pump & Valve control endpoints
    valve_res = client.post(
        f"/api/systems/{sys_id}/valves",
        headers=headers,
        json={"valve_role": "suction", "state": "BLOCKED"},
    )
    assert valve_res.status_code == 200
    assert valve_res.json()["system"]["suctionValveState"] == "BLOCKED"

    # History check
    hist = client.get(f"/api/systems/{sys_id}/telemetry", headers=headers)
    assert hist.status_code == 200
    assert len(hist.json()["points"]) == 2


def test_ota_updates_capabilities_sha256_and_progress(client: TestClient):
    admin_token = _login(client, "12345678", client.seed_password, "Admin")
    user_token = _login(client, "12345678", client.seed_password, "User")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    user_headers = {"Authorization": f"Bearer {user_token}"}

    # Register devices
    client.post(
        "/api/devices",
        headers=admin_headers,
        json={"device_id": "ESP-OTA-1", "name": "Main ESP32", "board_type": "ESP32"},
    )
    client.post(
        "/api/devices",
        headers=admin_headers,
        json={"device_id": "NANO-1", "name": "Nano Node", "board_type": "ARDUINO_NANO"},
    )

    # Normal user forbidden from uploading firmware
    fw_bytes = b"\xe9\x04\x02\x20MOTOROPS_FIRMWARE_V2"
    forbidden = client.post(
        "/api/ota/releases",
        headers=user_headers,
        data={"board_type": "ESP32", "version": "2.1.0"},
        files={"firmware": ("fw_v210.bin", fw_bytes, "application/octet-stream")},
    )
    assert forbidden.status_code == 403

    # Upload ESP32 binary & check SHA-256 + download
    up = client.post(
        "/api/ota/releases",
        headers=admin_headers,
        data={"board_type": "ESP32", "version": "2.1.0", "release_notes": "WLC OTA build"},
        files={"firmware": ("fw_v210.bin", fw_bytes, "application/octet-stream")},
    )
    assert up.status_code == 201
    rel = up.json()["release"]
    assert rel["sha256"] == hashlib.sha256(fw_bytes).hexdigest()

    dl = client.get(f"/api/ota/download/{rel['release_id']}")
    assert dl.status_code == 200
    assert dl.content == fw_bytes
    assert dl.headers["x-checksum-sha256"] == rel["sha256"]

    # Deploy to ESP32 succeeds
    dep = client.post(
        "/api/ota/devices/ESP-OTA-1/deploy",
        headers=admin_headers,
        json={"release_id": rel["release_id"]},
    )
    assert dep.status_code == 200
    job_id = dep.json()["job"]["job_id"]

    # Progress update to VERIFIED updates device firmware version
    prog = client.post(
        "/api/ota/devices/ESP-OTA-1/progress",
        json={"job_id": job_id, "status": "VERIFIED", "progress_pct": 100, "firmware_version": "2.1.0"},
    )
    assert prog.status_code == 200
    devs = client.get("/api/devices", headers=admin_headers).json()["devices"]
    esp_dev = next(d for d in devs if d["device_id"] == "ESP-OTA-1")
    assert esp_dev["firmware_version"] == "2.1.0"

    # Nano native OTA upload + deploy without external bridge is rejected clearly
    up_nano = client.post(
        "/api/ota/releases",
        headers=admin_headers,
        data={"board_type": "ARDUINO_NANO", "version": "1.2.0"},
        files={"firmware": ("nano.hex", b":00000001FF", "application/octet-stream")},
    )
    assert up_nano.status_code == 201
    nano_dep = client.post(
        "/api/ota/devices/NANO-1/deploy",
        headers=admin_headers,
        json={"release_id": up_nano.json()["release"]["release_id"], "use_external_bridge": False},
    )
    assert nano_dep.status_code == 400
    assert "does not support native wireless OTA" in nano_dep.json()["detail"]


def test_cloud_adapters_offline_queue_and_transports(tmp_path):
    # 1. Offline Queue & Flush with FailingCloudAdapter
    cfg = Settings(
        db_provider="local",
        local_db_path=str(tmp_path / "q.db"),
        offline_queue_path=str(tmp_path / "q.json"),
    )
    cloud = FailingCloudAdapter()
    mgr = DatabaseManager(cfg, mirrors_override=[cloud])
    mgr.init()

    sample = {
        "recorded_at": "2026-12-03T10:00:00Z",
        "system_id": "BLK-A",
        "device_id": "ESP-1",
        "voltage_v": 230.0,
        "current_a": 4.5,
        "power_kw": 1.5,
        "source_tank_pct": 60.0,
        "dest_tank_pct": 40.0,
        "pump_state": "RUNNING",
    }
    mgr.append_telemetry(sample)
    assert mgr.queue_size() == 1
    cloud.online = True
    flushed = mgr.flush_offline_queue()
    assert flushed == {"flushed": 1, "remaining": 0}
    assert len(cloud.telemetry_rows) == 1
    mgr.close()

    # 2. Supabase & Firebase adapters with MockTransport
    supabase_calls: List[str] = []

    def mock_handler(request: httpx.Request) -> httpx.Response:
        supabase_calls.append(f"{request.method} {request.url.path}")
        return httpx.Response(200, json=[])

    mock_client = httpx.Client(transport=httpx.MockTransport(mock_handler))
    supa = SupabaseDatabaseAdapter("https://example.supabase.co", "service-key", client=mock_client)
    supa.append_telemetry(sample)
    assert any("/rest/v1/telemetry_snapshots" in c for c in supabase_calls)

    fb_calls: List[str] = []

    def fb_handler(request: httpx.Request) -> httpx.Response:
        fb_calls.append(f"{request.method} {request.url.path}")
        return httpx.Response(200, json={"name": "-abc"})

    fb_client = httpx.Client(transport=httpx.MockTransport(fb_handler))
    fb = FirebaseDatabaseAdapter("https://demo.firebaseio.com", client=fb_client)
    fb.append_telemetry(sample)
    assert any("/motorops/telemetry/BLK-A.json" in c for c in fb_calls)

    # 3. Google Sheets adapter with mocked Sheets API client
    mock_sheets = MagicMock()
    gs = GoogleSheetsDatabaseAdapter("sheet-123", "sa.json", sheets_service=mock_sheets)
    gs.append_telemetry(sample)
    mock_sheets.spreadsheets.return_value.values.return_value.append.assert_called_once()

    # 4. Serial & MQTT transport parsers
    serial_bridge = SerialBridge()
    parsed = serial_bridge.parse_line(json.dumps({"device_id": "UNO-1", "voltage_v": 228.0, "current_a": 3.1}))
    assert parsed is not None and parsed["transport"] == "SERIAL"

    captured: List[Dict[str, Any]] = []
    mqtt_bridge = MqttBridge("127.0.0.1", on_telemetry=captured.append)
    handled = mqtt_bridge.handle_incoming_message(
        "motorops/BLK-1/telemetry",
        json.dumps({"device_id": "ESP-9", "voltage_v": 231.0, "current_a": 2.4}),
    )
    assert handled == "telemetry"
    assert captured[0]["system_id"] == "BLK-1"
    assert captured[0]["transport"] == "MQTT"
