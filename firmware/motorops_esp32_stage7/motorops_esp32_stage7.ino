/*
 * MotorOps — Exact Stage 7 Reconversion (Arduino therealstage4.ino -> ESP32)
 * Preserves 100% of Stage 7 Main Menu, handleModes(), EEPROM, CycleState & LCD logic
 * while adding safe ESP32 GPIO pins, 12-bit ADC, I2C LCD + HW-111 RTC & MotorOps telemetry sync.
 */
#include <Wire.h>
#include <hd44780.h>
#include <hd44780ioClass/hd44780_I2Cexp.h>
#include <EEPROM.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <Preferences.h>
#include <WebServer.h>
#include <ArduinoJson.h>
#include <esp_wifi.h>

// ===================== MOTOROPS WIFI, BACKEND & OTA CONFIG =====================
#define STAGE7_FW_VERSION        "1.1.9"
#define DEFAULT_OTA_MANIFEST_URL "https://vcs.gsvee.in/sites/motorops/firmware/version.json"
#define DEFAULT_VCS_RELAY_URL    "https://vcs.gsvee.in/sites/motorops/data/esp-relay"

const char* WIFI_SSID   = "YOUR_WIFI_SSID";
const char* WIFI_PASS   = "YOUR_WIFI_PASSWORD";
const char* BACKEND_URL = "http://192.168.0.185:4000/api/hardware/telemetry";
const char* DEVICE_ID   = "STAGE7-ESP32-01";
const char* SYSTEM_ID   = "BLK-CENTRAL";

Preferences netPrefs;
char activeWifiSsid[64]        = "";
char activeWifiPass[64]        = "";
char activeBackendUrl[160]     = "";
char activeSystemId[40]        = "";
char activeDeviceId[40]        = "";
char activeOtaManifestUrl[200] = "";
bool otaAutoEnabled            = true;
char lastOtaStatus[64]         = "IDLE";
unsigned long lastOtaCheckMs   = 0;
unsigned long bootWifiOnlineMs = 0;
const unsigned long OTA_BOOT_DELAY_MS    = 45000UL;
const unsigned long OTA_POLL_INTERVAL_MS = 180000UL;

WebServer wifiProvisionServer(80);
char stage7ApSsid[32]        = "KVIP01_VARMA";
char stage7PairingCode[20]   = "GSV-CTRL";
bool stage7ApActive          = false;
bool stage7WebStarted        = false;
bool emergencyHalted         = false;
unsigned long lastWifiMaintainMs = 0;
unsigned long lastStaRetryMs     = 0;

// ======================= ESP32 I2C LCD (0x27) =============================
const uint8_t PIN_I2C_SDA = 21;
const uint8_t PIN_I2C_SCL = 22;
const uint8_t LCD_I2C_ADDR = 0x27;

struct ProgramSlot;
struct Settings;
struct CycleState;

class MirrorLCD : public Print {
public:
  MirrorLCD(uint8_t, uint8_t cols, uint8_t rows) : _cols(cols), _rows(rows) { clearBuf(); }
  void begin(uint8_t cols, uint8_t rows) {
    if (cols > 0) _cols = cols;
    if (rows > 0) _rows = rows;
    if (!_inited) {
      int st = _lcd.begin(_cols, _rows);
      _lcd.backlight();
      _inited = true;
      Serial.printf("Stage7 LCD begin(hd44780_I2Cexp) status=%d\n", st);
    }
    clearBuf();
  }
  void clear() { clearBuf(); _lcd.clear(); }
  void setCursor(uint8_t col, uint8_t row) {
    _col = (col < 16) ? col : 15;
    _row = (row < 2) ? row : 1;
    _lcd.setCursor(col, row);
  }
  size_t write(uint8_t ch) override {
    if (_row < 2 && _col < 16) {
      lineBuf[_row][_col++] = (ch >= 0x20 && ch <= 0x7E) ? (char)ch : ' ';
    }
    return _lcd.write(ch);
  }
  const char* getLine(uint8_t r) const { return (r < 2) ? lineBuf[r] : "                "; }
private:
  void clearBuf() {
    memset(lineBuf[0], ' ', 16); lineBuf[0][16] = '\0';
    memset(lineBuf[1], ' ', 16); lineBuf[1][16] = '\0';
    _col = 0; _row = 0;
  }
  hd44780_I2Cexp _lcd;
  uint8_t _cols = 16, _rows = 2;
  char lineBuf[2][17];
  uint8_t _col = 0, _row = 0;
  bool _inited = false;
};

MirrorLCD lcd(LCD_I2C_ADDR, 16, 2);

// ======================= “RTC” FLAG =====================
bool rtcOk = false; // Set to true if physical DS3231 is detected over I2C

// ======================= BUTTONS ========================
// Relocated to avoid conflicts with new LCD pins (2, 3, 4, 5)
const int btnMenu   = 32;
const int btnUp     = 33;
const int btnDown   = 25;
const int btnSelect = 26;
// btnMode (pin 0) reassigned to PIN_PROBE for DUAL mode

// Hold / repeat parameters
const unsigned long HOLD_INITIAL_DELAY = 400;
const unsigned long HOLD_REPEAT_MIN    = 60;
const unsigned long HOLD_REPEAT_MAX    = 300;
const unsigned long HOLD_RAMP_MS       = 2000;

// ======================= RELAYS / MOTORS ================
// relay2 relocated to Pin 10 to avoid conflict with LCD RS (7)
const int relay2 = 16;  // Motor 1 (Active-LOW)
const int relay3 = 17;  // Motor 2 (Active-LOW)
const int relay4 = 18;  // Motor 3 (Active-LOW)

bool motor1On = false;
bool motor2On = false;
bool motor3On = false;

const bool SIMULATE_RELAY_WITH_LED = true;
const bool RELAY_ACTIVE_LOW = true;
const bool LED_ACTIVE_LOW   = false;

// ======================= ULTRASONIC SENSOR & PROBE =================
const int PIN_US_TRIG = 27; // HC-SR04 TRIG
const int PIN_US_ECHO = 14; // HC-SR04 ECHO (via 5V -> 3.3V divider)
const int PIN_PROBE   = 34; // Storage probe (input-only, external 10k pull-up to 3.3V)
const int PIN_FLOW    = 19; // YF-S201 diagnostic flow telemetry (3.3V VCC, INPUT_PULLUP)

portMUX_TYPE flowMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t flowPulseWindow = 0;
float liveFlowLpm = 0.0f;
float totalFlowLiters = 0.0f;
uint32_t lastFlowHz = 0;
unsigned long lastFlowSampleMs = 0;
void IRAM_ATTR onFlowPulse() {
  portENTER_CRITICAL_ISR(&flowMux);
  flowPulseWindow++;
  portEXIT_CRITICAL_ISR(&flowMux);
}

float getUltrasonicDistance();
int calculateWaterLevelPercent(float curD, float lowLevelM, float fullLevelM);
void renderIdleDisplay();

// ======================= SENSING ========================
const int analogPin = 36; // ESP32 ADC1 VP (input-only)
const int ctPin     = 39; // ESP32 ADC1 VN (input-only)

const float R1 = 100.0;
const float R2 = 100.0;
const float Vref_HIGH = 3.4895;
const float Vref_LOW  = 3.65;
const float A_CAL     = 0.04385;
const float B_CAL     = 38.10;

// HFT-103 (LM358 active 1000:1 CT module, onboard R1=100 ohm burden, W104 100k gain trimmer)
// Nominal unity-gain baseline = 1000 / 100 ohm = 10.0 A/V (10.0 mA/mV) before trimmer gain / 5V divider.
// IMPORTANT: W104 potentiometer setting and optional 5V->3.3V divider change effective scale;
// calibrate ICAL against a true-RMS clamp meter before relying on absolute readings.
const double HFT103_NOMINAL_A_PER_V = 10.0;
double ICAL = HFT103_NOMINAL_A_PER_V;  // Effective calibration scale: I_rms(mA) = ICAL * V_rms(mV)

// HFT-103 module hardware limits & ADC safety bounds (ESP32 ADC1 11dB, 0..4095)
const double CT_SENSOR_MAX_SAFE_A    = 10.0;   // HFT-103 rated 5A (up to ~10A linear); >10A flagged out-of-range
const double CT_BIAS_MIN_MV          = 150.0;  // <150mV indicates missing VCC/mid-rail bias or 0V-referenced circuit
const double CT_BIAS_MAX_MV          = 3050.0; // >3050mV indicates ADC upper-rail / over-voltage fault
const int    CT_ADC_SAT_LOW          = 10;     // Raw ADC <= 10 indicates negative-rail clipping / GND short
const int    CT_ADC_SAT_HIGH         = 4085;   // Raw ADC >= 4085 indicates positive-rail saturation / >3.1V input
const double CT_MIN_SIGNAL_VRMS_MV   = 0.5;    // Minimum AC Vrms (after zero-noise subtraction) to register current

enum CtSensorFault : uint8_t {
  CT_FAULT_NONE       = 0,
  CT_FAULT_NO_SUPPLY  = 1, // Bias < 150mV (sensor VCC disconnected or OUT shorted/open)
  CT_FAULT_ADC_SAT    = 2, // ADC clipping near 0 or 4095 (gain too high or missing 5V->3.3V divider)
  CT_FAULT_OVER_RANGE = 3  // Measured current > HFT-103 safe linear rating (CT_SENSOR_MAX_SAFE_A)
};

// 7-point stage-1 + 21-point stage-2 quadratic least-squares AC Voltage calibration (RMSE 0.53 V, >=149 V)
const float  VOLT_CAL_SLOPE   = 1.023926f;
const float  VOLT_CAL_OFFSET  = -8.142757f;
const float  VOLT_QUAD_A      = 0.00066663f;
const float  VOLT_QUAD_B      = 0.75086302f;
const float  VOLT_QUAD_C      = 22.1940122f;
// Low-range (<150 V) continuous extension joined at stage1V = 149.134313f -> 149.0 V
const float  VOLT_LOW_BREAK_X = 149.134313f;
const float  VOLT_LOW_BREAK_Y = 149.0f;
const float  VOLT_LOW_QUAD_A  = -0.00043028f;
const float  VOLT_LOW_QUAD_B  = 0.82863543f;

double smoothCurrent_mA = 0.0;
const double EMA_ALPHA = 0.25;
const unsigned long CT_WINDOW_US = 40000UL;          // Exact 2 x 50Hz AC mains cycles (40ms)
const unsigned long CT_SAMPLE_INTERVAL_US = 250UL;   // 4 kHz sampling (~80 samples per 50Hz cycle)
const unsigned int  CT_MIN_SAMPLES = 40;
const double NOISE_FLOOR_A = 0.005;                  // 5 mA zero-current deadband (allows low-current bench loads)
const double NOISE_FLOOR_mA = NOISE_FLOOR_A * 1000.0;
const unsigned long MOTOR_INRUSH_BLANK_MS = 2500UL;     // Blank AC motor startup surge for 2.5s after motor start
const unsigned long CT_OVERCURRENT_DEBOUNCE_MS = 800UL; // Sustained overcurrent required to trip steady-state

double ctDcBias_mV = 0.0;
double ctZeroNoiseVrms_mV = 0.0;
bool   ctZeroBaselineReady = false;
double ctLastVrms_mV = 0.0;
double ctLastRawIrms_mA = 0.0;
double ctInstantCurrent_A = 0.0;
double ctPeakInrush_A = 0.0;
bool   ctInrushActive = false;
CtSensorFault ctSensorFault = CT_FAULT_NONE;
int    ctLastRawMin = 0;
int    ctLastRawMax = 0;
int    ctActiveAttenDb = 11;

unsigned long lastUpdate = 0;
const unsigned long updateInterval = 0;       // Continuous 20ms sliding window (no idle wait)
unsigned long lastCurrentUpdate = 0;
const unsigned long currentInterval = 400;    // Keep RMS current sampling cadence at 400ms

float  Voltage_V = 0.0;
int    lcdShownVoltage = 0;
double Current_A = 0.0;
double Power_W   = 0.0;

float lastUltraDistanceIn = -1.0f;
unsigned long lastUltraPollAtMs = 0;
unsigned long remoteBannerUntilMs = 0;

// ======================= EEPROM / SETTINGS ==============
#define EEPROM_SIZE 4096
#define NUM_BACKUPS 3

const int MAX_PROGRAMS = 3;

struct ProgramSlot {
  byte daysMask;
  byte onHour;
  byte onMinute;
  byte offHour;
  byte offMinute;
  bool relay2;
  bool relay3;
  bool relay4;
  bool active;
};

struct Settings {
  uint32_t magic1;
  uint32_t magic2;

  float voltageUpper;
  float voltageLower;
  float currentUpper;
  float currentLower;

  // 0=Cyclic, 1=Sequential, 2=Program, 3=WLC
  byte mode;

  // Cyclic
  unsigned long cyclicOnTimes[3];
  unsigned long cyclicOffTimes[3];
  bool cyclicEnabled[3];

  // Sequential
  unsigned long seqDurations[3];
  byte seqMotorOrder[3];

  // WLC
  byte  wlcActiveSubMode; // 0=float,1=ultra,2=ultra tank depth %
  float floatStartLevelM;
  float floatEndLevelM;
  float ultraStartLevelIn;
  float ultraEndLevelIn;
  float ultraTankDepthIn;
  byte  ultraLowPct;
  byte  ultraHighPct;
  bool  wlcRelay2;
  bool  wlcRelay3;
  bool  wlcRelay4;

  // Program slots
  ProgramSlot programs[MAX_PROGRAMS];

  // OPERATION modes: 0=NORMAL, 1=STARTER, 2=DUAL
  byte     operationMode;
  byte     normalSubMode; // 0=SEMI, 1=FULLY, 2=TIMER, 3=TIMER FULLY, 4=SEMI TIMER
  byte     starterSensorType; // 0=FLOAT, 1=ULTRA
  uint16_t semiCountdownSec;
  uint16_t yieldingTimeMin;
  uint16_t preM3DelaySec;
  uint16_t postM3DelaySec;
  uint16_t dryRunDelaySec;
  byte     dualSensorType; // 1=PROBE (secondary sensor)
  int16_t  dualLowValue;
  int16_t  dualHighValue;
  uint32_t rtcSyncTag;

  uint16_t crc;
};

const Settings DEFAULT_SETTINGS PROGMEM = {
  0x55AA123B, 0xAA55DCBA,
  250.0f, 180.0f, 15.0f, 0.0f,
  0,
  {2000UL, 2000UL, 2000UL}, {2000UL, 2000UL, 2000UL}, {true, true, true},
  {5000UL, 5000UL, 5000UL}, {0, 1, 2},
  0, 0.30f, 1.20f, 12.0f, 48.0f, 60.0f, 25, 80, true, true, true,
  {},
  0, 0, 0, 60, 40, 10, 3, 13, 1, 10, 30, 0,
  0
};

Settings currentSettings;

// ======================= STATE RESUME =====================
struct CycleState {
  byte mode;              // 0=None, 1=Cyclic, 2=Sequential
  byte step;              // Sequential: 0,1,2=M1,M2,M3
  uint32_t accumulatedMs; // Sequential: Elapsed milliseconds in this step
  byte cyclicStep[3];           // 0=OFF, 1=ON for motors 1,2,3
  uint32_t cyclicAccumulatedMs[3]; // MS for motors 1,2,3
  uint32_t writeCount;    // Wear leveling count
  uint16_t crc;
};

const int CYCLE_STATE_EEPROM_START = 3500; // Safe free space in EEPROM
const int CYCLE_STATE_SLOTS = 7;
CycleState currentCycleState;
int currentCycleSlot = -1;
unsigned long lastCycleSaveMillis = 0;

uint16_t calculateCycleCRC(const CycleState &d) {
  uint16_t crc = 0xFFFF;
  const uint8_t* p = (const uint8_t*)&d;
  for (size_t i = 0; i < sizeof(d) - sizeof(d.crc); i++) {
    crc ^= (uint16_t)p[i] << 8;
    for (uint8_t j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : (crc << 1);
    }
  }
  return crc;
}

void loadCycleState() {
  uint32_t highestWriteCount = 0;
  int bestSlot = -1;
  CycleState temp;
  
  for (int i = 0; i < CYCLE_STATE_SLOTS; i++) {
    EEPROM.get(CYCLE_STATE_EEPROM_START + i * sizeof(CycleState), temp);
    if (calculateCycleCRC(temp) == temp.crc) {
      if (bestSlot == -1 || temp.writeCount >= highestWriteCount) {
        highestWriteCount = temp.writeCount;
        bestSlot = i;
        currentCycleState = temp;
      }
    }
  }
  
  if (bestSlot != -1) {
    currentCycleSlot = bestSlot;
  } else {
    currentCycleSlot = 0;
    currentCycleState.mode = 0;
    currentCycleState.step = 0;
    currentCycleState.accumulatedMs = 0;
    for (int i = 0; i < 3; i++) {
      currentCycleState.cyclicStep[i] = 0;
      currentCycleState.cyclicAccumulatedMs[i] = 0;
    }
    currentCycleState.writeCount = 0;
  }
}

void saveCycleState() {
  currentCycleSlot = (currentCycleSlot + 1) % CYCLE_STATE_SLOTS;
  currentCycleState.writeCount++;
  currentCycleState.crc = calculateCycleCRC(currentCycleState);
  EEPROM.put(CYCLE_STATE_EEPROM_START + currentCycleSlot * sizeof(CycleState), currentCycleState);
#if defined(ESP8266) || defined(ESP32)
  EEPROM.commit();
#endif
  lastCycleSaveMillis = millis();
}

// ======================= MENU STATE =====================

enum MenuState {
  IDLE_DISPLAY,
  MAIN_MENU,
  CURRENT_MENU,
  VOLTAGE_MENU,
  MODE_MENU,
  CURRENT_ADJUST,
  VOLTAGE_ADJUST,
  CYCLIC_MENU,
  SEQUENTIAL_MENU,
  PROGRAM_MENU,
  PROGRAM_EDIT,
  WLC_MENU,
  WLC_ADJUST,
  ULTRA_SUBMENU,
  ULTRA_DEPTH_INPUT,
  ULTRA_PCT_SETUP,
  SET_DATE_TIME_MENU,
  OPERATION_MENU,
  NORMAL_MENU,
  SEMI_COUNTDOWN_MENU,
  STARTER_MENU,
  DUAL_MENU,
  DUAL_SETUP_MENU,
  DELAY_SETTINGS_MENU,
  FACTORY_TYPE_MENU,
  FACTORY_CONFIRM_1,
  FACTORY_CONFIRM_2
};

enum NormalSubMode {
  NORMAL_SEMI,
  NORMAL_FULLY,
  NORMAL_TIMER,
  NORMAL_TIMER_FULLY,
  NORMAL_SEMI_TIMER
};

enum OperationMode {
  MODE_CYCLIC,
  MODE_SEQUENTIAL,
  MODE_PROGRAMMABLE,
  MODE_WLC
};

MenuState     menuState   = IDLE_DISPLAY;
OperationMode currentMode = MODE_CYCLIC;

// Menu indices
int mainIndex       = 0;
int currentSubIndex = 0;
int voltageSubIndex = 0;
int modeSubIndex    = 0;
int cyclicSubIndex  = 0;

// Sequential menu
int           seqMenuIndex       = 0;
unsigned long tempSeqDurations[3];
byte          tempSeqMotorOrder[3];
bool          seqModified        = false;

// Program menu
int         programMenuIndex  = 0;
int         programFieldIndex = 0;
ProgramSlot tempProgram;
bool        programModified   = false;

// WLC
int   wlcMenuIndex     = 0;
int   wlcParamIndex    = 0;
byte  wlcEditSubMode   = 0;
float tempStartLevelM  = 0.0;
float tempEndLevelM    = 0.0;
bool  tempWlcR2        = true;
bool  tempWlcR3        = true;
bool  tempWlcR4        = true;
bool  wlcModified      = false;
bool  wlcPumpState     = false;
int   ultraSubMenuIndex  = 0;
int   ultraPctFieldIndex = 0;
float tempTankDepthIn    = 60.0;
byte  tempUltraLowPct    = 25;
byte  tempUltraHighPct   = 80;

// OPERATION / NORMAL / STARTER / DUAL menu & runtime variables
byte          opMenuIndex        = 0; // 0=NORMAL, 1=STARTER, 2=DUAL, 3=Return
byte          normalMenuIndex    = 0; // 0=SEMI, 1=FULLY, 2=TIMER, 3=TIMER FULLY, 4=SEMI TIMER, 5=Return
byte          pendingOperationMode = 0; // 0=NORMAL, 1=STARTER
byte          pendingNormalMode  = 0;
bool          semiActive         = false; // Manual ON, Auto OFF at tank full / countdown
byte          semiCountdownMenuIndex = 0; // 0=Duration, 1..3=Motors, 4=FLOAT, 5=ULTRA, 6=Back
uint16_t      tempSemiCountdownSec   = 60;
unsigned long semiCountdownStartMs     = 0;
unsigned long semiCountdownRemainingMs = 60000UL;
byte          starterMenuIndex   = 0; // 0=SEMI, 1=FULL, 2=TIMER, 3=SEMI TIMER, 4=SEMI FULL, 5=Return
byte          starterStage       = 0; // 0=OFF, 1=PRE_M3, 2=M2_M3_ON, 3=M1_HOLD
bool          starterFullStop    = false;
unsigned long starterStartMillis = 0;

byte          dualMenuIndex      = 0; // 0=ULTRASONIC, 1=PROBE, 2=Return
byte          dualFieldIndex     = 0; // 0=LOW VALUE, 1=HIGH VALUE, 2=Save, 3=Back
byte          tempDualSensorType = 0;
int16_t       tempDualLowVal     = 10;
int16_t       tempDualHighVal    = 30;
bool          dualMotorOn        = false;
int16_t       lastDualMeasured   = -1;
bool          lastDualProbeWet   = false;

byte          factoryTypeIndex     = 0; // 0=Keep EEPROM & Router, 1=Complete Reset (+Router), 2=Return
byte          pendingFactoryType   = 0;
bool          factoryConfirmChoice = false;
byte          factoryScrollPos     = 0;
unsigned long lastFactoryScrollMs  = 0;
byte          delayMenuIndex       = 0;
uint16_t      tempDelays[4]        = {40, 10, 3, 13};

// Adjust flags
bool voltageModified   = false;
bool currentModified   = false;
bool cyclicModified    = false;

float         tempVoltageUpper, tempVoltageLower;
float         tempCurrentUpper, tempCurrentLower;
unsigned long tempCyclicOnTimes[3], tempCyclicOffTimes[3];
bool          tempCyclicEnabled[3];

// Date/time setup menu values
byte setHour, setMinute, setDayOfWeek;
int setTimeIndex = 0; // 0=Hour, 1=Minute, 2=Day, 3=Save, 4=Exit

// Idle timeout
unsigned long lastInteraction = 0;
const unsigned long idleTimeout = 10000;

// Debounce
unsigned long lastDebounceTime = 0;
const unsigned long debounceDelay = 50;

// =================== PROTECTION / STATE =================
enum SystemState {
  SYS_NO_INPUT,
  SYS_NORMAL,
  SYS_TRIP
};

SystemState systemState = SYS_NO_INPUT;

bool lastVHigh = false;
bool lastVLow  = false;
bool lastIHigh = false;
bool lastILow  = false;

unsigned long tripStartMillis = 0;

// For idle screen page & 10s mode hold
byte          screenPage           = 0;  // 0 = Normal (V/I/P/Time), 1 = Alternate (Motors/Mode)
bool          autoAlternateScreens = false;
uint16_t      lastScreenToggle     = 0;
bool          modeScreenHolding    = false;
unsigned long modeScreenHoldStart  = 0;

// ================= DS3231 RTC HELPERS ===================
byte bcdToDec(byte val) {
  return ((val / 16 * 10) + (val % 16));
}

byte decToBcd(byte val) {
  return ((val / 10 * 16) + (val % 10));
}

byte readDS3231Day() {
  Wire.beginTransmission(0x68);
  Wire.write(3);
  Wire.endTransmission();
  Wire.requestFrom(0x68, 1);
  if (Wire.available()) {
    byte d = bcdToDec(Wire.read() & 0x07);
    return (d >= 1 && d <= 7) ? (d - 1) : 0; // DS3231 uses 1..7; code uses 0..6
  }
  return 0;
}

void setDS3231Day(byte day) {
  Wire.beginTransmission(0x68);
  Wire.write(3);
  Wire.write(decToBcd((day % 7) + 1)); // Map 0..6 -> DS3231 1..7
  Wire.endTransmission();
}

void setDS3231Time(byte second, byte minute, byte hour) {
  Wire.beginTransmission(0x68);
  Wire.write(0); // Set register pointer to seconds (0x00)
  Wire.write(decToBcd(second));
  Wire.write(decToBcd(minute));
  Wire.write(decToBcd(hour));
  Wire.endTransmission();
}

uint32_t getCompileRtcTag() {
  const char* t = __TIME__;
  const char* d = __DATE__;
  uint32_t h = 5381UL;
  for (int i = 0; t[i]; i++) h = h * 33UL + (uint8_t)t[i];
  for (int i = 0; d[i]; i++) h = h * 33UL + (uint8_t)d[i];
  return h;
}

uint32_t softBaseSec      = 0;
byte     softBaseDay      = 0;
unsigned long softSyncMillis = 0;

void initSoftClock(int hour, int minute, int second, byte dow) {
  softBaseSec    = (uint32_t)hour * 3600UL + (uint32_t)minute * 60UL + (uint32_t)second;
  softBaseDay    = dow % 7;
  softSyncMillis = millis();
}

void getSoftClockNow(int &hour, int &minute, int &second, byte &dow) {
  uint32_t elapsed  = (millis() - softSyncMillis) / 1000UL;
  uint32_t totalSec = softBaseSec + elapsed;
  uint32_t daysAdd  = totalSec / 86400UL;
  uint32_t secInDay = totalSec % 86400UL;
  hour   = (int)(secInDay / 3600UL);
  minute = (int)((secInDay % 3600UL) / 60UL);
  second = (int)(secInDay % 60UL);
  dow    = (byte)((softBaseDay + daysAdd) % 7);
}

