import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Cpu,
  GitBranch,
  Globe,
  RefreshCw,
  Rocket,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type { DiscoveredEspDevice, ModEspModuleSettings } from '../../types/domain';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';

interface RemoteFirmwareSummary {
  source: 'GITHUB_RELEASE' | 'GITHUB_RAW' | 'VCS_HTTPS' | 'CUSTOM_URL';
  sourceUrl: string;
  version: string;
  binUrl: string;
  sha256?: string;
  sizeBytes?: number;
  releaseNotes?: string;
  publishedAt?: string;
}

interface GitHubOtaConfig {
  repo: string;
  branch: string;
  manifestPath: string;
  vcsManifestUrl: string;
  defaultManifestUrl: string;
  autoCheckIntervalSec: number;
  lastCheckedAt?: string;
  lastRemoteRelease?: RemoteFirmwareSummary | null;
}

interface OtaReleaseRecord {
  releaseId: string;
  boardType: string;
  version: string;
  filename: string;
  sha256: string;
  sizeBytes: number;
  releaseNotes?: string;
  createdAt: string;
}

interface OtaJobRecord {
  jobId: string;
  deviceId: string;
  releaseId: string;
  boardType: string;
  targetVersion: string;
  downloadPath: string;
  downloadUrl?: string;
  deliveryMode: string;
  status: 'QUEUED' | 'DOWNLOADING' | 'FLASHING' | 'VERIFIED' | 'FAILED';
  progressPct: number;
  errorMessage?: string;
  updatedAt: string;
}

