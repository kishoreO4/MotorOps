import type { EspPlcChannel, PinAssignment, PlcChannelDirection } from '../types.js';

export type SupportedBoardId =
  | 'ESP32'
  | 'ESP8266'
  | 'RP2040_W'
  | 'ARDUINO_UNO'
  | 'ARDUINO_MEGA'
  | 'ARDUINO_NANO'
  | 'CUSTOM_MCU';

export type TransportType = 'WIFI' | 'HTTP' | 'HTTPS' | 'MQTT' | 'SERIAL';

export interface BoardPinMetadata {
  pin: string;
  canonicalPin: string;
  supportsInput: boolean;
  supportsOutput: boolean;
  isAdc: boolean;
  isReserved: boolean;
  note?: string;
}

export interface BoardCapabilityProfile {
  boardId: SupportedBoardId;
  displayName: string;
  family: 'ESP' | 'RP2040' | 'AVR' | 'GENERIC';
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
  inputOnlyPins: string[];
  adcPins: string[];
  reservedPins: Array<{ pin: string; reason: string }>;
  defaultPins: PinAssignment[];
}

const ESP8266_D_TO_GPIO: Record<string, string> = {
  D0: 'GPIO16',
  D1: 'GPIO5',
  D2: 'GPIO4',
  D3: 'GPIO0',
  D4: 'GPIO2',
  D5: 'GPIO14',
  D6: 'GPIO12',
  D7: 'GPIO13',
  D8: 'GPIO15',
};

const INPUT_ROLES = new Set([
  'FLOAT_LOW',
  'FLOAT_HIGH',
  'FLOW_SENSOR',
  'ULTRASONIC_ECHO',
  'VOLTAGE_SENSOR',
  'CURRENT_SENSOR',
  'DRY_RUN_SWITCH',
  'STORAGE_PROBE',
  'BUTTON_INPUT',
  'CUSTOM_INPUT',
  'DIGITAL_INPUT',
]);