byte parseCompileDateDow() {
  const char* d = __DATE__;
  static const char mnames[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
  int m = 1;
  for (int i = 0; i < 12; i++) {
    if (d[0] == mnames[i*3] && d[1] == mnames[i*3+1] && d[2] == mnames[i*3+2]) {
      m = i + 1;
      break;
    }
  }
  int day = ((d[4] == ' ') ? 0 : (d[4] - '0') * 10) + (d[5] - '0');
  int y   = (d[7] - '0') * 1000 + (d[8] - '0') * 100 + (d[9] - '0') * 10 + (d[10] - '0');
  static const int t[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
  if (m < 3) y -= 1;
  return (byte)((y + y/4 - y/100 + y/400 + t[m-1] + day) % 7);
}

void getCompileTimeAndDay(int &hour, int &minute, int &second, byte &dow) {
  const char* sysTime = __TIME__;
  hour   = (sysTime[0] - '0') * 10 + (sysTime[1] - '0');
  minute = (sysTime[3] - '0') * 10 + (sysTime[4] - '0');
  second = (sysTime[6] - '0') * 10 + (sysTime[7] - '0') + 4; // Compensate compile->upload delay
  dow    = parseCompileDateDow();
  if (second >= 60) {
    second -= 60;
    minute++;
    if (minute >= 60) {
      minute = 0;
      hour++;
      if (hour >= 24) {
        hour = 0;
        dow = (dow + 1) % 7;
      }
    }
  }
}

void setTimeToCompileTime() {
  int hour, minute, second;
  byte dow;
  getCompileTimeAndDay(hour, minute, second, dow);
  setDS3231Time(second, minute, hour);
  setDS3231Day(dow);
  initSoftClock(hour, minute, second, dow);
}

void readDS3231Time(byte &second, byte &minute, byte &hour) {
  second = 0;
  minute = 0;
  hour   = 0;
  Wire.beginTransmission(0x68);
  Wire.write(0); // Start at register 0x00
  Wire.endTransmission();
  
  Wire.requestFrom(0x68, 3);
  if (Wire.available() >= 3) {
    second = bcdToDec(Wire.read() & 0x7F);
    minute = bcdToDec(Wire.read() & 0x7F);
    byte rawHour = Wire.read();
    if (rawHour & 0x40) { // 12-hour mode
      hour = bcdToDec(rawHour & 0x1F);
      bool isPM = rawHour & 0x20;
      if (isPM && hour < 12) hour += 12;
      if (!isPM && hour == 12) hour = 0;
    } else { // 24-hour mode
      hour = bcdToDec(rawHour & 0x3F);
    }
  }
}

byte getSoftwareDay() {
  if (rtcOk) return readDS3231Day();
  int hh, mm, ss;
  byte dow;
  getSoftClockNow(hh, mm, ss, dow);
  return dow;
}

void getSoftwareTime(int &hour, int &minute) {
  if (rtcOk) {
    byte second, minute_byte, hour_byte;
    readDS3231Time(second, minute_byte, hour_byte);
    hour = hour_byte;
    minute = minute_byte;
  } else {
    int ss;
    byte dow;
    getSoftClockNow(hour, minute, ss, dow);
  }
}

void getSoftwareTimeWithSeconds(int &hour, int &minute, int &second_out) {
  if (rtcOk) {
    byte second, minute_byte, hour_byte;
    readDS3231Time(second, minute_byte, hour_byte);
    hour = hour_byte;
    minute = minute_byte;
    second_out = second;
  } else {
    byte dow;
    getSoftClockNow(hour, minute, second_out, dow);
  }
}

void printTwoDigits(int v) {
  if (v < 10) lcd.print('0');
  lcd.print(v);
}

void printTimeFull(int col, int row) {
  if (!rtcOk) {
    lcd.setCursor(col, row);
    lcd.print(F("RTC ERROR"));
    return;
  }
  int hh, mm, ss;
  getSoftwareTimeWithSeconds(hh, mm, ss);
  lcd.setCursor(col, row);
  printTwoDigits(hh);
  lcd.print(':');
  printTwoDigits(mm);
  lcd.print(':');
  printTwoDigits(ss);
}

void printTime24(int col, int row) {
  int hh, mm;
  getSoftwareTime(hh, mm);
  lcd.setCursor(col, row);
  printTwoDigits(hh);
  lcd.print(':');
  printTwoDigits(mm);
}

// ======================= CRC / EEPROM ===================
uint16_t calculateCRC(const Settings &d) {
  uint16_t crc = 0xFFFF;
  const uint8_t* p = (const uint8_t*)&d;
  for (size_t i = 0; i < sizeof(d) - sizeof(d.crc); i++) {
    crc ^= (uint16_t)p[i] << 8;
    for (uint8_t j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : (crc << 1);
    }
  }
  return crc;
}

void initDefaultPrograms(Settings &s) {
  for (int i = 0; i < MAX_PROGRAMS; i++) {
    s.programs[i].active    = false;
    s.programs[i].daysMask  = 0x7F;
    s.programs[i].onHour    = 6;
    s.programs[i].onMinute  = 0;
    s.programs[i].offHour   = 7;
    s.programs[i].offMinute = 0;
    s.programs[i].relay2    = true;
    s.programs[i].relay3    = false;
    s.programs[i].relay4    = false;
  }
}

void saveSettings() {
  currentSettings.crc = calculateCRC(currentSettings);
  for (int i = 0; i < NUM_BACKUPS; i++) {
    int addr = i * (EEPROM_SIZE / NUM_BACKUPS);
    EEPROM.put(addr, currentSettings);
#if defined(ESP8266) || defined(ESP32)
    EEPROM.commit();
#endif
    delay(5);
  }
}

void resetDefaultsToEeprom(bool keepRtcTag) {
  uint32_t oldTag = keepRtcTag ? currentSettings.rtcSyncTag : 0;
  memcpy_P(&currentSettings, &DEFAULT_SETTINGS, sizeof(Settings));
  initDefaultPrograms(currentSettings);
  if (keepRtcTag) currentSettings.rtcSyncTag = oldTag;
  saveSettings();
}

void loadSettings() {
  int good = -1;
  for (int i = 0; i < NUM_BACKUPS; i++) {
    int addr = i * (EEPROM_SIZE / NUM_BACKUPS);
    EEPROM.get(addr, currentSettings);
    bool ok = (currentSettings.magic1 == 0x55AA123B) && (currentSettings.magic2 == 0xAA55DCBA);
    ok &= (calculateCRC(currentSettings) == currentSettings.crc);
    if (ok) { good = i; break; }
  }

  if (good < 0) {
    resetDefaultsToEeprom(false);
  }

  if (currentSettings.mode > 3) currentSettings.mode = 0;
  currentMode = (OperationMode)currentSettings.mode;
  if (currentSettings.operationMode > 2) currentSettings.operationMode = 0;
  if (currentSettings.normalSubMode > 4) currentSettings.normalSubMode = NORMAL_TIMER;
  if (currentSettings.semiCountdownSec < 1 || currentSettings.semiCountdownSec > 3600) currentSettings.semiCountdownSec = 60;
  if (currentSettings.yieldingTimeMin > 3600) currentSettings.yieldingTimeMin = 40;
  if (currentSettings.preM3DelaySec > 3600)  currentSettings.preM3DelaySec   = 10;
  if (currentSettings.postM3DelaySec > 3600) currentSettings.postM3DelaySec  = 3;
  if (currentSettings.dryRunDelaySec > 3600) currentSettings.dryRunDelaySec  = 13;
  semiCountdownRemainingMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
  currentSettings.dualSensorType = 1; // Only US1 exists; PROBE on D0 is secondary sensor
}

// ======================= HELPERS ========================
// Quantized 1mA current representation shared between LCD change checks and row formatting
int getLcdCurrentMilliAmps() {
  int mA = (int)(smoothCurrent_mA + 0.5);
  if (mA < 0) return 0;
  if (mA > 99999) return 99999; // Keep 16x2 row width bounded cleanly (never shift mode badge)
  return mA;
}

// Quantized 0.01A + fault state key so LCD refreshes on either 10mA change or sensor fault change
int getLcdCurrentKey() {
  int cA = (int)(Current_A * 100.0 + 0.5);
  if (cA < 0) cA = 0;
  if (cA > 9999) cA = 9999;
  return cA + ((int)ctSensorFault * 100000);
}

bool forceIdleLcdSync = true;

void displayIdle() {
  menuState = IDLE_DISPLAY;
  forceIdleLcdSync = true;
  renderIdleDisplay();
}

void activateSelectedModeScreen() {
  modeScreenHoldStart  = millis();
  modeScreenHolding    = true;
  autoAlternateScreens = false;
  screenPage           = 1;
  displayIdle();
}

// ============ SMALL HELPER: ADJUST SCREEN ===============
void displayAdjustScreen() {
  lcd.clear();
  if (menuState == CURRENT_ADJUST) {
    lcd.setCursor(0,0);
    lcd.print(currentSubIndex == 0 ? F("Curr Upper:") : F("Curr Lower:"));
    lcd.setCursor(0,1);
    lcd.print(currentSubIndex == 0 ? tempCurrentUpper : tempCurrentLower, 1);
  } else if (menuState == VOLTAGE_ADJUST) {
    lcd.setCursor(0,0);
    lcd.print(voltageSubIndex == 0 ? F("Volt Upper:") : F("Volt Lower:"));
    lcd.setCursor(0,1);
    lcd.print(voltageSubIndex == 0 ? tempVoltageUpper : tempVoltageLower, 1);
  }
}

// ================= BUTTON HANDLING (HOLD/REPEAT) ========
bool buttonPressed(int pin) {
  const unsigned long debounce = 35;
  static bool init = false;
  static bool lastState[40];
  static bool latched[40];
  static unsigned long lastTime[40];
  static unsigned long firstPress[40];
  static unsigned long lastRepeat[40];

  unsigned long now = millis();
  bool raw = digitalRead(pin);

  if (!init) {
    for (int i = 0; i < 40; i++) {
      lastState[i]  = HIGH;
      latched[i]    = false;
      lastTime[i]   = 0;
      firstPress[i] = 0;
      lastRepeat[i] = 0;
    }
    init = true;
  }

  if (raw != lastState[pin]) {
    lastState[pin] = raw;
    lastTime[pin]  = now;
  }

  if ((now - lastTime[pin]) > debounce) {
    if (raw == LOW && !latched[pin]) {
      latched[pin]    = true;
      firstPress[pin] = now;
      lastRepeat[pin] = now;
      return true;
    }
    if (raw == HIGH && latched[pin]) {
      latched[pin]    = false;
      firstPress[pin] = 0;
      lastRepeat[pin] = 0;
      return false;
    }
    if (menuState != IDLE_DISPLAY && raw == LOW && latched[pin] && (pin == btnUp || pin == btnDown)) {
      unsigned long held = now - firstPress[pin];
      if (held >= HOLD_INITIAL_DELAY) {
        unsigned long t = (held > HOLD_RAMP_MS) ? HOLD_RAMP_MS : held;
        unsigned long interval = HOLD_REPEAT_MAX - (t * (HOLD_REPEAT_MAX - HOLD_REPEAT_MIN)) / HOLD_RAMP_MS;
        if (now - lastRepeat[pin] >= interval) {
          lastRepeat[pin] = now;
          return true;
        }
      }
    }
  }
  return false;
}

const char* dayNames[7] = {"Sun","Mon","Tue","Wed","Thu","Fri","Sat"};

// ================= DATE/TIME SETTING (REAL RTC) ============
void displaySetDateTimeMenu() {
  lcd.clear();
  lcd.setCursor(0,0); 
  if (rtcOk) lcd.print(F("SET RTC TIME:"));
  else       lcd.print(F("SET TIME(NO RTC)"));
  
  lcd.setCursor(0,1);
  if (setTimeIndex == 0) {
    lcd.print(F("Hour: "));
    printTwoDigits(setHour);
  } else if (setTimeIndex == 1) {
    lcd.print(F("Min : "));
    printTwoDigits(setMinute);
  } else if (setTimeIndex == 2) {
    lcd.print(F("Day : "));
    lcd.print(dayNames[setDayOfWeek]);
  } else if (setTimeIndex == 3) {
    lcd.print(F("> Save Time"));
  } else {
    lcd.print(F("> Exit"));
  }
}

void handleSetDateTime() {
  displaySetDateTimeMenu();
}

// ================= RELAY HELPER =========================
void setRelayPin(int pin, bool on) {
  if (SIMULATE_RELAY_WITH_LED) {
    if (LED_ACTIVE_LOW)
      digitalWrite(pin, on ? LOW : HIGH);
    else
      digitalWrite(pin, on ? HIGH : LOW);
  } else {
    if (RELAY_ACTIVE_LOW)
      digitalWrite(pin, on ? LOW : HIGH);
    else
      digitalWrite(pin, on ? HIGH : LOW);
  }

  if (pin == relay2) motor1On = on;
  if (pin == relay3) motor2On = on;
  if (pin == relay4) motor3On = on;
}

// ==================== DISPLAY MENUS =====================

void printCursor() {
  lcd.setCursor(0,1); lcd.print(F("> "));
}

void printTimeMinSec(unsigned long ms) {
  unsigned long totalS = ms / 1000UL;
  lcd.print(totalS / 60); lcd.print(F("m "));
  lcd.print(totalS % 60); lcd.print(F("s "));
}

void lcdPrintAt(byte c, byte r, const __FlashStringHelper* s) {
  lcd.setCursor(c, r);
  lcd.print(s);
}

void printSelectPrompt() {
  lcdPrintAt(0, 1, F("> Select"));
}

void printReturnOpt(bool isBack) {
  lcd.print(isBack ? F("Back") : F("Return"));
}

void printMotorOpt(byte mNum, bool on) {
  lcd.print(F("M")); lcd.print(mNum); lcd.print(F(" (Motor ")); lcd.print(mNum); lcd.print(F("):"));
  lcd.setCursor(0,1); lcd.print(on ? F("ON ") : F("OFF"));
}

void printPaddedInt(int v, byte width) {
  if (width >= 4 && v < 1000) lcd.print(' ');
  if (width >= 3 && v < 100)  lcd.print(' ');
  if (width >= 2 && v < 10)   lcd.print(' ');
  lcd.print(v);
}

void printNowUltraLine(float lowM, float fullM) {
  float curD = getUltrasonicDistance();
  if (curD > 0.0f) {
    int pct = calculateWaterLevelPercent(curD, lowM, fullM);
    lcd.print(F("Now:"));
    if (curD >= 100.0f) lcd.print((int)(curD + 0.5f));
    else                lcd.print(curD, 1);
    lcd.print(F("in"));
    if (pct < 100) lcd.print(' ');
    lcd.print('(');
    printPaddedInt(pct, 2);
    lcd.print(F("%)"));
  } else {
    lcd.print(F("Now:--.-in (--%)"));
  }
}

void renderFactoryConfirmPrompt() {
  static const char pKeep1[] PROGMEM = "Reset runtime only (keep EEPROM & router)?";
  static const char pFull1[] PROGMEM = "Reset ALL EEPROM & router (keep V Varma)?";
  static const char pKeep2[] PROGMEM = "Confirm soft reset? EEPROM/WiFi stay safe.";
  static const char pFull2[] PROGMEM = "Confirm FULL WIPE? Router & settings reset!";
  const char* msg = (menuState == FACTORY_CONFIRM_1)
    ? ((pendingFactoryType == 0) ? pKeep1 : pFull1)
    : ((pendingFactoryType == 0) ? pKeep2 : pFull2);
  byte len = (byte)strlen_P(msg);
  byte maxOff = (len > 16) ? (len - 16) : 0;
  if (factoryScrollPos > maxOff) factoryScrollPos = 0;
  lcd.setCursor(0, 0);
  for (byte j = 0; j < 16; j++) {
    byte idx = factoryScrollPos + j;
    lcd.print(idx < len ? (char)pgm_read_byte(&msg[idx]) : ' ');
  }
}

void displaySubMenu() {
  lcd.clear();
  if (menuState == MAIN_MENU) {
    lcdPrintAt(0, 0, F("MAIN MENU:"));
    lcdPrintAt(0, 1, F(">"));
    if (mainIndex < 5) lcd.print(' ');
    if      (mainIndex == 0) lcd.print(F("CURRENT"));
    else if (mainIndex == 1) lcd.print(F("VOLTAGE"));
    else if (mainIndex == 2) lcd.print(F("OPERATION"));
    else if (mainIndex == 3) lcd.print(F("SET TIME"));
    else if (mainIndex == 4) lcd.print(F("DELAY SETTINGS"));
    else                     lcd.print(F("FACTORY DEFAULT"));
  }
  else if (menuState == CURRENT_MENU || menuState == VOLTAGE_MENU) {
    bool isVolt = (menuState == VOLTAGE_MENU);
    int idx = isVolt ? voltageSubIndex : currentSubIndex;
    lcdPrintAt(0, 0, isVolt ? F("VOLTAGE MENU:") : F("CURRENT MENU:"));
    printCursor();
    if      (idx == 0) lcd.print(F("Upper"));
    else if (idx == 1) lcd.print(F("Lower"));
    else if (idx == 2) lcd.print(F("Set"));
    else if (idx == 3) lcd.print(F("Reset"));
    else               printReturnOpt(false);
  }
  else if (menuState == MODE_MENU) {
    lcdPrintAt(0, 0, F("TIMER: "));
    if      (currentMode == MODE_CYCLIC)       lcd.print(F("Cyclic   "));
    else if (currentMode == MODE_SEQUENTIAL)   lcd.print(F("Seq      "));
    else if (currentMode == MODE_PROGRAMMABLE) lcd.print(F("Program  "));
    else                                       lcd.print(F("Select   "));

    printCursor();
    if      (modeSubIndex == 0) lcd.print(F("Cyclic"));
    else if (modeSubIndex == 1) lcd.print(F("Sequential"));
    else if (modeSubIndex == 2) lcd.print(F("Program"));
    else                        printReturnOpt(false);
  }
  else if (menuState == CYCLIC_MENU) {
    lcdPrintAt(0, 0, F("CYCLIC MODE:"));
    lcd.setCursor(0,1);
    if (cyclicSubIndex >= 0 && cyclicSubIndex <= 8) {
      int mIdx = cyclicSubIndex / 3; // 0, 1, 2
      int settingType = cyclicSubIndex % 3; // 0: Enable, 1: Run, 2: Rest
      lcd.print('M'); lcd.print(mIdx + 1);
      
      if (settingType == 0) {
        lcd.print(F(" En: "));
        lcd.print(tempCyclicEnabled[mIdx] ? F("YES") : F("NO "));
      } else {
        bool isRest = (settingType == 2);
        lcd.print(isRest ? F(" Rest: ") : F(" Run : "));
        printTimeMinSec(isRest ? tempCyclicOffTimes[mIdx] : tempCyclicOnTimes[mIdx]);
      }
    } else {
      lcd.print(cyclicSubIndex == 9 ? F("> Set") : F("> Exit"));
    }
  }
  else if (menuState == SEQUENTIAL_MENU) {
    lcdPrintAt(0, 0, F("SEQUENTIAL MODE:"));
    lcd.setCursor(0,1);
    if (seqMenuIndex >= 0 && seqMenuIndex <= 5) {
      int stepNum = (seqMenuIndex / 2) + 1;
      int settingType = seqMenuIndex % 2; // 0: Motor, 1: Time
      lcd.print('S'); lcd.print(stepNum);
      if (settingType == 0) {
        lcd.print(F(" Motor: "));
        byte m = tempSeqMotorOrder[stepNum - 1];
        if (m < 3) {
          lcd.print('M'); lcd.print(m + 1);
        } else {
          lcd.print(F("--"));
        }
      } else {
        lcd.print(F(" Time:"));
        printTimeMinSec(tempSeqDurations[stepNum - 1]);
      }
    } else {
      lcd.print(seqMenuIndex == 6 ? F("> Set") : F("> Exit"));
    }
  }
  else if (menuState == PROGRAM_MENU) {
    lcdPrintAt(0, 0, F("PROGRAM MENU:"));
    printCursor();
    if (programMenuIndex < 3) {
      lcd.print(F("Program ")); lcd.print(programMenuIndex + 1);
    } else {
      printReturnOpt(false);
    }
  }
  else if (menuState == PROGRAM_EDIT) {
    lcdPrintAt(0, 0, F("Prg")); lcd.print(programMenuIndex+1); lcd.print(' ');

    switch (programFieldIndex) {
      case 0:
        lcd.print(F("Active:"));
        lcdPrintAt(0, 1, tempProgram.active ? F("ON") : F("OFF"));
        break;
      case 1:
        lcd.print(F("Everyday:")); printSelectPrompt(); break;
      case 2:
        lcd.print(F("Weekdays:")); printSelectPrompt(); break;
      case 3:
        lcd.print(F("Weekend:"));  printSelectPrompt(); break;
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
        lcd.print(dayNames[programFieldIndex - 4]); lcd.print(':');
        lcdPrintAt(0, 1, (tempProgram.daysMask & (1 << (programFieldIndex - 4))) ? F("ON") : F("OFF"));
        break;
      case 11:
      case 12:
      case 13:
      case 14: {
        bool isOn  = (programFieldIndex <= 12);
        bool isMin = ((programFieldIndex & 1) == 0);
        lcd.print(isOn ? F("On ") : F("Off "));
        lcd.print(isMin ? F("Min:") : F("Hr:"));
        lcd.setCursor(0,1);
        printTwoDigits(programFieldIndex == 11 ? tempProgram.onHour :
                       programFieldIndex == 12 ? tempProgram.onMinute :
                       programFieldIndex == 13 ? tempProgram.offHour : tempProgram.offMinute);
        break;
      }
      case 15:
      case 16:
      case 17: {
        bool mv = (programFieldIndex == 15) ? tempProgram.relay2 : (programFieldIndex == 16 ? tempProgram.relay3 : tempProgram.relay4);
        lcd.print('M'); lcd.print(programFieldIndex - 14); lcd.print(':');
        lcdPrintAt(0, 1, mv ? F("ON") : F("OFF"));
        break;
      }
      case 18:
        lcd.print(F("Save?")); printSelectPrompt(); break;
      case 19:
        lcd.print(F("Back"));  printSelectPrompt(); break;
    }
  }
  else if (menuState == WLC_MENU) {
    lcdPrintAt(0, 0, F("WLC MODE:       "));
    printCursor();
    if      (wlcMenuIndex == 0) lcd.print(F("Float Opt "));
    else if (wlcMenuIndex == 1) lcd.print(F("Ultra Opt "));
    else                        lcd.print(F("Return    "));
  }
  else if (menuState == WLC_ADJUST) {
    lcd.setCursor(0,0);
    if (wlcParamIndex <= 1) {
      bool isLow = (wlcParamIndex == 0);
      if (wlcEditSubMode == 0) {
        lcd.print(isLow ? F("FLT Low: ") : F("FLT Full:"));
        lcd.print(isLow ? tempStartLevelM : tempEndLevelM, 2); lcd.print(F("m  "));
      } else {
        lcd.print(isLow ? F("Low: ") : F("Full:"));
        lcd.print(isLow ? tempStartLevelM : tempEndLevelM, 1); lcd.print(F("in "));
      }
      lcd.setCursor(0,1);
      if (wlcEditSubMode == 1) {
        printNowUltraLine(tempStartLevelM, tempEndLevelM);
      } else {
        lcd.print(isLow ? F("> Set Low Level ") : F("> Set Full Level"));
      }
    } else if (wlcParamIndex <= 4) {
      bool mv = (wlcParamIndex == 2) ? tempWlcR2 : (wlcParamIndex == 3 ? tempWlcR3 : tempWlcR4);
      printMotorOpt(wlcParamIndex - 1, mv);
    } else if (wlcParamIndex == 5) {
      lcd.print(F("Save WLC?"));
      printSelectPrompt();
    } else {
      printReturnOpt(true);
      printSelectPrompt();
    }
  }
  else if (menuState == ULTRA_SUBMENU) {
    lcdPrintAt(0, 0, F("ULTRA SUB-MODE: "));
    printCursor();
    if      (ultraSubMenuIndex == 0) lcd.print(F("Level (in)"));
    else if (ultraSubMenuIndex == 1) lcd.print(F("Tank Depth %"));
    else                             printReturnOpt(false);
  }
  else if (menuState == ULTRA_DEPTH_INPUT) {
    lcdPrintAt(0, 0, F("Enter Tank Depth"));
    printCursor(); lcd.print(tempTankDepthIn, 1); lcd.print(F(" in"));
  }
  else if (menuState == ULTRA_PCT_SETUP) {
    lcd.setCursor(0,0);
    if (ultraPctFieldIndex <= 1) {
      bool isLow = (ultraPctFieldIndex == 0);
      lcd.print(isLow ? F("LOW Threshold:") : F("HIGH Threshold:"));
      printCursor(); lcd.print(isLow ? tempUltraLowPct : tempUltraHighPct);
      lcd.print(isLow ? F("% (ON)") : F("% (OFF)"));
    } else if (ultraPctFieldIndex <= 4) {
      bool mv = (ultraPctFieldIndex == 2) ? tempWlcR2 : (ultraPctFieldIndex == 3 ? tempWlcR3 : tempWlcR4);
      printMotorOpt(ultraPctFieldIndex - 1, mv);
    } else if (ultraPctFieldIndex == 5) {
      lcd.print(F("Save Ultra %?"));
      printSelectPrompt();
    } else {
      printReturnOpt(true);
      printSelectPrompt();
    }
  }
  else if (menuState == OPERATION_MENU) {
    lcdPrintAt(0, 0, F("OP: "));
    if      (currentSettings.operationMode == 0) lcd.print(F("NORMAL"));
    else if (currentSettings.operationMode == 1) lcd.print(F("STARTER"));
    else                                         lcd.print(F("DUAL"));
    printCursor();
    if      (opMenuIndex == 0) lcd.print(F("NORMAL"));
    else if (opMenuIndex == 1) lcd.print(F("STARTER"));
    else if (opMenuIndex == 2) lcd.print(F("DUAL"));
    else                       printReturnOpt(false);
  }
  else if (menuState == NORMAL_MENU) {
    lcdPrintAt(0, 0, (pendingOperationMode == 2) ? F("DUAL OP:") : F("NORMAL OP:"));
    printCursor();
    if      (normalMenuIndex == 0) lcd.print(F("SEMI"));
    else if (normalMenuIndex == 1) lcd.print(F("FULLY"));
    else if (normalMenuIndex == 2) lcd.print(F("TIMER"));
    else if (normalMenuIndex == 3) lcd.print(F("TIMER FULLY"));
    else if (normalMenuIndex == 4) lcd.print(F("SEMI TIMER"));
    else                           printReturnOpt(false);
  }
  else if (menuState == SEMI_COUNTDOWN_MENU) {
    lcd.setCursor(0,0);
    if (semiCountdownMenuIndex == 0) {
      lcd.print(F("COUNTDOWN TIME:"));
      printCursor(); lcd.print(tempSemiCountdownSec); lcd.print(F(" sec"));
    } else if (semiCountdownMenuIndex <= 3) {
      bool mv = (semiCountdownMenuIndex == 1) ? tempWlcR2 : (semiCountdownMenuIndex == 2 ? tempWlcR3 : tempWlcR4);
      printMotorOpt(semiCountdownMenuIndex, mv);
    } else if (semiCountdownMenuIndex == 4) {
      lcd.print(F("SENSOR: FLOAT"));
      printSelectPrompt();
    } else if (semiCountdownMenuIndex == 5) {
      lcd.print(pendingOperationMode == 2 ? F("SENSOR:SEC PRB") : F("SENSOR: ULTRA"));
      printSelectPrompt();
    } else {
      printReturnOpt(true);
      printSelectPrompt();
    }
  }
  else if (menuState == STARTER_MENU) {
    lcdPrintAt(0, 0, F("STARTER OP:"));
    printCursor();
    if      (starterMenuIndex == 0) lcd.print(F("SEMI"));
    else if (starterMenuIndex == 1) lcd.print(F("FULL"));
    else if (starterMenuIndex == 2) lcd.print(F("TIMER"));
    else if (starterMenuIndex == 3) lcd.print(F("SEMI TIMER"));
    else if (starterMenuIndex == 4) lcd.print(F("TIMER FULLY"));
    else                            printReturnOpt(false);
  }
  else if (menuState == DUAL_MENU) {
    lcd.setCursor(0,0);
    if (dualMenuIndex <= 2) {
      bool mv = (dualMenuIndex == 0) ? tempWlcR2 : (dualMenuIndex == 1 ? tempWlcR3 : tempWlcR4);
      printMotorOpt(dualMenuIndex + 1, mv);
    } else if (dualMenuIndex == 3) {
      lcd.print(F("SECONDARY PROBE"));
      printSelectPrompt();
    } else {
      printReturnOpt(true);
      printSelectPrompt();
    }
  }
  else if (menuState == DELAY_SETTINGS_MENU) {
    static const char dlabels[4][15] PROGMEM = {
      "YIELDING TIME:", "PRE M3 DELAY:", "POST M3 DELAY:", "DRY RUN DELAY:"
    };
    lcd.setCursor(0,0);
    if (delayMenuIndex < 4) {
      for (byte k = 0; k < 14; k++) {
        char c = (char)pgm_read_byte(&dlabels[delayMenuIndex][k]);
        if (!c) break;
        lcd.print(c);
      }
      printCursor(); lcd.print(tempDelays[delayMenuIndex]);
      lcd.print(delayMenuIndex == 0 ? F(" min") : F(" sec"));
    } else {
      lcd.print(F("DELAY SETTINGS:"));
      lcdPrintAt(0, 1, delayMenuIndex == 4 ? F("> Save") : F("> Back"));
    }
  }
  else if (menuState == FACTORY_TYPE_MENU) {
    lcdPrintAt(0, 0, F("RESET TYPE:"));
    printCursor();
    if      (factoryTypeIndex == 0) lcd.print(F("Keep EEPROM+WiFi"));
    else if (factoryTypeIndex == 1) lcd.print(F("Full Reset+WiFi "));
    else                            printReturnOpt(false);
  }
  else if (menuState == FACTORY_CONFIRM_1) {
    renderFactoryConfirmPrompt();
    lcdPrintAt(0, 1, factoryConfirmChoice ? F(">YES / NO       ") : F(" YES / >NO      "));
  }
  else if (menuState == FACTORY_CONFIRM_2) {
    renderFactoryConfirmPrompt();
    lcdPrintAt(0, 1, factoryConfirmChoice ? F(">CONFIRM/ CANCEL") : F(" CONFIRM/>CANCEL"));
  }
}

// ================= MODE LOGIC ===========================

// Helper logic: checks if current time falls in programmable active slot
bool isTimeInWindow(int hh, int mm, int onH, int onM, int offH, int offM) {
  int currentMin = hh * 60 + mm;
  int onMin = onH * 60 + onM;
  int offMin = offH * 60 + offM;
  if (onMin < offMin) {
    return (currentMin >= onMin && currentMin < offMin);
  } else if (onMin > offMin) { // spans midnight
    return (currentMin >= onMin || currentMin < offMin);
  } else {
    return false; // ON and OFF times are same, do nothing
  }
}

void runStarterSequence(bool demand, bool sensorFull) {
  if (!demand) {
    starterStage    = 0;
    starterFullStop = false;
    setRelayPin(relay2, false);
    setRelayPin(relay3, false);
    setRelayPin(relay4, false);
    return;
  }

  if (starterStage == 0) {
    starterStage       = 1;
    starterFullStop    = false;
    starterStartMillis = millis();
  }

  if (starterStage == 1) {
    unsigned long preMs = (unsigned long)currentSettings.preM3DelaySec * 1000UL;
    if (millis() - starterStartMillis >= preMs) {
      if (sensorFull) {
        starterStage    = 3;
        starterFullStop = true;
      } else {
        starterStage       = 2;
        starterStartMillis = millis();
      }
    }
  }

  if (starterStage == 2) {
    unsigned long postMs = (unsigned long)currentSettings.postM3DelaySec * 1000UL;
    if (sensorFull || (millis() - starterStartMillis >= postMs)) {
      starterStage    = 3;
      starterFullStop = sensorFull;
    }
  }

  bool m23 = (starterStage == 2);
  setRelayPin(relay2, true);
  setRelayPin(relay3, m23);
  setRelayPin(relay4, m23);
}

bool readStorageProbeOk() {
  static unsigned long stateSinceMs = 0;
  static bool debouncedOk = false;
  static bool initDone = false;
  bool rawOk = (digitalRead(PIN_PROBE) == LOW);
  if (!initDone) {
    initDone = true;
    debouncedOk = rawOk;
    lastDualProbeWet = debouncedOk;
    dualMotorOn = debouncedOk;
    return debouncedOk;
  }
  if (rawOk != debouncedOk) {
    if (stateSinceMs == 0) stateSinceMs = millis();
    if (millis() - stateSinceMs >= 50UL) {
      debouncedOk = rawOk;
      stateSinceMs = 0;
    }
  } else {
    stateSinceMs = 0;
  }
  lastDualProbeWet = debouncedOk;
  dualMotorOn = debouncedOk;
  return debouncedOk;
}

void handleModes() {
  static unsigned long lastHandleModes = millis();
  unsigned long delta = millis() - lastHandleModes;
  lastHandleModes = millis();

  bool isDualOp       = (currentSettings.operationMode == 2);
  bool isStarterOp    = (currentSettings.operationMode == 1);
  bool storageWaterOk = isDualOp ? readStorageProbeOk() : true;

  // If EMERGENCY STOP, NO INPUT, TRIP, or DUAL Storage Tank LOW, force all 3 motors OFF
  if (emergencyHalted || systemState != SYS_NORMAL || (isDualOp && !storageWaterOk)) {
    starterStage = 0;
    if (currentSettings.normalSubMode == NORMAL_SEMI || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
      semiActive = false;
      semiCountdownRemainingMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
    }
    setRelayPin(relay2, false);
    setRelayPin(relay3, false);
    setRelayPin(relay4, false);
    return;
  }

  // Reset state if mode changed by user
  static byte lastMode = 255;
  if (currentMode != lastMode) {
    if (currentMode == MODE_CYCLIC || currentMode == MODE_SEQUENTIAL) {
      if (currentCycleState.mode != currentMode) {
        currentCycleState.mode = currentMode;
        currentCycleState.step = 0;
        currentCycleState.accumulatedMs = 0;
        for (int i = 0; i < 3; i++) {
          currentCycleState.cyclicStep[i] = 0;
          currentCycleState.cyclicAccumulatedMs[i] = 0;
        }
        saveCycleState();
      }
    }
    lastMode = currentMode;
  }

  // Poll US1 only when not in an active 20ms voltage sample burst and when ultrasonic mode needs it
  static unsigned long lastUs1PollMs = 0;
  static bool tankFullUS1 = false;
  static bool tankLowUS1  = false;
  bool needUltraPoll = isDualOp || (currentSettings.wlcActiveSubMode == 1 || currentSettings.wlcActiveSubMode == 2) || (currentMode == MODE_CYCLIC);
  if (!needUltraPoll) {
    tankFullUS1 = false;
    tankLowUS1  = false;
  } else if ((millis() - lastUs1PollMs >= 200UL) || ((semiActive || isStarterOp || isDualOp) && lastUs1PollMs == 0)) {
    lastUs1PollMs = millis();
    float distIn = getUltrasonicDistance();
    lastUltraDistanceIn = distIn;
    lastUltraPollAtMs = lastUs1PollMs;
    if (distIn > 0.0f) {
      if (currentSettings.wlcActiveSubMode == 2 && currentSettings.ultraTankDepthIn > 0.1f) {
        int pct = calculateWaterLevelPercent(distIn, currentSettings.ultraTankDepthIn, 0.0f);
        tankLowUS1  = (pct <= currentSettings.ultraLowPct);
        tankFullUS1 = (pct >= currentSettings.ultraHighPct);
      } else {
        float dEmpty = (currentSettings.ultraStartLevelIn > currentSettings.ultraEndLevelIn)
                         ? currentSettings.ultraStartLevelIn : currentSettings.ultraEndLevelIn;
        float dFull  = (currentSettings.ultraStartLevelIn > currentSettings.ultraEndLevelIn)
                         ? currentSettings.ultraEndLevelIn : currentSettings.ultraStartLevelIn;
        tankLowUS1  = (distIn >= dEmpty);
        tankFullUS1 = (distIn <= dFull);
      }
      if (tankLowUS1)       wlcPumpState = true;
      else if (tankFullUS1) wlcPumpState = false;
    } else {
      tankFullUS1 = false;
      tankLowUS1  = false;
    }
  }

  static unsigned long probeLowSince = 0;
  bool probeFull = false;
  if (!isDualOp && digitalRead(PIN_PROBE) == LOW) {
    if (probeLowSince == 0) probeLowSince = millis();
    if (millis() - probeLowSince >= 50UL) probeFull = true;
  } else {
    probeLowSince = 0;
  }

  bool sFull = (!isDualOp && currentSettings.wlcActiveSubMode == 0) ? probeFull : tankFullUS1;

  if (currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
    unsigned long durMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
    if (semiActive) {
      unsigned long elapsed = millis() - semiCountdownStartMs;
      if (sFull || elapsed >= durMs) {
        semiActive = false;
        semiCountdownRemainingMs = durMs;
      } else {
        semiCountdownRemainingMs = durMs - elapsed;
      }
    } else {
      semiCountdownRemainingMs = durMs;
    }
    if (isStarterOp) {
      runStarterSequence(semiActive, sFull);
    } else {
      setRelayPin(relay2, semiActive && currentSettings.wlcRelay2);
      setRelayPin(relay3, semiActive && currentSettings.wlcRelay3);
      setRelayPin(relay4, semiActive && currentSettings.wlcRelay4);
    }
    return;
  }

  bool timerAllowed = true;
  if (currentMode != MODE_WLC) {
    if (currentSettings.normalSubMode == NORMAL_TIMER_FULLY) {
      if (!isDualOp && currentSettings.wlcActiveSubMode == 0) {
        wlcPumpState = !probeFull;
        timerAllowed = !probeFull;
      } else {
        if (probeFull) wlcPumpState = false;
        timerAllowed = wlcPumpState && !tankFullUS1 && !probeFull;
      }
    }
  }

  bool stateChanged = false;

  if (!timerAllowed) {
    for (int i = 0; i < 3; i++) {
      if (currentCycleState.cyclicStep[i] == 1) {
        currentCycleState.cyclicStep[i] = 0;
        currentCycleState.cyclicAccumulatedMs[i] = 0;
        stateChanged = true;
      }
    }
    if (isStarterOp) {
      runStarterSequence(false, sFull);
    } else {
      setRelayPin(relay2, false);
      setRelayPin(relay3, false);
      setRelayPin(relay4, false);
    }
  } else switch (currentMode) {
    case MODE_CYCLIC: {
      int relayPins[3] = {relay2, relay3, relay4};
      bool inhibitOn = (currentSettings.normalSubMode == NORMAL_TIMER_FULLY)
                         ? !timerAllowed
                         : tankFullUS1;
      for (int i = 0; i < 3; i++) {
        if (isStarterOp && i > 0) continue; // STARTER advances cycle on M1
        if (!currentSettings.cyclicEnabled[i]) {
          if (!isStarterOp) setRelayPin(relayPins[i], false);
          continue;
        }
        bool motorOn = (currentCycleState.cyclicStep[i] == 1);
        if (motorOn && inhibitOn) {
          // Tank FULL during ON phase: immediately turn OFF & start OFF period
          currentCycleState.cyclicStep[i] = 0;
          currentCycleState.cyclicAccumulatedMs[i] = 0;
          motorOn = false;
          stateChanged = true;
        } else {
          currentCycleState.cyclicAccumulatedMs[i] += delta;
          unsigned long interval = motorOn ? currentSettings.cyclicOnTimes[i] : currentSettings.cyclicOffTimes[i];
          if (currentCycleState.cyclicAccumulatedMs[i] >= interval) {
            if (!motorOn && inhibitOn) {
              // Stay OFF until OFF period is complete AND tank is ready for next cycle
              currentCycleState.cyclicAccumulatedMs[i] = interval;
            } else {
              currentCycleState.cyclicAccumulatedMs[i] = 0;
              currentCycleState.cyclicStep[i] = motorOn ? 0 : 1;
              motorOn = !motorOn;
              stateChanged = true;
            }
          }
        }
        if (!isStarterOp) setRelayPin(relayPins[i], motorOn);
      }
      if (isStarterOp) {
        bool demand = currentSettings.cyclicEnabled[0] && (currentCycleState.cyclicStep[0] == 1);
        runStarterSequence(demand, sFull);
      }
      break;
    }
    case MODE_SEQUENTIAL: {
      currentCycleState.accumulatedMs += delta;
      byte seqIndex = currentCycleState.step;
      if (seqIndex > 2) seqIndex = 0; // Safety check
      
      if (currentCycleState.accumulatedMs >= currentSettings.seqDurations[seqIndex]) {
        currentCycleState.accumulatedMs = 0;
        seqIndex = (seqIndex + 1) % 3;
        currentCycleState.step = seqIndex;
        stateChanged = true;
      }
      
      byte m = currentSettings.seqMotorOrder[seqIndex];
      setRelayPin(relay2, (m == 0));
      setRelayPin(relay3, (m == 1));
      setRelayPin(relay4, (m == 2));
      break;
    }
    case MODE_PROGRAMMABLE: {
      int hh, mm;
      getSoftwareTime(hh, mm);
      int currentDay = getSoftwareDay();
      if (currentDay > 6) currentDay = 0;
      
      bool r2 = false;
      bool r3 = false;
      bool r4 = false;
      
      for (int i = 0; i < MAX_PROGRAMS; i++) {
        const ProgramSlot &p = currentSettings.programs[i];
        if (p.active) {
          if (p.daysMask & (1 << currentDay)) {
            if (isTimeInWindow(hh, mm, p.onHour, p.onMinute, p.offHour, p.offMinute)) {
              if (p.relay2) r2 = true;
              if (p.relay3) r3 = true;
              if (p.relay4) r4 = true;
            }
          }
        }
      }
      
      if (isStarterOp) {
        runStarterSequence(r2 || r3 || r4, sFull);
      } else {
        setRelayPin(relay2, r2);
        setRelayPin(relay3, r3);
        setRelayPin(relay4, r4);
      }
      break;
    }
    case MODE_WLC: {
      bool runPump;
      if (currentSettings.normalSubMode == NORMAL_SEMI) {
        bool semiFull = (!isDualOp && currentSettings.wlcActiveSubMode == 0) ? probeFull : (tankFullUS1 || probeFull);
        if (semiFull) semiActive = false;
        runPump = semiActive;
      } else if (isStarterOp) {
        runPump = (currentSettings.wlcActiveSubMode == 0) ? !probeFull : wlcPumpState;
      } else {
        if (!isDualOp && currentSettings.wlcActiveSubMode == 0) { // Float WLC Mode
          wlcPumpState = true;
        }
        runPump = wlcPumpState;
      }
      if (isStarterOp) {
        runStarterSequence(runPump, sFull);
      } else {
        setRelayPin(relay2, runPump && currentSettings.wlcRelay2);
        setRelayPin(relay3, runPump && currentSettings.wlcRelay3);
        setRelayPin(relay4, runPump && currentSettings.wlcRelay4);
      }
      break;
    }
  }

  // Periodic saving for Cyclic and Sequential
  if (currentMode == MODE_CYCLIC || currentMode == MODE_SEQUENTIAL) {
    if (stateChanged || (millis() - lastCycleSaveMillis >= 10000UL)) {
      saveCycleState();
    }
  }
}

// ================= MENU BUTTON HANDLERS =================
int nextWlcFieldIndex(int cur, bool skipMotors) {
  cur = (cur + 1) % 7;
  if (skipMotors && cur >= 2 && cur <= 4) cur = 5;
  return cur;
}

void handleMenuButton() {
  if (millis() - lastDebounceTime < debounceDelay) return;
  lastDebounceTime = millis();
  lastInteraction  = millis();

  if (menuState == IDLE_DISPLAY) {
    menuState = MAIN_MENU;
    displaySubMenu();
    return;
  }

  switch (menuState) {
    case MAIN_MENU:            mainIndex = (mainIndex + 1) % 6; break;
    case CURRENT_MENU:         currentSubIndex = (currentSubIndex + 1) % 5; break;
    case VOLTAGE_MENU:         voltageSubIndex = (voltageSubIndex + 1) % 5; break;
    case MODE_MENU:            modeSubIndex = (modeSubIndex + 1) % 4; if (pendingOperationMode == 1 && modeSubIndex == 1) modeSubIndex = 2; break;
    case CYCLIC_MENU:          cyclicSubIndex = (cyclicSubIndex + 1) % 11; break;
    case SEQUENTIAL_MENU:      seqMenuIndex = (seqMenuIndex + 1) % 8; break;
    case PROGRAM_MENU:         programMenuIndex = (programMenuIndex + 1) % 4; break;
    case PROGRAM_EDIT:         programFieldIndex = (programFieldIndex + 1) % 20; break;
    case WLC_MENU:             wlcMenuIndex = (wlcMenuIndex + 1) % 3; break;
    case WLC_ADJUST:           wlcParamIndex = nextWlcFieldIndex(wlcParamIndex, pendingOperationMode == 1 || (pendingNormalMode == NORMAL_FULLY && wlcEditSubMode == 1) || pendingNormalMode >= NORMAL_TIMER_FULLY); break;
    case ULTRA_SUBMENU:        ultraSubMenuIndex = (ultraSubMenuIndex + 1) % 3; break;
    case ULTRA_DEPTH_INPUT:    menuState = ULTRA_SUBMENU; break;
    case ULTRA_PCT_SETUP:      ultraPctFieldIndex = nextWlcFieldIndex(ultraPctFieldIndex, pendingOperationMode == 1 || pendingNormalMode == NORMAL_FULLY || pendingNormalMode >= NORMAL_TIMER_FULLY); break;
    case SET_DATE_TIME_MENU:   setTimeIndex = (setTimeIndex + 1) % 5; displaySetDateTimeMenu(); return;
    case OPERATION_MENU:       opMenuIndex = (opMenuIndex + 1) % 4; break;
    case NORMAL_MENU:          normalMenuIndex = (normalMenuIndex + 1) % 6; break;
    case SEMI_COUNTDOWN_MENU:
      semiCountdownMenuIndex = (semiCountdownMenuIndex + 1) % 7;
      if (pendingOperationMode == 1 && semiCountdownMenuIndex >= 1 && semiCountdownMenuIndex <= 3) semiCountdownMenuIndex = 4;
      if (pendingOperationMode == 2 && semiCountdownMenuIndex == 4) semiCountdownMenuIndex = 5;
      break;
    case STARTER_MENU:         starterMenuIndex = (starterMenuIndex + 1) % 6; break;
    case DUAL_MENU:            dualMenuIndex = (dualMenuIndex + 1) % 5; if (pendingNormalMode != NORMAL_SEMI && dualMenuIndex < 3) dualMenuIndex = 3; break;
    case DELAY_SETTINGS_MENU:  delayMenuIndex = (delayMenuIndex + 1) % 6; break;
    case FACTORY_TYPE_MENU:    factoryTypeIndex = (factoryTypeIndex + 1) % 3; break;
    case FACTORY_CONFIRM_1:
    case FACTORY_CONFIRM_2:    factoryConfirmChoice = !factoryConfirmChoice; break;
    default: return;
  }
  displaySubMenu();
}

void handleModeButton() {
  if (millis() - lastDebounceTime < debounceDelay) return;
  lastDebounceTime = millis();
  lastInteraction  = millis();

  if (menuState != IDLE_DISPLAY) {
    menuState = IDLE_DISPLAY;
    displayIdle();
  }
  
  screenPage = 1; // Show Motor/Timer screen
}

void handleSemiManualControl(bool setOn) {
  if (currentSettings.normalSubMode == NORMAL_SEMI || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
    if (setOn && semiActive) return; // Ignore repeat trigger ON while already running
    if (currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
      semiCountdownRemainingMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
      if (setOn) semiCountdownStartMs = millis();
    }
    semiActive = setOn;
    handleModes();
    renderIdleDisplay();
  }
}

void openDualProbeMenu() {
  tempWlcR2     = currentSettings.wlcRelay2;
  tempWlcR3     = currentSettings.wlcRelay3;
  tempWlcR4     = currentSettings.wlcRelay4;
  dualMenuIndex = (pendingNormalMode == NORMAL_SEMI) ? 0 : 3;
  menuState     = DUAL_MENU;
}

void commitTimerMode(byte m) {
  if (pendingNormalMode < NORMAL_TIMER || pendingNormalMode > NORMAL_SEMI_TIMER) pendingNormalMode = NORMAL_TIMER;
  currentSettings.operationMode = pendingOperationMode;
  currentSettings.normalSubMode = pendingNormalMode;
  starterStage                  = 0;
  semiActive                    = false; // Manual ON in SEMI TIMER
  if (pendingNormalMode == NORMAL_TIMER_FULLY) wlcPumpState = true;
  currentSettings.mode          = m;
  currentMode                   = (OperationMode)m;
  saveSettings();
  if (pendingNormalMode == NORMAL_TIMER_FULLY) {
    if (pendingOperationMode == 2) {
      openDualProbeMenu();
    } else {
      wlcMenuIndex = 0;
      menuState    = WLC_MENU;
    }
    displaySubMenu();
    return;
  }
  activateSelectedModeScreen();
}

void openWlcAdjust(byte subMode) {
  wlcEditSubMode  = subMode;
  tempStartLevelM = (subMode == 0) ? currentSettings.floatStartLevelM : currentSettings.ultraStartLevelIn;
  tempEndLevelM   = (subMode == 0) ? currentSettings.floatEndLevelM   : currentSettings.ultraEndLevelIn;
  tempWlcR2       = currentSettings.wlcRelay2;
  tempWlcR3       = currentSettings.wlcRelay3;
  tempWlcR4       = currentSettings.wlcRelay4;
  wlcParamIndex   = 0;
  wlcModified     = false;
  menuState       = WLC_ADJUST;
  displaySubMenu();
}

void commitWlcMode(byte subMode) {
  if (pendingNormalMode > NORMAL_SEMI_TIMER) pendingNormalMode = NORMAL_FULLY;
  if (pendingNormalMode == NORMAL_FULLY && subMode >= 1) {
    tempWlcR2 = tempWlcR3 = tempWlcR4 = true;
  }
  currentSettings.operationMode    = pendingOperationMode;
  currentSettings.normalSubMode    = pendingNormalMode;
  starterStage                     = 0;
  semiActive                       = false; // Manual ON for SEMI / SEMI TIMER
  if (pendingNormalMode == NORMAL_SEMI_TIMER) {
    semiCountdownRemainingMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
  }
  if (pendingNormalMode == NORMAL_TIMER_FULLY) wlcPumpState = true;
  currentSettings.wlcRelay2        = tempWlcR2;
  currentSettings.wlcRelay3        = tempWlcR3;
  currentSettings.wlcRelay4        = tempWlcR4;
  currentSettings.wlcActiveSubMode = subMode;
  if (pendingNormalMode <= NORMAL_FULLY) {
    currentSettings.mode = MODE_WLC;
    currentMode          = MODE_WLC;
  } else if (currentMode == MODE_WLC) {
    currentSettings.mode = MODE_CYCLIC;
    currentMode          = MODE_CYCLIC;
  }
  saveSettings();
  activateSelectedModeScreen();
}

void openSubModeMenu(byte subMode) {
  pendingNormalMode = subMode;
  if (subMode <= 1) {
    if (pendingOperationMode == 2) {
      openDualProbeMenu();
    } else {
      wlcMenuIndex = 0;
      menuState    = WLC_MENU;
    }
  } else if (subMode <= 3) {
    modeSubIndex = 0;
    menuState    = MODE_MENU;
  } else {
    tempSemiCountdownSec   = currentSettings.semiCountdownSec;
    if (tempSemiCountdownSec < 1 || tempSemiCountdownSec > 3600) tempSemiCountdownSec = 60;
    tempWlcR2              = currentSettings.wlcRelay2;
    tempWlcR3              = currentSettings.wlcRelay3;
    tempWlcR4              = currentSettings.wlcRelay4;
    semiCountdownMenuIndex = 0;
    menuState              = SEMI_COUNTDOWN_MENU;
  }
  displaySubMenu();
}

void loadNetConfig() {
  strlcpy(activeWifiSsid, WIFI_SSID, sizeof(activeWifiSsid));
  strlcpy(activeWifiPass, WIFI_PASS, sizeof(activeWifiPass));
  strlcpy(activeBackendUrl, BACKEND_URL, sizeof(activeBackendUrl));
  strlcpy(activeSystemId, SYSTEM_ID, sizeof(activeSystemId));
  strlcpy(activeDeviceId, DEVICE_ID, sizeof(activeDeviceId));
  strlcpy(activeOtaManifestUrl, DEFAULT_OTA_MANIFEST_URL, sizeof(activeOtaManifestUrl));
  otaAutoEnabled = true;
  if (netPrefs.begin("motorops-net", true)) {
    String s   = netPrefs.getString("ssid", "");
    String p   = netPrefs.getString("pass", "");
    String u   = netPrefs.getString("url", "");
    String sys = netPrefs.getString("sys", "");
    String ota = netPrefs.getString("ota_url", "");
    otaAutoEnabled = netPrefs.getBool("ota_auto", true);
    if (s.length() > 0) {
      strlcpy(activeWifiSsid, s.c_str(), sizeof(activeWifiSsid));
      strlcpy(activeWifiPass, p.c_str(), sizeof(activeWifiPass));
    } else if (p.length() > 0) {
      strlcpy(activeWifiPass, p.c_str(), sizeof(activeWifiPass));
    }
    if (u.length() > 0) strlcpy(activeBackendUrl, u.c_str(), sizeof(activeBackendUrl));
    if (sys.length() > 0) strlcpy(activeSystemId, sys.c_str(), sizeof(activeSystemId));
    if (ota.length() > 0) strlcpy(activeOtaManifestUrl, ota.c_str(), sizeof(activeOtaManifestUrl));
    netPrefs.end();
  }
}

void wipeSavedRouterConfig() {
  if (netPrefs.begin("motorops-net", false)) {
    netPrefs.clear();
    netPrefs.end();
  }
  activeWifiSsid[0] = '\0';
  activeWifiPass[0] = '\0';
  strlcpy(activeBackendUrl, BACKEND_URL, sizeof(activeBackendUrl));
  strlcpy(activeOtaManifestUrl, DEFAULT_OTA_MANIFEST_URL, sizeof(activeOtaManifestUrl));
  otaAutoEnabled = true;
  // Erase SDK Wi-Fi NVS flash credentials while preserving "V Varma" branding & DEVICE_ID/SYSTEM_ID
  WiFi.disconnect(true, true);
  esp_wifi_restore();
}

void forgetRouterWifiOnly(bool rebootAfter = true) {
  if (netPrefs.begin("motorops-net", false)) {
    netPrefs.remove("ssid");
    netPrefs.remove("pass");
    netPrefs.end();
  }
  activeWifiSsid[0] = '\0';
  activeWifiPass[0] = '\0';
  semiActive = false;
  wlcPumpState = false;
  starterStage = 0;
  setRelayPin(relay2, false);
  setRelayPin(relay3, false);
  setRelayPin(relay4, false);
  saveSettings();

  WiFi.disconnect(true, true);
  esp_wifi_restore();

  buildStage7ApIdentity();
  printLcdLine16(0, "WIFI FORGOTTEN  ");
  printLcdLine16(1, stage7ApSsid);
  Serial.printf("[MotorOps WiFi] Router credentials cleared -> %s\n", stage7ApSsid);
  delay(900);
  if (rebootAfter) {
    ESP.restart();
  }
}

void clearRuntimeAndCycleState() {
  semiActive        = false;
  semiCountdownRemainingMs = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
  starterStage      = 0;
  dualMotorOn       = false;
  wlcPumpState      = false;
  liveFlowLpm       = 0.0f;
  totalFlowLiters   = 0.0f;
  lastFlowHz        = 0;
  screenPage        = 0;
  autoAlternateScreens = false;
  modeScreenHolding = false;
  setRelayPin(relay2, false);
  setRelayPin(relay3, false);
  setRelayPin(relay4, false);

  currentCycleState.mode = 0;
  currentCycleState.step = 0;
  currentCycleState.accumulatedMs = 0;
  for (int i = 0; i < 3; i++) {
    currentCycleState.cyclicStep[i] = 0;
    currentCycleState.cyclicAccumulatedMs[i] = 0;
  }
  saveCycleState();
}

void restoreRuntimeKeepEeprom() {
  clearRuntimeAndCycleState();
  lcd.clear();
  lcd.setCursor(0,0); lcd.print(F("RUNTIME RESET OK"));
  lcd.setCursor(0,1); lcd.print(F("EEPROM+WIFI KEPT"));
  delay(1500);
  displayIdle();
}

void restoreFactoryDefaults(bool wipeRouterConfig = true) {
  resetDefaultsToEeprom(true);
  currentMode = (OperationMode)currentSettings.mode;
  clearRuntimeAndCycleState();
  if (wipeRouterConfig) {
    wipeSavedRouterConfig();
  }

  lcd.clear();
  lcd.setCursor(0,0); lcd.print(F("COMPLETE RESET  "));
  lcd.setCursor(0,1); lcd.print(wipeRouterConfig ? F("EEPROM+WIFI CLRD") : F("EEPROM RESTORED "));
  delay(1500);
  displayIdle();
}

void handleSelectButton() {
  if (millis() - lastDebounceTime < debounceDelay) return;
  lastDebounceTime = millis();
  lastInteraction  = millis();

  switch (menuState) {
    case IDLE_DISPLAY:
      handleSemiManualControl(true);
      break;

    case MAIN_MENU:
      if (mainIndex == 0) {
        menuState = CURRENT_MENU;
        displaySubMenu();
      } else if (mainIndex == 1) {
        menuState = VOLTAGE_MENU;
        displaySubMenu();
      } else if (mainIndex == 2) {
        opMenuIndex = 0; // Always start in order at NORMAL
        menuState = OPERATION_MENU;
        displaySubMenu();
      } else if (mainIndex == 3) {
        menuState = SET_DATE_TIME_MENU;
        setTimeIndex = 0;
        int currentH, currentM;
        getSoftwareTime(currentH, currentM);
        setHour = currentH;
        setMinute = currentM;
        setDayOfWeek = getSoftwareDay();
        if (setDayOfWeek > 6) setDayOfWeek = 0;
        displaySetDateTimeMenu();
      } else if (mainIndex == 4) {
        tempDelays[0]  = currentSettings.yieldingTimeMin;
        tempDelays[1]  = currentSettings.preM3DelaySec;
        tempDelays[2]  = currentSettings.postM3DelaySec;
        tempDelays[3]  = currentSettings.dryRunDelaySec;
        delayMenuIndex = 0;
        menuState      = DELAY_SETTINGS_MENU;
        displaySubMenu();
      } else {
        factoryTypeIndex = 0;
        menuState        = FACTORY_TYPE_MENU;
        displaySubMenu();
      }
      break;

    case CURRENT_MENU: {
      int idx = currentSubIndex;
      if (idx==0 || idx==1) {
        tempCurrentUpper = currentSettings.currentUpper;
        tempCurrentLower = currentSettings.currentLower;
        currentModified  = false;
        menuState        = CURRENT_ADJUST;
        displayAdjustScreen();
      } else if (idx==2) {
        if (currentModified) {
          currentSettings.currentUpper = tempCurrentUpper;
          currentSettings.currentLower = tempCurrentLower;
          saveSettings();
        }
        currentModified = false;
        menuState = IDLE_DISPLAY;
        displayIdle();
      } else if (idx==3) {
        currentSettings.currentUpper = 15.0;
        currentSettings.currentLower = 0.0;
        saveSettings();
        displayIdle();
      } else if (idx==4) {
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;
    }

    case VOLTAGE_MENU: {
      int idx = voltageSubIndex;
      if (idx==0 || idx==1) {
        tempVoltageUpper = currentSettings.voltageUpper;
        tempVoltageLower = currentSettings.voltageLower;
        voltageModified  = false;
        menuState        = VOLTAGE_ADJUST;
        displayAdjustScreen();
      } else if (idx==2) {
        if (voltageModified) {
          currentSettings.voltageUpper = tempVoltageUpper;
          currentSettings.voltageLower = tempVoltageLower;
          saveSettings();
        }
        voltageModified = false;
        menuState = IDLE_DISPLAY;
        displayIdle();
      } else if (idx==3) {
        currentSettings.voltageUpper = 250.0;
        currentSettings.voltageLower = 180.0;
        saveSettings();
        displayIdle();
      } else if (idx==4) {
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;
    }

    case MODE_MENU:
      if (modeSubIndex == 3) {
        menuState = (pendingOperationMode == 1) ? STARTER_MENU : NORMAL_MENU;
        displaySubMenu();
      } else if (modeSubIndex == 0) {
        for (int i = 0; i < 3; i++) {
          tempCyclicOnTimes[i]  = currentSettings.cyclicOnTimes[i];
          tempCyclicOffTimes[i] = currentSettings.cyclicOffTimes[i];
          tempCyclicEnabled[i]  = currentSettings.cyclicEnabled[i];
        }
        cyclicSubIndex    = 0;
        menuState         = CYCLIC_MENU;
        displaySubMenu();
      } else if (modeSubIndex == 1) {
        for (int i=0;i<3;i++) {
          tempSeqDurations[i] = currentSettings.seqDurations[i];
          tempSeqMotorOrder[i] = currentSettings.seqMotorOrder[i];
        }
        seqMenuIndex = 0;
        seqModified  = false;
        menuState    = SEQUENTIAL_MENU;
        displaySubMenu();
      } else if (modeSubIndex == 2) {
        programMenuIndex = 0;
        menuState        = PROGRAM_MENU;
        displaySubMenu();
      }
      break;

    case CYCLIC_MENU:
      if (cyclicSubIndex == 9) {
        for (int i = 0; i < 3; i++) {
          currentSettings.cyclicOnTimes[i]  = tempCyclicOnTimes[i];
          currentSettings.cyclicOffTimes[i] = tempCyclicOffTimes[i];
          currentSettings.cyclicEnabled[i]  = tempCyclicEnabled[i];
        }
        commitTimerMode(MODE_CYCLIC);
      } else if (cyclicSubIndex == 10) {
        menuState = MODE_MENU;
        displaySubMenu();
      }
      break;

    case SEQUENTIAL_MENU:
      if (seqMenuIndex == 6) {
        for (int i=0;i<3;i++) {
          currentSettings.seqDurations[i] = tempSeqDurations[i];
          currentSettings.seqMotorOrder[i] = tempSeqMotorOrder[i];
        }
        commitTimerMode(MODE_SEQUENTIAL);
      } else if (seqMenuIndex == 7) {
        menuState = MODE_MENU;
        displaySubMenu();
      }
      break;

    case PROGRAM_MENU:
      if (programMenuIndex == 3) {
        menuState = MODE_MENU;
        displaySubMenu();
      } else {
        tempProgram       = currentSettings.programs[programMenuIndex];
        programFieldIndex = 0;
        programModified   = false;
        menuState         = PROGRAM_EDIT;
        displaySubMenu();
      }
      break;

    case PROGRAM_EDIT:
      if (programFieldIndex == 0) {
        tempProgram.active = !tempProgram.active;
        programModified = true;
        displaySubMenu();
      } else if (programFieldIndex == 1) {
        tempProgram.daysMask = 0x7F;
        programModified = true;
        programFieldIndex = 11;
        displaySubMenu();
      } else if (programFieldIndex == 2) {
        tempProgram.daysMask = 0x3E;
        programModified = true;
        programFieldIndex = 11;
        displaySubMenu();
      } else if (programFieldIndex == 3) {
        tempProgram.daysMask = 0x41;
        programModified = true;
        programFieldIndex = 11;
        displaySubMenu();
      } else if (programFieldIndex >= 4 && programFieldIndex <= 10) {
        tempProgram.daysMask ^= (1 << (programFieldIndex - 4));
        programModified = true;
        displaySubMenu();
      } else if (programFieldIndex >= 11 && programFieldIndex <= 14) {
        programFieldIndex++;
        displaySubMenu();
      } else if (programFieldIndex == 15) {
        tempProgram.relay2 = !tempProgram.relay2;
        programModified = true;
        displaySubMenu();
      } else if (programFieldIndex == 16) {
        tempProgram.relay3 = !tempProgram.relay3;
        programModified = true;
        displaySubMenu();
      } else if (programFieldIndex == 17) {
        tempProgram.relay4 = !tempProgram.relay4;
        programModified = true;
        displaySubMenu();
      } else if (programFieldIndex == 18) {
        currentSettings.programs[programMenuIndex] = tempProgram;
        commitTimerMode(MODE_PROGRAMMABLE);
      } else if (programFieldIndex == 19) {
        menuState = PROGRAM_MENU;
        displaySubMenu();
      }
      break;

    case WLC_MENU:
      if (wlcMenuIndex == 2) {
        menuState = (pendingNormalMode == NORMAL_TIMER_FULLY) ? MODE_MENU : ((pendingOperationMode == 1) ? STARTER_MENU : NORMAL_MENU);
        displaySubMenu();
      } else if (wlcMenuIndex == 0) {
        openWlcAdjust(0);
      } else {
        ultraSubMenuIndex = 0;
        menuState         = ULTRA_SUBMENU;
        displaySubMenu();
      }
      break;

    case ULTRA_SUBMENU:
      if (ultraSubMenuIndex == 2) {
        if (pendingNormalMode == NORMAL_SEMI_TIMER) menuState = SEMI_COUNTDOWN_MENU;
        else if (pendingOperationMode == 2)         menuState = (pendingNormalMode == NORMAL_TIMER_FULLY) ? MODE_MENU : NORMAL_MENU;
        else                                        menuState = WLC_MENU;
        displaySubMenu();
      } else if (ultraSubMenuIndex == 0) {
        openWlcAdjust(1);
      } else {
        tempTankDepthIn   = currentSettings.ultraTankDepthIn;
        if (tempTankDepthIn < 4.0f || tempTankDepthIn > 400.0f) tempTankDepthIn = 60.0f;
        tempUltraLowPct  = currentSettings.ultraLowPct;
        tempUltraHighPct = currentSettings.ultraHighPct;
        if (tempUltraLowPct < 1 || tempUltraLowPct > 98) tempUltraLowPct = 25;
        if (tempUltraHighPct <= tempUltraLowPct || tempUltraHighPct > 99) tempUltraHighPct = 80;
        tempWlcR2        = currentSettings.wlcRelay2;
        tempWlcR3        = currentSettings.wlcRelay3;
        tempWlcR4        = currentSettings.wlcRelay4;
        menuState        = ULTRA_DEPTH_INPUT;
        displaySubMenu();
      }
      break;

    case ULTRA_DEPTH_INPUT:
      ultraPctFieldIndex = 0;
      menuState          = ULTRA_PCT_SETUP;
      displaySubMenu();
      break;

    case ULTRA_PCT_SETUP:
      if (ultraPctFieldIndex == 0) {
        ultraPctFieldIndex = 1;
        displaySubMenu();
      } else if (ultraPctFieldIndex == 1) {
        ultraPctFieldIndex = (pendingOperationMode == 1 || pendingNormalMode == NORMAL_FULLY || pendingNormalMode >= NORMAL_TIMER_FULLY) ? 5 : 2;
        displaySubMenu();
      } else if (ultraPctFieldIndex >= 2 && ultraPctFieldIndex <= 4) {
        toggleTempMotor(ultraPctFieldIndex - 2);
        displaySubMenu();
      } else if (ultraPctFieldIndex == 5) {
        currentSettings.ultraTankDepthIn = tempTankDepthIn;
        currentSettings.ultraLowPct      = tempUltraLowPct;
        currentSettings.ultraHighPct     = tempUltraHighPct;
        commitWlcMode(2);
      } else {
        menuState = ULTRA_DEPTH_INPUT;
        displaySubMenu();
      }
      break;

    case WLC_ADJUST:
      if (wlcParamIndex >= 2 && wlcParamIndex <= 4) {
        toggleTempMotor(wlcParamIndex - 2);
        displaySubMenu();
      } else if (wlcParamIndex == 5) {
        if (wlcEditSubMode == 0) {
          currentSettings.floatStartLevelM = tempStartLevelM;
          currentSettings.floatEndLevelM   = tempEndLevelM;
        } else {
          currentSettings.ultraStartLevelIn = tempStartLevelM;
          currentSettings.ultraEndLevelIn   = tempEndLevelM;
        }
        commitWlcMode(wlcEditSubMode);
      } else if (wlcParamIndex == 6) {
        menuState = (pendingOperationMode == 2 || pendingNormalMode == NORMAL_SEMI_TIMER) ? ULTRA_SUBMENU : WLC_MENU;
        displaySubMenu();
      }
      break;

    case CURRENT_ADJUST:
      menuState = CURRENT_MENU;
      displaySubMenu();
      break;

    case VOLTAGE_ADJUST:
      menuState = VOLTAGE_MENU;
      displaySubMenu();
      break;

    case SET_DATE_TIME_MENU:
      if (setTimeIndex == 0 || setTimeIndex == 1 || setTimeIndex == 2) {
        setTimeIndex++;
        displaySetDateTimeMenu();
      } else if (setTimeIndex == 3) {
        if (rtcOk) {
          setDS3231Time(0, setMinute, setHour);
          setDS3231Day(setDayOfWeek);
        }
        initSoftClock(setHour, setMinute, 0, (byte)setDayOfWeek);
        menuState = IDLE_DISPLAY;
        displayIdle();
      } else {
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;

    case OPERATION_MENU:
      if (opMenuIndex == 0) { // NORMAL
        pendingOperationMode = 0;
        normalMenuIndex = 0; // Always start in order: SEMI, FULLY, TIMER, TIMER FULLY, SEMI TIMER
        menuState = NORMAL_MENU;
        displaySubMenu();
      } else if (opMenuIndex == 1) { // STARTER
        pendingOperationMode = 1;
        starterMenuIndex = 0;
        menuState = STARTER_MENU;
        displaySubMenu();
      } else if (opMenuIndex == 2) { // DUAL
        pendingOperationMode = 2;
        normalMenuIndex = 0;
        menuState = NORMAL_MENU;
        displaySubMenu();
      } else { // Return
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;

    case NORMAL_MENU:
      if (normalMenuIndex == 5) {
        menuState = OPERATION_MENU;
        displaySubMenu();
      } else {
        openSubModeMenu(normalMenuIndex);
      }
      break;

    case SEMI_COUNTDOWN_MENU:
      if (semiCountdownMenuIndex == 0) {
        semiCountdownMenuIndex = (pendingOperationMode == 1) ? 4 : 1;
        displaySubMenu();
      } else if (semiCountdownMenuIndex <= 3) {
        toggleTempMotor(semiCountdownMenuIndex - 1);
        displaySubMenu();
      } else if (semiCountdownMenuIndex == 4 || semiCountdownMenuIndex == 5) {
        currentSettings.semiCountdownSec = tempSemiCountdownSec;
        currentSettings.wlcRelay2        = tempWlcR2;
        currentSettings.wlcRelay3        = tempWlcR3;
        currentSettings.wlcRelay4        = tempWlcR4;
        if (semiCountdownMenuIndex == 4 || pendingOperationMode == 2) { // SENSOR: FLOAT or DUAL SEC PRB
          currentSettings.wlcActiveSubMode = (semiCountdownMenuIndex == 4) ? 0 : ((currentSettings.wlcActiveSubMode >= 1) ? currentSettings.wlcActiveSubMode : 2);
          currentSettings.operationMode    = pendingOperationMode;
          currentSettings.normalSubMode    = NORMAL_SEMI_TIMER;
          starterStage                     = 0;
          semiActive                       = false;
          semiCountdownRemainingMs         = (unsigned long)currentSettings.semiCountdownSec * 1000UL;
          saveSettings();
          activateSelectedModeScreen();
        } else { // SENSOR: ULTRA
          ultraSubMenuIndex = 0;
          menuState         = ULTRA_SUBMENU;
          displaySubMenu();
        }
      } else {
        menuState = (pendingOperationMode == 1) ? STARTER_MENU : NORMAL_MENU;
        displaySubMenu();
      }
      break;

    case STARTER_MENU:
      if (starterMenuIndex == 5) {
        menuState = OPERATION_MENU;
        displaySubMenu();
      } else {
        static const byte starterSubMap[5] PROGMEM = {
          NORMAL_SEMI, NORMAL_FULLY, NORMAL_TIMER, NORMAL_SEMI_TIMER, NORMAL_TIMER_FULLY
        };
        openSubModeMenu(pgm_read_byte(&starterSubMap[starterMenuIndex]));
      }
      break;

    case DUAL_MENU:
      if (dualMenuIndex <= 2) {
        toggleTempMotor(dualMenuIndex);
        displaySubMenu();
      } else if (dualMenuIndex == 3) {
        commitWlcMode((currentSettings.wlcActiveSubMode >= 1) ? currentSettings.wlcActiveSubMode : 2);
      } else {
        menuState = (pendingNormalMode == NORMAL_TIMER_FULLY) ? MODE_MENU : NORMAL_MENU;
        displaySubMenu();
      }
      break;

    case DELAY_SETTINGS_MENU:
      if (delayMenuIndex < 4) {
        delayMenuIndex++;
        displaySubMenu();
      } else if (delayMenuIndex == 4) {
        currentSettings.yieldingTimeMin = tempDelays[0];
        currentSettings.preM3DelaySec   = tempDelays[1];
        currentSettings.postM3DelaySec  = tempDelays[2];
        currentSettings.dryRunDelaySec  = tempDelays[3];
        saveSettings();
        menuState = IDLE_DISPLAY;
        displayIdle();
      } else {
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;

    case FACTORY_TYPE_MENU:
      if (factoryTypeIndex == 2) {
        menuState = MAIN_MENU;
        displaySubMenu();
      } else {
        pendingFactoryType   = factoryTypeIndex;
        factoryConfirmChoice = false; // Default to NO
        factoryScrollPos     = 0;
        lastFactoryScrollMs  = millis();
        menuState            = FACTORY_CONFIRM_1;
        displaySubMenu();
      }
      break;

    case FACTORY_CONFIRM_1:
      if (factoryConfirmChoice) {
        factoryConfirmChoice = false; // Default to CANCEL
        factoryScrollPos     = 0;
        lastFactoryScrollMs  = millis();
        menuState            = FACTORY_CONFIRM_2;
        displaySubMenu();
      } else {
        menuState = FACTORY_TYPE_MENU;
        displaySubMenu();
      }
      break;

    case FACTORY_CONFIRM_2:
      if (factoryConfirmChoice) {
        if (pendingFactoryType == 0) restoreRuntimeKeepEeprom();
        else                         restoreFactoryDefaults(true);
      } else {
        menuState = FACTORY_TYPE_MENU;
        displaySubMenu();
      }
      break;

    default:
      break;
  }
}

void toggleTempMotor(byte idx) {
  if      (idx == 0) tempWlcR2 = !tempWlcR2;
  else if (idx == 1) tempWlcR3 = !tempWlcR3;
  else               tempWlcR4 = !tempWlcR4;
}

void wrapByteAdj(byte &v, byte maxV, bool inc) {
  if (inc) v = (v + 1) % maxV;
  else     v = (v == 0) ? (maxV - 1) : (v - 1);
}

void handleAdjustment(bool increase) {
  if (millis() - lastDebounceTime < debounceDelay) return;
  lastDebounceTime = millis();
  lastInteraction  = millis();

  float step = 0.1f;

  switch (menuState) {
    case IDLE_DISPLAY:
      if (increase) {
        if (autoAlternateScreens) {
          autoAlternateScreens = false;
          screenPage = 0;
        } else {
          screenPage = (screenPage == 0) ? 1 : 0;
        }
        renderIdleDisplay();
      } else if (!increase && currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
        handleSemiManualControl(false);
      }
      break;

    case CURRENT_ADJUST:
      if (currentSubIndex == 0) tempCurrentUpper += (increase ? step : -step);
      else                      tempCurrentLower += (increase ? step : -step);
      currentModified = true;
      displayAdjustScreen();
      break;

    case VOLTAGE_ADJUST:
      if (voltageSubIndex == 0) tempVoltageUpper += (increase ? step : -step);
      else                      tempVoltageLower += (increase ? step : -step);
      voltageModified = true;
      displayAdjustScreen();
      break;

    case CYCLIC_MENU:
      if (cyclicSubIndex >= 0 && cyclicSubIndex <= 8) {
        int mIdx = cyclicSubIndex / 3;
        int settingType = cyclicSubIndex % 3;
        if (settingType == 0) {
          tempCyclicEnabled[mIdx] = !tempCyclicEnabled[mIdx];
        } else {
          unsigned long* tp = (settingType == 2) ? &tempCyclicOffTimes[mIdx] : &tempCyclicOnTimes[mIdx];
          if (increase) *tp += 1000UL;
          else if (*tp > 1000UL) *tp -= 1000UL;
        }
      }
      displaySubMenu();
      break;

    case SEQUENTIAL_MENU:
      if (seqMenuIndex >= 0 && seqMenuIndex <= 5) {
        int stepNum = (seqMenuIndex / 2) + 1;
        int settingType = seqMenuIndex % 2;
        int idx = stepNum - 1;
        
        if (settingType == 0) { // Motor selection
          if (increase) {
            tempSeqMotorOrder[idx] = (tempSeqMotorOrder[idx] + 1) % 4;
          } else {
            if (tempSeqMotorOrder[idx] == 0) tempSeqMotorOrder[idx] = 3;
            else tempSeqMotorOrder[idx]--;
          }
        } else { // Time adjustment
          long delta = increase ? 1000 : -1000;
          long nv = (long)tempSeqDurations[idx] + delta;
          if (nv < 1000) nv = 1000;
          if (nv > 86400000) nv = 86400000; // Cap at 24 hours
          tempSeqDurations[idx] = (unsigned long)nv;
        }
        seqModified = true;
        displaySubMenu();
      }
      break;

    case PROGRAM_EDIT:
      programModified = true;
      if (programFieldIndex == 0) {
        tempProgram.active = !tempProgram.active;
      } else if (programFieldIndex <= 3) {
        static const byte masks[3] PROGMEM = {0x7F, 0x3E, 0x41};
        tempProgram.daysMask = pgm_read_byte(&masks[programFieldIndex - 1]);
      } else if (programFieldIndex <= 10) {
        tempProgram.daysMask ^= (1 << (programFieldIndex - 4));
      } else if (programFieldIndex == 11) {
        wrapByteAdj(tempProgram.onHour, 24, increase);
      } else if (programFieldIndex == 12) {
        wrapByteAdj(tempProgram.onMinute, 60, increase);
      } else if (programFieldIndex == 13) {
        wrapByteAdj(tempProgram.offHour, 24, increase);
      } else if (programFieldIndex == 14) {
        wrapByteAdj(tempProgram.offMinute, 60, increase);
      } else if (programFieldIndex <= 17) {
        byte k = programFieldIndex - 15;
        if      (k == 0) tempProgram.relay2 = !tempProgram.relay2;
        else if (k == 1) tempProgram.relay3 = !tempProgram.relay3;
        else             tempProgram.relay4 = !tempProgram.relay4;
      }
      displaySubMenu();
      break;

    case WLC_ADJUST:
      if (wlcParamIndex <= 1) {
        float* lvl = (wlcParamIndex == 0) ? &tempStartLevelM : &tempEndLevelM;
        float d = (wlcEditSubMode == 0) ? (increase ? 0.05f : -0.05f) : (increase ? 1.0f : -1.0f);
        float lo = (wlcEditSubMode == 0) ? 0.05f : 1.0f;
        float hi = (wlcEditSubMode == 0) ? 10.0f : 400.0f;
        *lvl += d;
        if (*lvl < lo) *lvl = lo;
        if (*lvl > hi) *lvl = hi;
        wlcModified = true;
      } else if (wlcParamIndex <= 4) {
        toggleTempMotor(wlcParamIndex - 2);
      }
      displaySubMenu();
      break;

    case ULTRA_DEPTH_INPUT:
      tempTankDepthIn += (increase ? 1.0f : -1.0f);
      if (tempTankDepthIn < 4.0f) tempTankDepthIn = 4.0f;
      if (tempTankDepthIn > 400.0f) tempTankDepthIn = 400.0f;
      displaySubMenu();
      break;

    case ULTRA_PCT_SETUP:
      if (ultraPctFieldIndex == 0) {
        int v = (int)tempUltraLowPct + (increase ? 1 : -1);
        if (v < 1) v = 1;
        if (v >= (int)tempUltraHighPct) v = (int)tempUltraHighPct - 1;
        tempUltraLowPct = (byte)v;
      } else if (ultraPctFieldIndex == 1) {
        int v = (int)tempUltraHighPct + (increase ? 1 : -1);
        if (v <= (int)tempUltraLowPct) v = (int)tempUltraLowPct + 1;
        if (v > 99) v = 99;
        tempUltraHighPct = (byte)v;
      } else if (ultraPctFieldIndex <= 4) {
        toggleTempMotor(ultraPctFieldIndex - 2);
      }
      displaySubMenu();
      break;

    case SET_DATE_TIME_MENU:
      if      (setTimeIndex == 0) wrapByteAdj(setHour, 24, increase);
      else if (setTimeIndex == 1) wrapByteAdj(setMinute, 60, increase);
      else if (setTimeIndex == 2) wrapByteAdj(setDayOfWeek, 7, increase);
      displaySetDateTimeMenu();
      break;

    case SEMI_COUNTDOWN_MENU:
      if (semiCountdownMenuIndex == 0) {
        if (increase) { if (tempSemiCountdownSec < 3600) tempSemiCountdownSec++; }
        else          { if (tempSemiCountdownSec > 1)    tempSemiCountdownSec--; }
      } else if (semiCountdownMenuIndex <= 3) {
        toggleTempMotor(semiCountdownMenuIndex - 1);
      } else return;
      displaySubMenu();
      break;

    case DUAL_MENU:
      if (dualMenuIndex <= 2) {
        toggleTempMotor(dualMenuIndex);
        displaySubMenu();
      }
      break;

    case DELAY_SETTINGS_MENU:
      if (delayMenuIndex < 4) {
        if (increase) { if (tempDelays[delayMenuIndex] < 3600) tempDelays[delayMenuIndex]++; }
        else          { if (tempDelays[delayMenuIndex] > 0)    tempDelays[delayMenuIndex]--; }
        displaySubMenu();
      }
      break;

    case FACTORY_CONFIRM_1:
    case FACTORY_CONFIRM_2:
      factoryConfirmChoice = !factoryConfirmChoice;
      displaySubMenu();
      break;

    default:
      break;
  }
}

// Non-blocking timed true-RMS AC current sampler for HFT-103 LM358 module (GPIO 39, 12-bit mV calibrated)
void stepNonBlockingCurrent() {
  static unsigned int  ctSampleCount = 0;
  static double        ctBase_mV = 0.0;
  static double        ctSumD_mV = 0.0;
  static double        ctSumD2_mV2 = 0.0;
  static int           ctRawMin = 4095;
  static int           ctRawMax = 0;
  static unsigned long ctWindowStartUs = 0;
  static unsigned long ctLastSampleUs = 0;
  static unsigned long ctNextCycleAtMs = 0;
  static bool          ctStallRetried = false;

  // Zero-current noise baseline and fault persistence trackers
  static double        ctZeroAccum_mV = 0.0;
  static uint8_t       ctZeroWinCount = 0;
  static uint8_t       ctLowBiasStreak = 0;
  static uint8_t       ctSatStreak = 0;
  static bool          ctEmaInited = false;

  // Track motor start edges so AC motor startup inrush is isolated from steady-state tripping
  static bool          prevM1 = false, prevM2 = false, prevM3 = false;
  static unsigned long motorStartAtMs = 0;
  static bool          ctInrushJustEnded = false;

  unsigned long nowMs = millis();
  if ((motor1On && !prevM1) || (motor2On && !prevM2) || (motor3On && !prevM3)) {
    motorStartAtMs = nowMs;
    ctInrushActive = true;
    ctInrushJustEnded = false;
    ctPeakInrush_A = 0.0;
  }
  prevM1 = motor1On;
  prevM2 = motor2On;
  prevM3 = motor3On;

  if (!motor1On && !motor2On && !motor3On) {
    ctInrushActive = false;
    ctInrushJustEnded = false;
  } else if (ctInrushActive && (unsigned long)(nowMs - motorStartAtMs) >= MOTOR_INRUSH_BLANK_MS) {
    ctInrushActive = false;
    ctInrushJustEnded = true;
  }

  if (ctSampleCount == 0 && (long)(nowMs - ctNextCycleAtMs) < 0) return;

  unsigned long nowUs = micros();
  if (ctSampleCount > 0) {
    unsigned long gapUs = (unsigned long)(nowUs - ctLastSampleUs);
    if (gapUs < CT_SAMPLE_INTERVAL_US) return;
    // If a blocking call (e.g. ultrasonic pulseIn) stalled >8ms mid-window, restart once for a clean window
    if (gapUs > 8000UL && !ctStallRetried) {
      ctSampleCount = 0;
      ctSumD_mV = 0.0;
      ctSumD2_mV2 = 0.0;
      ctStallRetried = true;
    }
  }

  // Use ESP32-IDF calibrated mV curve in 11dB mode; in 0dB mode convert raw counts directly
  // because Arduino-ESP32's shared ADC1 calibration handle remains fixed at 11dB
  int rawAdc = analogRead(ctPin);
  double sample_mV = (ctActiveAttenDb == 0)
    ? ((double)rawAdc * (950.0 / 4095.0))
    : (double)analogReadMilliVolts(ctPin);

  if (ctSampleCount == 0) {
    ctBase_mV = sample_mV;
    ctSumD_mV = 0.0;
    ctSumD2_mV2 = 0.0;
    ctRawMin = rawAdc;
    ctRawMax = rawAdc;
    ctWindowStartUs = nowUs;
  } else {
    if (rawAdc < ctRawMin) ctRawMin = rawAdc;
    if (rawAdc > ctRawMax) ctRawMax = rawAdc;
  }

  double d_mV = sample_mV - ctBase_mV;
  ctSumD_mV   += d_mV;
  ctSumD2_mV2 += d_mV * d_mV;
  ctSampleCount++;
  ctLastSampleUs = nowUs;

  unsigned long elapsedUs = (unsigned long)(nowUs - ctWindowStartUs);
  if (elapsedUs >= CT_WINDOW_US && ctSampleCount >= CT_MIN_SAMPLES) {
    double n = (double)ctSampleCount;
    double meanD_mV = ctSumD_mV / n;
    double dcBias_mV = ctBase_mV + meanD_mV;

    // Exact per-window DC offset removal removes LM358 mid-rail bias without settling lag
    double variance_mV2 = (ctSumD2_mV2 / n) - (meanD_mV * meanD_mV);
    if (variance_mV2 < 0.0) variance_mV2 = 0.0;
    double vrms_mV = sqrt(variance_mV2);

    ctLastRawMin = ctRawMin;
    ctLastRawMax = ctRawMax;
    ctDcBias_mV  = dcBias_mV;

    // Auto-range GPIO 39 between ADC_11db (0..3100mV) and ADC_0db (0..950mV) so weak 0V-referenced
    // AC signals below ~142mV are not swallowed by ADC_11db's bottom deadzone
    if (ctActiveAttenDb == 11 && ctRawMax < 350 && dcBias_mV < 260.0) {
      analogSetPinAttenuation(ctPin, ADC_0db);
      ctActiveAttenDb = 0;
      ctZeroBaselineReady = false;
      ctZeroWinCount = 0;
      ctZeroAccum_mV = 0.0;
      ctSampleCount = 0;
      ctSumD_mV = 0.0;
      ctSumD2_mV2 = 0.0;
      ctStallRetried = false;
      return;
    }
    if (ctActiveAttenDb == 0 && ctRawMax >= 3900) {
      analogSetPinAttenuation(ctPin, ADC_11db);
      ctActiveAttenDb = 11;
      ctZeroBaselineReady = false;
      ctZeroWinCount = 0;
      ctZeroAccum_mV = 0.0;
      ctSampleCount = 0;
      ctSumD_mV = 0.0;
      ctSumD2_mV2 = 0.0;
      ctStallRetried = false;
      return;
    }

    // Fault detection: unpowered/disconnected sensor vs ADC rail clipping/over-voltage
    bool lowBiasNow = (dcBias_mV < CT_BIAS_MIN_MV);
    bool adcSatNow  = (ctRawMin <= CT_ADC_SAT_LOW) || (ctRawMax >= CT_ADC_SAT_HIGH) || (dcBias_mV > CT_BIAS_MAX_MV);

    if (lowBiasNow) {
      if (ctLowBiasStreak < 10) ctLowBiasStreak++;
    } else {
      ctLowBiasStreak = 0;
    }

    if (adcSatNow && !lowBiasNow) {
      if (ctSatStreak < 10) ctSatStreak++;
    } else {
      ctSatStreak = 0;
    }

    bool noSupplyFault = (ctLowBiasStreak >= 2);
    bool adcSatFault   = (ctSatStreak >= 2);

    // Capture tiny idle ADC noise baseline only when genuine 0A noise is present (<1.5 mV RMS)
    if (!lowBiasNow && !adcSatNow && !motor1On && !motor2On && !motor3On && vrms_mV < 1.5) {
      if (!ctZeroBaselineReady) {
        ctZeroAccum_mV += vrms_mV;
        ctZeroWinCount++;
        if (ctZeroWinCount >= 3) {
          ctZeroNoiseVrms_mV = ctZeroAccum_mV / (double)ctZeroWinCount;
          if (ctZeroNoiseVrms_mV > 1.5) ctZeroNoiseVrms_mV = 1.5;
          ctZeroBaselineReady = true;
        }
      }
    }

    // Subtract zero-current noise variance in quadrature
    double noiseVar_mV2 = ctZeroBaselineReady ? (ctZeroNoiseVrms_mV * ctZeroNoiseVrms_mV) : 0.0;
    double cleanVrms_mV = (variance_mV2 > noiseVar_mV2) ? sqrt(variance_mV2 - noiseVar_mV2) : 0.0;
    ctLastVrms_mV = cleanVrms_mV;

    // Always evaluate RMS current regardless of DC midpoint so both VCC/2-biased and 0V-referenced CTs read live
    double raw_uncal_mA = (cleanVrms_mV >= CT_MIN_SIGNAL_VRMS_MV) ? (ICAL * cleanVrms_mV) : 0.0;
    ctLastRawIrms_mA = raw_uncal_mA;

    double Irms_mA = (raw_uncal_mA >= NOISE_FLOOR_mA) ? raw_uncal_mA : 0.0;
    ctInstantCurrent_A = Irms_mA / 1000.0;

    if (ctInrushActive) {
      if (ctInstantCurrent_A > ctPeakInrush_A) ctPeakInrush_A = ctInstantCurrent_A;
      // Dampen startup transient contribution so steady-state EMA does not stay inflated
      if (!ctEmaInited) {
        smoothCurrent_mA = Irms_mA;
        ctEmaInited = true;
      } else {
        smoothCurrent_mA = (0.15 * Irms_mA) + (0.85 * smoothCurrent_mA);
      }
    } else {
      if (!ctEmaInited || ctInrushJustEnded) {
        smoothCurrent_mA = Irms_mA;
        ctEmaInited = true;
        ctInrushJustEnded = false;
      } else {
        smoothCurrent_mA = (EMA_ALPHA * Irms_mA) + ((1.0 - EMA_ALPHA) * smoothCurrent_mA);
      }
      if (Irms_mA == 0.0 && smoothCurrent_mA < NOISE_FLOOR_mA) {
        smoothCurrent_mA = 0.0;
      }
    }

    Current_A = smoothCurrent_mA / 1000.0;

    if (adcSatFault) {
      ctSensorFault = CT_FAULT_ADC_SAT;
    } else if (noSupplyFault && cleanVrms_mV < CT_MIN_SIGNAL_VRMS_MV) {
      ctSensorFault = CT_FAULT_NO_SUPPLY;
    } else if (ctInstantCurrent_A > CT_SENSOR_MAX_SAFE_A || Current_A > CT_SENSOR_MAX_SAFE_A) {
      ctSensorFault = CT_FAULT_OVER_RANGE;
    } else {
      ctSensorFault = CT_FAULT_NONE;
    }

    Power_W           = Voltage_V * Current_A;
    lastCurrentUpdate = millis();

    ctSampleCount   = 0;
    ctSumD_mV       = 0.0;
    ctSumD2_mV2     = 0.0;
    ctStallRetried  = false;
    ctNextCycleAtMs = lastCurrentUpdate + currentInterval;
  }
}

// ================= UPDATE POWER SCREEN ==================
void updatePowerScreen() {
  static uint16_t vRing[50] = {0};
  static long vRingSum = 0;
  static int vRingPos = 0;
  static int vRingFilled = 0;
  static int vNewSinceEval = 0;
  static unsigned long lastVSampleUs = 0;
  static bool vInited = false;

  unsigned long nowUs = micros();
  if (!vInited) {
    vInited = true;
    lastVSampleUs = nowUs - 400UL;
  }

  if ((unsigned long)(nowUs - lastVSampleUs) >= 400UL) {
    lastVSampleUs = nowUs;
    uint16_t raw = (uint16_t)analogRead(analogPin);
    if (vRingFilled < 50) {
      vRing[vRingPos] = raw;
      vRingSum += raw;
      vRingFilled++;
    } else {
      vRingSum -= vRing[vRingPos];
      vRing[vRingPos] = raw;
      vRingSum += raw;
    }
    vRingPos = (vRingPos + 1) % 50;
    vNewSinceEval++;
  }

  stepNonBlockingCurrent();

  if (vRingFilled < 50 || vNewSinceEval < 5) return;
  vNewSinceEval = 0;
  lastUpdate = millis();

  float adcValue = vRingSum / 50.0f;

  // Calibrated ESP32 ADC quadratic fit + 21-point AC multimeter quadratic regression (RMSE 0.53V)
  if (adcValue < 50.0f) {
    Voltage_V = 0.0f;
  } else {
    float rawVoltV = -0.00000552726f * adcValue * adcValue + 0.09001053f * adcValue + 22.230134f;
    float stage1V = (VOLT_CAL_SLOPE * rawVoltV) + VOLT_CAL_OFFSET;
    if (stage1V < 40.0f) {
      Voltage_V = 0.0f;
    } else if (stage1V < VOLT_LOW_BREAK_X) {
      float dx = stage1V - VOLT_LOW_BREAK_X;
      Voltage_V = VOLT_LOW_BREAK_Y + (VOLT_LOW_QUAD_A * dx * dx) + (VOLT_LOW_QUAD_B * dx);
      if (Voltage_V < 40.0f) {
        Voltage_V = 0.0f;
      }
    } else {
      Voltage_V = (VOLT_QUAD_A * stage1V * stage1V) + (VOLT_QUAD_B * stage1V) + VOLT_QUAD_C;
      if (Voltage_V < 40.0f) {
        Voltage_V = 0.0f;
      }
    }
  }

  // +/-0.85V display hysteresis keeps integer LCD digits stable without delaying real changes
  if (Voltage_V < 1.0f) {
    lcdShownVoltage = 0;
  } else if (lcdShownVoltage == 0 || fabsf(Voltage_V - (float)lcdShownVoltage) >= 0.85f) {
    lcdShownVoltage = (int)(Voltage_V + 0.5f);
  }

  Power_W = Voltage_V * Current_A;

  // -------- Determine state (NO INPUT / TRIP / NORMAL) with 2V hysteresis --------
  SystemState newState;
  bool vHigh = false, vLow = false, iHigh = false, iLow = false;

  if (Voltage_V < 41.0f || (systemState == SYS_NO_INPUT && Voltage_V < 43.0f)) {
    newState = SYS_NO_INPUT;
  } else {
    float vHiLim = (systemState == SYS_TRIP && lastVHigh) ? (currentSettings.voltageUpper - 2.0f) : currentSettings.voltageUpper;
    float vLoLim = (systemState == SYS_TRIP && lastVLow)  ? (currentSettings.voltageLower + 2.0f) : currentSettings.voltageLower;
    if (Voltage_V > vHiLim) vHigh = true;
    if (Voltage_V < vLoLim) vLow  = true;

    // Suppress current trips during motor startup inrush and unpowered/saturated CT sensor faults;
    // require sustained steady-state overcurrent/undercurrent before tripping.
    bool ctHealthyForTrip = (ctSensorFault == CT_FAULT_NONE || ctSensorFault == CT_FAULT_OVER_RANGE);
    static unsigned long iHighSinceMs = 0;
    static unsigned long iLowSinceMs  = 0;
    if (ctHealthyForTrip && !ctInrushActive) {
      if (Current_A > currentSettings.currentUpper) {
        if (iHighSinceMs == 0) iHighSinceMs = millis();
        if (millis() - iHighSinceMs >= CT_OVERCURRENT_DEBOUNCE_MS) iHigh = true;
      } else {
        iHighSinceMs = 0;
      }
      if (Current_A < currentSettings.currentLower && currentSettings.currentLower > 0.0) {
        if (iLowSinceMs == 0) iLowSinceMs = millis();
        if (millis() - iLowSinceMs >= CT_OVERCURRENT_DEBOUNCE_MS) iLow = true;
      } else {
        iLowSinceMs = 0;
      }
    } else {
      iHighSinceMs = 0;
      iLowSinceMs  = 0;
    }

    if (vHigh || vLow || iHigh || iLow) {
      newState = SYS_TRIP;
    } else {
      newState = SYS_NORMAL;
    }
  }

  if (newState == SYS_TRIP && systemState != SYS_TRIP) {
    tripStartMillis = millis();
    lastVHigh = vHigh;
    lastVLow  = vLow;
    lastIHigh = iHigh;
    lastILow  = iLow;
  }

  SystemState prevState = systemState;
  systemState = newState;

  static int lastTrigVolt = -1;
  static int lastTrigCurrKey = -1;
  static SystemState lastTrigState = (SystemState)255;
  int currKey = getLcdCurrentKey();
  bool stateChanged = (systemState != prevState) || (systemState != lastTrigState);
  bool readingsChanged = (lcdShownVoltage != lastTrigVolt) || (currKey != lastTrigCurrKey);
  bool voltageOnScreen = (systemState == SYS_NO_INPUT) ||
                         (systemState == SYS_TRIP && (millis() - tripStartMillis) < 5000UL) ||
                         (currentSettings.operationMode != 2 && screenPage == 0);

  if (menuState == IDLE_DISPLAY && (stateChanged || (readingsChanged && voltageOnScreen))) {
    lastTrigVolt = lcdShownVoltage;
    lastTrigCurrKey = currKey;
    lastTrigState = systemState;
    renderIdleDisplay();
  }

  static unsigned long lastLiveSerialMs = 0;
  if (millis() - lastLiveSerialMs >= 3000UL) {
    lastLiveSerialMs = millis();
    Serial.printf("[Stage7 Live] V=%.1fV (lcd=%dV, adcAvg=%.1f) I=%.2fA (%.0fmA, ctDc=%.0fmV, ctAc=%.1fmV, fault=%d, inrush=%d) P=%.1fW state=%d eStop=%d\n",
                  Voltage_V, lcdShownVoltage, adcValue, Current_A, smoothCurrent_mA, ctDcBias_mV, ctLastVrms_mV, (int)ctSensorFault, ctInrushActive ? 1 : 0, Power_W, (int)systemState, emergencyHalted ? 1 : 0);
  }
}

void printModeBadge() {
  lcd.setCursor(13,0);
  if      (currentSettings.normalSubMode == NORMAL_SEMI)        lcd.print(F("SEM"));
  else if (currentSettings.normalSubMode == NORMAL_TIMER_FULLY) lcd.print(F("TFL"));
  else if (currentSettings.normalSubMode == NORMAL_SEMI_TIMER)  lcd.print(F("STM"));
  else if (currentMode == MODE_CYCLIC)                          lcd.print(F("CYC"));
  else if (currentMode == MODE_SEQUENTIAL)                      lcd.print(F("SEQ"));
  else if (currentMode == MODE_PROGRAMMABLE)                    lcd.print(F("PRG"));
  else if (currentMode == MODE_WLC) {
    if (currentSettings.wlcActiveSubMode == 0) lcd.print(F("FLC"));
    else                                       lcd.print(F("ULC"));
  }
  else                                                          lcd.print(F("SYS"));
}

// Format continuous Amps field as "A:00.0" (exact 6 chars: A:00.0..A:99.9)
void formatAmpsField(char* out, size_t len) {
  double dispA = Current_A;
  if (dispA < 0.0) dispA = 0.0;
  if (dispA > 99.9) dispA = 99.9;
  snprintf(out, len, "A:%04.1f", dispA);
}

void printVoltCurrRow() {
  char buf[14];
  char ampsStr[10];
  formatAmpsField(ampsStr, sizeof(ampsStr));
  snprintf(buf, sizeof(buf), "V:%3d %s ", lcdShownVoltage, ampsStr);
  lcd.print(buf);
}

int readCurrentUltraPercent() {
  float curD = getUltrasonicDistance();
  lastUltraDistanceIn = curD;
  lastUltraPollAtMs = millis();
  if (curD <= 0.0f) return 0;
  if (currentSettings.wlcActiveSubMode == 2) {
    return calculateWaterLevelPercent(curD, currentSettings.ultraTankDepthIn, 0.0f);
  }
  return calculateWaterLevelPercent(curD, currentSettings.ultraStartLevelIn, currentSettings.ultraEndLevelIn);
}

void renderIdleDisplay() {
  if (menuState != IDLE_DISPLAY) return;
  if (remoteBannerUntilMs != 0) {
    if ((long)(remoteBannerUntilMs - millis()) > 0) return;
    remoteBannerUntilMs = 0;
    forceIdleLcdSync = true;
  }

  if (modeScreenHolding && (millis() - modeScreenHoldStart >= 10000UL)) {
    modeScreenHolding = false;
    if (!autoAlternateScreens) {
      screenPage = 0;
    }
  }
  bool showHoldNormal = modeScreenHolding;

  static byte lastDispKey = 255;
  static unsigned long lastLcdSyncMs = 0;
  static byte dirtyKey = 255;
  static int prevV = -1;
  static int prevCurr10 = -1;
  static int prevPow = -1;
  static int prevMinKey = -1;
  static int prevSecKey = -1;
  static byte prevTripReason = 255;

  if (emergencyHalted) {
    if (forceIdleLcdSync || (millis() - lastLcdSyncMs >= 30000UL)) {
      lcd.begin(16, 2);
      lcd.clear();
      forceIdleLcdSync = false;
      lastLcdSyncMs = millis();
      lastDispKey = 255;
      prevV = -1;
    }
    if (lastDispKey != 0xEE) {
      lcd.clear();
      lcdPrintAt(0, 0, F("EMERGENCY STOP! "));
      lastDispKey = 0xEE;
      prevV = -1;
    }
    int currKey = getLcdCurrentKey();
    if (lcdShownVoltage != prevV || currKey != prevCurr10) {
      char ampsStr[10];
      formatAmpsField(ampsStr, sizeof(ampsStr));
      char buf[17];
      snprintf(buf, sizeof(buf), "V:%3d %s HLT", lcdShownVoltage, ampsStr);
      printLcdLine16(1, buf);
      prevV = lcdShownVoltage;
      prevCurr10 = currKey;
    }
    return;
  }

  byte dispKey = (!showHoldNormal && systemState == SYS_NO_INPUT) ? 0x30 :
                 (!showHoldNormal && systemState == SYS_TRIP && (millis() - tripStartMillis) < 5000UL) ? 0x40 :
                 (currentSettings.operationMode == 2 && screenPage == 1) ? (0x20 | (lastDualProbeWet ? 1 : 0)) :
                 (0x50 | screenPage);

  if (forceIdleLcdSync || (millis() - lastLcdSyncMs >= 30000UL)) {
    lcd.begin(16, 2); // Auto-recover 4-bit nibble sync on forced sync / every 30s
    lcd.clear();
    forceIdleLcdSync = false;
    lastDispKey = dispKey;
    lastLcdSyncMs = millis();
    dirtyKey = 255;
  } else if (dispKey != lastDispKey) {
    lastDispKey = dispKey;
    dirtyKey = 255;
  }

  if (currentSettings.operationMode == 2 && screenPage == 1) { // DUAL
    dirtyKey = 255;
    lcdPrintAt(0, 0, F("DUAL STG:"));
    lcd.print(lastDualProbeWet ? F("OK ") : F("LOW"));
    printPaddedInt(readCurrentUltraPercent(), 3);
    lcd.print('%');

    lcd.setCursor(0,1);
    if (!lastDualProbeWet) {
      lcd.print(F("ALL MOTORS OFF  "));
    } else {
      lcd.print(F("1:")); lcd.print(motor1On ? F("ON ") : F("OF "));
      lcd.print(F("2:")); lcd.print(motor2On ? F("ON ") : F("OF "));
      lcd.print(F("3:")); lcd.print(motor3On ? F("ON ") : F("OF "));
    }
    return;
  }

  // Case 1: SYS_NO_INPUT (bypassed during 10s post-selection mode screen hold)
  if (!showHoldNormal && systemState == SYS_NO_INPUT) {
    int hh, mm, ss;
    getSoftwareTimeWithSeconds(hh, mm, ss);
    int secKey = hh * 3600 + mm * 60 + ss;
    int currKey = getLcdCurrentKey();
    char ampsStr[10];
    formatAmpsField(ampsStr, sizeof(ampsStr));
    char row1[17];
    snprintf(row1, sizeof(row1), "%s  %02d:%02d:%02d", ampsStr, hh, mm, ss);

    if (dirtyKey != dispKey) {
      lcdPrintAt(0, 0, F("NO INPUT VOLTAGE"));
      printLcdLine16(1, row1);
      dirtyKey = dispKey;
      prevSecKey = secKey;
      prevCurr10 = currKey;
    } else if (currKey != prevCurr10) {
      printLcdLine16(1, row1);
      prevSecKey = secKey;
      prevCurr10 = currKey;
    } else if (secKey != prevSecKey) {
      printTimeFull(8, 1);
      prevSecKey = secKey;
    }
    return;
  }

  // Case 2: SYS_TRIP (show trip reason)
  if (!showHoldNormal && systemState == SYS_TRIP && (millis() - tripStartMillis) < 5000UL) {
    byte reason = lastVHigh ? 1 : (lastVLow ? 2 : (lastIHigh ? 3 : (lastILow ? 4 : 5)));
    int currKey = getLcdCurrentKey();
    if (dirtyKey != dispKey || reason != prevTripReason) {
      lcd.setCursor(0,0);
      if (lastVHigh)      lcd.print(F("HIGH VOLTAGE    "));
      else if (lastVLow)  lcd.print(F("LOW VOLTAGE     "));
      else if (lastIHigh) lcd.print(F("HIGH CURRENT    "));
      else if (lastILow)  lcd.print(F("LOW CURRENT     "));
      else                lcd.print(F("SYSTEM TRIP     "));
      lcd.setCursor(0,1);
      printVoltCurrRow();
      lcd.print(F("TRP"));
      dirtyKey = dispKey;
      prevTripReason = reason;
      prevV = lcdShownVoltage;
      prevCurr10 = currKey;
    } else if (lcdShownVoltage != prevV || currKey != prevCurr10) {
      if (currKey == prevCurr10) {
        lcd.setCursor(2, 1);
        printPaddedInt(lcdShownVoltage, 3);
      } else {
        lcd.setCursor(0, 1);
        printVoltCurrRow();
        lcd.print(F("TRP"));
      }
      prevV = lcdShownVoltage;
      prevCurr10 = currKey;
    }
    return;
  }

  // Case 3: SYS_NORMAL - 2 Alternating Display Pages (4s delay)
  if (screenPage == 0) {
    // Page 0: Main Electrical Readings (Voltage, Current, Mode, Power, Time HH:MM)
    int currKey = getLcdCurrentKey();
    int powInt = (int)Power_W;
    int hh, mm;
    getSoftwareTime(hh, mm);
    int minKey = hh * 60 + mm;

    if (dirtyKey != dispKey) {
      lcd.setCursor(0,0);
      printVoltCurrRow();
      if (currentSettings.operationMode == 1) {
        lcd.setCursor(13, 0);
        lcd.print(F("STR"));
      } else {
        printModeBadge();
      }
      lcd.setCursor(0,1);
      lcd.print(F("P:"));
      printPaddedInt(powInt, 4);
      lcd.print(F("     "));
      printTime24(11, 1);
      dirtyKey = dispKey;
      prevV = lcdShownVoltage;
      prevCurr10 = currKey;
      prevPow = powInt;
      prevMinKey = minKey;
    } else {
      if (lcdShownVoltage != prevV || currKey != prevCurr10) {
        if (currKey == prevCurr10) {
          lcd.setCursor(2, 0);
          printPaddedInt(lcdShownVoltage, 3);
        } else {
          lcd.setCursor(0, 0);
          printVoltCurrRow();
        }
        prevV = lcdShownVoltage;
        prevCurr10 = currKey;
      }
      if (powInt != prevPow) {
        lcd.setCursor(2, 1);
        printPaddedInt(powInt, 4);
        prevPow = powInt;
      }
      if (minKey != prevMinKey) {
        printTime24(11, 1);
        prevMinKey = minKey;
      }
    }
  } else {
    dirtyKey = 255;
    // Page 1: Motor Statuses & Mode Name
    byte activeMotors[3], inactiveMotors[3];
    byte activeCount = 0, inactiveCount = 0;
    bool states[3] = {motor1On, motor2On, motor3On};
    for (byte i = 0; i < 3; i++) {
      if (states[i]) activeMotors[activeCount++] = i + 1;
      else           inactiveMotors[inactiveCount++] = i + 1;
    }

    unsigned long tick = millis() / 1000UL;
    bool showTimerUltraPct =
      currentSettings.operationMode <= 1 &&
      (currentSettings.normalSubMode == NORMAL_TIMER_FULLY || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) &&
      (currentSettings.wlcActiveSubMode == 1 || currentSettings.wlcActiveSubMode == 2);

    lcd.setCursor(0,0);
    if (showTimerUltraPct) {
      lcd.print(currentSettings.operationMode == 1 ? F("S-ON:") : F("MTR ON:"));
      if (activeCount == 0) lcd.print('-');
      else                  lcd.print(activeMotors[tick % activeCount]);
      lcd.print(F("      "));
      printModeBadge();
      int pct = readCurrentUltraPercent();
      lcd.setCursor(9, 0);
      if (pct >= 100) {
        lcd.print(F("100%"));
      } else {
        printPaddedInt(pct, 2);
        lcd.print(F("% "));
      }
    } else {
      char mCh = (activeCount == 0) ? '-' : (char)('0' + activeMotors[tick % activeCount]);
      char ampsStr[10];
      formatAmpsField(ampsStr, sizeof(ampsStr));
      char row0Left[14];
      char modeCh = (currentSettings.operationMode == 1) ? 'S' : 'M';
      snprintf(row0Left, sizeof(row0Left), "%c:%c    %s", modeCh, mCh, ampsStr);
      lcd.print(row0Left);
      printModeBadge();
    }

    lcd.setCursor(0,1);
    lcd.print(F("MTR OFF:"));
    if (inactiveCount == 0) lcd.print('-');
    else                    lcd.print(inactiveMotors[tick % inactiveCount]);
    lcd.print(F("   "));

    if (currentSettings.operationMode == 1 && (starterStage == 1 || starterStage == 2)) {
      uint16_t durSec = (starterStage == 1) ? currentSettings.preM3DelaySec : currentSettings.postM3DelaySec;
      uint16_t elSec  = (uint16_t)((millis() - starterStartMillis) / 1000UL);
      uint16_t remSec = (durSec > elSec) ? (durSec - elSec) : 0;
      lcd.setCursor(10, 1);
      lcd.print(starterStage == 1 ? F("PR:") : F("PT:"));
      printPaddedInt(remSec, 3);
    } else if (currentSettings.operationMode <= 1 && currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
      unsigned long totalSec = semiActive
                                 ? ((semiCountdownRemainingMs + 999UL) / 1000UL)
                                 : (unsigned long)currentSettings.semiCountdownSec;
      int m = (int)(totalSec / 60UL);
      int s = (int)(totalSec % 60UL);
      lcd.setCursor(11, 1);
      printTwoDigits(m);
      lcd.print(':');
      printTwoDigits(s);
    } else if (currentMode == MODE_WLC && (currentSettings.wlcActiveSubMode == 1 || currentSettings.wlcActiveSubMode == 2)) {
      int pct = readCurrentUltraPercent();
      lcd.setCursor(12, 1);
      printPaddedInt(pct, 3);
      lcd.print('%');
    } else if (currentMode == MODE_CYCLIC || currentMode == MODE_SEQUENTIAL) {
      unsigned long remainingMs = 0;
      bool showTimer = false;

      if (currentMode == MODE_CYCLIC) {
        int mIdx = 0;
        if (activeCount > 0) {
          mIdx = activeMotors[(millis() / 1000) % activeCount] - 1;
        } else if (inactiveCount > 0) {
          mIdx = inactiveMotors[(millis() / 1000) % inactiveCount] - 1;
        }
        if (mIdx >= 0 && mIdx < 3) {
          bool motorOn = (currentCycleState.cyclicStep[mIdx] == 1);
          unsigned long interval = motorOn ? currentSettings.cyclicOnTimes[mIdx] : currentSettings.cyclicOffTimes[mIdx];
          if (interval >= currentCycleState.cyclicAccumulatedMs[mIdx]) {
            remainingMs = interval - currentCycleState.cyclicAccumulatedMs[mIdx];
            showTimer = true;
          }
        }
      } else if (currentMode == MODE_SEQUENTIAL) {
        byte seqIndex = currentCycleState.step;
        if (seqIndex <= 2) {
          unsigned long interval = currentSettings.seqDurations[seqIndex];
          if (interval >= currentCycleState.accumulatedMs) {
            remainingMs = interval - currentCycleState.accumulatedMs;
            showTimer = true;
          }
        }
      }

      if (showTimer) {
        unsigned long totalSec = remainingMs / 1000;
        int m = (totalSec % 3600) / 60;
        int s = totalSec % 60;
        lcd.setCursor(11, 1);
        printTwoDigits(m);
        lcd.print(':');
        printTwoDigits(s);
      }
    }
  }
}

// ======================== SETUP ========================
int calculateWaterLevelPercent(float curD, float level1, float level2) {
  if (curD <= 0.0f) return 0;
  float dEmpty = (level1 > level2) ? level1 : level2;
  float dFull  = (level1 > level2) ? level2 : level1;
  float totalSpan = dEmpty - dFull;
  if (totalSpan <= 0.01f) return 0;
  float percent = ((dEmpty - curD) / totalSpan) * 100.0f;
  if (percent < 0.0f) percent = 0.0f;
  if (percent > 100.0f) percent = 100.0f;
  return (int)(percent + 0.5f);
}

float readUltrasonic1WireIn(int trigPin, int echoPin) {
  pinMode(trigPin, OUTPUT);
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  pinMode(echoPin, INPUT);
  long duration = pulseIn(echoPin, HIGH, 15000); // 15ms timeout (>2.5m range)
  if (duration < 100 || duration == 0) return -1.0; // Timeout / <100us glitch guard
  float distCm = (duration * 0.0343f) / 2.0f;
  return distCm / 2.54f; // distance in inches
}

float getUltrasonicDistance() {
  return readUltrasonic1WireIn(PIN_US_TRIG, PIN_US_ECHO);
}

bool hasValidRouterCreds() {
  return (strlen(activeWifiSsid) > 0 &&
          strcmp(activeWifiSsid, "YOUR_WIFI_SSID") != 0 &&
          strcmp(activeWifiSsid, "NONE") != 0);
}

void buildStage7ApIdentity() {
  uint8_t mac[6] = {0};
  WiFi.macAddress(mac);
  if (mac[4] == 0 && mac[5] == 0) {
    uint64_t efuse = ESP.getEfuseMac();
    mac[4] = (uint8_t)((efuse >> 32) & 0xFF);
    mac[5] = (uint8_t)((efuse >> 40) & 0xFF);
  }
  strlcpy(stage7ApSsid, "KVIP01_VARMA", sizeof(stage7ApSsid));
  snprintf(stage7PairingCode, sizeof(stage7PairingCode), "GSV-%02X%02X", mac[4], mac[5]);
}

void printLcdLine16(uint8_t row, const char* text) {
  char buf[17];
  size_t i = 0;
  for (; i < 16 && text && text[i] != '\0'; i++) {
    buf[i] = text[i];
  }
  for (; i < 16; i++) {
    buf[i] = ' ';
  }
  buf[16] = '\0';
  lcd.setCursor(0, row);
  lcd.print(buf);
}

void startStage7SoftAp() {
  WiFi.setSleep(false);
  if (WiFi.getMode() != WIFI_AP && WiFi.getMode() != WIFI_AP_STA) {
    WiFi.mode(WIFI_AP);
  }
  bool ok = WiFi.softAP(stage7ApSsid);
  stage7ApActive = true;
  Serial.printf("[MotorOps WiFi] SoftAP ok=%d ssid=%s ip=%s mode=%d (Open)\n",
                ok ? 1 : 0,
                stage7ApSsid,
                WiFi.softAPIP().toString().c_str(),
                (int)WiFi.getMode());
}

void stopStage7SoftAp() {
  if (!stage7ApActive && WiFi.getMode() == WIFI_STA) return;
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  stage7ApActive = false;
  Serial.printf("[MotorOps WiFi] Connected to \"%s\" -> SoftAP off (mode=%d)\n",
                WiFi.SSID().c_str(),
                (int)WiFi.getMode());
}

void saveRouterCredsToPrefs(const char* newSsid, const char* newPass, const char* newUrl, const char* newSysId) {
  if (netPrefs.begin("motorops-net", false)) {
    if (newSsid && strlen(newSsid) > 0) {
      netPrefs.putString("ssid", newSsid);
      strlcpy(activeWifiSsid, newSsid, sizeof(activeWifiSsid));
    }
    if (newPass != nullptr) {
      netPrefs.putString("pass", newPass);
      strlcpy(activeWifiPass, newPass, sizeof(activeWifiPass));
    }
    if (newUrl && strlen(newUrl) > 0) {
      String normUrl(newUrl);
      normUrl.trim();
      while (normUrl.endsWith("/")) normUrl.remove(normUrl.length() - 1);
      if (!normUrl.endsWith("/api/hardware/telemetry")) {
        normUrl += "/api/hardware/telemetry";
      }
      netPrefs.putString("url", normUrl);
      strlcpy(activeBackendUrl, normUrl.c_str(), sizeof(activeBackendUrl));
    }
    if (newSysId && strlen(newSysId) > 0) {
      netPrefs.putString("sys", newSysId);
      strlcpy(activeSystemId, newSysId, sizeof(activeSystemId));
    }
    netPrefs.end();
  }
}

void saveOtaAndBackendConfig(const char* newOtaUrl, bool hasAutoFlag, bool autoEn, const char* newBackendUrl) {
  if (netPrefs.begin("motorops-net", false)) {
    if (newOtaUrl && strlen(newOtaUrl) > 0) {
      netPrefs.putString("ota_url", newOtaUrl);
      strlcpy(activeOtaManifestUrl, newOtaUrl, sizeof(activeOtaManifestUrl));
    }
    if (hasAutoFlag) {
      netPrefs.putBool("ota_auto", autoEn);
      otaAutoEnabled = autoEn;
    }
    if (newBackendUrl && strlen(newBackendUrl) > 0) {
      String normUrl(newBackendUrl);
      normUrl.trim();
      while (normUrl.endsWith("/")) normUrl.remove(normUrl.length() - 1);
      if (!normUrl.endsWith("/api/hardware/telemetry")) {
        normUrl += "/api/hardware/telemetry";
      }
      netPrefs.putString("url", normUrl);
      strlcpy(activeBackendUrl, normUrl.c_str(), sizeof(activeBackendUrl));
    }
    netPrefs.end();
  }
}

String getBackendOriginUrl() {
  String u(activeBackendUrl);
  int idx = u.indexOf("/api/hardware/telemetry");
  if (idx > 0) return u.substring(0, idx);
  while (u.endsWith("/")) u.remove(u.length() - 1);
  return u;
}

int compareSemver(const char* remoteVer, const char* localVer) {
  auto parseParts = [](const char* s, int out[3]) {
    out[0] = 0; out[1] = 0; out[2] = 0;
    if (!s) return;
    while (*s == 'v' || *s == 'V' || *s == ' ') s++;
    int idx = 0;
    while (*s && idx < 3) {
      if (*s >= '0' && *s <= '9') {
        out[idx] = out[idx] * 10 + (*s - '0');
      } else if (*s == '.') {
        idx++;
      } else {
        break;
      }
      s++;
    }
  };
  int r[3], l[3];
  parseParts(remoteVer, r);
  parseParts(localVer, l);
  for (int i = 0; i < 3; i++) {
    if (r[i] > l[i]) return 1;
    if (r[i] < l[i]) return -1;
  }
  return 0;
}

void reportOtaJobProgress(const String& jobId, const char* status, int pct, const String& errMsg, const String& fwVer = "") {
  if (jobId.length() == 0 || WiFi.status() != WL_CONNECTED || strlen(activeBackendUrl) == 0) return;
  String origin = getBackendOriginUrl();
  if (origin.length() == 0) return;
  String endpoint = origin + "/api/ota/devices/" + String(activeDeviceId) + "/progress";
  // Declare clients before HTTPClient so HTTPClient::end()/~HTTPClient() never outlives them
  WiFiClientSecure secClient;
  WiFiClient plainClient;
  HTTPClient http;
  http.setTimeout(2500);
  JsonDocument doc;
  doc["jobId"] = jobId;
  doc["status"] = status;
  doc["progressPct"] = pct;
  if (errMsg.length() > 0) doc["errorMessage"] = errMsg;
  if (fwVer.length() > 0) doc["firmwareVersion"] = fwVer;
  String body;
  serializeJson(doc, body);
  bool begun = false;
  if (endpoint.startsWith("https://")) {
    secClient.setInsecure();
    begun = http.begin(secClient, endpoint);
  } else {
    begun = http.begin(plainClient, endpoint);
  }
  if (begun) {
    http.addHeader("Content-Type", "application/json");
    http.POST(body);
    http.end();
  }
}

bool performOtaBinaryUpdate(const String& binUrl, const String& targetVersion, const String& jobId) {
  if (WiFi.status() != WL_CONNECTED || binUrl.length() < 8) return false;
  Serial.printf("[MotorOps OTA] Starting download v%s from %s\n",
                targetVersion.length() ? targetVersion.c_str() : "?",
                binUrl.c_str());

  snprintf(lastOtaStatus, sizeof(lastOtaStatus), "DOWNLOADING %s", targetVersion.c_str());
  semiActive = false;
  wlcPumpState = false;
  starterStage = 0;
  setRelayPin(relay2, false);
  setRelayPin(relay3, false);
  setRelayPin(relay4, false);
  saveSettings();

  int lastShownPct = -1;
  String verTitle = targetVersion.length() ? ("OTA v" + targetVersion) : String("OTA UPDATING");
  printLcdLine16(0, verTitle.c_str());
  printLcdLine16(1, "[          ]  1%");

  reportOtaJobProgress(jobId, "DOWNLOADING", 1, "");

  httpUpdate.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);
  httpUpdate.rebootOnUpdate(false);
  httpUpdate.onProgress([&](int cur, int total) {
    if (total <= 0) return;
    int pct = constrain((int)(((int64_t)cur * 100LL) / (int64_t)total), 1, 100);
    if (pct == lastShownPct) return;
    if (lastShownPct < 0 || pct == 100 || (pct - lastShownPct) >= 2) {
      lastShownPct = pct;
      snprintf(lastOtaStatus, sizeof(lastOtaStatus), "FLASHING %d%%", pct);
      int filled = pct / 10;
      char bar[11];
      for (int i = 0; i < 10; i++) {
        bar[i] = (i < filled) ? '#' : ' ';
      }
      bar[10] = '\0';
      char line1[17];
      snprintf(line1, sizeof(line1), "[%s]%3d%%", bar, pct);
      printLcdLine16(1, line1);
    }
  });

  t_httpUpdate_return ret;
  if (binUrl.startsWith("https://")) {
    WiFiClientSecure client;
    client.setInsecure();
    ret = httpUpdate.update(client, binUrl);
  } else {
    WiFiClient client;
    ret = httpUpdate.update(client, binUrl);
  }
  httpUpdate.onProgress(nullptr);

  if (ret == HTTP_UPDATE_OK) {
    String verifiedVer = targetVersion.length() ? targetVersion : String(STAGE7_FW_VERSION);
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "VERIFIED v%s", verifiedVer.c_str());
    reportOtaJobProgress(jobId, "VERIFIED", 100, "", verifiedVer);
    printLcdLine16(0, "OTA OK! REBOOT  ");
    printLcdLine16(1, "[##########]100%");
    Serial.printf("[MotorOps OTA] Flash success (v%s), restarting...\n", verifiedVer.c_str());
    delay(1400);
    ESP.restart();
    return true;
  }

  String errStr = httpUpdate.getLastErrorString();
  int errCode = httpUpdate.getLastError();
  snprintf(lastOtaStatus, sizeof(lastOtaStatus), "ERR_%d:%s", errCode, errStr.c_str());
  Serial.printf("[MotorOps OTA] Failed (%d): %s\n", errCode, errStr.c_str());
  reportOtaJobProgress(jobId, "FAILED", 0, "OTA error " + String(errCode) + ": " + errStr);
  printLcdLine16(0, "OTA UPDATE FAIL");
  printLcdLine16(1, errStr.length() ? errStr.c_str() : ("ERR " + String(errCode)).c_str());
  delay(1500);
  forceIdleLcdSync = true;
  return false;
}

bool checkAndApplyOta(const String& overrideUrl = "", bool force = false, const String& jobId = "") {
  if (WiFi.status() != WL_CONNECTED) return false;
  String srcUrl = overrideUrl.length() > 0 ? overrideUrl : String(activeOtaManifestUrl);
  srcUrl.trim();
  if (srcUrl.length() == 0) return false;

  if (srcUrl.startsWith("/")) {
    srcUrl = getBackendOriginUrl() + srcUrl;
  }

  if (srcUrl.endsWith(".bin") || srcUrl.indexOf(".bin?") > 0 || srcUrl.indexOf("/api/ota/download/") > 0) {
    return performOtaBinaryUpdate(srcUrl, "", jobId);
  }

  Serial.printf("[MotorOps OTA] Checking manifest %s\n", srcUrl.c_str());
  snprintf(lastOtaStatus, sizeof(lastOtaStatus), "CHECKING");

  // Declare clients before HTTPClient so HTTPClient never holds a dangling client pointer on destruction
  WiFiClientSecure secClient;
  WiFiClient plainClient;
  HTTPClient http;
  http.setTimeout(5000);
  http.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);

  bool begun = false;
  if (srcUrl.startsWith("https://")) {
    secClient.setInsecure();
    begun = http.begin(secClient, srcUrl);
  } else {
    begun = http.begin(plainClient, srcUrl);
  }
  if (!begun) {
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "BEGIN_FAIL");
    return false;
  }
  http.addHeader("User-Agent", "MotorOps-ESP32-Stage7/1.0");
  http.addHeader("Accept", "application/json");
  int code = http.GET();
  if (code != 200) {
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "HTTP_%d", code);
    Serial.printf("[MotorOps OTA] Manifest HTTP %d\n", code);
    http.end();
    if (jobId.length() > 0) {
      reportOtaJobProgress(jobId, "FAILED", 0, "Manifest HTTP " + String(code));
    }
    return false;
  }

  String body = http.getString();
  http.end();
  if (body.startsWith("\xEF\xBB\xBF")) {
    body.remove(0, 3);
  }
  body.trim();

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, body);
  if (err) {
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "BAD_JSON");
    if (jobId.length() > 0) {
      reportOtaJobProgress(jobId, "FAILED", 0, "Invalid OTA manifest JSON");
    }
    return false;
  }

  String remoteVer = doc["version"].is<const char*>()
                       ? String(doc["version"].as<const char*>())
                       : (doc["tag_name"].is<const char*>() ? String(doc["tag_name"].as<const char*>()) : String(""));
  remoteVer.trim();
  if (remoteVer.startsWith("v") || remoteVer.startsWith("V")) {
    remoteVer = remoteVer.substring(1);
  }

  String binUrl = "";
  if (doc["binUrl"].is<const char*>()) binUrl = doc["binUrl"].as<const char*>();
  else if (doc["bin_url"].is<const char*>()) binUrl = doc["bin_url"].as<const char*>();
  else if (doc["downloadUrl"].is<const char*>()) binUrl = doc["downloadUrl"].as<const char*>();
  else if (doc["url"].is<const char*>()) binUrl = doc["url"].as<const char*>();
  else if (doc["assets"].is<JsonArray>()) {
    for (JsonObject asset : doc["assets"].as<JsonArray>()) {
      String aName = asset["name"] | "";
      String dlUrl = asset["browser_download_url"] | "";
      if (aName.endsWith(".bin") && dlUrl.length() > 0) {
        binUrl = dlUrl;
        break;
      }
    }
  }
  binUrl.trim();
  if (binUrl.length() == 0) {
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "NO_BIN_URL");
    if (jobId.length() > 0) {
      reportOtaJobProgress(jobId, "FAILED", 0, "Manifest has no .bin asset URL");
    }
    return false;
  }

  if (!force && remoteVer.length() > 0 && compareSemver(remoteVer.c_str(), STAGE7_FW_VERSION) <= 0) {
    snprintf(lastOtaStatus, sizeof(lastOtaStatus), "UP_TO_DATE v%s", STAGE7_FW_VERSION);
    Serial.printf("[MotorOps OTA] Up to date (current=%s, remote=%s)\n", STAGE7_FW_VERSION, remoteVer.c_str());
    if (jobId.length() > 0) {
      reportOtaJobProgress(jobId, "VERIFIED", 100, "", STAGE7_FW_VERSION);
    }
    return false;
  }

  return performOtaBinaryUpdate(binUrl, remoteVer, jobId);
}

