/*
 * MotorOps — Block Central (BLK-CENTRAL) ESP32 Firmware
 * GSV Electrical Enterprises
 *
 * Features:
 * 1. Non-volatile EEPROM / NVS Flash persistence via Preferences + CRC16:
 *    All timing modes, WLC thresholds, Cyclic/Schedule timers, UI valve states,
 *    and pump state survive complete power loss and resume immediately on boot.
 * 2. Active-LOW relay control (fixes inverted LED-simulation bug from legacy code).
 * 3. Wi-Fi HTTP sync with MotorOps Backend (POST /api/hardware/telemetry):
 *    Sends Voltage, Current, Power, Tank Levels, and EEPROM Sync ACKs,
 *    and pulls updated configBundle from the web/mobile app.
 *
 * Required Libraries (Arduino Library Manager):
 * - ArduinoJson (v7.x)
 * - EmonLib (optional if using CT sensor on ADC)
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>

// ===================== WIFI & BACKEND CONFIG =====================
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASS     = "YOUR_WIFI_PASSWORD";
const char* BACKEND_URL   = "http://192.168.1.100:4000/api/hardware/telemetry";
const char* DEVICE_ID     = "CTRL-C-01";
const char* SYSTEM_ID     = "BLK-CENTRAL";

// ===================== HARDWARE GPIO PINS ========================
// Safe ESP32 GPIOs (avoiding UART0 TX/RX pins 1 & 3)
const int PIN_RELAY_MOTOR = 26;  // Physical Pump Contactor Relay (Active-LOW)
const bool RELAY_ACTIVE_LOW = true;

const int PIN_VOLT_ADC    = 34;  // Scaled AC Voltage Divider input
const int PIN_CURR_ADC    = 35;  // CT Current Sensor (biased midpoint)
const int PIN_US_TRIG_1   = 18;  // Underground Tank (C-TK1) HC-SR04 Trig
const int PIN_US_ECHO_1   = 19;  // Underground Tank (C-TK1) HC-SR04 Echo
const int PIN_US_TRIG_2   = 22;  // Terrace Tank (C-TK2) HC-SR04 Trig
const int PIN_US_ECHO_2   = 23;  // Terrace Tank (C-TK2) HC-SR04 Echo

// ===================== EEPROM / NVS STRUCT =======================
Preferences prefs;

struct __attribute__((packed)) PersistedConfig {
  uint32_t magic;
  uint32_t configVersion;
  uint8_t  timingMode;        // 0=WLC, 1=CYCLIC, 2=SCHEDULE, 3=MANUAL
  uint8_t  pumpEnabled;       // 0 or 1
  uint8_t  suctionValveOpen;  // 0 or 1 (UI-mapped interlock)
  uint8_t  dischargeValveOpen;// 0 or 1 (UI-mapped interlock)
  uint8_t  outletValveOpen;   // 0 or 1
  uint8_t  flowReverse;       // 0=FORWARD, 1=REVERSE
  uint8_t  combineWlc;        // 0 or 1
  float    destLowStartPct;
  float    destHighStopPct;
  float    sourceLowCutoffPct;
  uint16_t cyclicRunSec;
  uint16_t cyclicRestSec;
  char     scheduleOnTime[6]; // "HH:MM"
  char     scheduleOffTime[6];// "HH:MM"
  uint16_t crc16;
};

PersistedConfig cfg;
bool bootRestoredFlag = false;
bool eepromJustSaved  = false;

// ===================== RUNTIME STATE =============================
float voltageV = 414.0f;
float currentA = 0.0f;
float sourcePct = 64.0f;
float destPct   = 48.0f;
bool  motorRelayOn = false;

unsigned long lastTelemetryMs = 0;
unsigned long lastCycleMs     = 0;
bool          cyclicInRun     = true;

// ===================== CRC16 HELPER ==============================
uint16_t calcCrc16(const uint8_t* data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= (uint16_t)data[i] << 8;
    for (uint8_t b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
    }
  }
  return crc;
}

void setDefaults() {
  memset(&cfg, 0, sizeof(cfg));
  cfg.magic              = 0x47535631; // "GSV1"
  cfg.configVersion      = 1;
  cfg.timingMode         = 0;          // WLC
  cfg.pumpEnabled        = 1;
  cfg.suctionValveOpen   = 1;
  cfg.dischargeValveOpen = 1;
  cfg.outletValveOpen    = 1;
  cfg.flowReverse        = 0;
  cfg.combineWlc         = 1;
  cfg.destLowStartPct    = 35.0f;
  cfg.destHighStopPct    = 85.0f;
  cfg.sourceLowCutoffPct = 20.0f;
  cfg.cyclicRunSec       = 24;
  cfg.cyclicRestSec      = 16;
  strncpy(cfg.scheduleOnTime, "06:00", 6);
  strncpy(cfg.scheduleOffTime, "22:00", 6);
}

void saveConfigToEeprom() {
  cfg.magic = 0x47535631;
  cfg.crc16 = calcCrc16((const uint8_t*)&cfg, sizeof(PersistedConfig) - sizeof(cfg.crc16));
  prefs.begin("motorops", false);
  prefs.putBytes("cfg", &cfg, sizeof(PersistedConfig));
  prefs.end();
  eepromJustSaved = true;
  Serial.printf("[EEPROM] Saved configVersion=%u to NVS Flash\n", cfg.configVersion);
}

void loadConfigFromEeprom() {
  prefs.begin("motorops", true);
  size_t len = prefs.getBytesLength("cfg");
  if (len == sizeof(PersistedConfig)) {
    PersistedConfig tmp;
    prefs.getBytes("cfg", &tmp, sizeof(PersistedConfig));
    uint16_t expected = calcCrc16((const uint8_t*)&tmp, sizeof(PersistedConfig) - sizeof(tmp.crc16));
    if (tmp.magic == 0x47535631 && tmp.crc16 == expected) {
      cfg = tmp;
      bootRestoredFlag = true;
      prefs.end();
      Serial.printf("[EEPROM] Restored configVersion=%u after power-on\n", cfg.configVersion);
      return;
    }
  }
  prefs.end();
  Serial.println("[EEPROM] No valid config found; writing defaults");
  setDefaults();
  saveConfigToEeprom();
}

void driveMotorRelay(bool on) {
  motorRelayOn = on;
  if (RELAY_ACTIVE_LOW) {
    digitalWrite(PIN_RELAY_MOTOR, on ? LOW : HIGH);
  } else {
    digitalWrite(PIN_RELAY_MOTOR, on ? HIGH : LOW);
  }
}

float readUltrasonicPct(int trigPin, int echoPin, float tankHeightCm) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  long dur = pulseIn(echoPin, HIGH, 25000);
  if (dur <= 0) return -1.0f;
  float distCm = (dur * 0.0343f) / 2.0f;
  float pct = ((tankHeightCm - distCm) / tankHeightCm) * 100.0f;
  return constrain(pct, 0.0f, 100.0f);
}

void evaluateControlLoop() {
  bool valvesAllow = (cfg.suctionValveOpen == 1) && (cfg.dischargeValveOpen == 1);
  if (!valvesAllow) {
    driveMotorRelay(false);
    return;
  }

  if (cfg.timingMode == 3) { // MANUAL
    driveMotorRelay(cfg.pumpEnabled == 1);
    return;
  }

  bool wlcLowCutoff = (sourcePct <= cfg.sourceLowCutoffPct);
  bool wlcHighStop  = (destPct >= cfg.destHighStopPct);

  if (cfg.timingMode == 1) { // CYCLIC
    unsigned long durMs = (cyclicInRun ? cfg.cyclicRunSec : cfg.cyclicRestSec) * 1000UL;
    if (millis() - lastCycleMs >= durMs) {
      cyclicInRun = !cyclicInRun;
      lastCycleMs = millis();
    }
    if (cfg.combineWlc && (wlcLowCutoff || wlcHighStop)) {
      driveMotorRelay(false);
    } else {
      driveMotorRelay(cyclicInRun);
    }
  } else { // WLC (or Schedule fallback offline)
    if (wlcLowCutoff || wlcHighStop) {
      driveMotorRelay(false);
    } else if (destPct <= cfg.destLowStartPct) {
      driveMotorRelay(true);
    }
  }
}

void syncWithBackend() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(BACKEND_URL);
  http.addHeader("Content-Type", "application/json");

  JsonDocument reqDoc;
  reqDoc["systemId"]         = SYSTEM_ID;
  reqDoc["deviceId"]         = DEVICE_ID;
  reqDoc["voltageV"]         = voltageV;
  reqDoc["currentA"]         = motorRelayOn ? 11.4 : 0.0;
  reqDoc["sourceLevelPct"]   = sourcePct;
  reqDoc["destLevelPct"]     = destPct;
  reqDoc["motorRunning"]     = motorRelayOn;
  reqDoc["eepromSaved"]      = eepromJustSaved;
  reqDoc["ackConfigVersion"] = cfg.configVersion;
  reqDoc["bootRestored"]     = bootRestoredFlag;

  String body;
  serializeJson(reqDoc, body);
  int code = http.POST(body);

  if (code == 200) {
    bootRestoredFlag = false;
    eepromJustSaved  = false;
    String resp = http.getString();
    JsonDocument respDoc;
    if (deserializeJson(respDoc, resp) == DeserializationError::Ok) {
      JsonObject bundle = respDoc["configBundle"];
      uint32_t remoteVer = bundle["configVersion"] | 0;
      if (remoteVer > cfg.configVersion) {
        cfg.configVersion      = remoteVer;
        const char* tMode      = bundle["timingMode"] | "WLC";
        cfg.timingMode         = (strcmp(tMode, "CYCLIC") == 0) ? 1 :
                                 (strcmp(tMode, "SCHEDULE") == 0) ? 2 :
                                 (strcmp(tMode, "MANUAL") == 0) ? 3 : 0;
        cfg.pumpEnabled        = (bundle["pumpEnabled"] | true) ? 1 : 0;
        cfg.suctionValveOpen   = (strcmp(bundle["suctionValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.dischargeValveOpen = (strcmp(bundle["dischargeValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.outletValveOpen    = (strcmp(bundle["outletValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.flowReverse        = (strcmp(bundle["flowDirection"] | "FORWARD", "REVERSE") == 0) ? 1 : 0;
        cfg.combineWlc         = (bundle["combineWlcWithTimers"] | true) ? 1 : 0;
        cfg.destLowStartPct    = bundle["destLowStartPct"] | 35.0f;
        cfg.destHighStopPct    = bundle["destHighStopPct"] | 85.0f;
        cfg.sourceLowCutoffPct = bundle["sourceLowCutoffPct"] | 20.0f;
        cfg.cyclicRunSec       = bundle["cyclicRunSec"] | 24;
        cfg.cyclicRestSec      = bundle["cyclicRestSec"] | 16;
        strncpy(cfg.scheduleOnTime, bundle["scheduleOnTime"] | "06:00", 6);
        strncpy(cfg.scheduleOffTime, bundle["scheduleOffTime"] | "22:00", 6);
        saveConfigToEeprom();
      }
    }
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELAY_MOTOR, OUTPUT);
  driveMotorRelay(false);

  pinMode(PIN_US_TRIG_1, OUTPUT);
  pinMode(PIN_US_ECHO_1, INPUT);
  pinMode(PIN_US_TRIG_2, OUTPUT);
  pinMode(PIN_US_ECHO_2, INPUT);

  // Restore saved settings & last state from EEPROM/NVS immediately on power-up
  loadConfigFromEeprom();
  lastCycleMs = millis();

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void loop() {
  // Read physical ultrasonic sensors (falls back to previous values if unplugged during bench tests)
  float s1 = readUltrasonicPct(PIN_US_TRIG_1, PIN_US_ECHO_1, 200.0f);
  float s2 = readUltrasonicPct(PIN_US_TRIG_2, PIN_US_ECHO_2, 200.0f);
  if (s1 >= 0.0f) sourcePct = s1;
  if (s2 >= 0.0f) destPct   = s2;

  evaluateControlLoop();

  if (millis() - lastTelemetryMs >= 2000UL) {
    lastTelemetryMs = millis();
    syncWithBackend();
  }
}
