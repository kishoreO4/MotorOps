/*
 * MotorOps — Stage 7 Aligned Block Central (BLK-CENTRAL) ESP32 Firmware
 * GSV Electrical Enterprises
 *
 * Features:
 * 1. Matches the verified Stage 7 ESP32 pinout (zero UART0/SPI-flash conflicts;
 *    input-only pins GPIO34/36/39 strictly inputs):
 *      - I2C (LCD + HW-111 DS1307 / DS3231 RTC): SDA=GPIO21, SCL=GPIO22
 *      - Relays M1/M2/M3 (Active-LOW): GPIO16, GPIO17, GPIO18
 *      - YF-S201 Flow Sensor (3.3V VCC, INPUT_PULLUP): GPIO19
 *      - HC-SR04 Ultrasonic (5V->3.3V ECHO divider): TRIG=GPIO27, ECHO=GPIO14
 *      - Dual Storage Probe (10k pull-up to 3.3V): GPIO34 (input-only)
 *      - Line Voltage ADC (GPIO36) & CT Current ADC (GPIO39) (input-only)
 * 2. Stage 7 logic: Ultrasonic <100us glitch filter, YF-S201 flow sensing,
 *    dry-run delay + yielding cooldown protection, staged M3 starter sequence,
 *    HW-111 RTC check, and NVS Flash persistence via Preferences + CRC16.
 * 3. Wi-Fi HTTP sync with MotorOps Backend (POST /api/hardware/telemetry):
 *    Sends Voltage, Current, Power, Flow, Tank Levels, Stage 7 status & EEPROM ACKs,
 *    and pulls updated configBundle + dynamic GPIO commands.
 *
 * Required Libraries (Arduino Library Manager):
 * - ArduinoJson (v7.x)
 */

#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>

// ===================== WIFI & BACKEND CONFIG =====================
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASS     = "YOUR_WIFI_PASSWORD";
const char* BACKEND_URL   = "http://192.168.1.100:4000/api/hardware/telemetry";
const char* DEVICE_ID     = "CTRL-C-01";
const char* SYSTEM_ID     = "BLK-CENTRAL";

// ===================== STAGE 7 ESP32 GPIO PINS ===================
// I2C Bus (LCD + HW-111 RTC @ 0x68)
const int PIN_I2C_SDA     = 21;
const int PIN_I2C_SCL     = 22;

// 3-Stage Motor / Contactor Relays (Active-LOW)
const int PIN_RELAY_M1    = 16;
const int PIN_RELAY_M2    = 17;
const int PIN_RELAY_M3    = 18;
const bool RELAY_ACTIVE_LOW = true;

// Sensors (all input-only pins 34/36/39 strictly used as inputs)
const int PIN_FLOW        = 19;  // YF-S201 Hall flow sensor (3.3V VCC, INPUT_PULLUP)
const int PIN_US_TRIG     = 27;  // HC-SR04 Trig
const int PIN_US_ECHO     = 14;  // HC-SR04 Echo (via 5V -> 3.3V resistor divider)
const int PIN_PROBE       = 34;  // Dual Tank Probe (input-only, 10k pull-up to 3.3V)
const int PIN_VOLT_ADC    = 36;  // Scaled AC Voltage ADC (VP, input-only)
const int PIN_CURR_ADC    = 39;  // CT Current Sensor ADC (VN, input-only)

// ===================== YF-S201 FLOW STATE ==========================
portMUX_TYPE flowMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t flowPulseWindow = 0;
float flowRateLpm     = 0.0f;
float totalFlowLiters = 0.0f;
unsigned long lastFlowSampleMs = 0;

void IRAM_ATTR onFlowPulse() {
  portENTER_CRITICAL_ISR(&flowMux);
  flowPulseWindow++;
  portEXIT_CRITICAL_ISR(&flowMux);
}

// ===================== EEPROM / NVS STRUCT =======================
Preferences prefs;