void maintainStage7OtaPolicy() {
  if (!otaAutoEnabled || WiFi.status() != WL_CONNECTED) return;
  if (menuState != IDLE_DISPLAY) return;
  unsigned long nowMs = millis();
  if (bootWifiOnlineMs == 0) {
    bootWifiOnlineMs = nowMs;
    return;
  }
  if ((nowMs - bootWifiOnlineMs) < OTA_BOOT_DELAY_MS) return;
  if (lastOtaCheckMs == 0 || (nowMs - lastOtaCheckMs) >= OTA_POLL_INTERVAL_MS) {
    lastOtaCheckMs = nowMs;
    (void)checkAndApplyOta("", false, "");
  }
}

void registerStage7WifiRoutes() {
  if (stage7WebStarted) return;

  wifiProvisionServer.on("/info", HTTP_GET, []() {
    String macStr = WiFi.macAddress();
    String curSsid = (WiFi.status() == WL_CONNECTED) ? WiFi.SSID() : String("");
    String info = "{";
    info += "\"brand\":\"KVIP01_VARMA\",";
    info += "\"deviceId\":\"" + String(activeDeviceId) + "\",";
    info += "\"deviceName\":\"KVIP01_VARMA\",";
    info += "\"pairingCode\":\"" + String(stage7PairingCode) + "\",";
    info += "\"systemId\":\"" + String(activeSystemId) + "\",";
    info += "\"boardType\":\"ESP32\",";
    info += "\"firmwareVersion\":\"" + String(STAGE7_FW_VERSION) + "\",";
    info += "\"macAddress\":\"" + macStr + "\",";
    info += "\"apSsid\":\"" + String(stage7ApSsid) + "\",";
    info += "\"connectedSsid\":\"" + curSsid + "\",";
    info += "\"apIp\":\"" + WiFi.softAPIP().toString() + "\",";
    info += "\"staIp\":\"" + WiFi.localIP().toString() + "\",";
    info += "\"backendUrl\":\"" + String(activeBackendUrl) + "\",";
    info += "\"otaManifestUrl\":\"" + String(activeOtaManifestUrl) + "\",";
    info += "\"otaAutoEnabled\":" + String(otaAutoEnabled ? "true" : "false") + ",";
    info += "\"otaStatus\":\"" + String(lastOtaStatus) + "\",";
    info += "\"voltageV\":" + String(Voltage_V, 1) + ",";
    info += "\"smoothCurrentMa\":" + String(smoothCurrent_mA, 1) + ",";
    info += "\"currentA\":" + String(Current_A, 3) + ",";
    info += "\"rawIrmsMa\":" + String(ctLastRawIrms_mA, 2) + ",";
    info += "\"ctDcBiasMv\":" + String(ctDcBias_mV, 1) + ",";
    info += "\"ctVrmsMv\":" + String(ctLastVrms_mV, 2) + ",";
    info += "\"ctRawMin\":" + String(ctLastRawMin) + ",";
    info += "\"ctRawMax\":" + String(ctLastRawMax) + ",";
    info += "\"ctAttenDb\":" + String(ctActiveAttenDb) + ",";
    info += "\"ctFault\":" + String((int)ctSensorFault) + ",";
    info += "\"ctInrush\":" + String(ctInrushActive ? "true" : "false") + ",";
    info += "\"ctPeakInrushA\":" + String(ctPeakInrush_A, 2) + ",";
    info += "\"ical\":" + String(ICAL, 3);
    info += "}";
    wifiProvisionServer.send(200, "application/json", info);
  });

  wifiProvisionServer.on("/api/device", HTTP_GET, []() {
    String json = "{";
    json += "\"device_id\":\"" + String(activeDeviceId) + "\",";
    json += "\"device_name\":\"KVIP01_VARMA\",";
    json += "\"mac_address\":\"" + WiFi.macAddress() + "\",";
    json += "\"firmware_version\":\"" + String(STAGE7_FW_VERSION) + "\",";
    json += "\"wifi_ssid\":\"" + String((WiFi.status() == WL_CONNECTED) ? WiFi.SSID() : String(stage7ApSsid)) + "\",";
    json += "\"ota_manifest_url\":\"" + String(activeOtaManifestUrl) + "\",";
    json += "\"ota_auto_enabled\":" + String(otaAutoEnabled ? "true" : "false");
    json += "}";
    wifiProvisionServer.send(200, "application/json", json);
  });

  wifiProvisionServer.on("/ota", HTTP_GET, []() {
    String json = "{";
    json += "\"ok\":true,";
    json += "\"firmwareVersion\":\"" + String(STAGE7_FW_VERSION) + "\",";
    json += "\"otaManifestUrl\":\"" + String(activeOtaManifestUrl) + "\",";
    json += "\"otaAutoEnabled\":" + String(otaAutoEnabled ? "true" : "false") + ",";
    json += "\"otaStatus\":\"" + String(lastOtaStatus) + "\"";
    json += "}";
    wifiProvisionServer.send(200, "application/json", json);
  });

  wifiProvisionServer.on("/ota", HTTP_POST, []() {
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, wifiProvisionServer.arg("plain"));
    String reqUrl = "";
    bool force = false;
    if (!err) {
      const char* manifestUrl = doc["manifestUrl"].is<const char*>() ? doc["manifestUrl"].as<const char*>() : nullptr;
      const char* backendUrl  = doc["backendUrl"].is<const char*>() ? doc["backendUrl"].as<const char*>() : nullptr;
      bool hasAuto = doc["autoEnabled"].is<bool>();
      bool autoEn  = doc["autoEnabled"] | otaAutoEnabled;
      if (manifestUrl || hasAuto || backendUrl) {
        saveOtaAndBackendConfig(manifestUrl, hasAuto, autoEn, backendUrl);
      }
      if (doc["url"].is<const char*>()) reqUrl = doc["url"].as<const char*>();
      else if (manifestUrl) reqUrl = String(manifestUrl);
      force = doc["force"] | false;
    }
    wifiProvisionServer.send(200, "application/json", "{\"ok\":true,\"status\":\"CHECKING_OTA\"}");
    delay(120);
    (void)checkAndApplyOta(reqUrl, force, "");
  });

  auto handleSaveCreds = []() -> bool {
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, wifiProvisionServer.arg("plain"));
    if (err) {
      wifiProvisionServer.send(400, "application/json", "{\"ok\":false,\"error\":\"Invalid JSON\"}");
      return false;
    }
    const char* newSsid  = doc["ssid"] | "";
    const char* newPass  = doc["password"].is<const char*>()
                             ? doc["password"].as<const char*>()
                             : (doc["pass"].is<const char*>() ? doc["pass"].as<const char*>() : nullptr);
    const char* newUrl   = doc["serverUrl"].is<const char*>()
                             ? doc["serverUrl"].as<const char*>()
                             : (doc["url"].is<const char*>() ? doc["url"].as<const char*>() : nullptr);
    const char* newSysId = doc["systemId"] | "";
    if (strlen(newSsid) == 0) {
      wifiProvisionServer.send(400, "application/json", "{\"ok\":false,\"error\":\"Missing SSID\"}");
      return false;
    }
    saveRouterCredsToPrefs(newSsid, newPass, newUrl, newSysId);
    Serial.printf("[MotorOps WiFi] Saved router SSID=\"%s\"\n", activeWifiSsid);
    wifiProvisionServer.send(200, "application/json", "{\"ok\":true,\"message\":\"Router credentials saved\"}");
    return true;
  };

  wifiProvisionServer.on("/save_net", HTTP_POST, [handleSaveCreds]() {
    (void)handleSaveCreds();
  });
  wifiProvisionServer.on("/provision", HTTP_POST, [handleSaveCreds]() {
    if (handleSaveCreds()) {
      delay(350);
      ESP.restart();
    }
  });

  auto handleReboot = []() {
    printLcdLine16(0, "SOFTWARE RESTART");
    printLcdLine16(1, activeWifiSsid[0] ? activeWifiSsid : stage7ApSsid);
    wifiProvisionServer.send(200, "application/json", "{\"ok\":true,\"rebooting\":true}");
    delay(350);
    ESP.restart();
  };
  wifiProvisionServer.on("/reboot", HTTP_POST, handleReboot);
  wifiProvisionServer.on("/reboot", HTTP_GET, handleReboot);

  auto handleForgetWifi = []() {
    buildStage7ApIdentity();
    String json = "{\"ok\":true,\"rebooting\":true,\"apSsid\":\"" + String(stage7ApSsid) + "\"}";
    wifiProvisionServer.send(200, "application/json", json);
    delay(250);
    forgetRouterWifiOnly(true);
  };
  wifiProvisionServer.on("/forget_wifi", HTTP_POST, handleForgetWifi);
  wifiProvisionServer.on("/forget_wifi", HTTP_GET, handleForgetWifi);

  wifiProvisionServer.begin();
  stage7WebStarted = true;
}

