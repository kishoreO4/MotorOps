import type {
  AlarmItem,
  NotificationItem,
  ReportItem,
  ScadaSystemSnapshot,
  ValveSchedulesConfig,
} from '../types/domain';

let deterministicSeq = 100;
export function nextSeqId(prefix: string): string {
  deterministicSeq += 1;
  return `${prefix}-${deterministicSeq}`;
}

export function computePowerKw(voltageV: number, currentA: number, pf: number): number {
  if (currentA <= 0.05) return 0;
  return Number(((Math.sqrt(3) * voltageV * currentA * pf) / 1000).toFixed(2));
}

export function isNowInScheduleWindow(onTime: string, offTime: string): boolean {
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  const [onH, onM] = onTime.split(':').map((v) => Number(v) || 0);
  const [offH, offM] = offTime.split(':').map((v) => Number(v) || 0);
  const onMin = onH * 60 + onM;
  const offMin = offH * 60 + offM;
  if (onMin < offMin) return curMin >= onMin && curMin < offMin;
  if (onMin > offMin) return curMin >= onMin || curMin < offMin;
  return false;
}

export interface StepSimulationResult {
  system: ScadaSystemSnapshot;
  emittedAlarms: AlarmItem[];
  emittedReports: ReportItem[];
  emittedNotifications: NotificationItem[];
}

