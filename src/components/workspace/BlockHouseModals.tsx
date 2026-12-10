import React, { useState } from 'react';
import { Building2, Droplets, Home, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import type {
  CustomTankFlowKind,
  TankFlowPlacement,
  TankHydraulicModel,
} from '../../types/domain';
import {
  formatCoreFlowSummary,
  getDefaultTankModel,
  getTankModelsForCount,
} from '../../utils/tankModels';
import { getTankPlacementChoices } from '../../utils/tankPlacements';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

/** Compact miniature schematic icon showing piping & valve difference for each model. */
const TankModelMiniSvg: React.FC<{ model: TankHydraulicModel; active: boolean }> = ({
  model,
  active,
}) => {
  const stroke = active ? '#2D6E15' : '#55625C';
  const valveFill = active ? '#4E9B2A' : '#74817B';
  const tankFill = active ? '#FFFFFF' : '#F4F6F4';
  const hasBypass =
    model === 'FILL_WITH_BYPASS' ||
    model === 'DUAL_BYPASS_FEED' ||
    model === 'TRIPLE_BYPASS_LOOP';
  const isSplit = model === 'TRIPLE_DIRECT_SPLIT';
  const twoMainValves =
    model === 'TWO_VALVE_ISOLATION' ||
    model === 'DUAL_TRANSFER' ||
    model === 'TRIPLE_CASCADE' ||
    model === 'TRIPLE_DIRECT_SPLIT' ||
    model === 'TRIPLE_BYPASS_LOOP';
  const isSingle =
    model === 'ONE_VALVE_FILL' || model === 'TWO_VALVE_ISOLATION' || model === 'FILL_WITH_BYPASS';
  const isTriple =
    model === 'TRIPLE_CASCADE' ||
    model === 'TRIPLE_DIRECT_SPLIT' ||
    model === 'TRIPLE_BYPASS_LOOP';

  return (
    <svg viewBox="0 0 96 38" className="h-9 w-full" aria-hidden="true">
      {/* Main Tank(s) */}
      {!isSingle && (
        <rect
          x={4}
          y={16}
          width={15}
          height={17}
          rx={1.5}
          fill={tankFill}
          stroke={stroke}
          strokeWidth={1.4}
        />
      )}
      {isTriple && (
        <rect
          x={54}
          y={16}
          width={14}
          height={17}
          rx={1.5}
          fill={tankFill}
          stroke={stroke}
          strokeWidth={1.4}
        />
      )}
      <rect
        x={isTriple ? 77 : 74}
        y={16}
        width={isTriple ? 15 : 18}
        height={17}
        rx={1.5}
        fill={tankFill}
        stroke={stroke}
        strokeWidth={1.4}
      />

      {/* Suction / Inlet Pipe */}
      <line x1={isSingle ? 4 : 19} y1={28} x2={31} y2={28} stroke={stroke} strokeWidth={1.6} />
      {twoMainValves && (
        <circle cx={25} cy={28} r={2.7} fill={valveFill} stroke="#FFFFFF" strokeWidth={0.7} />
      )}

      {/* Pump */}
      <circle cx={36} cy={28} r={4.5} fill="#FFFFFF" stroke={stroke} strokeWidth={1.5} />

      {/* Riser / Transfer Pipe */}
      <polyline
        points={
          isTriple && !isSplit
            ? '36,23.5 36,12 61,12 61,16'
            : isTriple && isSplit
              ? '36,23.5 36,12 84,12 84,16'
              : '36,23.5 36,12 83,12 83,16'
        }
        fill="none"
        stroke={stroke}
        strokeWidth={1.6}
      />
      {isSplit && <line x1={61} y1={12} x2={61} y2={16} stroke={stroke} strokeWidth={1.6} />}
      {isTriple && !isSplit && (
        <line x1={68} y1={24} x2={77} y2={24} stroke={stroke} strokeWidth={1.6} />
      )}

      {/* Primary Riser Valve */}
      <circle cx={46} cy={12} r={2.7} fill={valveFill} stroke="#FFFFFF" strokeWidth={0.7} />

      {/* Bypass Pipe & Valve */}
      {hasBypass && (
        <>
          <polyline
            points={
              isSingle
                ? '11,28 11,4.5 79,4.5 79,16'
                : isTriple
                  ? '11.5,16 11.5,4.5 85,4.5 85,16'
                  : '19,21 33,21 36,18 39,21 74,21'
            }
            fill="none"
            stroke="#D1602D"
            strokeWidth={2}
            strokeDasharray="3.2 1.8"
            strokeLinejoin="round"
          />
          <circle
            cx={isSingle || isTriple ? 48 : 54}
            cy={isSingle || isTriple ? 4.5 : 21}
            r={2.8}
            fill="#D1602D"
            stroke="#FFFFFF"
            strokeWidth={0.7}
          />
          <rect
            x={isSingle || isTriple ? 53 : 20}
            y={isSingle || isTriple ? 1 : 12.5}
            width={15}
            height={7}
            rx={1.5}
            fill="#FFF7EE"
            stroke="#D1602D"
            strokeWidth={0.7}
          />
          <text
            x={isSingle || isTriple ? 60.5 : 27.5}
            y={isSingle || isTriple ? 6 : 17.5}
            textAnchor="middle"
            className="fill-[#9A431B] font-mono text-[4.8px] font-bold"
          >
            BYP
          </text>
        </>
      )}
    </svg>
  );
};

interface InitialValveDraft {
  label: string;
  kind: CustomTankFlowKind;
  placement: TankFlowPlacement;
  flowRateLpm: string;
}

interface AddBlockModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (systemId: string) => void;
}

