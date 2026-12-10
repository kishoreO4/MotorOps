/*
 * Stage 7 Standalone ESP32 Firmware (therealstage4.ino -> ESP32)
 * Contains only the converted Stage 7 controller (no Wi-Fi / MotorOps cloud sync):
 *   - 16x2 I2C LCD via hd44780_I2Cexp (SDA=GPIO 21, SCL=GPIO 22, 50 kHz)
 *   - HW-111 DS1307/DS3231 RTC (0x68), EEPROM + CycleState wear-leveling
 *   - Buttons (32/33/25/26), Relays (16/17/18), Ultra (27/14), Probe (34), Flow (19), ADC (36/39)
 */
#include <Wire.h>
#include <hd44780.h>
#include <hd44780ioClass/hd44780_I2Cexp.h>
#include <EmonLib.h>
#include <EEPROM.h>

// ======================= ESP32 I2C LCD (0x27) =============================
const uint8_t PIN_I2C_SDA = 21;
const uint8_t PIN_I2C_SCL = 22;

struct ProgramSlot;
struct Settings;
struct CycleState;

class Stage7LCD : public Print {
public:
  void begin(uint8_t cols, uint8_t rows) {
    if (!_inited) {
      int st = _lcd.begin(cols, rows);
      _lcd.backlight();
      _inited = true;
      Serial.printf("Stage7 LCD begin(hd44780_I2Cexp) status=%d\n", st);
    }
  }
  void clear() { _lcd.clear(); }
  void setCursor(uint8_t col, uint8_t row) { _lcd.setCursor(col, row); }
  size_t write(uint8_t ch) override { return _lcd.write(ch); }
private:
  hd44780_I2Cexp _lcd;
  bool _inited = false;
};

Stage7LCD lcd;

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

EnergyMonitor emon1;
double ICAL = 8.2; // Updated current calibration from calibration code.ino

double smoothCurrent_mA = 0.0;
const double EMA_ALPHA = 0.25;
const unsigned int RMS_SAMPLES = 1480;
const double NOISE_FLOOR_A = 0.01;

unsigned long lastUpdate = 0;
const unsigned long updateInterval = 400;

