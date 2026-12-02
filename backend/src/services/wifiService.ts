import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const MOTOROPS_AP_PREFIX = 'KVIP-VARMAN';
// Paused name-only filtering so all available Wi-Fi devices appear during scanning/testing;
// flip back to `true` when restricting discovery strictly to `KVIP-VARMAN*` controllers.
export const FILTER_BY_DEVICE_PREFIX_ONLY = false;
export const DEFAULT_ESP_AP_GATEWAY = 'http://192.168.4.1';

export interface WifiInterfaceStatus {
  supported: boolean;
  interfaceName: string;
  radioOn: boolean;
  state: 'connected' | 'disconnected' | 'disabled' | 'unavailable';
  connectedSsid?: string;
  signalPct?: number;
  lanServerUrl: string;
}

export interface ScannedApDevice {
  ssid: string;
  pairingCode: string;
  signalPct: number;
  authentication: string;
  channel?: number;
  bssid?: string;
}

export interface EspApInfoResponse {
  brand?: string;
  deviceId: string;
  pairingCode: string;
  macAddress?: string;
  mdnsHost?: string;
  firmwareVersion?: string;
  apSsid?: string;
}

export interface RouterNetworkSummary {
  ssid: string;
  signalPct: number;
  authentication: string;
}

export interface WifiDriver {
  getWifiStatus(serverPort: number): Promise<WifiInterfaceStatus>;
  ensureWifiEnabled(): Promise<{ enabled: boolean; message: string; openedSettings?: boolean }>;
  scanMotorOpsAps(): Promise<ScannedApDevice[]>;
  scanRouterNetworks?: () => Promise<RouterNetworkSummary[]>;
  resolveMdnsHost?: (mdnsHost: string) => Promise<string | null>;
  connectToAp(ssid: string, password?: string): Promise<void>;
  fetchApInfo(gatewayUrl?: string): Promise<EspApInfoResponse>;
  sendRouterCredentials(
    payload: {
      ssid: string;
      password: string;
      serverUrl: string;
      systemId?: string;
      houseId?: string;
      scope: 'BLOCK' | 'HOUSE';
      pairingCode: string;
      deviceKey?: string;
    },
    gatewayUrl?: string
  ): Promise<{ ok: boolean; message?: string }>;
  reconnectToWifi(ssid: string, removeTempProfile?: string): Promise<void>;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function detectLanServerUrl(port: number): string {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('192.168.4.')) continue; // skip ESP SoftAP subnet
      if (/wi-?fi|wlan|ethernet/i.test(name)) {
        return `http://${addr.address}:${port}`;
      }
      candidates.push(addr.address);
    }
  }
  return candidates[0] ? `http://${candidates[0]}:${port}` : `http://localhost:${port}`;
}