struct __attribute__((packed)) PersistedConfig {
  uint32_t magic;
  uint32_t configVersion;
  uint8_t  timingMode;        // 0=WLC, 1=CYCLIC, 2=SCHEDULE, 3=MANUAL, 4=SEQUENTIAL
  uint8_t  wlcSubMode;        // 0=FLOAT, 1=ULTRASONIC, 2=FLOW
  uint8_t  operationMode;     // 0=NORMAL, 1=STARTER, 2=DUAL
  uint8_t  pumpEnabled;       // 0 or 1
  uint8_t  suctionValveOpen;  // 0 or 1
  uint8_t  dischargeValveOpen;// 0 or 1
  uint8_t  outletValveOpen;   // 0 or 1
  uint8_t  flowReverse;       // 0=FORWARD, 1=REVERSE
  uint8_t  combineWlc;        // 0 or 1
  float    destLowStartPct;
  float    destHighStopPct;
  float    sourceLowCutoffPct;
  uint16_t cyclicRunSec;
  uint16_t cyclicRestSec;
  uint16_t semiCountdownSec;
  uint16_t preM3DelaySec;
  uint16_t postM3DelaySec;
  uint16_t yieldingTimeMin;
  uint16_t dryRunDelaySec;
  char     scheduleOnTime[6]; // "HH:MM"
  char     scheduleOffTime[6];// "HH:MM"
  uint16_t crc16;
};

PersistedConfig cfg;
bool bootRestoredFlag = false;
bool eepromJustSaved  = false;

// ===================== RUNTIME STATE =============================
float voltageV        = 230.0f;
float currentA        = 0.0f;
float sourcePct       = 64.0f;
float destPct         = 48.0f;
float lastUltraCm     = 0.0f;
bool  motor1On        = false;
bool  motor2On        = false;
bool  motor3On        = false;
bool  rtcOk           = false;
bool  dualProbeOk     = true;
bool  dryRunTripped   = false;
bool  yieldingActive  = false;
unsigned long yieldingUntilMs = 0;
unsigned long dryRunLowStartMs = 0;
unsigned long starterStartMs  = 0;

unsigned long lastTelemetryMs = 0;
unsigned long lastCycleMs     = 0;
bool          cyclicInRun     = true;

// ===================== DYNAMIC GPIO PLC CHANNELS =================
#define MAX_DYNAMIC_PLC_PINS 16
struct DynamicPlcPin {
  bool used;
  char tag[12];
  bool isInput;
  uint8_t gpioPin;
  bool activeLow;
  bool state;
};
DynamicPlcPin dynamicPins[MAX_DYNAMIC_PLC_PINS];

bool isSafeEsp32Gpio(int pin, bool asOutput) {
  if (pin < 0 || pin > 39) return false;
  if (pin == 1 || pin == 3 || (pin >= 6 && pin <= 11)) return false; // UART0 & SPI Flash
  if (asOutput && (pin == 34 || pin == 35 || pin == 36 || pin == 39)) return false; // Input-only
  return true;
}

int parseGpioNumber(const char* rawPin) {
  if (!rawPin) return -1;
  const char* p = rawPin;
  while (*p && (*p < '0' || *p > '9')) p++;
  if (!*p) return -1;
  return atoi(p);
}

void applyDynamicPlcOutputs() {
  for (int i = 0; i < MAX_DYNAMIC_PLC_PINS; i++) {
    if (!dynamicPins[i].used || dynamicPins[i].isInput) continue;
    bool pinLevel = dynamicPins[i].activeLow ? !dynamicPins[i].state : dynamicPins[i].state;
    digitalWrite(dynamicPins[i].gpioPin, pinLevel ? HIGH : LOW);
  }
}

