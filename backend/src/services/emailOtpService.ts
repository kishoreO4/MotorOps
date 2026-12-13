import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type EmailDeliveryProvider = 'VCS_MAIL' | 'WEBHOOK' | 'NONE';

export interface EmailSendResult {
  delivered: boolean;
  provider: EmailDeliveryProvider;
  fromAddress?: string;
  detail: string;
}

interface VcsCliMailConfig {
  baseUrl?: string;
  accessToken?: string;
  refreshToken?: string;
  email?: string;
  activeOrganizationId?: string;
}

interface VcsMailboxDto {
  id: string;
  address: string;
  displayName?: string;
  isActive?: boolean;
}

const DEFAULT_VCS_BASE_URL = 'https://vcs.gsvee.in';

/**
 * Normalizes any email address to trimmed lowercase, returning null if syntactically invalid.
 */
export function normalizeEmailAddress(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Normalizes a Gmail address (`@gmail.com` / `@googlemail.com`), returning null if invalid.
 */
export function normalizeGmailAddress(raw?: string | null): string | null {
  const email = normalizeEmailAddress(raw);
  if (!email) return null;
  const atIdx = email.lastIndexOf('@');
  const domain = email.slice(atIdx + 1);
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') {
    return null;
  }
  return email;
}

export function maskEmailAddress(normalized: string): string {
  const clean = normalized.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '••••';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0] ?? '•'}••••@${domain}`;
  }
  return `${local.slice(0, 2)}••••${local.slice(-2)}@${domain}`;
}

function readVcsCliConfig(): VcsCliMailConfig {
  const cfgPath = process.env.VCS_CONFIG_FILE?.trim() || path.join(os.homedir(), '.gsv', 'config.json');
  try {
    if (!fs.existsSync(cfgPath)) return {};
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as VcsCliMailConfig;
  } catch {
    return {};
  }
}

function writeVcsCliConfig(patch: VcsCliMailConfig): void {
  const cfgPath = process.env.VCS_CONFIG_FILE?.trim() || path.join(os.homedir(), '.gsv', 'config.json');
  try {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(patch, null, 2), 'utf8');
  } catch {
    // ignore read-only environments
  }
}

function resolveVcsBaseUrl(): string {
  const cfg = readVcsCliConfig();
  return (process.env.VCS_URL?.trim() || cfg.baseUrl || DEFAULT_VCS_BASE_URL).replace(/\/+$/, '');
}

async function refreshVcsToken(baseUrl: string): Promise<string | null> {
  const cfg = readVcsCliConfig();
  const refreshToken = process.env.VCS_REFRESH_TOKEN?.trim() || cfg.refreshToken;
  if (!refreshToken) return null;
  try {
    const res = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      data?: { accessToken?: string; refreshToken?: string };
    };
    if (!body.data?.accessToken) return null;
    writeVcsCliConfig({
      ...cfg,
      baseUrl,
      accessToken: body.data.accessToken,
      refreshToken: body.data.refreshToken ?? cfg.refreshToken,
    });
    return body.data.accessToken;
  } catch {
    return null;
  }
}

export function isEmailOtpConfigured(): boolean {
  // Never hit external VCS tokens during offline node:test runs unless explicitly opted in
  if (process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL === '1') {
    return false;
  }
  const hasProjectApiKey = Boolean(process.env.VCS_MAIL_API_KEY?.trim());
  const cfg = readVcsCliConfig();
  const hasVcsAuth = Boolean(
    process.env.VCS_ACCESS_TOKEN?.trim() || cfg.accessToken || cfg.refreshToken
  );
  const hasWebhook = Boolean(process.env.EMAIL_WEBHOOK_URL?.trim());
  return hasProjectApiKey || hasVcsAuth || hasWebhook;
}

/**
 * Dispatches a 6-digit password reset OTP email to the user's Gmail via the private
 * `@vcs.gsvee.in` mail server (`https://vcs.gsvee.in/api/v1/mail/send`), or configured webhook.
 */
