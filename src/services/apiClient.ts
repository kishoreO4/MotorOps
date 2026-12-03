const SERVER_OVERRIDE_KEY = 'motorops_server_url_override';
const AUTH_TOKEN_KEY = 'motorops_gsv_auth_token';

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
    const base = defaultApiBase();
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
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const token = getAuthToken();

  const { headers: customHeaders, timeoutMs: _tm, signal: customSignal, ...restOptions } = options ?? {};

  try {
    const res = await fetch(`${getApiBaseUrl()}${path}`, {
      ...restOptions,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(customHeaders ?? {}),
      },
      signal: customSignal ?? controller.signal,
    });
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
  } finally {
    window.clearTimeout(timer);
  }
}
