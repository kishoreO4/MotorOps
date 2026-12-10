import type { ModEspModuleSettings, PinAssignment, PlcChannelDirection } from '../types/domain';

export type SupportedBoardId =
  | 'ESP32'
  | 'ESP8266'
  | 'RP2040_W'
  | 'ARDUINO_UNO'
  | 'ARDUINO_MEGA'
  | 'ARDUINO_NANO'
  | 'CUSTOM_MCU';

export interface BoardPinOption {
  pin: string;
  canonicalPin: string;
  supportsInput: boolean;
  supportsOutput: boolean;
  isAdc: boolean;
  isReserved: boolean;
  note?: string;
}

export interface FrontendBoardProfile {
  boardId: SupportedBoardId;
  displayName: string;
  logicVoltageV: 3.3 | 5.0;
  nativeWifi: boolean;
  nativeOtaSupported: boolean;
  pins: BoardPinOption[];
}

export const INPUT_SIGNAL_PRESETS: Array<{ value: string; label: string }> = [
  { value: 'FLOAT_LOW', label: 'Float Switch · Dry Cutoff (LOW Tank)' },
  { value: 'FLOAT_HIGH', label: 'Float Switch · Full Stop (HIGH Tank)' },
  { value: 'FLOW_SENSOR', label: 'Water Flow Pulse / Sensor' },
  { value: 'ULTRASONIC_ECHO', label: 'Ultrasonic Echo Input' },
  { value: 'DRY_RUN_SWITCH', label: 'Dry Run / Pressure Switch' },
  { value: 'STORAGE_PROBE', label: 'Storage Tank Water Probe (Dual Mode)' },
  { value: 'BUTTON_INPUT', label: 'Panel Push Button' },
  { value: 'VOLTAGE_SENSOR', label: 'Line Voltage Monitor (ADC)' },
  { value: 'CURRENT_SENSOR', label: 'Motor CT Current Monitor (ADC)' },
  { value: 'CUSTOM_INPUT', label: 'Custom Digital Input' },
];

export const OUTPUT_SIGNAL_PRESETS: Array<{ value: string; label: string }> = [
  { value: 'MOTOR_1_RELAY', label: 'Motor 1 Primary Relay' },
  { value: 'MOTOR_2_RELAY', label: 'Motor 2 Relay' },
  { value: 'MOTOR_3_RELAY', label: 'Motor 3 Relay' },
  { value: 'VALVE_101_SUCTION', label: 'Suction Valve (VLV-101)' },
  { value: 'VALVE_102_TRANSFER', label: 'Transfer Valve (VLV-102)' },
  { value: 'VALVE_103_OUTLET', label: 'House Outlet Valve (VLV-103)' },
  { value: 'HOUSE_SUPPLY_VALVE', label: 'House Supply Solenoid' },
  { value: 'ULTRASONIC_TRIG', label: 'Ultrasonic Trigger Output' },
  { value: 'STATUS_LED', label: 'Controller Status LED' },
  { value: 'CUSTOM_OUTPUT', label: 'Custom Digital Output' },
];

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

export function inferPinDirection(row: Pick<PinAssignment, 'direction' | 'role'>): PlcChannelDirection {
  if (row.direction === 'INPUT' || row.direction === 'OUTPUT') {
    return row.direction;
  }
  const norm = (row.role ?? '').trim().toUpperCase();
  if (INPUT_ROLES.has(norm) || norm.includes('FLOAT') || norm.includes('SENSOR')) {
    return 'INPUT';
  }
  return 'OUTPUT';
}

export function normalizeFrontendBoardId(
  rawBoardType?: ModEspModuleSettings['boardType'] | string
): SupportedBoardId {
  const key = (rawBoardType ?? 'ESP32').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (key.includes('RP2040') || key.includes('PICO')) return 'RP2040_W';
  if (key.includes('8266') || key.includes('NODEMCU')) return 'ESP8266';
  if (key.includes('MEGA')) return 'ARDUINO_MEGA';
  if (key.includes('NANO')) return 'ARDUINO_NANO';
  if (key.includes('UNO')) return 'ARDUINO_UNO';
  if (key.includes('ESP32')) return 'ESP32';
  return 'CUSTOM_MCU';
}

