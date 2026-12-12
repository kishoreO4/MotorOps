import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchContentRef,
} from 'react-zoom-pan-pinch';
import {
  Plus,
  Power,
  RotateCcw,
  ToggleLeft,
  ToggleRight,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ValveRole } from '../../app/AppContext';
import { formatCurrentMa } from '../../utils/waterMetrics';
import type {
  CustomTankFlowItem,
  FlowDirection,
  PumpRunState,
  ScadaSystemSnapshot,
  ValveState,
} from '../../types/domain';

const SCHEMATIC_WHEEL_CONFIG = {
  step: 0.0025,
  wheelDisabled: false,
  touchPadDisabled: false,
  activationKeys: (keys: string[]) => keys.includes('Control') || keys.includes('Meta'),
};

const SCHEMATIC_PINCH_CONFIG = {
  step: 5,
  disabled: false,
  allowPanning: true,
};

const SCHEMATIC_DOUBLE_CLICK_CONFIG = { disabled: true };

const SCHEMATIC_ZOOM_ANIMATION_CONFIG = { size: 0.15, animationTime: 160 };

const SCHEMATIC_CONTENT_STYLE: React.CSSProperties = { width: '100%' };
import {
  getTankModelsForCount,
  resolveTankModel,
} from '../../utils/tankModels';
import { Badge } from '../ui/Badge';

interface WaterSystemDiagramProps {
  system: ScadaSystemSnapshot;
  reducedMotionOverride?: boolean;
  readOnlyControls?: boolean;
  onToggleValve: (role: ValveRole) => void;
  onToggleCustomValve?: (valveId: string, nextState: ValveState) => void;
  onTogglePump: (nextState: PumpRunState) => void;
  onToggleDirection: (nextDir: FlowDirection) => void;
  onAddHouse?: () => void;
  onRemoveHouse?: (houseId: string) => void;
}

