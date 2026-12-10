import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  WifiOff,
  Wrench,
} from 'lucide-react';
import type {
  DiscoveredEspDevice,
  EspPlcChannel,
  ModEspModuleSettings,
  PinAssignment,
  PlcChannelDirection,
  ScadaSystemSnapshot,
} from '../../types/domain';
import {
  getFrontendBoardProfile,
  inferPinDirection,
  INPUT_SIGNAL_PRESETS,
  normalizeFrontendPins,
  OUTPUT_SIGNAL_PRESETS,
  validateFrontendPinDraft,
} from '../../utils/boardPins';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';

type PinFilterMode = 'ALL' | 'ASSIGNED' | 'AVAILABLE' | 'INPUT' | 'OUTPUT' | 'RESERVED';

interface EspPlcIoAssignmentPanelProps {
  discoveredEsps: DiscoveredEspDevice[];
  espModules: Record<string, ModEspModuleSettings>;
  scadaSystems: Record<string, ScadaSystemSnapshot>;
  backendStatus: 'connected' | 'offline' | 'connecting' | 'checking';
  selectedDeviceCode: string;
  onSelectDeviceCode: (code: string) => void;
  onSaveDevicePins: (pairingCode: string, pinAssignments: PinAssignment[]) => Promise<void>;
  onNavigateToEspTab: () => void;
}

function defaultLabelForRole(role: string): string {
  const all = [...INPUT_SIGNAL_PRESETS, ...OUTPUT_SIGNAL_PRESETS];
  return all.find((p) => p.value === role)?.label.split(' · ')[0] ?? role;
}

function formatSyncLabel(ch?: EspPlcChannel): {
  text: string;
  tone: 'green' | 'orange' | 'neutral' | 'red';
} {
  if (!ch) return { text: 'Saved on Device', tone: 'neutral' };
  if (ch.direction === 'INPUT') {
    if (ch.overrideMode === 'FORCED') {
      return {
        text: `FORCED ${ch.active ? 'HIGH' : 'LOW'}${
          typeof ch.reportedActive === 'boolean'
            ? ` (HW ${ch.reportedActive ? 'HIGH' : 'LOW'})`
            : ''
        }`,
        tone: 'orange',
      };
    }
    if (typeof ch.reportedActive === 'boolean') {
      return {
        text: `HW ${ch.reportedActive ? 'HIGH' : 'LOW'}`,
        tone: ch.reportedActive ? 'green' : 'neutral',
      };
    }
    return { text: ch.active ? 'HIGH (Auto)' : 'LOW (Auto)', tone: ch.active ? 'green' : 'neutral' };
  }

  const cmdLabel = ch.active ? 'Cmd ON' : 'Cmd OFF';
  if (ch.syncStatus === 'CONFIRMED') {
    return { text: `${cmdLabel} · Confirmed`, tone: 'green' };
  }
  if (ch.syncStatus === 'UNSUPPORTED') {
    return { text: `${cmdLabel} · Unsupported FW`, tone: 'red' };
  }
  if (ch.syncStatus === 'COMMAND_QUEUED' || ch.syncStatus === 'PENDING_HARDWARE') {
    return { text: `${cmdLabel} · Queued`, tone: 'orange' };
  }
  return { text: `${cmdLabel} · Offline`, tone: 'neutral' };
}