void initStage7WifiWithBootDisplay() {
  WiFi.mode(WIFI_STA);
  buildStage7ApIdentity();
  WiFi.setSleep(false);

  {
    String urlCheck(activeBackendUrl);
    urlCheck.trim();
    if (urlCheck.length() == 0 || urlCheck.startsWith("http://192.168.1.100") ||
        urlCheck.startsWith("http://localhost") || urlCheck.startsWith("http://127.0.0.1")) {
      strlcpy(activeBackendUrl, BACKEND_URL, sizeof(activeBackendUrl));
    } else {
      while (urlCheck.endsWith("/")) urlCheck.remove(urlCheck.length() - 1);
      if (!urlCheck.endsWith("/api/hardware/telemetry")) {
        urlCheck += "/api/hardware/telemetry";
      }
      strlcpy(activeBackendUrl, urlCheck.c_str(), sizeof(activeBackendUrl));
    }
  }

  if (hasValidRouterCreds()) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(activeWifiSsid, activeWifiPass);
    Serial.printf("[WiFi] Connecting to \"%s\"", activeWifiSsid);

    const char* dots[3] = { "WiFi Connecting.", "WiFi Connect..", "WiFi Connect..." };
    for (int step = 0; step < 24; step++) {
      printLcdLine16(0, dots[step % 3]);
      printLcdLine16(1, activeWifiSsid);
      if (WiFi.status() == WL_CONNECTED) break;
      Serial.print('.');
      delay(500);
    }
    Serial.println();

    if (WiFi.status() == WL_CONNECTED) {
      stopStage7SoftAp();
      String ssidStr = WiFi.SSID();
      String ipStr   = WiFi.localIP().toString();
      Serial.printf("[WiFi] Connected! SSID=\"%s\" IP=%s RSSI=%lddBm (SoftAP OFF)\n",
                    ssidStr.c_str(), ipStr.c_str(), (long)WiFi.RSSI());
      printLcdLine16(0, "WiFi Connected:");
      printLcdLine16(1, ssidStr.c_str());
      delay(1600);
      printLcdLine16(0, ssidStr.c_str());
      printLcdLine16(1, ipStr.c_str());
      delay(1300);
    } else {
      WiFi.disconnect(false);
      WiFi.mode(WIFI_AP);
      startStage7SoftAp();
      Serial.printf("[WiFi] Router \"%s\" unreachable -> SoftAP active (%s)\n",
                    activeWifiSsid, stage7ApSsid);
      printLcdLine16(0, "No WiFi -> AP On");
      printLcdLine16(1, stage7ApSsid);
      delay(2000);
    }
  } else {
    WiFi.mode(WIFI_AP);
    startStage7SoftAp();
    printLcdLine16(0, "WiFi: AP Mode");
    printLcdLine16(1, stage7ApSsid);
    delay(2000);
  }

  lastWifiMaintainMs = millis();
  lastStaRetryMs = millis();
  registerStage7WifiRoutes();
}