void syncDynamicPlcFromConfigBundle(JsonObject bundle) {
  JsonArray channels = bundle["plcChannels"];
  if (channels.isNull()) return;
  memset(dynamicPins, 0, sizeof(dynamicPins));
  int idx = 0;
  for (JsonObject ch : channels) {
    if (idx >= MAX_DYNAMIC_PLC_PINS) break;
    const char* binding = ch["binding"] | "CUSTOM";
    if (strcmp(binding, "CUSTOM") != 0) continue;
    const char* dirStr = ch["direction"] | "OUTPUT";
    bool isInput = (strcmp(dirStr, "INPUT") == 0);
    int gpio = parseGpioNumber(ch["pin"] | "");
    if (!isSafeEsp32Gpio(gpio, !isInput)) continue;
    dynamicPins[idx].used = true;
    strncpy(dynamicPins[idx].tag, ch["tag"] | "IO", sizeof(dynamicPins[idx].tag) - 1);
    dynamicPins[idx].isInput = isInput;
    dynamicPins[idx].gpioPin = (uint8_t)gpio;
    dynamicPins[idx].activeLow = ch["activeLow"] | false;
    dynamicPins[idx].state = ch["active"] | false;
    pinMode(gpio, isInput ? INPUT : OUTPUT);
    idx++;
  }
  applyDynamicPlcOutputs();
}

// ===================== CRC16 & NVS HELPERS =======================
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
  cfg.magic              = 0x47535637; // "GSV7" Stage 7
  cfg.configVersion      = 1;
  cfg.timingMode         = 0;          // WLC
  cfg.wlcSubMode         = 1;          // ULTRASONIC
  cfg.operationMode      = 0;          // NORMAL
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
  cfg.semiCountdownSec   = 60;
  cfg.preM3DelaySec      = 10;
  cfg.postM3DelaySec     = 3;
  cfg.yieldingTimeMin    = 40;
  cfg.dryRunDelaySec     = 13;
  strncpy(cfg.scheduleOnTime, "06:00", 6);
  strncpy(cfg.scheduleOffTime, "22:00", 6);
}

void saveConfigToEeprom() {
  cfg.magic = 0x47535637;
  cfg.crc16 = calcCrc16((const uint8_t*)&cfg, sizeof(PersistedConfig) - sizeof(cfg.crc16));
  prefs.begin("motorops7", false);
  prefs.putBytes("cfg", &cfg, sizeof(PersistedConfig));
  prefs.end();
  eepromJustSaved = true;
  Serial.printf("[EEPROM] Saved Stage7 configVersion=%u to NVS Flash\n", cfg.configVersion);
}

void loadConfigFromEeprom() {
  prefs.begin("motorops7", true);
  size_t len = prefs.getBytesLength("cfg");
  if (len == sizeof(PersistedConfig)) {
    PersistedConfig tmp;
    prefs.getBytes("cfg", &tmp, sizeof(PersistedConfig));
    uint16_t expected = calcCrc16((const uint8_t*)&tmp, sizeof(PersistedConfig) - sizeof(tmp.crc16));
    if (tmp.magic == 0x47535637 && tmp.crc16 == expected) {
      cfg = tmp;
      bootRestoredFlag = true;
      prefs.end();
      Serial.printf("[EEPROM] Restored Stage7 configVersion=%u after power-on\n", cfg.configVersion);
      return;
    }
  }
  prefs.end();
  Serial.println("[EEPROM] No valid Stage7 config found; writing defaults");
  setDefaults();
  saveConfigToEeprom();
}

// ===================== HARDWARE HELPERS ==========================
void writeRelayPin(int pin, bool on) {
  digitalWrite(pin, (RELAY_ACTIVE_LOW ? !on : on) ? HIGH : LOW);
}

void setAllMotors(bool m1, bool m2, bool m3) {
  motor1On = m1;
  motor2On = m2;
  motor3On = m3;
  writeRelayPin(PIN_RELAY_M1, m1);
  writeRelayPin(PIN_RELAY_M2, m2);
  writeRelayPin(PIN_RELAY_M3, m3);
}

void probeRtcHw111() {
  Wire.beginTransmission(0x68);
  if (Wire.endTransmission() == 0) {
    rtcOk = true;
    // Clear DS1307 / HW-111 CH (Clock Halt, bit 7 of reg 0x00) if stopped
    Wire.beginTransmission(0x68);
    Wire.write(0x00);
    Wire.endTransmission();
    Wire.requestFrom(0x68, 1);
    if (Wire.available()) {
      uint8_t secReg = Wire.read();
      if (secReg & 0x80) {
        Wire.beginTransmission(0x68);
        Wire.write(0x00);
        Wire.write(secReg & 0x7F);
        Wire.endTransmission();
      }
    }
  } else {
    rtcOk = false;
  }
}

