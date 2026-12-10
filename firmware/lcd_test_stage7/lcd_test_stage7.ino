/*
 * MotorOps / V Varma — 16x2 I2C LCD Display Demo & Auto-Probe
 * Priority Stage 7 pins: SDA=GPIO 21, SCL=GPIO 22 (with auto-fallback scan if swapped/moved)
 */
#include <Wire.h>
#include <hd44780.h>
#include <hd44780ioClass/hd44780_I2Cexp.h>

struct PinPair {
  uint8_t sda;
  uint8_t scl;
};

static const PinPair CANDIDATES[] = {
  {21, 22}, {22, 21},
  {25, 26}, {26, 25},
  {4, 5},   {5, 4},
  {18, 19}, {19, 18},
  {32, 33}, {33, 32},
  {16, 17}, {17, 16}
};

hd44780_I2Cexp lcd;
int activeSda = 21;
int activeScl = 22;
int foundAddr = -1;
bool lcdReady = false;

int scanBus(uint8_t sda, uint8_t scl) {
  Wire.end();
  delay(10);
  Wire.begin(sda, scl);
  Wire.setClock(50000); // Slow clock works reliably even across 3.3V->5V LCD pull-ups
  Wire.setTimeOut(50);

  int lcdHit = -1;
  int count = 0;
  for (uint8_t addr = 0x08; addr <= 0x77; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      count++;
      Serial.printf("  [SDA=%u SCL=%u] I2C ACK at 0x%02X", sda, scl, addr);
      if (addr == 0x27 || addr == 0x3F || (addr >= 0x20 && addr <= 0x27) || (addr >= 0x38 && addr <= 0x3F)) {
        Serial.println(F("  <-- LCD Backpack"));
        if (lcdHit < 0) lcdHit = addr;
      } else if (addr == 0x68) {
        Serial.println(F("  (RTC DS1307/DS3231)"));
      } else {
        Serial.println();
      }
    }
  }
  return (count > 0 && lcdHit >= 0) ? lcdHit : -1;
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println(F("\n=== V VARMA 16x2 I2C LCD PROBE & DEMO ==="));

  for (size_t i = 0; i < sizeof(CANDIDATES) / sizeof(CANDIDATES[0]); i++) {
    int hit = scanBus(CANDIDATES[i].sda, CANDIDATES[i].scl);
    if (hit >= 0) {
      activeSda = CANDIDATES[i].sda;
      activeScl = CANDIDATES[i].scl;
      foundAddr = hit;
      break;
    }
  }

  if (foundAddr < 0) {
    // Re-bind default Stage 7 pins and try hd44780 auto-init anyway
    activeSda = 21;
    activeScl = 22;
    Wire.end();
    Wire.begin(activeSda, activeScl);
    Wire.setClock(50000);
    Serial.println(F("No LCD I2C ACK on scanned pin pairs; trying default SDA=21 SCL=22 anyway..."));
  }

  int status = lcd.begin(16, 2);
  if (status == 0) {
    lcdReady = true;
    lcd.backlight();
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("HELLO V VARMA!  ");
    lcd.setCursor(0, 1);
    char line1[17];
    snprintf(line1, sizeof(line1), "SDA%d SCL%d 0x%02X ", activeSda, activeScl, foundAddr > 0 ? foundAddr : 0x27);
    lcd.print(line1);
    Serial.printf("LCD INITIALIZED OK! SDA=%d SCL=%d Addr=0x%02X\n", activeSda, activeScl, foundAddr > 0 ? foundAddr : 0x27);
  } else {
    Serial.printf("lcd.begin FAILED status=%d (no I2C LCD responding; check 5V VCC, GND, SDA=21, SCL=22 & contrast knob)\n", status);
  }
}

void loop() {
  static unsigned long lastTick = 0;
  static uint8_t page = 0;
  if (millis() - lastTick >= 1500UL) {
    lastTick = millis();
    if (!lcdReady) {
      int hit = scanBus(21, 22);
      if (hit >= 0 && lcd.begin(16, 2) == 0) {
        lcdReady = true;
        foundAddr = hit;
        activeSda = 21;
        activeScl = 22;
        lcd.backlight();
        Serial.printf("LCD hot-detected on GPIO21/22 at 0x%02X!\n", hit);
      } else {
        Serial.println(F("Waiting for LCD on I2C (SDA=21, SCL=22)..."));
      }
      return;
    }

    page ^= 1;
    lcd.setCursor(0, 0);
    if (page == 0) {
      lcd.print("HELLO V VARMA!  ");
    } else {
      lcd.print("MOTOROPS READY! ");
    }
    lcd.setCursor(0, 1);
    char buf[17];
    snprintf(buf, sizeof(buf), "0x%02X %d/%d T:%lus  ", foundAddr > 0 ? foundAddr : 0x27, activeSda, activeScl, millis() / 1000UL);
    lcd.print(buf);
    Serial.printf("LCD LIVE: %s | %s\n", page == 0 ? "HELLO V VARMA!" : "MOTOROPS READY!", buf);
  }
}