void maintainStage7WifiPolicy() {
  if (stage7WebStarted) {
    wifiProvisionServer.handleClient();
  }
  unsigned long nowMs = millis();
  if (nowMs - lastWifiMaintainMs < 5000UL) return;
  lastWifiMaintainMs = nowMs;

  if (WiFi.status() == WL_CONNECTED) {
    if (stage7ApActive) {
      stopStage7SoftAp();
    }
    return;
  }

  if (!stage7ApActive) {
    WiFi.mode(WIFI_AP);
    startStage7SoftAp();
  }

  if (hasValidRouterCreds() && WiFi.softAPgetStationNum() == 0 && (nowMs - lastStaRetryMs >= 30000UL)) {
    lastStaRetryMs = nowMs;
    WiFi.mode(WIFI_AP_STA);
    WiFi.begin(activeWifiSsid, activeWifiPass);
  }
}

SemaphoreHandle_t httpSyncSem = NULL;
volatile bool httpSyncBusy = false;
volatile bool httpRespReady = false;
volatile int httpRespCode = 0;
volatile bool httpLastUsedRelay = false;
volatile bool vcsRelayFallbackActive = false;
volatile uint8_t localBackendFailCount = 0;
unsigned long lastLocalProbeAtMs = 0;
unsigned long lastRelayTelPostAtMs = 0;
char executedCloudCmdIds[16][40];
uint8_t executedCloudCmdHead = 0;
char httpReqUrl[160] = "";
char httpReqPayload[1280] = "";
char httpRespBody[8192] = "";
void httpSyncWorkerTask(void* param);

