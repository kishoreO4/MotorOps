import type { TankHydraulicModel } from '../types/domain';

export interface TankModelDefinition {
  id: TankHydraulicModel;
  tankCount: 1 | 2 | 3;
  code: string;
  title: string;
  summary: string;
  valveCountLabel: string;
}

export const TANK_MODEL_CATALOG: TankModelDefinition[] = [
  // 1 Tank Models (3 distinct hydraulic valve layouts)
  {
    id: 'ONE_VALVE_FILL',
    tankCount: 1,
    code: 'Model 1',
    title: 'Single Fill Valve',
    summary: 'Inlet → Pump → VLV-101 → Tank 1',
    valveCountLabel: '1 Main Valve',
  },
  {
    id: 'TWO_VALVE_ISOLATION',
    tankCount: 1,
    code: 'Model 2',
    title: 'Pump Isolation',
    summary: 'VLV-101 → Pump → VLV-102 → Tank 1',
    valveCountLabel: '2 Main Valves',
  },
  {
    id: 'FILL_WITH_BYPASS',
    tankCount: 1,
    code: 'Model 3',
    title: 'Fill + Direct Bypass',
    summary: 'Pump (VLV-101) + Direct Bypass (VLV-102)',
    valveCountLabel: 'Fill + Bypass',
  },

  // 2 Tank Models (3 distinct hydraulic valve layouts)
  {
    id: 'DUAL_TRANSFER',
    tankCount: 2,
    code: 'Model 1',
    title: 'Pump Transfer',
    summary: 'Tank 1 → VLV-101 → Pump → VLV-102 → Tank 2',
    valveCountLabel: '2 Main Valves',
  },
  {
    id: 'DUAL_SINGLE_VALVE',
    tankCount: 2,
    code: 'Model 2',
    title: 'Direct Riser Valve',
    summary: 'Tank 1 → Pump → VLV-101 → Tank 2',
    valveCountLabel: '1 Riser Valve',
  },
  {
    id: 'DUAL_BYPASS_FEED',
    tankCount: 2,
    code: 'Model 3',
    title: 'Transfer + Bypass',
    summary: 'Pump (VLV-101) + Tank-to-Tank Bypass (VLV-102)',
    valveCountLabel: 'Riser + Bypass',
  },

  // 3 Tank Models (3 distinct hydraulic valve layouts)
  {
    id: 'TRIPLE_CASCADE',
    tankCount: 3,
    code: 'Model 1',
    title: 'Cascade Series',
    summary: 'Tank 1 → Pump (VLV-101/102) → Tank 2 → Tank 3',
    valveCountLabel: 'Cascade Pipe',
  },
  {
    id: 'TRIPLE_DIRECT_SPLIT',
    tankCount: 3,
    code: 'Model 2',
    title: 'Dual-Drop Header',
    summary: 'Tank 1 → Pump → Split Header → Tank 2 & Tank 3',
    valveCountLabel: 'Parallel Drops',
  },
  {
    id: 'TRIPLE_BYPASS_LOOP',
    tankCount: 3,
    code: 'Model 3',
    title: 'Cascade + Bypass',
    summary: 'Cascade Series + Overhead Bypass to Tank 3',
    valveCountLabel: 'Bypass Line',
  },
];

export function getTankModelsForCount(tankCount: 1 | 2 | 3): TankModelDefinition[] {
  return TANK_MODEL_CATALOG.filter((m) => m.tankCount === tankCount);
}

export function getDefaultTankModel(tankCount: 1 | 2 | 3): TankHydraulicModel {
  if (tankCount === 1) return 'ONE_VALVE_FILL';
  if (tankCount === 3) return 'TRIPLE_CASCADE';
  return 'DUAL_TRANSFER';
}

export function resolveTankModel(
  tankCount: 1 | 2 | 3,
  model?: TankHydraulicModel
): TankHydraulicModel {
  const valid = TANK_MODEL_CATALOG.find((m) => m.id === model && m.tankCount === tankCount);
  return valid ? valid.id : getDefaultTankModel(tankCount);
}

export function formatCoreFlowSummary(
  tankCount: 1 | 2 | 3,
  model: TankHydraulicModel,
  names: { t1: string; t2: string; t3: string }
): string {
  const { t1, t2, t3 } = names;
  switch (model) {
    case 'ONE_VALVE_FILL':
      return `Core flow: Intake → Pump → VLV-101 (Fill) → ${t1} → Outlet (VLV-103).`;
    case 'TWO_VALVE_ISOLATION':
      return `Core flow: VLV-101 (Suction) → Pump → VLV-102 (Fill) → ${t1} → Outlet (VLV-103).`;
    case 'FILL_WITH_BYPASS':
      return `Core flow: Pump → VLV-101 (Fill) → ${t1} + VLV-102 Direct Bypass → Outlet (VLV-103).`;
    case 'DUAL_SINGLE_VALVE':
      return `Core flow: ${t1} → Pump → VLV-101 (Transfer) → ${t2} → Outlet (VLV-103).`;
    case 'DUAL_BYPASS_FEED':
      return `Core flow: ${t1} → Pump → VLV-101 → ${t2} + VLV-102 Tank-to-Tank Bypass.`;
    case 'DUAL_TRANSFER':
      return `Core flow: ${t1} → VLV-101 → Pump → VLV-102 → ${t2} → Outlet (VLV-103).`;
    case 'TRIPLE_DIRECT_SPLIT':
      return `Core flow: ${t1} → VLV-101 → Pump → VLV-102 Header → Parallel Drops to ${t2} & ${t3}.`;
    case 'TRIPLE_BYPASS_LOOP':
      return `Core flow: ${t1} → Pump (VLV-101/102) → ${t2} → ${t3} + Direct Bypass Pipe.`;
    case 'TRIPLE_CASCADE':
    default:
      return tankCount === 3
        ? `Core flow: ${t1} → VLV-101 → Pump → VLV-102 → ${t2} → ${t3} → Outlet (VLV-103).`
        : `Core flow: ${t1} → VLV-101 → Pump → VLV-102 → ${t2} → Outlet (VLV-103).`;
  }
}
