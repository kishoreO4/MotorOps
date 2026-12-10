/*
 * MotorOps Universal Water Level Controller
 * Compatible with ESP32, ESP8266, Arduino UNO, Arduino Mega 2560, and Arduino Nano.
 *
 * - Wi-Fi + HTTP + Wireless OTA enabled automatically on ESP32 & ESP8266.
 * - USB Serial JSON protocol (115200 baud) enabled on all boards (plug-and-play with FastAPI SerialBridge).
 * - Preserves ultrasonic calibration, V/I safety protection trip, and WLC/Manual pump automation.
 */
#include "board_hal.h"

#if HAL_HAS_NATIVE_WIFI
  #if defined(ESP32)
    #include <WiFi.h>
    #include <HTTPClient.h>
    #include <HTTPUpdate.h>
  #elif defined(ESP8266)
    #include <ESP8266WiFi.h>
    #include <ESP8266HTTPClient.h>
    #include <ESP8266httpUpdate.h>
  #endif
#endif

const char* DEVICE_ID    = "MOPS-UNIV-01";
const char* SYSTEM_ID    = "BLK-CENTRAL";
const char* WIFI_SSID    = "YOUR_WIFI_SSID";
const char* WIFI_PASS    = "YOUR_WIFI_PASSWORD";
const char* SERVER_BASE  = "http://192.168.1.100:8000";

HalConfig hal;
bool pumpRequested = false;
bool motorRunning = false;
unsigned long lastSampleMs = 0;

void handleSerialCommand(String line) {
  line.trim();
  if (!line.startsWith("{")) return;
  if (line.indexOf("\"RUNNING\"") >= 0) {
    pumpRequested = true;
  } else if (line.indexOf("\"STOPPED\"") >= 0) {
    pumpRequested = false;
  }
}

void setup() {
  Serial.begin(115200);
  halInitPins(hal);

#if HAL_HAS_NATIVE_WIFI
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long startWait = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startWait < 10000) {
    delay(250);
  }
#endif
}

void loop() {
  while (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    handleSerialCommand(cmd);
  }

  unsigned long now = millis();
  if (now - lastSampleMs < 2000) return;
  lastSampleMs = now;

  float distM = halReadUltrasonicMeters(hal);
  float levelPct = halCalcTankPercent(distM, hal.ultraStartM, hal.ultraEndM);
#ifdef HAL_ESP8266_SINGLE_ADC
  // ESP8266 has a single ADC pin (A0); dedicate it to the CT Current Sensor unless an external ADC/mux is fitted.
  float currentA = (analogRead(hal.currPin) / HAL_ADC_MAX) * 15.0f;
  float voltageV = (hal.voltPin != hal.currPin) ? ((analogRead(hal.voltPin) / HAL_ADC_MAX) * 250.0f) : 230.0f;
#else
  float voltageV = (analogRead(hal.voltPin) / HAL_ADC_MAX) * 250.0f;
  float currentA = (analogRead(hal.currPin) / HAL_ADC_MAX) * 15.0f;
#endif

  bool protectionOk = (voltageV >= hal.vLower && voltageV <= hal.vUpper && currentA <= hal.iUpper);
  if (levelPct >= 85.0f) pumpRequested = false;
  else if (levelPct <= 35.0f) pumpRequested = true;

  motorRunning = pumpRequested && protectionOk;
  halSetRelay(hal, motorRunning);

  String payload = "{";
  payload += "\"device_id\":\"" + String(DEVICE_ID) + "\",";
  payload += "\"system_id\":\"" + String(SYSTEM_ID) + "\",";
  payload += "\"board_type\":\"" + String(HAL_BOARD_NAME) + "\",";
  payload += "\"supportsGpioIo\":true,";
  payload += "\"gpioProtocolVersion\":1,";
  payload += "\"voltage_v\":" + String(voltageV, 1) + ",";
  payload += "\"current_a\":" + String(currentA, 1) + ",";
  payload += "\"ultrasonic_distance_m\":" + String(distM, 2) + ",";
  payload += "\"dest_level_pct\":" + String(levelPct, 1) + ",";
  payload += "\"motor1_on\":" + String(motorRunning ? "true" : "false");
  payload += "}";

  // Always emit over USB Serial (used directly by UNO/Mega/Nano SerialBridge)
  Serial.println(payload);

#if HAL_HAS_NATIVE_WIFI
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    #if defined(ESP32)
      http.begin(String(SERVER_BASE) + "/api/hardware/telemetry");
    #else
      WiFiClient wifiClient;
      http.begin(wifiClient, String(SERVER_BASE) + "/api/hardware/telemetry");
    #endif
    http.addHeader("Content-Type", "application/json");
    int code = http.POST(payload);
    if (code == 200) {
      String resp = http.getString();
      if (resp.indexOf("\"OTA_UPDATE\"") >= 0) {
        int pathIdx = resp.indexOf("/api/ota/download/");
        if (pathIdx >= 0) {
          int endIdx = resp.indexOf("\"", pathIdx);
          String otaUrl = String(SERVER_BASE) + resp.substring(pathIdx, endIdx);
          #if defined(ESP32)
            httpUpdate.update(otaUrl);
          #elif defined(ESP8266)
            WiFiClient otaClient;
            ESPhttpUpdate.update(otaClient, otaUrl);
          #endif
        }
      }
    }
    http.end();
  }
#endif
}
