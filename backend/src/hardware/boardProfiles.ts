import type { PinAssignment } from '../types.js';

export type SupportedBoardId =
  | 'ESP32'
  | 'ESP8266'
  | 'ARDUINO_UNO'
  | 'ARDUINO_MEGA'
  | 'ARDUINO_NANO'
  | 'CUSTOM_MCU';

export type TransportType = 'WIFI' | 'HTTP' | 'HTTPS' | 'MQTT' | 'SERIAL';

export interface BoardCapabilityProfile {
  boardId: SupportedBoardId;
  displayName: string;
  family: 'ESP' | 'AVR' | 'GENERIC';
  mcu: string;
  logicVoltageV: 3.3 | 5.0;
  adcResolutionBits: 10 | 12;
  transports: TransportType[];
  nativeWifi: boolean;
  nativeOtaSupported: boolean;
  requiresExternalModuleForOta: boolean;
  otaMethod: 'HTTP_UPDATE' | 'ARDUINO_OTA' | 'SERIAL_AVRDUDE_OR_EXTERNAL_WIFI';
  recommendedExternalBridge?: string;
  flashKb: number;
  ramKb: number;
  safeDigitalPins: string[];
  adcPins: string[];
  defaultPins: PinAssignment[];
}

export const BOARD_PROFILES: Record<SupportedBoardId, BoardCapabilityProfile> = {
  ESP32: {
    boardId: 'ESP32',
    displayName: 'ESP32 DevKit / WROOM-32',
    family: 'ESP',
    mcu: 'Xtensa Dual-Core LX6',
    logicVoltageV: 3.3,
    adcResolutionBits: 12,
    transports: ['WIFI', 'HTTP', 'HTTPS', 'MQTT', 'SERIAL'],
    nativeWifi: true,
    nativeOtaSupported: true,
    requiresExternalModuleForOta: false,
    otaMethod: 'HTTP_UPDATE',
    flashKb: 4096,
    ramKb: 520,
    safeDigitalPins: [
      'GPIO4', 'GPIO5', 'GPIO13', 'GPIO14', 'GPIO16', 'GPIO17',
      'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25',
      'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33',
    ],
    adcPins: ['GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    defaultPins: [
      { pin: 'GPIO26', role: 'MOTOR_1_RELAY', label: 'Primary Contactor (Active-LOW)', enabled: true, activeLow: true },
      { pin: 'GPIO18', role: 'ULTRASONIC_TRIG', label: 'Tank Sensor Trig', enabled: true, activeLow: false },
      { pin: 'GPIO19', role: 'ULTRASONIC_ECHO', label: 'Tank Sensor Echo', enabled: true, activeLow: false },
      { pin: 'GPIO34', role: 'VOLTAGE_SENSOR', label: 'AC Line Voltage ADC', enabled: true, activeLow: false },
      { pin: 'GPIO35', role: 'CURRENT_SENSOR', label: 'CT Motor Current ADC', enabled: true, activeLow: false },
    ],
  },
  ESP8266: {
    boardId: 'ESP8266',
    displayName: 'ESP8266 NodeMCU / Wemos D1 Mini',
    family: 'ESP',
    mcu: 'Tensilica L106 80/160MHz',
    logicVoltageV: 3.3,
    adcResolutionBits: 10,
    transports: ['WIFI', 'HTTP', 'HTTPS', 'MQTT', 'SERIAL'],
    nativeWifi: true,
    nativeOtaSupported: true,
    requiresExternalModuleForOta: false,
    otaMethod: 'HTTP_UPDATE',
    flashKb: 4096,
    ramKb: 80,
    safeDigitalPins: ['D1 (GPIO5)', 'D2 (GPIO4)', 'D5 (GPIO14)', 'D6 (GPIO12)', 'D7 (GPIO13)'],
    adcPins: ['A0'],
    defaultPins: [
      { pin: 'D5 (GPIO14)', role: 'MOTOR_1_RELAY', label: 'Motor Relay', enabled: true, activeLow: true },
      { pin: 'D6 (GPIO12)', role: 'VALVE_103_OUTLET', label: 'House Outlet Solenoid', enabled: true, activeLow: true },
      { pin: 'D1 (GPIO5)', role: 'ULTRASONIC_TRIG', label: 'Tank Trig', enabled: true, activeLow: false },
      { pin: 'D2 (GPIO4)', role: 'ULTRASONIC_ECHO', label: 'Tank Echo', enabled: true, activeLow: false },
      { pin: 'A0', role: 'VOLTAGE_SENSOR', label: 'Analog Voltage/Current', enabled: true, activeLow: false },
    ],
  },
  ARDUINO_UNO: {
    boardId: 'ARDUINO_UNO',
    displayName: 'Arduino UNO R3 (ATmega328P)',
    family: 'AVR',
    mcu: 'ATmega328P 16MHz',
    logicVoltageV: 5.0,
    adcResolutionBits: 10,
    transports: ['SERIAL', 'HTTP', 'MQTT'],
    nativeWifi: false,
    nativeOtaSupported: false,
    requiresExternalModuleForOta: true,
    otaMethod: 'SERIAL_AVRDUDE_OR_EXTERNAL_WIFI',
    recommendedExternalBridge: 'USB Serial Bridge to MotorOps Server, or ESP-01 (AT Firmware) on SoftwareSerial/UART',
    flashKb: 32,
    ramKb: 2,
    safeDigitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    defaultPins: [
      { pin: 'D7', role: 'MOTOR_1_RELAY', label: 'Pump Relay', enabled: true, activeLow: true },
      { pin: 'D8', role: 'ULTRASONIC_TRIG', label: 'Ultrasonic Trig', enabled: true, activeLow: false },
      { pin: 'D9', role: 'ULTRASONIC_ECHO', label: 'Ultrasonic Echo', enabled: true, activeLow: false },
      { pin: 'D2', role: 'FLOW_SENSOR', label: 'Hall Flow Sensor INT0', enabled: true, activeLow: false },
      { pin: 'A0', role: 'VOLTAGE_SENSOR', label: 'Line Voltage Sensor', enabled: true, activeLow: false },
      { pin: 'A1', role: 'CURRENT_SENSOR', label: 'Motor Current Sensor', enabled: true, activeLow: false },
    ],
  },
  ARDUINO_MEGA: {
    boardId: 'ARDUINO_MEGA',
    displayName: 'Arduino Mega 2560',
    family: 'AVR',
    mcu: 'ATmega2560 16MHz',
    logicVoltageV: 5.0,
    adcResolutionBits: 10,
    transports: ['SERIAL', 'HTTP', 'MQTT'],
    nativeWifi: false,
    nativeOtaSupported: false,
    requiresExternalModuleForOta: true,
    otaMethod: 'SERIAL_AVRDUDE_OR_EXTERNAL_WIFI',
    recommendedExternalBridge: 'USB Serial Bridge or ESP8266/ESP-01 on Hardware Serial1 (pins 18/19)',
    flashKb: 256,
    ramKb: 8,
    safeDigitalPins: [
      'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13',
      'D22', 'D23', 'D24', 'D25', 'D26', 'D27', 'D28', 'D29', 'D30', 'D31', 'D32',
    ],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    defaultPins: [
      { pin: 'D22', role: 'MOTOR_1_RELAY', label: 'Motor 1 Relay', enabled: true, activeLow: true },
      { pin: 'D23', role: 'MOTOR_2_RELAY', label: 'Motor 2 Relay', enabled: true, activeLow: true },
      { pin: 'D24', role: 'MOTOR_3_RELAY', label: 'Motor 3 Relay', enabled: true, activeLow: true },
      { pin: 'D26', role: 'VALVE_101_SUCTION', label: 'Suction Solenoid', enabled: true, activeLow: true },
      { pin: 'D27', role: 'VALVE_102_TRANSFER', label: 'Transfer Solenoid', enabled: true, activeLow: true },
      { pin: 'D28', role: 'VALVE_103_OUTLET', label: 'Outlet Solenoid', enabled: true, activeLow: true },
      { pin: 'A0', role: 'VOLTAGE_SENSOR', label: 'Line Voltage ADC', enabled: true, activeLow: false },
      { pin: 'A1', role: 'CURRENT_SENSOR', label: 'CT Current ADC', enabled: true, activeLow: false },
    ],
  },
  ARDUINO_NANO: {
    boardId: 'ARDUINO_NANO',
    displayName: 'Arduino Nano (ATmega328P)',
    family: 'AVR',
    mcu: 'ATmega328P 16MHz',
    logicVoltageV: 5.0,
    adcResolutionBits: 10,
    transports: ['SERIAL', 'HTTP', 'MQTT'],
    nativeWifi: false,
    nativeOtaSupported: false,
    requiresExternalModuleForOta: true,
    otaMethod: 'SERIAL_AVRDUDE_OR_EXTERNAL_WIFI',
    recommendedExternalBridge: 'USB Serial Bridge to Host or ESP-01 Wi-Fi Shield',
    flashKb: 32,
    ramKb: 2,
    safeDigitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    defaultPins: [
      { pin: 'D5', role: 'MOTOR_1_RELAY', label: 'Motor Relay', enabled: true, activeLow: true },
      { pin: 'D6', role: 'ULTRASONIC_TRIG', label: 'Tank Trig', enabled: true, activeLow: false },
      { pin: 'D7', role: 'ULTRASONIC_ECHO', label: 'Tank Echo', enabled: true, activeLow: false },
      { pin: 'A0', role: 'VOLTAGE_SENSOR', label: 'Line Voltage', enabled: true, activeLow: false },
      { pin: 'A1', role: 'CURRENT_SENSOR', label: 'Motor Current', enabled: true, activeLow: false },
    ],
  },
  CUSTOM_MCU: {
    boardId: 'CUSTOM_MCU',
    displayName: 'Generic Compatible Controller',
    family: 'GENERIC',
    mcu: 'Configurable MCU',
    logicVoltageV: 3.3,
    adcResolutionBits: 12,
    transports: ['HTTP', 'MQTT', 'SERIAL'],
    nativeWifi: false,
    nativeOtaSupported: false,
    requiresExternalModuleForOta: true,
    otaMethod: 'SERIAL_AVRDUDE_OR_EXTERNAL_WIFI',
    recommendedExternalBridge: 'Host Serial Bridge or External Wi-Fi/Ethernet Module',
    flashKb: 64,
    ramKb: 8,
    safeDigitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'],
    adcPins: ['A0', 'A1'],
    defaultPins: [
      { pin: 'D5', role: 'MOTOR_1_RELAY', label: 'Primary Relay', enabled: true, activeLow: true },
    ],
  },
};