export function stepSimulatedSystemDetailed(
  prev: ScadaSystemSnapshot,
  tickSec = 2
): StepSimulationResult {
  const nowLabel = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const shortTime = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const todayDate = new Date().toISOString().slice(0, 10);

  const emittedAlarms: AlarmItem[] = [];
  const emittedReports: ReportItem[] = [];
  const emittedNotifications: NotificationItem[] = [];

  // 1. Evaluate Scheduled Valve Control (VLV-101, VLV-102, VLV-103)
  let nextSuction = prev.suctionValveState;
  let nextDischarge = prev.dischargeValveState;
  let nextOutlet = prev.outletValveState;
  const vs: ValveSchedulesConfig | undefined = prev.autoControl.valveSchedules;
  if (vs) {
    if (vs.suction.enabled) {
      nextSuction = isNowInScheduleWindow(vs.suction.openTime, vs.suction.closeTime)
        ? 'OPEN'
        : 'BLOCKED';
    }
    if (vs.discharge.enabled) {
      nextDischarge = isNowInScheduleWindow(vs.discharge.openTime, vs.discharge.closeTime)
        ? 'OPEN'
        : 'BLOCKED';
    }
    if (vs.outlet.enabled) {
      nextOutlet = isNowInScheduleWindow(vs.outlet.openTime, vs.outlet.closeTime)
        ? 'OPEN'
        : 'BLOCKED';
    }
  }

  const valvesOpenForTransfer = nextSuction === 'OPEN' && nextDischarge === 'OPEN';

  let nextPumpState = prev.pumpState;
  let nextAutoAction = prev.autoControl.lastAutoAction;
  let nextSource = prev.sourceTank.levelPercent;
  let nextDest = prev.destinationTank.levelPercent;
  let nextPhase = prev.autoControl.cyclePhase;
  let nextRemSec = prev.autoControl.cycleRemainingSec;

  const timingMode = prev.autoControl.timingMode ?? 'WLC';
  const combineWlc = prev.autoControl.combineWlcWithTimers ?? true;

  if (prev.operatingMode === 'AUTO' && timingMode !== 'MANUAL') {
    const wlcLowCutoffHit =
      prev.flowDirection === 'FORWARD'
        ? nextSource <= prev.autoControl.sourceLowCutoffPct
        : nextDest <= prev.autoControl.destLowStartPct;
    const wlcHighTargetHit =
      prev.flowDirection === 'FORWARD'
        ? nextDest >= prev.autoControl.destHighStopPct
        : nextSource >= 90;

    if (!valvesOpenForTransfer) {
      nextPumpState = 'STOPPED';
      nextAutoAction = 'UI/Scheduled valve closed → IRL Motor Relay OFF';
    } else if (timingMode === 'CYCLIC') {
      nextRemSec = nextRemSec - tickSec;
      if (nextRemSec <= 0) {
        if (nextPhase === 'RUN') {
          nextPhase = 'REST';
          nextRemSec = Math.max(4, prev.autoControl.cyclicRestSec);
        } else {
          nextPhase = 'RUN';
          nextRemSec = Math.max(4, prev.autoControl.cyclicRunSec);
        }
      }
      if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
        nextPumpState = 'STOPPED';
        nextAutoAction = wlcHighTargetHit
          ? `Cyclic paused by WLC: ${prev.destinationTank.tag} reached ${prev.autoControl.destHighStopPct}%`
          : `Cyclic paused by WLC: ${prev.sourceTank.tag} dry cutoff`;
      } else {
        nextPumpState = nextPhase === 'RUN' ? 'RUNNING' : 'STOPPED';
        nextAutoAction = `Cyclic ${nextPhase} phase · ${nextRemSec}s remaining`;
      }
    } else if (timingMode === 'SCHEDULE') {
      const inWindow = isNowInScheduleWindow(
        prev.autoControl.scheduleOnTime,
        prev.autoControl.scheduleOffTime
      );
      if (!inWindow) {
        nextPumpState = 'STOPPED';
        nextAutoAction = `Outside daily schedule (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
      } else if (combineWlc && (wlcLowCutoffHit || wlcHighTargetHit)) {
        nextPumpState = 'STOPPED';
        nextAutoAction = `Schedule active · WLC safety cutoff (${prev.destinationTank.tag} at limit)`;
      } else {
        nextPumpState = 'RUNNING';
        nextAutoAction = `Daily schedule active (${prev.autoControl.scheduleOnTime}–${prev.autoControl.scheduleOffTime})`;
      }
    } else {
      if (wlcLowCutoffHit && nextPumpState === 'RUNNING') {
        nextPumpState = 'STOPPED';
        nextAutoAction = `WLC Auto-stopped: ${prev.sourceTank.tag} low cutoff`;
      } else if (wlcHighTargetHit && nextPumpState === 'RUNNING') {
        nextPumpState = 'STOPPED';
        nextAutoAction = `WLC Auto-stopped: ${prev.destinationTank.tag} reached ${prev.autoControl.destHighStopPct}%`;
      } else if (
        nextDest <= prev.autoControl.destLowStartPct &&
        nextSource > prev.autoControl.sourceLowCutoffPct + 5 &&
        nextPumpState === 'STOPPED'
      ) {
        nextPumpState = 'RUNNING';
        nextAutoAction = `WLC Auto-started: ${prev.destinationTank.tag} ≤ ${prev.autoControl.destLowStartPct}%`;
      }
    }
  }

  const isTransferring = valvesOpenForTransfer && nextPumpState === 'RUNNING';
  const irlRelayState: 'ON' | 'OFF' = isTransferring ? 'ON' : 'OFF';

  if (isTransferring) {
    if (prev.flowDirection === 'REVERSE') {
      nextDest = Math.max(12, nextDest - 0.55);
      nextSource = Math.min(96, nextSource + 0.55);
    } else {
      nextSource = Math.max(12, nextSource - 0.55);
      nextDest = Math.min(96, nextDest + 0.55);
    }
  }

  // 2. Deterministic House Water Consumption, Short-Period Excess Detection & Quota Cutoff
  let totalHouseDrawLitersThisTick = 0;
  const nextDestHouses = prev.destinationTank.floorUsers.map((house) => {
    if (house.cutoffActive) {
      return { ...house, drawingWater: false, flowRateLpm: 0 };
    }
    const effectiveFlowLpm =
      nextOutlet === 'OPEN' && house.drawingWater && nextDest > 15 ? house.flowRateLpm : 0;
    const drawLiters = Number(((effectiveFlowLpm * tickSec) / 60).toFixed(2));
    totalHouseDrawLitersThisTick += drawLiters;

    const nextDaily = Number((house.dailyLiters + drawLiters).toFixed(1));
    // Rolling short-period accumulation minus steady-baseline drain (0.35 L / tick)
    const nextShortWin = Number(
      Math.max(0, house.shortWindowLiters + drawLiters - 0.35).toFixed(1)
    );

    let nextLimit = house.assignedLimitLiters;
    let nextCutoff: boolean = house.cutoffActive;
    let nextReportId = house.violationReportId;

    if (nextLimit === null && nextShortWin >= house.shortWindowLimitLiters) {
      nextLimit = Math.round(nextDaily + 30);
      nextReportId = nextSeqId('RPT-EXC');
      emittedReports.push({
        id: nextReportId,
        title: `Excess Short-Period Water Notice — ${house.userName}`,
        type: 'Excess Usage Notice',
        date: todayDate,
        equipmentScope: `${prev.blockCode} Block · ${house.userName} (${house.floorLabel})`,
        status: 'Action Required',
        fileSize: 'Live Report',
        blockId: prev.systemId,
        houseId: house.id,
        summary: `${house.userName} drew ${nextShortWin.toFixed(1)} L inside the short monitoring window (limit ${house.shortWindowLimitLiters} L). Assigned hard cap: ${nextLimit} L.`,
        metricsSnapshot: {
          block: `${prev.blockCode} Block`,
          house: house.userName,
          shortWindowLiters: nextShortWin,
          totalConsumedLiters: nextDaily,
          assignedLimitLiters: nextLimit,
        },
        isDemo: true,
      });
      emittedAlarms.push({
        id: nextSeqId('ALM'),
        category: 'EXCESS_WATER_USAGE',
        severity: 'Warning',
        equipmentId: house.unitLabel,
        equipmentName: `${prev.blockCode} Block · ${house.userName}`,
        description: `Excess water used in short window (${nextShortWin.toFixed(0)} L / ${house.shortWindowLimitLiters} L). Report ${nextReportId} issued & limit set to ${nextLimit} L.`,
        timestamp: nowLabel,
        status: 'Active',
        isSimulated: true,
      });
      emittedNotifications.push({
        id: nextSeqId('NOTIF'),
        title: `Excess Water Usage: ${house.userName}`,
        detail: `Burst ${nextShortWin.toFixed(0)} L triggered quota limit ${nextLimit} L.`,
        timestamp: shortTime,
        read: false,
        severity: 'warning',
      });
    }

    if (nextLimit !== null && nextDaily >= nextLimit && !nextCutoff) {
      nextCutoff = true;
      emittedAlarms.push({
        id: nextSeqId('ALM'),
        category: 'EXCESS_WATER_USAGE',
        severity: 'Critical',
        equipmentId: house.unitLabel,
        equipmentName: `${prev.blockCode} Block · ${house.userName}`,
        description: `${house.userName} reached assigned limit (${nextLimit} L). Water supply shut off (0 L/min).`,
        timestamp: nowLabel,
        status: 'Active',
        isSimulated: true,
      });
      emittedNotifications.push({
        id: nextSeqId('NOTIF'),
        title: `Water Cutoff Active: ${house.userName}`,
        detail: `Reached ${nextLimit} L quota limit — no further flow permitted.`,
        timestamp: shortTime,
        read: false,
        severity: 'critical',
      });
    }

    return {
      ...house,
      dailyLiters: nextDaily,
      shortWindowLiters: nextShortWin,
      assignedLimitLiters: nextLimit,
      cutoffActive: nextCutoff,
      drawingWater: nextCutoff ? false : house.drawingWater,
      flowRateLpm: nextCutoff ? 0 : house.flowRateLpm,
      violationReportId: nextReportId,
    };
  });

  if (nextOutlet === 'OPEN' && totalHouseDrawLitersThisTick > 0) {
    const pctDrain = (totalHouseDrawLitersThisTick / prev.destinationTank.capacityLiters) * 100;
    // Scale visible level draw cleanly so live dashboard stays responsive and deterministic
    nextDest = Math.max(15, nextDest - Math.max(0.05, pctDrain * 8));
  }
  if (!isTransferring && nextSource < 74) {
    nextSource = Math.min(78, nextSource + 0.5);
  }

  // Deterministic Electrical Calculations (NO Math.random)
  const voltage = 415;
  const current = nextPumpState === 'RUNNING' && valvesOpenForTransfer ? 11.4 : 0.0;
  const pf = current > 0 ? 0.85 : 0.0;
  const powerKw = computePowerKw(voltage, current, pf);
  const kva = pf > 0 ? Number((powerKw / pf).toFixed(2)) : 0;
  const kwhDelta = powerKw > 0 ? Number((powerKw * (tickSec / 3600)).toFixed(4)) : 0;
  const runtimeDelta = irlRelayState === 'ON' ? Number((tickSec / 3600).toFixed(4)) : 0;

  return {
    system: {
      ...prev,
      suctionValveState: nextSuction,
      dischargeValveState: nextDischarge,
      outletValveState: nextOutlet,
      pumpState: nextPumpState,
      motorState: irlRelayState === 'ON' ? 'ENERGIZED' : 'IDLE',
      irlRelayState,
      supplyVoltageVolts: voltage,
      motorCurrentAmps: current,
      motorPowerKw: powerKw,
      powerFactor: pf,
      energy: {
        ...prev.energy,
        activePowerKw: powerKw,
        apparentPowerKva: kva,
        powerFactor: pf,
        dailyEnergyKwh: Number((prev.energy.dailyEnergyKwh + kwhDelta).toFixed(3)),
        monthlyEnergyKwh: Number((prev.energy.monthlyEnergyKwh + kwhDelta).toFixed(2)),
        estimatedMonthlyCostInr: Math.round((prev.energy.monthlyEnergyKwh + kwhDelta) * 8.5),
        runtimeHoursToday: Number((prev.energy.runtimeHoursToday + runtimeDelta).toFixed(2)),
      },
      lastUpdated: nowLabel,
      sourceTank: {
        ...prev.sourceTank,
        levelPercent: Number(nextSource.toFixed(1)),
      },
      destinationTank: {
        ...prev.destinationTank,
        levelPercent: Number(nextDest.toFixed(1)),
        floorUsers: nextDestHouses,
      },
      autoControl: {
        ...prev.autoControl,
        cyclePhase: nextPhase,
        cycleRemainingSec: nextRemSec,
        lastAutoAction: nextAutoAction,
      },
    },
    emittedAlarms,
    emittedReports,
    emittedNotifications,
  };
}

export function stepSimulatedSystem(prev: ScadaSystemSnapshot, tickSec = 2): ScadaSystemSnapshot {
  return stepSimulatedSystemDetailed(prev, tickSec).system;
}