export function normalizeFrontendPins(boardType: string | undefined, rawPin: string): string[] {
  const boardId = normalizeFrontendBoardId(boardType);
  const clean = rawPin.trim().toUpperCase();
  if (!clean) return [];
  if (clean.includes('/')) {
    const [head, tail] = clean.split('/').map((s) => s.trim());
    const first = normalizeFrontendPins(boardId, head)[0];
    if (first) {
      const m = first.match(/^([A-Z]+)(\d+)$/);
      if (m && /^\d+$/.test(tail)) return [first, `${m[1]}${tail}`];
      const second = normalizeFrontendPins(boardId, tail)[0];
      return second ? [first, second] : [first];
    }
  }
  if (boardId === 'ESP32' || boardId === 'ESP8266') {
    const g = clean.match(/\bGPIO(\d{1,2})\b/);
    if (g) return [`GPIO${Number(g[1])}`];
    if (boardId === 'ESP8266') {
      const d = clean.match(/\b(D[0-8])\b/);
      if (d && ESP8266_D_TO_GPIO[d[1]]) return [ESP8266_D_TO_GPIO[d[1]]];
    }
    const n = clean.match(/^(\d{1,2})$/);
    if (n) return [`GPIO${Number(n[1])}`];
    const a = clean.match(/\b(A\d{1,2})\b/);
    if (a) return [a[1]];
    return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
  }
  if (boardId === 'RP2040_W') {
    const gp = clean.match(/\bGP(\d{1,2})\b/);
    if (gp) return [`GP${Number(gp[1])}`];
    const n = clean.match(/^(\d{1,2})$/);
    if (n) return [`GP${Number(n[1])}`];
    return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
  }
  const avr = clean.match(/\b([DA]\d{1,2})\b/);
  if (avr) return [avr[1]];
  const n = clean.match(/^(\d{1,2})$/);
  if (n) return [`D${Number(n[1])}`];
  return [clean.replace(/\s*\(.*?\)\s*/g, '').trim()];
}

function makeIoPin(pin: string, canonicalPin: string, isAdc = false, note?: string): BoardPinOption {
  return { pin, canonicalPin, supportsInput: true, supportsOutput: true, isAdc, isReserved: false, note };
}

function makeInPin(pin: string, canonicalPin: string, isAdc = true, note = 'Input-only pin'): BoardPinOption {
  return { pin, canonicalPin, supportsInput: true, supportsOutput: false, isAdc, isReserved: false, note };
}

function makeReserved(pin: string, canonicalPin: string, note: string): BoardPinOption {
  return { pin, canonicalPin, supportsInput: false, supportsOutput: false, isAdc: false, isReserved: true, note };
}

