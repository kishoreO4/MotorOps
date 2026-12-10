from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    username: str
    password: str
    user_tier: Optional[Literal["Admin", "User"]] = None


class RegisterRequest(BaseModel):
    username: str = Field(min_length=2, max_length=48)
    password: str = Field(min_length=4, max_length=128)
    user_tier: Literal["Admin", "User"] = "User"


class PinAssignmentModel(BaseModel):
    pin: str
    role: str
    label: str = ""
    enabled: bool = True
    active_low: bool = False


class DeviceRegisterRequest(BaseModel):
    device_id: str
    name: str
    board_type: str = "ESP32"
    transport: Literal["WIFI", "HTTP", "HTTPS", "MQTT", "SERIAL"] = "HTTP"
    pairing_code: Optional[str] = None
    system_id: Optional[str] = None
    house_id: Optional[str] = None
    ip_address: Optional[str] = None
    mac_address: Optional[str] = None
    serial_port: Optional[str] = None
    firmware_version: str = "1.0.0"
    enabled: bool = True
    pin_assignments: Optional[List[PinAssignmentModel]] = None
    sensor_config: Dict[str, Any] = Field(default_factory=lambda: {"tankSensor": "ULTRASONIC", "flowSensor": True})
    relay_config: Dict[str, Any] = Field(default_factory=lambda: {"activeLow": True, "relayCount": 1})


class TelemetryPacket(BaseModel):
    device_id: str
    system_id: Optional[str] = None
    board_type: str = "ESP32"
    transport: str = "HTTP"
    voltage_v: float
    current_a: float
    power_kw: Optional[float] = None
    power_factor: float = 0.85
    source_level_pct: Optional[float] = None
    dest_level_pct: Optional[float] = None
    ultrasonic_distance_m: Optional[float] = None
    ultrasonic_distance_cm: Optional[float] = None
    flow_rate_lpm: float = 0.0
    motor_running: Optional[bool] = None
    motor1_on: Optional[bool] = None
    motor2_on: Optional[bool] = None
    motor3_on: Optional[bool] = None
    suction_valve: Optional[Literal["OPEN", "BLOCKED"]] = None
    discharge_valve: Optional[Literal["OPEN", "BLOCKED"]] = None
    outlet_valve: Optional[Literal["OPEN", "BLOCKED"]] = None


class CreateSystemRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    controller_tag: Optional[str] = None


class PumpCommandRequest(BaseModel):
    state: Literal["RUNNING", "STOPPED"]


class ValveCommandRequest(BaseModel):
    valve_role: Literal["suction", "discharge", "outlet"]
    state: Literal["OPEN", "BLOCKED"]


class AutoControlPatchRequest(BaseModel):
    timingMode: Optional[Literal["WLC", "CYCLIC", "SEQUENTIAL", "SCHEDULE", "MANUAL"]] = None
    destLowStartPct: Optional[int] = None
    destHighStopPct: Optional[int] = None
    sourceLowCutoffPct: Optional[int] = None
    cyclicRunSec: Optional[int] = None
    cyclicRestSec: Optional[int] = None
    scheduleOnTime: Optional[str] = None
    scheduleOffTime: Optional[str] = None
    combineWlcWithTimers: Optional[bool] = None


class ProtectionPatchRequest(BaseModel):
    voltageLower: Optional[float] = None
    voltageUpper: Optional[float] = None
    currentUpper: Optional[float] = None
    currentLower: Optional[float] = None
    noInputVoltageV: Optional[float] = None


class OtaDeployRequest(BaseModel):
    release_id: str
    use_external_bridge: bool = False


class OtaProgressRequest(BaseModel):
    job_id: str
    status: Literal["QUEUED", "DOWNLOADING", "FLASHING", "VERIFIED", "FAILED"]
    progress_pct: int = Field(ge=0, le=100)
    error_message: Optional[str] = None
    firmware_version: Optional[str] = None


class DbProviderSwitchRequest(BaseModel):
    provider: Literal["local", "mysql", "supabase", "firebase", "google_sheets"]
    mirrors: Optional[List[str]] = None