const AddBlockForm: React.FC<{ onClose: () => void; onCreated?: (systemId: string) => void }> = ({
  onClose,
  onCreated,
}) => {
  const { addBlock } = useApp();
  const [name, setName] = useState('');
  const [controllerTag, setControllerTag] = useState('');
  const [tankCount, setTankCount] = useState<1 | 2 | 3>(2);
  const [tankModel, setTankModel] = useState<TankHydraulicModel>(() => getDefaultTankModel(2));
  const [tank1Name, setTank1Name] = useState('Tank 1');
  const [tank2Name, setTank2Name] = useState('Tank 2');
  const [tank3Name, setTank3Name] = useState('Tank 3');
  const [tank1Cap, setTank1Cap] = useState('25000');
  const [tank2Cap, setTank2Cap] = useState('20000');
  const [tank3Cap, setTank3Cap] = useState('20000');
  const [initialValves, setInitialValves] = useState<InitialValveDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const availableModels = getTankModelsForCount(tankCount);

  const placementChoices = getTankPlacementChoices(tankCount, {
    tank1Name,
    tank2Name,
    tank3Name,
  });

  const handleSelectTankCount = (next: 1 | 2 | 3) => {
    const currentIdx = Math.max(
      0,
      availableModels.findIndex((m) => m.id === tankModel)
    );
    const nextModels = getTankModelsForCount(next);
    setTankCount(next);
    setTankModel(nextModels[currentIdx]?.id ?? getDefaultTankModel(next));
    const nextChoices = getTankPlacementChoices(next, { tank1Name, tank2Name, tank3Name });
    const allowed = new Set(nextChoices.map((p) => p.value));
    const fallback = nextChoices[0].value;
    setInitialValves((prev) =>
      prev.map((v) => (allowed.has(v.placement) ? v : { ...v, placement: fallback }))
    );
  };

  const tankSlots = [
    {
      index: 1 as const,
      idPrefix: 'tank-1',
      name: tank1Name,
      setName: setTank1Name,
      cap: tank1Cap,
      setCap: setTank1Cap,
    },
    ...(tankCount >= 2
      ? [
          {
            index: 2 as const,
            idPrefix: 'tank-2',
            name: tank2Name,
            setName: setTank2Name,
            cap: tank2Cap,
            setCap: setTank2Cap,
          },
        ]
      : []),
    ...(tankCount === 3
      ? [
          {
            index: 3 as const,
            idPrefix: 'tank-3',
            name: tank3Name,
            setName: setTank3Name,
            cap: tank3Cap,
            setCap: setTank3Cap,
          },
        ]
      : []),
  ];

  const t1Display = tank1Name.trim() || 'Tank 1';
  const t2Display = tank2Name.trim() || 'Tank 2';
  const t3Display = tank3Name.trim() || 'Tank 3';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a block name.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const tankNamingPayload =
        tankCount === 1
          ? {
              destName: tank1Name.trim() || undefined,
              destCapacityLiters: Number(tank1Cap) || 25000,
            }
          : tankCount === 3
            ? {
                sourceName: tank1Name.trim() || undefined,
                sourceCapacityLiters: Number(tank1Cap) || 25000,
                reserveName: tank2Name.trim() || undefined,
                reserveCapacityLiters: Number(tank2Cap) || 20000,
                destName: tank3Name.trim() || undefined,
                destCapacityLiters: Number(tank3Cap) || 20000,
              }
            : {
                sourceName: tank1Name.trim() || undefined,
                sourceCapacityLiters: Number(tank1Cap) || 25000,
                destName: tank2Name.trim() || undefined,
                destCapacityLiters: Number(tank2Cap) || 20000,
              };

      const created = await addBlock({
        name: name.trim(),
        controllerTag: controllerTag.trim() || undefined,
        tankCount,
        tankModel,
        ...tankNamingPayload,
        initialCustomValves: initialValves
          .filter((v) => v.label.trim())
          .map((v) => ({
            label: v.label.trim(),
            kind: v.kind,
            placement: v.placement,
            flowRateLpm: Number(v.flowRateLpm) || 15,
            state: 'OPEN' as const,
          })),
      });
      onClose();
      if (created && onCreated) {
        onCreated(created.systemId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create block.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div>
        <label htmlFor="block-name" className="block text-xs font-medium text-[#1E2B30]">
          Block Name
        </label>
        <div className="relative mt-1">
          <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
          <input
            id="block-name"
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Block A, North Wing, Main Tower"
            className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-8 pr-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      {/* Tank Count Selector (1 / 2 / 3 Tanks) */}
      <div>
        <span className="block text-xs font-medium text-[#1E2B30]">Tank Configuration</span>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {([1, 2, 3] as const).map((count) => {
            const active = tankCount === count;
            return (
              <button
                key={count}
                type="button"
                onClick={() => handleSelectTankCount(count)}
                className={`rounded-lg border px-2.5 py-2 text-center transition-all ${
                  active
                    ? 'border-[#4E9B2A] bg-[#EAF4E4] text-[#142611] shadow-xs'
                    : 'border-[#DCE3DD] bg-[#FAFBF9] text-[#55625C] hover:border-[#B6D6A8] hover:text-[#1E2B30]'
                }`}
              >
                <p className="text-xs font-bold">{count === 1 ? '1 Tank' : `${count} Tanks`}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3 Piping & Valve Models for the selected Tank Type */}
      <div>
        <div className="flex items-center justify-between">
          <span className="block text-xs font-medium text-[#1E2B30]">
            Piping &amp; Valve Model ({tankCount === 1 ? '1 Tank' : `${tankCount} Tanks`})
          </span>
          <span className="text-[10px] text-[#74817B]">Select 1 of 3 layouts</span>
        </div>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {availableModels.map((m) => {
            const active = tankModel === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setTankModel(m.id)}
                className={`flex flex-col items-start gap-1 rounded-lg border p-2 text-left transition-all ${
                  active
                    ? 'border-[#4E9B2A] bg-[#EAF4E4] text-[#142611] shadow-xs'
                    : 'border-[#DCE3DD] bg-[#FAFBF9] text-[#55625C] hover:border-[#B6D6A8] hover:text-[#1E2B30]'
                }`}
              >
                <div className="w-full rounded border border-[#E3EAE0] bg-white px-1 py-0.5">
                  <TankModelMiniSvg model={m.id} active={active} />
                </div>
                <div className="w-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[9.5px] font-bold uppercase text-[#3C7B1F]">
                      {m.code}
                    </span>
                    <span className="rounded bg-white/80 px-1 py-0.2 font-mono text-[9px] text-[#55625C]">
                      {m.valveCountLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] font-bold leading-tight text-[#1E2B30]">
                    {m.title}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label htmlFor="block-ctrl" className="block text-xs font-medium text-[#1E2B30]">
          Controller Name <span className="text-[#74817B]">(optional)</span>
        </label>
        <input
          id="block-ctrl"
          type="text"
          value={controllerTag}
          onChange={(e) => setControllerTag(e.target.value)}
          placeholder="Auto-generated if blank (e.g. CTRL-BLK-01)"
          className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
        />
      </div>

      {/* User-defined Tank Names & Capacities */}
      <div className="space-y-2">
        {tankSlots.map((slot) => (
          <div
            key={slot.index}
            className="grid grid-cols-12 items-end gap-2 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-2"
          >
            <div className="col-span-7">
              <label
                htmlFor={`${slot.idPrefix}-name`}
                className="block text-[11px] font-medium text-[#1E2B30]"
              >
                Tank {slot.index} Name / Designation
              </label>
              <input
                id={`${slot.idPrefix}-name`}
                type="text"
                value={slot.name}
                onChange={(e) => slot.setName(e.target.value)}
                placeholder="e.g. Sump, Overhead, Storage, Buffer"
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
            <div className="col-span-5">
              <label
                htmlFor={`${slot.idPrefix}-cap`}
                className="block text-[11px] font-medium text-[#1E2B30]"
              >
                Capacity (L)
              </label>
              <input
                id={`${slot.idPrefix}-cap`}
                type="number"
                min={500}
                step={500}
                value={slot.cap}
                onChange={(e) => slot.setCap(e.target.value)}
                className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
          </div>
        ))}
      </div>

      {/* Initial Valve & Flow Lines */}
      <div className="rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Droplets className="h-3.5 w-3.5 text-[#3C7B1F]" />
            <span className="text-xs font-semibold text-[#1E2B30]">Valves &amp; Flow Lines</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() =>
              setInitialValves((prev) => [
                ...prev,
                {
                  label: '',
                  kind: 'VALVE_AND_FLOW',
                  placement: placementChoices[0].value,
                  flowRateLpm: '15',
                },
              ])
            }
          >
            <Plus className="h-3 w-3" />
            Add Valve / Flow
          </Button>
        </div>

        <p className="text-[10.5px] text-[#55625C]">
          {formatCoreFlowSummary(tankCount, tankModel, {
            t1: t1Display,
            t2: t2Display,
            t3: t3Display,
          })}
        </p>

        {initialValves.map((row, idx) => (
          <div
            key={idx}
            className="grid grid-cols-12 items-center gap-1.5 rounded-md border border-[#E3E9E4] bg-white p-2"
          >
            <input
              type="text"
              value={row.label}
              onChange={(e) =>
                setInitialValves((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                )
              }
              placeholder="e.g. Borewell Fill"
              className="col-span-5 h-8 rounded border border-[#DCE3DD] bg-white px-2 text-xs text-[#26343A]"
            />
            <Select
              size="sm"
              wrapperClassName="col-span-7"
              value={row.placement}
              onChange={(e) =>
                setInitialValves((prev) =>
                  prev.map((item, i) =>
                    i === idx
                      ? { ...item, placement: e.target.value as TankFlowPlacement }
                      : item
                  )
                )
              }
            >
              {placementChoices.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
            <Select
              size="sm"
              wrapperClassName="col-span-6"
              value={row.kind}
              onChange={(e) =>
                setInitialValves((prev) =>
                  prev.map((item, i) =>
                    i === idx ? { ...item, kind: e.target.value as CustomTankFlowKind } : item
                  )
                )
              }
            >
              <option value="VALVE_AND_FLOW">Motorized Valve + Flow</option>
              <option value="VALVE">Control Valve Only</option>
              <option value="FLOW_LINE">Flow Pipe / Sensor</option>
            </Select>
            <div className="col-span-4 flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={500}
                value={row.flowRateLpm}
                onChange={(e) =>
                  setInitialValves((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, flowRateLpm: e.target.value } : item
                    )
                  )
                }
                title="Flow rate (L/m)"
                className="h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 text-center font-mono text-xs text-[#26343A]"
              />
              <span className="shrink-0 font-mono text-[10px] text-[#74817B]">L/m</span>
            </div>
            <button
              type="button"
              onClick={() => setInitialValves((prev) => prev.filter((_, i) => i !== idx))}
              className="col-span-2 flex h-8 items-center justify-center rounded border border-[#E3E9E4] text-[#74817B] hover:border-[#F3C4C1] hover:text-[#C82820]"
              title="Remove"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={submitting}>
          <Plus className="h-3.5 w-3.5" />
          {submitting ? 'Adding…' : 'Add Block'}
        </Button>
      </div>
    </form>
  );
};

export const AddBlockModal: React.FC<AddBlockModalProps> = ({ open, onClose, onCreated }) => (
  <Modal
    open={open}
    onClose={onClose}
    title="Add Apartment Block"
    subtitle="Choose 1, 2, or 3 tanks, select a piping/valve model, name each tank, and configure extra flows."
    maxWidthClass="max-w-lg"
  >
    {open && <AddBlockForm onClose={onClose} onCreated={onCreated} />}
  </Modal>
);

interface AddHouseModalProps {
  open: boolean;
  onClose: () => void;
  defaultSystemId?: string;
}

const AddHouseForm: React.FC<{ onClose: () => void; defaultSystemId?: string }> = ({
  onClose,
  defaultSystemId,
}) => {
  const { scadaSystems, activeScadaSystem, addHouse } = useApp();
  const blocks = Object.values(scadaSystems);
  const [targetBlockId, setTargetBlockId] = useState(
    defaultSystemId || activeScadaSystem?.systemId || blocks[0]?.systemId || ''
  );
  const [houseName, setHouseName] = useState('');
  const [floorLabel, setFloorLabel] = useState('');
  const [burstLimit, setBurstLimit] = useState('120');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBlockId) {
      setError('Add a block first before adding a house.');
      return;
    }
    if (!houseName.trim()) {
      setError('Please enter a house name or flat number.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await addHouse(targetBlockId, {
        houseName: houseName.trim(),
        floorLabel: floorLabel.trim() || undefined,
        shortWindowLimitLiters: Number(burstLimit) || 120,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add house.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div>
        <label htmlFor="house-block" className="block text-xs font-medium text-[#1E2B30]">
          Target Block
        </label>
        <Select
          id="house-block"
          size="md"
          wrapperClassName="mt-1 w-full"
          value={targetBlockId}
          onChange={(e) => setTargetBlockId(e.target.value)}
          className="font-normal"
        >
          {blocks.length === 0 ? (
            <option value="">No blocks configured</option>
          ) : (
            blocks.map((b) => (
              <option key={b.systemId} value={b.systemId}>
                {b.blockCode}
              </option>
            ))
          )}
        </Select>
      </div>

      <div>
        <label htmlFor="house-name" className="block text-xs font-medium text-[#1E2B30]">
          House / Unit Name
        </label>
        <div className="relative mt-1">
          <Home className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
          <input
            id="house-name"
            type="text"
            autoFocus
            value={houseName}
            onChange={(e) => setHouseName(e.target.value)}
            placeholder="e.g. House 1, Flat 101"
            className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-8 pr-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="house-floor" className="block text-xs font-medium text-[#1E2B30]">
            Floor / Zone <span className="text-[#74817B]">(optional)</span>
          </label>
          <input
            id="house-floor"
            type="text"
            value={floorLabel}
            onChange={(e) => setFloorLabel(e.target.value)}
            placeholder="e.g. Ground, 1st"
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="house-limit" className="block text-xs font-medium text-[#1E2B30]">
            Burst Threshold (L)
          </label>
          <input
            id="house-limit"
            type="number"
            min={10}
            step={10}
            value={burstLimit}
            onChange={(e) => setBurstLimit(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={submitting || blocks.length === 0}
        >
          <Plus className="h-3.5 w-3.5" />
          {submitting ? 'Adding…' : 'Add House'}
        </Button>
      </div>
    </form>
  );
};

export const AddHouseModal: React.FC<AddHouseModalProps> = ({
  open,
  onClose,
  defaultSystemId,
}) => (
  <Modal
    open={open}
    onClose={onClose}
    title="Add House Connection"
    subtitle="Connect a house / unit meter to a block's roof distribution tank."
  >
    {open && <AddHouseForm onClose={onClose} defaultSystemId={defaultSystemId} />}
  </Modal>
);
