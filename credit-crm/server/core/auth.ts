import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { AuthUserRecord, StaffRole } from '../../shared/types/credit.js';
import { getAuthUsers, saveAuthUser } from './dataStore.js';
import { getEnvRuntimeConfig, isPlaceholderValue } from './envConfig.js';
import { DEFAULT_WORKSPACE_ID, decryptMfaSecret, recordAuditEvent, verifyTotpToken } from './security.js';

export const SESSION_COOKIE_NAME = 'tb_crm_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Ephemeral fallback only for non-production local runs without CRM_SESSION_SECRET
const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export interface CrmSessionUser {
  email: string;
  name?: string;
  role: StaffRole;
  workspaceId?: string;
  mfaVerified?: boolean;
  iat: number;
  exp: number;
}

export function resolveSessionSecret(): string | null {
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
  if (matchedUser && !matchedUser.disabled && verifyPasswordScrypt(password, matchedUser.passwordHash)) {
    return { ok: true, email: matchedUser.email };
  }

  return { ok: false, status: 401, error: 'Invalid credentials.' };
}

export interface StaffCredentialResultOk {
  ok: true;
  email: string;
  name: string;
  role: StaffRole;
  workspaceId: string;
  mfaEnabled: boolean;
  mfaSecretEnc?: string;
  userId?: string;
}

export type StaffCredentialResult =
  | StaffCredentialResultOk
  | { ok: false; status: number; error: string };

