import crypto from 'node:crypto';
import type { AuthUser } from '../types.js';

export interface JwtPayload {
  sub: string;
  username: string;
  operatorId: string;
  userTier: 'Admin' | 'User';
  role: AuthUser['role'];
  modUnlocked?: boolean;
  iat: number;
  exp: number;
}

const PBKDF2_ITERATIONS = 100_000;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
  return `pbkdf2$v1$${salt}$${derived}`;
}

export function isValidPasswordHash(storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[1] !== 'v1') return false;
  const [alg, , salt, hashHex] = parts;
  if (!salt || !/^[a-f0-9]{16,64}$/i.test(salt) || !hashHex) return false;
  if (alg === 'pbkdf2') return /^[a-f0-9]{64}$/i.test(hashHex);
  if (alg === 'scrypt') return /^[a-f0-9]{128}$/i.test(hashHex);
  return false;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[1] !== 'v1') {
    return false;
  }
  const [alg, , salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf =
    alg === 'pbkdf2'
      ? crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256')
      : alg === 'scrypt'
        ? crypto.scryptSync(password, salt, 64)
        : null;
  if (!actualBuf || actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

export function signJwt(
  claims: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds = 7 * 24 * 60 * 60
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: JwtPayload = {
    ...claims,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerPart = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadPart = toBase64Url(JSON.stringify(payload));
  const data = `${headerPart}.${payloadPart}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest();
  return `${data}.${toBase64Url(sig)}`;
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, sigPart] = parts;
    const data = `${headerPart}.${payloadPart}`;
    const expectedSig = crypto.createHmac('sha256', secret).update(data).digest();
    const actualSig = fromBase64Url(sigPart);
    if (actualSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

    const payload = JSON.parse(fromBase64Url(payloadPart).toString('utf8')) as JwtPayload;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (!payload.sub || !payload.username || (payload.userTier !== 'Admin' && payload.userTier !== 'User')) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
