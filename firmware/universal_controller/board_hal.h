/*
 * MotorOps Universal Hardware Abstraction Layer (board_hal.h)
 * Supports: ESP32, ESP8266, Arduino UNO, Arduino Mega 2560, Arduino Nano
 */
#ifndef MOTOROPS_BOARD_HAL_H
#define MOTOROPS_BOARD_HAL_H

#include <Arduino.h>

#if defined(ESP32)
  #define HAL_BOARD_NAME "ESP32"
  #define HAL_HAS_NATIVE_WIFI 1
  #define HAL_HAS_NATIVE_OTA 1
  #define HAL_ADC_VREF 3.3f
  #define HAL_ADC_MAX 4095.0f
  #define HAL_DEFAULT_PIN_RELAY_1 26
  #define HAL_DEFAULT_PIN_US_TRIG 18
  #define HAL_DEFAULT_PIN_US_ECHO 19
  #define HAL_DEFAULT_PIN_VOLT    34
  #define HAL_DEFAULT_PIN_CURR    35
  #define HAL_DEFAULT_PIN_FLOAT   27
#elif defined(ESP8266)
  #define HAL_BOARD_NAME "ESP8266"
  #define HAL_HAS_NATIVE_WIFI 1
  #define HAL_HAS_NATIVE_OTA 1
  #define HAL_ADC_VREF 3.3f
  #define HAL_ADC_MAX 1023.0f
  #define HAL_DEFAULT_PIN_RELAY_1 14 // D5
  #define HAL_DEFAULT_PIN_US_TRIG 5  // D1
  #define HAL_DEFAULT_PIN_US_ECHO 4  // D2
  #define HAL_DEFAULT_PIN_VOLT    A0
  #define HAL_DEFAULT_PIN_CURR    A0
  #define HAL_DEFAULT_PIN_FLOAT   12 // D6
#elif defined(__AVR_ATmega2560__)
  #define HAL_BOARD_NAME "ARDUINO_MEGA"
  #define HAL_HAS_NATIVE_WIFI 0
  #define HAL_HAS_NATIVE_OTA 0
  #define HAL_ADC_VREF 5.0f
  #define HAL_ADC_MAX 1023.0f
  #define HAL_DEFAULT_PIN_RELAY_1 22
  #define HAL_DEFAULT_PIN_US_TRIG 24
  #define HAL_DEFAULT_PIN_US_ECHO 25
  #define HAL_DEFAULT_PIN_VOLT    A0
  #define HAL_DEFAULT_PIN_CURR    A1
  #define HAL_DEFAULT_PIN_FLOAT   26
#else
  #define HAL_BOARD_NAME "ARDUINO_UNO"
  #define HAL_HAS_NATIVE_WIFI 0
  #define HAL_HAS_NATIVE_OTA 0
  #define HAL_ADC_VREF 5.0f
  #define HAL_ADC_MAX 1023.0f
  #define HAL_DEFAULT_PIN_RELAY_1 7
  #define HAL_DEFAULT_PIN_US_TRIG 8
  #define HAL_DEFAULT_PIN_US_ECHO 9
  #define HAL_DEFAULT_PIN_VOLT    A0
  #define HAL_DEFAULT_PIN_CURR    A1
  #define HAL_DEFAULT_PIN_FLOAT   6
#endif

struct HalConfig {
  uint8_t relayPin = HAL_DEFAULT_PIN_RELAY_1;
  bool relayActiveLow = true;
  uint8_t trigPin = HAL_DEFAULT_PIN_US_TRIG;
  uint8_t echoPin = HAL_DEFAULT_PIN_US_ECHO;
  uint8_t voltPin = HAL_DEFAULT_PIN_VOLT;
  uint8_t currPin = HAL_DEFAULT_PIN_CURR;
  uint8_t floatPin = HAL_DEFAULT_PIN_FLOAT;
  float ultraStartM = 0.30f;
  float ultraEndM = 1.20f;
  float vLower = 180.0f;
  float vUpper = 250.0f;
  float iUpper = 15.0f;
};

inline void halInitPins(const HalConfig& h) {
  pinMode(h.relayPin, OUTPUT);
  digitalWrite(h.relayPin, h.relayActiveLow ? HIGH : LOW);
  pinMode(h.trigPin, OUTPUT);
  pinMode(h.echoPin, INPUT);
  pinMode(h.floatPin, INPUT_PULLUP);
}

inline void halSetRelay(const HalConfig& h, bool on) {
  if (h.relayActiveLow) {
    digitalWrite(h.relayPin, on ? LOW : HIGH);
  } else {
    digitalWrite(h.relayPin, on ? HIGH : LOW);
  }
}

inline float halReadUltrasonicMeters(const HalConfig& h) {
  digitalWrite(h.trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(h.trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(h.trigPin, LOW);
  unsigned long us = pulseIn(h.echoPin, HIGH, 25000UL);
  if (us == 0) return h.ultraEndM;
  return (us * 0.000343f) / 2.0f;
}

inline float halCalcTankPercent(float distM, float startM, float endM) {
  float span = (endM - startM) > 0.05f ? (endM - startM) : 0.05f;
  float pct = ((endM - distM) / span) * 100.0f;
  if (pct < 0.0f) return 0.0f;
  if (pct > 100.0f) return 100.0f;
  return pct;
}

#endif // MOTOROPS_BOARD_HAL_H
