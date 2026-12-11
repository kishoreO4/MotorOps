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
  savedProfile?: boolean;
}

export interface EspApInfoResponse {
  brand?: string;
  deviceId: string;
  pairingCode: string;
  boardType?: string;
  macAddress?: string;
  mdnsHost?: string;
  firmwareVersion?: string;
  apSsid?: string;
  protocol?: 'motorops' | 'varma_v4';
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
  scanRouterNetworksFast?: () => Promise<RouterNetworkSummary[]>;
  resolveMdnsHost?: (mdnsHost: string) => Promise<string | null>;
  connectToAp(ssid: string, password?: string, authentication?: string): Promise<void>;
  fetchApInfo(gatewayUrl?: string, attempts?: number): Promise<EspApInfoResponse>;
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

function buildWlanProfileXml(
  ssid: string,
  password?: string,
  authentication?: string,
  forceWpa2 = false
): string {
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

  const useWpa3 = !forceWpa2 && /wpa3/i.test(authentication ?? '');
  const authType = useWpa3 ? 'WPA3SAE' : 'WPA2PSK';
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
        <authentication>${authType}</authentication>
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

function buildScannedApEntry(
  raw: {
    ssid: string;
    signalPct: number;
    authentication: string;
    channel?: number;
    bssid?: string;
  },
  filterByPrefix: boolean
): ScannedApDevice | null {
  const ssid = raw.ssid.trim();
  if (!ssid) return null;
  const isAssignedPrefix = ssid.toLowerCase().startsWith(MOTOROPS_AP_PREFIX.toLowerCase());
  if (filterByPrefix && !isAssignedPrefix) return null;

  const rawSuffix = isAssignedPrefix
    ? ssid.slice(MOTOROPS_AP_PREFIX.length).replace(/^[-_\s]+/, '')
    : ssid.replace(/[^A-Za-z0-9]/g, '').slice(-4);
  const suffix = rawSuffix.trim().toUpperCase() || 'NODE';
  return {
    ssid,
    pairingCode: `GSV-${suffix}`,
    signalPct: raw.signalPct,
    authentication: raw.authentication || 'Open',
    channel: raw.channel,
    bssid: raw.bssid,
  };
}

function finalizeScannedAps(list: ScannedApDevice[]): ScannedApDevice[] {
  const bySsid = new Map<string, ScannedApDevice>();
  for (const ap of list) {
    const prev = bySsid.get(ap.ssid);
    if (!prev || ap.signalPct > prev.signalPct) {
      bySsid.set(ap.ssid, ap);
    }
  }
  return Array.from(bySsid.values()).sort((a, b) => b.signalPct - a.signalPct);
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
    const entry = buildScannedApEntry(
      {
        ssid: cur.ssid,
        signalPct: cur.signalPct ?? 0,
        authentication: cur.authentication ?? 'Open',
        channel: cur.channel,
        bssid: cur.bssid,
      },
      filterByPrefix
    );
    if (entry) found.push(entry);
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

  return finalizeScannedAps(found);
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

  public async getWifiStatus(
    serverPort: number,
    skipWinRtFallback = false
  ): Promise<WifiInterfaceStatus> {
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
      if (!skipWinRtFallback && !connected && !radioOff && !/associating|authenticating/i.test(rawState)) {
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

  private async scanLiveWinRtNetworks(): Promise<
    Array<{
      ssid: string;
      bssid?: string;
      signalPct: number;
      authentication: string;
      channel?: number;
    }> | null
  > {
    if (!this.isWin) return null;
    try {
      const psScript =
        'Add-Type -AssemblyName System.Runtime.WindowsRuntime; ' +
        "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]; " +
        "$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]; " +
        'function AwaitOp($t, $r) { $m = $asTaskGeneric.MakeGenericMethod($r); $nt = $m.Invoke($null, @($t)); $nt.Wait(-1) | Out-Null; $nt.Result }; ' +
        'function AwaitAct($t) { $nt = $asTaskAction.Invoke($null, @($t)); $nt.Wait(-1) | Out-Null }; ' +
        '[Windows.Devices.WiFi.WiFiAdapter, Windows.Devices.WiFi, ContentType=WindowsRuntime] | Out-Null; ' +
        '$adapters = AwaitOp ([Windows.Devices.WiFi.WiFiAdapter]::FindAllAdaptersAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.WiFi.WiFiAdapter]]); ' +
        '$a = $adapters | Select-Object -First 1; ' +
        'if ($a) { ' +
        'AwaitAct ($a.ScanAsync()); ' +
        'Start-Sleep -Milliseconds 4500; ' +
        '$a.NetworkReport.AvailableNetworks | ForEach-Object { [pscustomobject]@{ ssid=$_.Ssid; bssid=$_.Bssid; rssi=$_.NetworkRssiInDecibelMilliwatts; freqKhz=$_.ChannelCenterFrequencyInKilohertz; auth=$_.SecuritySettings.NetworkAuthenticationType.ToString() } } | ConvertTo-Json -Compress }';
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 18000,
      });
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsedRaw = JSON.parse(trimmed) as
        | Array<{ ssid?: string; bssid?: string; rssi?: number; freqKhz?: number; auth?: string }>
        | { ssid?: string; bssid?: string; rssi?: number; freqKhz?: number; auth?: string };
      const items = Array.isArray(parsedRaw) ? parsedRaw : [parsedRaw];
      return items
        .filter((item) => Boolean(item?.ssid && item.ssid.trim()))
        .map((item) => {
          const rssi = typeof item.rssi === 'number' ? item.rssi : -80;
          const signalPct = Math.min(100, Math.max(0, Math.round(2 * (rssi + 100))));
          const khz = typeof item.freqKhz === 'number' ? item.freqKhz : 0;
          let channel: number | undefined;
          if (khz === 2484000) channel = 14;
          else if (khz >= 2412000 && khz <= 2472000) channel = Math.round((khz - 2407000) / 5000);
          else if (khz >= 5000000 && khz <= 5900000) channel = Math.round((khz - 5000000) / 5000);

          const rawAuth = (item.auth ?? '').toLowerCase();
          const authentication =
            rawAuth === 'open80211' || rawAuth === 'open' || rawAuth === 'none'
              ? 'Open'
              : rawAuth.includes('wpa3')
                ? 'WPA3-Personal'
                : 'WPA2-Personal';

          return {
            ssid: item.ssid!.trim(),
            bssid: item.bssid,
            signalPct,
            authentication,
            channel,
          };
        });
    } catch {
      return null;
    }
  }

  private async getSavedProfiles(): Promise<Set<string>> {
    if (!this.isWin) return new Set();
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'profiles'], {
        timeout: 4000,
      });
      const out = new Set<string>();
      for (const line of stdout.split(/\r?\n/)) {
        const match = /^\s*(?:All|Current)\s+User\s+Profile\s*:\s*(.+)$/i.exec(line);
        if (match?.[1]?.trim()) {
          out.add(match[1].trim());
        }
      }
      return out;
    } catch {
      return new Set();
    }
  }

  public async scanMotorOpsAps(): Promise<ScannedApDevice[]> {
    if (!this.isWin) return [];
    const savedProfiles = await this.getSavedProfiles();
    const withSavedFlag = (list: ScannedApDevice[]) =>
      list.map((ap) => ({ ...ap, savedProfile: savedProfiles.has(ap.ssid.trim()) }));

    const liveList = await this.scanLiveWinRtNetworks();
    if (liveList !== null) {
      if (liveList.length === 0) {
        const status = await this.getWifiStatus(4000);
        if (!status.radioOn) {
          throw new Error('WIFI_OFF: Device Wi-Fi is turned off.');
        }
      }
      const mapped = liveList
        .map((raw) => buildScannedApEntry(raw, FILTER_BY_DEVICE_PREFIX_ONLY))
        .filter((x): x is ScannedApDevice => x !== null);

      // Union with netsh BSS cache populated during the single active scan so every visible SSID appears
      let netshExtra: ScannedApDevice[] = [];
      try {
        const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], {
          timeout: 5000,
        });
        netshExtra = parseNetshNetworks(stdout);
      } catch {
        // ignore if netsh cache query fails when WinRT already returned networks
      }
      return withSavedFlag(finalizeScannedAps([...mapped, ...netshExtra]));
    }

    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], {
        timeout: 7000,
      });
      return withSavedFlag(parseNetshNetworks(stdout));
    } catch {
      const status = await this.getWifiStatus(4000);
      if (!status.radioOn) {
        throw new Error('WIFI_OFF: Device Wi-Fi is turned off.');
      }
      throw new Error('Could not scan Wi-Fi networks right now. Check your Wi-Fi adapter and try again.');
    }
  }

  public async scanRouterNetworksFast(): Promise<RouterNetworkSummary[]> {
    if (!this.isWin) return [];
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], {
        timeout: 4000,
      });
      return parseRouterNetworks(stdout);
    } catch {
      return [];
    }
  }

  public async scanRouterNetworks(): Promise<RouterNetworkSummary[]> {
    if (!this.isWin) return [];
    const liveList = await this.scanLiveWinRtNetworks();
    if (liveList !== null) {
      const bySsid = new Map<string, RouterNetworkSummary>();
      for (const raw of liveList) {
        if (raw.ssid.toLowerCase().startsWith(MOTOROPS_AP_PREFIX.toLowerCase())) continue;
        const prev = bySsid.get(raw.ssid);
        if (!prev || raw.signalPct > prev.signalPct) {
          bySsid.set(raw.ssid, {
            ssid: raw.ssid,
            signalPct: raw.signalPct,
            authentication: raw.authentication,
          });
        }
      }
      return Array.from(bySsid.values()).sort((a, b) => b.signalPct - a.signalPct);
    }

    return this.scanRouterNetworksFast();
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

  private async getWifiGatewayIp(): Promise<string | null> {
    if (!this.isWin) return null;
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          "Get-NetIPConfiguration | Where-Object { $_.InterfaceAlias -match 'Wi-?Fi|WLAN' -and $_.IPv4DefaultGateway } | Select-Object -First 1 -ExpandProperty IPv4DefaultGateway | Select-Object -ExpandProperty NextHop",
        ],
        { timeout: 3500 }
      );
      const ip = stdout.trim();
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip) && !ip.startsWith('169.254.')) {
        return ip;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async waitForWifiGateway(maxWaitMs = 3000): Promise<string | null> {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const gw = await this.getWifiGatewayIp();
      if (gw) return gw;
      await new Promise((r) => setTimeout(r, 450));
    }
    return null;
  }

  public async connectToAp(ssid: string, password?: string, authentication?: string): Promise<void> {
    if (!this.isWin) {
      throw new Error('SoftAP switching is supported only on a Windows host.');
    }
    if (!ssid || ssid.length > 32) {
      throw new Error('Invalid Wi-Fi SSID.');
    }

    const cur = await this.getWifiStatus(4000);
    if (cur.connectedSsid === ssid) {
      return;
    }

    const savedProfiles = await this.getSavedProfiles();
    const hasSavedProfile = savedProfiles.has(ssid);
    const xmlPath = path.join(os.tmpdir(), `motorops-ap-${Date.now()}.xml`);
    const tryAddProfile = async (forceWpa2: boolean): Promise<boolean> => {
      fs.writeFileSync(xmlPath, buildWlanProfileXml(ssid, password, authentication, forceWpa2), 'utf8');
      for (const scope of ['user=all', 'user=current'] as const) {
        try {
          await execFileAsync('netsh', ['wlan', 'add', 'profile', `filename=${xmlPath}`, scope], {
            timeout: 6000,
          });
          return true;
        } catch {
          // try next scope or WPA2 fallback
        }
      }
      return false;
    };

    try {
      // If a password was supplied (including overriding a stale saved profile) or no profile exists, write/update it
      if (!hasSavedProfile || password) {
        const shouldWriteProfile = Boolean(password) || /open/i.test(authentication ?? '') || !hasSavedProfile;
        if (shouldWriteProfile) {
          if (hasSavedProfile && password) {
            await execFileAsync('netsh', ['wlan', 'delete', 'profile', `name=${ssid}`], {
              timeout: 4000,
            }).catch(() => {});
          }
          let added = await tryAddProfile(false);
          if (!added && /wpa3/i.test(authentication ?? '')) {
            added = await tryAddProfile(true);
          }
          if (!added && !hasSavedProfile) {
            throw new Error(`Could not save Wi-Fi profile for "${ssid}".`);
          }
        }
      }

      await execFileAsync('netsh', ['wlan', 'connect', `name=${ssid}`, `ssid=${ssid}`], {
        timeout: 8000,
      });

      // Wait briefly for Windows WLAN interface to confirm association + DHCP gateway
      for (let i = 0; i < 18; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const st = await this.getWifiStatus(4000, true);
        if (st.connectedSsid === ssid) {
          await this.waitForWifiGateway(2500);
          return;
        }
      }
      throw new Error(`Could not connect to "${ssid}". Check the Wi-Fi password and signal, then try again.`);
    } finally {
      fs.rmSync(xmlPath, { force: true });
    }
  }

  public async fetchApInfo(gatewayUrl?: string, attempts = 5): Promise<EspApInfoResponse> {
    const candidates: string[] = [];
    if (gatewayUrl) {
      candidates.push(gatewayUrl.replace(/\/+$/, ''));
    } else {
      const detectedGw = await this.getWifiGatewayIp();
      if (detectedGw) {
        candidates.push(`http://${detectedGw}`);
      }
      if (!candidates.includes(DEFAULT_ESP_AP_GATEWAY)) {
        candidates.push(DEFAULT_ESP_AP_GATEWAY);
      }
    }

    let lastErr: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      for (const baseUrl of candidates) {
        // 1. Try MotorOps native /info
        {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 1100);
          try {
            const res = await fetch(`${baseUrl}/info`, { signal: controller.signal });
            if (res.ok) {
              const data = (await res.json()) as EspApInfoResponse;
              const cleanMac =
                data.macAddress && !/^0{2}([:-]0{2}){5}$/i.test(data.macAddress.trim())
                  ? data.macAddress.trim().toUpperCase()
                  : undefined;
              return { ...data, macAddress: cleanMac, protocol: 'motorops' };
            }
            lastErr = new Error(`Device AP /info returned HTTP ${res.status}`);
          } catch (err) {
            lastErr = err;
          } finally {
            clearTimeout(timer);
          }
        }

        // 2. Fallback to esp32_firmware_v4 GET /api/device endpoint
        {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 1100);
          try {
            const devRes = await fetch(`${baseUrl}/api/device`, { signal: controller.signal });
            if (devRes.ok) {
              const dev = (await devRes.json()) as {
                device_id?: string;
                device_name?: string;
                mac_address?: string;
                firmware_version?: string;
                wifi_ssid?: string;
              };
              const rawMac = (dev.mac_address ?? '').trim().toUpperCase();
              const cleanMac = rawMac && !/^0{2}([:-]0{2}){5}$/i.test(rawMac) ? rawMac : undefined;
              const macHex = (cleanMac ?? '').replace(/[^A-Fa-f0-9]/g, '');
              const suffix = macHex.length >= 4 ? macHex.slice(-4) : 'VARM';
              return {
                brand: dev.device_name || 'V-VARMA Controller',
                deviceId: dev.device_id || `CTRL-${suffix}`,
                pairingCode: `GSV-${suffix}`,
                macAddress: cleanMac,
                mdnsHost: 'vvarma-rfid.local',
                firmwareVersion: dev.firmware_version,
                apSsid: dev.wifi_ssid || undefined,
                protocol: 'varma_v4',
              };
            }
          } catch (err) {
            lastErr = err;
          } finally {
            clearTimeout(timer);
          }
        }
      }

      if (attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 550));
      }
    }
    throw new Error(
      `Joined Wi-Fi AP, but no controller firmware responded at ${candidates.join(' or ')} (${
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
    // 1. Try standard MotorOps /provision endpoint first
    let fallbackToSaveNet = false;
    {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${gatewayUrl}/provision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (res.ok) {
          return (await res.json()) as { ok: boolean; message?: string };
        }
        if (res.status === 404 || res.status === 405 || res.status === 501) {
          fallbackToSaveNet = true;
        } else {
          throw new Error(`Device returned HTTP ${res.status} during router provisioning.`);
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (!fallbackToSaveNet) {
      throw new Error('Could not send router settings to controller.');
    }

    // 2. esp32_firmware_v4 path: POST /save_net -> save NVS/SD router credentials,
    //    then POST /reboot?force=1 -> reset controller so it connects to router & displays SSID on LCD.
    {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const saveRes = await fetch(`${gatewayUrl}/save_net`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ssid: payload.ssid,
            pass: payload.password,
            password: payload.password,
          }),
          signal: controller.signal,
        });
        if (!saveRes.ok) {
          throw new Error(`Controller /save_net returned HTTP ${saveRes.status}.`);
        }
      } finally {
        clearTimeout(timer);
      }
    }

    // Brief pause after /save_net so NVS + SD writes flush cleanly before reboot command
    await new Promise((r) => setTimeout(r, 400));

    let rebootOk = false;
    for (const method of ['POST', 'GET'] as const) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const rebootRes = await fetch(`${gatewayUrl}/reboot?force=1`, {
          method,
          signal: controller.signal,
        });
        if (rebootRes.ok) {
          rebootOk = true;
          break;
        }
      } catch {
        // try GET fallback if POST failed
      } finally {
        clearTimeout(timer);
      }
    }

    if (!rebootOk) {
      throw new Error('Saved Wi-Fi settings, but controller reboot command failed.');
    }

    // Give controller a moment to flush HTTP response & display SOFTWARE RESTART before laptop leaves AP
    await new Promise((r) => setTimeout(r, 600));
    return {
      ok: true,
      message: 'Router saved and controller rebooting to connect to your router.',
    };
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
