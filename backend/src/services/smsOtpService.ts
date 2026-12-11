export type SmsDeliveryProvider = 'FAST2SMS' | 'TWILIO' | 'WEBHOOK' | 'NONE';

export interface SmsSendResult {
  delivered: boolean;
  provider: SmsDeliveryProvider;
  detail: string;
}

/**
 * Normalizes a user-provided mobile number to E.164 (+countrycode+number).
 * 10-digit numbers default to India (+91). Returns null when invalid.
 */
export function normalizeMobileNumber(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!hasPlus && digits.length === 10) {
    return `+91${digits}`;
  }
  if (!hasPlus && digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function maskMobileNumber(normalized: string): string {
  const digits = normalized.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  const tail = digits.slice(-4);
  const cc = normalized.startsWith('+') && digits.length > 10 ? `+${digits.slice(0, digits.length - 10)} ` : '';
  return `${cc}••••••${tail}`;
}

export function isSmsGatewayConfigured(): boolean {
  const hasFast2Sms = Boolean(process.env.FAST2SMS_API_KEY?.trim());
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
  const hasWebhook = Boolean(process.env.SMS_WEBHOOK_URL?.trim());
  return hasFast2Sms || hasTwilio || hasWebhook;
}

/**
 * Sends a 6-digit password reset OTP via whichever SMS provider is configured in `.env`.
 * When no external SMS provider key is set yet, records a clear server log without pretending SMS delivery.
 */
export async function sendPasswordResetOtpSms(params: {
  phoneNumber: string;
  otpCode: string;
  username: string;
}): Promise<SmsSendResult> {
  const msgText = `MotorOps password reset OTP for ${params.username}: ${params.otpCode}. Valid for 10 minutes.`;

  const fast2SmsKey = process.env.FAST2SMS_API_KEY?.trim();
  if (fast2SmsKey) {
    try {
      const local10 = params.phoneNumber.replace(/^\+91/, '').replace(/\D/g, '');
      const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: fast2SmsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'otp',
          variables_values: params.otpCode,
          numbers: local10,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { delivered: true, provider: 'FAST2SMS', detail: 'Dispatched via Fast2SMS' };
      }
      return { delivered: false, provider: 'FAST2SMS', detail: `Fast2SMS HTTP ${res.status}` };
    } catch (err) {
      return {
        delivered: false,
        provider: 'FAST2SMS',
        detail: err instanceof Error ? err.message : 'Fast2SMS failed',
      };
    }
  }

  const twSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twFrom = process.env.TWILIO_FROM_NUMBER?.trim();
  if (twSid && twToken && twFrom) {
    try {
      const form = new URLSearchParams({
        To: params.phoneNumber,
        From: twFrom,
        Body: msgText,
      });
      const basicAuth = Buffer.from(`${twSid}:${twToken}`).toString('base64');
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { delivered: true, provider: 'TWILIO', detail: 'Dispatched via Twilio SMS' };
      }
      return { delivered: false, provider: 'TWILIO', detail: `Twilio HTTP ${res.status}` };
    } catch (err) {
      return {
        delivered: false,
        provider: 'TWILIO',
        detail: err instanceof Error ? err.message : 'Twilio request failed',
      };
    }
  }

  const webhookUrl = process.env.SMS_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const webhookToken = process.env.SMS_WEBHOOK_TOKEN?.trim();
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(webhookToken ? { Authorization: `Bearer ${webhookToken}` } : {}),
        },
        body: JSON.stringify({
          to: params.phoneNumber,
          otp: params.otpCode,
          username: params.username,
          message: msgText,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { delivered: true, provider: 'WEBHOOK', detail: 'Dispatched via SMS Webhook' };
      }
      return { delivered: false, provider: 'WEBHOOK', detail: `Webhook HTTP ${res.status}` };
    } catch (err) {
      return {
        delivered: false,
        provider: 'WEBHOOK',
        detail: err instanceof Error ? err.message : 'Webhook failed',
      };
    }
  }

  console.info(
    `[MotorOps OTP] No SMS gateway configured in backend/.env | Account="${params.username}" Mobile=${params.phoneNumber} | 6-Digit Reset OTP=${params.otpCode} (valid 10m)`
  );
  return {
    delivered: false,
    provider: 'NONE',
    detail: 'No external SMS gateway configured (FAST2SMS_API_KEY / TWILIO_* / SMS_WEBHOOK_URL).',
  };
}
