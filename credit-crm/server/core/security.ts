import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import type {
  AuditLogEntry,
  Client,
  DataStore,
  EncryptedPayload,
  StaffRole,
  WorkspaceRecord,
} from '../../shared/types/credit.js';
import { getRawStore, replaceStore } from './dataStore.js';

const EPHEMERAL_DEV_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

function resolveMasterEncryptionKey(domain: string, overrideSecret?: string): Buffer {
  const rawSecret =
    overrideSecret?.trim() ||
    process.env.DOCUMENT_ENCRYPTION_KEY?.trim() ||
    process.env.CRM_SESSION_SECRET?.trim() ||
    EPHEMERAL_DEV_ENCRYPTION_KEY;
  return crypto.createHash('sha256').update(`${domain}::${rawSecret}`, 'utf8').digest();
}

export function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function encryptPayload(plain: Buffer | string, domain = 'truebuild-doc-v1', secret?: string): EncryptedPayload {
  const buf = Buffer.isBuffer(plain) ? plain : Buffer.from(plain, 'utf8');
  const key = resolveMasterEncryptionKey(domain, secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(buf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
    sha256: sha256Hex(buf),
  };
}

export function decryptPayload(payload: EncryptedPayload, domain = 'truebuild-doc-v1', secret?: string): Buffer {
  if (!payload || payload.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported or missing encrypted payload');
  }
  const key = resolveMasterEncryptionKey(domain, secret);
  const iv = Buffer.from(payload.iv, 'base64');
  const tag = Buffer.from(payload.tag, 'base64');
  const data = Buffer.from(payload.data, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  if (payload.sha256 && sha256Hex(decrypted) !== payload.sha256) {
    throw new Error('Encrypted payload integrity checksum mismatch');
  }
  return decrypted;
}

export function encryptMfaSecret(secretBase32: string): string {
  return JSON.stringify(encryptPayload(secretBase32, 'truebuild-mfa-v1'));
}

export function decryptMfaSecret(serializedEnc: string): string {
  const parsed = JSON.parse(serializedEnc) as EncryptedPayload;
  return decryptPayload(parsed, 'truebuild-mfa-v1').toString('utf8');
}

// ============================================================================
// AUTOMATIC SENSITIVE INFORMATION REDACTION
// ============================================================================

export interface RedactionResult {
  redacted: string;
  redactionCount: number;
  findings: string[];
}

export function redactSensitiveText(input: string): RedactionResult {
  if (!input) return { redacted: '', redactionCount: 0, findings: [] };
  let redacted = input;
  let redactionCount = 0;
  const findings = new Set<string>();

  // SSNs: XXX-XX-XXXX or XXX XX XXXX -> ***-**-XXXX
  redacted = redacted.replace(/\b(\d{3})[-\s](\d{2})[-\s](\d{4})\b/g, (_m, _a, _b, last4) => {
    redactionCount++;
    findings.add('SSN');
    return `***-**-${last4}`;
  });

  // Explicit SSN without delimiters following SSN/Social Security label
  redacted = redacted.replace(/(SSN|Social\s*Security(?:\s*Number)?)\s*[:#]?\s*(\d{5})(\d{4})\b/gi, (_m, lbl, _p, last4) => {
    redactionCount++;
    findings.add('SSN');
    return `${lbl}: ***-**-${last4}`;
  });

  // Long payment card / financial account numbers (12-19 digits, optional spaces/dashes)
  redacted = redacted.replace(/\b(?:\d[ -]?){11,18}(\d{4})\b/g, (full, last4) => {
    const digitsOnly = full.replace(/\D/g, '');
    if (digitsOnly.length < 12 || digitsOnly.length > 19) return full;
    redactionCount++;
    findings.add('ACCOUNT_OR_CARD_NUMBER');
    return `****-****-${last4}`;
  });

  // API credentials / Bearer tokens / provider keys
  redacted = redacted.replace(/\b(Bearer\s+)[A-Za-z0-9._-]{12,}\b/gi, (_m, prefix) => {
    redactionCount++;
    findings.add('CREDENTIAL');
    return `${prefix}[REDACTED_TOKEN]`;
  });
  redacted = redacted.replace(/\b(rnd_[A-Za-z0-9]{10,}|nvapi-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,})\b/g, () => {
    redactionCount++;
    findings.add('API_KEY');
    return '[REDACTED_API_KEY]';
  });

  return {
    redacted,
    redactionCount,
    findings: Array.from(findings),
  };
}

const SENSITIVE_OBJECT_KEY_RE = /^(password|passwordhash|secret|mfaSecret|mfaSecretEnc|apiKey|apiSecret|token|ssn|ssnLast4Full|rawContentBase64|rawText|encryptedContent)$/i;

export function redactForAudit(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactSensitiveText(value).redacted.slice(0, 500);
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactForAudit(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_OBJECT_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactForAudit(v, depth + 1);
    }
  }
  return out;
}