interface OtaFirmwarePanelProps {
  discoveredEsps: DiscoveredEspDevice[];
  espModules: Record<string, ModEspModuleSettings>;
  backendStatus: string;
  onToast: (toast: {
    title: string;
    description: string;
    variant: 'info' | 'success' | 'warning' | 'error';
  }) => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read firmware .bin file.'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const OtaFirmwarePanel: React.FC<OtaFirmwarePanelProps> = ({
  discoveredEsps,
  espModules,
  backendStatus,
  onToast,
}) => {
  const devices = React.useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        label: string;
        boardType: string;
        firmwareVersion?: string;
        ipAddress?: string;
        wifiSsid?: string;
        otaManifestUrl?: string;
        otaAutoEnabled?: boolean;
        otaStatus?: string;
        systemId?: string;
      }
    >();
    for (const d of discoveredEsps) {
      map.set(d.deviceId.toUpperCase(), {
        id: d.deviceId,
        label: `${d.deviceId} (${d.pairingCode})`,
        boardType: d.boardType ?? 'ESP32',
        firmwareVersion: d.firmwareVersion,
        ipAddress: d.ipAddress,
        wifiSsid: d.wifiSsid,
        otaManifestUrl: d.otaManifestUrl,
        otaAutoEnabled: d.otaAutoEnabled,
        otaStatus: d.otaStatus,
        systemId: d.pairedSystemId,
      });
    }
    for (const m of Object.values(espModules)) {
      const key = m.moduleId.toUpperCase();
      if (!map.has(key)) {
        map.set(key, {
          id: m.moduleId,
          label: `${m.name} (${m.moduleId})`,
          boardType: m.boardType,
          ipAddress: m.ipAddress,
          systemId: m.systemId,
        });
      }
    }
    return Array.from(map.values());
  }, [discoveredEsps, espModules]);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('STAGE7-ESP32-01');
  const [repo, setRepo] = useState('kishoreO4/MotorOps');
  const [branch, setBranch] = useState('main');
  const [manifestPath, setManifestPath] = useState('firmware/ota/stage7/version.json');
  const [vcsManifestUrl, setVcsManifestUrl] = useState(
    'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
  );
  const [customManifestUrl, setCustomManifestUrl] = useState(
    'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
  );
  const [remoteBackendUrl, setRemoteBackendUrl] = useState('');
  const [otaAutoEnabled, setOtaAutoEnabled] = useState(true);
  const [latestRelease, setLatestRelease] = useState<RemoteFirmwareSummary | null>(null);
  const [releases, setReleases] = useState<OtaReleaseRecord[]>([]);
  const [jobs, setJobs] = useState<OtaJobRecord[]>([]);
  const [binFile, setBinFile] = useState<File | null>(null);
  const [binVersion, setBinVersion] = useState('7.1.1');
  const [binNotes, setBinNotes] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const activeDevice = devices.find((d) => d.id === selectedDeviceId) ?? devices[0];

  const fetchOtaSnapshot = useCallback(async () => {
    const [cfgRes, relRes, jobRes] = await Promise.all([
      apiRequest<{ config: GitHubOtaConfig }>('/api/ota/github/config'),
      apiRequest<{ releases: OtaReleaseRecord[] }>('/api/ota/releases'),
      apiRequest<{ jobs: OtaJobRecord[] }>('/api/ota/jobs'),
    ]);
    return { cfgRes, relRes, jobRes };
  }, []);

  const loadOtaData = useCallback(async () => {
    if (backendStatus !== 'connected') return;
    try {
      const { cfgRes, relRes, jobRes } = await fetchOtaSnapshot();
      if (cfgRes?.config) {
        setRepo(cfgRes.config.repo || 'kishoreO4/MotorOps');
        setBranch(cfgRes.config.branch || 'main');
        setManifestPath(cfgRes.config.manifestPath || 'firmware/ota/stage7/version.json');
        setVcsManifestUrl(
          cfgRes.config.vcsManifestUrl || 'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
        );
        setCustomManifestUrl(
          cfgRes.config.defaultManifestUrl ||
            cfgRes.config.vcsManifestUrl ||
            'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
        );
        if (cfgRes.config.lastRemoteRelease) {
          setLatestRelease(cfgRes.config.lastRemoteRelease);
        }
      }
      setReleases(relRes.releases ?? []);
      setJobs(jobRes.jobs ?? []);
    } catch {
      // ignore if offline or unauthenticated
    }
  }, [backendStatus, fetchOtaSnapshot]);

  useEffect(() => {
    if (backendStatus !== 'connected') return;
    let cancelled = false;
    void fetchOtaSnapshot()
      .then(({ cfgRes, relRes, jobRes }) => {
        if (cancelled) return;
        if (cfgRes?.config) {
          setRepo(cfgRes.config.repo || 'kishoreO4/MotorOps');
          setBranch(cfgRes.config.branch || 'main');
          setManifestPath(cfgRes.config.manifestPath || 'firmware/ota/stage7/version.json');
          setVcsManifestUrl(
            cfgRes.config.vcsManifestUrl ||
              'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
          );
          setCustomManifestUrl(
            cfgRes.config.defaultManifestUrl ||
              cfgRes.config.vcsManifestUrl ||
              'https://vcs.gsvee.in/sites/motorops/firmware/version.json'
          );
          if (cfgRes.config.lastRemoteRelease) {
            setLatestRelease(cfgRes.config.lastRemoteRelease);
          }
        }
        setReleases(relRes.releases ?? []);
        setJobs(jobRes.jobs ?? []);
      })
      .catch(() => {
        // ignore if offline or unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [backendStatus, fetchOtaSnapshot]);

  const handleCheckRemote = async (overrideUrl?: string) => {
    setBusyKey('check');
    try {
      await apiRequest('/api/ota/github/config', {
        method: 'POST',
        body: JSON.stringify({
          repo,
          branch,
          manifestPath,
          vcsManifestUrl,
          defaultManifestUrl: customManifestUrl,
        }),
      });
      const res = await apiRequest<{ ok: boolean; release: RemoteFirmwareSummary }>(
        '/api/ota/github/check',
        {
          method: 'POST',
          timeoutMs: 10000,
          body: JSON.stringify(overrideUrl ? { manifestUrl: overrideUrl } : {}),
        }
      );
      setLatestRelease(res.release);
      onToast({
        title: `Online Firmware v${res.release.version}`,
        description: `Found via ${res.release.source}: ${res.release.binUrl}`,
        variant: 'success',
      });
    } catch (err) {
      onToast({
        title: 'OTA Manifest Check Failed',
        description: err instanceof Error ? err.message : 'Unable to reach GitHub/Cloud manifest.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePushConfigToEsp = async (checkNow: boolean) => {
    const devId = activeDevice?.id || selectedDeviceId;
    setBusyKey(checkNow ? 'push-check' : 'push-cfg');
    try {
      await apiRequest('/api/ota/github/config', {
        method: 'POST',
        body: JSON.stringify({
          repo,
          branch,
          manifestPath,
          vcsManifestUrl,
          defaultManifestUrl: customManifestUrl,
        }),
      });
      await apiRequest(`/api/ota/devices/${encodeURIComponent(devId)}/config`, {
        method: 'POST',
        body: JSON.stringify({
          otaManifestUrl: customManifestUrl,
          otaAutoEnabled,
          backendUrl: remoteBackendUrl.trim() || undefined,
          checkNow,
          force: false,
          systemId: activeDevice?.systemId,
        }),
      });
      onToast({
        title: checkNow ? 'OTA Config Pushed & Check Queued' : 'OTA Config Pushed to ESP',
        description: `ESP32 ${devId} will save NVS settings on its next 1s heartbeat.`,
        variant: 'success',
      });
      await loadOtaData();
    } catch (err) {
      onToast({
        title: 'Config Push Failed',
        description: err instanceof Error ? err.message : 'Could not queue OTA_CONFIG.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeployUrl = async (targetUrl?: string, targetVersion?: string) => {
    const devId = activeDevice?.id || selectedDeviceId;
    const url = (targetUrl || latestRelease?.binUrl || customManifestUrl).trim();
    if (!url) return;
    setBusyKey('deploy-url');
    try {
      const res = await apiRequest<{ ok: boolean; job: OtaJobRecord }>(
        `/api/ota/devices/${encodeURIComponent(devId)}/deploy-url`,
        {
          method: 'POST',
          body: JSON.stringify({
            url,
            manifestUrl: customManifestUrl,
            version: targetVersion || latestRelease?.version || 'latest',
            sha256: latestRelease?.sha256,
            force: true,
            systemId: activeDevice?.systemId,
          }),
        }
      );
      onToast({
        title: `OTA Job ${res.job.jobId} Queued`,
        description: `ESP32 ${devId} will download and flash v${res.job.targetVersion} over Wi-Fi.`,
        variant: 'success',
      });
      await loadOtaData();
    } catch (err) {
      onToast({
        title: 'OTA Deploy Failed',
        description: err instanceof Error ? err.message : 'Failed to queue remote OTA update.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUploadAndDeployBin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!binFile) {
      onToast({
        title: 'Select a .bin file',
        description: 'Choose an ESP32 compiled firmware .bin file first.',
        variant: 'warning',
      });
      return;
    }
    const devId = activeDevice?.id || selectedDeviceId;
    setBusyKey('upload-bin');
    try {
      const binaryBase64 = await fileToBase64(binFile);
      const regRes = await apiRequest<{ release: OtaReleaseRecord }>('/api/ota/releases', {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({
          boardType: activeDevice?.boardType ?? 'ESP32',
          version: binVersion.trim() || '7.1.1',
          filename: binFile.name,
          binaryBase64,
          releaseNotes: binNotes.trim() || undefined,
        }),
      });
      await apiRequest(`/api/ota/devices/${encodeURIComponent(devId)}/deploy`, {
        method: 'POST',
        body: JSON.stringify({
          releaseId: regRes.release.releaseId,
          boardType: activeDevice?.boardType ?? 'ESP32',
        }),
      });
      onToast({
        title: `Firmware v${regRes.release.version} Queued`,
        description: `${binFile.name} uploaded and queued for Wi-Fi flashing on ${devId}.`,
        variant: 'success',
      });
      setBinFile(null);
      await loadOtaData();
    } catch (err) {
      onToast({
        title: 'Upload / Deploy Failed',
        description: err instanceof Error ? err.message : 'Could not upload .bin release.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Live ESP OTA Status & Target Selector */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <CloudDownload className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">GitHub &amp; Remote Cross-Building OTA Firmware Updates</h2>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={backendStatus === 'connected' ? 'green' : 'orange'} dot>
              {backendStatus === 'connected' ? 'Backend Connected' : 'Backend Offline'}
            </Badge>
            <Button size="sm" variant="secondary" onClick={() => void loadOtaData()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>

        <p className="mb-3 text-xs text-[#55625C]">
          When your ESP32 stays powered on Wi-Fi in another building, it checks your{' '}
          <strong>GitHub Releases / Cloud Manifest</strong> every 3 minutes over HTTPS and flashes new{' '}
          <span className="font-mono">.bin</span> updates automatically without USB.
        </p>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
              Target ESP Controller
            </label>
            <Select
              size="sm"
              wrapperClassName="mt-1 w-full"
              value={activeDevice?.id ?? selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
            >
              {devices.length === 0 ? (
                <option value="STAGE7-ESP32-01">STAGE7-ESP32-01 (Default Stage 7)</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label} · FW {d.firmwareVersion ?? 'unknown'}
                  </option>
                ))
              )}
            </Select>
          </div>

          <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[#1E2B30]">
                <Cpu className="h-3.5 w-3.5 text-[#4E9B2A]" />
                {activeDevice?.id ?? selectedDeviceId}
              </span>
              <Badge tone="green">FW v{activeDevice?.firmwareVersion ?? '7.1.0'}</Badge>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#55625C]">
              <span>Wi-Fi: {activeDevice?.wifiSsid || '—'}</span>
              <span>IP: {activeDevice?.ipAddress || '—'}</span>
              <span>OTA: {activeDevice?.otaStatus || 'IDLE'}</span>
              <span>Auto-GitHub: {activeDevice?.otaAutoEnabled === false ? 'OFF' : 'ON (3m)'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* GitHub Repository & Cloud Manifest Config */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[#2D6E15]" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
              GitHub Release &amp; HTTPS Manifest Source
            </h3>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#26343A]">
            <input
              type="checkbox"
              checked={otaAutoEnabled}
              onChange={(e) => setOtaAutoEnabled(e.target.checked)}
              className="accent-[#4E9B2A]"
            />
            ESP Auto-Checks Every 3 Minutes
          </label>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div>
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              GitHub Repo (owner/repo)
            </label>
            <input
              type="text"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="kishoreO4/MotorOps"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-medium text-[#55625C]">Branch</label>
            <input
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              Repo Manifest Path
            </label>
            <input
              type="text"
              value={manifestPath}
              onChange={(e) => setManifestPath(e.target.value)}
              placeholder="firmware/ota/stage7/version.json"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              Active ESP Manifest / GitHub URL (saved to ESP NVS)
            </label>
            <input
              type="url"
              value={customManifestUrl}
              onChange={(e) => setCustomManifestUrl(e.target.value)}
              placeholder="https://raw.githubusercontent.com/.../version.json or GitHub API latest"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              Optional Cross-Building Backend URL Override (saved to ESP NVS)
            </label>
            <input
              type="url"
              value={remoteBackendUrl}
              onChange={(e) => setRemoteBackendUrl(e.target.value)}
              placeholder="https://your-public-backend.example.com/api/hardware/telemetry"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() =>
              setCustomManifestUrl(
                `https://api.github.com/repos/${repo.trim()}/releases/latest`
              )
            }
          >
            Use GitHub Releases URL
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() =>
              setCustomManifestUrl(
                `https://raw.githubusercontent.com/${repo.trim()}/${branch.trim() || 'main'}/${manifestPath.trim().replace(/^\/+/, '')}`
              )
            }
          >
            Use GitHub Raw Manifest
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() => setCustomManifestUrl(vcsManifestUrl)}
          >
            Use VCS HTTPS Mirror
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#E6ECE5] pt-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() => void handleCheckRemote()}
          >
            <Globe className="h-3.5 w-3.5" />
            {busyKey === 'check' ? 'Checking GitHub/VCS…' : 'Check Latest Online Release'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() => void handlePushConfigToEsp(false)}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {busyKey === 'push-cfg' ? 'Queuing…' : 'Save & Push URL to ESP'}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busyKey !== null}
            onClick={() => void handleDeployUrl()}
          >
            <Rocket className="h-3.5 w-3.5" />
            {busyKey === 'deploy-url' ? 'Queuing OTA…' : 'Deploy GitHub / Cloud OTA Now'}
          </Button>
        </div>

        {latestRelease && (
          <div className="rounded-md border border-[#C8DFBD] bg-[#F4FAF1] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#1E2B30]">
                Latest Online Release: v{latestRelease.version} ({latestRelease.source})
              </span>
              <span className="font-mono text-[11px] text-[#55625C]">
                {latestRelease.sizeBytes
                  ? `${Math.round(latestRelease.sizeBytes / 1024)} KB`
                  : ''}
              </span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-[#2D6E15]">
              {latestRelease.binUrl}
            </div>
            {latestRelease.releaseNotes && (
              <p className="mt-1 text-[11px] text-[#55625C]">{latestRelease.releaseNotes}</p>
            )}
          </div>
        )}
      </section>

      {/* Direct Local .bin Upload */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#2D6E15]" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
              Upload Compiled .bin &amp; Flash Over Wi-Fi
            </h3>
          </div>
          <span className="text-[11px] text-[#74817B]">
            Stored locally on backend ({releases.length} releases)
          </span>
        </div>

        <form onSubmit={(e) => void handleUploadAndDeployBin(e)} className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              Compiled ESP32 .bin
            </label>
            <input
              type="file"
              accept=".bin"
              onChange={(e) => setBinFile(e.target.files?.[0] ?? null)}
              className="mt-1 block w-full text-xs text-[#26343A] file:mr-2 file:rounded file:border file:border-[#DCE3DD] file:bg-[#FAFBF9] file:px-2.5 file:py-1 file:text-xs file:font-semibold"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-[10.5px] font-medium text-[#55625C]">Version</label>
            <input
              type="text"
              required
              value={binVersion}
              onChange={(e) => setBinVersion(e.target.value)}
              placeholder="7.1.1"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#55625C]">Release Notes</label>
            <input
              type="text"
              value={binNotes}
              onChange={(e) => setBinNotes(e.target.value)}
              placeholder="Fix sensor calibration / WLC"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A]"
            />
          </div>
          <div className="flex items-end sm:col-span-1">
            <Button type="submit" size="sm" variant="primary" className="w-full" disabled={busyKey !== null}>
              <Upload className="h-3.5 w-3.5" />
              {busyKey === 'upload-bin' ? 'Flashing…' : 'Flash OTA'}
            </Button>
          </div>
        </form>
      </section>

      {/* OTA Job History */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
          OTA Deployment History ({jobs.length})
        </h3>
        {jobs.length === 0 ? (
          <div className="rounded border border-dashed border-[#DCE5DA] bg-[#FAFBF9] p-4 text-center text-xs text-[#74817B]">
            No remote OTA jobs triggered yet. Push a firmware update above to see live progress.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2EE] rounded border border-[#E3E9E4] text-xs">
            {jobs.slice(0, 10).map((job) => (
              <div key={job.jobId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div>
                  <span className="font-mono font-bold text-[#1E2B30]">{job.jobId}</span>{' '}
                  <span className="text-[#55625C]">→ {job.deviceId}</span>{' '}
                  <span className="font-mono text-[#2D6E15]">v{job.targetVersion}</span>
                  {job.errorMessage && (
                    <div className="text-[11px] text-[#A82019]">{job.errorMessage}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#74817B]">{job.progressPct}%</span>
                  <Badge
                    tone={
                      job.status === 'VERIFIED'
                        ? 'green'
                        : job.status === 'FAILED'
                          ? 'red'
                          : 'orange'
                    }
                  >
                    {job.status}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