function buildWlanProfileXml(ssid: string, password?: string): string {
  const escaped = escapeXml(ssid);
  const hexSsid = Buffer.from(ssid, 'utf8').toString('hex').toUpperCase();
  if (!password) {
    return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${escaped}</name>
  <SSIDConfig>
    <SSID>
      <hex>${hexSsid}</hex>
      <name>${escaped}</name>
    </SSID>
  </SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM>
    <security>
      <authEncryption>
        <authentication>open</authentication>
        <encryption>none</encryption>
        <useOneX>false</useOneX>
      </authEncryption>
    </security>
  </MSM>
</WLANProfile>`;
  }

  return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${escaped}</name>
  <SSIDConfig>
    <SSID>
      <hex>${hexSsid}</hex>
      <name>${escaped}</name>
    </SSID>
  </SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM>
    <security>
      <authEncryption>
        <authentication>WPA2PSK</authentication>
        <encryption>AES</encryption>
        <useOneX>false</useOneX>
      </authEncryption>
      <sharedKey>
        <keyType>passPhrase</keyType>
        <protected>false</protected>
        <keyMaterial>${escapeXml(password)}</keyMaterial>
      </sharedKey>
    </security>
  </MSM>
</WLANProfile>`;
}

export function parseNetshNetworks(
  raw: string,
  filterByPrefix = FILTER_BY_DEVICE_PREFIX_ONLY
): ScannedApDevice[] {
  const lines = raw.split(/\r?\n/);
  const found: ScannedApDevice[] = [];
  let cur: Partial<ScannedApDevice> | null = null;

  const commit = () => {
    if (!cur?.ssid) return;
    const isAssignedPrefix = cur.ssid.toLowerCase().startsWith(MOTOROPS_AP_PREFIX.toLowerCase());
    if (filterByPrefix && !isAssignedPrefix) return;

    const rawSuffix = isAssignedPrefix
      ? cur.ssid.slice(MOTOROPS_AP_PREFIX.length).replace(/^[-_\s]+/, '')
      : cur.ssid.replace(/[^A-Za-z0-9]/g, '').slice(-4);
    const suffix = rawSuffix.trim().toUpperCase() || 'NODE';
    found.push({
      ssid: cur.ssid,
      pairingCode: `GSV-${suffix}`,
      signalPct: cur.signalPct ?? 0,
      authentication: cur.authentication ?? 'Open',
      channel: cur.channel,
      bssid: cur.bssid,
    });
  };

  for (const line of lines) {
    const ssidMatch = /^\s*SSID\s+\d+\s*:\s*(.*)$/i.exec(line);
    if (ssidMatch) {
      commit();
      cur = { ssid: ssidMatch[1].trim() };
      continue;
    }
    if (!cur) continue;
    const authMatch = /^\s*Authentication\s*:\s*(.*)$/i.exec(line);
    if (authMatch) cur.authentication = authMatch[1].trim();
    const bssidMatch = /^\s*BSSID\s+\d+\s*:\s*(.*)$/i.exec(line);
    if (bssidMatch && !cur.bssid) cur.bssid = bssidMatch[1].trim();
    const sigMatch = /^\s*Signal\s*:\s*(\d+)%/i.exec(line);
    if (sigMatch) cur.signalPct = Math.max(cur.signalPct ?? 0, Number(sigMatch[1]));
    const chMatch = /^\s*Channel\s*:\s*(\d+)/i.exec(line);
    if (chMatch) cur.channel = Number(chMatch[1]);
  }
  commit();

  // Deduplicate by SSID keeping highest signal
  const bySsid = new Map<string, ScannedApDevice>();
  for (const ap of found) {
    const prev = bySsid.get(ap.ssid);
    if (!prev || ap.signalPct > prev.signalPct) {
      bySsid.set(ap.ssid, ap);
    }
  }
  return Array.from(bySsid.values()).sort((a, b) => b.signalPct - a.signalPct);
}

export function parseRouterNetworks(raw: string): RouterNetworkSummary[] {
  const lines = raw.split(/\r?\n/);
  const found: RouterNetworkSummary[] = [];
  let cur: Partial<RouterNetworkSummary> | null = null;
  const commit = () => {
    if (!cur?.ssid) return;
    if (cur.ssid.toLowerCase().startsWith(MOTOROPS_AP_PREFIX.toLowerCase())) return;
    found.push({
      ssid: cur.ssid,
      signalPct: cur.signalPct ?? 0,
      authentication: cur.authentication ?? 'WPA2-Personal',
    });
  };
  for (const line of lines) {
    const ssidMatch = /^\s*SSID\s+\d+\s*:\s*(.*)$/i.exec(line);
    if (ssidMatch) {
      commit();
      cur = { ssid: ssidMatch[1].trim() };
      continue;
    }
    if (!cur) continue;
    const authMatch = /^\s*Authentication\s*:\s*(.*)$/i.exec(line);
    if (authMatch) cur.authentication = authMatch[1].trim();
    const sigMatch = /^\s*Signal\s*:\s*(\d+)%/i.exec(line);
    if (sigMatch) cur.signalPct = Math.max(cur.signalPct ?? 0, Number(sigMatch[1]));
  }
  commit();
  const bySsid = new Map<string, RouterNetworkSummary>();
  for (const net of found) {
    const prev = bySsid.get(net.ssid);
    if (!prev || net.signalPct > prev.signalPct) bySsid.set(net.ssid, net);
  }
  return Array.from(bySsid.values()).sort((a, b) => b.signalPct - a.signalPct);
}

export class WindowsWifiDriver implements WifiDriver {
  private readonly isWin = process.platform === 'win32';

  private async getWinRtWifiRadioState(): Promise<'On' | 'Off' | null> {
    if (!this.isWin) return null;
    try {
      const psScript =
        'Add-Type -AssemblyName System.Runtime.WindowsRuntime; ' +
        "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]; " +
        'function Await($WinRtTask, $ResultType) { ' +
        '$asTask = $asTaskGeneric.MakeGenericMethod($ResultType); ' +
        '$netTask = $asTask.Invoke($null, @($WinRtTask)); ' +
        '$netTask.Wait(-1) | Out-Null; $netTask.Result }; ' +
        '[Windows.Devices.Radios.Radio, Windows.System, ContentType=WindowsRuntime] | Out-Null; ' +
        '$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]); ' +
        "$wifi = $radios | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1; " +
        "if ($wifi) { $wifi.State.ToString() }";
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 5000,
      });
      const trimmed = stdout.trim().toLowerCase();
      if (trimmed === 'on') return 'On';
      if (trimmed === 'off' || trimmed === 'disabled') return 'Off';
      return null;
    } catch {
      return null;
    }
  }

  public async getWifiStatus(serverPort: number): Promise<WifiInterfaceStatus> {
    const lanServerUrl = detectLanServerUrl(serverPort);
    if (!this.isWin) {
      return {
        supported: false,
        interfaceName: 'unsupported',
        radioOn: false,
        state: 'unavailable',
        lanServerUrl,
      };
    }
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'interfaces'], {
        timeout: 5000,
      });
      const nameMatch = /^\s*Name\s*:\s*(.+)$/im.exec(stdout);
      const stateMatch = /^\s*State\s*:\s*(.+)$/im.exec(stdout);
      const ssidMatch = /^\s*SSID\s*:\s*(.+)$/im.exec(stdout);
      const sigMatch = /^\s*Signal\s*:\s*(\d+)%/im.exec(stdout);

      // Multiline match covers Windows formatting:
      // "Radio status : Hardware On\r\n                   Software Off"
      let radioOff =
        /Radio status\s*:[\s\S]*?\bOff\b/i.test(stdout) ||
        /\b(Software|Hardware)\s+Off\b/i.test(stdout) ||
        /powered down|not running/i.test(stdout);

      const rawState = stateMatch?.[1]?.trim().toLowerCase() ?? '';
      const connected = rawState === 'connected' && !radioOff;

      // Some Realtek/Intel drivers omit Radio status when Wi-Fi is toggled off; confirm via WinRT when not connected
      if (!connected && !radioOff) {
        const winRtState = await this.getWinRtWifiRadioState();
        if (winRtState === 'Off') {
          radioOff = true;
        }
      }

      const supported = Boolean(nameMatch) || (await this.getWinRtWifiRadioState()) !== null;
      return {
        supported,
        interfaceName: nameMatch?.[1]?.trim() || 'Wi-Fi',
        radioOn: Boolean(nameMatch) && !radioOff,
        state: radioOff
          ? 'disabled'
          : connected
            ? 'connected'
            : nameMatch
              ? 'disconnected'
              : supported
                ? 'disabled'
                : 'unavailable',
        connectedSsid: connected ? ssidMatch?.[1]?.trim() : undefined,
        signalPct: sigMatch ? Number(sigMatch[1]) : undefined,
        lanServerUrl,
      };
    } catch {
      const winRtState = await this.getWinRtWifiRadioState();
      return {
        supported: winRtState !== null,
        interfaceName: 'Wi-Fi',
        radioOn: winRtState === 'On',
        state: winRtState === 'On' ? 'disconnected' : winRtState === 'Off' ? 'disabled' : 'unavailable',
        lanServerUrl,
      };
    }
  }

  public async ensureWifiEnabled(): Promise<{
    enabled: boolean;
    message: string;
    openedSettings?: boolean;
  }> {
    const status = await this.getWifiStatus(4000);
    if (!status.supported) {
      return {
        enabled: false,
        message: 'No Wi-Fi adapter detected on this device.',
      };
    }
    if (status.radioOn) {
      return { enabled: true, message: `Wi-Fi adapter "${status.interfaceName}" is ON.` };
    }
    try {
      await execFileAsync('netsh', ['interface', 'set', 'interface', status.interfaceName, 'enable'], {
        timeout: 6000,
      });
    } catch {
      // ignore — try WinRT Radio SetStateAsync fallback
    }
    try {
      const psScript =
        'Add-Type -AssemblyName System.Runtime.WindowsRuntime; ' +
        "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]; " +
        'function Await($WinRtTask, $ResultType) { ' +
        '$asTask = $asTaskGeneric.MakeGenericMethod($ResultType); ' +
        '$netTask = $asTask.Invoke($null, @($WinRtTask)); ' +
        '$netTask.Wait(-1) | Out-Null; $netTask.Result }; ' +
        '[Windows.Devices.Radios.Radio, Windows.System, ContentType=WindowsRuntime] | Out-Null; ' +
        '[Windows.Devices.Radios.RadioState, Windows.System, ContentType=WindowsRuntime] | Out-Null; ' +
        '$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]); ' +
        "$wifi = $radios | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1; " +
        "if ($wifi -and $wifi.State -ne 'On') { " +
        "Await ($wifi.SetStateAsync([Windows.Devices.Radios.RadioState]::On)) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null; " +
        'Start-Sleep -Milliseconds 1200 }';
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 9000,
      });
    } catch {
      // ignore if WinRT radio API unavailable
    }

    const after = await this.getWifiStatus(4000);
    if (after.radioOn) {
      return {
        enabled: true,
        message: `Wi-Fi adapter "${after.interfaceName}" enabled.`,
      };
    }

    let openedSettings = false;
    if (this.isWin) {
      try {
        await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Start-Process 'ms-settings:network-wifi'"], {
          timeout: 4000,
        });
        openedSettings = true;
      } catch {
        // ignore settings launch error
      }
    }

    return {
      enabled: false,
      openedSettings,
      message: openedSettings
        ? 'Opened Windows Wi-Fi Settings — turn Wi-Fi ON and tap Scan Devices again.'
        : 'Please turn on your device Wi-Fi and try again.',
    };
  }

  public async scanMotorOpsAps(): Promise<ScannedApDevice[]> {
    if (!this.isWin) return [];
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], {
        timeout: 7000,
      });
      return parseNetshNetworks(stdout);
    } catch {
      const status = await this.getWifiStatus(4000);
      if (!status.radioOn) {
        throw new Error('WIFI_OFF: Device Wi-Fi is turned off.');
      }
      throw new Error('Could not scan Wi-Fi networks right now. Check your Wi-Fi adapter and try again.');
    }
  }

  public async scanRouterNetworks(): Promise<RouterNetworkSummary[]> {
    if (!this.isWin) return [];
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], {
        timeout: 7000,
      });
      return parseRouterNetworks(stdout);
    } catch {
      return [];
    }
  }

  public async resolveMdnsHost(mdnsHost: string): Promise<string | null> {
    if (!mdnsHost) return null;
    try {
      const { address } = await dns.lookup(mdnsHost, { family: 4 });
      return address || null;
    } catch {
      return null;
    }
  }

  public async connectToAp(ssid: string, password?: string): Promise<void> {
    if (!this.isWin) {
      throw new Error('SoftAP switching is supported only on a Windows host.');
    }
    if (!ssid || ssid.length > 32) {
      throw new Error('Invalid Wi-Fi SSID.');
    }
    const xmlPath = path.join(os.tmpdir(), `motorops-ap-${Date.now()}.xml`);
    try {
      fs.writeFileSync(xmlPath, buildWlanProfileXml(ssid, password), 'utf8');
      await execFileAsync('netsh', ['wlan', 'add', 'profile', `filename=${xmlPath}`, 'user=current'], {
        timeout: 6000,
      });
      await execFileAsync('netsh', ['wlan', 'connect', `name=${ssid}`, `ssid=${ssid}`], {
        timeout: 8000,
      });
    } finally {
      fs.rmSync(xmlPath, { force: true });
    }
  }

  public async fetchApInfo(gatewayUrl = DEFAULT_ESP_AP_GATEWAY): Promise<EspApInfoResponse> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const res = await fetch(`${gatewayUrl}/info`, { signal: controller.signal });
        if (res.ok) {
          return (await res.json()) as EspApInfoResponse;
        }
        lastErr = new Error(`Device AP /info returned HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, 900));
    }
    throw new Error(
      `Joined Wi-Fi AP, but could not reach controller at ${gatewayUrl}/info (${
        lastErr instanceof Error ? lastErr.message : 'timeout'
      }).`
    );
  }

  public async sendRouterCredentials(
    payload: {
      ssid: string;
      password: string;
      serverUrl: string;
      systemId?: string;
      houseId?: string;
      scope: 'BLOCK' | 'HOUSE';
      pairingCode: string;
      deviceKey?: string;
    },
    gatewayUrl = DEFAULT_ESP_AP_GATEWAY
  ): Promise<{ ok: boolean; message?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`${gatewayUrl}/provision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Device returned HTTP ${res.status} during router provisioning.`);
      }
      return (await res.json()) as { ok: boolean; message?: string };
    } finally {
      clearTimeout(timer);
    }
  }

  public async reconnectToWifi(ssid: string, removeTempProfile?: string): Promise<void> {
    if (!this.isWin) return;
    if (ssid) {
      await execFileAsync('netsh', ['wlan', 'connect', `name=${ssid}`], {
        timeout: 8000,
      }).catch(() => {});
    }
    if (removeTempProfile) {
      await execFileAsync('netsh', ['wlan', 'delete', 'profile', `name=${removeTempProfile}`], {
        timeout: 4000,
      }).catch(() => {});
    }
  }
}
