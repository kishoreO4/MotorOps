from __future__ import annotations

import asyncio
import os
import json
import secrets
from contextlib import asynccontextmanager
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware

from .auth import hash_password, sign_jwt, verify_jwt, verify_password
from .automation import (
    calculate_water_level_percent,
    compute_power_kw,
    create_default_system,
    default_protection_config,
    evaluate_protection,
)
from .config import Settings, settings as default_settings
from .db.manager import DatabaseManager
from .hal.boards import BOARD_PROFILES, resolve_board_profile, validate_board_pins
from .models import (
    AutoControlPatchRequest,
    CreateSystemRequest,
    DbProviderSwitchRequest,
    DeviceRegisterRequest,
    LoginRequest,
    OtaDeployRequest,
    OtaProgressRequest,
    PinAssignmentModel,
    ProtectionPatchRequest,
    PumpCommandRequest,
    RegisterRequest,
    TelemetryPacket,
    ValveCommandRequest,
)
from .ota.manager import OtaManager
from .transports.mqtt_bridge import MqttBridge
from .transports.serial_bridge import SerialBridge


def create_app(
    cfg: Optional[Settings] = None,
    db_override: Optional[DatabaseManager] = None,
) -> FastAPI:
    cfg = cfg or default_settings
    db = db_override or DatabaseManager(cfg)
    ota = OtaManager(cfg.ota_storage_dir, db)
    pending_commands: Dict[str, List[Dict[str, Any]]] = {}
    ws_clients: List[WebSocket] = []

    def queue_command(system_id: str, kind: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        cmd = {
            "id": f"CMD-{secrets.token_hex(4).upper()}",
            "systemId": system_id,
            "kind": kind,
            "payload": payload,
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
        pending_commands.setdefault(system_id, []).append(cmd)
        pending_commands[system_id] = pending_commands[system_id][-50:]
        mqtt_bridge.publish_command(system_id, cmd)
        serial_bridge.send_command(cmd)
        return cmd

    def ingest_telemetry_dict(raw: Dict[str, Any]) -> Dict[str, Any]:
        device_id = str(raw.get("device_id") or raw.get("deviceId") or "CTRL-01")
        sys_id = raw.get("system_id") or raw.get("systemId")
        dev = db.get_device(device_id)
        if not sys_id and dev:
            sys_id = dev.get("system_id")
        if not sys_id:
            systems = db.list_systems()
            if systems:
                sys_id = systems[0]["system_id"]
            else:
                created = create_default_system("BLK-CENTRAL", "Central", device_id)
                db.upsert_system(created)
                sys_id = created["system_id"]

        sys = db.get_system(str(sys_id))
        if not sys:
            sys = create_default_system(str(sys_id), str(sys_id).replace("BLK-", ""), device_id)

        if dev and dev.get("enabled") is False:
            sys["controllerHealth"] = "Disabled by Admin Mod"
            sys["pumpState"] = "STOPPED"
            sys["motorState"] = "IDLE"
            sys["irlRelayState"] = "OFF"
            db.upsert_system(sys)
            return sys

        voltage = float(raw.get("voltage_v") if raw.get("voltage_v") is not None else raw.get("voltageV", 0.0))
        current = float(raw.get("current_a") if raw.get("current_a") is not None else raw.get("currentA", 0.0))
        pf = float(raw.get("power_factor") if raw.get("power_factor") is not None else raw.get("powerFactor", 0.85))
        power_kw = (
            float(raw["power_kw"])
            if raw.get("power_kw") is not None
            else compute_power_kw(voltage, current, pf)
        )

        prot = sys.get("hardware", {}).get("protection", default_protection_config())
        hw_status, trip_flags, trip_reason = evaluate_protection(voltage, current, prot)

        ultra_m = raw.get("ultrasonic_distance_m")
        if ultra_m is None and raw.get("ultrasonic_distance_cm") is not None:
            ultra_m = float(raw["ultrasonic_distance_cm"]) / 100.0
        dest_pct = raw.get("dest_level_pct")
        if dest_pct is None and ultra_m is not None:
            auto = sys.get("autoControl", {})
            dest_pct = calculate_water_level_percent(
                float(ultra_m),
                float(auto.get("ultraStartLevelM", 0.3)),
                float(auto.get("ultraEndLevelM", 1.2)),
            )
        if dest_pct is None:
            dest_pct = sys["destinationTank"]["levelPercent"]
        src_pct = (
            float(raw["source_level_pct"])
            if raw.get("source_level_pct") is not None
            else sys["sourceTank"]["levelPercent"]
        )

        motor1_on = bool(raw.get("motor1_on", raw.get("motor_running", False)))
        motor2_on = bool(raw.get("motor2_on", False))
        motor3_on = bool(raw.get("motor3_on", False))
        any_relay = hw_status == "NORMAL" and (motor1_on or motor2_on or motor3_on)
        pump_state = "RUNNING" if any_relay else "STOPPED"

        now_iso = datetime.now(timezone.utc).isoformat()
        sys["supplyVoltageVolts"] = round(voltage, 1)
        sys["motorCurrentAmps"] = round(current, 1)
        sys["motorPowerKw"] = round(power_kw, 2)
        sys["powerFactor"] = round(pf, 2)
        sys["pumpState"] = pump_state
        sys["motorState"] = "ENERGIZED" if pump_state == "RUNNING" else "IDLE"
        sys["irlRelayState"] = (
            "ON"
            if pump_state == "RUNNING"
            and sys["suctionValveState"] == "OPEN"
            and sys["dischargeValveState"] == "OPEN"
            else "OFF"
        )
        sys["dataSource"] = "LIVE_HARDWARE"
        sys["controllerTag"] = device_id
        sys["controllerHealth"] = (
            f"TRIP: {trip_reason}"
            if hw_status == "TRIP"
            else ("No Input Voltage" if hw_status == "NO_INPUT" else f"Live Hardware ({device_id})")
        )
        sys["sourceTank"]["levelPercent"] = round(float(src_pct), 1)
        sys["destinationTank"]["levelPercent"] = round(float(dest_pct), 1)
        sys["hardware"] = {
            "status": hw_status,
            "tripFlags": trip_flags,
            "tripReason": trip_reason,
            "motorRelays": {"motor1On": motor1_on, "motor2On": motor2_on, "motor3On": motor3_on},
            "protection": prot,
            "lastHeartbeatAt": now_iso,
        }
        sys["lastUpdated"] = now_iso
        db.upsert_system(sys)

        sample = {
            "recorded_at": now_iso,
            "system_id": sys["system_id"],
            "device_id": device_id,
            "board_type": raw.get("board_type") or (dev.get("board_type") if dev else "ESP32"),
            "transport": raw.get("transport", "HTTP"),
            "voltage_v": sys["supplyVoltageVolts"],
            "current_a": sys["motorCurrentAmps"],
            "power_kw": sys["motorPowerKw"],
            "power_factor": sys["powerFactor"],
            "source_tank_pct": sys["sourceTank"]["levelPercent"],
            "dest_tank_pct": sys["destinationTank"]["levelPercent"],
            "ultrasonic_cm": raw.get("ultrasonic_distance_cm"),
            "flow_rate_lpm": float(raw.get("flow_rate_lpm", 0.0)),
            "pump_state": pump_state,
            "hardware_status": hw_status,
        }
        db.append_telemetry(sample)

        if hw_status == "TRIP":
            db.append_alarm(
                {
                    "id": f"ALM-{secrets.token_hex(4).upper()}",
                    "created_at": now_iso,
                    "system_id": sys["system_id"],
                    "category": "HARDWARE_PROTECTION_TRIP",
                    "severity": "Critical",
                    "equipment_id": device_id,
                    "description": f"Hardware protection trip: {trip_reason}",
                    "status": "Active",
                }
            )
        return sys

    def handle_mqtt_ota_progress(device_id: str, payload: Dict[str, Any]) -> None:
        job_id = str(payload.get("job_id", ""))
        status = str(payload.get("status", "DOWNLOADING"))
        pct = int(payload.get("progress_pct", 0))
        if job_id:
            try:
                ota.update_progress(
                    device_id,
                    job_id,
                    status,
                    pct,
                    payload.get("error_message"),
                    payload.get("firmware_version"),
                )
            except KeyError:
                pass

    mqtt_bridge = MqttBridge(
        host=cfg.mqtt_broker_host,
        port=cfg.mqtt_broker_port,
        username=cfg.mqtt_username,
        password=cfg.mqtt_password,
        topic_prefix=cfg.mqtt_topic_prefix,
        on_telemetry=ingest_telemetry_dict,
        on_ota_progress=handle_mqtt_ota_progress,
    )
    serial_bridge = SerialBridge(
        port=cfg.serial_port,
        baudrate=cfg.serial_baudrate,
        on_telemetry=ingest_telemetry_dict,
    )

    def seed_defaults() -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        if not db.get_user_by_id("USR-2"):
            db.upsert_user(
                {
                    "id": "USR-2",
                    "username": "12345678",
                    "operator_id": "Complex Manager",
                    "password_hash": hash_password(os.getenv("SEED_ADMIN_PASSWORD") or secrets.token_urlsafe(32)),
                    "role": "SCADA Administrator",
                    "user_tier": "Admin",
                    "facility_access": "MotorOps Workspace",
                    "created_at": now_iso,
                }
            )
        if not db.get_user_by_id("USR-1"):
            db.upsert_user(
                {
                    "id": "USR-1",
                    "username": "12345678",
                    "operator_id": "Resident User",
                    "password_hash": hash_password(os.getenv("SEED_USER_PASSWORD") or secrets.token_urlsafe(32)),
                    "role": "Plant Operator",
                    "user_tier": "User",
                    "facility_access": "MotorOps Workspace",
                    "created_at": now_iso,
                }
            )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        db.init()
        ota.init()
        seed_defaults()
        if cfg.mqtt_enabled:
            mqtt_bridge.start()
        if cfg.serial_enabled and cfg.serial_port:
            serial_bridge.start()
        try:
            yield
        finally:
            mqtt_bridge.stop()
            serial_bridge.stop()
            db.close()

    app = FastAPI(
        title="MotorOps Universal IoT Backend",
        version="2.0.0",
        description="Hardware-independent, database-independent FastAPI backend for Web & Flutter clients.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?|capacitor://.*|ionic://.*|app://.*|tauri://.*)$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    async def broadcast_ws(event_type: str, data: Dict[str, Any]) -> None:
        if not ws_clients:
            return
        msg = json.dumps({"type": event_type, "data": data})
        dead: List[WebSocket] = []
        for ws in list(ws_clients):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            if ws in ws_clients:
                ws_clients.remove(ws)

    def require_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Authentication required.")
        token = authorization[len("Bearer ") :].strip()
        claims = verify_jwt(token, cfg.jwt_secret)
        if not claims:
            raise HTTPException(status_code=401, detail="Invalid or expired token.")
        user = db.get_user_by_id(claims["sub"])
        if not user:
            raise HTTPException(status_code=401, detail="User not found.")
        return user

    def require_admin(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        if user.get("user_tier") != "Admin":
            raise HTTPException(status_code=403, detail="Admin privileges required.")
        return user

    def require_device_key(x_device_key: Optional[str] = Header(default=None)) -> None:
        if cfg.hardware_device_key and x_device_key != cfg.hardware_device_key:
            raise HTTPException(status_code=401, detail="Invalid hardware device key.")

    # ------------------------ HEALTH & WEBSOCKET ------------------------

    @app.get("/api/health")
    def health() -> Dict[str, Any]:
        return {
            "ok": True,
            "service": "motorops-fastapi",
            "version": "2.0.0",
            "database": db.healthcheck(),
            "transports": {
                "http": True,
                "websocket": True,
                "mqtt": mqtt_bridge.status(),
                "serial": serial_bridge.status(),
            },
            "config": cfg.as_redacted_summary(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @app.websocket("/ws")
    async def ws_endpoint(websocket: WebSocket):
        await websocket.accept()
        ws_clients.append(websocket)
        try:
            await websocket.send_text(
                json.dumps(
                    {
                        "type": "state:init",
                        "data": {
                            "systems": db.list_systems(),
                            "devices": db.list_devices(),
                            "db_provider": db.primary.provider_name,
                        },
                    }
                )
            )
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            if websocket in ws_clients:
                ws_clients.remove(websocket)

    # ------------------------ AUTH ------------------------

    @app.post("/api/auth/register", status_code=201)
    def register(req: RegisterRequest) -> Dict[str, Any]:
        if req.user_tier == "Admin":
            raise HTTPException(status_code=403, detail="Admin registration is disabled.")
        if db.get_user_by_username(req.username, req.user_tier):
            raise HTTPException(status_code=409, detail="Username already exists.")
        user = {
            "id": f"USR-{secrets.token_hex(4).upper()}",
            "username": req.username.strip(),
            "operator_id": req.username.strip(),
            "password_hash": hash_password(req.password),
            "role": "SCADA Administrator" if req.user_tier == "Admin" else "Plant Operator",
            "user_tier": req.user_tier,
            "facility_access": "MotorOps Workspace",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        db.upsert_user(user)
        token = sign_jwt(
            {
                "sub": user["id"],
                "username": user["username"],
                "operatorId": user["operator_id"],
                "userTier": user["user_tier"],
                "role": user["role"],
            },
            cfg.jwt_secret,
        )
        public_user = {k: v for k, v in user.items() if k != "password_hash"}
        return {"user": public_user, "token": token}

    @app.post("/api/auth/login")
    def login(req: LoginRequest) -> Dict[str, Any]:
        user = db.get_user_by_username(req.username, req.user_tier)
        if not user or not verify_password(req.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid User ID or password.")
        token = sign_jwt(
            {
                "sub": user["id"],
                "username": user["username"],
                "operatorId": user["operator_id"],
                "userTier": user["user_tier"],
                "role": user["role"],
            },
            cfg.jwt_secret,
        )
        public_user = {k: v for k, v in user.items() if k != "password_hash"}
        return {"user": public_user, "token": token}

    @app.get("/api/auth/me")
    def auth_me(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"user": {k: v for k, v in user.items() if k != "password_hash"}}

    # ------------------------ UNIVERSAL HARDWARE HAL & DEVICES ------------------------

    @app.get("/api/hal/boards")
    def list_boards() -> Dict[str, Any]:
        return {"boards": [asdict(profile) for profile in BOARD_PROFILES.values()]}

    @app.get("/api/hal/boards/{board_type}")
    def get_board(board_type: str) -> Dict[str, Any]:
        return {"board": asdict(resolve_board_profile(board_type))}

    @app.get("/api/devices")
    def list_devices(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"devices": db.list_devices()}

    @app.post("/api/devices", status_code=201)
    async def register_device(
        req: DeviceRegisterRequest,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        profile = resolve_board_profile(req.board_type)
        pins = (
            [p.model_dump() for p in req.pin_assignments]
            if req.pin_assignments is not None
            else [asdict(p) for p in profile.default_pins]
        )
        validation = validate_board_pins(profile.board_id, pins)
        if not validation["valid"]:
            raise HTTPException(status_code=400, detail="; ".join(validation["warnings"]))

        pairing_code = (
            req.pairing_code.strip().upper()
            if req.pairing_code
            else f"GSV-{secrets.token_hex(2).upper()}"
        )
        device = {
            "device_id": req.device_id.strip(),
            "pairing_code": pairing_code,
            "name": req.name.strip(),
            "board_type": profile.board_id,
            "transport": req.transport,
            "system_id": req.system_id,
            "house_id": req.house_id,
            "ip_address": req.ip_address,
            "mac_address": req.mac_address,
            "serial_port": req.serial_port,
            "firmware_version": req.firmware_version,
            "enabled": req.enabled,
            "native_ota_supported": profile.native_ota_supported,
            "requires_external_module_for_ota": profile.requires_external_module_for_ota,
            "pin_assignments": pins,
            "sensor_config": req.sensor_config,
            "relay_config": req.relay_config,
            "last_seen_at": datetime.now(timezone.utc).isoformat(),
        }
        db.upsert_device(device)
        await broadcast_ws("device:updated", {"device": device})
        return {"device": device, "board_profile": asdict(profile)}

    @app.put("/api/devices/{device_id}/pins")
    async def update_device_pins(
        device_id: str,
        pin_assignments: List[PinAssignmentModel],
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        dev = db.get_device(device_id)
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found.")
        pins = [p.model_dump() for p in pin_assignments]
        validation = validate_board_pins(dev.get("board_type", "ESP32"), pins)
        if not validation["valid"]:
            raise HTTPException(status_code=400, detail="; ".join(validation["warnings"]))
        dev["pin_assignments"] = pins
        db.upsert_device(dev)
        if dev.get("system_id"):
            queue_command(dev["system_id"], "PIN_ASSIGNMENT", {"device_id": dev["device_id"], "pins": pins})
        await broadcast_ws("device:updated", {"device": dev})
        return {"device": dev}

    @app.delete("/api/devices/{device_id}")
    def delete_device(device_id: str, admin: Dict[str, Any] = Depends(require_admin)) -> Dict[str, Any]:
        ok = db.delete_device(device_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Device not found.")
        return {"ok": True}

    # ------------------------ SYSTEMS, MOTOR CONTROL & SENSORS ------------------------

    @app.get("/api/systems")
    def get_systems(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"systems": db.list_systems()}

    @app.post("/api/systems", status_code=201)
    def create_system(
        req: CreateSystemRequest,
        admin: Dict[str, Any] = Depends(require_admin),
    ) -> Dict[str, Any]:
        clean = req.name.strip()
        slug = "".join(ch if ch.isalnum() else "-" for ch in clean.upper()).strip("-")[:16] or "BLOCK"
        sys_id = f"BLK-{slug}"
        system = create_default_system(sys_id, clean, req.controller_tag or f"CTRL-{slug}")
        db.upsert_system(system)
        return {"system": system}

    @app.post("/api/systems/{system_id}/pump")
    async def control_pump(
        system_id: str,
        req: PumpCommandRequest,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        sys = db.get_system(system_id)
        if not sys:
            raise HTTPException(status_code=404, detail="System not found.")
        linked_devs = [d for d in db.list_devices() if d.get("system_id") == system_id]
        if req.state == "RUNNING" and any(d.get("enabled") is False for d in linked_devs):
            raise HTTPException(status_code=409, detail="Controller module is disabled.")

        valves_open = sys["suctionValveState"] == "OPEN" and sys["dischargeValveState"] == "OPEN"
        sys["pumpState"] = req.state
        sys["motorState"] = "ENERGIZED" if (req.state == "RUNNING" and valves_open) else "IDLE"
        sys["irlRelayState"] = "ON" if (req.state == "RUNNING" and valves_open) else "OFF"
        sys["lastUpdated"] = datetime.now(timezone.utc).isoformat()
        db.upsert_system(sys)
        cmd = queue_command(system_id, "PUMP", {"state": req.state})
        await broadcast_ws("system:updated", {"system": sys})
        return {"system": sys, "command": cmd}

    @app.post("/api/systems/{system_id}/valves")
    async def control_valve(
        system_id: str,
        req: ValveCommandRequest,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        sys = db.get_system(system_id)
        if not sys:
            raise HTTPException(status_code=404, detail="System not found.")
        field_map = {
            "suction": ("suctionValveState", "VLV-101"),
            "discharge": ("dischargeValveState", "VLV-102"),
            "outlet": ("outletValveState", "VLV-103"),
        }
        field, tag = field_map[req.valve_role]
        sys[field] = req.state
        valves_open = sys["suctionValveState"] == "OPEN" and sys["dischargeValveState"] == "OPEN"
        sys["irlRelayState"] = "ON" if (sys["pumpState"] == "RUNNING" and valves_open) else "OFF"
        sys["motorState"] = "ENERGIZED" if sys["irlRelayState"] == "ON" else "IDLE"
        now_iso = datetime.now(timezone.utc).isoformat()
        sys["lastUpdated"] = now_iso
        db.upsert_system(sys)

        log_entry = {
            "id": f"VLOG-{secrets.token_hex(4).upper()}",
            "recorded_at": now_iso,
            "operator_id": user["operator_id"],
            "system_id": system_id,
            "valve_tag": tag,
            "action": "OPENED" if req.state == "OPEN" else "CLOSED",
            "next_state": req.state,
        }
        db.append_valve_log(log_entry)
        cmd = queue_command(system_id, "VALVE", {"valve_role": req.valve_role, "state": req.state})
        await broadcast_ws("system:updated", {"system": sys})
        return {"system": sys, "log_entry": log_entry, "command": cmd}

    @app.put("/api/systems/{system_id}/auto-control")
    def update_auto_control(
        system_id: str,
        req: AutoControlPatchRequest,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        sys = db.get_system(system_id)
        if not sys:
            raise HTTPException(status_code=404, detail="System not found.")
        patch = {k: v for k, v in req.model_dump().items() if v is not None}
        next_auto = {**sys.get("autoControl", {}), **patch}
        if next_auto.get("destLowStartPct", 35) >= next_auto.get("destHighStopPct", 85):
            raise HTTPException(status_code=400, detail="WLC Start (%) must be lower than WLC Stop (%).")
        sys["autoControl"] = next_auto
        if req.timingMode:
            sys["operatingMode"] = "MANUAL" if req.timingMode == "MANUAL" else "AUTO"
        db.upsert_system(sys)
        cmd = queue_command(system_id, "AUTO_CONFIG", next_auto)
        return {"system": sys, "command": cmd}

    @app.put("/api/systems/{system_id}/protection")
    def update_protection(
        system_id: str,
        req: ProtectionPatchRequest,
        admin: Dict[str, Any] = Depends(require_admin),
    ) -> Dict[str, Any]:
        sys = db.get_system(system_id)
        if not sys:
            raise HTTPException(status_code=404, detail="System not found.")
        hw = sys.get("hardware", {})
        prot = {**hw.get("protection", default_protection_config()), **{k: v for k, v in req.model_dump().items() if v is not None}}
        if prot["voltageLower"] >= prot["voltageUpper"]:
            raise HTTPException(status_code=400, detail="voltageLower must be less than voltageUpper.")
        if prot["currentUpper"] <= 0:
            raise HTTPException(status_code=400, detail="currentUpper must be greater than 0.")
        hw["protection"] = prot
        sys["hardware"] = hw
        db.upsert_system(sys)
        cmd = queue_command(system_id, "PROTECTION_CONFIG", prot)
        return {"system": sys, "command": cmd}

    @app.post("/api/hardware/telemetry")
    async def post_telemetry(
        pkt: TelemetryPacket,
        _key: None = Depends(require_device_key),
    ) -> Dict[str, Any]:
        sys = ingest_telemetry_dict(pkt.model_dump())
        cmds = pending_commands.pop(sys["system_id"], [])
        await broadcast_ws("telemetry:update", {"system": sys})
        return {"ok": True, "system": sys, "pending_commands": cmds}

    @app.get("/api/systems/{system_id}/telemetry")
    def get_telemetry_history(
        system_id: str,
        limit: int = 100,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        return {"system_id": system_id, "points": db.list_telemetry(system_id, limit)}

    @app.get("/api/history/valve-logs")
    def get_valve_history(limit: int = 100, user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"valve_logs": db.list_valve_logs(limit)}

    @app.get("/api/history/alarms")
    def get_alarm_history(limit: int = 100, user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"alarms": db.list_alarms(limit)}

    # ------------------------ OTA FIRMWARE UPDATES ------------------------

    @app.get("/api/ota/capabilities/{board_type}")
    def get_ota_capability(board_type: str) -> Dict[str, Any]:
        return ota.get_board_ota_capability(board_type)

    @app.post("/api/ota/releases", status_code=201)
    async def upload_ota_release(
        board_type: str = Form(...),
        version: str = Form(...),
        release_notes: str = Form(""),
        firmware: UploadFile = File(...),
        admin: Dict[str, Any] = Depends(require_admin),
    ) -> Dict[str, Any]:
        data = await firmware.read()
        try:
            release = ota.register_release(
                board_type=board_type,
                version=version,
                filename=firmware.filename or "firmware.bin",
                firmware_bytes=data,
                created_by=admin["operator_id"],
                release_notes=release_notes,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"release": release}

    @app.get("/api/ota/releases")
    def list_ota_releases(
        board_type: Optional[str] = None,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        return {"releases": db.list_ota_releases(board_type)}

    @app.get("/api/ota/download/{release_id}")
    def download_ota_release(release_id: str, _key: None = Depends(require_device_key)) -> Response:
        rel = db.get_ota_release(release_id)
        data = ota.get_release_binary(release_id)
        if not rel or data is None:
            raise HTTPException(status_code=404, detail="Firmware release not found.")
        return Response(
            content=data,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f'attachment; filename="{rel["filename"]}"',
                "X-Checksum-SHA256": rel["sha256"],
                "X-Firmware-Version": rel["version"],
            },
        )

    @app.post("/api/ota/devices/{device_id}/deploy")
    async def deploy_ota(
        device_id: str,
        req: OtaDeployRequest,
        admin: Dict[str, Any] = Depends(require_admin),
    ) -> Dict[str, Any]:
        try:
            job = ota.deploy_to_device(device_id, req.release_id, req.use_external_bridge)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        dev = db.get_device(device_id)
        if dev and dev.get("system_id"):
            queue_command(dev["system_id"], "OTA_UPDATE", job)
        mqtt_bridge.publish_command(device_id, job, channel="ota")
        await broadcast_ws("ota:job", {"job": job})
        return {"job": job}

    @app.post("/api/ota/devices/{device_id}/progress")
    async def report_ota_progress(
        device_id: str,
        req: OtaProgressRequest,
        _key: None = Depends(require_device_key),
    ) -> Dict[str, Any]:
        try:
            job = ota.update_progress(
                device_id,
                req.job_id,
                req.status,
                req.progress_pct,
                req.error_message,
                req.firmware_version,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        await broadcast_ws("ota:progress", {"job": job})
        return {"job": job}

    @app.get("/api/ota/jobs")
    def list_ota_jobs(
        device_id: Optional[str] = None,
        user: Dict[str, Any] = Depends(require_user),
    ) -> Dict[str, Any]:
        return {"jobs": ota.list_jobs(device_id)}

    # ------------------------ DATABASE & CLOUD MANAGEMENT ------------------------

    @app.get("/api/db/status")
    def db_status(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return db.healthcheck()

    @app.put("/api/db/provider")
    def switch_db_provider(
        req: DbProviderSwitchRequest,
        admin: Dict[str, Any] = Depends(require_admin),
    ) -> Dict[str, Any]:
        return db.switch_provider(req.provider, req.mirrors)

    @app.post("/api/db/flush-offline")
    def flush_offline(admin: Dict[str, Any] = Depends(require_admin)) -> Dict[str, int]:
        return db.flush_offline_queue()

    # ------------------------ TRANSPORT BRIDGES (SERIAL / MQTT) ------------------------

    @app.get("/api/transports/status")
    def transports_status(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {
            "http": True,
            "websocket_clients": len(ws_clients),
            "mqtt": mqtt_bridge.status(),
            "serial": serial_bridge.status(),
        }

    @app.get("/api/transports/serial/ports")
    def list_serial(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
        return {"ports": serial_bridge.list_available_ports()}

    @app.post("/api/transports/serial/ingest")
    def ingest_serial_line(
        line: Dict[str, str],
        _key: None = Depends(require_device_key),
    ) -> Dict[str, Any]:
        pkt = serial_bridge.parse_line(line.get("raw", ""))
        if not pkt:
            raise HTTPException(status_code=400, detail="Invalid serial JSON telemetry frame.")
        sys = ingest_telemetry_dict(pkt)
        return {"ok": True, "system": sys}

    return app


app = create_app()
