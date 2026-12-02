import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Router,
  ShieldCheck,
  Sliders,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { ResidentSetupCard } from '../components/workspace/EspPairingModal';
import type {
  DiscoveredEspDevice,
  PinAssignment,
  RouterNetworkSummary,
  ScannedApDevice,
} from '../types/domain';

type ProvisionStep = 'discover' | 'configure_router' | 'completed';

const PIN_OPTIONS = [
  'D1 (GPIO5)',
  'D2 (GPIO4)',
  'D5 (GPIO14)',
  'D6 (GPIO12)',
  'D7 (GPIO13)',
  'D8 (GPIO15)',
  'A0 (ADC)',
];

const ROLE_OPTIONS = [
  { value: 'MOTOR_1_RELAY', label: 'Motor 1 Relay' },
  { value: 'MOTOR_2_RELAY', label: 'Motor 2 Relay' },
  { value: 'MOTOR_3_RELAY', label: 'Motor 3 Relay' },
  { value: 'HOUSE_SUPPLY_VALVE', label: 'House Supply Valve' },
  { value: 'SUCTION_VALVE', label: 'Suction Valve (VLV-101)' },
  { value: 'DISCHARGE_VALVE', label: 'Transfer Valve (VLV-102)' },
  { value: 'ULTRASONIC_SENSOR', label: 'Ultrasonic / Level Sensor' },
  { value: 'FLOW_SENSOR', label: 'Water Flow Sensor' },
];

const NETWORK_GRADIENTS = [
  'from-[#21570E] to-[#4E9B2A]',
  'from-[#1E40AF] to-[#3B82F6]',
  'from-[#0F766E] to-[#14B8A6]',
  'from-[#B45309] to-[#F59E0B]',
  'from-[#9D174D] to-[#EC4899]',
  'from-[#5B21B6] to-[#8B5CF6]',
  'from-[#9A3412] to-[#EA580C]',
  'from-[#334155] to-[#64748B]',
];

function getNetworkLogoMeta(ssid: string): { letter: string; gradient: string } {
  const clean = ssid.trim();
  const firstAlnum = clean.match(/[A-Za-z0-9]/)?.[0]?.toUpperCase() ?? '?';
  if (clean.toLowerCase().startsWith('kvip-varman')) {
    return { letter: firstAlnum, gradient: NETWORK_GRADIENTS[0] };
  }
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  // Reserve index 0 for KVIP-VARMAN hardware nodes; distribute router/hotspot names across indices 1..7
  const gradient = NETWORK_GRADIENTS[1 + (hash % (NETWORK_GRADIENTS.length - 1))];
  return { letter: firstAlnum, gradient };
}

