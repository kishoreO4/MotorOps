import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CloudDownload,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { getApiBaseUrl, setApiBaseUrlOverride } from '../services/apiClient';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { EspPlcIoAssignmentPanel } from '../components/workspace/EspPlcIoAssignmentPanel';
import { OtaFirmwarePanel } from '../components/workspace/OtaFirmwarePanel';
import type { DiscoveredEspDevice, ModEspModuleSettings } from '../types/domain';

type ModTab = 'esp' | 'pins' | 'ota' | 'integrations';

function formatDeviceTimestamp(iso?: string): string {
  if (!iso) return 'Not reported yet';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

const EspAdminDetailsGrid: React.FC<{
  serialId?: string;
  pairingCode?: string;
  macAddress?: string;
  firmwareVersion?: string;
  boardType?: string;
  ipAddress?: string;
  device?: DiscoveredEspDevice;
  eepromVersion?: number;
}> = ({
  serialId,
  pairingCode,
  macAddress,
  firmwareVersion,
  boardType,
  ipAddress,
  device,
  eepromVersion,
}) => {
  const rawMac = (macAddress || device?.macAddress || '').trim();
  const hasRealMac = Boolean(rawMac) && !/^0{2}([:-]0{2}){5}$/i.test(rawMac);
  const effectiveVer = firmwareVersion || device?.firmwareVersion || 'Unknown';
  const effectiveSerial = serialId || device?.deviceId || pairingCode || '—';
  const effectivePairing = pairingCode || device?.pairingCode || '—';
  const chipMatch = effectivePairing.match(/-([0-9A-F]{4})$/i);
  const effectiveMac = hasRealMac
    ? rawMac.toUpperCase()
    : chipMatch
      ? `Pending LAN /info read (Chip ID: ${chipMatch[1].toUpperCase()})`
      : 'Pending LAN /info read';
  const effectiveIp = ipAddress || device?.ipAddress || '—';

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'MAC Address', value: effectiveMac, mono: true },
    { label: 'Serial / Device ID', value: effectiveSerial, mono: true },
    { label: 'Pairing Code', value: effectivePairing, mono: true },
    {
      label: 'Firmware Version',
      value: effectiveVer.startsWith('v') ? effectiveVer : `v${effectiveVer}`,
      mono: true,
    },
    {
      label: 'Board & Host',
      value: [boardType || device?.boardType || 'ESP32', device?.mdnsHost].filter(Boolean).join(' · '),
      mono: true,
    },
    {
      label: 'IP & Mode',
      value: [effectiveIp, device?.connectionMode ? `${device.connectionMode} Mode` : undefined]
        .filter(Boolean)
        .join(' · '),
      mono: true,
    },
    {
      label: 'Wi-Fi / AP SSID',
      value:
        [device?.wifiSsid ? `Router: ${device.wifiSsid}` : undefined, device?.apSsid ? `AP: ${device.apSsid}` : undefined]
          .filter(Boolean)
          .join(' · ') || '—',
    },
    {
      label: 'Signal & GPIO',
      value: [
        typeof device?.rssiDbm === 'number' ? `${device.rssiDbm} dBm` : 'RSSI n/a',
        device?.supportsGpioIo ? `GPIO v${device.gpioProtocolVersion ?? 1}` : 'Fixed Pin Profile',
      ].join(' · '),
      mono: true,
    },
    {
      label: 'OTA & Update Channel',
      value: [
        device?.otaStatus || 'IDLE',
        typeof device?.otaAutoEnabled === 'boolean'
          ? device.otaAutoEnabled
            ? 'Auto-OTA ON'
            : 'Auto-OTA OFF'
          : undefined,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    {
      label: 'Remote & EEPROM Sync',
      value: [
        device?.remoteControllable ? 'Remote Ready' : 'Standby',
        eepromVersion ? `EEPROM v${eepromVersion}` : undefined,
        device?.lastTelemetryAt || device?.lastSeenAt
          ? `Last: ${formatDeviceTimestamp(device.lastTelemetryAt ?? device.lastSeenAt)}`
          : undefined,
      ]
        .filter(Boolean)
        .join(' · '),
    },
  ];

  return (
    <dl className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-md border border-[#E5EDE2] bg-white px-3 py-2.5 text-[11px] sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-2 border-b border-[#F2F6F0] pb-1 last:border-b-0 sm:border-b-0 sm:pb-0">
          <dt className="shrink-0 font-medium text-[#74817B]">{row.label}</dt>
          <dd
            title={row.value}
            className={`truncate text-right text-[#1E2B30] ${row.mono ? 'font-mono' : ''}`}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
};

export const ModPage: React.FC = () => {
  const {
    modConfig,
    modUnlocked,
    unlockMod,
    lockMod,
    loadModState,
    upsertModEspModule,
    removeModEspModule,
    updateModDevicePins,
    sendModDeviceCommand,
    discoveredEsps,
    scadaSystems,
    backendStatus,
    hardwareConnected,
    pushToast,
  } = useApp();

  const blocks = Object.values(scadaSystems);

  // Developer Options unlock state — always requires fresh password entry when mounted
  const [unlockedThisVisit, setUnlockedThisVisit] = useState(false);
  const [devPassword, setDevPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  // Unlocked console state
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const validTabs: ModTab[] = [
    'esp',
    'pins',
    'ota',
    'integrations',
  ];
  const activeTab: ModTab =
    requestedTab && validTabs.includes(requestedTab as ModTab)
      ? (requestedTab as ModTab)
      : 'esp';
  const setActiveTab = (next: ModTab) => {
    setSearchParams({ tab: next }, { replace: true });
  };
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());

  // Add/Edit ESP Module draft
  const [modModuleId, setModModuleId] = useState('');
  const [modName, setModName] = useState('');
  const [modBoardType, setModBoardType] = useState<ModEspModuleSettings['boardType']>('ESP32');
  const [modSystemId, setModSystemId] = useState(blocks[0]?.systemId ?? '');
  const [modIpAddress, setModIpAddress] = useState('');
  const [modMacAddress, setModMacAddress] = useState('');
  const [modEnabled, setModEnabled] = useState(true);
  const [savingModule, setSavingModule] = useState(false);

  const [selectedPinDeviceCode, setSelectedPinDeviceCode] = useState<string>('');

  const isConsoleUnlocked = modUnlocked && unlockedThisVisit;

  useEffect(() => {
    if (!isConsoleUnlocked) return;
    void loadModState().catch((err) => {
      pushToast({
        title: 'Unable to Load Mod State',
        description: err instanceof Error ? err.message : 'Please unlock Mod with Admin credentials.',
        variant: 'error',
      });
    });
  }, [isConsoleUnlocked, loadModState, pushToast]);

  // Ensure Service Personnel locks synchronously on entry/leave (even across rapid route switches)
  useLayoutEffect(() => {
    lockMod(true);
    return () => {
      lockMod(true);
    };
  }, [lockMod]);

  const runModAction = async (busy: string, fn: () => Promise<unknown>) => {
    setBusyKey(busy);
    try {
      await fn();
    } catch (err) {
      pushToast({
        title: 'Mod Action Failed',
        description: err instanceof Error ? err.message : 'Could not update Mod settings.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    setUnlocking(true);
    try {
      await unlockMod(devPassword);
      setUnlockedThisVisit(true);
      setDevPassword('');
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Invalid Developer Options password.'
      );
    } finally {
      setUnlocking(false);
    }
  };

  const handleSaveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modName.trim() && !modModuleId.trim()) return;
    setSavingModule(true);
    try {
      const res = await upsertModEspModule({
        moduleId: modModuleId.trim() || undefined,
        name: modName.trim() || modModuleId.trim(),
        boardType: modBoardType,
        enabled: modEnabled,
        systemId: modSystemId || undefined,
        ipAddress: modIpAddress.trim() || undefined,
        macAddress: modMacAddress.trim() || undefined,
      });
      setSelectedPinDeviceCode(res.module.moduleId);
      setModModuleId('');
      setModName('');
      setModIpAddress('');
      setModMacAddress('');
      setModEnabled(true);
    } catch (err) {
      pushToast({
        title: 'Save ESP Module Failed',
        description: err instanceof Error ? err.message : 'Could not save module.',
        variant: 'error',
      });
    } finally {
      setSavingModule(false);
    }
  };

  const handleToggleModuleEnabled = (mod: ModEspModuleSettings) =>
    runModAction(`mod:${mod.moduleId}`, () =>
      upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: !mod.enabled,
        systemId: mod.systemId,
        ipAddress: mod.ipAddress,
        macAddress: mod.macAddress,
        features: mod.features,
      })
    );

  const handleToggleModuleFeature = (
    mod: ModEspModuleSettings,
    feat: keyof ModEspModuleSettings['features']
  ) =>
    runModAction(`feat:${mod.moduleId}:${feat}`, () =>
      upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: mod.enabled,
        systemId: mod.systemId,
        features: {
          ...mod.features,
          [feat]: !mod.features[feat],
        },
      })
    );

  if (!isConsoleUnlocked) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrow="ESP Hardware Admin"
          title="Developer Options"
          subtitle="Password-protected ESP MAC address, serial no, firmware version, GPIO pins & OTA updates."
          infoTitle="Developer Options Access"
          infoText="Enter the Hardware Admin password to view ESP32 MAC address, serial/device ID, firmware version, GPIO pin mapping, wireless OTA updates, and backend server URLs."
          right={
            <Badge tone="orange" dot>
              Locked
            </Badge>
          }
        />

        <div className="mx-auto max-w-md overflow-hidden rounded-xl border border-[#C8DFBD] bg-white shadow-[0_6px_20px_rgba(38,52,58,0.08)]">
          <div className="gsv-section-head flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Hardware Admin Password Required</h2>
            </div>
            <Badge tone="neutral">Admin Mode</Badge>
          </div>

          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3.5 p-5">
            <p className="text-xs leading-relaxed text-[#55625C]">
              Enter the <strong className="text-[#1E2B30]">Developer Options Password</strong>{' '}
              to unlock ESP MAC address, serial no, version details, GPIO pin mapping, firmware OTA, and integrations.
            </p>

            <div>
              <label htmlFor="mod-dev-password" className="block text-xs font-semibold text-[#26343A]">
                Password
              </label>
              <div className="relative mt-1">
                <input
                  id="mod-dev-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  autoFocus
                  autoComplete="new-password"
                  value={devPassword}
                  onChange={(e) => setDevPassword(e.target.value)}
                  placeholder="Enter Developer Options password"
                  className="h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-3 pr-9 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#26343A]"
                >
                  {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {unlockError && (
              <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                {unlockError}
              </div>
            )}

            <Button type="submit" variant="primary" className="w-full" disabled={unlocking}>
              <Unlock className="h-3.5 w-3.5" />
              {unlocking ? 'Verifying Password…' : 'Enter Developer Options'}
            </Button>
          </form>
        </div>
      </div>
    );
  }

  const espModulesList = Object.values(modConfig.espModules);
  const devTabInfo: Record<ModTab, { title: string; text: string }> = {
    esp: {
      title: 'ESP Modules',
      text: 'Register, edit, or link ESP32/ESP8266 controller boards to your water blocks and inspect connection details.',
    },
    pins: {
      title: 'GPIO Pin Mapping',
      text: 'Assign physical ESP32 pins to ultrasonic sensors, flow meters, float probes, motor relays, and indicator LEDs.',
    },
    ota: {
      title: 'Wireless Firmware OTA',
      text: 'Manage GitHub Releases or firmware server URLs, trigger wireless updates, or roll back controllers to a previous version.',
    },
    integrations: {
      title: 'Server & Cloud Integrations',
      text: 'Set a custom MotorOps backend API server address or reset to the default local and cloud connection.',
    },
  };
  const currentDevInfo = devTabInfo[activeTab];

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow="Admin Console"
        title="Developer Options"
        subtitle="ESP modules, GPIO pin mapping, firmware OTA, and server integration settings."
        infoTitle={currentDevInfo.title}
        infoText={currentDevInfo.text}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green" dot>
              Unlocked
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setUnlockedThisVisit(false);
                lockMod();
              }}
            >
              <Lock className="h-3.5 w-3.5 text-[#D1602D]" />
              Lock Console
            </Button>
          </div>
        }
      />

      {/* Mod Navigation Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#D4E2CF] bg-white p-1.5 sm:grid-cols-4">
        {(
          [
            { id: 'esp', label: 'ESP Modules', icon: Cpu },
            { id: 'pins', label: 'GPIO Pin Mapping', icon: Wrench },
            { id: 'ota', label: 'Firmware OTA', icon: CloudDownload },
            { id: 'integrations', label: 'Integrations', icon: Globe },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex cursor-pointer items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#4E9B2A] text-white shadow-xs'
                  : 'text-[#55625C] hover:bg-[#F3FAF0] hover:text-[#1E2B30]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: ESP Modules */}
      {activeTab === 'esp' && (
        <div className="space-y-3.5">
          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">Register / Link ESP Module</h2>
              </div>
              <Badge tone="neutral">App + Device Sync</Badge>
            </div>

            <form
              onSubmit={(e) => void handleSaveModule(e)}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-6"
            >
              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Module / Pairing ID
                </label>
                <input
                  type="text"
                  value={modModuleId}
                  onChange={(e) => setModModuleId(e.target.value)}
                  placeholder="e.g. GSV-ESP1 or VARMA-RFID"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Controller Name *
                </label>
                <input
                  type="text"
                  required
                  value={modName}
                  onChange={(e) => setModName(e.target.value)}
                  placeholder="e.g. VARMA RFID SYSTEM"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-1">
                <label className="block text-[10.5px] font-medium text-[#55625C]">Board</label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  value={modBoardType}
                  onChange={(e) =>
                    setModBoardType(e.target.value as ModEspModuleSettings['boardType'])
                  }
                >
                  <option value="ESP32">ESP32</option>
                  <option value="ESP8266">ESP8266</option>
                  <option value="RP2040-W">RP2040-W</option>
                  <option value="ARDUINO_UNO">Arduino UNO</option>
                  <option value="ARDUINO_MEGA">Arduino Mega</option>
                  <option value="ARDUINO_NANO">Arduino Nano</option>
                </Select>
              </div>

              <div className="sm:col-span-1">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Assign Block
                </label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  value={modSystemId}
                  onChange={(e) => setModSystemId(e.target.value)}
                >
                  <option value="">Unlinked</option>
                  {blocks.map((b) => (
                    <option key={b.systemId} value={b.systemId}>
                      {b.blockCode}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Device IP (LAN or 192.168.4.1)
                </label>
                <input
                  type="text"
                  value={modIpAddress}
                  onChange={(e) => setModIpAddress(e.target.value)}
                  placeholder="192.168.1.120 or 192.168.4.1"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  MAC Address (Optional)
                </label>
                <input
                  type="text"
                  value={modMacAddress}
                  onChange={(e) => setModMacAddress(e.target.value)}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="flex items-end gap-2 sm:col-span-2">
                <label className="flex h-8 flex-1 cursor-pointer items-center gap-2 rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A]">
                  <input
                    type="checkbox"
                    checked={modEnabled}
                    onChange={(e) => setModEnabled(e.target.checked)}
                    className="accent-[#4E9B2A]"
                  />
                  Module Enabled
                </label>
                <Button type="submit" size="sm" variant="primary" disabled={savingModule}>
                  <Plus className="h-3.5 w-3.5" />
                  {savingModule ? 'Saving…' : 'Save Module'}
                </Button>
              </div>
            </form>
          </section>

          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">
                  Configured ESP Modules ({espModulesList.length})
                </h2>
              </div>
              <span className="text-[11px] text-[#55625C]">
                Disabling a module blocks pump/valve commands &amp; pushes hold to ESP
              </span>
            </div>

            {espModulesList.length === 0 && discoveredEsps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
                No ESP modules configured yet. Add one above or scan/pair a hardware controller.
              </div>
            ) : (
              <div className="space-y-3">
                {espModulesList.map((mod) => {
                  const linkedBlock = mod.systemId ? scadaSystems[mod.systemId] : undefined;
                  const linkedDiscovered = discoveredEsps.find(
                    (d) =>
                      d.pairingCode.toUpperCase() === mod.moduleId.toUpperCase() ||
                      d.deviceId.toUpperCase() === mod.moduleId.toUpperCase() ||
                      (mod.systemId && d.pairedSystemId === mod.systemId)
                  );
                  return (
                    <div
                      key={mod.moduleId}
                      className={`rounded-lg border p-3.5 ${
                        mod.enabled
                          ? 'border-[#C8DFBD] bg-[#FAFBF9]'
                          : 'border-[#F3C4C1] bg-[#FDECEA]/45'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#1E2B30]">
                            {mod.moduleId}
                          </span>
                          <span className="text-xs font-bold text-[#1E2B30]">{mod.name}</span>
                          <Badge tone="neutral">{mod.boardType}</Badge>
                          <Badge tone={mod.enabled ? 'green' : 'red'} dot>
                            {mod.enabled ? 'Enabled' : 'Disabled'}
                          </Badge>
                          {linkedBlock && (
                            <Badge tone="green">Block: {linkedBlock.blockCode}</Badge>
                          )}
                          {(mod.ipAddress || linkedDiscovered?.ipAddress) && (
                            <span className="font-mono text-[11px] text-[#55625C]">
                              {mod.ipAddress ?? linkedDiscovered?.ipAddress}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={mod.enabled ? 'warning' : 'primary'}
                            disabled={busyKey === `mod:${mod.moduleId}`}
                            onClick={() => void handleToggleModuleEnabled(mod)}
                          >
                            {mod.enabled ? 'Disable' : 'Enable'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setSelectedPinDeviceCode(mod.moduleId);
                              setActiveTab('pins');
                            }}
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            Pins
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyKey === `cmd:${mod.moduleId}:SYNC_CONFIG`}
                            onClick={() =>
                              void runModAction(`cmd:${mod.moduleId}:SYNC_CONFIG`, () =>
                                sendModDeviceCommand(mod.moduleId, 'SYNC_CONFIG', mod.ipAddress)
                              )
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Sync
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyKey === `cmd:${mod.moduleId}:REBOOT`}
                            onClick={() =>
                              void runModAction(`cmd:${mod.moduleId}:REBOOT`, () =>
                                sendModDeviceCommand(mod.moduleId, 'REBOOT', mod.ipAddress)
                              )
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reboot
                          </Button>
                          <Button
                            size="sm"
                            variant="warning"
                            disabled={busyKey === `cmd:${mod.moduleId}:FORGET_WIFI`}
                            title="Forget saved Wi-Fi router details and restart ESP in AP setup mode"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Forget saved Wi-Fi router on ${mod.moduleId} (${mod.name}) and restart it into KVIP-VARMAN setup AP mode?`
                                )
                              ) {
                                void runModAction(`cmd:${mod.moduleId}:FORGET_WIFI`, () =>
                                  sendModDeviceCommand(mod.moduleId, 'FORGET_WIFI', mod.ipAddress)
                                );
                              }
                            }}
                          >
                            <WifiOff className="h-3.5 w-3.5" />
                            Forget Wi-Fi
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyKey === `del:${mod.moduleId}`}
                            onClick={() =>
                              void runModAction(`del:${mod.moduleId}`, () =>
                                removeModEspModule(mod.moduleId)
                              )
                            }
                            title="Delete ESP module"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                          </Button>
                        </div>
                      </div>

                      <EspAdminDetailsGrid
                        serialId={linkedDiscovered?.deviceId ?? mod.moduleId}
                        pairingCode={linkedDiscovered?.pairingCode ?? mod.moduleId}
                        macAddress={mod.macAddress ?? linkedDiscovered?.macAddress}
                        firmwareVersion={linkedDiscovered?.firmwareVersion}
                        boardType={mod.boardType}
                        ipAddress={mod.ipAddress ?? linkedDiscovered?.ipAddress}
                        device={linkedDiscovered}
                        eepromVersion={linkedBlock?.eepromSync?.configVersion}
                      />

                      {/* Sub-module Hardware Feature Flags */}
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-[#E6ECE5] pt-2.5">
                        {(
                          [
                            ['ultrasonic', 'Ultrasonic'],
                            ['flowSensor', 'Flow Sensor'],
                            ['voltageCurrent', 'V / I Monitor'],
                            ['relays', 'Motor Relays'],
                            ['valves', 'Solenoid Valves'],
                            ['eepromSync', 'EEPROM Sync'],
                          ] as const
                        ).map(([featKey, featLabel]) => {
                          const on = mod.features[featKey];
                          return (
                            <button
                              key={featKey}
                              type="button"
                              disabled={busyKey === `feat:${mod.moduleId}:${featKey}`}
                              onClick={() => void handleToggleModuleFeature(mod, featKey)}
                              className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                on
                                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                  : 'border-[#E3E9E4] bg-white text-[#74817B] line-through'
                              }`}
                            >
                              {featLabel}: {on ? 'ON' : 'OFF'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {discoveredEsps
                  .filter((d) => !modConfig.espModules[d.pairingCode.toUpperCase()])
                  .map((dev) => (
                    <div
                      key={dev.pairingCode}
                      className="rounded-lg border border-[#DCE5DA] bg-white p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#1E2B30]">
                            {dev.pairingCode}
                          </span>
                          <span className="font-semibold text-[#1E2B30]">
                            {dev.deviceName || dev.deviceId}
                          </span>
                          <Badge tone={dev.remoteControllable ? 'green' : 'neutral'} dot>
                            {dev.remoteControllable ? 'Remote Ready' : 'Discovered'}
                          </Badge>
                          {dev.firmwareVersion && (
                            <Badge tone="neutral">v{dev.firmwareVersion.replace(/^v/i, '')}</Badge>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyKey === `add:${dev.pairingCode}`}
                          onClick={() =>
                            void runModAction(`add:${dev.pairingCode}`, () =>
                              upsertModEspModule({
                                moduleId: dev.pairingCode,
                                name: dev.deviceName || dev.deviceId,
                                boardType: 'ESP32',
                                enabled: true,
                                systemId: dev.pairedSystemId ?? blocks[0]?.systemId,
                                ipAddress: dev.ipAddress,
                                macAddress: dev.macAddress,
                                pinAssignments: dev.pinAssignments,
                              })
                            )
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Register in Developer Options
                        </Button>
                      </div>
                      <EspAdminDetailsGrid
                        serialId={dev.deviceId}
                        pairingCode={dev.pairingCode}
                        macAddress={dev.macAddress}
                        firmwareVersion={dev.firmwareVersion}
                        boardType={dev.boardType}
                        ipAddress={dev.ipAddress}
                        device={dev}
                        eepromVersion={
                          dev.pairedSystemId
                            ? scadaSystems[dev.pairedSystemId]?.eepromSync?.configVersion
                            : undefined
                        }
                      />
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 4: ESP PLC I/O Assignment */}
      {activeTab === 'pins' && (
        <EspPlcIoAssignmentPanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          scadaSystems={scadaSystems}
          backendStatus={backendStatus}
          selectedDeviceCode={selectedPinDeviceCode}
          onSelectDeviceCode={setSelectedPinDeviceCode}
          onSaveDevicePins={async (pairingCode, pins) => {
            await updateModDevicePins(pairingCode, pins);
          }}
          onNavigateToEspTab={() => setActiveTab('esp')}
        />
      )}

      {/* Tab 6: GitHub & Remote OTA Firmware */}
      {activeTab === 'ota' && (
        <OtaFirmwarePanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          backendStatus={backendStatus}
          onToast={pushToast}
        />
      )}

      {/* Tab 7: Backend, Cloud & Hardware Integrations */}
      {activeTab === 'integrations' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">
                Software Backend, Mobile Endpoint &amp; Hardware Bridge
              </h2>
            </div>
            <Badge tone={backendStatus === 'connected' ? 'green' : 'red'} dot>
              {backendStatus === 'connected' ? 'Connected' : 'Offline'}
            </Badge>
          </div>

          <p className="text-xs text-[#74817B]">
            Point standalone desktop or mobile builds to your cloud API (
            <span className="font-mono">https://...</span>) or local Wi-Fi server (
            <span className="font-mono">http://192.168.x.x:4000</span>) instead of localhost.
          </p>

          <div className="space-y-2.5 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-[#26343A]">
              <Globe className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Backend API &amp; WebSocket Server URL
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://localhost:4000 or https://api.motorops.in"
                className="h-9 min-w-[240px] flex-1 rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setApiBaseUrlOverride(serverUrl);
                  pushToast({
                    title: 'Backend Endpoint Updated',
                    description: `Reconnecting REST & WebSocket to ${getApiBaseUrl()}`,
                    variant: 'info',
                  });
                }}
              >
                Apply &amp; Reconnect
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setApiBaseUrlOverride(null);
                  setServerUrl(getApiBaseUrl());
                  pushToast({
                    title: 'Endpoint Reset',
                    description: 'Restored default localhost backend endpoint.',
                    variant: 'info',
                  });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </Button>
            </div>
          </div>

          <div className="divide-y divide-[#EEF2EE] rounded-md border border-[#E3E9E4]">
            {[
              {
                name: 'MotorOps Backend API & WebSocket',
                state: backendStatus === 'connected' ? 'Connected' : 'Offline',
                tone: backendStatus === 'connected' ? ('green' as const) : ('red' as const),
              },
              {
                name: 'Field Hardware Telemetry Link',
                state: hardwareConnected ? 'Live Hardware' : 'Awaiting Hardware',
                tone: hardwareConnected ? ('green' as const) : ('orange' as const),
              },
              {
                name: 'Supabase PostgreSQL Sync',
                state: 'Configured via backend/.env',
                tone: 'neutral' as const,
              },
            ].map((intg) => (
              <div key={intg.name} className="flex items-center justify-between px-4 py-3 text-xs">
                <span className="font-medium text-[#26343A]">{intg.name}</span>
                <Badge tone={intg.tone}>{intg.state}</Badge>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