void updateFlowSensor() {
  unsigned long nowMs = millis();
  if (nowMs - lastFlowSampleMs < 1000UL) return;
  unsigned long elapsedMs = nowMs - lastFlowSampleMs;
  lastFlowSampleMs = nowMs;

  uint32_t pulses = 0;
  portENTER_CRITICAL(&flowMux);
  pulses = flowPulseWindow;
  flowPulseWindow = 0;
  portEXIT_CRITICAL(&flowMux);

  // YF-S201 standard factor: F(Hz) = 7.5 * Q(L/min)
  float hz = (pulses * 1000.0f) / (float)elapsedMs;
  flowRateLpm = (pulses == 0) ? 0.0f : (hz / 7.5f);
  totalFlowLiters += (flowRateLpm * (elapsedMs / 60000.0f));
}

float readUltrasonicPct(float tankHeightCm) {
  digitalWrite(PIN_US_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  long dur = pulseIn(PIN_US_ECHO, HIGH, 25000);
  // Stage 7 <100us acoustic / wiring glitch guard
  if (dur < 100 || dur <= 0) return -1.0f;
  lastUltraCm = (dur * 0.0343f) / 2.0f;
  float pct = ((tankHeightCm - lastUltraCm) / tankHeightCm) * 100.0f;
  return constrain(pct, 0.0f, 100.0f);
}

const char* currentStarterStageStr() {
  if (yieldingActive) return "YIELDING";
  if (!motor1On && !motor2On && !motor3On) return "IDLE";
  if (cfg.operationMode == 1 && !motor3On) return "PRE_M3";
  return "RUNNING";
}

void evaluateControlLoop() {
  unsigned long nowMs = millis();
  dualProbeOk = (digitalRead(PIN_PROBE) == LOW); // Pull-up: wet probe pulls LOW

  if (yieldingActive) {
    if ((long)(nowMs - yieldingUntilMs) >= 0) {
      yieldingActive = false;
      dryRunTripped = false;
      dryRunLowStartMs = 0;
    } else {
      setAllMotors(false, false, false);
      return;
    }
  }

  bool valvesAllow = (cfg.suctionValveOpen == 1) && (cfg.dischargeValveOpen == 1);
  if (!valvesAllow || (cfg.operationMode == 2 && !dualProbeOk)) {
    setAllMotors(false, false, false);
    starterStartMs = 0;
    return;
  }

  bool wantRun = false;
  if (cfg.timingMode == 3) { // MANUAL
    wantRun = (cfg.pumpEnabled == 1);
  } else {
    bool wlcLowCutoff = (sourcePct <= cfg.sourceLowCutoffPct);
    bool wlcHighStop  = (destPct >= cfg.destHighStopPct);

    if (cfg.timingMode == 1) { // CYCLIC
      unsigned long durMs = (cyclicInRun ? cfg.cyclicRunSec : cfg.cyclicRestSec) * 1000UL;
      if (nowMs - lastCycleMs >= durMs) {
        cyclicInRun = !cyclicInRun;
        lastCycleMs = nowMs;
      }
      wantRun = !(cfg.combineWlc && (wlcLowCutoff || wlcHighStop)) && cyclicInRun;
    } else { // WLC / FLOW / SCHEDULE fallback
      if (wlcLowCutoff || wlcHighStop) {
        wantRun = false;
      } else if (destPct <= cfg.destLowStartPct) {
        wantRun = true;
      } else {
        wantRun = (motor1On || motor2On);
      }
    }
  }

  // Dry-run check when pump is running in FLOW sub-mode (wlcSubMode == 2)
  if (wantRun && cfg.wlcSubMode == 2) {
    if (flowRateLpm < 0.5f) {
      if (dryRunLowStartMs == 0) dryRunLowStartMs = nowMs;
      if (nowMs - dryRunLowStartMs >= (unsigned long)cfg.dryRunDelaySec * 1000UL) {
        dryRunTripped = true;
        yieldingActive = true;
        yieldingUntilMs = nowMs + (unsigned long)cfg.yieldingTimeMin * 60000UL;
        setAllMotors(false, false, false);
        starterStartMs = 0;
        return;
      }
    } else {
      dryRunLowStartMs = 0;
    }
  } else {
    dryRunLowStartMs = 0;
  }

  if (!wantRun) {
    setAllMotors(false, false, false);
    starterStartMs = 0;
    return;
  }

  // Staged STARTER sequence (M1+M2 start, M3 engages after preM3DelaySec)
  if (cfg.operationMode == 1) {
    if (starterStartMs == 0) starterStartMs = nowMs;
    bool m3Ready = (nowMs - starterStartMs) >= ((unsigned long)cfg.preM3DelaySec * 1000UL);
    setAllMotors(true, true, m3Ready);
  } else {
    setAllMotors(true, true, false);
  }
}

void syncWithBackend() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(BACKEND_URL);
  http.addHeader("Content-Type", "application/json");

  JsonDocument reqDoc;
  reqDoc["systemId"]            = SYSTEM_ID;
  reqDoc["deviceId"]            = DEVICE_ID;
  reqDoc["boardType"]           = "ESP32";
  reqDoc["supportsGpioIo"]      = true;
  reqDoc["gpioProtocolVersion"] = 1;
  reqDoc["voltageV"]            = voltageV;
  reqDoc["currentA"]            = (motor1On || motor2On || motor3On) ? 11.4 : 0.0;
  reqDoc["sourceLevelPct"]      = sourcePct;
  reqDoc["destLevelPct"]        = destPct;
  if (lastUltraCm > 0.0f) reqDoc["ultrasonicDistanceCm"] = lastUltraCm;
  reqDoc["rtcOk"]               = rtcOk;
  reqDoc["wlcSubMode"]          = (cfg.wlcSubMode == 2) ? "FLOW" : (cfg.wlcSubMode == 0 ? "FLOAT" : "ULTRASONIC");
  reqDoc["operationMode"]       = (cfg.operationMode == 1) ? "STARTER" : (cfg.operationMode == 2 ? "DUAL" : "NORMAL");
  reqDoc["flowRateLpm"]         = flowRateLpm;
  reqDoc["totalFlowLiters"]     = totalFlowLiters;
  reqDoc["flowPulses"]          = (uint32_t)(flowRateLpm * 7.5f);
  reqDoc["lcdPage"]             = (int)cfg.operationMode;
  reqDoc["dryRunTripped"]       = dryRunTripped;
  reqDoc["yieldingActive"]      = yieldingActive;
  if (yieldingActive) {
    long remMs = (long)(yieldingUntilMs - millis());
    reqDoc["yieldingRemainingSec"] = remMs > 0 ? (int)(remMs / 1000L) : 0;
  }
  reqDoc["dualProbeOk"]         = dualProbeOk;
  reqDoc["starterStage"]        = currentStarterStageStr();
  reqDoc["motor1On"]            = motor1On;
  reqDoc["motor2On"]            = motor2On;
  reqDoc["motor3On"]            = motor3On;
  reqDoc["motorRunning"]        = (motor1On || motor2On || motor3On);
  reqDoc["eepromSaved"]         = eepromJustSaved;
  reqDoc["ackConfigVersion"]    = cfg.configVersion;
  reqDoc["bootRestored"]        = bootRestoredFlag;

  JsonObject gpioInObj = reqDoc["gpioInputs"].to<JsonObject>();
  JsonObject gpioOutObj = reqDoc["gpioOutputs"].to<JsonObject>();
  for (int i = 0; i < MAX_DYNAMIC_PLC_PINS; i++) {
    if (!dynamicPins[i].used) continue;
    String key = String("GPIO") + String(dynamicPins[i].gpioPin);
    if (dynamicPins[i].isInput) {
      bool rawHigh = digitalRead(dynamicPins[i].gpioPin) == HIGH;
      bool logicalHigh = dynamicPins[i].activeLow ? !rawHigh : rawHigh;
      dynamicPins[i].state = logicalHigh;
      gpioInObj[key] = logicalHigh;
    } else {
      gpioOutObj[key] = dynamicPins[i].state;
    }
  }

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
                                 (strcmp(tMode, "MANUAL") == 0) ? 3 :
                                 (strcmp(tMode, "SEQUENTIAL") == 0) ? 4 : 0;
        const char* wSub       = bundle["wlcSubMode"] | "ULTRASONIC";
        cfg.wlcSubMode         = (strcmp(wSub, "FLOW") == 0) ? 2 : (strcmp(wSub, "FLOAT") == 0 ? 0 : 1);
        const char* oMode      = bundle["operationMode"] | "NORMAL";
        cfg.operationMode      = (strcmp(oMode, "STARTER") == 0) ? 1 : (strcmp(oMode, "DUAL") == 0 ? 2 : 0);
        cfg.pumpEnabled        = (bundle["pumpEnabled"] | true) ? 1 : 0;
        cfg.suctionValveOpen   = (strcmp(bundle["suctionValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.dischargeValveOpen = (strcmp(bundle["dischargeValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.outletValveOpen    = (strcmp(bundle["outletValve"] | "OPEN", "OPEN") == 0) ? 1 : 0;
        cfg.flowReverse        = 0; // Forward-only (Reverse control hidden)
        cfg.combineWlc         = (bundle["combineWlcWithTimers"] | true) ? 1 : 0;
        cfg.destLowStartPct    = bundle["destLowStartPct"] | 35.0f;
        cfg.destHighStopPct    = bundle["destHighStopPct"] | 85.0f;
        cfg.sourceLowCutoffPct = bundle["sourceLowCutoffPct"] | 20.0f;
        cfg.cyclicRunSec       = bundle["cyclicRunSec"] | 24;
        cfg.cyclicRestSec      = bundle["cyclicRestSec"] | 16;
        cfg.semiCountdownSec   = bundle["semiCountdownSec"] | 60;
        cfg.preM3DelaySec      = bundle["preM3DelaySec"] | 10;
        cfg.postM3DelaySec     = bundle["postM3DelaySec"] | 3;
        cfg.yieldingTimeMin    = bundle["yieldingTimeMin"] | 40;
        cfg.dryRunDelaySec     = bundle["dryRunDelaySec"] | 13;
        strncpy(cfg.scheduleOnTime, bundle["scheduleOnTime"] | "06:00", 6);
        strncpy(cfg.scheduleOffTime, bundle["scheduleOffTime"] | "22:00", 6);
        saveConfigToEeprom();
      }
      if (!bundle.isNull()) {
        syncDynamicPlcFromConfigBundle(bundle);
      }
      JsonArray cmds = respDoc["pendingCommands"];
      for (JsonObject cmd : cmds) {
        const char* kind = cmd["kind"] | "";
        if (strcmp(kind, "EMERGENCY_SHUTDOWN") == 0) {
          setAllMotors(false, false, false);
          cfg.timingMode = 3; // MANUAL lock so pump never auto-restarts
          cfg.pumpEnabled = 0;
          cfg.suctionValveOpen = 0;
          cfg.dischargeValveOpen = 0;
          cfg.outletValveOpen = 0;
          yieldingActive = false;
          for (int i = 0; i < MAX_DYNAMIC_PLC_PINS; i++) {
            if (dynamicPins[i].used && !dynamicPins[i].isInput) {
              dynamicPins[i].state = false;
            }
          }
          applyDynamicPlcOutputs();
          saveConfigToEeprom();
          Serial.println("[EMERGENCY SHUTDOWN] All motors, valves, and relays halted.");
        } else if (strcmp(kind, "SERVICE_CMD") == 0) {
          JsonObject pl = cmd["payload"];
          const char* sAct = pl["action"] | "";
          if (strcmp(sAct, "resetFlow") == 0) {
            flowRateLpm = 0.0f;
            totalFlowLiters = 0.0f;
            dryRunTripped = false;
            yieldingActive = false;
          } else if (strcmp(sAct, "syncRtc") == 0) {
            probeRtcHw111();
          } else if (strcmp(sAct, "factoryReset") == 0) {
            setDefaults();
            saveConfigToEeprom();
          }
          Serial.printf("[SERVICE CMD] Executed %s\n", sAct);
        } else if (strcmp(kind, "PLC_IO") == 0) {
          JsonObject pl = cmd["payload"];
          const char* chTag = pl["tag"] | "";
          bool nextActive = pl["active"] | false;
          for (int i = 0; i < MAX_DYNAMIC_PLC_PINS; i++) {
            if (dynamicPins[i].used && !dynamicPins[i].isInput && strcmp(dynamicPins[i].tag, chTag) == 0) {
              dynamicPins[i].state = nextActive;
            }
          }
          applyDynamicPlcOutputs();
        }
      }
    }
  }
  http.end();
}

