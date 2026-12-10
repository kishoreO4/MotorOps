import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveBoardProfile, type SupportedBoardId } from '../hardware/boardProfiles.js';

export interface OtaReleaseRecord {
  releaseId: string;
  boardType: SupportedBoardId;
  version: string;
  filename: string;
  sha256: string;
  sizeBytes: number;
  releaseNotes?: string;
  createdBy: string;
  createdAt: string;
  storedPath: string;
}

export interface RemoteFirmwareSummary {
  source: 'GITHUB_RELEASE' | 'GITHUB_RAW' | 'VCS_HTTPS' | 'CUSTOM_URL';
  sourceUrl: string;
  version: string;
  binUrl: string;
  sha256?: string;
  sizeBytes?: number;
  releaseNotes?: string;
  publishedAt?: string;
}

export interface GitHubOtaConfig {
  repo: string;
  branch: string;
  manifestPath: string;
  vcsManifestUrl: string;
  defaultManifestUrl: string;
  autoCheckIntervalSec: number;
  lastCheckedAt?: string;
  lastRemoteRelease?: RemoteFirmwareSummary | null;
}

export interface OtaJobRecord {
  jobId: string;
  deviceId: string;
  releaseId: string;
  boardType: SupportedBoardId;
  targetVersion: string;
  sha256: string;
  downloadPath: string;
  downloadUrl?: string;
  deliveryMode: 'NATIVE_WIRELESS_OTA' | 'EXTERNAL_WIFI_BRIDGE' | 'GITHUB_HTTPS_OTA';
  status: 'QUEUED' | 'DOWNLOADING' | 'FLASHING' | 'VERIFIED' | 'FAILED';
  progressPct: number;
  errorMessage?: string;
  updatedAt: string;
}

const DEFAULT_GITHUB_OTA_CONFIG: GitHubOtaConfig = {
  repo: 'kishoreO4/MotorOps',
  branch: 'main',
  manifestPath: 'firmware/ota/stage7/version.json',
  vcsManifestUrl: 'https://vcs.gsvee.in/sites/motorops/firmware/version.json',
  defaultManifestUrl: 'https://vcs.gsvee.in/sites/motorops/firmware/version.json',
  autoCheckIntervalSec: 180,
  lastRemoteRelease: null,
};

export class OtaService {
  private readonly storageDir: string;
  private releases: OtaReleaseRecord[] = [];
  private jobs: OtaJobRecord[] = [];
  private githubConfig: GitHubOtaConfig = { ...DEFAULT_GITHUB_OTA_CONFIG };

  constructor(storageDir = path.resolve(process.cwd(), 'data', 'ota_releases')) {
    this.storageDir = storageDir;
    fs.mkdirSync(this.storageDir, { recursive: true });
    this.loadMeta();
  }

  private metaPath(): string {
    return path.join(this.storageDir, 'ota_registry.json');
  }

  private loadMeta(): void {
    try {
      if (fs.existsSync(this.metaPath())) {
        const parsed = JSON.parse(fs.readFileSync(this.metaPath(), 'utf8')) as {
          releases?: OtaReleaseRecord[];
          jobs?: OtaJobRecord[];
          githubConfig?: Partial<GitHubOtaConfig>;
        };
        this.releases = Array.isArray(parsed.releases) ? parsed.releases : [];
        this.jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
        if (parsed.githubConfig) {
          this.githubConfig = { ...DEFAULT_GITHUB_OTA_CONFIG, ...parsed.githubConfig };
        }
      }
    } catch {
      this.releases = [];
      this.jobs = [];
    }
  }

  private saveMeta(): void {
    fs.mkdirSync(this.storageDir, { recursive: true });
    fs.writeFileSync(
      this.metaPath(),
      JSON.stringify(
        { releases: this.releases, jobs: this.jobs, githubConfig: this.githubConfig },
        null,
        2
      ),
      'utf8'
    );
  }