const DeviceLogoBadge: React.FC<{
  ssid: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ ssid, size = 'md', className = '' }) => {
  const { letter, gradient } = getNetworkLogoMeta(ssid);
  const sizeClasses =
    size === 'sm'
      ? 'h-10 w-10 text-sm'
      : size === 'lg'
        ? 'h-12 w-12 text-lg'
        : 'h-11 w-11 text-base';
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${gradient} font-extrabold text-white shadow-sm ${sizeClasses} ${className}`}
    >
      {letter}
    </span>
  );
};

export const PairDevicePage: React.FC = () => {
  const {
    currentUser,
    userTier,
    scadaSystems,
    selectedSystemId,
    discoveredEsps,
    scannedAps,
    wifiStatus,
    refreshWifiStatus,
    enableWifiRadio,
    scanWifiDevices,
    scanForEsps,
    pairWifiDevice,
    provisionWifiRouter,
    cancelWifiPairing,
    pairEspDevice,
    assignDevicePins,
    pushToast,
  } = useApp();

  const blocks = Object.values(scadaSystems);

  // Target binding (Admin chooses Block/House; normal User binds automatically to their house)
  const [targetScope, setTargetScope] = useState<'HOUSE' | 'BLOCK'>(
    userTier === 'Admin' ? 'BLOCK' : 'HOUSE'
  );
  const [targetSystemId, setTargetSystemId] = useState(
    currentUser?.assignedSystemId || selectedSystemId || blocks[0]?.systemId || ''
  );
  const [targetHouseId, setTargetHouseId] = useState(currentUser?.assignedHouseId || '');

  // Flow states: Permission confirm (only if Wi-Fi off) -> 15s Radar scanning -> Device icon confirm -> AP Paired -> Router config -> Completed
  const SCAN_DURATION_MS = 15000;
  const [wifiConfirmOpen, setWifiConfirmOpen] = useState(false);
  const [checkingWifi, setCheckingWifi] = useState(false);
  const [enablingWifi, setEnablingWifi] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanSecondsLeft, setScanSecondsLeft] = useState(15);
  const [confirmPairAp, setConfirmPairAp] = useState<ScannedApDevice | null>(null);
  const [devicePassword, setDevicePassword] = useState('');
  const [showDevicePass, setShowDevicePass] = useState(false);
  const [pairModalError, setPairModalError] = useState('');
  const [step, setStep] = useState<ProvisionStep>('discover');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingSsid, setPairingSsid] = useState<string | null>(null);

  // Active SoftAP provisioning session data
  const [pairedInfo, setPairedInfo] = useState<{
    apSsid: string;
    previousSsid?: string;
    lanServerUrl: string;
    device: DiscoveredEspDevice;
    routerNetworks: RouterNetworkSummary[];
  } | null>(null);

  // Router form inputs
  const [routerSsid, setRouterSsid] = useState('');
  const [routerPassword, setRouterPassword] = useState('');
  const [showRouterPass, setShowRouterPass] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [provisioning, setProvisioning] = useState(false);
  const [error, setError] = useState('');

  // Pin assignment & guide modal state
  const [searchParams, setSearchParams] = useSearchParams();
  const [routerPreviewOpen, setRouterPreviewOpen] = useState(false);
  const [showGuideSignal, setShowGuideSignal] = useState(() => {
    try {
      return (
        window.localStorage.getItem('motorops_router_guide_seen_v1') !== '1' &&
        searchParams.get('example') !== 'router'
      );
    } catch {
      return false;
    }
  });
  const [pinModalDevice, setPinModalDevice] = useState<DiscoveredEspDevice | null>(null);
  const [pinDraft, setPinDraft] = useState<PinAssignment[]>([]);
  const [savingPins, setSavingPins] = useState(false);

  useEffect(() => {
    void refreshWifiStatus();
  }, [refreshWifiStatus]);

  useEffect(() => {
    const syncDismiss = () => setShowGuideSignal(false);
    window.addEventListener('motorops:router-guide-opened', syncDismiss);
    return () => window.removeEventListener('motorops:router-guide-opened', syncDismiss);
  }, []);

  const showExampleFromUrl = searchParams.get('example') === 'router';
  const isRouterModalOpen = routerPreviewOpen || showExampleFromUrl;
  const closeRouterPreview = () => {
    setRouterPreviewOpen(false);
    if (showExampleFromUrl) {
      setSearchParams({}, { replace: true });
    }
  };

  const openRouterGuide = () => {
    setShowGuideSignal(false);
    try {
      window.localStorage.setItem('motorops_router_guide_seen_v1', '1');
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new Event('motorops:router-guide-opened'));
    setRouterPreviewOpen(true);
  };

  const effectiveSystemId =
    userTier === 'Admin'
      ? targetSystemId || blocks[0]?.systemId || ''
      : currentUser?.assignedSystemId || '';
  const effectiveHouseId =
    userTier === 'Admin' ? targetHouseId : currentUser?.assignedHouseId || '';
  const selectedBlock = scadaSystems[effectiveSystemId];

  const runDeviceScan = async () => {
    setScanning(true);
    setScanProgress(0);
    setScanSecondsLeft(15);
    setStep('discover');

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const pct = Math.min(100, (elapsed / SCAN_DURATION_MS) * 100);
      setScanProgress(pct);
      setScanSecondsLeft(Math.max(1, Math.ceil((SCAN_DURATION_MS - elapsed) / 1000)));
    }, 50);

    try {
      const latestRes = await scanWifiDevices();
      const leftover = SCAN_DURATION_MS - (Date.now() - startedAt);
      if (leftover > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, leftover));
      }
      if (latestRes.apDevices.length === 0 && latestRes.pairedDevices.length === 0) {
        pushToast({
          title: 'No Devices Found',
          description: 'Make sure your controller is powered on nearby and scan again.',
          variant: 'info',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to scan Wi-Fi devices.';
      await refreshWifiStatus();
      if (/turned off|wi-?fi settings|disabled|powered down/i.test(msg)) {
        setWifiConfirmOpen(true);
      } else {
        setError(msg);
      }
    } finally {
      window.clearInterval(timer);
      setScanProgress(100);
      setScanning(false);
    }
  };

  const handleScanClick = async () => {
    setError('');
    setCheckingWifi(true);
    try {
      const liveStatus = await refreshWifiStatus();
      if (liveStatus?.radioOn) {
        setCheckingWifi(false);
        await runDeviceScan();
        return;
      }
    } finally {
      setCheckingWifi(false);
    }
    setWifiConfirmOpen(true);
  };

  const handleConfirmAndScan = async () => {
    setError('');
    setEnablingWifi(true);
    try {
      const radioRes = await enableWifiRadio();
      setWifiConfirmOpen(false);
      if (!radioRes.enabled) {
        setError(radioRes.message);
        return;
      }
    } catch (err) {
      setWifiConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Could not enable Wi-Fi on this device.');
      return;
    } finally {
      setEnablingWifi(false);
    }

    await runDeviceScan();
  };

  const openConfirmPair = (ap: ScannedApDevice) => {
    setConfirmPairAp(ap);
    setDevicePassword('');
    setShowDevicePass(false);
    setPairModalError('');
  };

  const handleStartApPairing = async (ap: ScannedApDevice) => {
    if (userTier === 'User' && (!effectiveSystemId || !effectiveHouseId)) {
      setPairModalError('Please connect your account to your Block & House above before pairing a device.');
      return;
    }
    const needsPassword =
      !/^open$/i.test(ap.authentication) &&
      wifiStatus?.connectedSsid !== ap.ssid &&
      !ap.savedProfile;
    if (needsPassword && !devicePassword.trim()) {
      setPairModalError('Enter the Wi-Fi password to connect to this device.');
      return;
    }
    setPairingBusy(true);
    setPairingSsid(ap.ssid);
    setError('');
    setPairModalError('');
    try {
      const res = await pairWifiDevice({
        ssid: ap.ssid,
        apPassword: devicePassword || undefined,
        authentication: ap.authentication,
        systemId: effectiveSystemId || undefined,
        houseId: targetScope === 'HOUSE' ? effectiveHouseId || undefined : undefined,
        scope: userTier === 'Admin' ? targetScope : 'HOUSE',
      });
      setConfirmPairAp(null);
      setDevicePassword('');
      const fallbackRouters: RouterNetworkSummary[] =
        res.routerNetworks && res.routerNetworks.length > 0
          ? res.routerNetworks
          : scannedAps
              .filter((item) => item.ssid !== res.apSsid)
              .map((item) => ({
                ssid: item.ssid,
                signalPct: item.signalPct,
                authentication: item.authentication,
              }));
      setPairedInfo({
        apSsid: res.apSsid,
        previousSsid: res.previousSsid,
        lanServerUrl: res.lanServerUrl,
        device: res.device,
        routerNetworks: fallbackRouters,
      });
      setRouterSsid(res.previousSsid ?? fallbackRouters[0]?.ssid ?? '');
      setServerUrl(res.lanServerUrl);
      setStep('configure_router');
      pushToast({
        title: `Paired with ${ap.ssid}`,
        description: 'Enter your router Wi-Fi details to finish connecting.',
        variant: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to pair with ${ap.ssid}.`;
      setPairModalError(msg);
    } finally {
      setPairingBusy(false);
      setPairingSsid(null);
    }
  };

  const handleProvisionRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairedInfo) return;
    if (!routerSsid.trim()) {
      setError('Enter your router Wi-Fi name (SSID).');
      return;
    }
    setProvisioning(true);
    setError('');
    try {
      await provisionWifiRouter({
        routerSsid: routerSsid.trim(),
        routerPassword,
        serverUrl: serverUrl.trim() || pairedInfo.lanServerUrl,
        apSsid: pairedInfo.apSsid,
        previousSsid: pairedInfo.previousSsid,
      });
      setStep('completed');
      setRouterPassword('');
      await scanForEsps().catch(() => []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send router credentials.');
    } finally {
      setProvisioning(false);
    }
  };

  const handleCancelProvision = async () => {
    await cancelWifiPairing();
    setPairedInfo(null);
    setStep('discover');
    setError('');
  };

  const handleManualPair = async (codeToPair: string) => {
    const clean = codeToPair.trim().toUpperCase();
    if (!clean) return;
    setPairingBusy(true);
    setError('');
    try {
      await pairEspDevice({
        pairingCode: clean,
        systemId: effectiveSystemId || undefined,
        houseId: targetScope === 'HOUSE' ? effectiveHouseId || undefined : undefined,
        scope: userTier === 'Admin' ? targetScope : 'HOUSE',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not pair device code.');
    } finally {
      setPairingBusy(false);
    }
  };

  const openPinAssignment = (dev: DiscoveredEspDevice) => {
    setPinModalDevice(dev);
    setPinDraft(
      dev.pinAssignments && dev.pinAssignments.length > 0
        ? dev.pinAssignments
        : [{ pin: 'D5 (GPIO14)', role: 'MOTOR_1_RELAY', label: 'Primary Relay' }]
    );
  };

  const handleSavePins = async () => {
    if (!pinModalDevice) return;
    setSavingPins(true);
    try {
      await assignDevicePins(pinModalDevice.pairingCode, pinDraft);
      setPinModalDevice(null);
    } finally {
      setSavingPins(false);
    }
  };

  return (
    <div className="space-y-2.5 sm:space-y-3">
      <PageHeader
        eyebrow="Workspace · Devices"
        title="Add / Pair Device"
        infoTitle="Device Pairing"
        infoText="Scan nearby devices, tap your controller, and connect it to your Wi-Fi router."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={openRouterGuide}
              className={
                showGuideSignal
                  ? 'animate-guide-highlight relative bg-[#FFFDF8] text-[#1E2B30]'
                  : undefined
              }
            >
              {showGuideSignal && (
                <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                  <span className="animate-guide-ping absolute inline-flex h-full w-full rounded-full bg-[#D1602D]" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#D1602D]" />
                </span>
              )}
              <Router className="h-3.5 w-3.5 text-[#3C7B1F]" />
              Router Setup Guide
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleScanClick()}
              disabled={checkingWifi || scanning || pairingBusy}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#3C7B1F] ${checkingWifi || scanning ? 'animate-spin' : ''}`}
              />
              {checkingWifi ? 'Checking Wi-Fi…' : scanning ? 'Scanning Wi-Fi…' : 'Scan Devices'}
            </Button>
            <Badge tone="neutral">
              <ShieldCheck className="mr-1 h-3 w-3" />
              {userTier}
            </Badge>
          </div>
        }
      />

      <ResidentSetupCard />

      {error && (
        <div className="rounded-lg border border-[#F3C4C1] bg-[#FDECEA] px-4 py-2.5 text-xs text-[#A82019]">
          {error}
        </div>
      )}

      {/* Main Panels */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Left / Full-Width While Scanning: AP Scan / Router Provisioning */}
        <section
          className={`overflow-hidden rounded-lg border border-[#D4E2CF] bg-white ${
            scanning ? 'lg:col-span-12' : 'lg:col-span-6'
          }`}
        >
          <div className="gsv-section-head flex items-center justify-between gap-2 px-3 py-2 sm:px-3.5 sm:py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              {step === 'configure_router' ? (
                <Router className="h-4 w-4 shrink-0 text-[#2D6E15]" />
              ) : (
                <Wifi className="h-4 w-4 shrink-0 text-[#2D6E15]" />
              )}
              <h2 className="gsv-heading truncate">
                {step === 'configure_router'
                  ? 'Configure Router Wi-Fi'
                  : step === 'completed'
                    ? 'Device Connected'
                    : 'Scan & Connect Hardware'}
              </h2>
            </div>
            <InfoTip
              align="right"
              title="Pairing Help"
              content="Tap Scan Devices, tap your device icon to pair, then choose your Wi-Fi router."
            />
          </div>

          <div className="space-y-2.5 p-2.5 sm:p-3.5">
            {/* Admin Target Block / House Assignment */}
            {userTier === 'Admin' && step === 'discover' && !scanning && (
              <div className="grid grid-cols-1 gap-2.5 rounded-md border border-[#E5EDE2] bg-[#FAFBF9] p-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#26343A]">Assign To</label>
                  <Select
                    size="sm"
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
                    size="sm"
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
                      size="sm"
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

            {/* Big Fluid 10-Second Spinning Radar Scanning Section */}
            {scanning ? (
              <div className="flex min-h-[380px] flex-col items-center justify-center rounded-lg border border-[#D4E2CF] bg-gradient-to-b from-[#F8FCF6] to-[#EAF5E5] px-4 py-8 text-center sm:min-h-[440px]">
                <div className="relative flex h-56 w-56 items-center justify-center sm:h-64 sm:w-64">
                  {/* Concentric radar range rings */}
                  <span className="absolute inset-0 rounded-full border border-[#B7D6AB]" />
                  <span className="absolute inset-7 rounded-full border border-[#C6E0BC]" />
                  <span className="absolute inset-14 rounded-full border border-[#D4E8CD]" />
                  <span className="absolute inset-20 rounded-full border border-[#DFEFE0]" />

                  {/* Subtle radar crosshairs */}
                  <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#CBE3C2]/80" />
                  <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[#CBE3C2]/80" />

                  {/* Smooth staggered expanding sonar waves */}
                  {[0, 0.75, 1.5].map((delay) => (
                    <span
                      key={delay}
                      style={{ animationDelay: `${delay}s` }}
                      className="animate-radar-wave pointer-events-none absolute inset-0 rounded-full border-2 border-[#4E9B2A]/45 bg-[#4E9B2A]/10"
                    />
                  ))}

                  {/* Outer counter-rotating dashed orbital ring */}
                  <div className="animate-radar-orbit pointer-events-none absolute inset-1.5 rounded-full border border-dashed border-[#4E9B2A]/50" />

                  {/* Main clockwise-spinning radar sweep beam trailing behind the green arm */}
                  <div
                    className="animate-radar-sweep pointer-events-none absolute inset-0 rounded-full"
                    style={{
                      background:
                        'conic-gradient(from 0deg, transparent 245deg, rgba(78,155,42,0.12) 305deg, rgba(78,155,42,0.46) 360deg)',
                    }}
                  >
                    <div className="absolute left-1/2 top-0 h-1/2 w-[3.5px] -translate-x-1/2 rounded-full bg-gradient-to-b from-[#21570E] via-[#4E9B2A] to-transparent shadow-[0_0_10px_rgba(45,110,21,0.75)]" />
                  </div>

                  {/* Discovered devices appear on the radar with network-specific badges */}
                  {scannedAps.map((ap, idx) => {
                    const angleRad = ((idx * 137.5 + 35) * Math.PI) / 180;
                    const radiusPct = 36;
                    const leftPct = 50 + radiusPct * Math.cos(angleRad);
                    const topPct = 50 + radiusPct * Math.sin(angleRad);
                    return (
                      <motion.button
                        key={ap.ssid}
                        type="button"
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 280, damping: 18 }}
                        onClick={() => openConfirmPair(ap)}
                        style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                        title={`Tap to pair ${ap.ssid}`}
                        className="group absolute z-20 -translate-x-1/2 -translate-y-1/2 focus:outline-none"
                      >
                        <DeviceLogoBadge
                          ssid={ap.ssid}
                          size="sm"
                          className="border-2 border-white shadow-md transition-transform group-hover:scale-110"
                        />
                      </motion.button>
                    );
                  })}

                  {/* Clean Wi-Fi Scanner Hub Center (NO M icon here) */}
                  <motion.div
                    animate={{ scale: [1, 1.07, 1] }}
                    transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                    className="relative z-10 flex h-14 w-14 items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-[#21570E] to-[#4E9B2A] text-white shadow-lg"
                  >
                    <Wifi className="h-6 w-6" />
                  </motion.div>
                </div>

                <p className="mt-5 text-base font-bold text-[#1E2B30]">
                  Scanning for Devices… {scanSecondsLeft}s
                </p>

                <div className="mt-3 h-2 w-64 max-w-full overflow-hidden rounded-full bg-[#DCE9D7] sm:w-80">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2D6E15] to-[#5CA630] transition-[width] duration-75"
                    style={{ width: `${scanProgress}%` }}
                  />
                </div>

                {scannedAps.length > 0 && (
                  <div className="mt-5 w-full max-w-xl border-t border-[#DCE5DA] pt-3 text-left">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {scannedAps.map((ap) => (
                        <button
                          key={ap.ssid}
                          type="button"
                          onClick={() => openConfirmPair(ap)}
                          className="flex items-center gap-3 rounded-lg border border-[#C8DFBD] bg-white px-3 py-2.5 text-left shadow-xs transition hover:border-[#4E9B2A]"
                        >
                          <DeviceLogoBadge ssid={ap.ssid} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-[#1E2B30]">{ap.ssid}</p>
                            <p className="text-[11px] text-[#55625C]">{ap.signalPct}%</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : step === 'configure_router' && pairedInfo ? (
              /* Step 2: Feed Router Credentials into Controller EEPROM */
              <form onSubmit={handleProvisionRouter} className="space-y-3.5">
                <div className="rounded-md border border-[#C8DFBD] bg-[#F3FAF0] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#2D6E15]">
                      <CheckCircle2 className="h-4 w-4" />
                      Connected to {pairedInfo.apSsid}
                    </span>
                    <Badge tone="green">{pairedInfo.device.pairingCode}</Badge>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-[#55625C]">
                    ID: {pairedInfo.device.deviceId}
                    {pairedInfo.device.macAddress ? ` · MAC ${pairedInfo.device.macAddress}` : ''}
                    {pairedInfo.device.mdnsHost ? ` · ${pairedInfo.device.mdnsHost}` : ''}
                  </p>
                </div>

                {pairedInfo.routerNetworks.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-[#1E2B30]">
                      Detected Wi-Fi Routers
                    </label>
                    <Select
                      size="md"
                      wrapperClassName="mt-1 w-full"
                      value={routerSsid}
                      onChange={(e) => setRouterSsid(e.target.value)}
                    >
                      <option value="">Select scanned router…</option>
                      {pairedInfo.routerNetworks.map((net) => (
                        <option key={net.ssid} value={net.ssid}>
                          {net.ssid} ({net.signalPct}%)
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <div>
                  <label htmlFor="router-ssid" className="block text-xs font-medium text-[#1E2B30]">
                    Router Wi-Fi Name (SSID)
                  </label>
                  <input
                    id="router-ssid"
                    type="text"
                    required
                    value={routerSsid}
                    onChange={(e) => setRouterSsid(e.target.value)}
                    placeholder="e.g. GSV_Electrical_Enterprises"
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="router-pass" className="block text-xs font-medium text-[#1E2B30]">
                    Router Wi-Fi Password
                  </label>
                  <div className="relative mt-1">
                    <input
                      id="router-pass"
                      type={showRouterPass ? 'text' : 'password'}
                      value={routerPassword}
                      onChange={(e) => setRouterPassword(e.target.value)}
                      placeholder="Enter router password"
                      className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-3 pr-9 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRouterPass((v) => !v)}
                      aria-label={showRouterPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#26343A]"
                    >
                      {showRouterPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="lan-url" className="block text-xs font-medium text-[#1E2B30]">
                    MotorOps Server URL
                  </label>
                  <input
                    id="lan-url"
                    type="text"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={provisioning}
                    onClick={() => void handleCancelProvision()}
                  >
                    Cancel &amp; Reconnect Wi-Fi
                  </Button>
                  <Button type="submit" variant="primary" size="sm" disabled={provisioning}>
                    <Router className="h-3.5 w-3.5" />
                    {provisioning ? 'Saving to Device EEPROM…' : 'Save & Connect Router'}
                  </Button>
                </div>
              </form>
            ) : step === 'completed' && pairedInfo ? (
              /* Completed Router Connection */
              <div className="space-y-3 rounded-lg border border-[#C8DFBD] bg-[#F3FAF0] p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#2D6E15]" />
                  <div>
                    <p className="text-sm font-bold text-[#142611]">
                      Device Connected ({routerSsid})
                    </p>
                    <p className="mt-0.5 text-[#55625C]">
                      Your controller is now connected to your Wi-Fi network.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openPinAssignment(pairedInfo.device)}
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    Assign Pins / Ports
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setPairedInfo(null);
                      setStep('discover');
                    }}
                  >
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              /* Discovered Devices (Clickable M Icons) */
              <div className="space-y-2.5">
                {wifiStatus && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E5EDE2] bg-[#FAFBF9] px-3 py-2 text-[11px]">
                    <span className="text-[#55625C]">
                      Wi-Fi: <strong className="text-[#1E2B30]">{wifiStatus.interfaceName}</strong>{' '}
                      {wifiStatus.connectedSsid ? `(${wifiStatus.connectedSsid})` : `(${wifiStatus.state})`}
                    </span>
                    <Badge tone={wifiStatus.radioOn ? 'green' : 'orange'}>
                      {wifiStatus.radioOn ? 'Wi-Fi ON' : 'Wi-Fi OFF'}
                    </Badge>
                  </div>
                )}

                {scannedAps.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-[#FAFBF9] px-3 py-4 text-center text-xs text-[#74817B]">
                    Tap <strong>Scan Devices</strong> to search for nearby controllers.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {scannedAps.map((ap) => (
                      <button
                        key={ap.ssid}
                        type="button"
                        disabled={pairingBusy}
                        onClick={() => openConfirmPair(ap)}
                        className="group flex items-center gap-3 rounded-lg border border-[#D4E2CF] bg-white p-3 text-left shadow-xs transition hover:border-[#4E9B2A] hover:bg-[#F8FCF6]"
                      >
                        <DeviceLogoBadge
                          ssid={ap.ssid}
                          size="md"
                          className="transition-transform group-hover:scale-105"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[#1E2B30]">{ap.ssid}</p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <Wifi className="h-3 w-3 text-[#4E9B2A]" />
                            <span className="text-[11px] text-[#55625C]">{ap.signalPct}%</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Connected Devices on Router (STA + mDNS .local + MAC + Pin Function Assignment) */}
        <section
          className={`overflow-hidden rounded-lg border border-[#D4E2CF] bg-white ${
            scanning ? 'lg:col-span-12' : 'lg:col-span-6'
          }`}
        >
          <div className="gsv-section-head flex items-center justify-between gap-2 px-3 py-2 sm:px-3.5 sm:py-2.5">
            <div className="flex items-center gap-2">
              <Router className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">
                Router-Connected Controllers ({discoveredEsps.length})
              </h2>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void scanForEsps()}
              title="Resolve mDNS .local hostnames and refresh devices on your router"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh LAN
            </Button>
          </div>

          <div className="bg-[#FAFBF9]/50 p-2.5 sm:p-3.5">
            {discoveredEsps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-white px-3 py-4 text-center text-xs text-[#74817B]">
                No devices connected yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {discoveredEsps.map((dev) => {
                  const isPaired = Boolean(dev.pairedSystemId || dev.pairedHouseId);
                  return (
                    <article
                      key={dev.pairingCode}
                      className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#D4E2CF] bg-white p-3.5 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-[#1E2B30]">
                              {dev.pairingCode}
                            </span>
                            <Badge tone={isPaired ? 'green' : 'neutral'} dot>
                              {dev.connectionMode === 'AP' ? 'AP Setup' : isPaired ? 'Router STA' : 'Available'}
                            </Badge>
                          </div>
                          <p className="mt-1 truncate font-mono text-[11px] text-[#55625C]">
                            {dev.deviceId}
                            {dev.macAddress ? ` · MAC ${dev.macAddress}` : ''}
                          </p>
                          <p className="truncate font-mono text-[10.5px] text-[#74817B]">
                            {dev.mdnsHost ? `${dev.mdnsHost}` : 'No mDNS'}
                            {dev.ipAddress ? ` · DHCP ${dev.ipAddress}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openPinAssignment(dev)}
                          >
                            <Sliders className="h-3.5 w-3.5 text-[#3C7B1F]" />
                            Assign Pins
                          </Button>
                          {!isPaired && (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={pairingBusy}
                              onClick={() => void handleManualPair(dev.pairingCode)}
                            >
                              Choose
                            </Button>
                          )}
                        </div>
                      </div>

                      {dev.pinAssignments && dev.pinAssignments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 border-t border-[#EEF2EE] pt-2">
                          {dev.pinAssignments.map((p, idx) => (
                            <span
                              key={`${p.pin}-${idx}`}
                              className="rounded border border-[#D4E2CF] bg-[#F3FAF0] px-2 py-0.5 font-mono text-[10.5px] text-[#2D6E15]"
                            >
                              {p.pin} → {ROLE_OPTIONS.find((r) => r.value === p.role)?.label ?? p.role}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Permission Modal (only shown when laptop/device Wi-Fi is OFF) */}
      <Modal
        open={wifiConfirmOpen}
        onClose={() => {
          if (!enablingWifi) setWifiConfirmOpen(false);
        }}
        title="Turn on Wi-Fi to scan?"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={enablingWifi}
              onClick={() => setWifiConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={enablingWifi}
              onClick={() => void handleConfirmAndScan()}
            >
              <Wifi className="h-3.5 w-3.5" />
              {enablingWifi ? 'Turning On Wi-Fi…' : 'Turn On Wi-Fi & Scan'}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-[#55625C]">
          Your device Wi-Fi is currently off. Turn it on to scan for nearby controllers.
        </p>
      </Modal>

      {/* Pair This Device Confirmation Modal */}
      <Modal
        open={Boolean(confirmPairAp)}
        onClose={() => {
          if (!pairingBusy) {
            setConfirmPairAp(null);
            setPairModalError('');
          }
        }}
        title="Pair this device?"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={pairingBusy}
              onClick={() => {
                setConfirmPairAp(null);
                setPairModalError('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={pairingBusy || !confirmPairAp}
              onClick={() => {
                if (confirmPairAp) void handleStartApPairing(confirmPairAp);
              }}
            >
              {pairingSsid ? 'Pairing…' : 'Pair'}
            </Button>
          </>
        }
      >
        {confirmPairAp && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleStartApPairing(confirmPairAp);
            }}
            className="space-y-3"
          >
            <div className="flex items-center gap-3 rounded-lg border border-[#D4E2CF] bg-[#F8FCF6] p-3">
              <DeviceLogoBadge ssid={confirmPairAp.ssid} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[#1E2B30]">{confirmPairAp.ssid}</p>
                <p className="mt-0.5 text-xs text-[#55625C]">
                  {confirmPairAp.signalPct}% signal · {confirmPairAp.authentication}
                </p>
              </div>
            </div>

            {!/^open$/i.test(confirmPairAp.authentication) &&
              wifiStatus?.connectedSsid !== confirmPairAp.ssid &&
              (confirmPairAp.savedProfile ? (
                <div className="rounded-md border border-[#C8DFBD] bg-[#F3FAF0] px-3 py-2 text-xs text-[#2D6E15]">
                  Saved on this device — uses your saved Wi-Fi password automatically.
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="pair-device-password"
                    className="block text-xs font-medium text-[#1E2B30]"
                  >
                    Wi-Fi Password
                  </label>
                  <div className="relative mt-1">
                    <input
                      id="pair-device-password"
                      type={showDevicePass ? 'text' : 'password'}
                      autoFocus
                      value={devicePassword}
                      onChange={(e) => setDevicePassword(e.target.value)}
                      placeholder={`Enter password for ${confirmPairAp.ssid}`}
                      className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-3 pr-9 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowDevicePass((v) => !v)}
                      aria-label={showDevicePass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#26343A]"
                    >
                      {showDevicePass ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))}

            {pairModalError && (
              <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                {pairModalError}
              </div>
            )}
          </form>
        )}
      </Modal>

      {/* Step-by-Step Router Setup Guide Modal */}
      <Modal
        open={isRouterModalOpen}
        onClose={closeRouterPreview}
        title="Router Setup Guide"
        footer={
          <Button variant="primary" size="sm" onClick={closeRouterPreview}>
            Close
          </Button>
        }
      >
        <div className="space-y-3 text-xs">
          {pairedInfo ? (
            <div className="rounded-md border border-[#C8DFBD] bg-[#F3FAF0] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#2D6E15]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Connected to {pairedInfo.apSsid}
                </span>
                <Badge tone="green">{pairedInfo.device.pairingCode}</Badge>
              </div>
              <p className="mt-1 font-mono text-[11px] text-[#55625C]">
                {pairedInfo.device.macAddress ? `MAC ${pairedInfo.device.macAddress}` : pairedInfo.device.deviceId}
                {pairedInfo.device.mdnsHost ? ` · mDNS ${pairedInfo.device.mdnsHost}` : ''}
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 py-2">
              <span className="font-semibold text-[#26343A]">Not yet connected</span>
              <Badge tone="neutral">Waiting for hotspot</Badge>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-[#E5EDE2] bg-white p-3">
            <h3 className="text-xs font-semibold text-[#1E2B30]">
              How to Finish Router Setup
            </h3>
            <ol className="space-y-1.5 text-[11.5px] leading-relaxed text-[#55625C]">
              <li>
                <span className="font-semibold text-[#1E2B30]">1. Power on device:</span>{' '}
                Keep your controller powered on nearby.
              </li>
              <li>
                <span className="font-semibold text-[#1E2B30]">2. Scan &amp; pair:</span>{' '}
                Click <strong className="text-[#1E2B30]">Scan Devices</strong> (turn Wi-Fi on if
                prompted), tap your device icon, and click{' '}
                <strong className="text-[#1E2B30]">Pair</strong>.
              </li>
              <li>
                <span className="font-semibold text-[#1E2B30]">3. Enter Wi-Fi details:</span>{' '}
                Select your home or building Wi-Fi name and enter its password.
              </li>
              <li>
                <span className="font-semibold text-[#1E2B30]">4. Save &amp; connect:</span>{' '}
                Click <strong className="text-[#1E2B30]">Save &amp; Connect Router</strong> to
                finish.
              </li>
            </ol>
          </div>

          <div className="space-y-2 rounded-lg border border-[#E5EDE2] bg-[#FAFBF9] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#1E2B30]">Example Configuration</span>
              <span className="font-mono text-[10.5px] text-[#74817B]">KVIP-VARMAN · kvip-varman.local</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <span className="block text-[11px] font-medium text-[#55625C]">
                  Router Wi-Fi Name (SSID)
                </span>
                <input
                  readOnly
                  value="Home_Fiber_5G"
                  className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A]"
                />
              </div>
              <div>
                <span className="block text-[11px] font-medium text-[#55625C]">
                  Router Wi-Fi Password
                </span>
                <input
                  readOnly
                  type="password"
                  value="••••••••••••"
                  className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A]"
                />
              </div>
            </div>
            <div>
              <span className="block text-[11px] font-medium text-[#55625C]">
                MotorOps Server URL
              </span>
              <input
                readOnly
                value={wifiStatus?.lanServerUrl || 'http://192.168.1.50:4000'}
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2.5 font-mono text-xs text-[#26343A]"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* GPIO Pin & Port Function Assignment Modal */}
      <Modal
        open={Boolean(pinModalDevice)}
        onClose={() => setPinModalDevice(null)}
        title={
          pinModalDevice
            ? `Pin & Port Functions — ${pinModalDevice.pairingCode}`
            : 'Assign Pins'
        }
        subtitle={
          pinModalDevice?.macAddress
            ? `MAC ${pinModalDevice.macAddress}${pinModalDevice.mdnsHost ? ` · ${pinModalDevice.mdnsHost}` : ''}`
            : pinModalDevice?.deviceId
        }
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPinModalDevice(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={savingPins}
              onClick={() => void handleSavePins()}
            >
              {savingPins ? 'Saving…' : 'Save Pin Mapping'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {pinDraft.map((row, index) => (
            <div
              key={index}
              className="grid grid-cols-1 gap-2 rounded-md border border-[#E5EDE2] bg-[#FAFBF9] p-2.5 sm:grid-cols-12 sm:items-center"
            >
              <div className="sm:col-span-4">
                <Select
                  size="sm"
                  wrapperClassName="w-full"
                  aria-label="GPIO Pin"
                  value={row.pin}
                  onChange={(e) =>
                    setPinDraft((prev) =>
                      prev.map((item, i) => (i === index ? { ...item, pin: e.target.value } : item))
                    )
                  }
                >
                  {PIN_OPTIONS.map((pin) => (
                    <option key={pin} value={pin}>
                      {pin}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-7">
                <Select
                  size="sm"
                  wrapperClassName="w-full"
                  aria-label="Port Function"
                  value={row.role}
                  onChange={(e) =>
                    setPinDraft((prev) =>
                      prev.map((item, i) => (i === index ? { ...item, role: e.target.value } : item))
                    )
                  }
                >
                  {ROLE_OPTIONS.map((role) => (
                    <option key={role.value} value={role.value}>
                      {role.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex justify-end sm:col-span-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPinDraft((prev) => prev.filter((_, i) => i !== index))}
                  title="Remove pin mapping"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#74817B] hover:text-[#C82820]" />
                </Button>
              </div>
            </div>
          ))}

          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setPinDraft((prev) => [
                ...prev,
                { pin: 'D6 (GPIO12)', role: 'HOUSE_SUPPLY_VALVE' },
              ])
            }
          >
            <Plus className="h-3.5 w-3.5" />
            Add Pin Mapping
          </Button>
        </div>
      </Modal>
    </div>
  );
};