export const EspPlcIoAssignmentPanel: React.FC<EspPlcIoAssignmentPanelProps> = ({
  discoveredEsps,
  espModules,
  scadaSystems,
  backendStatus,
  selectedDeviceCode,
  onSelectDeviceCode,
  onSaveDevicePins,
  onNavigateToEspTab,
}) => {
  const availableModuleCodes = useMemo(
    () =>
      Array.from(
        new Set([
          ...discoveredEsps.map((d) => d.pairingCode),
          ...Object.keys(espModules),
        ])
      ),
    [discoveredEsps, espModules]
  );

  const activeDeviceCode =
    selectedDeviceCode && availableModuleCodes.includes(selectedDeviceCode)
      ? selectedDeviceCode
      : (availableModuleCodes[0] ?? '');

  const device = discoveredEsps.find(
    (d) => d.pairingCode.toUpperCase() === activeDeviceCode.toUpperCase()
  );
  const modEntry = Object.values(espModules).find(
    (m) =>
      m.moduleId.toUpperCase() === activeDeviceCode.toUpperCase() ||
      (device && m.moduleId.toUpperCase() === device.deviceId.toUpperCase())
  );
  const boardType = modEntry?.boardType ?? device?.boardType ?? device?.firmwareVersion ?? 'ESP32';
  const boardProfile = useMemo(() => getFrontendBoardProfile(boardType), [boardType]);
  const linkedSystemId = device?.pairedSystemId ?? modEntry?.systemId;
  const linkedSystem = linkedSystemId ? scadaSystems[linkedSystemId] : undefined;

  const baseAssignments = useMemo<PinAssignment[]>(() => {
    if (!activeDeviceCode) return [];
    const saved = device?.pinAssignments ?? [];
    return saved.map((row) => ({
      ...row,
      direction: inferPinDirection(row),
      label: row.label?.trim() || defaultLabelForRole(row.role),
      enabled: row.enabled ?? true,
      activeLow: row.activeLow ?? false,
    }));
  }, [activeDeviceCode, device?.pinAssignments]);

  const [editDraft, setEditDraft] = useState<{ code: string; rows: PinAssignment[] } | null>(null);
  const pinDraft = editDraft && editDraft.code === activeDeviceCode ? editDraft.rows : baseAssignments;
  const isDirty = editDraft !== null && editDraft.code === activeDeviceCode;

  const [filterMode, setFilterMode] = useState<PinFilterMode>('ALL');
  const [formPin, setFormPin] = useState<string>('');
  const [formDir, setFormDir] = useState<PlcChannelDirection>('INPUT');
  const [formRole, setFormRole] = useState<string>('FLOAT_LOW');
  const [formLabel, setFormLabel] = useState<string>('Float Switch Low');
  const [formTag, setFormTag] = useState<string>('');
  const [formActiveLow, setFormActiveLow] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [saveError, setSaveError] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // Lookup map: canonical pin -> assigned row
  const assignedByCanonical = useMemo(() => {
    const map = new Map<string, { row: PinAssignment; index: number }>();
    pinDraft.forEach((row, index) => {
      if (row.enabled === false) return;
      for (const tok of normalizeFrontendPins(boardType, row.pin)) {
        map.set(tok, { row, index });
      }
    });
    return map;
  }, [boardType, pinDraft]);

  // First available non-reserved pin default
  const defaultAvailablePin = useMemo(() => {
    const firstFree = boardProfile.pins.find(
      (p) => !p.isReserved && !assignedByCanonical.has(p.canonicalPin)
    );
    return firstFree?.pin ?? boardProfile.pins.find((p) => !p.isReserved)?.pin ?? '';
  }, [assignedByCanonical, boardProfile.pins]);

  const effectiveFormPin =
    formPin && boardProfile.pins.some((p) => p.pin === formPin) ? formPin : defaultAvailablePin;

  const selectedPinMeta = boardProfile.pins.find((p) => p.pin === effectiveFormPin);
  const effectiveFormDir: PlcChannelDirection =
    selectedPinMeta && !selectedPinMeta.supportsOutput ? 'INPUT' : formDir;
  const effectiveFormRole =
    effectiveFormDir === 'INPUT' && OUTPUT_SIGNAL_PRESETS.some((p) => p.value === formRole)
      ? INPUT_SIGNAL_PRESETS[0].value
      : formRole;

  const draftErrors = useMemo(
    () => validateFrontendPinDraft(boardType, pinDraft),
    [boardType, pinDraft]
  );

  const updateDraft = (updater: (prev: PinAssignment[]) => PinAssignment[]) => {
    setSaveError('');
    setEditDraft({ code: activeDeviceCode, rows: updater(pinDraft) });
  };

  const handleAssignPin = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!effectiveFormPin) {
      setFormError('Select a physical GPIO pin first.');
      return;
    }
    const cleanLabel = formLabel.trim() || defaultLabelForRole(effectiveFormRole);
    if (!cleanLabel) {
      setFormError('Enter a channel or signal name.');
      return;
    }
    const newRow: PinAssignment = {
      pin: effectiveFormPin,
      direction: effectiveFormDir,
      role: effectiveFormRole,
      label: cleanLabel,
      tag: formTag.trim() ? formTag.trim().toUpperCase() : undefined,
      activeLow: formActiveLow,
      enabled: true,
    };
    const nextRows = [...pinDraft, newRow];
    const errs = validateFrontendPinDraft(boardType, nextRows);
    if (errs.length > 0) {
      setFormError(errs[0]);
      return;
    }
    updateDraft(() => nextRows);
    setFormTag('');
    setFormActiveLow(false);
    setFormPin('');
  };

  const handleSaveAll = async () => {
    if (!activeDeviceCode) return;
    setSaveError('');
    if (draftErrors.length > 0) {
      setSaveError(draftErrors[0]);
      return;
    }
    setSaving(true);
    try {
      await onSaveDevicePins(activeDeviceCode, pinDraft);
      setEditDraft(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save GPIO assignments.');
    } finally {
      setSaving(false);
    }
  };

  const plcChannels = linkedSystem?.plcChannels ?? [];

  // Combine board profile pins + any assigned custom pins not in profile list
  const pinRows = useMemo(() => {
    const profileRows = boardProfile.pins.map((meta) => {
      const match = assignedByCanonical.get(meta.canonicalPin);
      return {
        meta,
        assignment: match?.row,
        assignmentIndex: match?.index ?? -1,
        extraCustom: false,
      };
    });
    const extraRows = pinDraft
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        const toks = normalizeFrontendPins(boardType, row.pin);
        return !toks.some((t) => boardProfile.pins.some((p) => p.canonicalPin === t));
      })
      .map(({ row, index }) => ({
        meta: {
          pin: row.pin,
          canonicalPin: normalizeFrontendPins(boardType, row.pin)[0] ?? row.pin,
          supportsInput: true,
          supportsOutput: true,
          isAdc: false,
          isReserved: false,
          note: 'Custom / Multi-pin assignment',
        },
        assignment: row,
        assignmentIndex: index,
        extraCustom: true,
      }));
    return [...profileRows, ...extraRows];
  }, [assignedByCanonical, boardProfile.pins, boardType, pinDraft]);

  const filteredPinRows = pinRows.filter((item) => {
    const dir = item.assignment ? inferPinDirection(item.assignment) : null;
    if (filterMode === 'ASSIGNED') return Boolean(item.assignment);
    if (filterMode === 'AVAILABLE') return !item.assignment && !item.meta.isReserved;
    if (filterMode === 'INPUT') return dir === 'INPUT' || (!item.assignment && item.meta.supportsInput && !item.meta.supportsOutput);
    if (filterMode === 'OUTPUT') return dir === 'OUTPUT';
    if (filterMode === 'RESERVED') return item.meta.isReserved || (!item.meta.supportsOutput && !item.meta.supportsInput);
    return true;
  });

  const signalPresets = effectiveFormDir === 'INPUT' ? INPUT_SIGNAL_PRESETS : OUTPUT_SIGNAL_PRESETS;

  return (
    <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-4">
      <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
        <div className="flex items-center gap-2">
          <Wrench className="h-4 w-4 text-[#2D6E15]" />
          <div>
            <h2 className="gsv-heading">ESP PLC I/O Assignment</h2>
            <p className="text-[11px] text-[#55625C]">
              Assign physical GPIO pins as Digital Inputs or Digital Outputs with board capability checks
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            size="sm"
            aria-label="Select ESP or Arduino Device"
            value={activeDeviceCode}
            onChange={(e) => {
              onSelectDeviceCode(e.target.value);
              setEditDraft(null);
              setFormError('');
              setSaveError('');
            }}
          >
            {availableModuleCodes.length === 0 ? (
              <option value="">No Paired / Registered Device</option>
            ) : (
              availableModuleCodes.map((code) => {
                const dev = discoveredEsps.find((d) => d.pairingCode === code);
                return (
                  <option key={code} value={code}>
                    {code} {dev?.deviceId ? `· ${dev.deviceId}` : ''}
                  </option>
                );
              })
            )}
          </Select>
        </div>
      </div>

      {backendStatus === 'offline' && (
        <div className="flex items-center gap-2 rounded-md border border-[#F5CBA7] bg-[#FEF5EC] px-3 py-2 text-xs text-[#9C4A1A]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>
            Backend server is offline. Pin edits cannot be persisted until the server reconnects.
          </span>
        </div>
      )}

      {!activeDeviceCode ? (
        <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
          <p className="font-semibold text-[#1E2B30]">No paired or registered hardware controller yet</p>
          <p className="mt-1">
            Register an ESP32, ESP8266, or Arduino board under ESP Modules or pair a discovered device first.
          </p>
          <div className="mt-3">
            <Button size="sm" variant="secondary" onClick={onNavigateToEspTab}>
              <Cpu className="h-3.5 w-3.5" />
              Open ESP Modules
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Device & Board Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono font-bold text-[#1E2B30]">
                {activeDeviceCode}
              </span>
              <Badge tone="green">{boardProfile.displayName}</Badge>
              <span className="font-mono text-[11px] text-[#55625C]">
                {boardProfile.logicVoltageV.toFixed(1)}V Logic
              </span>
              {linkedSystem ? (
                <Badge tone="neutral">Block: {linkedSystem.blockCode}</Badge>
              ) : (
                <Badge tone="orange">Unlinked to Block</Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {device?.supportsGpioIo === true ? (
                <Badge tone="green" dot>
                  Dynamic GPIO Telemetry Active
                </Badge>
              ) : device?.supportsGpioIo === false ? (
                <Badge tone="orange" dot>
                  Legacy Firmware (Built-in Relays/Valves Only)
                </Badge>
              ) : (
                <Badge tone="neutral">Awaiting Device Telemetry</Badge>
              )}
              <span className="font-mono text-[11px] text-[#55625C]">
                {pinDraft.filter((p) => p.enabled !== false).length} Assigned ·{' '}
                {
                  boardProfile.pins.filter(
                    (p) => !p.isReserved && !assignedByCanonical.has(p.canonicalPin)
                  ).length
                }{' '}
                Available
              </span>
            </div>
          </div>

          {/* Assign New Pin Form */}
          <form
            onSubmit={handleAssignPin}
            className="rounded-lg border border-[#DCE5DA] bg-[#F7FAF5] p-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1E2B30]">
                Assign GPIO Pin to Input or Output Channel
              </span>
              {selectedPinMeta?.note && (
                <span className="text-[11px] font-medium text-[#A8491E]">
                  {selectedPinMeta.canonicalPin}: {selectedPinMeta.note}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Physical Pin ({boardProfile.boardId})
                </label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  aria-label="Physical GPIO Pin"
                  value={effectiveFormPin}
                  onChange={(e) => {
                    setFormPin(e.target.value);
                    setFormError('');
                  }}
                >
                  {boardProfile.pins.map((p) => {
                    const isUsed = assignedByCanonical.has(p.canonicalPin);
                    const tag = p.isReserved
                      ? 'Reserved'
                      : isUsed
                        ? `Assigned (${assignedByCanonical.get(p.canonicalPin)?.row.tag || 'In Use'})`
                        : !p.supportsOutput
                          ? 'Input-Only'
                          : 'Available';
                    return (
                      <option key={p.canonicalPin} value={p.pin} disabled={p.isReserved || isUsed}>
                        {p.pin} · {tag}
                      </option>
                    );
                  })}
                </Select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">Direction</label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  aria-label="Pin Direction"
                  value={effectiveFormDir}
                  onChange={(e) => {
                    const nextDir = e.target.value as PlcChannelDirection;
                    setFormDir(nextDir);
                    const nextPresets =
                      nextDir === 'INPUT' ? INPUT_SIGNAL_PRESETS : OUTPUT_SIGNAL_PRESETS;
                    setFormRole(nextPresets[0].value);
                    setFormLabel(defaultLabelForRole(nextPresets[0].value));
                    setFormError('');
                  }}
                >
                  <option value="INPUT">Digital Input</option>
                  <option value="OUTPUT" disabled={selectedPinMeta ? !selectedPinMeta.supportsOutput : false}>
                    Digital Output
                  </option>
                </Select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Signal / Channel Preset
                </label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  aria-label="Signal Preset"
                  value={effectiveFormRole}
                  onChange={(e) => {
                    setFormRole(e.target.value);
                    setFormLabel(defaultLabelForRole(e.target.value));
                    setFormError('');
                  }}
                >
                  {signalPresets.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Channel Name *
                </label>
                <input
                  type="text"
                  required
                  value={formLabel}
                  onChange={(e) => {
                    setFormLabel(e.target.value);
                    setFormError('');
                  }}
                  placeholder="e.g. Float Low"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-white px-2 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="flex items-end gap-1.5 sm:col-span-2">
                <label
                  className="flex h-8 cursor-pointer items-center gap-1 rounded border border-[#DCE3DD] bg-white px-2 text-[11px] text-[#26343A]"
                  title="Invert logic (Active LOW)"
                >
                  <input
                    type="checkbox"
                    checked={formActiveLow}
                    onChange={(e) => setFormActiveLow(e.target.checked)}
                    className="accent-[#D1602D]"
                  />
                  Inv
                </label>
                <Button type="submit" size="sm" variant="primary" className="h-8 flex-1">
                  <Plus className="h-3.5 w-3.5" />
                  Assign
                </Button>
              </div>
            </div>

            {formError && (
              <div className="flex items-center gap-1.5 rounded border border-[#F3C4C1] bg-[#FDECEA] px-2.5 py-1.5 text-xs text-[#A82019]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{formError}</span>
              </div>
            )}
          </form>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['ALL', 'All Pins'],
                  ['ASSIGNED', 'Assigned'],
                  ['AVAILABLE', 'Available'],
                  ['INPUT', 'Inputs'],
                  ['OUTPUT', 'Outputs'],
                  ['RESERVED', 'Invalid / Reserved'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterMode(key)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    filterMode === key
                      ? 'border-[#4E9B2A] bg-[#EAF4E4] text-[#1E3B16]'
                      : 'border-[#DCE3DD] bg-white text-[#55625C] hover:border-[#B6D6A8]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {isDirty && <Badge tone="orange">Unsaved Changes</Badge>}
          </div>

          {/* Complete Board Pin Table / Responsive Cards */}
          <div className="space-y-1.5">
            {filteredPinRows.map(({ meta, assignment, assignmentIndex }) => {
              const dir = assignment ? inferPinDirection(assignment) : null;
              const matchedChannel = assignment
                ? plcChannels.find(
                    (ch) =>
                      ch.id === assignment.channelId ||
                      (assignment.tag && ch.tag === assignment.tag) ||
                      normalizeFrontendPins(boardType, ch.pin)[0] === meta.canonicalPin
                  )
                : undefined;
              const syncMeta = assignment ? formatSyncLabel(matchedChannel) : null;

              const statusBadge = meta.isReserved
                ? { label: 'Invalid / Reserved', tone: 'red' as const }
                : assignment
                  ? { label: 'Assigned', tone: 'green' as const }
                  : { label: 'Available', tone: 'neutral' as const };

              return (
                <div
                  key={`${meta.canonicalPin}-${assignmentIndex}`}
                  className={`flex flex-col gap-2 rounded-lg border p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between ${
                    meta.isReserved
                      ? 'border-[#F3C4C1]/80 bg-[#FDECEA]/35'
                      : assignment
                        ? 'border-[#B6D6A8] bg-[#F5FAF2]'
                        : 'border-[#E3E9E4] bg-[#FAFBF9]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="min-w-[82px] rounded border border-[#DCE3DD] bg-white px-2 py-0.5 text-center font-mono font-bold text-[#1E2B30]">
                      {meta.pin}
                    </span>
                    <Badge tone={statusBadge.tone} dot={statusBadge.tone === 'green'}>
                      {statusBadge.label}
                    </Badge>
                    {meta.isReserved ? (
                      <span className="text-[11px] text-[#A82019]">{meta.note}</span>
                    ) : !assignment ? (
                      <span className="text-[11px] text-[#55625C]">
                        {meta.supportsOutput ? 'Digital I/O' : 'Digital Input Only'}
                        {meta.isAdc ? ' · ADC' : ''}
                        {meta.note ? ` · ${meta.note}` : ''}
                      </span>
                    ) : (
                      <>
                        <Badge tone={dir === 'INPUT' ? 'orange' : 'green'}>{dir}</Badge>
                        {assignment.tag && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#26343A]">
                            {assignment.tag}
                          </span>
                        )}
                        <input
                          type="text"
                          value={assignment.label ?? ''}
                          aria-label={`${meta.pin} Channel Name`}
                          onChange={(e) =>
                            updateDraft((prev) =>
                              prev.map((row, idx) =>
                                idx === assignmentIndex ? { ...row, label: e.target.value } : row
                              )
                            )
                          }
                          className="h-7 min-w-[150px] rounded border border-[#DCE3DD] bg-white px-2 text-xs font-semibold text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                        />
                        {syncMeta && <Badge tone={syncMeta.tone}>{syncMeta.text}</Badge>}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {assignment && !meta.isReserved && (
                      <>
                        <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[#26343A]">
                          <input
                            type="checkbox"
                            checked={assignment.activeLow ?? false}
                            onChange={(e) =>
                              updateDraft((prev) =>
                                prev.map((row, idx) =>
                                  idx === assignmentIndex
                                    ? { ...row, activeLow: e.target.checked }
                                    : row
                                )
                              )
                            }
                            className="accent-[#D1602D]"
                          />
                          Active-Low
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft((prev) =>
                              prev.filter((_, idx) => idx !== assignmentIndex)
                            )
                          }
                          title="Unassign pin"
                          className="inline-flex items-center gap-1 rounded border border-[#F3C4C1] bg-white px-2 py-1 text-[11px] font-semibold text-[#A82019] hover:bg-[#FDECEA]"
                        >
                          <Trash2 className="h-3 w-3" />
                          Unassign
                        </button>
                      </>
                    )}
                    {!assignment && !meta.isReserved && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setFormPin(meta.pin);
                          if (!meta.supportsOutput) {
                            setFormDir('INPUT');
                            setFormRole('FLOAT_LOW');
                            setFormLabel(defaultLabelForRole('FLOAT_LOW'));
                          }
                          setFormError('');
                        }}
                      >
                        <Plus className="h-3 w-3" />
                        Select Pin
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {(draftErrors.length > 0 || saveError) && (
            <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {saveError || draftErrors[0]}
              </p>
            </div>
          )}

          {/* Save Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2EE] pt-3">
            <div className="flex items-center gap-2 text-[11px] text-[#55625C]">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4E9B2A]" />
              <span>
                Saved assignments persist across restarts and appear immediately in Live Operations PLC I/O controls.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isDirty && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEditDraft(null);
                    setSaveError('');
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Discard
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                disabled={saving || backendStatus === 'offline' || draftErrors.length > 0}
                onClick={() => void handleSaveAll()}
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving & Syncing…' : 'Save & Push Assignments'}
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