  public getGitHubConfig(): GitHubOtaConfig {
    return { ...this.githubConfig };
  }

  public updateGitHubConfig(patch: Partial<GitHubOtaConfig>): GitHubOtaConfig {
    this.githubConfig = {
      ...this.githubConfig,
      ...(patch.repo !== undefined ? { repo: patch.repo.trim() } : {}),
      ...(patch.branch !== undefined ? { branch: patch.branch.trim() || 'main' } : {}),
      ...(patch.manifestPath !== undefined
        ? { manifestPath: patch.manifestPath.trim() || 'firmware/ota/stage7/version.json' }
        : {}),
      ...(patch.vcsManifestUrl !== undefined ? { vcsManifestUrl: patch.vcsManifestUrl.trim() } : {}),
      ...(patch.defaultManifestUrl !== undefined
        ? { defaultManifestUrl: patch.defaultManifestUrl.trim() }
        : {}),
      ...(typeof patch.autoCheckIntervalSec === 'number'
        ? { autoCheckIntervalSec: Math.max(30, Math.min(86400, Math.round(patch.autoCheckIntervalSec))) }
        : {}),
    };
    this.saveMeta();
    return this.getGitHubConfig();
  }

  private parseGitHubReleaseSummary(
    data: Record<string, unknown>,
    source: RemoteFirmwareSummary['source'],
    sourceUrl: string
  ): RemoteFirmwareSummary | null {
    if (!Array.isArray(data.assets)) return null;
    const binAsset = (data.assets as Array<Record<string, unknown>>).find(
      (a) => typeof a.name === 'string' && a.name.endsWith('.bin') && typeof a.browser_download_url === 'string'
    );
    if (!binAsset) return null;
    const rawTag = String(data.tag_name ?? data.name ?? '0.0.0').replace(/^v/i, '');
    return {
      source,
      sourceUrl,
      version: rawTag,
      binUrl: String(binAsset.browser_download_url),
      sizeBytes: typeof binAsset.size === 'number' ? binAsset.size : undefined,
      releaseNotes: typeof data.body === 'string' ? data.body : undefined,
      publishedAt: typeof data.published_at === 'string' ? data.published_at : undefined,
    };
  }

