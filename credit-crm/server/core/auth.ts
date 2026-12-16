import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getAuthUsers } from './dataStore.js';
import { getEnvRuntimeConfig, isPlaceholderValue } from './envConfig.js';

export const SESSION_COOKIE_NAME = 'tb_crm_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Ephemeral fallback only for non-production local runs without CRM_SESSION_SECRET
const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export interface CrmSessionUser {
  email: string;
  role: 'admin';
  iat: number;
  exp: number;
}

function resolveSessionSecret(): string | null {
  const env = getEnvRuntimeConfig();
  if (env.sessionSecret && !isPlaceholderValue(env.sessionSecret)) {
    return env.sessionSecret;
  }
  if (process.env.NODE_ENV !== 'production') {
    return DEV_EPHEMERAL_SECRET;
  }
  return null;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function timingSafeEqualString(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

export function hashPasswordScrypt(password: string, deterministicSalt?: string): string {
  const salt = deterministicSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derivedHex = crypto.scryptSync(password, salt, 32).toString('hex');
  return timingSafeEqualString(derivedHex, expectedHex);
}

export function isAuthRequired(): boolean {
  const env = getEnvRuntimeConfig();
  return env.authRequired || getAuthUsers().length > 0;
}

export function verifyAdminCredentials(
  email: string,
  password: string
): { ok: true; email: string } | { ok: false; status: number; error: string } {
  const env = getEnvRuntimeConfig();
  const storedUsers = getAuthUsers();
  const hasEnvAdmin = Boolean(env.adminPassword) && !isPlaceholderValue(env.adminPassword);

  if (!hasEnvAdmin && storedUsers.length === 0) {
    return {
      ok: false,
      status: 503,
      error: 'CRM_ADMIN_PASSWORD is not configured on this server.',
    };
  }
  if (!resolveSessionSecret()) {
    return {
      ok: false,
      status: 503,
      error: 'CRM_SESSION_SECRET is not configured on this server.',
    };
  }

  const normalizedEmail = (email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    return { ok: false, status: 400, error: 'Email and password are required.' };
  }

  if (hasEnvAdmin) {
    const emailOk = !env.adminEmail || timingSafeEqualString(normalizedEmail, env.adminEmail.toLowerCase());
    if (emailOk && timingSafeEqualString(password, env.adminPassword)) {
      return { ok: true, email: env.adminEmail || normalizedEmail };
    }
  }

  const matchedUser = storedUsers.find((u) => u.email.toLowerCase() === normalizedEmail);
  if (matchedUser && verifyPasswordScrypt(password, matchedUser.passwordHash)) {
    return { ok: true, email: matchedUser.email };
  }

  return { ok: false, status: 401, error: 'Invalid credentials.' };
}

export function signSessionToken(email: string): string | null {
  const secret = resolveSessionSecret();
  if (!secret) return null;

  const now = Date.now();
  const payload: CrmSessionUser = {
    email,
    role: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token?: string | null): CrmSessionUser | null {
  if (!token) return null;
  const secret = resolveSessionSecret();
  if (!secret) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!timingSafeEqualString(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CrmSessionUser;
    if (!payload?.email || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractSessionFromRequest(req: Request): CrmSessionUser | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const user = verifySessionToken(bearer);
    if (user) return user;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttps),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export function requireCrmAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthRequired()) {
    next();
    return;
  }
  const user = extractSessionFromRequest(req);
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }
  next();
}

export function requireClientRouteAuth(req: Request, res: Response, next: NextFunction): void {
  // Public tokenized client intake endpoints remain accessible without admin login
  if (
    (req.method === 'GET' && /^\/intake\/[^/]+$/.test(req.path)) ||
    (req.method === 'POST' && /^\/intake\/[^/]+\/(?:submit|extract-document)$/.test(req.path))
  ) {
    next();
    return;
  }
  requireCrmAuth(req, res, next);
}
