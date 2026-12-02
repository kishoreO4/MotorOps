import React, { useState } from 'react';
import { Cpu, Link2, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { ResidentSetupCard } from '../components/workspace/EspPairingModal';

export const PairDevicePage: React.FC = () => {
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
          description: 'No new nearby devices detected yet — enter your pairing code below.',
          variant: 'info',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handlePair = async (codeToPair: string) => {
    const clean = codeToPair.trim().toUpperCase();
    if (!clean) {
      setError('Enter the pairing code printed on your hardware device (e.g. GSV-48A2).');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not pair device.');
    } finally {
      setPairing(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Workspace · Devices"
        title="Add / Pair Device"
        infoTitle="Private Device Pairing"
        infoText="Scan nearby smart controller devices or enter the device pairing code from the label. House-paired devices remain private to your unit."
        right={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => void handleScan()} disabled={scanning}>
              <RefreshCw className={`h-3.5 w-3.5 text-[#3C7B1F] ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? 'Scanning…' : 'Scan Devices'}
            </Button>
            <Badge tone="neutral">
              <ShieldCheck className="mr-1 h-3 w-3" />
              {userTier}
            </Badge>
          </div>
        }
      />

      <ResidentSetupCard />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Manual Code Entry & Target Selection */}
        <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white lg:col-span-5">
          <div className="gsv-section-head flex items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Connect by Pairing Code</h2>
            </div>
            <InfoTip
              title="Device Pairing Code"
              content="Enter the unique code printed on your hardware controller or unit meter to bind it privately."
            />
          </div>

          <div className="space-y-3.5 p-4">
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
              <label htmlFor="device-pair-code" className="block text-xs font-medium text-[#1E2B30]">
                Device Pairing Code
              </label>
              <div className="relative mt-1">
                <Cpu className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                <input
                  id="device-pair-code"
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

            <div className="flex justify-end pt-1">
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handlePair(pairingCode)}
                disabled={pairing || !pairingCode.trim()}
              >
                <Link2 className="h-3.5 w-3.5" />
                {pairing ? 'Connecting…' : 'Add / Pair Device'}
              </Button>
            </div>
          </div>
        </section>

        {/* Discovered & Paired Devices Card Grid */}
        <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white lg:col-span-7">
          <div className="gsv-section-head flex items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2">
              <Wifi className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Nearby &amp; Paired Devices ({discoveredEsps.length})</h2>
            </div>
            <span className="font-mono text-[11px] font-medium text-[#2F4C28]">
              Private to your access
            </span>
          </div>

          <div className="bg-[#FAFBF9]/50 p-3.5 sm:p-4">
            {discoveredEsps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-white px-4 py-8 text-center text-xs text-[#74817B]">
                No nearby hardware devices detected yet. Power on a controller on your Wi-Fi and
                click <strong>Scan Devices</strong>, or enter its pairing code on the left.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {discoveredEsps.map((dev) => {
                  const isPaired = Boolean(dev.pairedSystemId || dev.pairedHouseId);
                  return (
                    <article
                      key={dev.pairingCode}
                      className="flex flex-col justify-between gap-3 rounded-lg border border-[#D4E2CF] bg-white p-3.5 shadow-xs"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-[#1E2B30]">
                            <Wifi className="h-3.5 w-3.5 text-[#4E9B2A]" />
                            {dev.pairingCode}
                          </span>
                          <Badge tone={isPaired ? 'green' : 'neutral'} dot>
                            {isPaired ? 'Paired' : 'Available'}
                          </Badge>
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-[#74817B]">
                          {dev.deviceId}
                          {dev.ipAddress ? ` · ${dev.ipAddress}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#EEF2EE] pt-2.5">
                        <span className="text-[11px] text-[#74817B]">
                          {dev.scope === 'BLOCK' ? 'Block Controller' : 'Personal House Unit'}
                        </span>
                        <Button
                          size="sm"
                          variant={isPaired ? 'secondary' : 'primary'}
                          disabled={pairing}
                          onClick={() => void handlePair(dev.pairingCode)}
                        >
                          {isPaired ? 'Re-pair' : 'Connect'}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