export function inferAssignmentDirection(
  row: Pick<PinAssignment, 'direction' | 'role'>
): PlcChannelDirection {
  if (row.direction === 'INPUT' || row.direction === 'OUTPUT') {
    return row.direction;
  }
  const normRole = (row.role ?? '').trim().toUpperCase();
  if (INPUT_ROLES.has(normRole) || normRole.includes('FLOAT') || normRole.includes('SENSOR')) {
    return 'INPUT';
  }
  return 'OUTPUT';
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
      'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15',
      'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23',
      'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33',
    ],
    inputOnlyPins: ['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    adcPins: ['GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    reservedPins: [
      { pin: 'GPIO1', reason: 'UART0 TX debug/flash console' },
      { pin: 'GPIO3', reason: 'UART0 RX debug/flash console' },
      { pin: 'GPIO6', reason: 'Internal SPI Flash CLK' },
      { pin: 'GPIO7', reason: 'Internal SPI Flash D0' },
      { pin: 'GPIO8', reason: 'Internal SPI Flash D1' },
      { pin: 'GPIO9', reason: 'Internal SPI Flash D2' },
      { pin: 'GPIO10', reason: 'Internal SPI Flash D3' },
      { pin: 'GPIO11', reason: 'Internal SPI Flash CMD' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'GPIO26', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Primary Contactor (Active-LOW)', enabled: true, activeLow: true },
      { tag: 'DO-07', pin: 'GPIO18', direction: 'OUTPUT', role: 'ULTRASONIC_TRIG', label: 'Tank Sensor Trig', enabled: true, activeLow: false },
      { tag: 'AI-01', pin: 'GPIO19', direction: 'INPUT', role: 'ULTRASONIC_ECHO', label: 'Tank Sensor Echo', enabled: true, activeLow: false },
      { tag: 'AI-02', pin: 'GPIO34', direction: 'INPUT', role: 'VOLTAGE_SENSOR', label: 'AC Line Voltage ADC', enabled: true, activeLow: false },
      { tag: 'AI-03', pin: 'GPIO35', direction: 'INPUT', role: 'CURRENT_SENSOR', label: 'CT Motor Current ADC', enabled: true, activeLow: false },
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
    safeDigitalPins: [
      'D0 (GPIO16)',
      'D1 (GPIO5)',
      'D2 (GPIO4)',
      'D4 (GPIO2)',
      'D5 (GPIO14)',
      'D6 (GPIO12)',
      'D7 (GPIO13)',
      'D8 (GPIO15)',
    ],
    inputOnlyPins: ['A0'],
    adcPins: ['A0'],
    reservedPins: [
      { pin: 'GPIO1', reason: 'UART0 TX console' },
      { pin: 'GPIO3', reason: 'UART0 RX console' },
      { pin: 'GPIO6', reason: 'Internal SPI Flash' },
      { pin: 'GPIO7', reason: 'Internal SPI Flash' },
      { pin: 'GPIO8', reason: 'Internal SPI Flash' },
      { pin: 'GPIO9', reason: 'Internal SPI Flash' },
      { pin: 'GPIO10', reason: 'Internal SPI Flash' },
      { pin: 'GPIO11', reason: 'Internal SPI Flash' },
    ],
    defaultPins: [
      { tag: 'I2C-SCL', pin: 'D1 (GPIO5)', direction: 'OUTPUT', role: 'DISPLAY_SCL', label: 'I2C Display SCL (Clock)', enabled: true, activeLow: false },
      { tag: 'I2C-SDA', pin: 'D2 (GPIO4)', direction: 'OUTPUT', role: 'DISPLAY_SDA', label: 'I2C Display SDA (Data)', enabled: true, activeLow: false },
      { tag: 'DO-01', pin: 'D5 (GPIO14)', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Motor Relay', enabled: true, activeLow: true },
      { tag: 'DO-06', pin: 'D0 (GPIO16)', direction: 'OUTPUT', role: 'VALVE_103_OUTLET', label: 'House Outlet Solenoid', enabled: true, activeLow: true },
      { tag: 'DO-07', pin: 'D6 (GPIO12)', direction: 'OUTPUT', role: 'ULTRASONIC_TRIG', label: 'Ultrasonic Trig (Digital Output)', enabled: true, activeLow: false },
      { tag: 'AI-01', pin: 'D7 (GPIO13)', direction: 'INPUT', role: 'ULTRASONIC_ECHO', label: 'Ultrasonic Echo (Digital Input)', enabled: true, activeLow: false },
      { tag: 'AI-02', pin: 'A0', direction: 'INPUT', role: 'CURRENT_SENSOR', label: 'CT Current Sensor (A0 Single ADC)', enabled: true, activeLow: false },
    ],
  },
  RP2040_W: {
    boardId: 'RP2040_W',
    displayName: 'Raspberry Pi Pico W (RP2040)',
    family: 'RP2040',
    mcu: 'Dual ARM Cortex-M0+ + CYW43439',
    logicVoltageV: 3.3,
    adcResolutionBits: 12,
    transports: ['WIFI', 'HTTP', 'MQTT', 'SERIAL'],
    nativeWifi: true,
    nativeOtaSupported: true,
    requiresExternalModuleForOta: false,
    otaMethod: 'HTTP_UPDATE',
    flashKb: 2048,
    ramKb: 264,
    safeDigitalPins: [
      'GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9',
      'GP10', 'GP11', 'GP12', 'GP13', 'GP14', 'GP15', 'GP16', 'GP17',
      'GP18', 'GP19', 'GP20', 'GP21', 'GP22', 'GP26', 'GP27', 'GP28',
    ],
    inputOnlyPins: [],
    adcPins: ['GP26', 'GP27', 'GP28'],
    reservedPins: [
      { pin: 'GP0', reason: 'UART0 TX' },
      { pin: 'GP1', reason: 'UART0 RX' },
      { pin: 'GP23', reason: 'CYW43 Wi-Fi internal' },
      { pin: 'GP24', reason: 'CYW43 Wi-Fi internal' },
      { pin: 'GP25', reason: 'CYW43 Wi-Fi SPI CS' },
      { pin: 'GP29', reason: 'CYW43 Wi-Fi internal' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'GP14', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Primary Relay', enabled: true, activeLow: true },
      { tag: 'DI-01', pin: 'GP15', direction: 'INPUT', role: 'FLOAT_LOW', label: 'Float Low Switch', enabled: true, activeLow: false },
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
    safeDigitalPins: [
      'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13',
      'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
    ],
    inputOnlyPins: [],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    reservedPins: [
      { pin: 'D0', reason: 'Hardware UART RX (Serial Bridge)' },
      { pin: 'D1', reason: 'Hardware UART TX (Serial Bridge)' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'D7', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Pump Relay', enabled: true, activeLow: true },
      { tag: 'DO-07', pin: 'D8', direction: 'OUTPUT', role: 'ULTRASONIC_TRIG', label: 'Ultrasonic Trig', enabled: true, activeLow: false },
      { tag: 'AI-01', pin: 'D9', direction: 'INPUT', role: 'ULTRASONIC_ECHO', label: 'Ultrasonic Echo', enabled: true, activeLow: false },
      { tag: 'DI-03', pin: 'D2', direction: 'INPUT', role: 'FLOW_SENSOR', label: 'Hall Flow Sensor INT0', enabled: true, activeLow: false },
      { tag: 'AI-02', pin: 'A0', direction: 'INPUT', role: 'VOLTAGE_SENSOR', label: 'Line Voltage Sensor', enabled: true, activeLow: false },
      { tag: 'AI-03', pin: 'A1', direction: 'INPUT', role: 'CURRENT_SENSOR', label: 'Motor Current Sensor', enabled: true, activeLow: false },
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
      'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7',
    ],
    inputOnlyPins: [],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    reservedPins: [
      { pin: 'D0', reason: 'Hardware UART0 RX' },
      { pin: 'D1', reason: 'Hardware UART0 TX' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'D22', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Motor 1 Relay', enabled: true, activeLow: true },
      { tag: 'DO-02', pin: 'D23', direction: 'OUTPUT', role: 'MOTOR_2_RELAY', label: 'Motor 2 Relay', enabled: true, activeLow: true },
      { tag: 'DO-03', pin: 'D24', direction: 'OUTPUT', role: 'MOTOR_3_RELAY', label: 'Motor 3 Relay', enabled: true, activeLow: true },
      { tag: 'DO-04', pin: 'D26', direction: 'OUTPUT', role: 'VALVE_101_SUCTION', label: 'Suction Solenoid', enabled: true, activeLow: true },
      { tag: 'DO-05', pin: 'D27', direction: 'OUTPUT', role: 'VALVE_102_TRANSFER', label: 'Transfer Solenoid', enabled: true, activeLow: true },
      { tag: 'DO-06', pin: 'D28', direction: 'OUTPUT', role: 'VALVE_103_OUTLET', label: 'Outlet Solenoid', enabled: true, activeLow: true },
      { tag: 'AI-02', pin: 'A0', direction: 'INPUT', role: 'VOLTAGE_SENSOR', label: 'Line Voltage ADC', enabled: true, activeLow: false },
      { tag: 'AI-03', pin: 'A1', direction: 'INPUT', role: 'CURRENT_SENSOR', label: 'CT Current ADC', enabled: true, activeLow: false },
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
    safeDigitalPins: [
      'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13',
      'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
    ],
    inputOnlyPins: ['A6', 'A7'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    reservedPins: [
      { pin: 'D0', reason: 'Hardware UART RX' },
      { pin: 'D1', reason: 'Hardware UART TX' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'D5', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Motor Relay', enabled: true, activeLow: true },
      { tag: 'DO-07', pin: 'D6', direction: 'OUTPUT', role: 'ULTRASONIC_TRIG', label: 'Tank Trig', enabled: true, activeLow: false },
      { tag: 'AI-01', pin: 'D7', direction: 'INPUT', role: 'ULTRASONIC_ECHO', label: 'Tank Echo', enabled: true, activeLow: false },
      { tag: 'AI-02', pin: 'A0', direction: 'INPUT', role: 'VOLTAGE_SENSOR', label: 'Line Voltage', enabled: true, activeLow: false },
      { tag: 'AI-03', pin: 'A1', direction: 'INPUT', role: 'CURRENT_SENSOR', label: 'Motor Current', enabled: true, activeLow: false },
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
    safeDigitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    inputOnlyPins: ['A0', 'A1'],
    adcPins: ['A0', 'A1'],
    reservedPins: [
      { pin: 'D0', reason: 'Serial RX' },
      { pin: 'D1', reason: 'Serial TX' },
    ],
    defaultPins: [
      { tag: 'DO-01', pin: 'D5', direction: 'OUTPUT', role: 'MOTOR_1_RELAY', label: 'Primary Relay', enabled: true, activeLow: true },
    ],
  },
};

export function resolveBoardProfile(rawBoardType?: string): BoardCapabilityProfile {
  const key = (rawBoardType ?? 'ESP32').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!key) return BOARD_PROFILES.ESP32;
  if (key in BOARD_PROFILES) {
    return BOARD_PROFILES[key as SupportedBoardId];
  }
  if (key.includes('RP2040') || key.includes('PICO')) return BOARD_PROFILES.RP2040_W;
  if (key.includes('8266') || key.includes('NODEMCU')) return BOARD_PROFILES.ESP8266;
  if (key.includes('MEGA')) return BOARD_PROFILES.ARDUINO_MEGA;
  if (key.includes('NANO')) return BOARD_PROFILES.ARDUINO_NANO;
  if (key.includes('UNO')) return BOARD_PROFILES.ARDUINO_UNO;
  if (key.includes('CUSTOM') || key.includes('GENERIC')) return BOARD_PROFILES.CUSTOM_MCU;
  return BOARD_PROFILES.ESP32;
}

/**
 * Normalize physical pin label into canonical token(s) for the given board.
 * Handles multi-pin tokens like "GPIO27/26", ESP8266 NodeMCU aliases like "D5 (GPIO14)",
 * and ESP32 silk labels like "GPIO14 (D5)" or "GPIO34 (ADC)".
 */
export function normalizeBoardPins(boardType: string | undefined, rawPin: string): string[] {
  const profile = resolveBoardProfile(boardType);
  const clean = rawPin.trim().toUpperCase();
  if (!clean) return [];

  // Multi-pin ultrasonic pair e.g. "GPIO27/26"
  if (clean.includes('/')) {
    const [head, tail] = clean.split('/').map((s) => s.trim());
    const first = normalizeBoardPins(profile.boardId, head)[0];
    if (first) {
      const m = first.match(/^([A-Z]+)(\d+)$/);
      if (m && /^\d+$/.test(tail)) {
        return [first, `${m[1]}${tail}`];
      }
      const second = normalizeBoardPins(profile.boardId, tail)[0];
      return second ? [first, second] : [first];
    }
  }

  if (profile.boardId === 'ESP32' || profile.boardId === 'ESP8266') {
    const gpioMatch = clean.match(/\bGPIO(\d{1,2})\b/);
    if (gpioMatch) return [`GPIO${Number(gpioMatch[1])}`];
    if (profile.boardId === 'ESP8266') {
      const dMatch = clean.match(/\b(D[0-8])\b/);
      if (dMatch && ESP8266_D_TO_GPIO[dMatch[1]]) {
        return [ESP8266_D_TO_GPIO[dMatch[1]]];
      }
    }
    const numOnly = clean.match(/^(\d{1,2})$/);
    if (numOnly) return [`GPIO${Number(numOnly[1])}`];
    const adcMatch = clean.match(/\b(A\d{1,2})\b/);
    if (adcMatch) return [adcMatch[1]];
    return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
  }

  if (profile.boardId === 'RP2040_W') {
    const gpMatch = clean.match(/\bGP(\d{1,2})\b/);
    if (gpMatch) return [`GP${Number(gpMatch[1])}`];
    const numOnly = clean.match(/^(\d{1,2})$/);
    if (numOnly) return [`GP${Number(numOnly[1])}`];
    return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
  }

  // AVR (UNO / MEGA / NANO) & CUSTOM_MCU
  const avrPin = clean.match(/\b([DA]\d{1,2})\b/);
  if (avrPin) return [avrPin[1]];
  const numOnly = clean.match(/^(\d{1,2})$/);
  if (numOnly) return [`D${Number(numOnly[1])}`];
  return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
}

function getAllowedPinSets(profile: BoardCapabilityProfile): {
  outputSet: Set<string>;
  inputSet: Set<string>;
  reservedMap: Map<string, string>;
} {
  const outputSet = new Set<string>();
  const inputSet = new Set<string>();
  const reservedMap = new Map<string, string>();

  for (const p of profile.safeDigitalPins) {
    for (const tok of normalizeBoardPins(profile.boardId, p)) {
      outputSet.add(tok);
      inputSet.add(tok);
    }
  }
  // Mega supports D2..D53 and A0..A15 in hardware even beyond compact display list
  if (profile.boardId === 'ARDUINO_MEGA') {
    for (let d = 2; d <= 53; d++) {
      outputSet.add(`D${d}`);
      inputSet.add(`D${d}`);
    }
    for (let a = 0; a <= 15; a++) {
      outputSet.add(`A${a}`);
      inputSet.add(`A${a}`);
    }
  }
  for (const p of profile.inputOnlyPins) {
    for (const tok of normalizeBoardPins(profile.boardId, p)) {
      inputSet.add(tok);
    }
  }
  for (const r of profile.reservedPins) {
    for (const tok of normalizeBoardPins(profile.boardId, r.pin)) {
      reservedMap.set(tok, r.reason);
      outputSet.delete(tok);
      inputSet.delete(tok);
    }
  }
  return { outputSet, inputSet, reservedMap };
}

export function buildBoardPinCatalog(boardType?: string): {
  profile: BoardCapabilityProfile;
  pins: BoardPinMetadata[];
} {
  const profile = resolveBoardProfile(boardType);
  const { outputSet, inputSet, reservedMap } = getAllowedPinSets(profile);
  const adcSet = new Set(
    profile.adcPins.flatMap((p) => normalizeBoardPins(profile.boardId, p))
  );

  const seen = new Set<string>();
  const pins: BoardPinMetadata[] = [];

  const pushPin = (rawLabel: string, note?: string) => {
    const canonical = normalizeBoardPins(profile.boardId, rawLabel)[0] ?? rawLabel;
    if (seen.has(canonical)) return;
    seen.add(canonical);
    const isReserved = reservedMap.has(canonical);
    const supportsOutput = !isReserved && outputSet.has(canonical);
    const supportsInput = !isReserved && inputSet.has(canonical);
    pins.push({
      pin: rawLabel,
      canonicalPin: canonical,
      supportsInput,
      supportsOutput,
      isAdc: adcSet.has(canonical),
      isReserved,
      note:
        note ??
        (isReserved
          ? reservedMap.get(canonical)
          : !supportsOutput && supportsInput
            ? 'Input-only (ADC / Sensor)'
            : undefined),
    });
  };

  for (const p of profile.safeDigitalPins) {
    pushPin(p);
  }
  for (const p of profile.inputOnlyPins) {
    pushPin(p, 'Input-only pin');
  }
  for (const r of profile.reservedPins) {
    pushPin(r.pin, r.reason);
  }

  return { profile, pins };
}

export interface PinValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  profile: BoardCapabilityProfile;
}

export function validateBoardPins(
  boardType: string,
  pinAssignments: PinAssignment[]
): PinValidationResult {
  const profile = resolveBoardProfile(boardType);
  const { outputSet, inputSet, reservedMap } = getAllowedPinSets(profile);
  const errors: string[] = [];
  const warnings: string[] = [];
  const seenPins = new Map<string, string>();

  for (const row of pinAssignments) {
    if (row.enabled === false) continue;
    const raw = (row.pin ?? '').trim();
    if (!raw) {
      errors.push(`Empty pin provided for role ${row.role || row.label || 'channel'}.`);
      continue;
    }

    const direction = inferAssignmentDirection(row);
    const canonicalTokens = normalizeBoardPins(profile.boardId, raw);
    if (canonicalTokens.length === 0) {
      errors.push(`Invalid pin format "${raw}" for ${profile.displayName}.`);
      continue;
    }

    for (const tok of canonicalTokens) {
      const prior = seenPins.get(tok);
      if (prior) {
        errors.push(
          `Pin conflict on ${raw} (${tok}): already assigned to ${prior}.`
        );
      } else {
        seenPins.set(tok, row.label || row.role || raw);
      }

      if (reservedMap.has(tok)) {
        errors.push(
          `Pin ${raw} (${tok}) is reserved on ${profile.displayName}: ${reservedMap.get(tok)}.`
        );
        continue;
      }

      if (!inputSet.has(tok) && !outputSet.has(tok)) {
        errors.push(
          `Pin ${raw} (${tok}) is not supported on ${profile.displayName}.`
        );
        continue;
      }

      if (direction === 'OUTPUT' && !outputSet.has(tok)) {
        errors.push(
          `Pin ${raw} (${tok}) is input-only on ${profile.displayName} and cannot be assigned as an OUTPUT.`
        );
      } else if (direction === 'INPUT' && !inputSet.has(tok)) {
        errors.push(
          `Pin ${raw} (${tok}) cannot be used as a digital INPUT on ${profile.displayName}.`
        );
      }

      if (
        profile.boardId === 'ESP32' &&
        (tok === 'GPIO0' || tok === 'GPIO2' || tok === 'GPIO12' || tok === 'GPIO15')
      ) {
        warnings.push(`${raw} is a boot-strapping pin on ESP32; avoid external pull resistors conflicting at boot.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings: [...errors, ...warnings],
    profile,
  };
}

export function validateSinglePlcPin(
  boardType: string | undefined,
  existingChannels: EspPlcChannel[],
  candidate: { id?: string; pin: string; direction: PlcChannelDirection; label?: string }
): PinValidationResult {
  const profile = resolveBoardProfile(boardType);
  const candidateCheck = validateBoardPins(profile.boardId, [
    {
      pin: candidate.pin,
      direction: candidate.direction,
      role: 'CUSTOM',
      label: candidate.label || candidate.pin,
      enabled: true,
    },
  ]);
  const errors = [...candidateCheck.errors];
  const candidateTokens = normalizeBoardPins(profile.boardId, candidate.pin);
  for (const ch of existingChannels) {
    if (ch.id === candidate.id) continue;
    const chTokens = normalizeBoardPins(profile.boardId, ch.pin);
    for (const tok of candidateTokens) {
      if (chTokens.includes(tok)) {
        errors.push(`Pin conflict on ${candidate.pin} (${tok}): already assigned to ${ch.label} (${ch.tag}).`);
      }
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings: [...errors, ...candidateCheck.warnings.filter((w) => !errors.includes(w))],
    profile,
  };
}
