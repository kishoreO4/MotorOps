import type { FloorUserConnection, ScadaSystemSnapshot } from '../types/domain';

export interface BlockWaterMetrics {
  consumedLiters: number;
  liveFlowLpm: number;
  roofStoredLiters: number;
  roofCapacityLiters: number;
}

/**
 * Resolves a block's measured water consumption and live flow rate by combining
 * metered house counters with live ESP32 YF-S201 hardware flow telemetry so
 * dashboards remain synced even before individual houses are added.
 */
export function resolveBlockWaterMetrics(block: ScadaSystemSnapshot): BlockWaterMetrics {
  const houses = block.destinationTank.floorUsers;
  const houseConsumedL = houses.reduce((sum: number, h: FloorUserConnection) => sum + h.dailyLiters, 0);
  const hwTotalFlowL = block.hardware?.totalFlowLiters ?? 0;
  const houseFlowLpm =
    block.outletValveState === 'OPEN'
      ? houses.reduce(
          (sum: number, h: FloorUserConnection) => sum + (h.cutoffActive ? 0 : h.flowRateLpm),
          0
        )
      : 0;
  const hwFlowLpm = block.hardware?.flowRateLpm ?? 0;

  return {
    consumedLiters: Math.max(houseConsumedL, hwTotalFlowL),
    liveFlowLpm: Math.max(houseFlowLpm, hwFlowLpm),
    roofStoredLiters: (block.destinationTank.levelPercent / 100) * block.destinationTank.capacityLiters,
    roofCapacityLiters: block.destinationTank.capacityLiters,
  };
}

/** Formats small non-zero liter totals with 1 decimal so sensor ticks like 0.3 L are visible. */
export function formatLitersDisplay(liters: number): string {
  if (liters > 0 && liters < 10) {
    return liters.toFixed(1);
  }
  return Math.round(liters).toLocaleString();
}

/** Converts motor current in Amps to integer milliAmps to match the ESP32 16x2 LCD. */
export function toCurrentMa(amps: number): number {
  const safe = Number(amps);
  return Number.isFinite(safe) ? Math.round(safe * 1000) : 0;
}

/** Formats motor current in milliAmps (e.g. `115 mA`) matching the ESP32 LCD readout. */
export function formatCurrentMa(amps: number): string {
  return `${toCurrentMa(amps)} mA`;
}