type HoverTarget =
  | { kind: 'suction' }
  | { kind: 'discharge' }
  | { kind: 'outlet' }
  | { kind: 'customValve'; valveId: string }
  | { kind: 'motor' }
  | { kind: 'sourceTank' }
  | { kind: 'reserveTank' }
  | { kind: 'destTank' }
  | { kind: 'house'; houseId: string }
  | null;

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
  isHovered?: boolean;
  onHoverStart?: () => void;
  onHoverEnd?: () => void;
  onTapInspect?: () => void;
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
  isHovered = false,
  onHoverStart,
  onHoverEnd,
  onTapInspect,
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
    <g
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      onClick={(e) => {
        e.currentTarget.blur();
        onTapInspect?.();
      }}
      className="cursor-pointer"
    >
      <rect
        x={x - 12}
        y={y - 22}
        width={width + 24}
        height={height + 50}
        rx={6}
        fill="transparent"
      />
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
        stroke={isHovered ? '#4E9B2A' : '#26343A'}
        strokeWidth={isHovered ? 2.8 : 2.2}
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
        x={x + width / 2 - 53}
        y={y + 24}
        width={106}
        height={22}
        rx={3.5}
        fill="#FFFFFF"
        fillOpacity={0.94}
        stroke="#DCE3DD"
        strokeWidth={1}
      />
      <text
        x={x + width / 2}
        y={y + 38.5}
        textAnchor="middle"
        className="fill-[#26343A] font-mono text-[10.5px] font-bold"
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
  calloutOffsetXOverride?: number;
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
  calloutOffsetXOverride,
  calloutOffsetYOverride,
  compactRadius = false,
  isHovered,
  onHoverStart,
  onHoverEnd,
  onClick,
}) => {
  const isOpen = state === 'OPEN';
  const calloutOffsetX = calloutOffsetXOverride ?? -58;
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
      <g transform={`translate(${calloutOffsetX}, ${calloutOffsetY})`}>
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

export const WaterSystemDiagram: React.FC<WaterSystemDiagramProps> = ({
  system,
  reducedMotionOverride = false,
  readOnlyControls = false,
  onToggleValve,
  onToggleCustomValve,
  onTogglePump,
  onToggleDirection: _onToggleDirection,
  onAddHouse,
  onRemoveHouse,
}) => {
  const reduceMotion = Boolean(reducedMotionOverride);
  const uid = useId().replace(/:/g, '');

  const [hovered, setHovered] = useState<HoverTarget>(null);
  const [zoom, setZoom] = useState<number>(1);
  const isZoomedRef = useRef<boolean>(false);
  const zoomWrapperRef = useRef<ReactZoomPanPinchContentRef | null>(null);
  const zoomReadoutRef = useRef<HTMLSpanElement | null>(null);
  const zoomSyncTimerRef = useRef<number | null>(null);
  const hoverClearTimer = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isZoomed = zoom > 1.01;
  const panningConfig = useMemo(
    () => ({
      disabled: !isZoomed,
      releaseAtBounds: true,
      velocityDisabled: true,
      suppressClickAfterPan: true,
    }),
    [isZoomed],
  );
  const wrapperStyle = useMemo<React.CSSProperties>(
    () => ({
      width: '100%',
      maxWidth: '1120px',
      touchAction: isZoomed ? 'none' : 'pan-y',
      cursor: isZoomed ? 'grab' : 'default',
    }),
    [isZoomed],
  );

  useEffect(() => {
    return () => {
      if (zoomSyncTimerRef.current) {
        window.clearTimeout(zoomSyncTimerRef.current);
      }
    };
  }, []);

  const syncZoomIndicator = (scale: number) => {
    const rounded = scale <= 1.01 ? 1 : Number(scale.toFixed(2));
    if (zoomReadoutRef.current) {
      zoomReadoutRef.current.textContent = `${Math.round(rounded * 100)}%`;
    }
    if (zoomSyncTimerRef.current) {
      window.clearTimeout(zoomSyncTimerRef.current);
      zoomSyncTimerRef.current = null;
    }
    // Sync React state immediately when crossing the 100% threshold so pan/Reset activate at once
    const nextIsZoomed = rounded > 1.01;
    if (nextIsZoomed !== isZoomedRef.current) {
      isZoomedRef.current = nextIsZoomed;
      setZoom(rounded);
      return;
    }
    zoomSyncTimerRef.current = window.setTimeout(() => {
      zoomSyncTimerRef.current = null;
      isZoomedRef.current = rounded > 1.01;
      setZoom(rounded);
    }, 80);
  };

  const startHover = (target: HoverTarget) => {
    if (hoverClearTimer.current) {
      window.clearTimeout(hoverClearTimer.current);
      hoverClearTimer.current = null;
    }
    setHovered(target);
  };

  const toggleTapHover = (target: Exclude<HoverTarget, null>) => {
    setHovered((prev) => {
      if (!prev || prev.kind !== target.kind) return target;
      if (prev.kind === 'house' && target.kind === 'house' && prev.houseId !== target.houseId) {
        return target;
      }
      if (
        prev.kind === 'customValve' &&
        target.kind === 'customValve' &&
        prev.valveId !== target.valveId
      ) {
        return target;
      }
      return null;
    });
  };

  useEffect(() => {
    if (!hovered) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setHovered(null);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [hovered]);

  const scheduleHoverEnd = () => {
    // Keep the inspector bar visible when moving the mouse down to its controls;
    // it only closes when clicking away on blank spaces.
  };

  const isSuctionOpen = system.suctionValveState === 'OPEN';
  const isDischargeOpen = system.dischargeValveState === 'OPEN';
  const isOutletOpen = system.outletValveState === 'OPEN';
  const isPumpRunning = system.pumpState === 'RUNNING';
  const isReverse = system.flowDirection === 'REVERSE';
  const customValves = system.customValves ?? [];
  const hasActiveCustomFlow = customValves.some((v) => v.state === 'OPEN' && v.flowRateLpm > 0);

  const tankCount: 1 | 2 | 3 =
    system.tankCount === 1 || system.tankCount === 3 ? system.tankCount : 2;
  const tankModel = resolveTankModel(tankCount, system.tankModel);
  const tankModelMeta =
    getTankModelsForCount(tankCount).find((m) => m.id === tankModel) ??
    getTankModelsForCount(tankCount)[0];
  const isSingleMainPumpValve =
    tankModel === 'ONE_VALVE_FILL' ||
    tankModel === 'FILL_WITH_BYPASS' ||
    tankModel === 'DUAL_SINGLE_VALVE' ||
    tankModel === 'DUAL_BYPASS_FEED';
  const showSuctionValve = !isSingleMainPumpValve;
  const isRiserMainValve = isSingleMainPumpValve;
  const isBypassValveOnVlv102 =
    tankModel === 'FILL_WITH_BYPASS' || tankModel === 'DUAL_BYPASS_FEED';
  const showBypassPipe =
    isBypassValveOnVlv102 || tankModel === 'TRIPLE_BYPASS_LOOP';
  const isSplitHeader = tankModel === 'TRIPLE_DIRECT_SPLIT';
  const showCascadeBridge = tankCount === 3 && !isSplitHeader;
  const reserveTank = system.reserveTank;

  const isPumpValvesOpen = isSingleMainPumpValve
    ? isSuctionOpen
    : isSuctionOpen && isDischargeOpen;
  const isTransferFlowTarget = isPumpRunning && isPumpValvesOpen;

  // Fluid mechanics smooth acceleration/deceleration & centered spinning + impeller
  const [animState, setAnimState] = useState({
    flowVelocity: isTransferFlowTarget ? 1 : 0,
    wavefront: isTransferFlowTarget ? 1 : 0,
    phase: 0,
    impellerAngle: 0,
    outletVelocity: isOutletOpen || hasActiveCustomFlow ? 1 : 0,
    outletPhase: 0,
  });

  const targetsRef = useRef({
    transferActive: isTransferFlowTarget,
    pumpRunning: isPumpRunning,
    reverse: isReverse,
    outletActive: isOutletOpen || hasActiveCustomFlow,
    reduceMotion,
  });

  useEffect(() => {
    targetsRef.current = {
      transferActive: isTransferFlowTarget,
      pumpRunning: isPumpRunning,
      reverse: isReverse,
      outletActive: isOutletOpen || hasActiveCustomFlow,
      reduceMotion,
    };
  }, [hasActiveCustomFlow, isOutletOpen, isPumpRunning, isReverse, isTransferFlowTarget, reduceMotion]);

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

  const layout =
    tankCount === 1
      ? {
          srcTankX: 0,
          srcTankW: 0,
          resTankX: 0,
          resTankW: 0,
          dstTankX: 448,
          dstTankW: 160,
          suctionStartX: 52,
          vlv101X: 148,
          pumpSkidX: 224,
          riserX: 252,
          vlv102X: 392,
          dropX: 528,
          chevronXs: [316, 466],
        }
      : tankCount === 3
        ? {
            srcTankX: 52,
            srcTankW: 152,
            resTankX: 496,
            resTankW: 152,
            dstTankX: 748,
            dstTankW: 152,
            suctionStartX: 204,
            vlv101X: 258,
            pumpSkidX: 310,
            riserX: 338,
            vlv102X: 430,
            dropX: 572,
            chevronXs: [378, 506],
          }
        : {
            srcTankX: 52,
            srcTankW: 160,
            resTankX: 0,
            resTankW: 0,
            dstTankX: 608,
            dstTankW: 160,
            suctionStartX: 212,
            vlv101X: 272,
            pumpSkidX: 328,
            riserX: 356,
            vlv102X: 522,
            dropX: 688,
            chevronXs: [430, 614],
          };

  const dstTankRight = layout.dstTankX + layout.dstTankW;
  const suctionPts: [number, number][] = [
    [layout.suctionStartX, 304],
    [layout.pumpSkidX + 6, 304],
  ];
  const dischargePts: [number, number][] = [
    [layout.riserX, 280],
    [layout.riserX, 122],
    [layout.dropX, 122],
    [layout.dropX, 178],
  ];
  const bridgeStartX = layout.resTankX + layout.resTankW;
  const bridgeEndX = layout.dstTankX;
  const bridgePts: [number, number][] = [
    [bridgeStartX, 232],
    [bridgeEndX, 232],
  ];

  const splitDropX = layout.dstTankX + 76;
  const splitBranchPts: [number, number][] = [
    [layout.dropX, 122],
    [splitDropX, 122],
    [splitDropX, 178],
  ];

  const bypassPts: [number, number][] =
    tankCount === 1
      ? [
          [layout.suctionStartX + 44, 304],
          [layout.suctionStartX + 44, 70],
          [506, 70],
          [506, 152],
        ]
      : tankCount === 3
        ? [
            [layout.srcTankX + 82, 152],
            [layout.srcTankX + 82, 70],
            [840, 70],
            [840, 152],
          ]
        : [
            [layout.srcTankX + layout.srcTankW, 200],
            [layout.riserX - 14, 200],
            [layout.riserX - 7, 187],
            [layout.riserX + 7, 187],
            [layout.riserX + 14, 200],
            [layout.dstTankX, 200],
          ];
  const bypassValvePos =
    tankCount === 1 ? { x: 96, y: 184 } : { x: 522, y: 200 };

  const suctionPath = `M ${layout.suctionStartX} 304 L ${layout.pumpSkidX + 6} 304`;
  const dischargePath = `M ${layout.riserX} 280 L ${layout.riserX} 122 L ${layout.dropX} 122 L ${layout.dropX} 178`;
  const bridgePath = `M ${bridgeStartX} 232 L ${bridgeEndX} 232`;
  const splitBranchPath = `M ${layout.dropX} 122 L ${splitDropX} 122 L ${splitDropX} 178`;
  const bypassPath = `M ${bypassPts.map(([px, py]) => `${px} ${py}`).join(' L ')}`;
  const isRiserOpen = isSingleMainPumpValve ? isSuctionOpen : isDischargeOpen;
  const bypassPipeOpen = isBypassValveOnVlv102 ? isDischargeOpen : isPumpValvesOpen;
  const bypassPipeFlowing = isBypassValveOnVlv102 ? isDischargeOpen : isTransferFlowTarget;

  const sourceLiters = Math.round(
    (system.sourceTank.levelPercent / 100) * system.sourceTank.capacityLiters
  );
  const reserveLiters = reserveTank
    ? Math.round((reserveTank.levelPercent / 100) * reserveTank.capacityLiters)
    : 0;
  const destLiters = Math.round(
    (system.destinationTank.levelPercent / 100) * system.destinationTank.capacityLiters
  );

  // Configured houses & custom Service Personnel valves/flow lines attached to the tanks
  const houses = system.destinationTank.floorUsers;
  const sourceInlets = customValves.filter((v) => v.placement === 'SOURCE_INLET');
  const sourceDrains = customValves.filter((v) => v.placement === 'SOURCE_DRAIN');
  const transferBypasses = customValves.filter((v) => v.placement === 'TRANSFER_BYPASS');
  const reserveInlets = customValves.filter((v) => v.placement === 'RESERVE_INLET');
  const reserveOutlets = customValves.filter((v) => v.placement === 'RESERVE_OUTLET');
  const roofInlets = customValves.filter((v) => v.placement === 'ROOF_INLET');
  const roofOutlets = customValves.filter((v) => v.placement === 'ROOF_OUTLET');

  const housePipeYs = houses.map((_, i) => 164 + i * 34);
  const vlv103CalloutBottom =
    houses.length > 0
      ? housePipeYs[Math.floor((houses.length - 1) / 2)] + Math.max(46, houses.length * 20) + 38
      : 164;
  const roofOutletBaseY =
    houses.length > 0
      ? Math.max(housePipeYs[houses.length - 1] + 48, vlv103CalloutBottom + 22)
      : 204;
  const svgHeight = Math.max(
    475,
    houses.length > 5 ? 190 + houses.length * 36 : 475,
    roofOutlets.length > 0 ? roofOutletBaseY + roofOutlets.length * 42 + 24 : 475
  );
  const svgMinX =
    sourceInlets.length > 0 || sourceDrains.length > 0
      ? -175
      : tankCount === 1
        ? 10
        : 0;
  const svgWidth =
    houses.length > 0 || roofInlets.length > 0 || roofOutlets.length > 0
      ? dstTankRight + 332
      : dstTankRight + 72;

  // Compute suction, discharge & triple-tank bridge particle coordinates
  const suctionParticles = [0, 0.33, 0.66].map((offset) =>
    samplePolyline(suctionPts, (animState.phase + offset) % 1)
  );
  const dischargeParticles = [0, 0.2, 0.4, 0.6, 0.8].map((offset) => {
    const pos = (animState.phase + offset) % 1;
    return { pos, pt: samplePolyline(dischargePts, pos) };
  });
  const bridgeParticles = [0.15, 0.5, 0.85].map((offset) =>
    samplePolyline(bridgePts, (animState.phase + offset) % 1)
  );
  const splitBranchParticles = [0.15, 0.5, 0.85].map((offset) =>
    samplePolyline(splitBranchPts, (animState.phase + offset) % 1)
  );
  const bypassParticles = [0.15, 0.5, 0.85].map((offset) =>
    samplePolyline(bypassPts, (animState.outletPhase + offset) % 1)
  );

  const isHoverMatch = (kind: Exclude<HoverTarget, null>['kind'], entityId?: string) => {
    if (!hovered || hovered.kind !== kind) return false;
    if (kind === 'house') return hovered.kind === 'house' && hovered.houseId === entityId;
    if (kind === 'customValve') return hovered.kind === 'customValve' && hovered.valveId === entityId;
    return true;
  };

  const renderCustomPipeNode = (
    item: CustomTankFlowItem,
    coords: {
      x1: number;
      x2: number;
      y: number;
      flangeX: number;
      nodeX: number;
      chipX: number;
      chipAnchor: 'start' | 'end' | 'middle';
      flowDir: 1 | -1;
      tankStub?: { x1: number; x2: number };
    },
    idxOffset: number
  ) => {
    const isOpen = item.state === 'OPEN';
    const isFlowing = isOpen && item.flowRateLpm > 0;
    const isHoveredNode = isHoverMatch('customValve', item.id);
    const span = coords.x2 - coords.x1;
    const progress = (animState.outletPhase + idxOffset * 0.21) % 1;
    const particlePos = coords.flowDir === 1 ? progress : 1 - progress;
    const px = coords.x1 + particlePos * span;

    return (
      <g
        key={item.id}
        onMouseEnter={() => startHover({ kind: 'customValve', valveId: item.id })}
        onMouseLeave={scheduleHoverEnd}
        onClick={(e) => {
          e.currentTarget.blur();
          if (!readOnlyControls && onToggleCustomValve) {
            onToggleCustomValve(item.id, isOpen ? 'BLOCKED' : 'OPEN');
          } else {
            toggleTapHover({ kind: 'customValve', valveId: item.id });
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Tank ${item.tag} (${item.label}), ${item.state}`}
        className="cursor-pointer focus:outline-none"
      >
        {/* Pipe Casing & Inner Bore */}
        <line
          x1={coords.x1}
          y1={coords.y}
          x2={coords.x2}
          y2={coords.y}
          stroke="#26343A"
          strokeWidth={10}
        />
        <line
          x1={coords.x1}
          y1={coords.y}
          x2={coords.x2}
          y2={coords.y}
          stroke={!isOpen ? '#F8E3E2' : '#CBE2DE'}
          strokeWidth={6}
        />

        {/* Internal Tank Nozzle & In-Tank Flow Indicator */}
        {coords.tankStub && (
          <>
            <line
              x1={coords.tankStub.x1}
              y1={coords.y}
              x2={coords.tankStub.x2}
              y2={coords.y}
              stroke={isOpen ? '#2D6E15' : '#A82019'}
              strokeWidth={4.5}
              strokeDasharray={isFlowing ? '4 3' : undefined}
              strokeLinecap="round"
            />
            {isFlowing && (
              <circle
                cx={
                  coords.tankStub.x1 +
                  (coords.tankStub.x2 - coords.tankStub.x1) *
                    ((animState.outletPhase + idxOffset * 0.3) % 1)
                }
                cy={coords.y}
                r={2.8}
                fill="#4E9B2A"
              />
            )}
          </>
        )}

        {/* Flange at tank wall */}
        <rect
          x={coords.flangeX - 3}
          y={coords.y - 9}
          width={6}
          height={18}
          rx={1.5}
          fill={isOpen ? '#EAF4E4' : '#FDECEA'}
          stroke={isOpen ? '#2D6E15' : '#C82820'}
          strokeWidth={1.4}
        />

        {/* Flowing particle */}
        {isFlowing && !reduceMotion && (
          <circle cx={px} cy={coords.y} r={3} fill="#4E9B2A" />
        )}

        {/* Valve bowtie OR Flow sensor symbol */}
        <g transform={`translate(${coords.nodeX}, ${coords.y})`}>
          <circle
            cx={0}
            cy={0}
            r={isHoveredNode ? 18 : 15}
            fill={isOpen ? '#EAF4E4' : '#FDECEA'}
            stroke={isOpen ? '#4E9B2A' : '#C82820'}
            strokeWidth={isHoveredNode ? 2.2 : 1.6}
          />
          {item.kind === 'FLOW_LINE' ? (
            <>
              <circle
                cx={0}
                cy={0}
                r={7}
                fill="#FFFFFF"
                stroke={isOpen ? '#4E9B2A' : '#C82820'}
                strokeWidth={1.5}
              />
              <path
                d={coords.flowDir === 1 ? 'M -3 -2 L 3 0 L -3 2' : 'M 3 -2 L -3 0 L 3 2'}
                fill="none"
                stroke={isOpen ? '#2D6E15' : '#C82820'}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : (
            <>
              <polygon
                points="-11,-7 0,0 -11,7"
                fill={isOpen ? '#4E9B2A' : '#C82820'}
                stroke="#26343A"
                strokeWidth={1.2}
              />
              <polygon
                points="11,-7 0,0 11,7"
                fill={isOpen ? '#4E9B2A' : '#C82820'}
                stroke="#26343A"
                strokeWidth={1.2}
              />
              {!isOpen && (
                <line
                  x1={0}
                  y1={-10}
                  x2={0}
                  y2={10}
                  stroke="#C82820"
                  strokeWidth={2.8}
                  strokeLinecap="round"
                />
              )}
            </>
          )}
        </g>

        {/* Compact Tag + Flow Plaque */}
        <g transform={`translate(${coords.chipX}, ${coords.y - 29})`}>
          <rect
            x={coords.chipAnchor === 'middle' ? -58 : coords.chipAnchor === 'end' ? -116 : 0}
            y={0}
            width={116}
            height={18}
            rx={3.5}
            fill="#FFFFFF"
            stroke={isHoveredNode ? '#2D6E15' : isOpen ? '#C8DFBD' : '#F3C4C1'}
            strokeWidth={1.2}
          />
          <text
            x={coords.chipAnchor === 'middle' ? 0 : coords.chipAnchor === 'end' ? -58 : 58}
            y={12}
            textAnchor="middle"
            className={`font-mono text-[9px] font-bold ${
              isOpen ? 'fill-[#1E2B30]' : 'fill-[#C82820]'
            }`}
          >
            {item.tag} · {isOpen ? `${item.flowRateLpm} L/m` : 'CLOSED'}
          </text>
        </g>
      </g>
    );
  };

  return (
    <div ref={containerRef} className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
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
                : !isPumpValvesOpen
                  ? 'red'
                  : 'orange'
            }
            dot
          >
            {animState.flowVelocity > 0.08
              ? `${isReverse ? 'Reverse' : 'Forward'} Flow (${Math.round(animState.flowVelocity * 100)}%)`
              : !isPumpValvesOpen
                ? 'Line Valve Blocked'
                : 'Pump Idle'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[#74817B]">
          <div className="flex items-center gap-1 rounded-md border border-[#D4E2CF] bg-[#F6FAF4] px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => zoomWrapperRef.current?.zoomOut(0.25, 160)}
              disabled={zoom <= 1}
              title="Zoom out tank"
              aria-label="Zoom out tank"
              className="rounded p-1 text-[#26343A] transition-colors hover:bg-[#E4F0DF] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span
              ref={zoomReadoutRef}
              className="min-w-[40px] text-center font-mono text-[10.5px] font-semibold text-[#1E2B30]"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => zoomWrapperRef.current?.zoomIn(0.25, 160)}
              disabled={zoom >= 3}
              title="Zoom in tank"
              aria-label="Zoom in tank"
              className="rounded p-1 text-[#26343A] transition-colors hover:bg-[#E4F0DF] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => {
                  zoomWrapperRef.current?.resetTransform(160);
                  isZoomedRef.current = false;
                  setZoom(1);
                }}
                title="Reset tank zoom to 100%"
                aria-label="Reset tank zoom"
                className="rounded p-1 text-[#3C7B1F] transition-colors hover:bg-[#E4F0DF]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
          <span className="hidden font-medium text-[#D1602D] sm:inline">
            Pinch / Ctrl+Scroll to zoom
          </span>
          <span className="font-mono tabular-nums">Updated {system.lastUpdated}</span>
        </div>
      </div>

      {/* Quick strip for Valves / Flow added to the Tank from Service Personnel */}
      {customValves.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#DCE8D8] bg-[#F4F9F2] px-4 py-2 text-[11px]">
          <span className="mr-1 font-semibold text-[#26343A]">Tank Valves &amp; Flow:</span>
          {customValves.map((cv) => {
            const isOpen = cv.state === 'OPEN';
            return (
              <button
                key={cv.id}
                type="button"
                onMouseEnter={() => startHover({ kind: 'customValve', valveId: cv.id })}
                onMouseLeave={scheduleHoverEnd}
                onClick={() => {
                  if (!readOnlyControls && onToggleCustomValve) {
                    onToggleCustomValve(cv.id, isOpen ? 'BLOCKED' : 'OPEN');
                  } else {
                    toggleTapHover({ kind: 'customValve', valveId: cv.id });
                  }
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold transition-colors ${
                  isOpen
                    ? 'border-[#B6D6A8] bg-white text-[#1E3B16] hover:bg-[#EAF4E4]'
                    : 'border-[#F3C4C1] bg-[#FDECEA] text-[#A82019] hover:bg-[#FADBD8]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isOpen ? 'bg-[#4E9B2A]' : 'bg-[#C82820]'}`}
                />
                <span>{cv.tag}</span>
                <span className="font-sans font-medium text-[#55625C]">{cv.label}</span>
                <span>· {isOpen ? `${cv.flowRateLpm} L/m` : 'CLOSED'}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Large-Scale Interactive SVG Schematic (react-zoom-pan-pinch: Ctrl+Wheel, Trackpad/Touch Pinch & Drag Pan) */}
      <div className="scada-grid-bg relative px-1.5 py-2.5 sm:px-3 sm:py-4">
        <TransformWrapper
          key={system.systemId}
          ref={zoomWrapperRef}
          initialScale={1}
          minScale={1}
          maxScale={3}
          centerOnInit={false}
          centerZoomedOut={true}
          limitToBounds={true}
          smooth={true}
          wheel={SCHEMATIC_WHEEL_CONFIG}
          pinch={SCHEMATIC_PINCH_CONFIG}
          panning={panningConfig}
          doubleClick={SCHEMATIC_DOUBLE_CLICK_CONFIG}
          zoomAnimation={SCHEMATIC_ZOOM_ANIMATION_CONFIG}
          onTransform={(_ctx, state) => syncZoomIndicator(state.scale)}
        >
          <TransformComponent
            wrapperClass="mx-auto w-full"
            wrapperStyle={wrapperStyle}
            contentStyle={SCHEMATIC_CONTENT_STYLE}
          >
          <svg
            viewBox={`${svgMinX} 0 ${svgWidth - svgMinX} ${svgHeight}`}
            preserveAspectRatio="xMidYMid meet"
            onClick={() => setHovered(null)}
            className="block h-auto w-full select-none"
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
                {system.dataSource === 'LIVE_HARDWARE'
                  ? `LIVE STREAM · ${tankModelMeta.title.toUpperCase()}`
                  : tankCount === 1
                    ? `1 TANK · ${tankModelMeta.title.toUpperCase()}`
                    : tankCount === 3
                      ? `3 TANKS · ${tankModelMeta.title.toUpperCase()}`
                      : `2 TANKS · ${tankModelMeta.title.toUpperCase()}`}
              </text>
            </g>

            {/* Main Suction, Discharge, Split-Header, Cascade Bridge & Bypass Pipe Casings */}
            <path d={suctionPath} fill="none" stroke="#26343A" strokeWidth={16} strokeLinejoin="round" />
            <path d={dischargePath} fill="none" stroke="#26343A" strokeWidth={16} strokeLinejoin="round" />
            {isSplitHeader && (
              <path d={splitBranchPath} fill="none" stroke="#26343A" strokeWidth={16} strokeLinejoin="round" />
            )}
            {showCascadeBridge && (
              <path d={bridgePath} fill="none" stroke="#26343A" strokeWidth={14} strokeLinejoin="round" />
            )}
            {showBypassPipe && (
              <path
                d={bypassPath}
                fill="none"
                stroke="#8A3B16"
                strokeWidth={12}
                strokeLinejoin="round"
              />
            )}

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
              stroke={isRiserOpen ? '#E8F1ED' : '#F8E3E2'}
              strokeWidth={10}
              strokeLinejoin="round"
            />
            {isSplitHeader && (
              <path
                d={splitBranchPath}
                fill="none"
                stroke={isRiserOpen ? '#E8F1ED' : '#F8E3E2'}
                strokeWidth={10}
                strokeLinejoin="round"
              />
            )}
            {showCascadeBridge && (
              <path
                d={bridgePath}
                fill="none"
                stroke={isRiserOpen ? '#E8F1ED' : '#F8E3E2'}
                strokeWidth={8.5}
                strokeLinejoin="round"
              />
            )}
            {showBypassPipe && (
              <>
                <path
                  d={bypassPath}
                  fill="none"
                  stroke={bypassPipeOpen ? '#FFE8D1' : '#F8E3E2'}
                  strokeWidth={7.5}
                  strokeLinejoin="round"
                />
                <path
                  d={bypassPath}
                  fill="none"
                  stroke={bypassPipeOpen ? '#D1602D' : '#C82820'}
                  strokeWidth={1.8}
                  strokeDasharray="6 5"
                  strokeLinejoin="round"
                  opacity={0.75}
                />
              </>
            )}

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
                {isSplitHeader && (
                  <path
                    d={splitBranchPath}
                    fill="none"
                    stroke="#B8DAD5"
                    strokeWidth={10}
                    opacity={Math.min(1, animState.flowVelocity * 1.15)}
                  />
                )}
                {showCascadeBridge && (
                  <path
                    d={bridgePath}
                    fill="none"
                    stroke="#B8DAD5"
                    strokeWidth={8.5}
                    opacity={Math.min(1, animState.flowVelocity * 1.15)}
                  />
                )}
              </>
            )}
            {showBypassPipe && bypassPipeFlowing && (
              <path
                d={bypassPath}
                fill="none"
                stroke="#B8DAD5"
                strokeWidth={7}
                opacity={0.75}
              />
            )}

            {/* Flanged Pipe Joints */}
            {[
              { x: layout.suctionStartX + 10, y: 304, vertical: true },
              { x: layout.pumpSkidX - 8, y: 304, vertical: true },
              { x: layout.riserX, y: 264, vertical: false },
              { x: layout.vlv102X - 70, y: 122, vertical: true },
              { x: layout.vlv102X + 64, y: 122, vertical: true },
              { x: layout.dropX, y: 158, vertical: false },
              ...(isSplitHeader ? [{ x: splitDropX, y: 158, vertical: false }] : []),
              ...(showCascadeBridge
                ? [
                    { x: bridgeStartX + 4, y: 232, vertical: true },
                    { x: bridgeEndX - 4, y: 232, vertical: true },
                  ]
                : []),
              ...(showBypassPipe
                ? tankCount === 1
                  ? [
                      { x: layout.suctionStartX + 44, y: 276, vertical: false },
                      { x: 506, y: 140, vertical: false },
                    ]
                  : tankCount === 3
                    ? [
                        { x: layout.srcTankX + 82, y: 140, vertical: false },
                        { x: 840, y: 140, vertical: false },
                      ]
                    : [
                        { x: layout.srcTankX + layout.srcTankW + 4, y: 200, vertical: true },
                        { x: layout.dstTankX - 4, y: 200, vertical: true },
                      ]
                : []),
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

            {/* Target tank internal drop pipe */}
            <line
              x1={layout.dropX}
              y1={154}
              x2={layout.dropX}
              y2={216}
              stroke="#55625C"
              strokeWidth={4.5}
              strokeDasharray="4 2"
            />
            {isSplitHeader && (
              <line
                x1={splitDropX}
                y1={154}
                x2={splitDropX}
                y2={216}
                stroke="#55625C"
                strokeWidth={4.5}
                strokeDasharray="4 2"
              />
            )}
            {tankModel === 'FILL_WITH_BYPASS' && (
              <line
                x1={506}
                y1={146}
                x2={506}
                y2={158}
                stroke="#D1602D"
                strokeWidth={4}
                strokeDasharray="3 2"
              />
            )}

            {tankModel === 'TRIPLE_BYPASS_LOOP' && (
              <>
                <line
                  x1={layout.srcTankX + 82}
                  y1={146}
                  x2={layout.srcTankX + 82}
                  y2={158}
                  stroke="#D1602D"
                  strokeWidth={4}
                  strokeDasharray="3 2"
                />
                <line
                  x1={840}
                  y1={146}
                  x2={840}
                  y2={158}
                  stroke="#D1602D"
                  strokeWidth={4}
                  strokeDasharray="3 2"
                />
              </>
            )}

            {/* Fluid-Mechanics Gradual Moving Flow Particles (Suction, Discharge, Split, Bridge & Bypass) */}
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
                {isSplitHeader &&
                  splitBranchParticles.map((pt, idx) => (
                    <circle key={`sbp-${idx}`} cx={pt.x} cy={pt.y} r={3.5} fill="#4E9B2A" />
                  ))}
                {showCascadeBridge &&
                  bridgeParticles.map((pt, idx) => (
                    <circle key={`bp-${idx}`} cx={pt.x} cy={pt.y} r={3.5} fill="#4E9B2A" />
                  ))}
              </g>
            )}
            {showBypassPipe && bypassPipeFlowing && !reduceMotion && (
              <g opacity={0.85}>
                {bypassParticles.map((pt, idx) => (
                  <circle key={`byp-${idx}`} cx={pt.x} cy={pt.y} r={3.2} fill="#D1602D" />
                ))}
              </g>
            )}

            {/* Directional Flow Chevrons (Flip dynamically when Reverse!) */}
            {layout.chevronXs.map((cx) => (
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

            {/* Tank 1: Ground Sump Tank (omitted in Single-Tank mode) */}
            {tankCount !== 1 && (
              <IndustrialTankSvg
                x={layout.srcTankX}
                y={132}
                width={layout.srcTankW}
                height={204}
                levelPercent={system.sourceTank.levelPercent}
                tag={system.sourceTank.tag}
                sensorTag={system.sourceTank.sensorTag}
                clipId={`clip-src-${uid}`}
                animateWave={!reduceMotion}
                highMarkerPct={90}
                lowMarkerPct={system.autoControl.sourceLowCutoffPct}
                isHovered={isHoverMatch('sourceTank')}
                onHoverStart={() => startHover({ kind: 'sourceTank' })}
                onHoverEnd={scheduleHoverEnd}
                onTapInspect={() => toggleTapHover({ kind: 'sourceTank' })}
              />
            )}

            {/* Tank 2 (Triple-Tank Mode): Intermediate Reserve Tank */}
            {tankCount === 3 && reserveTank && (
              <IndustrialTankSvg
                x={layout.resTankX}
                y={132}
                width={layout.resTankW}
                height={204}
                levelPercent={reserveTank.levelPercent}
                tag={reserveTank.tag}
                sensorTag={reserveTank.sensorTag}
                clipId={`clip-res-${uid}`}
                animateWave={!reduceMotion}
                highMarkerPct={reserveTank.highThreshold}
                lowMarkerPct={reserveTank.lowThreshold}
                isHovered={isHoverMatch('reserveTank')}
                onHoverStart={() => startHover({ kind: 'reserveTank' })}
                onHoverEnd={scheduleHoverEnd}
                onTapInspect={() => toggleTapHover({ kind: 'reserveTank' })}
              />
            )}

            {/* Final / Roof / Main Storage Tank */}
            <IndustrialTankSvg
              x={layout.dstTankX}
              y={132}
              width={layout.dstTankW}
              height={204}
              levelPercent={system.destinationTank.levelPercent}
              tag={system.destinationTank.tag}
              sensorTag={system.destinationTank.sensorTag}
              clipId={`clip-dst-${uid}`}
              animateWave={!reduceMotion}
              highMarkerPct={system.autoControl.destHighStopPct}
              lowMarkerPct={system.autoControl.destLowStartPct}
              isHovered={isHoverMatch('destTank')}
              onHoverStart={() => startHover({ kind: 'destTank' })}
              onHoverEnd={scheduleHoverEnd}
              onTapInspect={() => toggleTapHover({ kind: 'destTank' })}
            />

            {/* Dynamically Configured House Pipes from Main/Roof Tank */}
            {houses.map((house, idx) => {
              const pipeY = housePipeYs[idx];
              const isCutOff = Boolean(house.cutoffActive);
              const isFlowingHouse =
                isOutletOpen &&
                !isCutOff &&
                Boolean(house.drawingWater) &&
                animState.outletVelocity > 0.04;

              const pipeStartX = dstTankRight;
              const pipeEndX = dstTankRight + 150;
              const particleX =
                pipeStartX + ((animState.outletPhase + idx * 0.17) % 1) * (pipeEndX - pipeStartX);
              const houseHovered = isHoverMatch('house', house.id);

              return (
                <g
                  key={house.id}
                  onMouseEnter={() => startHover({ kind: 'house', houseId: house.id })}
                  onMouseLeave={scheduleHoverEnd}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    toggleTapHover({ kind: 'house', houseId: house.id });
                  }}
                  className="cursor-pointer"
                >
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
                      width={160}
                      height={26}
                      rx={4}
                      fill={isCutOff ? '#FDECEA' : isFlowingHouse ? '#EAF4E4' : '#FFFFFF'}
                      stroke={
                        houseHovered
                          ? '#2D6E15'
                          : isCutOff
                            ? '#C82820'
                            : isFlowingHouse
                              ? '#4E9B2A'
                              : '#DCE3DD'
                      }
                      strokeWidth={houseHovered ? 2 : 1.2}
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
                      {(() => {
                        const rawLabel = isCutOff
                          ? `${house.userName} · CUTOFF`
                          : house.floorLabel
                            ? `${house.userName} · ${house.floorLabel}`
                            : house.userName;
                        return rawLabel.length > 20 ? `${rawLabel.slice(0, 19)}…` : rawLabel;
                      })()}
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
                    x1={dstTankRight + 74}
                    y1={housePipeYs[0]}
                    x2={dstTankRight + 74}
                    y2={housePipeYs[houses.length - 1]}
                    stroke={isOutletOpen ? '#4E9B2A' : '#C82820'}
                    strokeWidth={2.5}
                    strokeDasharray="3 2"
                  />
                )}
                <InteractiveValveSvg
                  x={dstTankRight + 74}
                  y={housePipeYs[Math.floor((houses.length - 1) / 2)]}
                  tag="VLV-103"
                  label="Houses"
                  state={system.outletValveState}
                  labelPlacement="bottom"
                  calloutOffsetYOverride={Math.max(46, houses.length * 20)}
                  compactRadius
                  isHovered={isHoverMatch('outlet')}
                  onHoverStart={() => startHover({ kind: 'outlet' })}
                  onHoverEnd={scheduleHoverEnd}
                  onClick={() => {
                    if (!readOnlyControls) {
                      onToggleValve('outlet');
                    } else {
                      toggleTapHover({ kind: 'outlet' });
                    }
                  }}
                />
              </>
            )}

            {/* Pump & Motor Skid Assembly (Hoverable + True Centered Spinning + Symbol!) */}
            <g
              transform={`translate(${layout.pumpSkidX}, 266)`}
              onMouseEnter={() => startHover({ kind: 'motor' })}
              onMouseLeave={scheduleHoverEnd}
              onClick={(e) => {
                e.currentTarget.blur();
                if (!readOnlyControls) {
                  onTogglePump(isPumpRunning ? 'STOPPED' : 'RUNNING');
                } else {
                  toggleTapHover({ kind: 'motor' });
                }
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
                stroke={isHoverMatch('motor') ? '#4E9B2A' : '#26343A'}
                strokeWidth={isHoverMatch('motor') ? 2 : 1.3}
              />

              {/* Centrifugal Pump Volute */}
              <circle
                cx={28}
                cy={38}
                r={24}
                fill="#FFFFFF"
                stroke={isHoverMatch('motor') ? '#4E9B2A' : '#26343A'}
                strokeWidth={isHoverMatch('motor') ? 2.6 : 2.2}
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
                stroke={isHoverMatch('motor') ? '#4E9B2A' : '#26343A'}
                strokeWidth={isHoverMatch('motor') ? 2.6 : 2.2}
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
            <g
              transform={`translate(${layout.pumpSkidX - 32}, 356)`}
              onMouseEnter={() => startHover({ kind: 'motor' })}
              onMouseLeave={scheduleHoverEnd}
              onClick={(e) => {
                e.currentTarget.blur();
                toggleTapHover({ kind: 'motor' });
              }}
              className="cursor-pointer"
            >
              <rect
                x={0}
                y={0}
                width={206}
                height={80}
                rx={5}
                fill="#FFFFFF"
                stroke={isHoverMatch('motor') ? '#4E9B2A' : '#DCE3DD'}
                strokeWidth={isHoverMatch('motor') ? 2 : 1.3}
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
              <text x={11} y={53} className="fill-[#26343A] font-mono text-[11px] font-semibold">
                {system.supplyVoltageVolts} V · {formatCurrentMa(system.motorCurrentAmps)} ·{' '}
                {system.motorPowerKw.toFixed(2)} kW
              </text>
              <text x={11} y={70} className="fill-[#74817B] font-mono text-[9.5px]">
                PF {system.powerFactor.toFixed(2)} · {system.operatingMode} CONTROL
              </text>
            </g>

            {/* Suction, Transfer / Fill & Bypass Interactive Valves */}
            {showSuctionValve && (
              <InteractiveValveSvg
                x={layout.vlv101X}
                y={304}
                tag="VLV-101"
                label={tankCount === 1 ? 'Inlet' : 'Suction'}
                state={system.suctionValveState}
                labelPlacement="top"
                isHovered={isHoverMatch('suction')}
                onHoverStart={() => startHover({ kind: 'suction' })}
                onHoverEnd={scheduleHoverEnd}
                onClick={() => {
                  if (!readOnlyControls) {
                    onToggleValve('suction');
                  } else {
                    toggleTapHover({ kind: 'suction' });
                  }
                }}
              />
            )}

            <InteractiveValveSvg
              x={layout.vlv102X}
              y={122}
              tag={isRiserMainValve ? 'VLV-101' : 'VLV-102'}
              label={tankCount === 1 ? 'Fill' : isSplitHeader ? 'Header' : 'Transfer'}
              state={isRiserMainValve ? system.suctionValveState : system.dischargeValveState}
              labelPlacement={
                tankModel === 'FILL_WITH_BYPASS' || tankModel === 'TRIPLE_BYPASS_LOOP'
                  ? 'bottom'
                  : 'top'
              }
              calloutOffsetYOverride={
                tankModel === 'FILL_WITH_BYPASS' || tankModel === 'TRIPLE_BYPASS_LOOP'
                  ? 42
                  : undefined
              }
              isHovered={isHoverMatch(isRiserMainValve ? 'suction' : 'discharge')}
              onHoverStart={() => startHover({ kind: isRiserMainValve ? 'suction' : 'discharge' })}
              onHoverEnd={scheduleHoverEnd}
              onClick={() => {
                const role = isRiserMainValve ? 'suction' : 'discharge';
                if (!readOnlyControls) {
                  onToggleValve(role);
                } else {
                  toggleTapHover({ kind: role });
                }
              }}
            />

            {isBypassValveOnVlv102 && (
              <InteractiveValveSvg
                x={bypassValvePos.x}
                y={bypassValvePos.y}
                tag="VLV-102"
                label="Bypass"
                state={system.dischargeValveState}
                labelPlacement={tankCount === 2 ? 'bottom' : 'top'}
                calloutOffsetXOverride={tankCount === 1 ? 30 : undefined}
                calloutOffsetYOverride={tankCount === 1 ? -18 : tankCount === 2 ? 42 : undefined}
                compactRadius
                isHovered={isHoverMatch('discharge')}
                onHoverStart={() => startHover({ kind: 'discharge' })}
                onHoverEnd={scheduleHoverEnd}
                onClick={() => {
                  if (!readOnlyControls) {
                    onToggleValve('discharge');
                  } else {
                    toggleTapHover({ kind: 'discharge' });
                  }
                }}
              />
            )}

            {tankModel === 'FILL_WITH_BYPASS' && (
              <g transform="translate(364, 70)">
                <rect
                  x={-60}
                  y={-12}
                  width={120}
                  height={24}
                  rx={5}
                  fill="#FFF7EE"
                  stroke="#D1602D"
                  strokeWidth={1.6}
                />
                <circle cx={-46} cy={0} r={4} fill="#D1602D" />
                <text
                  x={6}
                  y={3.5}
                  textAnchor="middle"
                  className="fill-[#9A431B] font-mono text-[9.5px] font-bold"
                >
                  DIRECT BYPASS
                </text>
              </g>
            )}

            {tankModel === 'DUAL_BYPASS_FEED' && (
              <g transform="translate(278, 200)">
                <rect
                  x={-36}
                  y={-11}
                  width={72}
                  height={22}
                  rx={5}
                  fill="#FFF7EE"
                  stroke="#D1602D"
                  strokeWidth={1.5}
                />
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  className="fill-[#9A431B] font-mono text-[9px] font-bold"
                >
                  BYPASS
                </text>
              </g>
            )}

            {tankModel === 'TRIPLE_BYPASS_LOOP' && (
              <g transform="translate(592, 70)">
                <rect
                  x={-68}
                  y={-12}
                  width={136}
                  height={24}
                  rx={5}
                  fill="#FFF7EE"
                  stroke="#D1602D"
                  strokeWidth={1.6}
                />
                <circle cx={-54} cy={0} r={4} fill="#D1602D" />
                <text
                  x={6}
                  y={3.5}
                  textAnchor="middle"
                  className="fill-[#9A431B] font-mono text-[9.5px] font-bold"
                >
                  BYPASS · T1 → T3
                </text>
              </g>
            )}

            {/* Tank 1 Organized Telemetry Callout */}
            {tankCount !== 1 && (
              <g
                transform="translate(31, 356)"
                onMouseEnter={() => startHover({ kind: 'sourceTank' })}
                onMouseLeave={scheduleHoverEnd}
                onClick={(e) => {
                  e.currentTarget.blur();
                  toggleTapHover({ kind: 'sourceTank' });
                }}
                className="cursor-pointer"
              >
                <rect
                  x={0}
                  y={0}
                  width={202}
                  height={80}
                  rx={5}
                  fill="#FFFFFF"
                  stroke={isHoverMatch('sourceTank') ? '#4E9B2A' : '#DCE3DD'}
                  strokeWidth={isHoverMatch('sourceTank') ? 2 : 1.3}
                />
                <text x={11} y={19} className="fill-[#26343A] text-[11px] font-semibold">
                  {system.sourceTank.name}
                </text>
                <text x={11} y={44} className="fill-[#26343A] font-mono text-[14px] font-bold">
                  {system.sourceTank.levelPercent.toFixed(1)}%
                </text>
                <text
                  x={191}
                  y={43}
                  textAnchor="end"
                  className="fill-[#74817B] font-mono text-[10px]"
                >
                  {sourceLiters.toLocaleString()} / {system.sourceTank.capacityLiters.toLocaleString()} L
                </text>
                <text x={11} y={66} className="fill-[#74817B] font-mono text-[9.5px]">
                  {system.sourceTank.sensorTag} · Cutoff {system.autoControl.sourceLowCutoffPct}%
                </text>
              </g>
            )}

            {/* Tank 2 Reserve Callout (3-Tank Mode) */}
            {tankCount === 3 && reserveTank && (
              <g
                transform={`translate(${layout.resTankX - 18}, 356)`}
                onMouseEnter={() => startHover({ kind: 'reserveTank' })}
                onMouseLeave={scheduleHoverEnd}
                onClick={(e) => {
                  e.currentTarget.blur();
                  toggleTapHover({ kind: 'reserveTank' });
                }}
                className="cursor-pointer"
              >
                <rect
                  x={0}
                  y={0}
                  width={188}
                  height={80}
                  rx={5}
                  fill="#FFFFFF"
                  stroke={isHoverMatch('reserveTank') ? '#4E9B2A' : '#DCE3DD'}
                  strokeWidth={isHoverMatch('reserveTank') ? 2 : 1.3}
                />
                <text x={11} y={19} className="fill-[#26343A] text-[11px] font-semibold">
                  {reserveTank.name}
                </text>
                <text x={11} y={44} className="fill-[#26343A] font-mono text-[14px] font-bold">
                  {reserveTank.levelPercent.toFixed(1)}%
                </text>
                <text
                  x={177}
                  y={43}
                  textAnchor="end"
                  className="fill-[#74817B] font-mono text-[10px]"
                >
                  {reserveLiters.toLocaleString()} / {reserveTank.capacityLiters.toLocaleString()} L
                </text>
                <text x={11} y={66} className="fill-[#74817B] font-mono text-[9.5px]">
                  {reserveTank.sensorTag} · {reserveTank.lowThreshold}%–{reserveTank.highThreshold}%
                </text>
              </g>
            )}

            {/* Destination / Main Tank Organized Telemetry Callout */}
            <g
              transform={`translate(${layout.dstTankX - 20}, 356)`}
              onMouseEnter={() => startHover({ kind: 'destTank' })}
              onMouseLeave={scheduleHoverEnd}
              onClick={(e) => {
                e.currentTarget.blur();
                toggleTapHover({ kind: 'destTank' });
              }}
              className="cursor-pointer"
            >
              <rect
                x={0}
                y={0}
                width={202}
                height={80}
                rx={5}
                fill="#FFFFFF"
                stroke={isHoverMatch('destTank') ? '#4E9B2A' : '#DCE3DD'}
                strokeWidth={isHoverMatch('destTank') ? 2 : 1.3}
              />
              <text x={11} y={19} className="fill-[#26343A] text-[11px] font-semibold">
                {system.destinationTank.name}
              </text>
              <text x={11} y={44} className="fill-[#26343A] font-mono text-[14px] font-bold">
                {system.destinationTank.levelPercent.toFixed(1)}%
              </text>
              <text
                x={191}
                y={43}
                textAnchor="end"
                className="fill-[#74817B] font-mono text-[10px]"
              >
                {destLiters.toLocaleString()} / {system.destinationTank.capacityLiters.toLocaleString()} L
              </text>
              <text x={11} y={66} className="fill-[#74817B] font-mono text-[9.5px]">
                Start {system.autoControl.destLowStartPct}% · Stop {system.autoControl.destHighStopPct}%
              </text>
            </g>

            {/* Custom Tank Valves & Flow Lines added from Service Personnel (/mod) or Block Wizard */}
            {sourceInlets.map((item, i) =>
              renderCustomPipeNode(
                item,
                {
                  x1: -140,
                  x2: 52,
                  y: 176 + i * 44,
                  flangeX: 52,
                  nodeX: -28,
                  chipX: -48,
                  chipAnchor: 'middle',
                  flowDir: 1,
                  tankStub: { x1: 52, x2: 86 },
                },
                i
              )
            )}
            {sourceDrains.map((item, i) =>
              renderCustomPipeNode(
                item,
                {
                  x1: -140,
                  x2: 52,
                  y: 268 + i * 44,
                  flangeX: 52,
                  nodeX: -28,
                  chipX: -48,
                  chipAnchor: 'middle',
                  flowDir: -1,
                  tankStub: { x1: 86, x2: 52 },
                },
                i + 2
              )
            )}
            {transferBypasses.map((item, i) =>
              renderCustomPipeNode(
                item,
                {
                  x1: layout.srcTankX + layout.srcTankW,
                  x2: tankCount === 3 ? layout.resTankX : layout.dstTankX,
                  y: 204 + i * 40,
                  flangeX: layout.srcTankX + layout.srcTankW,
                  nodeX:
                    (layout.srcTankX +
                      layout.srcTankW +
                      (tankCount === 3 ? layout.resTankX : layout.dstTankX)) /
                    2,
                  chipX:
                    (layout.srcTankX +
                      layout.srcTankW +
                      (tankCount === 3 ? layout.resTankX : layout.dstTankX)) /
                    2,
                  chipAnchor: 'middle',
                  flowDir: 1,
                  tankStub: {
                    x1: tankCount === 3 ? layout.resTankX : layout.dstTankX,
                    x2: (tankCount === 3 ? layout.resTankX : layout.dstTankX) + 28,
                  },
                },
                i + 4
              )
            )}
            {tankCount === 3 &&
              reserveInlets.map((item, i) =>
                renderCustomPipeNode(
                  item,
                  {
                    x1: 388,
                    x2: layout.resTankX,
                    y: 204 + i * 42,
                    flangeX: layout.resTankX,
                    nodeX: 438,
                    chipX: 438,
                    chipAnchor: 'middle',
                    flowDir: 1,
                    tankStub: { x1: layout.resTankX, x2: layout.resTankX + 28 },
                  },
                  i + 5
                )
              )}
            {tankCount === 3 &&
              reserveOutlets.map((item, i) =>
                renderCustomPipeNode(
                  item,
                  {
                    x1: bridgeStartX,
                    x2: bridgeEndX,
                    y: 172 + i * 38,
                    flangeX: bridgeStartX,
                    nodeX: (bridgeStartX + bridgeEndX) / 2,
                    chipX: (bridgeStartX + bridgeEndX) / 2,
                    chipAnchor: 'middle',
                    flowDir: 1,
                    tankStub: { x1: bridgeEndX, x2: bridgeEndX + 26 },
                  },
                  i + 7
                )
              )}
            {roofInlets.map((item, i) =>
              renderCustomPipeNode(
                item,
                {
                  x1: dstTankRight,
                  x2: dstTankRight + 150,
                  y: 122 - i * 36,
                  flangeX: dstTankRight,
                  nodeX: dstTankRight + 74,
                  chipX: dstTankRight + 156,
                  chipAnchor: 'start',
                  flowDir: -1,
                  tankStub: { x1: dstTankRight, x2: dstTankRight - 34 },
                },
                i + 6
              )
            )}
            {roofOutlets.map((item, i) =>
              renderCustomPipeNode(
                item,
                {
                  x1: dstTankRight,
                  x2: dstTankRight + 150,
                  y: roofOutletBaseY + i * 42,
                  flangeX: dstTankRight,
                  nodeX: dstTankRight + 112,
                  chipX: dstTankRight + 156,
                  chipAnchor: 'start',
                  flowDir: 1,
                  tankStub: { x1: dstTankRight - 34, x2: dstTankRight },
                },
                i + 8
              )
            )}
            </svg>
          </TransformComponent>
        </TransformWrapper>
      </div>

      {/* Non-Blocking Live Inspector Strip */}
      <div
        onMouseEnter={() => hovered && startHover(hovered)}
        onMouseLeave={scheduleHoverEnd}
        className="flex min-h-[48px] flex-wrap items-center justify-between gap-2 border-t border-[#8FB880] bg-gradient-to-r from-[#BCDAAF] via-[#CCE4C2] to-[#DCECD4] px-4 py-2 text-xs text-[#142611]"
      >
        {!hovered ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11.5px] font-medium text-[#1F3A19]">
            <span>Hover over any tank, valve, motor, or house</span>
            <span className="font-mono text-[11px] text-[#2A4A22]">
              {tankCount !== 1 && `${system.sourceTank.tag} ${system.sourceTank.levelPercent.toFixed(0)}% · `}
              {tankCount === 3 &&
                reserveTank &&
                `${reserveTank.tag} ${reserveTank.levelPercent.toFixed(0)}% · `}
              {system.destinationTank.tag} {system.destinationTank.levelPercent.toFixed(0)}%
            </span>
          </div>
        ) : hovered.kind === 'sourceTank' ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge
              tone={
                system.sourceTank.levelPercent <= system.autoControl.sourceLowCutoffPct
                  ? 'red'
                  : 'green'
              }
            >
              {system.sourceTank.tag}
            </Badge>
            <span className="font-bold text-[#10240C]">{system.sourceTank.name}</span>
            <span className="font-mono text-[11px] text-[#183014]">
              <strong>{system.sourceTank.levelPercent.toFixed(1)}%</strong> (
              {sourceLiters.toLocaleString()} / {system.sourceTank.capacityLiters.toLocaleString()} L)
            </span>
            <span className="font-mono text-[11px] text-[#2C4726]">
              Cutoff ≤ {system.autoControl.sourceLowCutoffPct}%
            </span>
          </div>
        ) : hovered.kind === 'reserveTank' ? (
          reserveTank ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge
                tone={
                  reserveTank.levelPercent >= reserveTank.highThreshold
                    ? 'green'
                    : reserveTank.levelPercent <= reserveTank.lowThreshold
                      ? 'orange'
                      : 'neutral'
                }
              >
                {reserveTank.tag}
              </Badge>
              <span className="font-bold text-[#10240C]">{reserveTank.name}</span>
              <span className="font-mono text-[11px] text-[#183014]">
                <strong>{reserveTank.levelPercent.toFixed(1)}%</strong> (
                {reserveLiters.toLocaleString()} / {reserveTank.capacityLiters.toLocaleString()} L)
              </span>
              <span className="font-mono text-[11px] text-[#2C4726]">
                Range {reserveTank.lowThreshold}%–{reserveTank.highThreshold}%
              </span>
            </div>
          ) : null
        ) : hovered.kind === 'destTank' ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge
              tone={
                system.destinationTank.levelPercent >= system.autoControl.destHighStopPct
                  ? 'green'
                  : system.destinationTank.levelPercent <= system.autoControl.destLowStartPct
                    ? 'orange'
                    : 'neutral'
              }
            >
              {system.destinationTank.tag}
            </Badge>
            <span className="font-bold text-[#10240C]">{system.destinationTank.name}</span>
            <span className="font-mono text-[11px] text-[#183014]">
              <strong>{system.destinationTank.levelPercent.toFixed(1)}%</strong> (
              {destLiters.toLocaleString()} / {system.destinationTank.capacityLiters.toLocaleString()} L)
            </span>
            <span className="font-mono text-[11px] text-[#2C4726]">
              Auto {system.autoControl.destLowStartPct}%–{system.autoControl.destHighStopPct}%
            </span>
          </div>
        ) : hovered.kind === 'motor' ? (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge tone={isPumpRunning ? 'green' : 'neutral'} dot>
                {system.pumpState}
              </Badge>
              <span className="font-mono font-bold text-[#10240C]">Pump · MTR-101</span>
              <span className="font-mono text-[11px] text-[#183014]">
                <strong>{system.supplyVoltageVolts} V</strong> ·{' '}
                <strong>{formatCurrentMa(system.motorCurrentAmps)}</strong> ·{' '}
                <strong>{system.motorPowerKw.toFixed(2)} kW</strong>
              </span>
            </div>
            {!readOnlyControls && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTogglePump(isPumpRunning ? 'STOPPED' : 'RUNNING')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold text-white transition-colors ${
                    isPumpRunning
                      ? 'bg-[#C82820] hover:bg-[#A82019]'
                      : 'bg-[#4E9B2A] hover:bg-[#408122]'
                  }`}
                >
                  <Power className="h-3 w-3" />
                  {isPumpRunning ? 'Stop' : 'Start'}
                </button>
              </div>
            )}
          </>
        ) : hovered.kind === 'customValve' ? (
          (() => {
            const targetCustom = customValves.find((v) => v.id === hovered.valveId);
            if (!targetCustom) return null;
            const isOpen = targetCustom.state === 'OPEN';
            return (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge tone={isOpen ? 'green' : 'red'} dot>
                    {isOpen ? 'OPEN' : 'CLOSED'}
                  </Badge>
                  <span className="font-mono font-bold text-[#10240C]">
                    {targetCustom.tag} · {targetCustom.label}
                  </span>
                  <span className="font-mono text-[11px] text-[#183014]">
                    {isOpen ? `${targetCustom.flowRateLpm.toFixed(1)} L/m` : '0.0 L/m'}
                  </span>
                  {targetCustom.pin && (
                    <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-[#2C4726]">
                      {targetCustom.pin}
                    </span>
                  )}
                </div>
                {!readOnlyControls && onToggleCustomValve && (
                  <button
                    type="button"
                    onClick={() =>
                      onToggleCustomValve(targetCustom.id, isOpen ? 'BLOCKED' : 'OPEN')
                    }
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold text-white transition-colors ${
                      isOpen
                        ? 'bg-[#C82820] hover:bg-[#A82019]'
                        : 'bg-[#4E9B2A] hover:bg-[#408122]'
                    }`}
                  >
                    {isOpen ? (
                      <>
                        <ToggleRight className="h-3.5 w-3.5" />
                        Close
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="h-3.5 w-3.5" />
                        Open
                      </>
                    )}
                  </button>
                )}
              </>
            );
          })()
        ) : hovered.kind === 'house' ? (
          (() => {
            const targetHouse = houses.find((h) => h.id === hovered.houseId);
            if (!targetHouse) return null;
            const effFlow =
              !isOutletOpen || targetHouse.cutoffActive || !targetHouse.drawingWater
                ? 0
                : targetHouse.flowRateLpm;
            return (
              <div className="flex flex-wrap items-center gap-2.5">
                <Badge
                  tone={
                    targetHouse.cutoffActive ? 'red' : effFlow > 0 ? 'green' : 'neutral'
                  }
                  dot
                >
                  {targetHouse.cutoffActive ? 'CUTOFF' : effFlow > 0 ? 'FLOWING' : 'IDLE'}
                </Badge>
                <span className="font-bold text-[#10240C]">{targetHouse.userName}</span>
                <span className="font-mono text-[11px] text-[#183014]">
                  <strong>{effFlow.toFixed(1)} L/m</strong> · {targetHouse.dailyLiters.toFixed(1)} L
                </span>
              </div>
            );
          })()
        ) : (
          (() => {
            const kind = hovered.kind;
            const meta =
              kind === 'suction'
                ? {
                    tag: isRiserMainValve
                      ? `VLV-101 · ${tankCount === 1 ? 'Fill' : 'Transfer'}`
                      : tankCount === 1
                        ? 'VLV-101 · Inlet'
                        : 'VLV-101 · Suction',
                    pathLabel: isRiserMainValve
                      ? `Pump → ${tankCount === 3 && reserveTank ? reserveTank.name : system.destinationTank.name}`
                      : tankCount === 1
                        ? 'Intake → Pump'
                        : `${system.sourceTank.tag} → Pump`,
                    state: system.suctionValveState,
                  }
                : kind === 'discharge'
                  ? {
                      tag: isBypassValveOnVlv102
                        ? 'VLV-102 · Bypass'
                        : tankCount === 1
                          ? 'VLV-102 · Fill'
                          : isSplitHeader
                            ? 'VLV-102 · Header'
                            : 'VLV-102 · Transfer',
                      pathLabel: isBypassValveOnVlv102
                        ? tankCount === 1
                          ? `Intake Bypass → ${system.destinationTank.name}`
                          : `${system.sourceTank.name} → ${system.destinationTank.name}`
                        : isSplitHeader && reserveTank
                          ? `Pump → ${reserveTank.tag} & ${system.destinationTank.tag}`
                          : tankCount === 3 && reserveTank
                            ? `Pump → ${reserveTank.tag}`
                            : `Pump → ${system.destinationTank.tag}`,
                      state: system.dischargeValveState,
                    }
                  : {
                      tag: 'VLV-103 · Outlet',
                      pathLabel: `${system.destinationTank.tag} → Houses`,
                      state: system.outletValveState,
                    };
            const isOpen = meta.state === 'OPEN';
            return (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge tone={isOpen ? 'green' : 'red'} dot>
                    {meta.state}
                  </Badge>
                  <span className="font-mono font-bold text-[#10240C]">{meta.tag}</span>
                  <span className="font-mono text-[11px] text-[#2C4726]">{meta.pathLabel}</span>
                </div>
                {!readOnlyControls && (
                  <button
                    type="button"
                    onClick={() => onToggleValve(kind)}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold text-white transition-colors ${
                      isOpen
                        ? 'bg-[#C82820] hover:bg-[#A82019]'
                        : 'bg-[#4E9B2A] hover:bg-[#408122]'
                    }`}
                  >
                    {isOpen ? (
                      <>
                        <ToggleRight className="h-3.5 w-3.5" />
                        Close
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="h-3.5 w-3.5" />
                        Open
                      </>
                    )}
                  </button>
                )}
              </>
            );
          })()
        )}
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