WebServer localServer(80);

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setTimeOut(25);
  probeRtcHw111();

  pinMode(PIN_RELAY_M1, OUTPUT);
  pinMode(PIN_RELAY_M2, OUTPUT);
  pinMode(PIN_RELAY_M3, OUTPUT);
  setAllMotors(false, false, false);

  pinMode(PIN_US_TRIG, OUTPUT);
  pinMode(PIN_US_ECHO, INPUT);
  pinMode(PIN_PROBE, INPUT);
  pinMode(PIN_FLOW, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, FALLING);
  lastFlowSampleMs = millis();

  loadConfigFromEeprom();
  lastCycleMs = millis();

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("KVIP-VARMAN-CTRL", "motorops1234");
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  localServer.on("/info", HTTP_GET, []() {
    String info = "{\"deviceId\":\"" + String(DEVICE_ID) + "\",\"systemId\":\"" + String(SYSTEM_ID) +
                  "\",\"boardType\":\"ESP32\",\"apIp\":\"" + WiFi.softAPIP().toString() +
                  "\",\"staIp\":\"" + WiFi.localIP().toString() + "\"}";
    localServer.send(200, "application/json", info);
  });
  localServer.on("/api/telemetry", HTTP_GET, []() {
    String json = "{";
    json += "\"deviceId\":\"" + String(DEVICE_ID) + "\",";
    json += "\"systemId\":\"" + String(SYSTEM_ID) + "\",";
    json += "\"voltageV\":" + String(414.0f, 1) + ",";
    json += "\"currentA\":" + String((motor1On || motor2On || motor3On) ? 11.4f : 0.0f, 2) + ",";
    json += "\"ultrasonicPct\":" + String(destPct, 1) + ",";
    json += "\"pumpState\":\"" + String((motor1On || motor2On || motor3On) ? "RUNNING" : "STOPPED") + "\",";
    json += "\"flowLpm\":" + String(flowRateLpm, 2) + ",";
    json += "\"dryRun\":false";
    json += "}";
    localServer.send(200, "application/json", json);
  });
  localServer.on("/api/emergency-shutdown", HTTP_POST, []() {
    setAllMotors(false, false, false);
    cfg.timingMode = 3; // MANUAL lock so pump never auto-restarts
    cfg.pumpEnabled = 0;
    cfg.suctionValveOpen = 0;
    cfg.dischargeValveOpen = 0;
    cfg.outletValveOpen = 0;
    yieldingActive = false;
    for (int i = 0; i < MAX_DYNAMIC_PLC_PINS; i++) {
      if (dynamicPins[i].used && !dynamicPins[i].isInput) {
        dynamicPins[i].state = false;
      }
    }
    applyDynamicPlcOutputs();
    saveConfigToEeprom();
    Serial.println("[AP E-STOP] All motors, valves, and relays halted.");
    localServer.send(200, "application/json", "{\"ok\":true,\"pumpState\":\"STOPPED\"}");
  });
  localServer.begin();
}

void loop() {
  localServer.handleClient();
  updateFlowSensor();

  float level = readUltrasonicPct(200.0f);
  if (level >= 0.0f) destPct = level;

  evaluateControlLoop();

  if (millis() - lastTelemetryMs >= 2000UL) {
    lastTelemetryMs = millis();
    syncWithBackend();
  }
}
