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

export interface OtaJobRecord {
  jobId: string;
  deviceId: string;
  releaseId: string;
  boardType: SupportedBoardId;
  targetVersion: string;
  sha256: string;
  downloadPath: string;
  deliveryMode: 'NATIVE_WIRELESS_OTA' | 'EXTERNAL_WIFI_BRIDGE';
  status: 'QUEUED' | 'DOWNLOADING' | 'FLASHING' | 'VERIFIED' | 'FAILED';
  progressPct: number;
  errorMessage?: string;
  updatedAt: string;
}

export class OtaService {
  private readonly storageDir: string;
  private releases: OtaReleaseRecord[] = [];
  private jobs: OtaJobRecord[] = [];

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
        };
        this.releases = Array.isArray(parsed.releases) ? parsed.releases : [];
        this.jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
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
      JSON.stringify({ releases: this.releases, jobs: this.jobs }, null, 2),
      'utf8'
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
