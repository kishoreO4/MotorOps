from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Literal, Optional


BoardId = Literal[
    "ESP32",
    "ESP8266",
    "ARDUINO_UNO",
    "ARDUINO_MEGA",
    "ARDUINO_NANO",
    "CUSTOM_MCU",
]


@dataclass(frozen=True)
class PinRule:
    pin: str
    role: str
    label: str = ""
    enabled: bool = True
    active_low: bool = False


@dataclass(frozen=True)
class BoardProfile:
    board_id: BoardId
    display_name: str
    family: Literal["ESP", "AVR", "GENERIC"]
    mcu: str
    logic_voltage_v: float
    adc_resolution_bits: int
    transports: List[str]
    native_wifi: bool
    native_ota_supported: bool
    requires_external_module_for_ota: bool
    ota_method: str
    recommended_external_bridge: Optional[str]
    flash_kb: int
    ram_kb: int
    safe_digital_pins: List[str]
    adc_pins: List[str]
    default_pins: List[PinRule] = field(default_factory=list)


BOARD_PROFILES: Dict[str, BoardProfile] = {
    "ESP32": BoardProfile(
        board_id="ESP32",
        display_name="ESP32 DevKit / WROOM-32",
        family="ESP",
        mcu="Xtensa Dual-Core LX6",
        logic_voltage_v=3.3,
        adc_resolution_bits=12,
        transports=["WIFI", "HTTP", "HTTPS", "MQTT", "SERIAL"],
        native_wifi=True,
        native_ota_supported=True,
        requires_external_module_for_ota=False,
        ota_method="HTTP_UPDATE",
        recommended_external_bridge=None,
        flash_kb=4096,
        ram_kb=520,
        safe_digital_pins=[
            "GPIO4", "GPIO5", "GPIO13", "GPIO14", "GPIO16", "GPIO17",
            "GPIO18", "GPIO19", "GPIO21", "GPIO22", "GPIO23", "GPIO25",
            "GPIO26", "GPIO27", "GPIO32", "GPIO33",
        ],
        adc_pins=["GPIO32", "GPIO33", "GPIO34", "GPIO35", "GPIO36", "GPIO39"],
        default_pins=[
            PinRule("GPIO26", "MOTOR_1_RELAY", "Primary Contactor (Active-LOW)", True, True),
            PinRule("GPIO18", "ULTRASONIC_TRIG", "Tank Sensor Trig", True, False),
            PinRule("GPIO19", "ULTRASONIC_ECHO", "Tank Sensor Echo", True, False),
            PinRule("GPIO34", "VOLTAGE_SENSOR", "AC Line Voltage ADC", True, False),
            PinRule("GPIO35", "CURRENT_SENSOR", "CT Motor Current ADC", True, False),
        ],
    ),
    "ESP8266": BoardProfile(
        board_id="ESP8266",
        display_name="ESP8266 NodeMCU / Wemos D1 Mini",
        family="ESP",
        mcu="Tensilica L106 80/160MHz",
        logic_voltage_v=3.3,
        adc_resolution_bits=10,
        transports=["WIFI", "HTTP", "HTTPS", "MQTT", "SERIAL"],
        native_wifi=True,
        native_ota_supported=True,
        requires_external_module_for_ota=False,
        ota_method="HTTP_UPDATE",
        recommended_external_bridge=None,
        flash_kb=4096,
        ram_kb=80,
        safe_digital_pins=["D1 (GPIO5)", "D2 (GPIO4)", "D5 (GPIO14)", "D6 (GPIO12)", "D7 (GPIO13)"],
        adc_pins=["A0"],
        default_pins=[
            PinRule("D5 (GPIO14)", "MOTOR_1_RELAY", "Motor Relay", True, True),
            PinRule("D6 (GPIO12)", "VALVE_103_OUTLET", "House Outlet Solenoid", True, True),
            PinRule("D1 (GPIO5)", "ULTRASONIC_TRIG", "Tank Trig", True, False),
            PinRule("D2 (GPIO4)", "ULTRASONIC_ECHO", "Tank Echo", True, False),
            PinRule("A0", "VOLTAGE_SENSOR", "Analog Voltage/Current", True, False),
        ],
    ),
    "ARDUINO_UNO": BoardProfile(
        board_id="ARDUINO_UNO",
        display_name="Arduino UNO R3 (ATmega328P)",
        family="AVR",
        mcu="ATmega328P 16MHz",
        logic_voltage_v=5.0,
        adc_resolution_bits=10,
        transports=["SERIAL", "HTTP", "MQTT"],
        native_wifi=False,
        native_ota_supported=False,
        requires_external_module_for_ota=True,
        ota_method="SERIAL_AVRDUDE_OR_EXTERNAL_WIFI",
        recommended_external_bridge="USB Serial Bridge to MotorOps Server or ESP-01 AT Co-processor",
        flash_kb=32,
        ram_kb=2,
        safe_digital_pins=["D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13"],
        adc_pins=["A0", "A1", "A2", "A3", "A4", "A5"],
        default_pins=[
            PinRule("D7", "MOTOR_1_RELAY", "Pump Relay", True, True),
            PinRule("D8", "ULTRASONIC_TRIG", "Ultrasonic Trig", True, False),
            PinRule("D9", "ULTRASONIC_ECHO", "Ultrasonic Echo", True, False),
            PinRule("D2", "FLOW_SENSOR", "Hall Flow Sensor INT0", True, False),
            PinRule("A0", "VOLTAGE_SENSOR", "Line Voltage Sensor", True, False),
            PinRule("A1", "CURRENT_SENSOR", "Motor Current Sensor", True, False),
        ],
    ),
    "ARDUINO_MEGA": BoardProfile(
        board_id="ARDUINO_MEGA",
        display_name="Arduino Mega 2560",
        family="AVR",
        mcu="ATmega2560 16MHz",
        logic_voltage_v=5.0,
        adc_resolution_bits=10,
        transports=["SERIAL", "HTTP", "MQTT"],
        native_wifi=False,
        native_ota_supported=False,
        requires_external_module_for_ota=True,
        ota_method="SERIAL_AVRDUDE_OR_EXTERNAL_WIFI",
        recommended_external_bridge="USB Serial Bridge or ESP8266/ESP-01 on Serial1 (pins 18/19)",
        flash_kb=256,
        ram_kb=8,
        safe_digital_pins=[
            "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13",
            "D22", "D23", "D24", "D25", "D26", "D27", "D28", "D29", "D30", "D31", "D32",
        ],
        adc_pins=["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"],
        default_pins=[
            PinRule("D22", "MOTOR_1_RELAY", "Motor 1 Relay", True, True),
            PinRule("D23", "MOTOR_2_RELAY", "Motor 2 Relay", True, True),
            PinRule("D24", "MOTOR_3_RELAY", "Motor 3 Relay", True, True),
            PinRule("D26", "VALVE_101_SUCTION", "Suction Solenoid", True, True),
            PinRule("D27", "VALVE_102_TRANSFER", "Transfer Solenoid", True, True),
            PinRule("D28", "VALVE_103_OUTLET", "Outlet Solenoid", True, True),
            PinRule("A0", "VOLTAGE_SENSOR", "Line Voltage ADC", True, False),
            PinRule("A1", "CURRENT_SENSOR", "CT Current ADC", True, False),
        ],
    ),
    "ARDUINO_NANO": BoardProfile(
        board_id="ARDUINO_NANO",
        display_name="Arduino Nano (ATmega328P)",
        family="AVR",
        mcu="ATmega328P 16MHz",
        logic_voltage_v=5.0,
        adc_resolution_bits=10,
        transports=["SERIAL", "HTTP", "MQTT"],
        native_wifi=False,
        native_ota_supported=False,
        requires_external_module_for_ota=True,
        ota_method="SERIAL_AVRDUDE_OR_EXTERNAL_WIFI",
        recommended_external_bridge="USB Serial Bridge or ESP-01 Wi-Fi Shield",
        flash_kb=32,
        ram_kb=2,
        safe_digital_pins=["D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12"],
        adc_pins=["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"],
        default_pins=[
            PinRule("D5", "MOTOR_1_RELAY", "Motor Relay", True, True),
            PinRule("D6", "ULTRASONIC_TRIG", "Tank Trig", True, False),
            PinRule("D7", "ULTRASONIC_ECHO", "Tank Echo", True, False),
            PinRule("A0", "VOLTAGE_SENSOR", "Line Voltage", True, False),
            PinRule("A1", "CURRENT_SENSOR", "Motor Current", True, False),
        ],
    ),
    "CUSTOM_MCU": BoardProfile(
        board_id="CUSTOM_MCU",
        display_name="Generic Compatible Controller",
        family="GENERIC",
        mcu="Configurable MCU",
        logic_voltage_v=3.3,
        adc_resolution_bits=12,
        transports=["HTTP", "MQTT", "SERIAL"],
        native_wifi=False,
        native_ota_supported=False,
        requires_external_module_for_ota=True,
        ota_method="SERIAL_AVRDUDE_OR_EXTERNAL_WIFI",
        recommended_external_bridge="USB Serial Bridge or External Wi-Fi Module",
        flash_kb=64,
        ram_kb=8,
        safe_digital_pins=["D2", "D3", "D4", "D5", "D6", "D7", "D8"],
        adc_pins=["A0", "A1"],
        default_pins=[PinRule("D5", "MOTOR_1_RELAY", "Primary Relay", True, True)],
    ),
}


