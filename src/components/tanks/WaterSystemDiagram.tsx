import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight, Plus, Power, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react';
import type { ValveRole } from '../../app/AppContext';
import type { FlowDirection, PumpRunState, ScadaSystemSnapshot, ValveState } from '../../types/domain';
import { Badge } from '../ui/Badge';

interface WaterSystemDiagramProps {
  system: ScadaSystemSnapshot;
  reducedMotionOverride?: boolean;
  readOnlyControls?: boolean;
  onToggleValve: (role: ValveRole) => void;
  onTogglePump: (nextState: PumpRunState) => void;
  onToggleDirection: (nextDir: FlowDirection) => void;
  onAddHouse?: () => void;
  onRemoveHouse?: (houseId: string) => void;
}

type HoverTarget = 'suction' | 'discharge' | 'outlet' | 'motor' | null;

interface TankGeometryProps {
  x: number;
  y: number;
  width: number;
  height: number;
  levelPercent: number;
  tag: string;
  sensorTag: string;
  clipId: string;
  animateWave: boolean;
  highMarkerPct?: number;
  lowMarkerPct?: number;
}

const IndustrialTankSvg: React.FC<TankGeometryProps> = ({
  x,
  y,
  width,
  height,
  levelPercent,
  tag,
  sensorTag,
  clipId,
  animateWave,
  highMarkerPct = 85,
  lowMarkerPct = 20,
}) => {
  const clamped = Math.max(0, Math.min(100, levelPercent));
  const innerX = x + 4;
  const innerY = y + 18;
  const innerW = width - 8;
  const innerH = height - 24;
  const fillHeight = (innerH * clamped) / 100;
  const waterTopY = innerY + innerH - fillHeight;

  const highY = innerY + innerH * (1 - highMarkerPct / 100);
  const lowY = innerY + innerH * (1 - lowMarkerPct / 100);

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <rect x={innerX} y={innerY} width={innerW} height={innerH} rx={3} />
        </clipPath>
      </defs>

      {/* Concrete plinth / pad */}
      <rect
        x={x - 10}
        y={y + height + 18}
        width={width + 20}
        height={8}
        rx={2}
        fill="#DCE3DD"
        stroke="#C5D0C8"
        strokeWidth={1}
      />

      {/* Structural support legs */}
      <rect x={x + 18} y={y + height} width={10} height={18} fill="#74817B" />
      <rect x={x + width - 28} y={y + height} width={10} height={18} fill="#74817B" />

      {/* Tank inner background */}
      <rect x={innerX} y={innerY} width={innerW} height={innerH} rx={3} fill="#F6F8F6" />

      {/* Clipped water fill with smooth transition and subtle wave */}
      <g clipPath={`url(#${clipId})`}>
        <g
          style={{
            transform: `translateY(${waterTopY}px)`,
            transition: animateWave ? 'transform 650ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
          }}
        >
          <rect x={innerX - 6} y={4} width={innerW + 12} height={innerH + 24} fill="#CDE3E0" />
          <path
            className={animateWave ? 'animate-wave-drift' : ''}
            d="M -48 4 Q -36 0 -24 4 T 0 4 T 24 4 T 48 4 T 72 4 T 96 4 T 120 4 T 144 4 T 168 4 T 192 4 T 224 4 L 224 14 L -48 14 Z"
            transform={`translate(${innerX}, 0)`}
            fill="#9EC8C3"
          />
          <line
            x1={innerX}
            y1={4}
            x2={innerX + innerW}
            y2={4}
            stroke="#4E9B2A"
            strokeWidth={1.6}
          />
        </g>
      </g>

      {/* High / Low auto-control threshold dashed lines */}
      <line
        x1={innerX + 3}
        y1={highY}
        x2={innerX + innerW - 3}
        y2={highY}
        stroke="#D1602D"
        strokeWidth={1}
        strokeDasharray="4 3"
        opacity={0.75}
      />
      <line
        x1={innerX + 3}
        y1={lowY}
        x2={innerX + innerW - 3}
        y2={lowY}
        stroke="#C82820"
        strokeWidth={1}
        strokeDasharray="4 3"
        opacity={0.7}
      />

      {/* Tank outer shell + chamfered dome roof */}
      <path
        d={`
          M ${x} ${y + 18}
          L ${x + 16} ${y + 4}
          L ${x + width - 16} ${y + 4}
          L ${x + width} ${y + 18}
          L ${x + width} ${y + height}
          L ${x} ${y + height}
          Z
        `}
        fill="none"
        stroke="#26343A"
        strokeWidth={2.2}
        strokeLinejoin="round"
      />

      {/* Top manway hatch & breather vent */}
      <rect
        x={x + 24}
        y={y - 4}
        width={26}
        height={8}
        rx={1.5}
        fill="#FFFFFF"
        stroke="#26343A"
        strokeWidth={1.5}
      />
      <line
        x1={x + 37}
        y1={y - 4}
        x2={x + 37}
        y2={y - 10}
        stroke="#26343A"
        strokeWidth={1.5}
      />

      {/* Ultrasonic Level Transmitter */}
      <g transform={`translate(${x + width - 48}, ${y - 19})`}>
        <rect
          x={0}
          y={0}
          width={26}
          height={18}
          rx={2.5}
          fill="#FFFFFF"
          stroke="#26343A"
          strokeWidth={1.5}
        />
        <circle cx={13} cy={9} r={3.5} fill="#4E9B2A" />
        <line x1={13} y1={18} x2={13} y2={23} stroke="#26343A" strokeWidth={2} />
        <text
          x={32}
          y={12}
          className="fill-[#26343A] font-mono text-[10.5px] font-semibold"
        >
          {sensorTag}
        </text>
      </g>

      {/* Vessel tag + live level inside top header plaque */}
      <rect
        x={x + width / 2 - 44}
        y={y + 24}
        width={88}
        height={22}
        rx={3.5}
        fill="#FFFFFF"
        fillOpacity={0.94}
        stroke="#DCE3DD"
        strokeWidth={1}
      />
      <text
        x={x + width / 2}
        y={y + 39}
        textAnchor="middle"
        className="fill-[#26343A] font-mono text-[11px] font-bold"
      >
        {tag} · {clamped.toFixed(0)}%
      </text>
    </g>
  );
};

