import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  CloudDownload,
  Copy,
  Cpu,
  Database,
  Eye,
  EyeOff,
  Globe,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Unlock,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { getApiBaseUrl, setApiBaseUrlOverride } from '../services/apiClient';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { AdminDatabasePanel } from '../components/workspace/AdminDatabasePanel';
import { OtaFirmwarePanel } from '../components/workspace/OtaFirmwarePanel';
import type { DiscoveredEspDevice, ModEspModuleSettings } from '../types/domain';

type ModTab = 'esp' | 'database' | 'ota' | 'server';

function formatDeviceTimestamp(iso?: string): string {
  if (!iso) return 'Not reported yet';
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString();
}

function formatMacReadOnly(macAddress?: string, pairingCode?: string): string {
  const raw = (macAddress || '').trim();
  const hasReal = Boolean(raw) && !/^0{2}([:-]0{2}){5}$/i.test(raw);
  if (hasReal) return raw.toUpperCase();
  const chipMatch = (pairingCode || '').match(/-([0-9A-F]{4})$/i);
  return chipMatch
    ? `Pending LAN /info read (Chip ID: ${chipMatch[1].toUpperCase()})`
    : 'Pending LAN /info read';
}

interface EditableEspCardProps {
  device: DiscoveredEspDevice;
  moduleSettings?: ModEspModuleSettings;
  blocks: Array<{ systemId: string; blockCode: string; label: string }>;
  eepromVersion?: number;
  busyKey: string | null;
  onSave: (
    pairingCode: string,
    patch: {
      deviceName: string;
      deviceId: string;
      firmwareVersion: string;
      boardType: string;
      mdnsHost: string;
      ipAddress: string;
      connectionMode: 'STA' | 'AP';
      wifiSsid: string;
      apSsid: string;
      pairedSystemId: string | null;
      enabled: boolean;
    }
  ) => Promise<void>;
  onCommand: (pairingCode: string, action: 'REBOOT' | 'SYNC_CONFIG' | 'FORGET_WIFI', ip?: string) => Promise<void>;
  onOpenOta: () => void;
}

