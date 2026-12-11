const SERVER_OVERRIDE_KEY = 'motorops_server_url_override';
const AUTH_TOKEN_KEY = 'motorops_gsv_auth_token';
const LOCAL_BACKEND_CANDIDATE = 'http://localhost:4000';

let detectedLocalBackendBase: string | null = null;
let localBackendProbePromise: Promise<string | null> | null = null;

function hasSavedOrEnvApiBase(): boolean {
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim()) return true;
  try {
    const saved = window.localStorage.getItem(SERVER_OVERRIDE_KEY);
    if (saved && saved.trim()) return true;
  } catch {
    // ignore storage errors
  }
  return false;
}

async function probeLocalBackend(): Promise<string | null> {
  if (detectedLocalBackendBase) return detectedLocalBackendBase;
  if (localBackendProbePromise) return localBackendProbePromise;

  localBackendProbePromise = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${LOCAL_BACKEND_CANDIDATE}/api/health`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { ok?: boolean; service?: string };
      if (body?.ok && body?.service === 'motorops-backend') {
        detectedLocalBackendBase = LOCAL_BACKEND_CANDIDATE;
        window.dispatchEvent(new Event('motorops:endpoint-changed'));
        return detectedLocalBackendBase;
      }
      return null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      localBackendProbePromise = null;
    }
  })();

  return localBackendProbePromise;
}

function defaultApiBase(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim()) return envUrl.trim().replace(/\/+$/, '');
  if (
    typeof window !== 'undefined' &&
    window.location.protocol.startsWith('http') &&
    window.location.port !== '5173' &&
    window.location.port !== '4173'
  ) {
    return window.location.origin.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location.hostname) {
    const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
    return `${proto}//${window.location.hostname}:4000`;
  }
  return 'http://localhost:4000';
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (!token) {
      window.localStorage.removeItem(AUTH_TOKEN_KEY);
    } else {
      window.localStorage.setItem(AUTH_TOKEN_KEY, token);
    }
  } catch {
    // ignore storage errors
  }
}

export function getApiBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(SERVER_OVERRIDE_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors in private mobile WebViews
  }
  if (detectedLocalBackendBase) {
    return detectedLocalBackendBase;
  }
  return defaultApiBase();
}

export function setApiBaseUrlOverride(nextUrl: string | null): void {
  try {
    if (!nextUrl || !nextUrl.trim()) {
      window.localStorage.removeItem(SERVER_OVERRIDE_KEY);
    } else {
      window.localStorage.setItem(SERVER_OVERRIDE_KEY, nextUrl.trim().replace(/\/+$/, ''));
    }
    window.dispatchEvent(new Event('motorops:endpoint-changed'));
  } catch {
    // ignore storage errors
  }
}

export function getWsUrl(): string {
  const envWs = import.meta.env.VITE_WS_URL as string | undefined;
  let savedOverride: string | null = null;
  try {
    savedOverride = window.localStorage.getItem(SERVER_OVERRIDE_KEY);
  } catch {
    savedOverride = null;
  }

  let baseWs: string;
  if (savedOverride && savedOverride.trim()) {
    const clean = savedOverride.trim().replace(/\/+$/, '');
    const wsProto = clean.startsWith('https://') ? 'wss://' : 'ws://';
    baseWs = `${clean.replace(/^https?:\/\//, wsProto)}/ws`;
  } else if (envWs && envWs.trim()) {
    baseWs = envWs.trim();
  } else {
    const base = getApiBaseUrl();
    const wsProto = base.startsWith('https://') ? 'wss://' : 'ws://';
    baseWs = `${base.replace(/^https?:\/\//, wsProto)}/ws`;
  }

  const token = getAuthToken();
  return token ? `${baseWs}?token=${encodeURIComponent(token)}` : baseWs;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 6000;
  const token = getAuthToken();

  const { headers: customHeaders, timeoutMs: _tm, signal: customSignal, ...restOptions } = options ?? {};

  const runFetch = async (baseUrl: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(`${baseUrl}${path}`, {
        ...restOptions,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(customHeaders ?? {}),
        },
        signal: customSignal ?? controller.signal,
      });
    } finally {
      window.clearTimeout(timer);
    }
  };

  try {
    const primaryBase = getApiBaseUrl();
    let res = await runFetch(primaryBase);
    if (
      (res.status === 404 || res.status === 405) &&
      !hasSavedOrEnvApiBase() &&
      primaryBase !== LOCAL_BACKEND_CANDIDATE
    ) {
      const localBase = await probeLocalBackend();
      if (localBase) {
        res = await runFetch(localBase);
      }
    }
    if (!res.ok) {
      let msg = `API ${res.status} on ${path}`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore JSON parse failure
      }
      throw new ApiError(res.status, msg);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(408, 'Request timed out — controller did not respond in time.');
    }
    throw err;
  }
}