export async function sendPasswordResetOtpEmail(params: {
  toEmail: string;
  otpCode: string;
  username: string;
}): Promise<EmailSendResult> {
  const subject = 'MotorOps Password Reset OTP';
  const bodyText = [
    `Hello ${params.username},`,
    '',
    `Your 6-digit MotorOps password reset OTP is: ${params.otpCode}`,
    '',
    'This code expires in 10 minutes. If you did not request a password reset, please ignore this email.',
    '',
    'MotorOps SCADA · GSV Electrical Enterprises',
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:20px;border:1px solid #d4e2ce;border-radius:10px;background:#fcfdfb;color:#1e2b30;">
      <h2 style="margin:0 0 8px;color:#2d6e15;font-size:18px;">MotorOps Password Reset</h2>
      <p style="margin:0 0 14px;font-size:13px;">Hello <strong>${params.username}</strong>,</p>
      <p style="margin:0 0 12px;font-size:13px;">Use the 6-digit verification code below to reset your MotorOps password:</p>
      <div style="margin:14px 0;padding:12px 16px;background:#ebf5e6;border:1px solid #c8dfbd;border-radius:8px;text-align:center;font-family:monospace;font-size:26px;font-weight:bold;letter-spacing:6px;color:#1b3a10;">
        ${params.otpCode}
      </div>
      <p style="margin:0;font-size:12px;color:#55625c;">Valid for 10 minutes. If you did not request this, you can safely ignore this message.</p>
    </div>
  `.trim();

  if (process.env.MOTOROPS_DISABLE_EXTERNAL_MAIL === '1') {
    console.info(
      `[MotorOps OTP] External mail disabled | Account="${params.username}" Email=${params.toEmail} | 6-Digit Reset OTP=${params.otpCode}`
    );
    return {
      delivered: false,
      provider: 'NONE',
      detail: 'External mail dispatch disabled in test mode.',
    };
  }

  const baseUrl = resolveVcsBaseUrl();

  // Option 1: Dedicated VCS Project Mailbox API Key (`POST /api/v1/mail/project-send`)
  const projectMailKey = process.env.VCS_MAIL_API_KEY?.trim();
  if (projectMailKey) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/mail/project-send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Mailbox-Api-Key': projectMailKey,
          'X-Api-Key': projectMailKey,
        },
        body: JSON.stringify({
          toEmail: params.toEmail,
          subject,
          bodyText,
          htmlBody,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          data?: { fromEmail?: string; mailboxAddress?: string; deliveryProvider?: string };
        };
        const from = json.data?.fromEmail ?? json.data?.mailboxAddress ?? 'noreply@vcs.gsvee.in';
        return {
          delivered: true,
          provider: 'VCS_MAIL',
          fromAddress: from,
          detail: `Sent from ${from} via VCS Mail`,
        };
      }
    } catch {
      // Fall through to Bearer token or webhook
    }
  }

  // Option 2: Authenticated VCS Mail (`@vcs.gsvee.in`) via `~/.gsv/config.json` or `VCS_ACCESS_TOKEN`
  const cfg = readVcsCliConfig();
  let token = process.env.VCS_ACCESS_TOKEN?.trim() || cfg.accessToken;
  if (!token && (process.env.VCS_REFRESH_TOKEN?.trim() || cfg.refreshToken)) {
    token = (await refreshVcsToken(baseUrl)) ?? undefined;
  }

  if (token) {
    const callVcs = async (apiPath: string, init: RequestInit, retryAuth = true): Promise<Response> => {
      const res = await fetch(`${baseUrl}${apiPath}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401 && retryAuth) {
        const nextToken = await refreshVcsToken(baseUrl);
        if (nextToken) {
          token = nextToken;
          return callVcs(apiPath, init, false);
        }
      }
      return res;
    };

    try {
      let mailboxId = process.env.VCS_MAILBOX_ID?.trim();
      if (!mailboxId) {
        const mbRes = await callVcs('/api/v1/mail/mailboxes', { method: 'GET' });
        if (mbRes.ok) {
          const mbJson = (await mbRes.json()) as { data?: VcsMailboxDto[] };
          const activeBoxes = (mbJson.data ?? []).filter((m) => m.isActive !== false);
          mailboxId = activeBoxes[0]?.id;
        }
      }

      const sendRes = await callVcs('/api/v1/mail/send', {
        method: 'POST',
        body: JSON.stringify({
          ...(mailboxId ? { mailboxId } : {}),
          toEmail: params.toEmail,
          subject,
          bodyText,
          htmlBody,
        }),
      });

      if (sendRes.ok) {
        const json = (await sendRes.json().catch(() => ({}))) as {
          data?: { fromEmail?: string; mailboxAddress?: string; status?: string };
        };
        const from = json.data?.fromEmail ?? json.data?.mailboxAddress ?? 'kishore214icloud@vcs.gsvee.in';
        return {
          delivered: true,
          provider: 'VCS_MAIL',
          fromAddress: from,
          detail: `Sent from ${from} (${json.data?.status ?? 'sent'})`,
        };
      }
      const errText = await sendRes.text().catch(() => '');
      return {
        delivered: false,
        provider: 'VCS_MAIL',
        detail: `VCS Mail HTTP ${sendRes.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`,
      };
    } catch (err) {
      return {
        delivered: false,
        provider: 'VCS_MAIL',
        detail: err instanceof Error ? err.message : 'VCS Mail request failed',
      };
    }
  }

  // Option 3: Custom Email Webhook fallback (`EMAIL_WEBHOOK_URL`)
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const webhookToken = process.env.EMAIL_WEBHOOK_TOKEN?.trim();
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(webhookToken ? { Authorization: `Bearer ${webhookToken}` } : {}),
        },
        body: JSON.stringify({
          toEmail: params.toEmail,
          otpCode: params.otpCode,
          username: params.username,
          subject,
          bodyText,
          htmlBody,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        return {
          delivered: true,
          provider: 'WEBHOOK',
          detail: 'Dispatched via Email Webhook',
        };
      }
      return {
        delivered: false,
        provider: 'WEBHOOK',
        detail: `Email Webhook HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        delivered: false,
        provider: 'WEBHOOK',
        detail: err instanceof Error ? err.message : 'Email Webhook failed',
      };
    }
  }

  console.info(
    `[MotorOps OTP] No email sender configured | Account="${params.username}" Gmail=${params.toEmail} | 6-Digit Reset OTP=${params.otpCode} (valid 10m)`
  );
  return {
    delivered: false,
    provider: 'NONE',
    detail: 'No external email delivery configured (VCS Mail / VCS_MAIL_API_KEY / EMAIL_WEBHOOK_URL).',
  };
}