static bool hasExecutedCloudCmd(const char* cmdId) {
  if (!cmdId || !cmdId[0]) return true;
  for (uint8_t i = 0; i < 16; i++) {
    if (strcmp(executedCloudCmdIds[i], cmdId) == 0) return true;
  }
  return false;
}

static void markExecutedCloudCmd(const char* cmdId) {
  if (!cmdId || !cmdId[0]) return;
  strlcpy(executedCloudCmdIds[executedCloudCmdHead], cmdId, sizeof(executedCloudCmdIds[0]));
  executedCloudCmdHead = (uint8_t)((executedCloudCmdHead + 1) % 16);
}

void setup() {
#if defined(ESP8266) || defined(ESP32)
  EEPROM.begin(EEPROM_SIZE);
#endif

  // Note: Serial disabled so D0 (relay4 / M3 LED) operates as a true OUTPUT
  Serial.begin(115200);
  analogReadResolution(12);
  (void)analogRead(ctPin);
  analogSetPinAttenuation(ctPin, ADC_11db);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setClock(50000);
  Wire.setTimeOut(50);
  loadSettings();

  // Check DS3231 RTC before boot splash so __TIME__ sync is close to PC upload time
  Wire.beginTransmission(0x68);
  if (Wire.endTransmission() == 0) {
    rtcOk = true;
    byte statusReg = 0;
    Wire.beginTransmission(0x68);
    Wire.write(0x0F);
    Wire.endTransmission();
    Wire.requestFrom(0x68, 1);
    if (Wire.available()) statusReg = Wire.read();

    byte secReg = 0;
    Wire.beginTransmission(0x68);
    Wire.write(0x00);
    Wire.endTransmission();
    Wire.requestFrom(0x68, 1);
    if (Wire.available()) secReg = Wire.read();
    if (secReg & 0x80) {
      Wire.beginTransmission(0x68);
      Wire.write(0x00);
      Wire.write(secReg & 0x7F);
      Wire.endTransmission();
    }
    bool osf = ((statusReg & 0x80) != 0) || ((secReg & 0x80) != 0);
    uint32_t tag = getCompileRtcTag();
    if (osf || currentSettings.rtcSyncTag != tag) {
      setTimeToCompileTime();
      Wire.beginTransmission(0x68);
      Wire.write(0x0F);
      Wire.write(statusReg & 0x7F); // Clear Oscillator Stop Flag
      Wire.endTransmission();
      currentSettings.rtcSyncTag = tag;
      saveSettings();
    }
  } else {
    rtcOk = false;
    int ch, cm, cs;
    byte cd;
    getCompileTimeAndDay(ch, cm, cs, cd);
    initSoftClock(ch, cm, cs, cd);
  }

  lcd.begin(16,2);
  lcd.clear();
  lcd.setCursor(4,0); 
  lcd.print(F("V Varma"));

  static const char msg[] PROGMEM = "                Electrical Electronic Product                ";
  int msgLen = strlen_P(msg);
  for (int i = 0; i <= msgLen - 16; i++) {
    lcd.setCursor(0, 1);
    for (int j = 0; j < 16; j++) {
      lcd.print((char)pgm_read_byte(&msg[i + j]));
    }
    delay(300); // Slower delay to prevent blurring
  }

  // Flash the BOOTING screen
  lcd.clear();
  lcd.setCursor(4,0);
  lcd.print(F("BOOTING..."));
  lcd.setCursor(4,1);
  lcd.print(F("BOOTING..."));
  delay(2000);

  pinMode(btnMenu,   INPUT_PULLUP);
  pinMode(btnUp,     INPUT_PULLUP);
  pinMode(btnDown,   INPUT_PULLUP);
  pinMode(btnSelect, INPUT_PULLUP);
  pinMode(PIN_PROBE, INPUT); // External 10k pull-up to 3.3V required on GPIO34
  pinMode(PIN_FLOW, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, FALLING);
  lastFlowSampleMs = millis();
  loadNetConfig();
  initStage7WifiWithBootDisplay();

  pinMode(relay2, OUTPUT);
  pinMode(relay3, OUTPUT);
  pinMode(relay4, OUTPUT);
  setRelayPin(relay2, false);
  setRelayPin(relay3, false);
  setRelayPin(relay4, false);

  pinMode(PIN_US_TRIG, OUTPUT);
  pinMode(PIN_US_ECHO, INPUT);

  loadCycleState();
  lastCycleSaveMillis = millis();

  httpSyncSem = xSemaphoreCreateBinary();
  if (httpSyncSem != NULL) {
    xTaskCreatePinnedToCore(httpSyncWorkerTask, "httpSync", 12288, NULL, 1, NULL, 0);
  }

  lastInteraction = millis();
  displayIdle();
}