interface InteractiveValveProps {
  x: number;
  y: number;
  tag: string;
  label: string;
  state: ValveState;
  labelPlacement: 'top' | 'bottom';
  calloutOffsetYOverride?: number;
  compactRadius?: boolean;
  isHovered: boolean;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onClick: () => void;
}

const InteractiveValveSvg: React.FC<InteractiveValveProps> = ({
  x,
  y,
  tag,
  label,
  state,
  labelPlacement,
  calloutOffsetYOverride,
  compactRadius = false,
  isHovered,
  onHoverStart,
  onHoverEnd,
  onClick,
}) => {
  const isOpen = state === 'OPEN';
  const calloutOffsetY =
    calloutOffsetYOverride ?? (labelPlacement === 'top' ? -92 : 40);
  const ringR = compactRadius ? (isHovered ? 24 : 21) : isHovered ? 33 : 29;
  const hitR = compactRadius ? 30 : 38;

  return (
    <g
      transform={`translate(${x}, ${y})`}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Toggle valve ${tag} (${label}), currently ${state}`}
      className="cursor-pointer focus:outline-none"
    >
      <circle cx={0} cy={0} r={hitR} fill="transparent" />
      <circle
        cx={0}
        cy={0}
        r={ringR}
        fill={isOpen ? '#EAF4E4' : '#FDECEA'}
        stroke={isOpen ? '#4E9B2A' : '#C82820'}
        strokeWidth={isHovered ? 2.4 : 1.8}
        strokeDasharray={isOpen ? undefined : '4 2'}
      />

      {/* Bowtie valve body */}
      <polygon
        points={compactRadius ? '-14,-9 0,0 -14,9' : '-18,-11 0,0 -18,11'}
        fill={isOpen ? '#4E9B2A' : '#C82820'}
        stroke="#26343A"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <polygon
        points={compactRadius ? '14,-9 0,0 14,9' : '18,-11 0,0 18,11'}
        fill={isOpen ? '#4E9B2A' : '#C82820'}
        stroke="#26343A"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />

      {/* Stem & motorized actuator (kept compact on gang valves so adjacent floor pipes stay unobstructed) */}
      {!compactRadius && (
        <>
          <line x1={0} y1={0} x2={0} y2={-26} stroke="#26343A" strokeWidth={2.2} />
          <rect
            x={-16}
            y={-44}
            width={32}
            height={18}
            rx={3.5}
            fill="#FFFFFF"
            stroke={isOpen ? '#4E9B2A' : '#C82820'}
            strokeWidth={1.8}
          />
          <circle cx={0} cy={-35} r={4.2} fill={isOpen ? '#4E9B2A' : '#C82820'} />
        </>
      )}

      {!isOpen && (
        <line
          x1={0}
          y1={compactRadius ? -12 : -15}
          x2={0}
          y2={compactRadius ? 12 : 15}
          stroke="#C82820"
          strokeWidth={compactRadius ? 3.4 : 4}
          strokeLinecap="round"
        />
      )}

      {/* Leader line when callout sits cleanly below gang */}
      {calloutOffsetY > 45 && (
        <line
          x1={0}
          y1={compactRadius ? 22 : 30}
          x2={0}
          y2={calloutOffsetY}
          stroke={isOpen ? '#9EC88B' : '#E29E99'}
          strokeWidth={1.4}
          strokeDasharray="3 2"
        />
      )}

      {/* Compact Valve Callout */}
      <g transform={`translate(-58, ${calloutOffsetY})`}>
        <rect
          x={0}
          y={0}
          width={116}
          height={36}
          rx={4}
          fill="#FFFFFF"
          stroke={isOpen ? '#C8DFBD' : '#F3C4C1'}
          strokeWidth={1.3}
        />
        <text
          x={58}
          y={14}
          textAnchor="middle"
          className="fill-[#26343A] font-mono text-[10px] font-bold"
        >
          {tag} · {label}
        </text>
        <text
          x={58}
          y={28}
          textAnchor="middle"
          className={`font-mono text-[9.5px] font-semibold ${
            isOpen ? 'fill-[#3C7B1F]' : 'fill-[#C82820]'
          }`}
        >
          {isOpen ? 'OPEN' : 'CLOSED'}
        </text>
      </g>
    </g>
  );
};

// Interpolate a point along a polyline path given t in [0..1]
function samplePolyline(points: [number, number][], t: number): { x: number; y: number } {
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1][0] - points[i][0];
    const dy = points[i + 1][1] - points[i][1];
    const len = Math.hypot(dx, dy);
    segLengths.push(len);
    total += len;
  }
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < segLengths.length; i++) {
    if (target <= segLengths[i] || i === segLengths.length - 1) {
      const frac = segLengths[i] > 0 ? target / segLengths[i] : 0;
      return {
        x: points[i][0] + (points[i + 1][0] - points[i][0]) * frac,
        y: points[i][1] + (points[i + 1][1] - points[i][1]) * frac,
      };
    }
    target -= segLengths[i];
  }
  return { x: points[0][0], y: points[0][1] };
}

const SUCTION_PTS: [number, number][] = [
  [212, 304],
  [334, 304],
];
const DISCHARGE_PTS: [number, number][] = [
  [356, 280],
  [356, 122],
  [688, 122],
  [688, 178],
];

export const WaterSystemDiagram: React.FC<WaterSystemDiagramProps> = ({
  system,
  reducedMotionOverride = false,
  readOnlyControls = false,
  onToggleValve,
  onTogglePump,
  onToggleDirection,
  onAddHouse,
  onRemoveHouse,
}) => {
  const reduceMotion = Boolean(reducedMotionOverride);
  const uid = useId().replace(/:/g, '');

  const [hovered, setHovered] = useState<HoverTarget>(null);
  const hoverClearTimer = useRef<number | null>(null);

  const startHover = (target: HoverTarget) => {
    if (readOnlyControls) return;
    if (hoverClearTimer.current) {
      window.clearTimeout(hoverClearTimer.current);
      hoverClearTimer.current = null;
    }
    setHovered(target);
  };

  const scheduleHoverEnd = () => {
    if (hoverClearTimer.current) window.clearTimeout(hoverClearTimer.current);
    hoverClearTimer.current = window.setTimeout(() => {
      setHovered(null);
    }, 160);
  };

  const isSuctionOpen = system.suctionValveState === 'OPEN';
  const isDischargeOpen = system.dischargeValveState === 'OPEN';
  const isOutletOpen = system.outletValveState === 'OPEN';
  const isPumpRunning = system.pumpState === 'RUNNING';
  const isReverse = system.flowDirection === 'REVERSE';

  const isTransferFlowTarget = isPumpRunning && isSuctionOpen && isDischargeOpen;

  // Fluid mechanics smooth acceleration/deceleration & centered spinning + impeller
  const [animState, setAnimState] = useState({
    flowVelocity: isTransferFlowTarget ? 1 : 0,
    wavefront: isTransferFlowTarget ? 1 : 0,
    phase: 0,
    impellerAngle: 0,
    outletVelocity: isOutletOpen ? 1 : 0,
    outletPhase: 0,
  });

  const targetsRef = useRef({
    transferActive: isTransferFlowTarget,
    pumpRunning: isPumpRunning,
    reverse: isReverse,
    outletActive: isOutletOpen,
    reduceMotion,
  });

  useEffect(() => {
    targetsRef.current = {
      transferActive: isTransferFlowTarget,
      pumpRunning: isPumpRunning,
      reverse: isReverse,
      outletActive: isOutletOpen,
      reduceMotion,
    };
  }, [isOutletOpen, isPumpRunning, isReverse, isTransferFlowTarget, reduceMotion]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const t = targetsRef.current;

      setAnimState((prev) => {
        if (t.reduceMotion) {
          return {
            flowVelocity: t.transferActive ? 1 : 0,
            wavefront: t.transferActive ? 1 : 0,
            phase: prev.phase,
            impellerAngle: prev.impellerAngle,
            outletVelocity: t.outletActive ? 1 : 0,
            outletPhase: prev.outletPhase,
          };
        }

        // Gradual fluid ramp-up (inertia) & coast-down (momentum decay)
        const targetVel = t.transferActive ? 1 : 0;
        const accelRate = targetVel > prev.flowVelocity ? 0.85 : 1.35;
        const nextVel =
          prev.flowVelocity + (targetVel - prev.flowVelocity) * Math.min(1, dt * accelRate);
        const clampedVel = Math.abs(nextVel - targetVel) < 0.005 ? targetVel : nextVel;

        // Wavefront advances smoothly along pipe when fluid starts
        const targetFront = t.transferActive ? 1 : 0;
        const frontRate = targetFront > prev.wavefront ? 0.75 : 2.2;
        const rawFront =
          prev.wavefront + (targetFront - prev.wavefront) * Math.min(1, dt * frontRate);
        const nextFront = Math.abs(rawFront - targetFront) < 0.005 ? targetFront : rawFront;

        // Impeller spins visibly whenever pump is running (180 deg/s prevents strobe aliasing)
        const targetSpin = t.pumpRunning ? (t.transferActive ? 1 : 0.6) : 0;
        const dirSign = t.reverse ? -1 : 1;
        const spinVel = Math.max(clampedVel * 0.85, targetSpin);
        const nextAngle =
          spinVel > 0.005
            ? (prev.impellerAngle + dirSign * spinVel * 180 * dt) % 360
            : prev.impellerAngle;

        // Particle progression along pipes
        const nextPhase =
          clampedVel > 0.005
            ? (prev.phase + dirSign * clampedVel * 0.28 * dt + 10) % 1
            : prev.phase;

        // Outlet floor distribution fluid ramp (clamped to exact 0/1 to stop idle 60fps churn)
        const targetOutVel = t.outletActive ? 1 : 0;
        const rawOutVel =
          prev.outletVelocity + (targetOutVel - prev.outletVelocity) * Math.min(1, dt * 1.35);
        const nextOutVel = Math.abs(rawOutVel - targetOutVel) < 0.005 ? targetOutVel : rawOutVel;
        const nextOutPhase =
          nextOutVel > 0.005 ? (prev.outletPhase + nextOutVel * 0.34 * dt) % 1 : prev.outletPhase;

        if (
          clampedVel === prev.flowVelocity &&
          nextFront === prev.wavefront &&
          nextAngle === prev.impellerAngle &&
          nextPhase === prev.phase &&
          nextOutVel === prev.outletVelocity &&
          nextOutPhase === prev.outletPhase
        ) {
          return prev;
        }

        return {
          flowVelocity: clampedVel,
          wavefront: nextFront,
          phase: nextPhase,
          impellerAngle: nextAngle,
          outletVelocity: nextOutVel,
          outletPhase: nextOutPhase,
        };
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const suctionPath = 'M 212 304 L 334 304';
  const dischargePath = 'M 356 280 L 356 122 L 688 122 L 688 178';

  const sourceLiters = Math.round(
    (system.sourceTank.levelPercent / 100) * system.sourceTank.capacityLiters
  );
  const destLiters = Math.round(
    (system.destinationTank.levelPercent / 100) * system.destinationTank.capacityLiters
  );

  // Configured houses connected to the roof tank (empty by default until added)
  const houses = system.destinationTank.floorUsers;
  const housePipeYs = houses.map((_, i) => 164 + i * 34);
  const svgHeight = Math.max(475, houses.length > 5 ? 190 + houses.length * 36 : 475);
  const svgWidth = houses.length > 0 ? 1080 : 840;

  // Compute suction & discharge particle coordinates
  const suctionParticles = [0, 0.33, 0.66].map((offset) =>
    samplePolyline(SUCTION_PTS, (animState.phase + offset) % 1)
  );
  const dischargeParticles = [0, 0.2, 0.4, 0.6, 0.8].map((offset) => {
    const pos = (animState.phase + offset) % 1;
    return { pos, pt: samplePolyline(DISCHARGE_PTS, pos) };
  });

  // Compact hover popover positions placed in open grid space (never blocking valves or pump +)
  const hoverPopoverPos: Record<Exclude<HoverTarget, null>, { left: string; top: string }> = {
    suction: { left: '24.8%', top: '31%' },
    discharge: { left: '48%', top: '28%' },
    outlet: { left: '78%', top: '12%' },
    motor: { left: '43.5%', top: '42%' },
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
      {/* Diagram top metadata header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E9E4] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-xs font-semibold text-[#26343A]">
            {system.systemId}
          </span>
          <span className="text-xs text-[#74817B]">·</span>
          <span className="text-xs font-medium text-[#26343A]">{system.systemName}</span>
          <Badge
            tone={
              animState.flowVelocity > 0.08
                ? 'green'
                : !isSuctionOpen || !isDischargeOpen
                  ? 'red'
                  : 'orange'
            }
            dot
          >
            {animState.flowVelocity > 0.08
              ? `${isReverse ? 'Reverse' : 'Forward'} Flow (${Math.round(animState.flowVelocity * 100)}%)`
              : !isSuctionOpen || !isDischargeOpen
                ? 'Line Valve Blocked'
                : 'Pump Idle'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#74817B]">
          <span className="font-medium text-[#D1602D]">
            Hover over Valves or Motor for instant controls
          </span>
          <span className="font-mono tabular-nums">Updated {system.lastUpdated}</span>
        </div>
      </div>

      {/* Large-Scale Interactive SVG Schematic + Anchored Hover Popovers */}
      <div className="scada-grid-bg relative overflow-x-auto px-3 py-4">
        <div className="relative mx-auto min-w-[700px] lg:min-w-0 max-w-[1120px]">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="block w-full select-none"
            role="img"
            aria-label="Interactive dual-tank water transfer SCADA schematic"
          >
            {/* Corner P&ID Title Block */}
            <g transform="translate(18, 16)">
              <rect
                x={0}
                y={0}
                width={266}
                height={38}
                rx={4}
                fill="#FFFFFF"
                stroke="#DCE3DD"
                strokeWidth={1.1}
              />
              <text x={11} y={16} className="fill-[#26343A] font-mono text-[10.5px] font-semibold">
                {system.blockCode.toUpperCase()} · {system.operatingMode} · {system.flowDirection}
              </text>
              <text x={11} y={30} className="fill-[#74817B] font-mono text-[9.5px]">
                {system.dataSource === 'LIVE_HARDWARE' ? 'LIVE STREAM' : 'DUAL-TANK SYSTEM'}
              </text>
            </g>

            {/* Main Suction & Discharge Pipe Casings */}
            <path d={suctionPath} fill="none" stroke="#26343A" strokeWidth={16} strokeLinejoin="round" />
            <path d={dischargePath} fill="none" stroke="#26343A" strokeWidth={16} strokeLinejoin="round" />

            {/* Pipe Inner Bores */}
            <path
              d={suctionPath}
              fill="none"
              stroke={isSuctionOpen ? '#E8F1ED' : '#F8E3E2'}
              strokeWidth={10}
              strokeLinejoin="round"
            />
            <path
              d={dischargePath}
              fill="none"
              stroke={isDischargeOpen ? '#E8F1ED' : '#F8E3E2'}
              strokeWidth={10}
              strokeLinejoin="round"
            />

            {/* Fluid-Mechanics Gradual Water Column Fill inside Pipes */}
            {animState.flowVelocity > 0.02 && (
              <>
                <path
                  d={suctionPath}
                  fill="none"
                  stroke="#B8DAD5"
                  strokeWidth={10}
                  opacity={Math.min(1, animState.flowVelocity * 1.15)}
                />
                <path
                  d={dischargePath}
                  fill="none"
                  stroke="#B8DAD5"
                  strokeWidth={10}
                  pathLength={100}
                  strokeDasharray="100"
                  strokeDashoffset={
                    isReverse
                      ? -(1 - animState.wavefront) * 100
                      : (1 - animState.wavefront) * 100
                  }
                  opacity={Math.min(1, animState.flowVelocity * 1.15)}
                />
              </>
            )}

            {/* Flanged Pipe Joints */}
            {[
              { x: 222, y: 304, vertical: true },
              { x: 320, y: 304, vertical: true },
              { x: 356, y: 264, vertical: false },
              { x: 446, y: 122, vertical: true },
              { x: 586, y: 122, vertical: true },
              { x: 688, y: 158, vertical: false },
            ].map((flange, idx) =>
              flange.vertical ? (
                <rect
                  key={idx}
                  x={flange.x - 2.5}
                  y={flange.y - 11}
                  width={5}
                  height={22}
                  rx={1}
                  fill="#FFFFFF"
                  stroke="#26343A"
                  strokeWidth={1.3}
                />
              ) : (
                <rect
                  key={idx}
                  x={flange.x - 11}
                  y={flange.y - 2.5}
                  width={22}
                  height={5}
                  rx={1}
                  fill="#FFFFFF"
                  stroke="#26343A"
                  strokeWidth={1.3}
                />
              )
            )}

            {/* Tank 2 internal drop pipe */}
            <line
              x1={688}
              y1={154}
              x2={688}
              y2={216}
              stroke="#55625C"
              strokeWidth={4.5}
              strokeDasharray="4 2"
            />

            {/* Fluid-Mechanics Gradual Moving Flow Particles (Suction & Discharge) */}
            {animState.flowVelocity > 0.03 && !reduceMotion && (
              <g opacity={Math.min(1, animState.flowVelocity * 1.2)}>
                {suctionParticles.map((pt, idx) => (
                  <circle key={`sp-${idx}`} cx={pt.x} cy={pt.y} r={3.8} fill="#4E9B2A" />
                ))}
                {dischargeParticles.map(({ pos, pt }, idx) => {
                  const visible = isReverse
                    ? pos >= 1 - animState.wavefront
                    : pos <= animState.wavefront;
                  if (!visible) return null;
                  return <circle key={`dp-${idx}`} cx={pt.x} cy={pt.y} r={3.8} fill="#4E9B2A" />;
                })}
              </g>
            )}

            {/* Directional Flow Chevrons (Flip dynamically when Reverse!) */}
            {[424, 618].map((cx) => (
              <g
                key={cx}
                transform={`translate(${cx}, 100) ${isReverse ? 'scale(-1, 1)' : ''}`}
              >
                <path
                  d="M -6 -4 L 0 0 L -6 4 M 2 -4 L 8 0 L 2 4"
                  fill="none"
                  stroke={
                    animState.flowVelocity > 0.08
                      ? '#4E9B2A'
                      : isDischargeOpen
                        ? '#74817B'
                        : '#C82820'
                  }
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}

            {/* Left Tank: Underground Sump Tank */}
            <IndustrialTankSvg
              x={52}
              y={132}
              width={160}
              height={204}
              levelPercent={system.sourceTank.levelPercent}
              tag={system.sourceTank.tag}
              sensorTag={system.sourceTank.sensorTag}
              clipId={`clip-src-${uid}`}
              animateWave={!reduceMotion}
              highMarkerPct={90}
              lowMarkerPct={system.autoControl.sourceLowCutoffPct}
            />

            {/* Right Tank: Overhead Terrace Tank */}
            <IndustrialTankSvg
              x={608}
              y={132}
              width={160}
              height={204}
              levelPercent={system.destinationTank.levelPercent}
              tag={system.destinationTank.tag}
              sensorTag={system.destinationTank.sensorTag}
              clipId={`clip-dst-${uid}`}
              animateWave={!reduceMotion}
              highMarkerPct={system.autoControl.destHighStopPct}
              lowMarkerPct={system.autoControl.destLowStartPct}
            />

            {/* Dynamically Configured House Pipes from Roof Tank (only shown when houses are added) */}
            {houses.map((house, idx) => {
              const pipeY = housePipeYs[idx];
              const isCutOff = Boolean(house.cutoffActive);
              const isFlowingHouse =
                isOutletOpen &&
                !isCutOff &&
                Boolean(house.drawingWater) &&
                animState.outletVelocity > 0.04;

              const pipeStartX = 768;
              const pipeEndX = 918;
              const particleX =
                pipeStartX + ((animState.outletPhase + idx * 0.17) % 1) * (pipeEndX - pipeStartX);

              return (
                <g key={house.id}>
                  <line
                    x1={pipeStartX}
                    y1={pipeY}
                    x2={pipeEndX}
                    y2={pipeY}
                    stroke="#26343A"
                    strokeWidth={10}
                  />
                  <line
                    x1={pipeStartX}
                    y1={pipeY}
                    x2={pipeEndX}
                    y2={pipeY}
                    stroke={!isOutletOpen || isCutOff ? '#F8E3E2' : '#CBE2DE'}
                    strokeWidth={6}
                  />
                  <rect
                    x={pipeStartX - 1}
                    y={pipeY - 7}
                    width={4}
                    height={14}
                    rx={1}
                    fill="#FFFFFF"
                    stroke="#26343A"
                    strokeWidth={1.2}
                  />
                  {isFlowingHouse && !reduceMotion && (
                    <circle
                      cx={particleX}
                      cy={pipeY}
                      r={2.8}
                      fill="#4E9B2A"
                      opacity={Math.min(1, animState.outletVelocity * 1.15)}
                    />
                  )}
                  <g transform={`translate(${pipeEndX + 6}, ${pipeY - 13})`}>
                    <rect
                      x={0}
                      y={0}
                      width={142}
                      height={26}
                      rx={4}
                      fill={isCutOff ? '#FDECEA' : isFlowingHouse ? '#EAF4E4' : '#FFFFFF'}
                      stroke={isCutOff ? '#C82820' : isFlowingHouse ? '#4E9B2A' : '#DCE3DD'}
                      strokeWidth={1.2}
                    />
                    <circle
                      cx={11}
                      cy={13}
                      r={3.2}
                      fill={
                        !isOutletOpen || isCutOff
                          ? '#C82820'
                          : isFlowingHouse
                            ? '#4E9B2A'
                            : '#9AA69F'
                      }
                    />
                    <text
                      x={20}
                      y={16.5}
                      className="fill-[#26343A] font-mono text-[10px] font-semibold"
                    >
                      {isCutOff
                        ? `${house.userName} · CUTOFF`
                        : house.floorLabel
                          ? `${house.userName} · ${house.floorLabel}`
                          : house.userName}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* VLV-103 Outlet Control Linkage (only rendered when houses exist on the tank) */}
            {houses.length > 0 && (
              <>
                {houses.length > 1 && (
                  <line
                    x1={842}
                    y1={housePipeYs[0]}
                    x2={842}
                    y2={housePipeYs[houses.length - 1]}
                    stroke={isOutletOpen ? '#4E9B2A' : '#C82820'}
                    strokeWidth={2.5}
                    strokeDasharray="3 2"
                  />
                )}
                <InteractiveValveSvg
                  x={842}
                  y={housePipeYs[Math.floor((houses.length - 1) / 2)]}
                  tag="VLV-103"
                  label="Houses"
                  state={system.outletValveState}
                  labelPlacement="bottom"
                  calloutOffsetYOverride={Math.max(46, houses.length * 20)}
                  compactRadius
                  isHovered={hovered === 'outlet'}
                  onHoverStart={() => startHover('outlet')}
                  onHoverEnd={scheduleHoverEnd}
                  onClick={() => {
                    if (!readOnlyControls) onToggleValve('outlet');
                  }}
                />
              </>
            )}

            {/* Pump & Motor Skid Assembly (Hoverable + True Centered Spinning + Symbol!) */}
            <g
              transform="translate(328, 266)"
              onMouseEnter={() => startHover('motor')}
              onMouseLeave={scheduleHoverEnd}
              onClick={(e) => {
                e.currentTarget.blur();
                if (!readOnlyControls) onTogglePump(isPumpRunning ? 'STOPPED' : 'RUNNING');
              }}
              role="button"
              tabIndex={0}
              aria-label={`Motor and Pump control, currently ${system.pumpState}`}
              className="cursor-pointer focus:outline-none"
            >
              {/* Invisible hover padding */}
              <rect x={-10} y={-8} width={162} height={82} fill="transparent" />

              {/* Skid Baseplate */}
              <rect
                x={0}
                y={56}
                width={142}
                height={9}
                rx={1.5}
                fill="#55625C"
                stroke={hovered === 'motor' ? '#4E9B2A' : '#26343A'}
                strokeWidth={hovered === 'motor' ? 2 : 1.3}
              />

              {/* Centrifugal Pump Volute */}
              <circle
                cx={28}
                cy={38}
                r={24}
                fill="#FFFFFF"
                stroke={hovered === 'motor' ? '#4E9B2A' : '#26343A'}
                strokeWidth={hovered === 'motor' ? 2.6 : 2.2}
              />
              <circle
                cx={28}
                cy={38}
                r={17}
                fill={isPumpRunning ? '#EAF4E4' : '#F6F8F6'}
                stroke={isPumpRunning ? '#4E9B2A' : '#9AA69F'}
                strokeWidth={1.6}
              />

              {/* True-Centered Spinning "+" Impeller Symbol with directional tip marker */}
              <g transform="translate(28, 38)">
                <g transform={`rotate(${animState.impellerAngle})`}>
                  <line
                    x1={-12}
                    y1={0}
                    x2={12}
                    y2={0}
                    stroke={isPumpRunning ? '#26343A' : '#55625C'}
                    strokeWidth={3.2}
                    strokeLinecap="round"
                  />
                  <line
                    x1={0}
                    y1={-12}
                    x2={0}
                    y2={12}
                    stroke={isPumpRunning ? '#4E9B2A' : '#55625C'}
                    strokeWidth={3.2}
                    strokeLinecap="round"
                  />
                  <circle cx={0} cy={-10.5} r={2.4} fill={isPumpRunning ? '#D1602D' : '#74817B'} />
                  <circle cx={0} cy={0} r={3.5} fill="#26343A" />
                </g>
              </g>

              {/* Shaft coupling */}
              <rect
                x={52}
                y={32}
                width={17}
                height={12}
                rx={1}
                fill="#DCE3DD"
                stroke="#26343A"
                strokeWidth={1.4}
              />

              {/* 3-Phase Induction Motor Body */}
              <rect
                x={69}
                y={16}
                width={64}
                height={40}
                rx={3}
                fill="#FFFFFF"
                stroke={hovered === 'motor' ? '#4E9B2A' : '#26343A'}
                strokeWidth={hovered === 'motor' ? 2.6 : 2.2}
              />
              {[23, 29, 35, 41, 47].map((finY) => (
                <line key={finY} x1={75} y1={finY} x2={120} y2={finY} stroke="#B5C0B8" strokeWidth={1.2} />
              ))}
              <rect
                x={88}
                y={7}
                width={22}
                height={9}
                rx={1}
                fill="#F1F4F1"
                stroke="#26343A"
                strokeWidth={1.3}
              />
              <circle
                cx={124}
                cy={24}
                r={4}
                fill={system.motorState === 'ENERGIZED' ? '#4E9B2A' : '#D1602D'}
              />
            </g>

            {/* Motor Electrical & Pump Telemetry Plaque */}
            <g transform="translate(302, 348)">
              <rect
                x={0}
                y={0}
                width={206}
                height={88}
                rx={5}
                fill="#FFFFFF"
                stroke="#DCE3DD"
                strokeWidth={1.3}
              />
              <text x={11} y={18} className="fill-[#26343A] font-mono text-[10.5px] font-bold">
                MTR-101 / PMP-101 (Hover)
              </text>
              <text x={11} y={36} className="fill-[#55625C] text-[10.5px]">
                State:{' '}
                <tspan
                  className={
                    isPumpRunning ? 'fill-[#3C7B1F] font-semibold' : 'fill-[#D1602D] font-semibold'
                  }
                >
                  {system.pumpState} · {system.flowDirection}
                </tspan>
              </text>
              <text x={11} y={55} className="fill-[#26343A] font-mono text-[11px] font-semibold">
                {system.supplyVoltageVolts} V · {system.motorCurrentAmps.toFixed(1)} A ·{' '}
                {system.motorPowerKw.toFixed(2)} kW
              </text>
              <text x={11} y={73} className="fill-[#74817B] font-mono text-[9.5px]">
                PF {system.powerFactor.toFixed(2)} · {system.operatingMode} CONTROL
              </text>
            </g>

            {/* Suction & Transfer Interactive Valves */}
            <InteractiveValveSvg
              x={268}
              y={304}
              tag="VLV-101"
              label="Suction"
              state={system.suctionValveState}
              labelPlacement="top"
              isHovered={hovered === 'suction'}
              onHoverStart={() => startHover('suction')}
              onHoverEnd={scheduleHoverEnd}
              onClick={() => {
                if (!readOnlyControls) onToggleValve('suction');
              }}
            />

            <InteractiveValveSvg
              x={518}
              y={122}
              tag="VLV-102"
              label="Transfer"
              state={system.dischargeValveState}
              labelPlacement="top"
              isHovered={hovered === 'discharge'}
              onHoverStart={() => startHover('discharge')}
              onHoverEnd={scheduleHoverEnd}
              onClick={() => {
                if (!readOnlyControls) onToggleValve('discharge');
              }}
            />

            {/* Tank 1 Organized Telemetry Callout */}
            <g transform="translate(40, 366)">
              <rect
                x={0}
                y={0}
                width={202}
                height={70}
                rx={5}
                fill="#FFFFFF"
                stroke="#DCE3DD"
                strokeWidth={1.3}
              />
              <text x={11} y={18} className="fill-[#26343A] text-[11px] font-semibold">
                {system.sourceTank.name}
              </text>
              <text x={11} y={38} className="fill-[#26343A] font-mono text-[14px] font-bold">
                {system.sourceTank.levelPercent.toFixed(1)}%
              </text>
              <text x={72} y={38} className="fill-[#74817B] font-mono text-[10px]">
                {sourceLiters.toLocaleString()} / {system.sourceTank.capacityLiters.toLocaleString()} L
              </text>
              <text x={11} y={56} className="fill-[#74817B] font-mono text-[9.5px]">
                {system.sourceTank.sensorTag} · Cutoff {system.autoControl.sourceLowCutoffPct}%
              </text>
            </g>

            {/* Tank 2 Organized Telemetry Callout */}
            <g transform="translate(588, 366)">
              <rect
                x={0}
                y={0}
                width={202}
                height={70}
                rx={5}
                fill="#FFFFFF"
                stroke="#DCE3DD"
                strokeWidth={1.3}
              />
              <text x={11} y={18} className="fill-[#26343A] text-[11px] font-semibold">
                {system.destinationTank.name}
              </text>
              <text x={11} y={38} className="fill-[#26343A] font-mono text-[14px] font-bold">
                {system.destinationTank.levelPercent.toFixed(1)}%
              </text>
              <text x={72} y={38} className="fill-[#74817B] font-mono text-[10px]">
                {destLiters.toLocaleString()} / {system.destinationTank.capacityLiters.toLocaleString()} L
              </text>
              <text x={11} y={56} className="fill-[#74817B] font-mono text-[9.5px]">
                Start {system.autoControl.destLowStartPct}% · Stop {system.autoControl.destHighStopPct}%
              </text>
            </g>
          </svg>

          {/* Compact Slim Hover Quick-Control Pill (positioned in open space, never blocking hardware) */}
          {hovered && !readOnlyControls && (
            <div
              onMouseEnter={() => startHover(hovered)}
              onMouseLeave={scheduleHoverEnd}
              style={{
                left: hoverPopoverPos[hovered].left,
                top: hoverPopoverPos[hovered].top,
              }}
              className="absolute z-20 -translate-x-1/2 rounded-md border border-[#C8DFBD] bg-white px-2.5 py-1.5 shadow-md"
            >
              {hovered === 'motor' ? (
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="font-mono text-[10px] font-bold text-[#26343A]">MTR-101</span>
                  <button
                    type="button"
                    onClick={() => onTogglePump(isPumpRunning ? 'STOPPED' : 'RUNNING')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold text-white transition-colors ${
                      isPumpRunning
                        ? 'bg-[#C82820] hover:bg-[#A82019]'
                        : 'bg-[#4E9B2A] hover:bg-[#408122]'
                    }`}
                  >
                    <Power className="h-2.5 w-2.5" />
                    {isPumpRunning ? 'Stop' : 'Start'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleDirection(isReverse ? 'FORWARD' : 'REVERSE')}
                    className="inline-flex items-center gap-1 rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2 py-1 text-[10px] font-semibold text-[#26343A] hover:border-[#4E9B2A]"
                  >
                    <ArrowLeftRight className="h-2.5 w-2.5 text-[#D1602D]" />
                    {isReverse ? 'Forward' : 'Reverse'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="font-mono text-[10px] font-bold text-[#26343A]">
                    {hovered === 'suction'
                      ? 'VLV-101'
                      : hovered === 'discharge'
                        ? 'VLV-102'
                        : 'VLV-103'}
                  </span>
                  {(() => {
                    const current =
                      hovered === 'suction'
                        ? system.suctionValveState
                        : hovered === 'discharge'
                          ? system.dischargeValveState
                          : system.outletValveState;
                    const isOpen = current === 'OPEN';
                    return (
                      <button
                        type="button"
                        onClick={() => onToggleValve(hovered)}
                        className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold text-white transition-colors ${
                          isOpen
                            ? 'bg-[#C82820] hover:bg-[#A82019]'
                            : 'bg-[#4E9B2A] hover:bg-[#408122]'
                        }`}
                      >
                        {isOpen ? (
                          <>
                            <ToggleRight className="h-3 w-3" />
                            Close
                          </>
                        ) : (
                          <>
                            <ToggleLeft className="h-3 w-3" />
                            Open
                          </>
                        )}
                      </button>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Connected Houses Section (starts empty until houses are added) */}
      <div className="border-t border-[#E3E9E4] bg-[#FAFBF9] px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2EE] pb-2.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold text-[#26343A]">
              {system.destinationTank.tag}
            </span>
            <span className="text-xs font-medium text-[#26343A]">Connected Houses</span>
            <Badge tone={houses.length > 0 ? 'green' : 'neutral'}>{houses.length}</Badge>
          </div>
          {onAddHouse && (
            <button
              type="button"
              onClick={onAddHouse}
              className="inline-flex items-center gap-1 rounded-md border border-[#C8DFBD] bg-white px-2.5 py-1 text-xs font-semibold text-[#3C7B1F] transition-colors hover:bg-[#EAF4E4]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add House
            </button>
          )}
        </div>

        {houses.length === 0 ? (
          <p className="py-3 text-center text-xs text-[#74817B]">
            No houses connected to {system.destinationTank.name}. Click <strong>Add House</strong> to
            attach house outlets.
          </p>
        ) : (
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {houses.map((fu) => (
              <div
                key={fu.id}
                className={`rounded border px-2.5 py-2 text-[10.5px] ${
                  fu.cutoffActive
                    ? 'border-[#F3C4C1] bg-[#FDECEA]'
                    : fu.drawingWater
                      ? 'border-[#C8DFBD] bg-[#EAF4E4]/65'
                      : 'border-[#E3E9E4] bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-[#26343A]">{fu.userName}</span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        fu.cutoffActive
                          ? 'bg-[#C82820]'
                          : fu.drawingWater
                            ? 'bg-[#4E9B2A]'
                            : 'bg-[#9AA69F]'
                      }`}
                    />
                    {onRemoveHouse && (
                      <button
                        type="button"
                        onClick={() => onRemoveHouse(fu.id)}
                        title={`Remove ${fu.userName}`}
                        className="rounded p-0.5 text-[#74817B] hover:bg-[#FDECEA] hover:text-[#C82820]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {fu.floorLabel && (
                  <p className="truncate text-[10px] text-[#55625C]">{fu.floorLabel}</p>
                )}
                <p className="mt-0.5 font-mono text-[9.5px] text-[#74817B]">
                  {fu.cutoffActive
                    ? 'CUTOFF · 0 L/m'
                    : `${fu.flowRateLpm.toFixed(1)} L/m · ${fu.dailyLiters.toFixed(0)} L`}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
