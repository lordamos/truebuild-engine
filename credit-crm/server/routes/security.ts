import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import type { AuthUserRecord, StaffRole } from '../../shared/types/credit.js';
import { getRequestUser, hashPasswordScrypt, requireAdminRole } from '../core/auth.js';
import { getAuthUsers, getRawStore, replaceStore, saveAuthUser } from '../core/dataStore.js';
import { isPlaceholderValue } from '../core/envConfig.js';
import {
  DEFAULT_WORKSPACE_ID,
  applyDocumentRetentionSweep,
  createWorkspace,
  decryptEncryptedBackup,
  exportEncryptedBackup,
  listWorkspaces,
  queryAuditLogs,
  recordAuditEvent,
  redactSensitiveText,
} from '../core/security.js';

export const securityRouter = express.Router();
export const workspacesRouter = express.Router();

const VALID_ROLES = new Set<StaffRole>(['admin', 'operator', 'readonly_auditor']);

function sanitizeStaffUser(u: AuthUserRecord) {
  return {
    id: u.id,
    shellId: u.shellId,
    workspaceId: u.workspaceId || DEFAULT_WORKSPACE_ID,
    email: u.email,
    name: u.name,
    role: u.role,
    mfaEnabled: Boolean(u.mfaEnabled),
    disabled: Boolean(u.disabled),
    lastLoginAt: u.lastLoginAt || null,
    seeded: Boolean(u.seeded),
    createdAt: u.createdAt,
  };
}

// GET /api/security/staff — List staff users (credentials & MFA secrets stripped)
securityRouter.get('/staff', (_req, res) => {
  const users = getAuthUsers().map(sanitizeStaffUser);
  const roEnvConfigured = Boolean(
    process.env.READONLY_AUDITOR_EMAIL?.trim() &&
      process.env.READONLY_AUDITOR_PASSWORD?.trim() &&
      !isPlaceholderValue(process.env.READONLY_AUDITOR_PASSWORD)
  );
  res.json({
    success: true,
    data: {
      users,
      readonlyAuditorEnvConfigured: roEnvConfigured,
    },
  });
});

// POST /api/security/staff — Admin creates individual staff account
securityRouter.post('/staff', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const { email = '', name = '', role = 'operator', password = '', workspaceId = DEFAULT_WORKSPACE_ID } = req.body || {};

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanName = String(name).trim() || cleanEmail.split('@')[0];
  const cleanPassword = String(password);

  if (!cleanEmail || !cleanEmail.includes('@')) {
    return res.status(400).json({ success: false, error: 'Valid staff email is required.' });
  }
  if (!VALID_ROLES.has(role as StaffRole)) {
    return res.status(400).json({ success: false, error: 'Invalid staff role.' });
  }
  if (cleanPassword.length < 8 || isPlaceholderValue(cleanPassword)) {
    return res.status(400).json({ success: false, error: 'Password must be at least 8 non-placeholder characters.' });
  }
  const existing = getAuthUsers().find((u) => u.email.toLowerCase() === cleanEmail);
  if (existing) {
    return res.status(409).json({ success: false, error: 'A staff account with that email already exists.' });
  }

  const created: AuthUserRecord = {
    id: `staff-${uuidv4().slice(0, 8)}`,
    shellId: 'shell-sumthin3lse-global',
    workspaceId: String(workspaceId || DEFAULT_WORKSPACE_ID),
    email: cleanEmail,
    name: cleanName,
    role: role as StaffRole,
    passwordHash: hashPasswordScrypt(cleanPassword),
    mfaEnabled: false,
    disabled: false,
    createdAt: new Date().toISOString(),
  };
  saveAuthUser(created);

  recordAuditEvent({
    workspaceId: created.workspaceId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'STAFF_CREATED',
    resourceType: 'AUTH',
    resourceId: created.id,
    summary: `Created ${created.role} staff account for ${created.email}`,
    ip: req.ip,
  });

  res.status(201).json({ success: true, data: sanitizeStaffUser(created) });
});

// PATCH /api/security/staff/:userId — Admin modifies role/status/workspace/password
securityRouter.patch('/staff/:userId', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const existing = getAuthUsers().find((u) => u.id === req.params.userId);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Staff user not found.' });
  }
  const { role, disabled, name, workspaceId, password } = req.body || {};
  const next: AuthUserRecord = { ...existing };

  if (role !== undefined) {
    if (!VALID_ROLES.has(role as StaffRole)) {
      return res.status(400).json({ success: false, error: 'Invalid staff role.' });
    }
    next.role = role as StaffRole;
  }
  if (typeof disabled === 'boolean') next.disabled = disabled;
  if (typeof name === 'string' && name.trim()) next.name = name.trim();
  if (typeof workspaceId === 'string' && workspaceId.trim()) next.workspaceId = workspaceId.trim();
  if (typeof password === 'string' && password.length > 0) {
    if (password.length < 8 || isPlaceholderValue(password)) {
      return res.status(400).json({ success: false, error: 'Password must be >= 8 non-placeholder characters.' });
    }
    next.passwordHash = hashPasswordScrypt(password);
  }

  saveAuthUser(next);
  recordAuditEvent({
    workspaceId: next.workspaceId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'STAFF_UPDATED',
    resourceType: 'AUTH',
    resourceId: next.id,
    summary: `Updated staff account ${next.email} (role=${next.role}, disabled=${Boolean(next.disabled)})`,
    ip: req.ip,
  });

  res.json({ success: true, data: sanitizeStaffUser(next) });
});

