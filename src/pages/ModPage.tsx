import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  Globe,
  HardDrive,
  LogOut,
  Network,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { getApiBaseUrl, setApiBaseUrlOverride } from '../services/apiClient';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { AdminDatabasePanel } from '../components/workspace/AdminDatabasePanel';
import { OtaFirmwarePanel } from '../components/workspace/OtaFirmwarePanel';
import type { DiscoveredEspDevice, ModEspModuleSettings } from '../types/domain';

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
      serialPort: string;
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
}

const EditableEspHardwareCard: React.FC<EditableEspCardProps> = ({
  device,
  moduleSettings,
  blocks,
  eepromVersion,
  busyKey,
  onSave,
  onCommand,
}) => {
  const [deviceName, setDeviceName] = useState(device.deviceName || moduleSettings?.name || device.deviceId);
  const [deviceId, setDeviceId] = useState(device.deviceId);
  const [firmwareVersion, setFirmwareVersion] = useState((device.firmwareVersion || '1.0.0').replace(/^v/i, ''));
  const [boardType, setBoardType] = useState(device.boardType || moduleSettings?.boardType || 'ESP32');
  const [serialPort, setSerialPort] = useState(device.serialPort || 'COM4 · 115200');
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
      className={`overflow-hidden rounded-lg border shadow-[0_1px_3px_rgba(38,52,58,0.05)] ${
        enabled ? 'border-[#C8DFBD] bg-white' : 'border-[#F3C4C1] bg-[#FFF9F9]'
      }`}
    >
      {/* Controller Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3ECE0] bg-[#F7FAF5] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-[#B7D6AA] bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-[#1E2B30] shadow-2xs">
            {device.pairingCode}
          </span>
          <span className="text-xs font-bold text-[#1E2B30]">
            {device.deviceName || device.deviceId}
          </span>
          <Badge tone={device.remoteControllable ? 'green' : 'neutral'} dot>
            {device.remoteControllable ? 'Online / Remote Ready' : 'Standby'}
          </Badge>
          <Badge tone={enabled ? 'green' : 'red'}>{enabled ? 'Active' : 'Suspended'}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey === `cmd:${device.pairingCode}:REBOOT`}
            onClick={() => void onCommand(device.pairingCode, 'REBOOT', ipAddress || undefined)}
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#3C7B1F]" />
            Reboot Controller
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey === `cmd:${device.pairingCode}:FORGET_WIFI`}
            onClick={() => void onCommand(device.pairingCode, 'FORGET_WIFI', ipAddress || undefined)}
            className="text-[#C82820]"
          >
            <WifiOff className="h-3.5 w-3.5" />
            Reset Wi-Fi
          </Button>
        </div>
      </div>

      {/* Immutable MAC Address & Live Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2EE] bg-[#FCFDFB] px-4 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold uppercase tracking-wide text-[#66756F]">
            Hardware MAC Address
          </span>
          <span className="rounded border border-[#DCE5DA] bg-[#F4F8F2] px-2 py-0.5 font-mono text-xs font-bold text-[#1E2B30]">
            {macLabel}
          </span>
          <button
            type="button"
            onClick={handleCopyMac}
            title="Copy MAC address"
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#DCE3DD] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#55625C] transition-colors hover:border-[#4E9B2A] hover:text-[#1E2B30]"
          >
            {copiedMac ? <Check className="h-3 w-3 text-[#4E9B2A]" /> : <Copy className="h-3 w-3" />}
            {copiedMac ? 'Copied' : 'Copy'}
          </button>
          <span className="text-[10.5px] text-[#74817B]">(Read-only chip identifier)</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-[#55625C]">
          <span>Signal: {typeof device.rssiDbm === 'number' ? `${device.rssiDbm} dBm` : 'N/A'}</span>
          <span>OTA: {device.otaStatus || 'IDLE'}</span>
          {eepromVersion ? <span>EEPROM v{eepromVersion}</span> : null}
          <span>Last Seen: {formatDeviceTimestamp(device.lastTelemetryAt ?? device.lastSeenAt)}</span>
        </div>
      </div>

      {/* Structured Editable Hardware Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(device.pairingCode, {
            deviceName,
            deviceId,
            firmwareVersion,
            boardType,
            serialPort,
            mdnsHost,
            ipAddress,
            connectionMode,
            wifiSsid,
            apSsid,
            pairedSystemId: pairedSystemId || null,
            enabled,
          });
        }}
        className="space-y-4 p-4"
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Group A: Controller Identity & Serial Interface */}
          <div className="rounded-md border border-[#E3ECE0] bg-[#FAFBF9] p-3.5 space-y-3">
            <div className="flex items-center gap-1.5 border-b border-[#E5EDE2] pb-2 text-[11px] font-bold uppercase tracking-wider text-[#2D6E15]">
              <Cpu className="h-3.5 w-3.5" />
              Controller Identity &amp; Serial Port
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Controller Name</label>
                <input
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Serial / Device ID</label>
                <input
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Serial Port / Baud</label>
                <input
                  type="text"
                  value={serialPort}
                  onChange={(e) => setSerialPort(e.target.value)}
                  placeholder="COM4 · 115200"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Firmware Version</label>
                <input
                  type="text"
                  value={firmwareVersion}
                  onChange={(e) => setFirmwareVersion(e.target.value)}
                  placeholder="1.1.7"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Hardware Architecture</label>
                <Select
                  value={boardType}
                  onChange={(e) => setBoardType(e.target.value)}
                  className="mt-1 h-8 text-xs"
                >
                  <option value="ESP32">ESP32 Dual-Core</option>
                  <option value="ESP8266">ESP8266 NodeMCU</option>
                  <option value="RP2040-W">Raspberry Pi Pico W (RP2040-W)</option>
                  <option value="Arduino UNO">Arduino UNO</option>
                  <option value="Arduino Mega">Arduino Mega 2560</option>
                  <option value="Arduino Nano">Arduino Nano</option>
                </Select>
              </div>
            </div>
          </div>

          {/* Group B: Network Interfaces & Block Assignment */}
          <div className="rounded-md border border-[#E3ECE0] bg-[#FAFBF9] p-3.5 space-y-3">
            <div className="flex items-center gap-1.5 border-b border-[#E5EDE2] pb-2 text-[11px] font-bold uppercase tracking-wider text-[#2D6E15]">
              <Network className="h-3.5 w-3.5" />
              Network Interfaces &amp; Block Assignment
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">IPv4 Address</label>
                <input
                  type="text"
                  value={ipAddress}
                  onChange={(e) => setIpAddress(e.target.value)}
                  placeholder="192.168.0.173"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">mDNS Hostname</label>
                <input
                  type="text"
                  value={mdnsHost}
                  onChange={(e) => setMdnsHost(e.target.value)}
                  placeholder="kvip-varman.local"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Router Wi-Fi SSID</label>
                <input
                  type="text"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="Station SSID"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Hotspot AP SSID</label>
                <input
                  type="text"
                  value={apSsid}
                  onChange={(e) => setApSsid(e.target.value)}
                  placeholder="KVIP-VARMAN-XXXX"
                  className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Wi-Fi Mode</label>
                <Select
                  value={connectionMode}
                  onChange={(e) => setConnectionMode(e.target.value === 'AP' ? 'AP' : 'STA')}
                  className="mt-1 h-8 text-xs"
                >
                  <option value="STA">STA (Router Wi-Fi)</option>
                  <option value="AP">AP (Direct Hotspot)</option>
                </Select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#3C4B44]">Assigned Block</label>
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
            </div>
          </div>
        </div>

        {/* Save Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2EE] pt-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-1.5 text-xs font-medium text-[#1E2B30]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="accent-[#4E9B2A]"
            />
            Controller Enabled (Allow live telemetry &amp; remote dispatch)
          </label>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            disabled={busyKey === `save:${device.pairingCode}`}
          >
            <Save className="h-3.5 w-3.5" />
            {busyKey === `save:${device.pairingCode}` ? 'Saving Changes…' : 'Save ESP Changes'}
          </Button>
        </div>
      </form>
    </div>
  );
};

export const ModPage: React.FC = () => {
  const {
    modConfig,
    modUnlocked,
    modAccessScope,
    lockMod,
    logout,
    loadModState,
    updateModDeviceMetadata,
    sendModDeviceCommand,
    discoveredEsps,
    scadaSystems,
    backendStatus,
    hardwareConnected,
    pushToast,
  } = useApp();
  const isDeveloperOnly = modAccessScope === 'developer';

  const blocks = Object.values(scadaSystems);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [pinging, setPinging] = useState(false);

  useEffect(() => {
    if (!modUnlocked) return;
    void loadModState().catch((err) => {
      pushToast({
        title: 'Unable to Load Admin State',
        description: err instanceof Error ? err.message : 'Please sign in as Admin again.',
        variant: 'error',
      });
    });
  }, [modUnlocked, loadModState, pushToast]);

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

  const handleTestServerConnection = async () => {
    const target = serverUrl.trim().replace(/\/+$/, '') || getApiBaseUrl();
    setPinging(true);
    try {
      const res = await fetch(`${target}/api/health`, { signal: AbortSignal.timeout(4000) });
      const data = (await res.json()) as { ok?: boolean; service?: string; schemaVersion?: number };
      if (res.ok && data.ok) {
        setApiBaseUrlOverride(target);
        pushToast({
          title: 'Server Reachable',
          description: `Connected cleanly to ${target} (Schema v${data.schemaVersion ?? 6}).`,
          variant: 'success',
        });
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      pushToast({
        title: 'Server Unreachable',
        description: `${target} did not respond (${err instanceof Error ? err.message : 'Connection blocked'}). Check local server or disable VPN on localhost.`,
        variant: 'error',
      });
    } finally {
      setPinging(false);
    }
  };

  return (
    <div className="space-y-4 pb-10">
      {/* Executive Single-Window Admin Bar */}
      <header className="overflow-hidden rounded-xl border border-[#244A18] bg-gradient-to-r from-[#16330D] via-[#1F4513] to-[#2B5D1B] text-white shadow-[0_8px_24px_rgba(20,51,13,0.22)]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/20 bg-white/10 shadow-inner">
              <ShieldCheck className="h-5 w-5 text-[#A3E635]" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-bold tracking-tight sm:text-lg">
                {isDeveloperOnly ? 'Developer Options' : 'Administrator Control'}
              </h1>
              <Badge tone="green" dot>
                {isDeveloperOnly ? 'User Developer Mode' : 'Admin Session'}
              </Badge>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={backendStatus === 'connected' ? 'green' : 'red'} dot>
              Gateway: {backendStatus === 'connected' ? 'Connected' : 'Offline'}
            </Badge>
            <Badge tone={hardwareConnected ? 'green' : 'neutral'} dot>
              Hardware: {hardwareConnected ? 'Live' : 'Standby'}
            </Badge>
            {isDeveloperOnly && (
              <Button size="sm" variant="secondary" onClick={() => lockMod()}>
                <ArrowLeft className="h-3.5 w-3.5 text-[#2D6E15]" />
                Back to User App
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={logout}>
              <LogOut className="h-3.5 w-3.5 text-[#D1602D]" />
              {isDeveloperOnly ? 'Sign Out' : 'Sign Out Admin'}
            </Button>
          </div>
        </div>
      </header>

      {/* Section 1: Basic ESP Diagnostics in User Developer Mode, Full Editable Registry in Admin Login */}
      <section
        id="admin-esp"
        className="overflow-hidden rounded-xl border border-[#84B971] bg-white shadow-[0_6px_18px_rgba(22,59,14,0.08)]"
      >
        <div className="gsv-admin-section-head flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#A3E635]/40 bg-white/15 text-[#BEF264] shadow-inner">
              <Cpu className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#A3E635] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[#122B0B]">
                  01
                </span>
                <h2 className="gsv-admin-heading">
                  {isDeveloperOnly
                    ? `Controller Summary & Basic Info (${espCards.length})`
                    : `ESP Hardware Registry & Configuration (${espCards.length})`}
                </h2>
              </div>
              <p className="mt-0.5 text-[11px] text-[#D8EFCB]">
                {isDeveloperOnly
                  ? 'Read-only ESP32 connection telemetry, firmware status, and quick controller reboot.'
                  : 'Fixed chip MAC addresses with editable Device ID, Serial Port, Firmware Version, and Wi-Fi / IP parameters.'}
              </p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void loadModState()}>
            <RefreshCw className="h-3.5 w-3.5 text-[#3C7B1F]" />
            Sync Hardware List
          </Button>
        </div>

        <div className="p-4">
          {espCards.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#66756F]">
              No ESP32 controllers are currently registered. Pair a controller from a user workspace or power on your ESP32 to display its status here.
            </div>
          ) : isDeveloperOnly ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {espCards.map(({ device, moduleSettings }) => (
                <div
                  key={device.pairingCode}
                  className="rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3.5 text-xs space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-[#2D6E15]" />
                      <span className="font-bold text-[#1E2B30]">
                        {device.deviceId || moduleSettings?.name || device.pairingCode}
                      </span>
                      <Badge tone="green">{device.pairingCode}</Badge>
                    </div>
                    <Badge tone={device.lastSeenAt ? 'green' : 'neutral'} dot>
                      {device.lastSeenAt ? 'Online' : 'Standby'}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px] text-[#3C4B44]">
                    <div>
                      <span className="text-[#74817B]">Chip MAC:</span>{' '}
                      <span className="font-semibold text-[#1E2B30]">
                        {formatMacReadOnly(device.macAddress, device.pairingCode)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#74817B]">Firmware:</span>{' '}
                      <span className="font-semibold text-[#1E2B30]">
                        v{device.firmwareVersion || '1.0.0'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#74817B]">Wi-Fi:</span>{' '}
                      <span>{device.wifiSsid || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[#74817B]">IPv4:</span>{' '}
                      <span>{device.ipAddress || '—'}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#E6ECE5] pt-2">
                    <span className="text-[10.5px] text-[#74817B]">
                      Seen: {formatDeviceTimestamp(device.lastSeenAt)}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busyKey !== null}
                      onClick={() => {
                        setBusyKey(`cmd:${device.pairingCode}:REBOOT`);
                        void sendModDeviceCommand(device.pairingCode, 'REBOOT', device.ipAddress).finally(() =>
                          setBusyKey(null)
                        );
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reboot ESP
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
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
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Database & Accounts Console (Unique to Admin Login) */}
      {!isDeveloperOnly && (
        <div id="admin-database">
          <AdminDatabasePanel />
        </div>
      )}

      {/* Section 3 (02 in Developer Mode): Firmware OTA */}
      <div id="admin-ota">
        <OtaFirmwarePanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          backendStatus={backendStatus}
          sectionNumber={isDeveloperOnly ? '02' : '03'}
          onToast={pushToast}
        />
      </div>

      {/* Section 4: Server Gateway & Infrastructure Diagnostics (Unique to Admin Login) */}
      {!isDeveloperOnly && (
      <section
        id="admin-server"
        className="overflow-hidden rounded-xl border border-[#84B971] bg-white shadow-[0_6px_18px_rgba(22,59,14,0.08)]"
      >
        <div className="gsv-admin-section-head flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#A3E635]/40 bg-white/15 text-[#BEF264] shadow-inner">
              <Server className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#A3E635] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[#122B0B]">
                  04
                </span>
                <h2 className="gsv-admin-heading">Server Gateway &amp; Infrastructure Diagnostics</h2>
              </div>
              <p className="mt-0.5 text-[11px] text-[#D8EFCB]">
                Configure which MotorOps server handles API requests, real-time WebSockets, hardware telemetry, and cloud backup.
              </p>
            </div>
          </div>
          <Badge tone={backendStatus === 'connected' ? 'green' : 'red'} dot>
            {backendStatus === 'connected' ? 'Gateway Online' : 'Gateway Unreachable'}
          </Badge>
        </div>

        <div className="space-y-4 p-4">
          {/* 3 Structured Telemetry Status Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div
              className={`rounded-lg border border-l-4 bg-[#FAFBF9] p-3.5 ${
                backendStatus === 'connected'
                  ? 'border-[#DCE5DA] border-l-[#4E9B2A]'
                  : 'border-[#F3C4C1] border-l-[#C82820]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#55625C]">
                  <Globe className="h-3.5 w-3.5 text-[#3C7B1F]" />
                  API &amp; WebSocket Server
                </span>
                <Badge tone={backendStatus === 'connected' ? 'green' : 'red'}>
                  {backendStatus === 'connected' ? 'Connected' : 'Unreachable'}
                </Badge>
              </div>
              <p className="mt-2 truncate font-mono text-xs font-semibold text-[#1E2B30]">
                {getApiBaseUrl()}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-[#66756F]">
                {backendStatus === 'connected'
                  ? 'REST API & live WebSocket telemetry channel active.'
                  : 'Ensure local backend is running on port 4000 or disable VPN for localhost access.'}
              </p>
            </div>

            <div
              className={`rounded-lg border border-l-4 bg-[#FAFBF9] p-3.5 ${
                hardwareConnected
                  ? 'border-[#DCE5DA] border-l-[#4E9B2A]'
                  : 'border-[#DCE5DA] border-l-[#D97706]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#55625C]">
                  <Radio className="h-3.5 w-3.5 text-[#D97706]" />
                  Hardware Telemetry Link
                </span>
                <Badge tone={hardwareConnected ? 'green' : 'orange'}>
                  {hardwareConnected ? 'Streaming' : 'Standby'}
                </Badge>
              </div>
              <p className="mt-2 font-mono text-xs font-semibold text-[#1E2B30]">
                /api/hardware/telemetry
              </p>
              <p className="mt-1 text-[11px] leading-snug text-[#66756F]">
                {hardwareConnected
                  ? `${espCards.length} controller(s) exchanging real-time packets.`
                  : 'Listening for ESP32 power-on heartbeat (LAN or VCS cloud relay).'}
              </p>
            </div>

            <div className="rounded-lg border border-[#DCE5DA] border-l-4 border-l-[#26343A] bg-[#FAFBF9] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#55625C]">
                  <HardDrive className="h-3.5 w-3.5 text-[#26343A]" />
                  Storage &amp; Cloud Sync
                </span>
                <Badge tone="neutral">Schema v6</Badge>
              </div>
              <p className="mt-2 font-mono text-xs font-semibold text-[#1E2B30]">
                store.json + VCS Cloud
              </p>
              <p className="mt-1 text-[11px] leading-snug text-[#66756F]">
                Primary persistence saved locally with encrypted VCS collection sync.
              </p>
            </div>
          </div>

          {/* Endpoint Configuration Box */}
          <div className="rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-bold text-[#1E2B30]">
                  <Activity className="h-3.5 w-3.5 text-[#4E9B2A]" />
                  Active Server Endpoint URL
                </label>
                <p className="mt-0.5 text-[11px] text-[#66756F]">
                  Point this browser to <span className="font-mono">http://localhost:4000</span> on the host PC, or your LAN/hosted API server URL.
                </p>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://localhost:4000 or https://api.motorops.in"
                className="h-9 min-w-[260px] flex-1 rounded-md border border-[#D4E2CE] bg-white px-3 font-mono text-xs text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={pinging}
                onClick={() => void handleTestServerConnection()}
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#3C7B1F] ${pinging ? 'animate-spin' : ''}`} />
                {pinging ? 'Testing…' : 'Test Connection'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => {
                  setApiBaseUrlOverride(serverUrl);
                  pushToast({
                    title: 'Server Endpoint Saved',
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
                    title: 'Default Endpoint Restored',
                    description: `Active endpoint reset to ${getApiBaseUrl()}`,
                    variant: 'info',
                  });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </Button>
            </div>
          </div>
        </div>
      </section>
      )}
    </div>
  );
};