float  Voltage_V = 0.0;
double Current_A = 0.0;
double Power_W   = 0.0;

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
double readCurrent_mA() {
  double Irms_A = emon1.calcIrms(RMS_SAMPLES);
  if (Irms_A < NOISE_FLOOR_A) Irms_A = 0.0;
  return Irms_A * 1000.0;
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
  static const char p1[] PROGMEM = "Restore all settings to factory defaults?";
  static const char p2[] PROGMEM = "Are you sure? All settings will be reset.";
  const char* msg = (menuState == FACTORY_CONFIRM_1) ? p1 : p2;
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

  // If NO INPUT, TRIP, or DUAL Storage Tank LOW, force all 3 motors OFF
  if (systemState != SYS_NORMAL || (isDualOp && !storageWaterOk)) {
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

  // Poll US1 every 100ms for Tank FULL / LOW checks (used by WLC, CYCLIC full cutoff, SEMI, TIMER FULLY, SEMI TIMER)
  static unsigned long lastUs1PollMs = 0;
  static bool tankFullUS1 = false;
  static bool tankLowUS1  = false;
  if ((millis() - lastUs1PollMs >= 100UL) || ((semiActive || isStarterOp || isDualOp) && lastUs1PollMs == 0)) {
    lastUs1PollMs = millis();
    float distIn = getUltrasonicDistance();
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

void restoreFactoryDefaults() {
  resetDefaultsToEeprom(true);
  currentMode       = (OperationMode)currentSettings.mode;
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

  lcd.clear();
  lcd.setCursor(0,0); lcd.print(F("FACTORY DEFAULT"));
  lcd.setCursor(0,1); lcd.print(F("RESTORED"));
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
        factoryConfirmChoice = false; // Default to NO
        factoryScrollPos     = 0;
        lastFactoryScrollMs  = millis();
        menuState            = FACTORY_CONFIRM_1;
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

    case FACTORY_CONFIRM_1:
      if (factoryConfirmChoice) {
        factoryConfirmChoice = false; // Default to CANCEL
        factoryScrollPos     = 0;
        lastFactoryScrollMs  = millis();
        menuState            = FACTORY_CONFIRM_2;
        displaySubMenu();
      } else {
        menuState = MAIN_MENU;
        displaySubMenu();
      }
      break;

    case FACTORY_CONFIRM_2:
      if (factoryConfirmChoice) {
        restoreFactoryDefaults();
      } else {
        menuState = MAIN_MENU;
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

// ================= UPDATE POWER SCREEN ==================
void updatePowerScreen() {
  if (menuState != IDLE_DISPLAY) return;
  unsigned long nowMs = millis();

  // Non-blocking 50-sample AC voltage acquisition (same 2ms spacing, zero loop blocking)
  static long vSum = 0;
  static int vCount = 0;
  static unsigned long lastVSampleMs = 0;
  if (vCount < 50 && (nowMs - lastVSampleMs >= 2UL)) {
    lastVSampleMs = nowMs;
    vSum += analogRead(analogPin);
    vCount++;
  }

  if ((nowMs - lastUpdate < updateInterval) || (vCount < 50)) return;
  lastUpdate = nowMs;

  float adcValue = vSum / (float)vCount;
  vSum = 0;
  vCount = 0;

  float Vpin_mV_first = adcValue * (Vref_LOW / 4095.0) * 1000.0;
  float Vin_mV_first  = Vpin_mV_first * ((R1+R2)/R2);
  float Vout_first    = A_CAL * Vin_mV_first + B_CAL;
  float Vref_used     = (Vout_first > 100.0) ? Vref_HIGH : Vref_LOW;

  float Vpin_mV = adcValue * (Vref_used / 4095.0) * 1000.0;
  float Vin_mV  = Vpin_mV * ((R1+R2)/R2);
  Voltage_V     = A_CAL * Vin_mV + B_CAL;

  // Set voltage to 0 when raw reading is below 40V (no-input floor near B_CAL=38.10),
  // otherwise apply full-range linear calibration fitted across 100V-300V trials
  // (replaces the legacy >=200V piecewise block; RMSE = 1.56V across all 21 points).
  if (Voltage_V < 40.0f) {
    Voltage_V = 0.0f;
  } else {
    Voltage_V = 1.272955f * Voltage_V - 8.567045f;
    if (Voltage_V < 40.0f) {
      Voltage_V = 0.0f;
    }
  }

  double instant_mA = readCurrent_mA();
  smoothCurrent_mA = (EMA_ALPHA * instant_mA) + ((1.0-EMA_ALPHA)*smoothCurrent_mA);
  Current_A        = smoothCurrent_mA / 1000.0;
  Power_W          = Voltage_V * Current_A;

  // ------------------- SERIAL DEBUG -------------------
  // Serial.print(F("V=")); Serial.print(Voltage_V);
  // Serial.print(F("  I=")); Serial.print(Current_A);
  // Serial.print(F("  P=")); Serial.print(Power_W);
  int hh, mm;
  getSoftwareTime(hh, mm);
  // Serial.print(F("  Time="));
  // if (hh < 10) Serial.print('0');
  // Serial.print(hh);
  // Serial.print(':');
  // if (mm < 10) Serial.print('0');
  // Serial.print(mm);
  // Serial.print(F("  State="));
  // if (Voltage_V < 41.0) Serial.print(F("NO_INPUT"));
  // else if (systemState == SYS_TRIP) Serial.print(F("TRIP"));
  // else Serial.print(F("NORMAL"));
  // Serial.print(F("  M1=")); Serial.print(motor1On ? "ON" : "OFF");
  // Serial.print(F("  M2=")); Serial.print(motor2On ? "ON" : "OFF");
  // Serial.print(F("  M3=")); Serial.println(motor3On ? "ON" : "OFF");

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
    if (Current_A > currentSettings.currentUpper) iHigh = true;
    if (Current_A < currentSettings.currentLower && currentSettings.currentLower > 0.0) iLow = true;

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

  systemState = newState;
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

void printVoltCurrRow() {
  lcd.print(F("V:"));
  printPaddedInt((int)Voltage_V, 3);
  lcd.print(F(" A:"));
  if (Current_A < 10.0) lcd.print(' ');
  lcd.print(Current_A, 1);
  lcd.print(' ');
}

int readCurrentUltraPercent() {
  float curD = getUltrasonicDistance();
  if (curD <= 0.0f) return 0;
  if (currentSettings.wlcActiveSubMode == 2) {
    return calculateWaterLevelPercent(curD, currentSettings.ultraTankDepthIn, 0.0f);
  }
  return calculateWaterLevelPercent(curD, currentSettings.ultraStartLevelIn, currentSettings.ultraEndLevelIn);
}

void renderIdleDisplay() {
  if (menuState != IDLE_DISPLAY) return;

  if (modeScreenHolding && (millis() - modeScreenHoldStart >= 10000UL)) {
    modeScreenHolding = false;
  }
  bool showHoldNormal = modeScreenHolding;

  static byte lastDispKey = 255;
  static unsigned long lastLcdSyncMs = 0;
  byte dispKey = (!showHoldNormal && systemState == SYS_NO_INPUT) ? 0x30 :
                 (!showHoldNormal && systemState == SYS_TRIP && (millis() - tripStartMillis) < 5000UL) ? 0x40 :
                 (currentSettings.operationMode == 2 && screenPage == 1) ? (0x20 | (lastDualProbeWet ? 1 : 0)) :
                 (0x50 | screenPage);

  if (forceIdleLcdSync || dispKey != lastDispKey || (millis() - lastLcdSyncMs >= 5000UL)) {
    lcd.begin(16, 2); // Auto-recover 4-bit nibble sync on screen transitions / every 5s
    lcd.clear();
    forceIdleLcdSync = false;
    lastDispKey = dispKey;
    lastLcdSyncMs = millis();
  }

  if (currentSettings.operationMode == 2 && screenPage == 1) { // DUAL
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
    lcdPrintAt(0, 0, F("NO INPUT VOLTAGE"));
    lcdPrintAt(0, 1, F("    "));
    printTimeFull(4,1);
    lcd.print(F("   "));
    return;
  }

  // Case 2: SYS_TRIP (show trip reason)
  if (!showHoldNormal && systemState == SYS_TRIP && (millis() - tripStartMillis) < 5000UL) {
    lcd.setCursor(0,0);
    if (lastVHigh)      lcd.print(F("HIGH VOLTAGE    "));
    else if (lastVLow)  lcd.print(F("LOW VOLTAGE     "));
    else if (lastIHigh) lcd.print(F("HIGH CURRENT    "));
    else if (lastILow)  lcd.print(F("LOW CURRENT     "));
    else                lcd.print(F("SYSTEM TRIP     "));

    lcd.setCursor(0,1);
    printVoltCurrRow();
    lcd.print(F("TRP"));
    return;
  }

  // Case 3: SYS_NORMAL - 2 Alternating Display Pages (4s delay)
  if (screenPage == 0) {
    // Page 0: Main Electrical Readings (Voltage, Current, Mode, Power, Time HH:MM)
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
    printPaddedInt((int)Power_W, 4);

    lcd.print(F("     "));
    printTime24(11, 1);
  } else {
    // Page 1: Motor Statuses & Mode Name
    byte activeMotors[3], inactiveMotors[3];
    byte activeCount = 0, inactiveCount = 0;
    bool states[3] = {motor1On, motor2On, motor3On};
    for (byte i = 0; i < 3; i++) {
      if (states[i]) activeMotors[activeCount++] = i + 1;
      else           inactiveMotors[inactiveCount++] = i + 1;
    }

    unsigned long tick = millis() / 1000UL;
    lcd.setCursor(0,0);
    lcd.print(currentSettings.operationMode == 1 ? F("S-ON:") : F("MTR ON:"));
    if (activeCount == 0) lcd.print('-');
    else                  lcd.print(activeMotors[tick % activeCount]);
    lcd.print(F("      "));

    printModeBadge();

    if (currentSettings.operationMode <= 1 &&
        (currentSettings.normalSubMode == NORMAL_TIMER_FULLY || currentSettings.normalSubMode == NORMAL_SEMI_TIMER) &&
        (currentSettings.wlcActiveSubMode == 1 || currentSettings.wlcActiveSubMode == 2)) {
      int pct = readCurrentUltraPercent();
      lcd.setCursor(9, 0);
      if (pct >= 100) {
        lcd.print(F("100%"));
      } else {
        printPaddedInt(pct, 2);
        lcd.print(F("% "));
      }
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
  long duration = pulseIn(echoPin, HIGH, 30000); // 30ms timeout
  if (duration < 100 || duration == 0) return -1.0; // Timeout / <100us glitch guard
  float distCm = (duration * 0.0343f) / 2.0f;
  return distCm / 2.54f; // distance in inches
}

float getUltrasonicDistance() {
  return readUltrasonic1WireIn(PIN_US_TRIG, PIN_US_ECHO);
}

void setup() {
#if defined(ESP8266) || defined(ESP32)
  EEPROM.begin(EEPROM_SIZE);
#endif

  // Note: Serial disabled so D0 (relay4 / M3 LED) operates as a true OUTPUT
  Serial.begin(115200);
  analogReadResolution(12);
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


  pinMode(relay2, OUTPUT);
  pinMode(relay3, OUTPUT);
  pinMode(relay4, OUTPUT);
  setRelayPin(relay2, false);
  setRelayPin(relay3, false);
  setRelayPin(relay4, false);

  pinMode(PIN_US_TRIG, OUTPUT);
  pinMode(PIN_US_ECHO, INPUT);

  emon1.current(ctPin, ICAL);

  loadCycleState();
  lastCycleSaveMillis = millis();

  lastInteraction = millis();
  displayIdle();
}

// ========================= LOOP ========================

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
  lastFlowHz = (uint32_t)(hz + 0.5f);
  liveFlowLpm = (pulses == 0) ? 0.0f : (hz / 7.5f);
  totalFlowLiters += (liveFlowLpm * (elMs / 60000.0f));
}

void loop() {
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

  // Real-time live screen refresh for IDLE_DISPLAY (every 500ms)
  static uint16_t lastIdleRefresh = 0;
  if (menuState == IDLE_DISPLAY && (uint16_t)(now16 - lastIdleRefresh) >= 500U) {
    lastIdleRefresh = now16;
    renderIdleDisplay();
  }

  updatePowerScreen();
  handleModes();
}