const FRONTEND_BOARD_PROFILES: Record<SupportedBoardId, FrontendBoardProfile> = {
  ESP32: {
    boardId: 'ESP32',
    displayName: 'ESP32 DevKit / WROOM-32',
    logicVoltageV: 3.3,
    nativeWifi: true,
    nativeOtaSupported: true,
    pins: [
      makeIoPin('GPIO2', 'GPIO2', false, 'Boot strap / onboard LED'),
      makeIoPin('GPIO4', 'GPIO4'),
      makeIoPin('GPIO5', 'GPIO5'),
      makeIoPin('GPIO12', 'GPIO12', false, 'Boot strap pin'),
      makeIoPin('GPIO13', 'GPIO13'),
      makeIoPin('GPIO14', 'GPIO14'),
      makeIoPin('GPIO15', 'GPIO15', false, 'Boot strap pin'),
      makeIoPin('GPIO16', 'GPIO16'),
      makeIoPin('GPIO17', 'GPIO17'),
      makeIoPin('GPIO18', 'GPIO18'),
      makeIoPin('GPIO19', 'GPIO19'),
      makeIoPin('GPIO21', 'GPIO21'),
      makeIoPin('GPIO22', 'GPIO22'),
      makeIoPin('GPIO23', 'GPIO23'),
      makeIoPin('GPIO25', 'GPIO25'),
      makeIoPin('GPIO26', 'GPIO26'),
      makeIoPin('GPIO27', 'GPIO27'),
      makeIoPin('GPIO32', 'GPIO32', true),
      makeIoPin('GPIO33', 'GPIO33', true),
      makeInPin('GPIO34', 'GPIO34', true, 'Input-only (ADC1_CH6)'),
      makeInPin('GPIO35', 'GPIO35', true, 'Input-only (ADC1_CH7)'),
      makeInPin('GPIO36', 'GPIO36', true, 'Input-only (VP / ADC1_CH0)'),
      makeInPin('GPIO39', 'GPIO39', true, 'Input-only (VN / ADC1_CH3)'),
      makeReserved('GPIO1', 'GPIO1', 'UART0 TX console'),
      makeReserved('GPIO3', 'GPIO3', 'UART0 RX console'),
      makeReserved('GPIO6', 'GPIO6', 'Internal SPI Flash'),
    ],
  },
  ESP8266: {
    boardId: 'ESP8266',
    displayName: 'ESP8266 NodeMCU / Wemos D1 Mini',
    logicVoltageV: 3.3,
    nativeWifi: true,
    nativeOtaSupported: true,
    pins: [
      makeIoPin('D5 (GPIO14)', 'GPIO14', false, 'Digital Output · Default Motor Relay'),
      makeIoPin('D6 (GPIO12)', 'GPIO12', false, 'Digital Output · Default Ultrasonic Trig'),
      makeIoPin('D7 (GPIO13)', 'GPIO13', false, 'Digital Input · Default Ultrasonic Echo'),
      makeIoPin('D0 (GPIO16)', 'GPIO16', false, 'Digital Output · Default Outlet Solenoid / Float (No interrupt)'),
      makeIoPin('D1 (GPIO5)', 'GPIO5', false, 'I2C Display SCL (Allocated to Display)'),
      makeIoPin('D2 (GPIO4)', 'GPIO4', false, 'I2C Display SDA (Allocated to Display)'),
      makeIoPin('D4 (GPIO2)', 'GPIO2', false, 'Boot strap / LED'),
      makeIoPin('D8 (GPIO15)', 'GPIO15', false, 'Boot strap pin'),
      makeInPin('A0', 'A0', true, 'Single 10-bit ADC Input-Only · Default CT Current Sensor'),
      makeReserved('GPIO1', 'GPIO1', 'UART0 TX'),
      makeReserved('GPIO3', 'GPIO3', 'UART0 RX'),
    ],
  },
  RP2040_W: {
    boardId: 'RP2040_W',
    displayName: 'Raspberry Pi Pico W (RP2040)',
    logicVoltageV: 3.3,
    nativeWifi: true,
    nativeOtaSupported: true,
    pins: [
      ...Array.from({ length: 21 }, (_, idx) => {
        const g = idx + 2;
        return makeIoPin(`GP${g}`, `GP${g}`);
      }),
      makeIoPin('GP26', 'GP26', true),
      makeIoPin('GP27', 'GP27', true),
      makeIoPin('GP28', 'GP28', true),
      makeReserved('GP0', 'GP0', 'UART0 TX'),
      makeReserved('GP1', 'GP1', 'UART0 RX'),
      makeReserved('GP23', 'GP23', 'CYW43 Wi-Fi internal'),
    ],
  },
  ARDUINO_UNO: {
    boardId: 'ARDUINO_UNO',
    displayName: 'Arduino UNO R3 (ATmega328P)',
    logicVoltageV: 5.0,
    nativeWifi: false,
    nativeOtaSupported: false,
    pins: [
      ...Array.from({ length: 12 }, (_, idx) => makeIoPin(`D${idx + 2}`, `D${idx + 2}`)),
      ...Array.from({ length: 6 }, (_, idx) => makeIoPin(`A${idx}`, `A${idx}`, true)),
      makeReserved('D0', 'D0', 'Hardware UART RX'),
      makeReserved('D1', 'D1', 'Hardware UART TX'),
    ],
  },
  ARDUINO_MEGA: {
    boardId: 'ARDUINO_MEGA',
    displayName: 'Arduino Mega 2560',
    logicVoltageV: 5.0,
    nativeWifi: false,
    nativeOtaSupported: false,
    pins: [
      ...Array.from({ length: 12 }, (_, idx) => makeIoPin(`D${idx + 2}`, `D${idx + 2}`)),
      ...Array.from({ length: 11 }, (_, idx) => makeIoPin(`D${idx + 22}`, `D${idx + 22}`)),
      ...Array.from({ length: 8 }, (_, idx) => makeIoPin(`A${idx}`, `A${idx}`, true)),
      makeReserved('D0', 'D0', 'Hardware UART0 RX'),
      makeReserved('D1', 'D1', 'Hardware UART0 TX'),
    ],
  },
  ARDUINO_NANO: {
    boardId: 'ARDUINO_NANO',
    displayName: 'Arduino Nano (ATmega328P)',
    logicVoltageV: 5.0,
    nativeWifi: false,
    nativeOtaSupported: false,
    pins: [
      ...Array.from({ length: 12 }, (_, idx) => makeIoPin(`D${idx + 2}`, `D${idx + 2}`)),
      ...Array.from({ length: 6 }, (_, idx) => makeIoPin(`A${idx}`, `A${idx}`, true)),
      makeInPin('A6', 'A6', true, 'Analog Input Only (Nano)'),
      makeInPin('A7', 'A7', true, 'Analog Input Only (Nano)'),
      makeReserved('D0', 'D0', 'Hardware UART RX'),
      makeReserved('D1', 'D1', 'Hardware UART TX'),
    ],
  },
  CUSTOM_MCU: {
    boardId: 'CUSTOM_MCU',
    displayName: 'Generic Compatible Controller',
    logicVoltageV: 3.3,
    nativeWifi: false,
    nativeOtaSupported: false,
    pins: [
      ...Array.from({ length: 12 }, (_, idx) => makeIoPin(`D${idx + 2}`, `D${idx + 2}`)),
      makeInPin('A0', 'A0', true),
      makeInPin('A1', 'A1', true),
      makeReserved('D0', 'D0', 'Serial RX'),
      makeReserved('D1', 'D1', 'Serial TX'),
    ],
  },
};