// DELETE /api/security/staff/:userId
securityRouter.delete('/staff/:userId', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const store = getRawStore();
  const users = store.users || [];
  const target = users.find((u) => u.id === req.params.userId);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Staff user not found.' });
  }
  if (target.email.toLowerCase() === actor.email.toLowerCase()) {
    return res.status(400).json({ success: false, error: 'Cannot delete the currently signed-in account.' });
  }
  store.users = users.filter((u) => u.id !== target.id);
  replaceStore(store);

  recordAuditEvent({
    workspaceId: target.workspaceId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'STAFF_DELETED',
    resourceType: 'AUTH',
    resourceId: target.id,
    summary: `Deleted staff account ${target.email}`,
    ip: req.ip,
  });
  res.json({ success: true });
});

// GET /api/security/audit-logs
securityRouter.get('/audit-logs', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const resourceType = typeof req.query.resourceType === 'string' ? req.query.resourceType : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 100;
  res.json({
    success: true,
    data: queryAuditLogs({ workspaceId, resourceType, limit }),
  });
});

// POST /api/security/redact-preview — Redact arbitrary snippet for verification/UI testing
securityRouter.post('/redact-preview', (req, res) => {
  const text = String(req.body?.text || '');
  res.json({ success: true, data: redactSensitiveText(text) });
});

// POST /api/security/retention/sweep — Apply document retention policy across stored docs
securityRouter.post('/retention/sweep', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const days = Math.max(30, Number(req.body?.retentionDays) || 2555);
  const result = applyDocumentRetentionSweep(days);
  recordAuditEvent({
    workspaceId: actor.workspaceId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'RETENTION_SWEEP',
    resourceType: 'DOCUMENT',
    resourceId: 'ALL',
    summary: `Applied ${days}-day document retention policy (${result.scannedDocs} scanned, ${result.archivedExpiredCount} archived)`,
    ip: req.ip,
  });
  res.json({ success: true, data: { retentionDays: days, ...result } });
});

// POST /api/security/backup/export — Export AES-256-GCM encrypted store snapshot
securityRouter.post('/backup/export', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const passphrase = typeof req.body?.passphrase === 'string' && req.body.passphrase.trim() ? req.body.passphrase.trim() : undefined;
  const envelope = exportEncryptedBackup(passphrase);
  recordAuditEvent({
    workspaceId: actor.workspaceId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'BACKUP_EXPORTED',
    resourceType: 'BACKUP',
    resourceId: envelope.payload.sha256.slice(0, 12),
    summary: `Exported AES-256-GCM encrypted backup (${envelope.clientCount} clients, ${envelope.documentCount} docs)`,
    ip: req.ip,
  });
  res.json({ success: true, data: envelope });
});

// POST /api/security/backup/verify — Verify decryptability and integrity checksum without mutating state
securityRouter.post('/backup/verify', requireAdminRole, (req, res) => {
  try {
    const passphrase = typeof req.body?.passphrase === 'string' && req.body.passphrase.trim() ? req.body.passphrase.trim() : undefined;
    const envelope = req.body?.envelope;
    const decoded = decryptEncryptedBackup(envelope, passphrase);
    res.json({
      success: true,
      data: {
        verified: true,
        version: decoded.version,
        clients: decoded.clients?.length || 0,
        workspaces: decoded.workspaces?.length || 0,
      },
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err?.message || 'Backup verification failed.',
    });
  }
});

// GET /api/workspaces
workspacesRouter.get('/', (_req, res) => {
  res.json({ success: true, data: listWorkspaces() });
});

// POST /api/workspaces
workspacesRouter.post('/', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const name = String(req.body?.name || '').trim();
  if (!name || name.length < 2) {
    return res.status(400).json({ success: false, error: 'Workspace name is required.' });
  }
  const ws = createWorkspace({
    name,
    slug: req.body?.slug ? String(req.body.slug) : undefined,
    brandTitle: req.body?.brandTitle ? String(req.body.brandTitle) : undefined,
    retentionDays: req.body?.retentionDays ? Number(req.body.retentionDays) : undefined,
  });
  recordAuditEvent({
    workspaceId: ws.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'WORKSPACE_CREATED',
    resourceType: 'WORKSPACE',
    resourceId: ws.id,
    summary: `Created isolated agency workspace "${ws.name}"`,
    ip: req.ip,
  });
  res.status(201).json({ success: true, data: ws });
});
