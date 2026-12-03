from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple


def calculate_water_level_percent(
    distance_m: float, start_level_m: float = 0.3, end_level_m: float = 1.2
) -> float:
    """Preserves calibration_code.ino tank level mapping identically."""
    span = max(0.05, end_level_m - start_level_m)
    pct = ((end_level_m - distance_m) / span) * 100.0
    return round(max(0.0, min(100.0, pct)), 1)


def compute_power_kw(voltage_v: float, current_a: float, power_factor: float = 0.85) -> float:
    if current_a <= 0.05:
        return 0.0
    return round((math.sqrt(3.0) * voltage_v * current_a * power_factor) / 1000.0, 2)


def default_protection_config() -> Dict[str, Any]:
    return {
        "voltageUpper": 250.0,
        "voltageLower": 180.0,
        "currentUpper": 15.0,
        "currentLower": 0.0,
        "noInputVoltageV": 40.0,
        "iCal": 20.0,
    }


def evaluate_protection(
    voltage_v: float,
    current_a: float,
    protection: Dict[str, Any],
) -> Tuple[str, Dict[str, bool], Optional[str]]:
    v_upper = float(protection.get("voltageUpper", 250.0))
    v_lower = float(protection.get("voltageLower", 180.0))
    i_upper = float(protection.get("currentUpper", 15.0))
    i_lower = float(protection.get("currentLower", 0.0))
    no_input_v = float(protection.get("noInputVoltageV", 40.0))

    v_high = voltage_v > v_upper
    v_low = voltage_v >= no_input_v and voltage_v < v_lower
    i_high = current_a > i_upper
    i_low = i_lower > 0.0 and voltage_v >= no_input_v and current_a < i_lower

    if voltage_v < no_input_v:
        status = "NO_INPUT"
    elif v_high or v_low or i_high or i_low:
        status = "TRIP"
    else:
        status = "NORMAL"

    reasons: List[str] = []
    if v_high:
        reasons.append(f"High Voltage ({voltage_v}V > {v_upper}V)")
    if v_low:
        reasons.append(f"Low Voltage ({voltage_v}V < {v_lower}V)")
    if i_high:
        reasons.append(f"High Current ({current_a}A > {i_upper}A)")
    if i_low:
        reasons.append(f"Low Current ({current_a}A < {i_lower}A)")

    return (
        status,
        {"vHigh": v_high, "vLow": v_low, "iHigh": i_high, "iLow": i_low},
        ", ".join(reasons) if reasons else None,
    )


def create_default_system(system_id: str, block_code: str, controller_tag: str = "CTRL-01") -> Dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    return {
        "system_id": system_id,
        "systemId": system_id,
        "blockCode": block_code,
        "systemName": f"{block_code} Tank & Pump Controller",
        "equipmentId": f"TS-{block_code}",
        "facilityName": f"{block_code} Block",
        "operatingMode": "AUTO",
        "flowDirection": "FORWARD",
        "suctionValveState": "OPEN",
        "dischargeValveState": "OPEN",
        "outletValveState": "OPEN",
        "pumpState": "STOPPED",
        "motorState": "IDLE",
        "irlRelayState": "OFF",
        "supplyVoltageVolts": 0.0,
        "motorCurrentAmps": 0.0,
        "motorPowerKw": 0.0,
        "powerFactor": 0.85,
        "controllerTag": controller_tag,
        "controllerHealth": "Awaiting Hardware Telemetry",
        "dataSource": "CONFIGURED",
        "lastUpdated": now_iso,
        "sourceTank": {
            "id": f"{block_code}-SUMP",
            "tag": f"{block_code[:3].upper()}-SUMP",
            "name": "Underground Sump",
            "levelPercent": 0.0,
            "capacityLiters": 20000,
        },
        "destinationTank": {
            "id": f"{block_code}-ROOF",
            "tag": f"{block_code[:3].upper()}-ROOF",
            "name": "Terrace Overhead Tank",
            "levelPercent": 0.0,
            "capacityLiters": 15000,
        },
        "autoControl": {
            "timingMode": "WLC",
            "destLowStartPct": 35,
            "destHighStopPct": 85,
            "sourceLowCutoffPct": 20,
            "cyclicRunSec": 24,
            "cyclicRestSec": 16,
            "scheduleOnTime": "06:00",
            "scheduleOffTime": "22:00",
            "combineWlcWithTimers": True,
            "ultraStartLevelM": 0.3,
            "ultraEndLevelM": 1.2,
            "lastAutoAction": "WLC Auto monitoring initialized",
        },
        "hardware": {
            "status": "NORMAL",
            "tripFlags": {"vHigh": False, "vLow": False, "iHigh": False, "iLow": False},
            "motorRelays": {"motor1On": False, "motor2On": False, "motor3On": False},
            "protection": default_protection_config(),
        },
    }