// ========================= LOOP ========================

unsigned long lastMotorOpsSyncMs = 0;
unsigned long motorOpsSyncIntervalMs = 1000UL;
uint32_t lastRemoteConfigVer = 0;
bool remoteFlowSelected = false;

void applyRemoteStage7Bundle(JsonObject bundle, bool applyPumpState) {
  if (bundle.isNull()) return;

  const char* opM = bundle["operationMode"] | "";
  if (strlen(opM) > 0) {
    currentSettings.operationMode =
      (strcmp(opM, "STARTER") == 0) ? 1 : (strcmp(opM, "DUAL") == 0 ? 2 : 0);
  }

  const char* nSub = bundle["normalSubMode"] | "";
  if (strcmp(nSub, "SEMI") == 0)             currentSettings.normalSubMode = NORMAL_SEMI;
  else if (strcmp(nSub, "FULLY") == 0)       currentSettings.normalSubMode = NORMAL_FULLY;
  else if (strcmp(nSub, "TIMER") == 0)       currentSettings.normalSubMode = NORMAL_TIMER;
  else if (strcmp(nSub, "TIMER_FULLY") == 0) currentSettings.normalSubMode = NORMAL_TIMER_FULLY;
  else if (strcmp(nSub, "SEMI_TIMER") == 0)  currentSettings.normalSubMode = NORMAL_SEMI_TIMER;

  const char* tMode = bundle["timingMode"] | "";
  if (strcmp(tMode, "CYCLIC") == 0)          { currentSettings.mode = MODE_CYCLIC;       currentMode = MODE_CYCLIC; }
  else if (strcmp(tMode, "SEQUENTIAL") == 0) { currentSettings.mode = MODE_SEQUENTIAL;   currentMode = MODE_SEQUENTIAL; }
  else if (strcmp(tMode, "SCHEDULE") == 0)   { currentSettings.mode = MODE_PROGRAMMABLE; currentMode = MODE_PROGRAMMABLE; }
  else if (strcmp(tMode, "WLC") == 0 || strcmp(tMode, "MANUAL") == 0) {
    currentSettings.mode = MODE_WLC;
    currentMode = MODE_WLC;
  }

  const char* wSub = bundle["wlcSubMode"] | "";
  const char* uMode = bundle["ultraMode"] | "";
  if (strcmp(wSub, "FLOAT") == 0) {
    remoteFlowSelected = false;
    currentSettings.wlcActiveSubMode = 0;
  } else if (strcmp(wSub, "FLOW") == 0) {
    remoteFlowSelected = true;
    currentSettings.wlcActiveSubMode = 1;
  } else if (strcmp(wSub, "ULTRASONIC") == 0) {
    remoteFlowSelected = false;
    currentSettings.wlcActiveSubMode = (strcmp(uMode, "DEPTH_PCT") == 0) ? 2 : 1;
  }

  if (bundle["semiCountdownSec"].is<int>())  currentSettings.semiCountdownSec  = (uint16_t)max(1, (int)bundle["semiCountdownSec"]);
  if (bundle["preM3DelaySec"].is<int>())     currentSettings.preM3DelaySec     = (uint16_t)max(0, (int)bundle["preM3DelaySec"]);
  if (bundle["postM3DelaySec"].is<int>())    currentSettings.postM3DelaySec    = (uint16_t)max(0, (int)bundle["postM3DelaySec"]);
  if (bundle["yieldingTimeMin"].is<int>())   currentSettings.yieldingTimeMin   = (uint16_t)max(0, (int)bundle["yieldingTimeMin"]);
  if (bundle["dryRunDelaySec"].is<int>())    currentSettings.dryRunDelaySec    = (uint16_t)max(0, (int)bundle["dryRunDelaySec"]);
  if (bundle["floatStartLevelM"].is<float>())  currentSettings.floatStartLevelM  = bundle["floatStartLevelM"];
  if (bundle["floatEndLevelM"].is<float>())    currentSettings.floatEndLevelM    = bundle["floatEndLevelM"];
  if (bundle["ultraStartLevelIn"].is<float>()) currentSettings.ultraStartLevelIn = bundle["ultraStartLevelIn"];
  if (bundle["ultraEndLevelIn"].is<float>())   currentSettings.ultraEndLevelIn   = bundle["ultraEndLevelIn"];
  if (bundle["ultraTankDepthIn"].is<float>())  currentSettings.ultraTankDepthIn  = bundle["ultraTankDepthIn"];
  if (bundle["ultraLowPct"].is<int>())       currentSettings.ultraLowPct       = (byte)constrain((int)bundle["ultraLowPct"], 1, 98);
  if (bundle["ultraHighPct"].is<int>())      currentSettings.ultraHighPct      = (byte)constrain((int)bundle["ultraHighPct"], 2, 99);

  JsonObject prot = bundle["protection"];
  if (!prot.isNull()) {
    if (prot["voltageUpper"].is<float>()) currentSettings.voltageUpper = prot["voltageUpper"];
    if (prot["voltageLower"].is<float>()) currentSettings.voltageLower = prot["voltageLower"];
    if (prot["currentUpper"].is<float>()) currentSettings.currentUpper = prot["currentUpper"];
    if (prot["currentLower"].is<float>()) currentSettings.currentLower = prot["currentLower"];
  }

  JsonArray wRel = bundle["wlcRelays"];
  if (wRel.size() == 3) {
    currentSettings.wlcRelay2 = wRel[0] | currentSettings.wlcRelay2;
    currentSettings.wlcRelay3 = wRel[1] | currentSettings.wlcRelay3;
    currentSettings.wlcRelay4 = wRel[2] | currentSettings.wlcRelay4;
  }
  JsonArray cycEn = bundle["cyclicEnabled"];
  JsonArray cycOn = bundle["cyclicOnTimesSec"];
  JsonArray cycOff = bundle["cyclicOffTimesSec"];
  if (cycEn.size() == 3) {
    for (int i = 0; i < 3; i++) currentSettings.cyclicEnabled[i] = cycEn[i] | currentSettings.cyclicEnabled[i];
  }
  if (cycOn.size() == 3) {
    for (int i = 0; i < 3; i++) currentSettings.cyclicOnTimes[i] = (unsigned long)max(1, (int)(cycOn[i] | 2)) * 1000UL;
  }
  if (cycOff.size() == 3) {
    for (int i = 0; i < 3; i++) currentSettings.cyclicOffTimes[i] = (unsigned long)max(1, (int)(cycOff[i] | 2)) * 1000UL;
  }
  JsonArray seqD = bundle["seqDurationsSec"];
  JsonArray seqO = bundle["seqMotorOrder"];
  if (seqD.size() == 3) {
    for (int i = 0; i < 3; i++) currentSettings.seqDurations[i] = (unsigned long)max(1, (int)(seqD[i] | 5)) * 1000UL;
  }
  if (seqO.size() == 3) {
    for (int i = 0; i < 3; i++) currentSettings.seqMotorOrder[i] = (byte)constrain((int)(seqO[i] | i), 0, 2);
  }

  if (applyPumpState && bundle["pumpEnabled"].is<bool>()) {
    bool wantRun = bundle["pumpEnabled"] | false;
    wlcPumpState = wantRun;
    if (currentSettings.normalSubMode == NORMAL_SEMI || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
      handleSemiManualControl(wantRun);
    }
  }
  saveSettings();
}

void triggerRemoteLcdFeedback(bool switchToStatusPage) {
  menuState = IDLE_DISPLAY;
  lastInteraction = millis();
  modeScreenHolding = true;
  modeScreenHoldStart = millis();
  autoAlternateScreens = true;
  lastScreenToggle = (uint16_t)millis();
  if (switchToStatusPage) {
    screenPage = 1;
  }
  forceIdleLcdSync = true;
  handleModes();
  renderIdleDisplay();
}

void sampleFlowTelemetry() {
  unsigned long nowMs = millis();
  if (nowMs - lastFlowSampleMs < 1000UL) return;
  unsigned long elMs = nowMs - lastFlowSampleMs;
  lastFlowSampleMs = nowMs;
  uint32_t pulses = 0;
  portENTER_CRITICAL(&flowMux);
  pulses = flowPulseWindow;
  flowPulseWindow = 0;
  portEXIT_CRITICAL(&flowMux);
  float hz = (pulses * 1000.0f) / (float)elMs;
  if (emergencyHalted) {
    lastFlowHz = 0;
    liveFlowLpm = 0.0f;
    return;
  }
  lastFlowHz = (uint32_t)(hz + 0.5f);
  liveFlowLpm = (pulses == 0) ? 0.0f : (hz / 7.5f);
  totalFlowLiters += (liveFlowLpm * (elMs / 60000.0f));
}

