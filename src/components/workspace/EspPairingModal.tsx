import React, { useState } from 'react';
import { Cpu, Home, Link2, RefreshCw, Wifi } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface EspPairingModalProps {
  open: boolean;
  onClose: () => void;
}

export const EspPairingModal: React.FC<EspPairingModalProps> = ({ open, onClose }) => {
  const {
    currentUser,
    userTier,
    scadaSystems,
    selectedSystemId,
    discoveredEsps,
    scanForEsps,
    pairEspDevice,
    pushToast,
  } = useApp();

  const blocks = Object.values(scadaSystems);
  const [pairingCode, setPairingCode] = useState('');
  const [targetScope, setTargetScope] = useState<'HOUSE' | 'BLOCK'>(
    userTier === 'Admin' ? 'BLOCK' : 'HOUSE'
  );
  const [targetSystemId, setTargetSystemId] = useState(
    currentUser?.assignedSystemId || selectedSystemId || blocks[0]?.systemId || ''
  );
  const [targetHouseId, setTargetHouseId] = useState(currentUser?.assignedHouseId || '');
  const [scanning, setScanning] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState('');

  const effectiveSystemId =
    userTier === 'Admin'
      ? targetSystemId || blocks[0]?.systemId || ''
      : currentUser?.assignedSystemId || '';
  const effectiveHouseId =
    userTier === 'Admin' ? targetHouseId : currentUser?.assignedHouseId || '';
  const selectedBlock = scadaSystems[effectiveSystemId];

  const handleScan = async () => {
    setScanning(true);
    setError('');
    try {
      const devices = await scanForEsps();
      if (devices.length === 0) {
        pushToast({
          title: 'Scan Complete',
          description: 'No nearby ESP devices announced yet — enter a pairing code directly.',
          variant: 'info',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handlePair = async (codeToPair: string) => {
    const clean = codeToPair.trim().toUpperCase();
    if (!clean) {
      setError('Enter the ESP pairing code (e.g. GSV-48A2).');
      return;
    }
    setPairing(true);
    setError('');
    try {
      await pairEspDevice({
        pairingCode: clean,
        systemId: effectiveSystemId || undefined,
        houseId: targetScope === 'HOUSE' ? effectiveHouseId || undefined : undefined,
        scope: userTier === 'Admin' ? targetScope : 'HOUSE',
      });
      setPairingCode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing failed.');
    } finally {
      setPairing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan & Pair ESP Device"
      subtitle="Private to your account — paired ESPs are hidden from other house residents."
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handlePair(pairingCode)}
            disabled={pairing || !pairingCode.trim()}
          >
            <Link2 className="h-3.5 w-3.5" />
            {pairing ? 'Connecting…' : 'Connect ESP Code'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-[#1E2B30]">Nearby / Announced ESPs</p>
            <p className="text-[11px] text-[#74817B]">
              Click a discovered ESP below or type the device pairing code.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleScan()} disabled={scanning}>
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan ESPs'}
          </Button>
        </div>

        {discoveredEsps.length > 0 && (
          <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
            {discoveredEsps.map((dev) => {
              const isPaired = Boolean(dev.pairedSystemId || dev.pairedHouseId);
              return (
                <div
                  key={dev.pairingCode}
                  className="flex items-center justify-between gap-2 rounded-md border border-[#D4E2CF] bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Wifi className="h-3.5 w-3.5 text-[#4E9B2A]" />
                      <span className="font-mono font-bold text-[#1E2B30]">{dev.pairingCode}</span>
                      <Badge tone={isPaired ? 'green' : 'neutral'}>
                        {isPaired ? 'Paired' : 'Available'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] text-[#74817B]">
                      {dev.deviceId}
                      {dev.ipAddress ? ` · ${dev.ipAddress}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={isPaired ? 'secondary' : 'primary'}
                    disabled={pairing}
                    onClick={() => void handlePair(dev.pairingCode)}
                  >
                    Connect
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {userTier === 'Admin' && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-[#26343A]">Target Level</label>
              <Select
                size="md"
                wrapperClassName="mt-1 w-full"
                value={targetScope}
                onChange={(e) => setTargetScope(e.target.value as 'BLOCK' | 'HOUSE')}
              >
                <option value="BLOCK">Block Controller</option>
                <option value="HOUSE">Specific House</option>
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#26343A]">Block</label>
              <Select
                size="md"
                wrapperClassName="mt-1 w-full"
                value={effectiveSystemId}
                onChange={(e) => {
                  setTargetSystemId(e.target.value);
                  setTargetHouseId('');
                }}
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
            {targetScope === 'HOUSE' && selectedBlock && (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-[#26343A]">House</label>
                <Select
                  size="md"
                  wrapperClassName="mt-1 w-full"
                  value={effectiveHouseId}
                  onChange={(e) => setTargetHouseId(e.target.value)}
                >
                  <option value="">Select house…</option>
                  {selectedBlock.destinationTank.floorUsers.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.userName} ({h.unitLabel})
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="esp-pair-code" className="block text-xs font-medium text-[#1E2B30]">
            Or Enter ESP Pairing Code
          </label>
          <div className="relative mt-1">
            <Cpu className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
            <input
              id="esp-pair-code"
              type="text"
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value)}
              placeholder="e.g. GSV-48A2"
              className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-8 pr-3 font-mono text-xs uppercase text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <p className="rounded border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

export const ResidentSetupCard: React.FC = () => {
  const { currentUser, userTier, blockDirectory, assignUserHouse } = useApp();
  const [blockId, setBlockId] = useState(blockDirectory[0]?.systemId ?? '');
  const [houseId, setHouseId] = useState('');
  const [saving, setSaving] = useState(false);

  if (userTier === 'Admin' || (currentUser?.assignedSystemId && currentUser?.assignedHouseId)) {
    return null;
  }

  const chosenBlock =
    blockDirectory.find((b) => b.systemId === blockId) ?? blockDirectory[0];
  const houses = chosenBlock?.houses ?? [];
  const chosenHouseId = houseId || houses[0]?.id || '';

  const handleConnect = async () => {
    if (!chosenBlock || !chosenHouseId) return;
    setSaving(true);
    try {
      await assignUserHouse(chosenBlock.systemId, chosenHouseId);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-lg border border-[#A9CD9C] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Home className="mt-0.5 h-4 w-4 shrink-0 text-[#3C7B1F]" />
          <div>
            <p className="text-sm font-bold text-[#1E2B30]">Connect Your Block &amp; House</p>
            <p className="text-xs text-[#55625C]">
              Select your apartment block and unit to access private water controls, device pairing,
              and your block&apos;s motor &amp; tank activity log.
            </p>
          </div>
        </div>
        {blockDirectory.length === 0 ? (
          <Badge tone="neutral">Waiting for Admin to configure blocks</Badge>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Select your block"
              value={chosenBlock?.systemId ?? ''}
              onChange={(e) => {
                setBlockId(e.target.value);
                setHouseId('');
              }}
            >
              {blockDirectory.map((b) => (
                <option key={b.systemId} value={b.systemId}>
                  {b.blockCode}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Select your house"
              value={chosenHouseId}
              onChange={(e) => setHouseId(e.target.value)}
            >
              {houses.length === 0 ? (
                <option value="">No houses in block</option>
              ) : (
                houses.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.userName} ({h.unitLabel})
                  </option>
                ))
              )}
            </Select>
            <Button
              size="sm"
              variant="primary"
              disabled={!chosenBlock || !chosenHouseId || saving}
              onClick={() => void handleConnect()}
            >
              {saving ? 'Connecting…' : 'Connect My House'}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
};