const EditableEspHardwareCard: React.FC<EditableEspCardProps> = ({
  device,
  moduleSettings,
  blocks,
  eepromVersion,
  busyKey,
  onSave,
  onCommand,
  onOpenOta,
}) => {
  const [deviceName, setDeviceName] = useState(device.deviceName || moduleSettings?.name || device.deviceId);
  const [deviceId, setDeviceId] = useState(device.deviceId);
  const [firmwareVersion, setFirmwareVersion] = useState((device.firmwareVersion || '1.0.0').replace(/^v/i, ''));
  const [boardType, setBoardType] = useState(device.boardType || moduleSettings?.boardType || 'ESP32');
  const [mdnsHost, setMdnsHost] = useState(device.mdnsHost || '');
  const [ipAddress, setIpAddress] = useState(device.ipAddress || moduleSettings?.ipAddress || '');
  const [connectionMode, setConnectionMode] = useState<'STA' | 'AP'>(device.connectionMode === 'AP' ? 'AP' : 'STA');
  const [wifiSsid, setWifiSsid] = useState(device.wifiSsid || '');
  const [apSsid, setApSsid] = useState(device.apSsid || '');
  const [pairedSystemId, setPairedSystemId] = useState(device.pairedSystemId || moduleSettings?.systemId || '');
  const [enabled, setEnabled] = useState(moduleSettings?.enabled ?? true);
  const [copiedMac, setCopiedMac] = useState(false);

  const macLabel = formatMacReadOnly(device.macAddress ?? moduleSettings?.macAddress, device.pairingCode);

  const handleCopyMac = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(macLabel);
      setCopiedMac(true);
      window.setTimeout(() => setCopiedMac(false), 1600);
    }
  };

  return (
    <div
      className={`rounded-lg border p-4 space-y-3 ${
        enabled ? 'border-[#C8DFBD] bg-[#FAFBF9]' : 'border-[#F3C4C1] bg-[#FDECEA]/45'
      }`}
    >
      {/* Header Row: Pairing Code + MAC (Read-Only) + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3ECE0] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#1E2B30]">
            {device.pairingCode}
          </span>
          <span className="text-xs font-bold text-[#1E2B30]">
            {device.deviceName || device.deviceId}
          </span>
          <Badge tone={device.remoteControllable ? 'green' : 'neutral'} dot>
            {device.remoteControllable ? 'Online / Remote Ready' : 'Standby'}
          </Badge>
          <Badge tone={enabled ? 'green' : 'red'}>{enabled ? 'Enabled' : 'Held / Disabled'}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey === `cmd:${device.pairingCode}:REBOOT`}
            onClick={() => void onCommand(device.pairingCode, 'REBOOT', ipAddress || undefined)}
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#3C7B1F]" />
            Reboot ESP
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey === `cmd:${device.pairingCode}:FORGET_WIFI`}
            onClick={() => void onCommand(device.pairingCode, 'FORGET_WIFI', ipAddress || undefined)}
            className="text-[#C82820]"
          >
            <WifiOff className="h-3.5 w-3.5" />
            Forget Wi-Fi
          </Button>
          <Button size="sm" variant="secondary" onClick={onOpenOta}>
            <CloudDownload className="h-3.5 w-3.5 text-[#3C7B1F]" />
            OTA
          </Button>
        </div>
      </div>

      {/* Read-Only Hardware Identity & Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#DCE5DA] bg-white px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#55625C]">MAC Address (Fixed Hardware ID):</span>
          <span className="font-mono font-bold text-[#1E2B30]">{macLabel}</span>
          <button
            type="button"
            onClick={handleCopyMac}
            title="Copy MAC address"
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#DCE3DD] bg-[#FAFBF9] px-1.5 py-0.5 text-[10px] font-medium text-[#55625C] hover:text-[#1E2B30]"
          >
            {copiedMac ? <Check className="h-3 w-3 text-[#4E9B2A]" /> : <Copy className="h-3 w-3" />}
            {copiedMac ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-[#66756F]">
          <span>RSSI: {typeof device.rssiDbm === 'number' ? `${device.rssiDbm} dBm` : 'n/a'}</span>
          <span>OTA: {device.otaStatus || 'IDLE'}</span>
          {eepromVersion ? <span>EEPROM v{eepromVersion}</span> : null}
          <span>Last: {formatDeviceTimestamp(device.lastTelemetryAt ?? device.lastSeenAt)}</span>
        </div>
      </div>

      {/* All Editable Hardware Info Fields */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(device.pairingCode, {
            deviceName,
            deviceId,
            firmwareVersion,
            boardType,
            mdnsHost,
            ipAddress,
            connectionMode,
            wifiSsid,
            apSsid,
            pairedSystemId: pairedSystemId || null,
            enabled,
          });
        }}
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Controller Name</label>
          <input
            type="text"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Serial / Device ID</label>
          <input
            type="text"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Firmware Version</label>
          <input
            type="text"
            value={firmwareVersion}
            onChange={(e) => setFirmwareVersion(e.target.value)}
            placeholder="e.g. 1.1.7"
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Board Type</label>
          <Select
            value={boardType}
            onChange={(e) => setBoardType(e.target.value)}
            className="mt-1 h-8 text-xs"
          >
            <option value="ESP32">ESP32</option>
            <option value="ESP8266">ESP8266</option>
            <option value="RP2040-W">RP2040-W</option>
            <option value="Arduino UNO">Arduino UNO</option>
            <option value="Arduino Mega">Arduino Mega</option>
            <option value="Arduino Nano">Arduino Nano</option>
          </Select>
        </div>

        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">mDNS Hostname</label>
          <input
            type="text"
            value={mdnsHost}
            onChange={(e) => setMdnsHost(e.target.value)}
            placeholder="e.g. kvip-varman.local"
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">IP Address</label>
          <input
            type="text"
            value={ipAddress}
            onChange={(e) => setIpAddress(e.target.value)}
            placeholder="192.168.0.x or 192.168.4.1"
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Network Mode</label>
          <Select
            value={connectionMode}
            onChange={(e) => setConnectionMode(e.target.value === 'AP' ? 'AP' : 'STA')}
            className="mt-1 h-8 text-xs"
          >
            <option value="STA">STA (Router Wi-Fi)</option>
            <option value="AP">AP (Hotspot)</option>
          </Select>
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Assigned Block</label>
          <Select
            value={pairedSystemId}
            onChange={(e) => setPairedSystemId(e.target.value)}
            className="mt-1 h-8 text-xs"
          >
            <option value="">Unlinked</option>
            {blocks.map((b) => (
              <option key={b.systemId} value={b.systemId}>
                {b.blockCode} · {b.label}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">Router Wi-Fi SSID</label>
          <input
            type="text"
            value={wifiSsid}
            onChange={(e) => setWifiSsid(e.target.value)}
            placeholder="Connected Wi-Fi SSID"
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10.5px] font-semibold text-[#55625C]">ESP Hotspot AP SSID</label>
          <input
            type="text"
            value={apSsid}
            onChange={(e) => setApSsid(e.target.value)}
            placeholder="KVIP-VARMAN-XXXX"
            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div className="flex items-end sm:col-span-2">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-[#D4E2CE] bg-white px-3 text-xs text-[#1E2B30]">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="accent-[#4E9B2A]"
              />
              Controller Enabled
            </label>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={busyKey === `save:${device.pairingCode}`}
            >
              <Save className="h-3.5 w-3.5" />
              {busyKey === `save:${device.pairingCode}` ? 'Saving…' : 'Save ESP Changes'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
};

export const ModPage: React.FC = () => {
  const {
    modConfig,
    modUnlocked,
    unlockMod,
    lockMod,
    loadModState,
    updateModDeviceMetadata,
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
  const validTabs: ModTab[] = ['esp', 'database', 'ota', 'server'];
  const activeTab: ModTab =
    requestedTab && validTabs.includes(requestedTab as ModTab)
      ? (requestedTab as ModTab)
      : 'esp';
  const setActiveTab = (next: ModTab) => {
    setSearchParams({ tab: next }, { replace: true });
  };
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());

  const isConsoleUnlocked = modUnlocked && unlockedThisVisit;

  useEffect(() => {
    if (!isConsoleUnlocked) return;
    void loadModState().catch((err) => {
      pushToast({
        title: 'Unable to Load Admin State',
        description: err instanceof Error ? err.message : 'Please enter Developer Options password again.',
        variant: 'error',
      });
    });
  }, [isConsoleUnlocked, loadModState, pushToast]);

  // Synchronously clear unlock token on mount/unmount so re-entering always prompts for password
  useLayoutEffect(() => {
    lockMod(true);
    return () => {
      lockMod(true);
    };
  }, [lockMod]);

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

  if (!isConsoleUnlocked) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrow="ESP Hardware & Database Admin"
          title="Developer Options"
          subtitle="Password-protected ESP MAC, editable hardware info, database accounts, OTA updates & server URL."
          infoTitle="Developer Options Access"
          infoText="Enter the Developer Options password to edit ESP32 serial, firmware version, Wi-Fi/IP details, inspect MAC addresses, manage saved database accounts/blocks, or push OTA updates."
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
              to view &amp; edit ESP hardware info (MAC, serial no, version), inspect database accounts, and manage OTA/server settings.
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

  // Merge discoveredEsps + any module-only entries so every controller shows in one editable list
  const espCards: Array<{ device: DiscoveredEspDevice; moduleSettings?: ModEspModuleSettings }> = [];
  const seenCodes = new Set<string>();
  for (const dev of discoveredEsps) {
    const codeKey = dev.pairingCode.toUpperCase();
    seenCodes.add(codeKey);
    espCards.push({
      device: dev,
      moduleSettings: modConfig.espModules[codeKey],
    });
  }
  for (const mod of Object.values(modConfig.espModules)) {
    const codeKey = mod.moduleId.toUpperCase();
    if (!seenCodes.has(codeKey)) {
      seenCodes.add(codeKey);
      espCards.push({
        moduleSettings: mod,
        device: {
          pairingCode: mod.moduleId,
          deviceId: mod.name,
          deviceName: mod.name,
          macAddress: mod.macAddress,
          ipAddress: mod.ipAddress,
          boardType: mod.boardType,
          pairedSystemId: mod.systemId,
          scope: 'BLOCK',
          lastSeenAt: '',
        },
      });
    }
  }

  const devTabInfo: Record<ModTab, { title: string; text: string }> = {
    esp: {
      title: 'ESP Hardware & Info',
      text: 'Inspect fixed hardware MAC addresses and edit controller names, serial/device IDs, firmware versions, Wi-Fi/AP SSIDs, IPs, and linked blocks.',
    },
    database: {
      title: 'Database & Accounts',
      text: 'Inspect live database counts, registered user accounts & passwords, saved blocks, alert/activity logs, VCS cloud sync, or export a JSON snapshot.',
    },
    ota: {
      title: 'Firmware OTA',
      text: 'Check for newer firmware releases, push wireless 1-100% OTA updates, or roll back ESP controllers.',
    },
    server: {
      title: 'Server & API',
      text: 'Configure the backend API / WebSocket server endpoint and view database/cloud sync connection status.',
    },
  };
  const currentDevInfo = devTabInfo[activeTab];

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow="Hardware & Database Admin"
        title="Developer Options"
        subtitle="Editable ESP hardware info (MAC, serial, version), database & accounts, OTA updates & server API."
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

      {/* Admin Navigation Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#D4E2CF] bg-white p-1.5 sm:grid-cols-4">
        {(
          [
            { id: 'esp', label: 'ESP Hardware & Info', icon: Cpu },
            { id: 'database', label: 'Database & Accounts', icon: Database },
            { id: 'ota', label: 'Firmware OTA', icon: CloudDownload },
            { id: 'server', label: 'Server & API', icon: Globe },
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

      {/* Tab 1: Editable ESP Hardware Info */}
      {activeTab === 'esp' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">ESP Hardware Identity &amp; Editable Info ({espCards.length})</h2>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadModState()}
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#3C7B1F]" />
              Refresh ESPs
            </Button>
          </div>

          {espCards.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
              No ESP32 controllers paired or online yet. Pair a controller from Add / Pair Device to inspect its MAC address and edit its hardware info here.
            </div>
          ) : (
            <div className="space-y-3">
              {espCards.map(({ device, moduleSettings }) => (
                <EditableEspHardwareCard
                  key={device.pairingCode}
                  device={device}
                  moduleSettings={moduleSettings}
                  blocks={blocks.map((b) => ({
                    systemId: b.systemId,
                    blockCode: b.blockCode,
                    label: b.facilityName || b.blockCode,
                  }))}
                  eepromVersion={
                    device.pairedSystemId
                      ? scadaSystems[device.pairedSystemId]?.eepromSync?.configVersion
                      : undefined
                  }
                  busyKey={busyKey}
                  onSave={async (code, patch) => {
                    setBusyKey(`save:${code}`);
                    try {
                      await updateModDeviceMetadata(code, patch);
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  onCommand={async (code, action, ip) => {
                    setBusyKey(`cmd:${code}:${action}`);
                    try {
                      await sendModDeviceCommand(code, action, ip);
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  onOpenOta={() => setActiveTab('ota')}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Database & Accounts Console */}
      {activeTab === 'database' && <AdminDatabasePanel />}

      {/* Tab 3: Wireless OTA Updates */}
      {activeTab === 'ota' && (
        <OtaFirmwarePanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          backendStatus={backendStatus}
          onToast={pushToast}
        />
      )}

      {/* Tab 4: Server & API Connection */}
      {activeTab === 'server' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Backend Server URL &amp; Cloud Bridge</h2>
            </div>
            <Badge tone={backendStatus === 'connected' ? 'green' : 'red'} dot>
              {backendStatus === 'connected' ? 'Connected' : 'Offline'}
            </Badge>
          </div>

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
                    description: 'Restored default backend endpoint.',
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
                name: 'VCS & Database Storage',
                state: 'JSON Repository + VCS Sync',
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
