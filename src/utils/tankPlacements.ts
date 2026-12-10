import type { ScadaSystemSnapshot, TankFlowPlacement } from '../types/domain';

export interface TankPlacementNames {
  tank1Name?: string;
  tank2Name?: string;
  tank3Name?: string;
}

/** Build valve & flow placement choices labeled with each tank's configured name. */
export function getTankPlacementChoices(
  tankCount: 1 | 2 | 3 = 2,
  names: TankPlacementNames = {}
): Array<{ value: TankFlowPlacement; label: string }> {
  const t1 = names.tank1Name?.trim() || 'Tank 1';
  if (tankCount === 1) {
    return [
      { value: 'ROOF_INLET', label: `${t1} · Auxiliary Inlet` },
      { value: 'ROOF_OUTLET', label: `${t1} · Outlet Flow` },
    ];
  }
  const t2 = names.tank2Name?.trim() || 'Tank 2';
  if (tankCount === 3) {
    const t3 = names.tank3Name?.trim() || 'Tank 3';
    return [
      { value: 'SOURCE_INLET', label: `${t1} · Inlet / Fill` },
      { value: 'SOURCE_DRAIN', label: `${t1} · Drain / Outflow` },
      { value: 'TRANSFER_BYPASS', label: `${t1}-to-${t2} · Bypass Flow` },
      { value: 'RESERVE_INLET', label: `${t2} · Aux Inlet` },
      { value: 'RESERVE_OUTLET', label: `${t2} · Aux Outlet` },
      { value: 'ROOF_INLET', label: `${t3} · Aux Inlet` },
      { value: 'ROOF_OUTLET', label: `${t3} · Outlet Flow` },
    ];
  }
  return [
    { value: 'SOURCE_INLET', label: `${t1} · Inlet / Fill` },
    { value: 'SOURCE_DRAIN', label: `${t1} · Drain / Outflow` },
    { value: 'TRANSFER_BYPASS', label: `${t1}-to-${t2} · Bypass Flow` },
    { value: 'ROOF_INLET', label: `${t2} · Auxiliary Inlet` },
    { value: 'ROOF_OUTLET', label: `${t2} · Outlet Flow` },
  ];
}

export function getSystemTankPlacementChoices(
  system?: Pick<ScadaSystemSnapshot, 'tankCount' | 'sourceTank' | 'reserveTank' | 'destinationTank'>
): Array<{ value: TankFlowPlacement; label: string }> {
  if (!system) {
    return getTankPlacementChoices(2);
  }
  const count: 1 | 2 | 3 =
    system.tankCount === 1 ? 1 : system.tankCount === 3 || Boolean(system.reserveTank) ? 3 : 2;
  if (count === 1) {
    return getTankPlacementChoices(1, { tank1Name: system.destinationTank.name });
  }
  if (count === 3) {
    return getTankPlacementChoices(3, {
      tank1Name: system.sourceTank.name,
      tank2Name: system.reserveTank?.name ?? 'Tank 2',
      tank3Name: system.destinationTank.name,
    });
  }
  return getTankPlacementChoices(2, {
    tank1Name: system.sourceTank.name,
    tank2Name: system.destinationTank.name,
  });
}
