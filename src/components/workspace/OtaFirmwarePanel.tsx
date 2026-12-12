import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Cpu,
  GitBranch,
  RefreshCw,
  Rocket,
  RotateCcw,
  Settings2,
  Upload,
} from 'lucide-react';
import { useApp, type CloudOtaJobItem } from '../../app/AppContext';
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

interface OtaFirmwarePanelProps {
  discoveredEsps: DiscoveredEspDevice[];
  espModules: Record<string, ModEspModuleSettings>;
  backendStatus: string;
  sectionNumber?: string;
  onToast: (toast: {
    title: string;
    description: string;
    variant: 'info' | 'success' | 'warning' | 'error';
  }) => void;
}

const DEFAULT_VCS_MANIFEST_URL = 'https://vcs.gsvee.in/sites/motorops/firmware/version.json';

function normalizeVerParts(v?: string): [number, number, number] {
  const clean = (v ?? '').trim().replace(/^v/i, '').split('-')[0] ?? '';
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

function compareSemver(a?: string, b?: string): number {
  const pa = normalizeVerParts(a);
  const pb = normalizeVerParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

function formatSourceLabel(src: RemoteFirmwareSummary['source']): string {
  switch (src) {
    case 'VCS_HTTPS':
      return 'VCS Cloud';
    case 'GITHUB_RELEASE':
      return 'GitHub Release';
    case 'GITHUB_RAW':
      return 'GitHub Raw';
    default:
      return 'Custom HTTPS';
  }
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
  sectionNumber = '03',
  onToast,
}) => {
  const { vcsCloudConnected, otaJobs: cloudOtaJobs, pushVcsRemoteCommand } = useApp();
  const canDeployOta = backendStatus === 'connected' || vcsCloudConnected;

  const devices = useMemo(() => {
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
  const [selectedReleaseKey, setSelectedReleaseKey] = useState<string>('');
  const [repo, setRepo] = useState('kishoreO4/MotorOps');
  const [branch, setBranch] = useState('main');
  const [manifestPath, setManifestPath] = useState('firmware/ota/stage7/version.json');
  const [vcsManifestUrl, setVcsManifestUrl] = useState(DEFAULT_VCS_MANIFEST_URL);
  const [remoteBackendUrl, setRemoteBackendUrl] = useState('');
  const [otaAutoOverride, setOtaAutoOverride] = useState<boolean | null>(null);
  const [manifestUrlOverride, setManifestUrlOverride] = useState<string | null>(null);
  const [showAdvancedSources, setShowAdvancedSources] = useState(false);

  const [vcsRelease, setVcsRelease] = useState<RemoteFirmwareSummary | null>(null);
  const [latestRelease, setLatestRelease] = useState<RemoteFirmwareSummary | null>(null);
  const [githubReleases, setGithubReleases] = useState<RemoteFirmwareSummary[]>([]);
  const [localReleases, setLocalReleases] = useState<OtaReleaseRecord[]>([]);
  const [localJobs, setLocalJobs] = useState<CloudOtaJobItem[]>([]);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  const [binFile, setBinFile] = useState<File | null>(null);
  const [binVersion, setBinVersion] = useState('');
  const [binNotes, setBinNotes] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const activeDevice = devices.find((d) => d.id === selectedDeviceId) ?? devices[0];
  const otaAutoEnabled = otaAutoOverride ?? activeDevice?.otaAutoEnabled ?? false;
  const customManifestUrl =
    manifestUrlOverride ?? activeDevice?.otaManifestUrl ?? DEFAULT_VCS_MANIFEST_URL;

  const fetchVcsManifest = useCallback(async (manifestUrl: string): Promise<RemoteFirmwareSummary | null> => {
    const clean = manifestUrl.trim();
    if (!clean || clean.includes('api.github.com')) return null;
    try {
      const sep = clean.includes('?') ? '&' : '?';
      const res = await fetch(`${clean}${sep}t=${Date.now()}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const raw = (await res.json()) as {
        version?: string;
        binUrl?: string;
        sha256?: string;
        sizeBytes?: number;
        notes?: string;
        publishedAt?: string;
      };
      if (!raw.version || !raw.binUrl) return null;
      return {
        source: clean.includes('vcs.gsvee.in') ? 'VCS_HTTPS' : 'CUSTOM_URL',
        sourceUrl: clean,
        version: String(raw.version).replace(/^v/i, ''),
        binUrl: raw.binUrl,
        sha256: raw.sha256,
        sizeBytes: raw.sizeBytes,
        releaseNotes: raw.notes,
        publishedAt: raw.publishedAt,
      };
    } catch {
      return null;
    }
  }, []);

  const fetchPublicGitHubReleases = useCallback(async (repoSlug: string): Promise<RemoteFirmwareSummary[]> => {
    const cleanRepo = repoSlug
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '');
    if (!cleanRepo.includes('/')) return [];
    const apiUrl = `https://api.github.com/repos/${cleanRepo}/releases?per_page=15`;
    const res = await fetch(apiUrl, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) return [];
    const items: RemoteFirmwareSummary[] = [];
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      if (rec.draft === true || !Array.isArray(rec.assets)) continue;
      const binAsset = (rec.assets as Array<Record<string, unknown>>).find(
        (a) => typeof a.name === 'string' && a.name.endsWith('.bin') && typeof a.browser_download_url === 'string'
      );
      if (!binAsset) continue;
      items.push({
        source: 'GITHUB_RELEASE',
        sourceUrl: apiUrl,
        version: String(rec.tag_name ?? rec.name ?? '0.0.0').replace(/^v/i, ''),
        binUrl: String(binAsset.browser_download_url),
        sizeBytes: typeof binAsset.size === 'number' ? binAsset.size : undefined,
        releaseNotes: typeof rec.body === 'string' ? rec.body : undefined,
        publishedAt: typeof rec.published_at === 'string' ? rec.published_at : undefined,
      });
    }
    return items;
  }, []);

  const loadGitHubReleases = useCallback(
    async (repoSlug?: string): Promise<RemoteFirmwareSummary[]> => {
      const targetRepo = (repoSlug ?? repo).trim() || 'kishoreO4/MotorOps';
      if (backendStatus === 'connected') {
        try {
          const res = await apiRequest<{ ok: boolean; releases: RemoteFirmwareSummary[] }>(
            `/api/ota/github/releases?repo=${encodeURIComponent(targetRepo)}`
          );
          if (Array.isArray(res.releases) && res.releases.length > 0) {
            setGithubReleases(res.releases);
            return res.releases;
          }
        } catch {
          // Fall back to direct GitHub public API below
        }
      }
      try {
        const fallbackList = await fetchPublicGitHubReleases(targetRepo);
        setGithubReleases(fallbackList);
        return fallbackList;
      } catch {
        return [];
      }
    },
    [backendStatus, fetchPublicGitHubReleases, repo]
  );

  const fetchOtaSnapshot = useCallback(async () => {
    const [cfgRes, relRes, jobRes] = await Promise.all([
      apiRequest<{ config: GitHubOtaConfig }>('/api/ota/github/config'),
      apiRequest<{ releases: OtaReleaseRecord[] }>('/api/ota/releases'),
      apiRequest<{ jobs: CloudOtaJobItem[] }>('/api/ota/jobs'),
    ]);
    return { cfgRes, relRes, jobRes };
  }, []);

  const refreshAllSources = useCallback(
    async (overrideUrl?: string, showToastResult = false) => {
      const manifestTarget = (overrideUrl || customManifestUrl || vcsManifestUrl).trim();
      const [liveVcs, ghList] = await Promise.all([
        fetchVcsManifest(manifestTarget),
        loadGitHubReleases(repo),
      ]);

      if (liveVcs) setVcsRelease(liveVcs);

      if (backendStatus === 'connected') {
        try {
          const { cfgRes, relRes, jobRes } = await fetchOtaSnapshot();
          if (cfgRes?.config) {
            setRepo(cfgRes.config.repo || 'kishoreO4/MotorOps');
            setBranch(cfgRes.config.branch || 'main');
            setManifestPath(cfgRes.config.manifestPath || 'firmware/ota/stage7/version.json');
            setVcsManifestUrl(cfgRes.config.vcsManifestUrl || DEFAULT_VCS_MANIFEST_URL);
          }
          setLocalReleases(relRes.releases ?? []);
          setLocalJobs(jobRes.jobs ?? []);
        } catch {
          // Keep cloud telemetry state intact
        }
      }

      const ghLatest = ghList[0] ?? null;
      const newest =
        liveVcs && ghLatest
          ? compareSemver(ghLatest.version, liveVcs.version) > 0
            ? ghLatest
            : liveVcs
          : liveVcs ?? ghLatest;

      setLatestRelease(newest);
      setLastCheckedAt(new Date().toLocaleTimeString());

      if (showToastResult) {
        if (!newest) {
          onToast({
            title: 'Update Check Failed',
            description: 'Could not reach VCS firmware manifest or GitHub Releases.',
            variant: 'error',
          });
          return;
        }
        const curVer = activeDevice?.firmwareVersion;
        if (curVer && compareSemver(newest.version, curVer) <= 0) {
          onToast({
            title: `Up to Date (v${curVer})`,
            description: `Latest release is v${newest.version} (${formatSourceLabel(newest.source)}).`,
            variant: 'success',
          });
        } else {
          onToast({
            title: `Update Available: v${newest.version}`,
            description: `Found newer firmware via ${formatSourceLabel(newest.source)}.`,
            variant: 'info',
          });
        }
      }
    },
    [
      activeDevice?.firmwareVersion,
      backendStatus,
      customManifestUrl,
      fetchOtaSnapshot,
      fetchVcsManifest,
      loadGitHubReleases,
      onToast,
      repo,
      vcsManifestUrl,
    ]
  );

  // Hydrate real OTA state on mount / backend connection change.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      await Promise.resolve();
      if (!cancelled) {
        await refreshAllSources(undefined, false);
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [backendStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const displayedJobs = useMemo(() => {
    const merged = new Map<string, CloudOtaJobItem>();
    for (const j of localJobs) merged.set(j.jobId, j);
    for (const j of cloudOtaJobs) {
      if (!merged.has(j.jobId)) merged.set(j.jobId, j);
    }
    return Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
  }, [cloudOtaJobs, localJobs]);

  const hasActiveJob = displayedJobs.some(
    (j) => j.status === 'QUEUED' || j.status === 'DOWNLOADING' || j.status === 'FLASHING'
  );

  // Auto-poll live job progress while an OTA flash is in flight.
  useEffect(() => {
    if (backendStatus !== 'connected' || !hasActiveJob) return;
    const timer = window.setInterval(() => {
      void apiRequest<{ jobs: CloudOtaJobItem[] }>('/api/ota/jobs')
        .then((res) => setLocalJobs(res.jobs ?? []))
        .catch(() => {});
    }, 2500);
    return () => window.clearInterval(timer);
  }, [backendStatus, hasActiveJob]);

  const combinedReleases = useMemo(() => {
    const byVerAndSrc = new Map<string, RemoteFirmwareSummary>();
    if (vcsRelease) {
      byVerAndSrc.set(`${vcsRelease.version}::${vcsRelease.source}`, vcsRelease);
    }
    for (const r of githubReleases) {
      const k = `${r.version}::${r.source}`;
      if (!byVerAndSrc.has(k)) byVerAndSrc.set(k, r);
    }
    return Array.from(byVerAndSrc.values()).sort((a, b) => {
      const cmp = compareSemver(b.version, a.version);
      if (cmp !== 0) return cmp;
      return a.source === 'VCS_HTTPS' ? -1 : 1;
    });
  }, [githubReleases, vcsRelease]);

  const lastTenReleases = useMemo(() => {
    const uniqueByVersion = new Map<string, RemoteFirmwareSummary>();
    for (const r of combinedReleases) {
      const norm = r.version.replace(/^v/i, '');
      if (!uniqueByVersion.has(norm)) {
        uniqueByVersion.set(norm, r);
      }
      if (uniqueByVersion.size >= 10) break;
    }
    return Array.from(uniqueByVersion.values());
  }, [combinedReleases]);

  const activeSelectedRelease =
    lastTenReleases.find(
      (r) => `${r.source}::${r.version}` === selectedReleaseKey
    ) ??
    lastTenReleases[0] ??
    latestRelease;

  const setOtaAutoEnabled = (val: boolean) => setOtaAutoOverride(val);
  const setCustomManifestUrl = (val: string) => setManifestUrlOverride(val);

  const handleCheckRemote = async () => {
    setBusyKey('check');
    try {
      if (backendStatus === 'connected') {
        await apiRequest('/api/ota/github/config', {
          method: 'POST',
          body: JSON.stringify({
            repo,
            branch,
            manifestPath,
            vcsManifestUrl,
            defaultManifestUrl: customManifestUrl,
          }),
        }).catch(() => {});
        await apiRequest('/api/ota/github/check', {
          method: 'POST',
          timeoutMs: 10000,
          body: JSON.stringify({ manifestUrl: customManifestUrl }),
        }).catch(() => {});
      }
      await refreshAllSources(customManifestUrl, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handlePushConfigToEsp = async (checkNow: boolean, forceAutoEnabled?: boolean) => {
    const devId = activeDevice?.id || selectedDeviceId;
    const nextAutoEnabled =
      typeof forceAutoEnabled === 'boolean' ? forceAutoEnabled : otaAutoEnabled;
    if (typeof forceAutoEnabled === 'boolean') {
      setOtaAutoEnabled(forceAutoEnabled);
    }
    setBusyKey(checkNow ? 'push-check' : 'push-cfg');
    try {
      if (backendStatus !== 'connected') {
        const relayed = await pushVcsRemoteCommand('OTA_CONFIG', activeDevice?.systemId, {
          deviceId: devId,
          otaManifestUrl: customManifestUrl,
          otaAutoEnabled: nextAutoEnabled,
          backendUrl: remoteBackendUrl.trim() || undefined,
          checkNow,
          force: false,
        });
        if (!relayed) throw new Error('Backend offline and VCS Cloud sync unreachable.');
        onToast({
          title: 'OTA Settings Queued',
          description: `${devId} will apply Auto-OTA (${nextAutoEnabled ? 'ON' : 'PAUSED'}) via VCS Cloud.`,
          variant: 'success',
        });
        return;
      }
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
          otaAutoEnabled: nextAutoEnabled,
          backendUrl: remoteBackendUrl.trim() || undefined,
          checkNow,
          force: false,
          systemId: activeDevice?.systemId,
        }),
      });
      onToast({
        title: checkNow ? 'Auto-OTA Enabled & Update Check Queued' : 'OTA Settings Sent to ESP32',
        description: `${devId} will save settings to NVS on its next heartbeat.`,
        variant: 'success',
      });
      await refreshAllSources(undefined, false);
    } catch (err) {
      onToast({
        title: 'Config Push Failed',
        description: err instanceof Error ? err.message : 'Could not update ESP OTA settings.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeployUrl = async (
    targetUrl?: string,
    targetVersion?: string,
    options?: { pauseAutoOta?: boolean; busyId?: string; sha256?: string }
  ) => {
    const devId = activeDevice?.id || selectedDeviceId;
    const url = (targetUrl || latestRelease?.binUrl || customManifestUrl).trim();
    if (!url) return;
    setBusyKey(options?.busyId || 'deploy-url');
    try {
      const pauseAutoOta = Boolean(options?.pauseAutoOta);
      const resolvedVer = targetVersion || latestRelease?.version || 'latest';
      if (backendStatus !== 'connected') {
        const relayed = await pushVcsRemoteCommand('OTA_UPDATE', activeDevice?.systemId, {
          deviceId: devId,
          url,
          manifestUrl: customManifestUrl,
          version: resolvedVer,
          force: true,
          pauseAutoOta,
        });
        if (!relayed) throw new Error('Backend offline and VCS Cloud sync unreachable.');
        if (pauseAutoOta) setOtaAutoEnabled(false);
        onToast({
          title: pauseAutoOta
            ? `Rollback to v${resolvedVer} Queued`
            : `OTA Flash v${resolvedVer} Queued`,
          description: `Sent to ${devId} via VCS Cloud Relay.`,
          variant: 'success',
        });
        return;
      }
      const res = await apiRequest<{ ok: boolean; job: CloudOtaJobItem }>(
        `/api/ota/devices/${encodeURIComponent(devId)}/deploy-url`,
        {
          method: 'POST',
          body: JSON.stringify({
            url,
            manifestUrl: customManifestUrl,
            version: resolvedVer,
            sha256: options?.sha256 ?? (targetVersion ? undefined : latestRelease?.sha256),
            force: true,
            pauseAutoOta,
            systemId: activeDevice?.systemId,
          }),
        }
      );
      if (pauseAutoOta) setOtaAutoEnabled(false);
      onToast({
        title: pauseAutoOta
          ? `Rollback Job ${res.job.jobId} Queued (v${res.job.targetVersion})`
          : `OTA Update Queued (v${res.job.targetVersion})`,
        description: pauseAutoOta
          ? `${devId} will flash v${res.job.targetVersion} and pause automatic updates.`
          : `${devId} will download and flash v${res.job.targetVersion} over Wi-Fi.`,
        variant: 'success',
      });
      await refreshAllSources(undefined, false);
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
    if (backendStatus !== 'connected') {
      onToast({
        title: 'Local Backend Required',
        description: 'Connect to http://localhost:4000 to flash a local .bin file, or install directly from VCS Cloud / GitHub above.',
        variant: 'warning',
      });
      return;
    }
    if (!binFile) {
      onToast({
        title: 'Select a .bin File',
        description: 'Choose a compiled ESP32 .bin binary first.',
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
          version: binVersion.trim() || activeDevice?.firmwareVersion || '1.0.0',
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
        description: `${binFile.name} uploaded and queued for ${devId}.`,
        variant: 'success',
      });
      setBinFile(null);
      setBinVersion('');
      setBinNotes('');
      await refreshAllSources(undefined, false);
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

  const currentFw = activeDevice?.firmwareVersion?.trim();
  const hasNewerRemote =
    Boolean(latestRelease) &&
    (!currentFw || compareSemver(latestRelease!.version, currentFw) > 0);
  const otaBusyOnEsp =
    Boolean(activeDevice?.otaStatus) &&
    activeDevice?.otaStatus?.toUpperCase() !== 'IDLE';

  return (
    <div className="space-y-3.5">
      {/* Live Device OTA Status & One-Click Update */}
      <section className="overflow-hidden rounded-xl border border-[#84B971] bg-white p-4 shadow-[0_6px_18px_rgba(22,59,14,0.08)]">
        <div className="gsv-admin-section-head -mx-4 -mt-4 mb-3.5 flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#A3E635]/40 bg-white/15 text-[#BEF264] shadow-inner">
              <CloudDownload className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#A3E635] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[#122B0B]">
                  {sectionNumber}
                </span>
                <h2 className="gsv-admin-heading">Firmware &amp; Remote OTA Console</h2>
              </div>
              {lastCheckedAt ? (
                <p className="mt-0.5 text-[11px] text-[#D8EFCB]">
                  Last release check: {lastCheckedAt}
                </p>
              ) : (
                <p className="mt-0.5 text-[11px] text-[#D8EFCB]">
                  Stage 7 remote OTA manifest checks, .bin flashing, and release version control.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone={
                backendStatus === 'connected'
                  ? 'green'
                  : vcsCloudConnected
                    ? 'orange'
                    : 'red'
              }
              dot
            >
              {backendStatus === 'connected'
                ? 'Local + Cloud Active'
                : vcsCloudConnected
                  ? 'VCS Cloud Relay'
                  : 'Offline'}
            </Badge>
            <Button
              size="sm"
              variant="primary"
              disabled={busyKey !== null}
              onClick={() => void handleCheckRemote()}
              className="!border-[#BEF264] !bg-[#A3E635] !bg-none font-semibold !text-[#122B0B] hover:!bg-[#BEF264]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyKey === 'check' ? 'animate-spin' : ''}`} />
              {busyKey === 'check' ? 'Checking…' : 'Check for Updates'}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-2.5">
            <div>
              <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Select ESP32 Device
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={activeDevice?.id ?? selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value);
                  setOtaAutoOverride(null);
                  setManifestUrlOverride(null);
                }}
              >
                {devices.length === 0 ? (
                  <option value="STAGE7-ESP32-01">STAGE7-ESP32-01 (No live devices seen)</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}{d.wifiSsid ? ` · ${d.wifiSsid}` : ''}
                    </option>
                  ))
                )}
              </Select>
            </div>

            <div>
              <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#55625C]">
                Firmware Version to Deploy (Last 10 Releases)
              </label>
              <Select
                size="sm"
                wrapperClassName="mt-1 w-full"
                value={
                  activeSelectedRelease
                    ? `${activeSelectedRelease.source}::${activeSelectedRelease.version}`
                    : '__current__'
                }
                onChange={(e) => setSelectedReleaseKey(e.target.value)}
              >
                {lastTenReleases.length === 0 ? (
                  <option value="__current__">
                    {currentFw ? `v${currentFw} (Current on ESP)` : 'No online releases loaded yet'}
                  </option>
                ) : (
                  lastTenReleases.map((rel, idx) => {
                    const norm = rel.version.replace(/^v/i, '');
                    const isInstalled =
                      Boolean(currentFw) && currentFw!.replace(/^v/i, '') === norm;
                    const tags = [
                      idx === 0 ? 'Latest' : null,
                      isInstalled ? 'Installed on ESP' : null,
                      formatSourceLabel(rel.source),
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <option key={`${rel.source}::${rel.version}`} value={`${rel.source}::${rel.version}`}>
                        v{norm} — {tags}
                      </option>
                    );
                  })
                )}
              </Select>
            </div>
          </div>

          <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[#1E2B30]">
                <Cpu className="h-3.5 w-3.5 text-[#4E9B2A]" />
                {activeDevice?.id ?? selectedDeviceId}
              </span>
              <div className="flex items-center gap-1.5">
                <Badge tone={currentFw ? 'green' : 'neutral'}>
                  {currentFw ? `Running v${currentFw}` : 'Version Unknown'}
                </Badge>
                <Badge tone={otaBusyOnEsp ? 'orange' : 'neutral'}>
                  {activeDevice?.otaStatus || 'IDLE'}
                </Badge>
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#55625C]">
              <span>Wi-Fi: {activeDevice?.wifiSsid || '—'}</span>
              <span>IP: {activeDevice?.ipAddress || '—'}</span>
              <span>
                Auto-OTA (Boot + 3m):{' '}
                <strong
                  className={
                    activeDevice?.otaAutoEnabled === true
                      ? 'text-[#2D6E15]'
                      : activeDevice?.otaAutoEnabled === false
                        ? 'text-[#C82820]'
                        : 'text-[#55625C]'
                  }
                >
                  {activeDevice?.otaAutoEnabled === true
                    ? 'ON'
                    : activeDevice?.otaAutoEnabled === false
                      ? 'PAUSED'
                      : 'Unknown'}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Version Comparison & Selected Release Action Strip */}
        {activeSelectedRelease && (
          <div
            className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs ${
              hasNewerRemote
                ? 'border-[#E6C99E] bg-[#FDF6EB]'
                : 'border-[#C8DFBD] bg-[#F4FAF1]'
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-[#1E2B30]">
                  {currentFw && compareSemver(activeSelectedRelease.version, currentFw) > 0
                    ? `Update Ready: v${activeSelectedRelease.version}`
                    : currentFw && compareSemver(activeSelectedRelease.version, currentFw) < 0
                      ? `Rollback Target: v${activeSelectedRelease.version}`
                      : `Selected Release: v${activeSelectedRelease.version} (Current)`}
                </span>
                <Badge
                  tone={
                    currentFw && compareSemver(activeSelectedRelease.version, currentFw) > 0
                      ? 'orange'
                      : 'green'
                  }
                >
                  {formatSourceLabel(activeSelectedRelease.source)}
                </Badge>
                {activeSelectedRelease.sizeBytes ? (
                  <span className="font-mono text-[11px] text-[#55625C]">
                    {Math.round(activeSelectedRelease.sizeBytes / 1024)} KB
                  </span>
                ) : null}
              </div>
              {activeSelectedRelease.releaseNotes && (
                <p className="mt-0.5 text-[11px] text-[#55625C]">
                  {activeSelectedRelease.releaseNotes}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {currentFw && compareSemver(activeSelectedRelease.version, currentFw) < 0 ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyKey !== null || !canDeployOta}
                  onClick={() =>
                    void handleDeployUrl(activeSelectedRelease.binUrl, activeSelectedRelease.version, {
                      pauseAutoOta: true,
                      sha256: activeSelectedRelease.sha256,
                    })
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {busyKey === 'deploy-url'
                    ? 'Queuing…'
                    : `Rollback to v${activeSelectedRelease.version}`}
                </Button>
              ) : !currentFw || compareSemver(activeSelectedRelease.version, currentFw) > 0 ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey !== null || !canDeployOta}
                  onClick={() =>
                    void handleDeployUrl(activeSelectedRelease.binUrl, activeSelectedRelease.version, {
                      sha256: activeSelectedRelease.sha256,
                    })
                  }
                >
                  <Rocket className="h-3.5 w-3.5" />
                  {busyKey === 'deploy-url'
                    ? 'Queuing…'
                    : `Install v${activeSelectedRelease.version}`}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyKey !== null || !canDeployOta}
                  onClick={() =>
                    void handleDeployUrl(activeSelectedRelease.binUrl, activeSelectedRelease.version, {
                      sha256: activeSelectedRelease.sha256,
                    })
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Re-Flash v{activeSelectedRelease.version}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Auto-Update Policy Row (Synced with Real ESP NVS State) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] px-3 py-2 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-[#26343A]">
            <input
              type="checkbox"
              checked={otaAutoEnabled}
              onChange={(e) => setOtaAutoEnabled(e.target.checked)}
              className="accent-[#4E9B2A]"
            />
            <span>
              Auto-check manifest on ESP reboot &amp; every 3 minutes (updates automatically when newer)
            </span>
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null || !canDeployOta}
            onClick={() => void handlePushConfigToEsp(true)}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {busyKey === 'push-check' ? 'Saving…' : 'Apply Auto-OTA Setting'}
          </Button>
        </div>
      </section>

      {/* Unified Available Releases & Rollback */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-[#2D6E15]" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
              Last 10 Firmware Releases &amp; Rollback ({lastTenReleases.length})
            </h3>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={busyKey !== null}
            onClick={() => void handleCheckRemote()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyKey === 'check' ? 'animate-spin' : ''}`} />
            Reload Releases
          </Button>
        </div>

        {lastTenReleases.length === 0 ? (
          <div className="rounded border border-dashed border-[#DCE5DA] bg-[#FAFBF9] p-3 text-center text-xs text-[#74817B]">
            No published releases loaded from VCS Cloud or GitHub yet.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2EE] rounded border border-[#E3E9E4] text-xs">
            {lastTenReleases.map((rel, idx) => {
              const isInstalled =
                Boolean(currentFw) &&
                currentFw!.replace(/^v/i, '') === rel.version.replace(/^v/i, '');
              const isDowngrade =
                Boolean(currentFw) && compareSemver(rel.version, currentFw) < 0;
              const releaseBusyId = `deploy-${rel.source}-${rel.version}`;
              return (
                <div
                  key={`${rel.source}-${rel.version}-${rel.binUrl}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-[#1E2B30]">v{rel.version}</span>
                      <Badge tone={rel.source === 'VCS_HTTPS' ? 'green' : 'neutral'}>
                        {formatSourceLabel(rel.source)}
                      </Badge>
                      {idx === 0 && <Badge tone="green">Latest</Badge>}
                      {isInstalled && <Badge tone="green">Installed on ESP</Badge>}
                      {rel.sizeBytes ? (
                        <span className="font-mono text-[11px] text-[#74817B]">
                          {Math.round(rel.sizeBytes / 1024)} KB
                        </span>
                      ) : null}
                      {rel.sha256 ? (
                        <span className="font-mono text-[10.5px] text-[#74817B]" title={rel.sha256}>
                          sha256:{rel.sha256.slice(0, 8)}
                        </span>
                      ) : null}
                      {rel.publishedAt && (
                        <span className="text-[11px] text-[#74817B]">
                          · {new Date(rel.publishedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    {rel.releaseNotes && (
                      <p className="mt-0.5 truncate text-[11px] text-[#55625C]">
                        {rel.releaseNotes}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant={isDowngrade ? 'secondary' : idx === 0 && !isInstalled ? 'primary' : 'secondary'}
                    disabled={busyKey !== null || !canDeployOta}
                    onClick={() =>
                      void handleDeployUrl(rel.binUrl, rel.version, {
                        pauseAutoOta: isDowngrade,
                        busyId: releaseBusyId,
                        sha256: rel.sha256,
                      })
                    }
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {busyKey === releaseBusyId
                      ? 'Queuing…'
                      : isDowngrade
                        ? `Rollback to v${rel.version}`
                        : isInstalled
                          ? `Re-Flash v${rel.version}`
                          : `Install v${rel.version}`}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live OTA Job Progress & History */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
            OTA Deployment History ({displayedJobs.length})
          </h3>
          {hasActiveJob && (
            <span className="text-[11px] font-medium text-[#D1602D]">
              Live update in progress…
            </span>
          )}
        </div>
        {displayedJobs.length === 0 ? (
          <div className="rounded border border-dashed border-[#DCE5DA] bg-[#FAFBF9] p-4 text-center text-xs text-[#74817B]">
            No OTA deployments recorded yet. Trigger an install or rollback above to track real 0–100% progress.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2EE] rounded border border-[#E3E9E4] text-xs">
            {displayedJobs.slice(0, 10).map((job) => (
              <div key={job.jobId} className="space-y-1.5 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-[#1E2B30]">{job.jobId}</span>{' '}
                    <span className="text-[#55625C]">→ {job.deviceId}</span>{' '}
                    <span className="font-mono text-[#2D6E15]">v{job.targetVersion}</span>
                    <span className="ml-2 text-[10.5px] text-[#74817B]">
                      {new Date(job.updatedAt).toLocaleTimeString()}
                    </span>
                    {job.errorMessage && (
                      <div className="text-[11px] text-[#A82019]">{job.errorMessage}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#26343A]">
                      {job.progressPct}%
                    </span>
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
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EEF2EE]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      job.status === 'FAILED'
                        ? 'bg-[#C82820]'
                        : job.status === 'VERIFIED'
                          ? 'bg-[#4E9B2A]'
                          : 'bg-[#D1602D]'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, job.progressPct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Direct Local .bin Upload */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#2D6E15]" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E2B30]">
              Upload Compiled .bin &amp; Flash Over Wi-Fi
            </h3>
          </div>
          {backendStatus === 'connected' ? (
            <span className="text-[11px] text-[#74817B]">
              Local repository: {localReleases.length} uploaded .bin builds
            </span>
          ) : (
            <Badge tone="neutral">Requires Local PC Backend (localhost:4000)</Badge>
          )}
        </div>

        <form onSubmit={(e) => void handleUploadAndDeployBin(e)} className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#55625C]">
              Compiled ESP32 .bin
            </label>
            <input
              type="file"
              accept=".bin"
              disabled={backendStatus !== 'connected'}
              onChange={(e) => setBinFile(e.target.files?.[0] ?? null)}
              className="mt-1 block w-full text-xs text-[#26343A] disabled:opacity-50 file:mr-2 file:rounded file:border file:border-[#DCE3DD] file:bg-[#FAFBF9] file:px-2.5 file:py-1 file:text-xs file:font-semibold"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-[10.5px] font-medium text-[#55625C]">New Version Tag</label>
            <input
              type="text"
              required
              disabled={backendStatus !== 'connected'}
              value={binVersion}
              onChange={(e) => setBinVersion(e.target.value)}
              placeholder="e.g. 1.1.9"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] disabled:opacity-50"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#55625C]">Release Notes</label>
            <input
              type="text"
              disabled={backendStatus !== 'connected'}
              value={binNotes}
              onChange={(e) => setBinNotes(e.target.value)}
              placeholder="Optional build summary"
              className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A] disabled:opacity-50"
            />
          </div>
          <div className="flex items-end sm:col-span-1">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              className="w-full"
              disabled={busyKey !== null || backendStatus !== 'connected'}
            >
              <Upload className="h-3.5 w-3.5" />
              {busyKey === 'upload-bin' ? 'Flashing…' : 'Flash .bin'}
            </Button>
          </div>
        </form>
      </section>

      {/* Collapsible Advanced Source & NVS Configuration */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white">
        <button
          type="button"
          onClick={() => setShowAdvancedSources((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-[#1E2B30] hover:bg-[#FAFBF9]"
        >
          <span className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[#2D6E15]" />
            Advanced OTA Manifest &amp; Repository Settings
          </span>
          {showAdvancedSources ? (
            <ChevronDown className="h-4 w-4 text-[#55625C]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#55625C]" />
          )}
        </button>

        {showAdvancedSources && (
          <div className="space-y-3 border-t border-[#E6ECE5] p-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  GitHub Repo (owner/repo)
                </label>
                <input
                  type="text"
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-medium text-[#55625C]">Branch</label>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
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
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Active ESP Manifest URL (saved to NVS)
                </label>
                <input
                  type="url"
                  value={customManifestUrl}
                  onChange={(e) => setCustomManifestUrl(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Direct LAN / Public Telemetry URL Override (optional)
                </label>
                <input
                  type="url"
                  value={remoteBackendUrl}
                  onChange={(e) => setRemoteBackendUrl(e.target.value)}
                  placeholder="Leave blank to use default backend + VCS relay"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey !== null}
                onClick={() => setCustomManifestUrl(vcsManifestUrl)}
              >
                Use VCS Cloud Mirror
              </Button>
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
                <GitBranch className="h-3.5 w-3.5" />
                Use GitHub Releases API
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
                variant="primary"
                disabled={busyKey !== null || !canDeployOta}
                onClick={() => void handlePushConfigToEsp(false)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {busyKey === 'push-cfg' ? 'Saving…' : 'Save Source Config to ESP NVS'}
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