def resolve_board_profile(raw_board_type: Optional[str]) -> BoardProfile:
    key = (raw_board_type or "ESP32").strip().upper().replace(" ", "_").replace("-", "_")
    if key in BOARD_PROFILES:
        return BOARD_PROFILES[key]
    if "8266" in key or "NODEMCU" in key:
        return BOARD_PROFILES["ESP8266"]
    if "MEGA" in key:
        return BOARD_PROFILES["ARDUINO_MEGA"]
    if "NANO" in key:
        return BOARD_PROFILES["ARDUINO_NANO"]
    if "UNO" in key:
        return BOARD_PROFILES["ARDUINO_UNO"]
    if "ESP32" in key:
        return BOARD_PROFILES["ESP32"]
    return BOARD_PROFILES["CUSTOM_MCU"]


def validate_board_pins(board_type: str, pin_assignments: List[dict]) -> dict:
    import re

    profile = resolve_board_profile(board_type)
    warnings: List[str] = []
    seen = set()

    for row in pin_assignments:
        if row.get("enabled", True) is False:
            continue
        pin = str(row.get("pin", "")).strip()
        role = str(row.get("role", "")).strip()
        norm = pin.upper()
        if not norm:
            warnings.append(f"Empty pin specified for role {role}.")
            continue
        if norm in seen:
            warnings.append(f"Duplicate active pin assignment on {pin}.")
        seen.add(norm)
        if profile.board_id == "ESP32" and re.match(r"^(GPIO)?(1|3|6|7|8|9|10|11)\b", norm):
            warnings.append(f"{pin} conflicts with ESP32 UART0/SPI Flash internal pins.")

    return {
        "valid": len(warnings) == 0,
        "warnings": warnings,
        "board_id": profile.board_id,
    }
