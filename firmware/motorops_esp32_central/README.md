# MotorOps ESP32 Firmware — Block Central (`BLK-CENTRAL`)

This sketch runs on the physical ESP32 hardware connected to **Block Central** and persists all MotorOps app settings and operating states in **non-volatile NVS/EEPROM flash** so they survive power outages.

## How Power-Loss Persistence Works
1. Whenever you change **WLC limits, Cyclic timers, Daily Schedule, Flow Direction, Motor Start/Stop, or UI Valves** in the MotorOps app, the Backend increments `configVersion` and returns `configBundle` in `POST /api/hardware/telemetry`.
2. The ESP32 writes the updated `PersistedConfig` struct + **CRC16 checksum** into NVS Flash (`Preferences` namespace `"motorops"`).
3. On the next heartbeat, the ESP32 sends `eepromSaved: true` and `ackConfigVersion`, updating the MotorOps UI badge to **`EEPROM Synced`**.
4. When power is turned **OFF and back ON**, `setup()` immediately calls `loadConfigFromEeprom()` before Wi-Fi even connects, restores your exact timings and relay rules, and reports `bootRestored: true` to the backend activity log.

## Setup
1. Open [motorops_esp32_central.ino](file:///c:/MotorOps/firmware/motorops_esp32_central/motorops_esp32_central.ino) in Arduino IDE / PlatformIO.
2. Install **ArduinoJson** (v7.x) via Library Manager.
3. Update `WIFI_SSID`, `WIFI_PASS`, and `BACKEND_URL` (your laptop's LAN IPv4 address + `:4000/api/hardware/telemetry`).
4. Flash to your ESP32 board.