  public async listGitHubReleases(repoOverride?: string): Promise<RemoteFirmwareSummary[]> {
    const repo = (repoOverride ?? this.githubConfig.repo)
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '');
    if (!repo.includes('/')) {
      throw new Error('GitHub repository must be formatted as owner/repo.');
    }
    const url = `https://api.github.com/repos/${repo}/releases?per_page=15`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MotorOps-Backend-OTA/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) {
      throw new Error(`GitHub Releases API returned HTTP ${res.status}`);
    }
    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) {
      return [];
    }
    const releases: RemoteFirmwareSummary[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (rec.draft === true) continue;
      const summary = this.parseGitHubReleaseSummary(rec, 'GITHUB_RELEASE', url);
      if (summary) {
        releases.push(summary);
      }
    }
    return releases;
  }

  public async checkRemoteManifest(customUrl?: string): Promise<RemoteFirmwareSummary> {
    const cleanCustom = customUrl?.trim();
    const candidates: Array<{ source: RemoteFirmwareSummary['source']; url: string }> = [];
    if (cleanCustom) {
      candidates.push({ source: 'CUSTOM_URL', url: cleanCustom });
    } else {
      const repo = this.githubConfig.repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '');
      const branch = this.githubConfig.branch.trim() || 'main';
      const manifestPath = this.githubConfig.manifestPath.trim().replace(/^\/+/, '');
      if (repo.includes('/')) {
        candidates.push({
          source: 'GITHUB_RELEASE',
          url: `https://api.github.com/repos/${repo}/releases/latest`,
        });
        if (manifestPath) {
          candidates.push({
            source: 'GITHUB_RAW',
            url: `https://raw.githubusercontent.com/${repo}/${branch}/${manifestPath}`,
          });
        }
      }
      if (this.githubConfig.vcsManifestUrl.trim()) {
        candidates.push({
          source: 'VCS_HTTPS',
          url: this.githubConfig.vcsManifestUrl.trim(),
        });
      }
    }

    const errors: string[] = [];
    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate.url, {
          headers: {
            'User-Agent': 'MotorOps-Backend-OTA/1.0',
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(6500),
        });
        if (!res.ok) {
          errors.push(`${candidate.source} (${candidate.url}) -> HTTP ${res.status}`);
          continue;
        }
        const data = (await res.json()) as Record<string, unknown>;
        if (Array.isArray(data.assets)) {
          const summary = this.parseGitHubReleaseSummary(data, candidate.source, candidate.url);
          if (!summary) {
            errors.push(`${candidate.source} release has no .bin asset`);
            continue;
          }
          this.githubConfig.lastCheckedAt = new Date().toISOString();
          this.githubConfig.lastRemoteRelease = summary;
          this.saveMeta();
          return summary;
        }

        const version = String(data.version ?? '').replace(/^v/i, '').trim();
        const binUrl = String(data.binUrl ?? data.bin_url ?? data.downloadUrl ?? data.url ?? '').trim();
        if (!version || !binUrl) {
          errors.push(`${candidate.source} manifest missing version or binUrl`);
          continue;
        }
        const summary: RemoteFirmwareSummary = {
          source: candidate.source,
          sourceUrl: candidate.url,
          version,
          binUrl,
          sha256: typeof data.sha256 === 'string' ? data.sha256 : undefined,
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : undefined,
          releaseNotes:
            typeof data.notes === 'string'
              ? data.notes
              : typeof data.releaseNotes === 'string'
                ? data.releaseNotes
                : undefined,
          publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
        };
        this.githubConfig.lastCheckedAt = new Date().toISOString();
        this.githubConfig.lastRemoteRelease = summary;
        this.saveMeta();
        return summary;
      } catch (err) {
        errors.push(`${candidate.source}: ${err instanceof Error ? err.message : 'Network error'}`);
      }
    }

    throw new Error(
      errors.length > 0
        ? `No reachable OTA release found (${errors.join('; ')})`
        : 'No OTA sources configured.'
    );
  }

  public registerRelease(params: {
    boardType: string;
    version: string;
    filename: string;
    binaryBuffer: Buffer;
    createdBy: string;
    releaseNotes?: string;
  }): OtaReleaseRecord {
    if (!params.binaryBuffer || params.binaryBuffer.length === 0) {
      throw new Error('Firmware binary payload cannot be empty.');
    }
    const profile = resolveBoardProfile(params.boardType);
    const sha256 = crypto.createHash('sha256').update(params.binaryBuffer).digest('hex');
    const releaseId = `OTA-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const safeName = path.basename(params.filename || `${profile.boardId.toLowerCase()}.bin`);
    const storedPath = path.join(this.storageDir, `${releaseId}_${safeName}`);
    fs.writeFileSync(storedPath, params.binaryBuffer);

    const record: OtaReleaseRecord = {
      releaseId,
      boardType: profile.boardId,
      version: params.version.trim(),
      filename: safeName,
      sha256,
      sizeBytes: params.binaryBuffer.length,
      releaseNotes: params.releaseNotes,
      createdBy: params.createdBy,
      createdAt: new Date().toISOString(),
      storedPath,
    };
    this.releases.unshift(record);
    this.saveMeta();
    return record;
  }

  public listReleases(boardType?: string): OtaReleaseRecord[] {
    if (!boardType) return this.releases;
    const target = resolveBoardProfile(boardType).boardId;
    return this.releases.filter((r) => r.boardType === target);
  }

  public getRelease(releaseId: string): OtaReleaseRecord | undefined {
    return this.releases.find((r) => r.releaseId === releaseId);
  }

  public deployRelease(params: {
    deviceId: string;
    deviceBoardType: string;
    releaseId: string;
    useExternalBridge?: boolean;
  }): OtaJobRecord {
    const release = this.getRelease(params.releaseId);
    if (!release) {
      throw new Error(`OTA release '${params.releaseId}' not found.`);
    }
    const profile = resolveBoardProfile(params.deviceBoardType);
    if (profile.boardId !== release.boardType) {
      throw new Error(`Board mismatch: device is ${profile.boardId} but release targets ${release.boardType}.`);
    }
    if (!profile.nativeOtaSupported && !params.useExternalBridge) {
      throw new Error(
        `Board ${profile.boardId} does not support native wireless OTA. ` +
          `Use USB Serial flashing or attach ${profile.recommendedExternalBridge ?? 'ESP-01 bridge'} with useExternalBridge=true.`
      );
    }

    const job: OtaJobRecord = {
      jobId: `JOB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      deviceId: params.deviceId,
      releaseId: release.releaseId,
      boardType: profile.boardId,
      targetVersion: release.version,
      sha256: release.sha256,
      downloadPath: `/api/ota/download/${release.releaseId}`,
      deliveryMode: profile.nativeOtaSupported ? 'NATIVE_WIRELESS_OTA' : 'EXTERNAL_WIFI_BRIDGE',
      status: 'QUEUED',
      progressPct: 0,
      updatedAt: new Date().toISOString(),
    };
    this.jobs.unshift(job);
    this.jobs = this.jobs.slice(0, 200);
    this.saveMeta();
    return job;
  }

  public deployRemoteUrlRelease(params: {
    deviceId: string;
    deviceBoardType?: string;
    url: string;
    targetVersion?: string;
    sha256?: string;
  }): OtaJobRecord {
    const profile = resolveBoardProfile(params.deviceBoardType ?? 'ESP32');
    const cleanUrl = params.url.trim();
    if (!cleanUrl) {
      throw new Error('Remote firmware or manifest URL is required.');
    }
    const job: OtaJobRecord = {
      jobId: `JOB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      deviceId: params.deviceId,
      releaseId: 'REMOTE-GITHUB-OTA',
      boardType: profile.boardId,
      targetVersion: (params.targetVersion || 'latest').replace(/^v/i, ''),
      sha256: params.sha256 ?? '',
      downloadPath: cleanUrl,
      downloadUrl: cleanUrl,
      deliveryMode: 'GITHUB_HTTPS_OTA',
      status: 'QUEUED',
      progressPct: 0,
      updatedAt: new Date().toISOString(),
    };
    this.jobs.unshift(job);
    this.jobs = this.jobs.slice(0, 200);
    this.saveMeta();
    return job;
  }

  public updateProgress(params: {
    deviceId: string;
    jobId: string;
    status: OtaJobRecord['status'];
    progressPct: number;
    errorMessage?: string;
  }): OtaJobRecord {
    const idx = this.jobs.findIndex(
      (j) => j.jobId === params.jobId && j.deviceId.toUpperCase() === params.deviceId.toUpperCase()
    );
    if (idx < 0) {
      throw new Error(`OTA job '${params.jobId}' not found for device '${params.deviceId}'.`);
    }
    const updated: OtaJobRecord = {
      ...this.jobs[idx],
      status: params.status,
      progressPct: Math.max(0, Math.min(100, Math.round(params.progressPct))),
      errorMessage: params.errorMessage,
      updatedAt: new Date().toISOString(),
    };
    this.jobs[idx] = updated;
    this.saveMeta();
    return updated;
  }

  public listJobs(deviceId?: string): OtaJobRecord[] {
    if (!deviceId) return this.jobs;
    return this.jobs.filter((j) => j.deviceId.toUpperCase() === deviceId.toUpperCase());
  }
}