// ============================================================================
// RFC 6238 TOTP MULTIFACTOR AUTHENTICATION (Zero External Deps)
// ============================================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(email: string, issuer = 'TrueBuild OS'): {
  secret: string;
  otpauthUrl: string;
} {
  const secret = base32Encode(crypto.randomBytes(20));
  const otpauthUrl = buildOtpAuthUri(secret, email, issuer);
  return { secret, otpauthUrl };
}

export function buildOtpAuthUri(secret: string, email: string, issuer = 'TrueBuild OS'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secretBase32: string, stepOffset = 0, nowMs = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(nowMs / 1000 / 30) + stepOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, '0');
}

export function verifyTotpToken(
  secretBase32: string,
  candidateToken: string,
  windowSteps = 1,
  nowMs = Date.now()
): boolean {
  const normalized = String(candidateToken || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (let w = -windowSteps; w <= windowSteps; w++) {
    const expected = computeTotpCode(secretBase32, w, nowMs);
    if (crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(normalized, 'utf8'))) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// WORKSPACES, AUDIT LOGS, RETENTION & ENCRYPTED BACKUPS
// ============================================================================

export const DEFAULT_WORKSPACE_ID = 'ws-default';

export function ensureDefaultWorkspace(store: DataStore): WorkspaceRecord {
  if (!Array.isArray(store.workspaces)) {
    store.workspaces = [];
  }
  let def = store.workspaces.find((w) => w.id === DEFAULT_WORKSPACE_ID);
  if (!def) {
    const now = new Date().toISOString();
    def = {
      id: DEFAULT_WORKSPACE_ID,
      name: store.settings?.companyName || store.shell?.legalName || 'Sumthin3lse Global Solutions',
      slug: 'sumthin3lse-global',
      brandTitle: 'TrueBuild 2.0',
      primaryColor: '#D4AF67',
      retentionDays: store.settings?.retentionDays || 2555,
      requireAdminApprovalForDispatch: true,
      createdAt: now,
      updatedAt: now,
    };
    store.workspaces.unshift(def);
  }
  return def;
}

export function listWorkspaces(): WorkspaceRecord[] {
  const store = getRawStore();
  const def = ensureDefaultWorkspace(store);
  const all = store.workspaces || [def];
  return all;
}

export function createWorkspace(input: {
  name: string;
  slug?: string;
  brandTitle?: string;
  retentionDays?: number;
}): WorkspaceRecord {
  const store = getRawStore();
  ensureDefaultWorkspace(store);
  const cleanName = input.name.trim();
  const slug = (
    input.slug ||
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') ||
    'workspace'
  ).slice(0, 48);
  const now = new Date().toISOString();
  const ws: WorkspaceRecord = {
    id: `ws-${slug}-${uuidv4().slice(0, 6)}`,
    name: cleanName,
    slug,
    brandTitle: input.brandTitle?.trim() || cleanName,
    primaryColor: '#D4AF67',
    retentionDays: Math.max(30, Number(input.retentionDays) || 2555),
    requireAdminApprovalForDispatch: true,
    createdAt: now,
    updatedAt: now,
  };
  store.workspaces = [...(store.workspaces || []), ws];
  replaceStore(store);
  return ws;
}

export function resolveClientWorkspaceId(client: Pick<Client, 'workspaceId'>): string {
  return client.workspaceId?.trim() || DEFAULT_WORKSPACE_ID;
}

export function filterClientsByWorkspace(clients: Client[], workspaceId?: string): Client[] {
  if (!workspaceId || workspaceId === 'ALL') return clients;
  return clients.filter((c) => resolveClientWorkspaceId(c) === workspaceId);
}

export function recordAuditEvent(params: {
  workspaceId?: string;
  actorEmail: string;
  actorRole: StaffRole | 'client_portal' | 'system';
  action: string;
  resourceType: AuditLogEntry['resourceType'];
  resourceId: string;
  summary: string;
  details?: Record<string, unknown>;
  ip?: string;
}): AuditLogEntry {
  const store = getRawStore();
  const entry: AuditLogEntry = {
    id: `audit-${uuidv4()}`,
    workspaceId: params.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: params.actorEmail || 'system',
    actorRole: params.actorRole || 'system',
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    summary: redactSensitiveText(params.summary).redacted,
    redactedDetails: params.details ? (redactForAudit(params.details) as Record<string, unknown>) : undefined,
    ip: params.ip,
    timestamp: new Date().toISOString(),
  };
  const existing = store.auditLogs || [];
  store.auditLogs = [entry, ...existing].slice(0, 1000);
  replaceStore(store);
  return entry;
}

export function queryAuditLogs(filters?: { workspaceId?: string; resourceType?: string; limit?: number }): AuditLogEntry[] {
  const store = getRawStore();
  let logs = store.auditLogs || [];
  if (filters?.workspaceId && filters.workspaceId !== 'ALL') {
    logs = logs.filter((l) => l.workspaceId === filters.workspaceId);
  }
  if (filters?.resourceType) {
    logs = logs.filter((l) => l.resourceType === filters.resourceType);
  }
  return logs.slice(0, Math.max(1, Math.min(250, filters?.limit || 100)));
}

export function computeRetainUntil(uploadedAtIso: string, retentionDays = 2555): string {
  const base = new Date(uploadedAtIso || Date.now());
  if (Number.isNaN(base.getTime())) {
    return new Date(Date.now() + retentionDays * 86400000).toISOString();
  }
  base.setUTCDate(base.getUTCDate() + Math.max(30, retentionDays));
  return base.toISOString();
}

export function applyDocumentRetentionSweep(retentionDays = 2555): {
  scannedDocs: number;
  updatedRetainDates: number;
  archivedExpiredCount: number;
} {
  const store = getRawStore();
  const now = Date.now();
  let scannedDocs = 0;
  let updatedRetainDates = 0;
  let archivedExpiredCount = 0;

  for (const client of store.clients) {
    for (const doc of client.documents || []) {
      scannedDocs++;
      if (!doc.retainUntil) {
        doc.retainUntil = computeRetainUntil(doc.uploadedAt, retentionDays);
        updatedRetainDates++;
      }
      const exp = new Date(doc.retainUntil).getTime();
      if (!Number.isNaN(exp) && exp < now && !doc.archived) {
        doc.archived = true;
        archivedExpiredCount++;
      }
    }
  }
  store.settings.retentionDays = retentionDays;
  replaceStore(store);
  return { scannedDocs, updatedRetainDates, archivedExpiredCount };
}

export interface EncryptedBackupEnvelope {
  format: 'truebuild-encrypted-backup-v1';
  createdAt: string;
  clientCount: number;
  documentCount: number;
  auditLogCount: number;
  payload: EncryptedPayload;
}

export function exportEncryptedBackup(passphrase?: string): EncryptedBackupEnvelope {
  const store = getRawStore();
  const documentCount = store.clients.reduce((sum, c) => sum + (c.documents?.length || 0), 0);
  const serialized = JSON.stringify(store);
  const payload = encryptPayload(serialized, 'truebuild-backup-v1', passphrase);
  return {
    format: 'truebuild-encrypted-backup-v1',
    createdAt: new Date().toISOString(),
    clientCount: store.clients.length,
    documentCount,
    auditLogCount: store.auditLogs?.length || 0,
    payload,
  };
}

export function decryptEncryptedBackup(envelope: EncryptedBackupEnvelope, passphrase?: string): DataStore {
  if (!envelope || envelope.format !== 'truebuild-encrypted-backup-v1') {
    throw new Error('Invalid encrypted backup envelope format');
  }
  const rawJson = decryptPayload(envelope.payload, 'truebuild-backup-v1', passphrase).toString('utf8');
  return JSON.parse(rawJson) as DataStore;
}