export function resolveBoardProfile(rawBoardType?: string): BoardCapabilityProfile {
  const key = (rawBoardType ?? 'ESP32').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (key in BOARD_PROFILES) {
    return BOARD_PROFILES[key as SupportedBoardId];
  }
  if (key.includes('8266') || key.includes('NODEMCU')) return BOARD_PROFILES.ESP8266;
  if (key.includes('MEGA')) return BOARD_PROFILES.ARDUINO_MEGA;
  if (key.includes('NANO')) return BOARD_PROFILES.ARDUINO_NANO;
  if (key.includes('UNO')) return BOARD_PROFILES.ARDUINO_UNO;
  if (key.includes('ESP32')) return BOARD_PROFILES.ESP32;
  return BOARD_PROFILES.CUSTOM_MCU;
}

export function validateBoardPins(
  boardType: string,
  pinAssignments: PinAssignment[]
): { valid: boolean; warnings: string[]; profile: BoardCapabilityProfile } {
  const profile = resolveBoardProfile(boardType);
  const warnings: string[] = [];
  const seenPins = new Set<string>();

  for (const row of pinAssignments) {
    if (row.enabled === false) continue;
    const normalized = row.pin.trim().toUpperCase();
    if (!normalized) {
      warnings.push(`Empty pin provided for role ${row.role}.`);
      continue;
    }
    if (seenPins.has(normalized)) {
      warnings.push(`Duplicate active pin assignment on ${row.pin}.`);
    }
    seenPins.add(normalized);

    if (profile.boardId === 'ESP32' && /^(GPIO)?(1|3|6|7|8|9|10|11)\b/.test(normalized)) {
      warnings.push(`${row.pin} conflicts with ESP32 UART0/SPI Flash internal pins.`);
    }
  }

  return {
    valid: warnings.length === 0,
    warnings,
    profile,
  };
}