export function getFrontendBoardProfile(boardType?: string): FrontendBoardProfile {
  return FRONTEND_BOARD_PROFILES[normalizeFrontendBoardId(boardType)];
}

export function validateFrontendPinDraft(
  boardType: string | undefined,
  rows: PinAssignment[]
): string[] {
  const profile = getFrontendBoardProfile(boardType);
  const byCanonical = new Map(profile.pins.map((p) => [p.canonicalPin, p]));
  const errors: string[] = [];
  const seen = new Map<string, string>();

  for (const row of rows) {
    if (row.enabled === false) continue;
    const raw = (row.pin ?? '').trim();
    if (!raw) {
      errors.push(`Pin missing for ${row.label || row.role || 'assignment'}.`);
      continue;
    }
    const dir = inferPinDirection(row);
    const tokens = normalizeFrontendPins(boardType, raw);
    for (const tok of tokens) {
      const prior = seen.get(tok);
      if (prior) {
        errors.push(`Duplicate assignment on ${raw} (${tok}): already used by "${prior}".`);
      } else {
        seen.set(tok, row.label || row.role || raw);
      }
      const meta = byCanonical.get(tok);
      if (!meta) {
        // Mega supports D2..D53 & A0..A15 dynamically
        if (profile.boardId === 'ARDUINO_MEGA' && /^(D([2-9]|[1-4]\d|5[0-3])|A([0-9]|1[0-5]))$/.test(tok)) {
          continue;
        }
        errors.push(`Pin ${raw} (${tok}) is not supported on ${profile.displayName}.`);
        continue;
      }
      if (meta.isReserved) {
        errors.push(`Pin ${raw} (${tok}) is reserved on ${profile.displayName}: ${meta.note}.`);
      } else if (dir === 'OUTPUT' && !meta.supportsOutput) {
        errors.push(`Pin ${raw} (${tok}) is input-only on ${profile.displayName} and cannot be assigned as OUTPUT.`);
      }
    }
  }
  return errors;
}