export function verifyStaffCredentials(email: string, password: string): StaffCredentialResult {
  const env = getEnvRuntimeConfig();
  const storedUsers = getAuthUsers();
  const roEmail = (process.env.READONLY_AUDITOR_EMAIL || '').trim();
  const roPassword = (process.env.READONLY_AUDITOR_PASSWORD || '').trim();
  const hasEnvReadOnly =
    Boolean(roEmail) &&
    Boolean(roPassword) &&
    !isPlaceholderValue(roEmail) &&
    !isPlaceholderValue(roPassword);

  const hasEnvAdmin = Boolean(env.adminPassword) && !isPlaceholderValue(env.adminPassword);
  if (!hasEnvAdmin && storedUsers.length === 0 && !hasEnvReadOnly) {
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

  // Check stored user override for MFA settings even when signing in via env password
  const matchingStored = storedUsers.find((u) => u.email.toLowerCase() === normalizedEmail);

  if (hasEnvAdmin) {
    const emailOk = !env.adminEmail || timingSafeEqualString(normalizedEmail, env.adminEmail.toLowerCase());
    if (emailOk && timingSafeEqualString(password, env.adminPassword)) {
      return {
        ok: true,
        email: env.adminEmail || normalizedEmail,
        name: matchingStored?.name || 'Administrator',
        role: 'admin',
        workspaceId: matchingStored?.workspaceId || DEFAULT_WORKSPACE_ID,
        mfaEnabled: Boolean(matchingStored?.mfaEnabled && matchingStored?.mfaSecretEnc),
        mfaSecretEnc: matchingStored?.mfaSecretEnc,
        userId: matchingStored?.id,
      };
    }
  }

  if (hasEnvReadOnly && timingSafeEqualString(normalizedEmail, roEmail.toLowerCase()) && timingSafeEqualString(password, roPassword)) {
    return {
      ok: true,
      email: roEmail,
      name: 'Read-Only Auditor',
      role: 'readonly_auditor',
      workspaceId: DEFAULT_WORKSPACE_ID,
      mfaEnabled: false,
    };
  }

  if (matchingStored) {
    if (matchingStored.disabled) {
      return { ok: false, status: 403, error: 'This staff account has been disabled.' };
    }
    if (verifyPasswordScrypt(password, matchingStored.passwordHash)) {
      return {
        ok: true,
        email: matchingStored.email,
        name: matchingStored.name,
        role: matchingStored.role,
        workspaceId: matchingStored.workspaceId || DEFAULT_WORKSPACE_ID,
        mfaEnabled: Boolean(matchingStored.mfaEnabled && matchingStored.mfaSecretEnc),
        mfaSecretEnc: matchingStored.mfaSecretEnc,
        userId: matchingStored.id,
      };
    }
  }

  return { ok: false, status: 401, error: 'Invalid credentials.' };
}

export function findAuthUserForSession(email: string): AuthUserRecord | undefined {
  const low = (email || '').trim().toLowerCase();
  return getAuthUsers().find((u) => u.email.toLowerCase() === low);
}

export function ensureWritableUserRecord(sessionUser: CrmSessionUser): AuthUserRecord {
  const existing = findAuthUserForSession(sessionUser.email);
  if (existing) return existing;
  const created: AuthUserRecord = {
    id: `user-${crypto.createHash('sha256').update(sessionUser.email.toLowerCase()).digest('hex').slice(0, 10)}`,
    shellId: 'shell-sumthin3lse-global',
    workspaceId: sessionUser.workspaceId || DEFAULT_WORKSPACE_ID,
    email: sessionUser.email,
    name: sessionUser.name || 'Administrator',
    role: sessionUser.role || 'admin',
    passwordHash: hashPasswordScrypt(crypto.randomBytes(24).toString('hex')),
    mfaEnabled: false,
    createdAt: new Date().toISOString(),
  };
  return saveAuthUser(created);
}

export function verifyStaffMfaChallenge(
  staff: StaffCredentialResultOk,
  totpCode?: string
): { ok: true } | { ok: false; challengeToken: string; error: string } {
  if (!staff.mfaEnabled || !staff.mfaSecretEnc) {
    return { ok: true };
  }
  const secret = decryptMfaSecret(staff.mfaSecretEnc);
  if (totpCode && verifyTotpToken(secret, totpCode)) {
    return { ok: true };
  }
  const challengeToken = signMfaChallengeToken(staff.email);
  return {
    ok: false,
    challengeToken: challengeToken || '',
    error: totpCode ? 'Invalid authenticator code.' : 'Enter your 6-digit MFA authenticator code.',
  };
}

export function signMfaChallengeToken(email: string): string | null {
  const secret = resolveSessionSecret();
  if (!secret) return null;
  const payload = {
    purpose: 'mfa-challenge',
    email,
    exp: Date.now() + 5 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyMfaChallengeToken(token?: string | null): { email: string } | null {
  if (!token) return null;
  const secret = resolveSessionSecret();
  if (!secret) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!timingSafeEqualString(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (parsed?.purpose !== 'mfa-challenge' || !parsed?.email || Date.now() > parsed.exp) {
      return null;
    }
    return { email: String(parsed.email) };
  } catch {
    return null;
  }
}

export function signSessionToken(
  email: string,
  options?: { role?: StaffRole; name?: string; workspaceId?: string; mfaVerified?: boolean }
): string | null {
  const secret = resolveSessionSecret();
  if (!secret) return null;

  const now = Date.now();
  const payload: CrmSessionUser = {
    email,
    name: options?.name,
    role: options?.role || 'admin',
    workspaceId: options?.workspaceId || DEFAULT_WORKSPACE_ID,
    mfaVerified: Boolean(options?.mfaVerified),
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
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CrmSessionUser & { tokenKind?: string };
    if (payload.tokenKind === 'client-portal' || (payload.role as string) === 'client') {
      return null;
    }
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

export function getRequestUser(req: Request): CrmSessionUser {
  const attached = (req as Request & { crmUser?: CrmSessionUser }).crmUser;
  if (attached) return attached;
  const extracted = extractSessionFromRequest(req);
  if (extracted) return extracted;
  return {
    email: 'local-preview@sumthin3lse.com',
    name: 'Local Operator',
    role: 'admin',
    workspaceId: DEFAULT_WORKSPACE_ID,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
  };
}

export function requireCrmAuth(req: Request, res: Response, next: NextFunction): void {
  const user = extractSessionFromRequest(req);
  if (!isAuthRequired() && !user) {
    (req as Request & { crmUser?: CrmSessionUser }).crmUser = {
      email: 'local-preview@sumthin3lse.com',
      name: 'Local Operator',
      role: 'admin',
      workspaceId: DEFAULT_WORKSPACE_ID,
      iat: Date.now(),
      exp: Date.now() + SESSION_TTL_MS,
    };
    next();
    return;
  }
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }
  (req as Request & { crmUser?: CrmSessionUser }).crmUser = user;

  // Enforce strict read-only guarantees for readonly_auditor on mutating requests
  const isReadMethod = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  const isAllowedReadOnlyPost = /^\/[^/]+\/copilot\/ask$/.test(req.path) || req.path === '/logout';
  if (user.role === 'readonly_auditor' && !isReadMethod && !isAllowedReadOnlyPost) {
    recordAuditEvent({
      workspaceId: user.workspaceId,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'READONLY_WRITE_BLOCKED',
      resourceType: 'AUTH',
      resourceId: req.originalUrl || req.path,
      summary: `Blocked ${req.method} attempt by read-only auditor on ${req.path}`,
      ip: req.ip,
    });
    res.status(403).json({
      success: false,
      code: 'READONLY_AUDITOR_FORBIDDEN',
      error: 'Read-only auditor access cannot modify client records, approve disputes, or trigger correspondence.',
    });
    return;
  }

  next();
}

export function requireWriteRole(req: Request, res: Response, next: NextFunction): void {
  const user = getRequestUser(req);
  if (user.role === 'readonly_auditor') {
    res.status(403).json({
      success: false,
      code: 'READONLY_AUDITOR_FORBIDDEN',
      error: 'Read-only auditor role cannot perform write operations.',
    });
    return;
  }
  next();
}

export function requireAdminRole(req: Request, res: Response, next: NextFunction): void {
  const user = getRequestUser(req);
  if (user.role !== 'admin') {
    res.status(403).json({
      success: false,
      code: 'ADMIN_ROLE_REQUIRED',
      error: 'Administrator role is required for this action.',
    });
    return;
  }
  next();
}

export function requireClientRouteAuth(req: Request, res: Response, next: NextFunction): void {
  // Public tokenized client portal & intake endpoints remain accessible without admin login
  if (
    (req.method === 'GET' && /^\/intake\/[^/]+(?:\/portal|\/progress-report)?$/.test(req.path)) ||
    (req.method === 'POST' && /^\/intake\/[^/]+\/(?:submit|extract-document|messages|appointments)$/.test(req.path))
  ) {
    next();
    return;
  }
  requireCrmAuth(req, res, next);
}