static void runVcsCloudRelayExchange() {
  int hwTelCount = 0;
  bool getOk = false;
  bool postOk = false;
  String ackIds[4];
  int ackCount = 0;
  JsonDocument outDoc;
  outDoc["ok"] = true;
  JsonArray pending = outDoc["pendingCommands"].to<JsonArray>();

  {
    WiFiClientSecure secClient;
    HTTPClient http;
    secClient.setInsecure();
    http.setConnectTimeout(2500);
    http.setTimeout(3500);
    if (http.begin(secClient, DEFAULT_VCS_RELAY_URL)) {
      int code = http.GET();
      if (code == 200) {
        getOk = true;
        String resp = http.getString();
        JsonDocument getDoc;
        if (deserializeJson(getDoc, resp) == DeserializationError::Ok) {
          JsonArray arr = getDoc["data"];
          for (JsonObject rec : arr) {
            const char* rkey = rec["recordKey"] | "";
            if (strncmp(rkey, "hw_tel_", 7) == 0) {
              hwTelCount++;
            } else if (strncmp(rkey, "hw_cmd_", 7) == 0) {
              const char* pj = rec["payloadJson"] | "";
              JsonDocument cmdDoc;
              if (deserializeJson(cmdDoc, pj) == DeserializationError::Ok) {
                const char* cid = cmdDoc["id"] | "";
                const char* targetSys = cmdDoc["systemId"] | "";
                bool matchesThisEsp =
                  (!targetSys[0]) ||
                  (strcmp(targetSys, activeSystemId) == 0) ||
                  (strcmp(targetSys, activeDeviceId) == 0);
                if (matchesThisEsp && !hasExecutedCloudCmd(cid)) {
                  markExecutedCloudCmd(cid);
                  pending.add(cmdDoc.as<JsonObjectConst>());
                  if (ackCount < 4) {
                    ackIds[ackCount++] = String(cid);
                  }
                }
              }
            }
          }
        }
      }
      http.end();
    }
  }

  for (int i = 0; i < ackCount; i++) {
    WiFiClientSecure ackClient;
    HTTPClient ackHttp;
    ackClient.setInsecure();
    ackHttp.setConnectTimeout(2000);
    ackHttp.setTimeout(3000);
    if (ackHttp.begin(ackClient, DEFAULT_VCS_RELAY_URL)) {
      ackHttp.addHeader("Content-Type", "application/json");
      JsonDocument ackDoc;
      ackDoc["recordKey"] = String("hw_ack_") + ackIds[i];
      JsonDocument ackInner;
      ackInner["id"] = ackIds[i];
      String ackInnerStr;
      serializeJson(ackInner, ackInnerStr);
      ackDoc["payloadJson"] = ackInnerStr;
      String ackBody;
      serializeJson(ackDoc, ackBody);
      (void)ackHttp.POST(ackBody);
      ackHttp.end();
    }
  }

  unsigned long nowMs = millis();
  bool shouldPostTel =
    (hwTelCount < 6 && (lastRelayTelPostAtMs == 0 || (nowMs - lastRelayTelPostAtMs) >= 3500UL)) ||
    (nowMs - lastRelayTelPostAtMs >= 20000UL);
  if (shouldPostTel) {
    WiFiClientSecure postClient;
    HTTPClient postHttp;
    postClient.setInsecure();
    postHttp.setConnectTimeout(2500);
    postHttp.setTimeout(3500);
    if (postHttp.begin(postClient, DEFAULT_VCS_RELAY_URL)) {
      postHttp.addHeader("Content-Type", "application/json");
      uint64_t chipMac = ESP.getEfuseMac();
      char recKey[40];
      snprintf(recKey, sizeof(recKey), "hw_tel_%04X_%lu", (unsigned)(chipMac & 0xFFFFULL), (unsigned long)nowMs);
      JsonDocument postDoc;
      postDoc["recordKey"] = recKey;
      postDoc["payloadJson"] = (const char*)httpReqPayload;
      String postBody;
      serializeJson(postDoc, postBody);
      int pCode = postHttp.POST(postBody);
      if (pCode >= 200 && pCode < 300) {
        postOk = true;
        lastRelayTelPostAtMs = nowMs;
      }
      postHttp.end();
    }
  }

  size_t written = serializeJson(outDoc, httpRespBody, sizeof(httpRespBody) - 1);
  httpRespBody[written] = '\0';
  httpRespCode = (getOk || postOk) ? 200 : -1;
}

void httpSyncWorkerTask(void* param) {
  (void)param;
  for (;;) {
    if (xSemaphoreTake(httpSyncSem, portMAX_DELAY) == pdTRUE) {
      if (httpLastUsedRelay) {
        runVcsCloudRelayExchange();
        httpRespReady = true;
        continue;
      }
      // Declare clients before HTTPClient so ~HTTPClient() always runs while plainClient/secClient are still alive
      WiFiClientSecure secClient;
      WiFiClient plainClient;
      HTTPClient http;
      http.setConnectTimeout(600);
      http.setTimeout(1500);
      bool begun = false;
      if (strncmp(httpReqUrl, "https://", 8) == 0) {
        secClient.setInsecure();
        begun = http.begin(secClient, httpReqUrl);
      } else {
        begun = http.begin(plainClient, httpReqUrl);
      }
      if (begun) {
        http.addHeader("Content-Type", "application/json");
        int code = http.POST(String(httpReqPayload));
        httpRespCode = code;
        if (code == 200) {
          String resp = http.getString();
          size_t copyLen = (resp.length() < sizeof(httpRespBody) - 1) ? resp.length() : (sizeof(httpRespBody) - 1);
          memcpy(httpRespBody, resp.c_str(), copyLen);
          httpRespBody[copyLen] = '\0';
        } else {
          httpRespBody[0] = '\0';
        }
        http.end();
      } else {
        httpRespCode = -1;
        httpRespBody[0] = '\0';
      }
      httpRespReady = true;
    }
  }
}

void queueMotorOpsBackendSync() {
  if (httpSyncBusy || httpRespReady || httpSyncSem == NULL) return;
  if (WiFi.status() != WL_CONNECTED) {
    lastMotorOpsSyncMs = millis();
    return;
  }

  bool useRelay = false;
  if (strlen(activeBackendUrl) == 0) {
    useRelay = true;
  } else if (vcsRelayFallbackActive) {
    if (millis() - lastLocalProbeAtMs >= 30000UL) {
      useRelay = false;
      lastLocalProbeAtMs = millis();
    } else {
      useRelay = true;
    }
  }
  httpLastUsedRelay = useRelay;

  char l0[40], l1[40];
  auto escJson = [](const char* s, char* dst, size_t cap) {
    size_t j = 0;
    for (size_t i = 0; s[i] && j + 2 < cap; i++) {
      if (s[i] == '"' || s[i] == '\\') dst[j++] = '\\';
      dst[j++] = (s[i] >= 0x20 && s[i] <= 0x7E) ? s[i] : ' ';
    }
    dst[j] = '\0';
  };
  escJson(lcd.getLine(0), l0, sizeof(l0));
  escJson(lcd.getLine(1), l1, sizeof(l1));

  // Reuse recent ultrasonic reading; halt ultrasonic polling during Emergency Stop
  float curUltraIn = emergencyHalted ? 0.0f : lastUltraDistanceIn;
  if (!emergencyHalted && millis() - lastUltraPollAtMs >= 2000UL) {
    curUltraIn = getUltrasonicDistance();
    lastUltraDistanceIn = curUltraIn;
    lastUltraPollAtMs = millis();
  }
  float curUltraCm = (curUltraIn > 0.0f) ? (curUltraIn * 2.54f) : 0.0f;
  int curUltraPct  = (curUltraIn <= 0.0f)
                         ? 0
                         : ((currentSettings.wlcActiveSubMode == 2)
                                ? calculateWaterLevelPercent(curUltraIn, currentSettings.ultraTankDepthIn, 0.0f)
                                : calculateWaterLevelPercent(curUltraIn, currentSettings.ultraStartLevelIn, currentSettings.ultraEndLevelIn));

  strlcpy(httpReqUrl, httpLastUsedRelay ? DEFAULT_VCS_RELAY_URL : activeBackendUrl, sizeof(httpReqUrl));
  char otaUrlEsc[220];
  char otaStatusEsc[80];
  char wifiSsidEsc[80];
  char apSsidEsc[48];
  escJson(activeOtaManifestUrl, otaUrlEsc, sizeof(otaUrlEsc));
  escJson(lastOtaStatus, otaStatusEsc, sizeof(otaStatusEsc));
  escJson(WiFi.SSID().c_str(), wifiSsidEsc, sizeof(wifiSsidEsc));
  escJson(stage7ApSsid, apSsidEsc, sizeof(apSsidEsc));

  snprintf(
    httpReqPayload,
    sizeof(httpReqPayload),
    "{\"systemId\":\"%s\",\"deviceId\":\"%s\",\"deviceName\":\"%s\",\"apSsid\":\"%s\",\"boardType\":\"ESP32\","
    "\"firmwareVersion\":\"%s\",\"ipAddress\":\"%s\",\"macAddress\":\"%s\",\"wifiSsid\":\"%s\","
    "\"otaManifestUrl\":\"%s\",\"otaAutoEnabled\":%s,\"otaStatus\":\"%s\","
    "\"voltageV\":%.1f,\"currentA\":%.3f,\"powerW\":%.1f,"
    "\"destLevelPct\":%d,\"ultrasonicDistanceCm\":%.1f,\"rtcOk\":%s,"
    "\"wlcSubMode\":\"%s\",\"ultraMode\":\"%s\",\"operationMode\":\"%s\","
    "\"flowRateLpm\":%.2f,\"totalFlowLiters\":%.2f,\"flowPulses\":%lu,"
    "\"dualProbeOk\":%s,\"motor1On\":%s,\"motor2On\":%s,\"motor3On\":%s,"
    "\"motorRunning\":%s,\"lcdPage\":%u,\"lcdLine0\":\"%s\",\"lcdLine1\":\"%s\"}",
    activeSystemId,
    activeDeviceId,
    apSsidEsc,
    apSsidEsc,
    STAGE7_FW_VERSION,
    WiFi.localIP().toString().c_str(),
    WiFi.macAddress().c_str(),
    wifiSsidEsc,
    otaUrlEsc,
    otaAutoEnabled ? "true" : "false",
    otaStatusEsc,
    Voltage_V,
    Current_A,
    Power_W,
    curUltraPct,
    curUltraCm,
    rtcOk ? "true" : "false",
    remoteFlowSelected ? "FLOW" : ((currentSettings.wlcActiveSubMode == 0) ? "FLOAT" : "ULTRASONIC"),
    (currentSettings.wlcActiveSubMode == 2) ? "DEPTH_PCT" : "INCHES",
    (currentSettings.operationMode == 1) ? "STARTER" : (currentSettings.operationMode == 2 ? "DUAL" : "NORMAL"),
    liveFlowLpm,
    totalFlowLiters,
    (unsigned long)lastFlowHz,
    (digitalRead(PIN_PROBE) == LOW) ? "true" : "false",
    motor1On ? "true" : "false",
    motor2On ? "true" : "false",
    motor3On ? "true" : "false",
    (motor1On || motor2On || motor3On) ? "true" : "false",
    (unsigned)screenPage,
    l0,
    l1
  );

  lastMotorOpsSyncMs = millis();
  httpSyncBusy = true;
  xSemaphoreGive(httpSyncSem);
}

void processPendingHttpSyncResponse() {
  if (!httpRespReady) return;
  int code = httpRespCode;
  if (!httpLastUsedRelay) {
    if (code == 200) {
      localBackendFailCount = 0;
      vcsRelayFallbackActive = false;
      motorOpsSyncIntervalMs = 1000UL;
    } else if (code < 0) {
      if (localBackendFailCount < 250) localBackendFailCount++;
      if (localBackendFailCount >= 2) {
        if (!vcsRelayFallbackActive) {
          lastLocalProbeAtMs = millis();
        }
        vcsRelayFallbackActive = true;
        motorOpsSyncIntervalMs = 4000UL;
      } else {
        motorOpsSyncIntervalMs = 2000UL;
      }
    } else {
      motorOpsSyncIntervalMs = 4000UL;
    }
  } else {
    motorOpsSyncIntervalMs = 4000UL;
  }
  lastMotorOpsSyncMs = millis();

  static int lastSyncCode = 0;
  static bool lastSyncRelay = false;
  if (code != lastSyncCode || httpLastUsedRelay != lastSyncRelay) {
    lastSyncCode = code;
    lastSyncRelay = httpLastUsedRelay;
    Serial.printf("[MotorOps Sync] %s %s -> %d\n",
                  httpLastUsedRelay ? "RELAY" : "POST",
                  httpLastUsedRelay ? DEFAULT_VCS_RELAY_URL : activeBackendUrl,
                  code);
  }
  bool pendingOtaRun = false;
  bool pendingOtaForce = false;
  bool pendingForgetWifi = false;
  String pendingOtaUrl = "";
  String pendingOtaJobId = "";
  if (code == 200) {
    JsonDocument respDoc;
    if (deserializeJson(respDoc, (const char*)httpRespBody) == DeserializationError::Ok) {
      bool updatedFromWeb = false;
      bool keepCurrentPage = false;
      bool hasBanner = false;
      JsonObject bundle = respDoc["configBundle"];
      uint32_t remoteVer = bundle["configVersion"] | 0;
      JsonArray cmds = respDoc["pendingCommands"];

      for (JsonObject cmd : cmds) {
        const char* kind = cmd["kind"] | "";
        JsonObject pl = cmd["payload"];
        Serial.printf("[MotorOps Cmd] kind=%s\n", kind);

        if (strcmp(kind, "RESET_EMERGENCY") == 0) {
          emergencyHalted = false;
          autoAlternateScreens = true;
          forceIdleLcdSync = true;
          lcd.clear();
          printLcdLine16(0, "EMERGENCY CLEAR");
          printLcdLine16(1, "SYSTEM RESUMED  ");
          remoteBannerUntilMs = millis() + 900UL;
          hasBanner = true;
          updatedFromWeb = true;
        } else if (strcmp(kind, "EMERGENCY_SHUTDOWN") == 0) {
          emergencyHalted = true;
          semiActive = false;
          wlcPumpState = false;
          starterStage = 0;
          setRelayPin(relay2, false);
          setRelayPin(relay3, false);
          setRelayPin(relay4, false);
          menuState = IDLE_DISPLAY;
          autoAlternateScreens = false;
          modeScreenHolding = false;
          remoteBannerUntilMs = 0;
          saveSettings();
          lcd.clear();
          printLcdLine16(0, "EMERGENCY STOP!");
          char vBuf[17];
          snprintf(vBuf, sizeof(vBuf), "V:%3dV  HALTED  ", lcdShownVoltage);
          printLcdLine16(1, vBuf);
          hasBanner = true;
          updatedFromWeb = true;
        } else if (strcmp(kind, "OTA_CONFIG") == 0) {
          const char* mUrl = pl["otaManifestUrl"].is<const char*>() ? pl["otaManifestUrl"].as<const char*>() : nullptr;
          const char* bUrl = pl["backendUrl"].is<const char*>() ? pl["backendUrl"].as<const char*>() : nullptr;
          bool hasAuto = pl["otaAutoEnabled"].is<bool>();
          bool autoEn = pl["otaAutoEnabled"] | otaAutoEnabled;
          saveOtaAndBackendConfig(mUrl, hasAuto, autoEn, bUrl);
          if (pl["checkNow"] | false) {
            pendingOtaRun = true;
            pendingOtaForce = pl["force"] | false;
            pendingOtaUrl = mUrl ? String(mUrl) : "";
          }
          printLcdLine16(0, "OTA CONFIG SAVED");
          printLcdLine16(1, otaAutoEnabled ? "Auto GitHub: ON" : "Auto GitHub: OFF");
          remoteBannerUntilMs = millis() + 900UL;
          hasBanner = true;
          updatedFromWeb = true;
        } else if (strcmp(kind, "FORGET_WIFI") == 0) {
          pendingForgetWifi = true;
        } else if (strcmp(kind, "OTA_UPDATE") == 0) {
          pendingOtaRun = true;
          pendingOtaForce = pl["force"] | true;
          pendingOtaJobId = pl["jobId"].is<const char*>() ? String(pl["jobId"].as<const char*>()) : (cmd["id"].is<const char*>() ? String(cmd["id"].as<const char*>()) : String(""));
          if (pl["url"].is<const char*>()) pendingOtaUrl = pl["url"].as<const char*>();
          else if (pl["downloadUrl"].is<const char*>()) pendingOtaUrl = pl["downloadUrl"].as<const char*>();
          else if (pl["manifestUrl"].is<const char*>()) pendingOtaUrl = pl["manifestUrl"].as<const char*>();
          else if (pl["downloadPath"].is<const char*>()) pendingOtaUrl = pl["downloadPath"].as<const char*>();
        } else if (strcmp(kind, "PUMP") == 0) {
          bool run = (strcmp(pl["state"] | "", "RUNNING") == 0) || (pl["pumpEnabled"] | false);
          if (run) emergencyHalted = false;
          wlcPumpState = run;
          if (currentSettings.normalSubMode == NORMAL_SEMI || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
            handleSemiManualControl(run);
          } else {
            semiActive = run;
            setRelayPin(relay2, run && currentSettings.wlcRelay2);
            setRelayPin(relay3, run && currentSettings.wlcRelay3);
            setRelayPin(relay4, run && currentSettings.wlcRelay4);
          }
          updatedFromWeb = true;
        } else if (strcmp(kind, "MODE") == 0 || strcmp(kind, "AUTO_CONFIG") == 0 || strcmp(kind, "PROTECTION_CONFIG") == 0) {
          if (strcmp(kind, "MODE") == 0 && strcmp(pl["mode"] | "", "AUTO") == 0) {
            emergencyHalted = false;
          }
          applyRemoteStage7Bundle(bundle, false);
          updatedFromWeb = true;
        } else if (strcmp(kind, "SERVICE_CMD") == 0) {
          const char* sAct = pl["action"] | "";
          if (strcmp(sAct, "opMode") == 0) {
            emergencyHalted = false;
            const char* v = pl["value"] | "NORMAL";
            currentSettings.operationMode = (strcmp(v, "STARTER") == 0) ? 1 : (strcmp(v, "DUAL") == 0 ? 2 : 0);
            starterStage = 0;
            semiActive = false;
            saveSettings();
            updatedFromWeb = true;
          } else if (strcmp(sAct, "normalSub") == 0) {
            applyRemoteStage7Bundle(bundle, false);
            updatedFromWeb = true;
          } else if (strcmp(sAct, "timingMode") == 0 || strcmp(sAct, "wlcSub") == 0 ||
                     strcmp(sAct, "ultraMode") == 0 || strcmp(sAct, "displayUnit") == 0 ||
                     strcmp(sAct, "saveSettings") == 0) {
            applyRemoteStage7Bundle(bundle, false);
            updatedFromWeb = true;
          } else if (strcmp(sAct, "semiControl") == 0) {
            bool on = pl["value"] | false;
            if (on) emergencyHalted = false;
            wlcPumpState = on;
            if (currentSettings.normalSubMode == NORMAL_SEMI || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) {
              handleSemiManualControl(on);
            } else {
              semiActive = on;
              setRelayPin(relay2, on && currentSettings.wlcRelay2);
              setRelayPin(relay3, on && currentSettings.wlcRelay3);
              setRelayPin(relay4, on && currentSettings.wlcRelay4);
            }
            updatedFromWeb = true;
          } else if (strcmp(sAct, "triggerStarter") == 0) {
            emergencyHalted = false;
            currentSettings.operationMode = 1;
            currentSettings.normalSubMode = NORMAL_SEMI;
            starterStage = 0;
            semiActive = false;
            saveSettings();
            handleSemiManualControl(true);
            updatedFromWeb = true;
          } else if (strcmp(sAct, "toggleLcdPage") == 0) {
            screenPage ^= 1;
            keepCurrentPage = true;
            updatedFromWeb = true;
          } else if (strcmp(sAct, "resetFlow") == 0) {
            liveFlowLpm = 0.0f;
            totalFlowLiters = 0.0f;
            lastFlowHz = 0;
            printLcdLine16(0, "FLOW RESET OK");
            printLcdLine16(1, "0.00 L/m  0.0 L");
            remoteBannerUntilMs = millis() + 800UL;
            hasBanner = true;
            updatedFromWeb = true;
          } else if (strcmp(sAct, "syncRtc") == 0) {
            JsonObject subPl = pl["payload"];
            int h = subPl["hour"] | 12;
            int m = subPl["minute"] | 0;
            int d = subPl["dayOfWeek"] | 0;
            if (rtcOk) {
              setDS3231Time(0, (byte)constrain(m, 0, 59), (byte)constrain(h, 0, 23));
              setDS3231Day((byte)constrain(d, 0, 6));
            }
            initSoftClock(constrain(h, 0, 23), constrain(m, 0, 59), 0, (byte)constrain(d, 0, 6));
            keepCurrentPage = true;
            updatedFromWeb = true;
          } else if (strcmp(sAct, "factoryReset") == 0) {
            const char* scope = pl["payload"]["resetScope"] | (pl["value"] | "FULL_WIPE");
            if (strcmp(scope, "KEEP_EEPROM") == 0) {
              restoreRuntimeKeepEeprom();
            } else {
              restoreFactoryDefaults(true);
            }
            updatedFromWeb = true;
          }
        }
      }

      if (!updatedFromWeb && !bundle.isNull() && lastRemoteConfigVer != 0 && remoteVer != lastRemoteConfigVer) {
        applyRemoteStage7Bundle(bundle, true);
        updatedFromWeb = true;
      }
      if (remoteVer > 0) {
        lastRemoteConfigVer = remoteVer;
      }
      if (updatedFromWeb && !hasBanner) {
        triggerRemoteLcdFeedback(!keepCurrentPage);
      }
    }
  }
  httpRespReady = false;
  httpSyncBusy = false;
  if (pendingForgetWifi) {
    forgetRouterWifiOnly(true);
    return;
  }
  if (pendingOtaRun) {
    (void)checkAndApplyOta(pendingOtaUrl, pendingOtaForce, pendingOtaJobId);
  }
}

void loop() {
  if (emergencyHalted) {
    // Allow 2.5s hold of SELECT on panel to release Emergency Stop into safe standby
    static unsigned long eStopHoldStartMs = 0;
    if (digitalRead(btnSelect) == LOW) {
      if (eStopHoldStartMs == 0) eStopHoldStartMs = millis();
      else if (millis() - eStopHoldStartMs >= 2500UL) {
        emergencyHalted = false;
        eStopHoldStartMs = 0;
        forceIdleLcdSync = true;
        renderIdleDisplay();
      }
    } else {
      eStopHoldStartMs = 0;
    }
    // Emergency Stop halt: keep live voltage monitoring, LCD halted display, relay cutoff & cloud telemetry/OTA sync active
    sampleFlowTelemetry();
    updatePowerScreen();
    renderIdleDisplay();
    handleModes();
    maintainStage7WifiPolicy();
    processPendingHttpSyncResponse();
    if (!httpSyncBusy) {
      maintainStage7OtaPolicy();
    }
    if (millis() - lastMotorOpsSyncMs >= motorOpsSyncIntervalMs) {
      queueMotorOpsBackendSync();
    }
    return;
  }

  sampleFlowTelemetry();
  bool upLow    = (digitalRead(btnUp) == LOW);
  bool downLow  = (digitalRead(btnDown) == LOW);
  bool upHit    = buttonPressed(btnUp);
  bool downHit  = buttonPressed(btnDown);
  uint16_t now16 = (uint16_t)millis();

  static byte     pendingIdleBtn   = 0; // 0=none, 1=UP, 2=DOWN
  static uint16_t pendingIdleMs    = 0;
  static uint16_t idleComboSince   = 0;
  static bool     idleComboLatched = false;

  if (menuState == IDLE_DISPLAY) {
    if (upLow && downLow) {
      pendingIdleBtn = 0;
      if (idleComboSince == 0) idleComboSince = now16 ? now16 : 1;
      if (!idleComboLatched && (uint16_t)(now16 - idleComboSince) >= 35U) {
        idleComboLatched     = true;
        lastDebounceTime     = millis();
        lastInteraction      = lastDebounceTime;
        autoAlternateScreens = true;
        lastScreenToggle     = now16;
        screenPage          ^= 1;
        renderIdleDisplay();
      }
    } else {
      idleComboSince = 0;
      if (!upLow && !downLow) idleComboLatched = false;
      if (!idleComboLatched) {
        if (upHit)   { pendingIdleBtn = 1; pendingIdleMs = now16; }
        if (downHit) { pendingIdleBtn = 2; pendingIdleMs = now16; }
        if (pendingIdleBtn != 0 && (uint16_t)(now16 - pendingIdleMs) >= 80U) {
          byte b = pendingIdleBtn;
          pendingIdleBtn = 0;
          handleAdjustment(b == 1);
        }
      }
    }
  } else {
    pendingIdleBtn   = 0;
    idleComboSince   = 0;
    idleComboLatched = false;
    if (upHit)   handleAdjustment(true);
    if (downHit) handleAdjustment(false);
  }

  if (buttonPressed(btnMenu))   handleMenuButton();
  if (buttonPressed(btnSelect)) handleSelectButton();

  if (millis() - lastInteraction > idleTimeout && menuState != IDLE_DISPLAY) {
    displayIdle();
  }

  if (menuState == IDLE_DISPLAY && autoAlternateScreens && (uint16_t)(now16 - lastScreenToggle) >= 4000U) {
    lastScreenToggle = now16;
    screenPage      ^= 1;
    renderIdleDisplay();
  }

  if ((menuState == FACTORY_CONFIRM_1 || menuState == FACTORY_CONFIRM_2) &&
      (millis() - lastFactoryScrollMs >= 300UL)) {
    lastFactoryScrollMs = millis();
    factoryScrollPos = (factoryScrollPos >= 25) ? 0 : (factoryScrollPos + 1);
    renderFactoryConfirmPrompt();
  }

  // Update fast non-blocking voltage acquisition first so LCD reflects changes immediately
  updatePowerScreen();

  // Periodic idle screen refresh (500ms) for clock/timers/alternate page
  static uint16_t lastIdleRefresh = 0;
  if (menuState == IDLE_DISPLAY && (uint16_t)(now16 - lastIdleRefresh) >= 500U) {
    lastIdleRefresh = now16;
    renderIdleDisplay();
  }

  handleModes();
  maintainStage7WifiPolicy();
  processPendingHttpSyncResponse();
  if (!httpSyncBusy) {
    maintainStage7OtaPolicy();
  }
  if (millis() - lastMotorOpsSyncMs >= motorOpsSyncIntervalMs) {
    queueMotorOpsBackendSync();
  }
}