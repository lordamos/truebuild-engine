import express from 'express';
import {
  clearSessionCookie,
  ensureWritableUserRecord,
  extractSessionFromRequest,
  findAuthUserForSession,
  getRequestUser,
  isAuthRequired,
  requireCrmAuth,
  requireWriteRole,
  setSessionCookie,
  signSessionToken,
  verifyMfaChallengeToken,
  verifyStaffCredentials,
  verifyStaffMfaChallenge,
} from '../core/auth.js';
import { saveAuthUser } from '../core/dataStore.js';
import { isDemoModeEnabled, isPlaceholderValue, isSimulatedDispatchAllowed } from '../core/envConfig.js';
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecret,
  recordAuditEvent,
  verifyTotpToken,
} from '../core/security.js';

export const authRouter = express.Router();

// GET /api/auth/status
authRouter.get('/status', (req, res) => {
  const authRequired = isAuthRequired();
  const demoEnabled = isDemoModeEnabled();
  const simulatedDispatchAllowed = isSimulatedDispatchAllowed();
  const readonlyAuditorConfigured = Boolean(
    process.env.READONLY_AUDITOR_EMAIL?.trim() &&
      process.env.READONLY_AUDITOR_PASSWORD?.trim() &&
      !isPlaceholderValue(process.env.READONLY_AUDITOR_PASSWORD)
  );

  const sessionUser = extractSessionFromRequest(req);
  if (!authRequired && !sessionUser) {
    return res.json({
      success: true,
      data: {
        authRequired: false,
        authenticated: true,
        demoEnabled,
        simulatedDispatchAllowed,
        readonlyAuditorConfigured,
        user: {
          email: 'local-preview@sumthin3lse.com',
          name: 'Local Operator',
          role: 'admin',
          workspaceId: 'ws-default',
          mfaEnabled: false,
        },
      },
    });
  }

  const stored = sessionUser ? findAuthUserForSession(sessionUser.email) : undefined;
  return res.json({
    success: true,
    data: {
      authRequired: true,
      authenticated: Boolean(sessionUser),
      demoEnabled,
      simulatedDispatchAllowed,
      readonlyAuditorConfigured,
      user: sessionUser
        ? {
            email: sessionUser.email,
            name: sessionUser.name || stored?.name || sessionUser.email,
            role: sessionUser.role,
            workspaceId: sessionUser.workspaceId || stored?.workspaceId || 'ws-default',
            mfaEnabled: Boolean(stored?.mfaEnabled),
          }
        : null,
    },
  });
});

// POST /api/auth/login
authRouter.post('/login', (req, res) => {
  const { email = '', password = '', totpCode = '', mfaChallengeToken = '' } = req.body || {};

  if (!isAuthRequired()) {
    if (!email || !password) {
      return res.json({
        success: true,
        data: {
          authRequired: false,
          email: 'local-preview@sumthin3lse.com',
          role: 'admin',
          workspaceId: 'ws-default',
        },
      });
    }
  }

  let resolvedEmail = String(email);
  let resolvedName = '';
  let resolvedRole: 'admin' | 'operator' | 'readonly_auditor' = 'admin';
  let resolvedWorkspaceId = 'ws-default';
  let mfaVerified = false;

  if (mfaChallengeToken && totpCode && !password) {
    const challenge = verifyMfaChallengeToken(String(mfaChallengeToken));
    if (!challenge) {
      return res.status(401).json({ success: false, error: 'MFA challenge expired. Sign in again.' });
    }
    const stored = findAuthUserForSession(challenge.email);
    if (!stored || !stored.mfaEnabled || !stored.mfaSecretEnc) {
      return res.status(401).json({ success: false, error: 'MFA enrollment not found.' });
    }
    const secret = decryptMfaSecret(stored.mfaSecretEnc);
    if (!verifyTotpToken(secret, String(totpCode))) {
      recordAuditEvent({
        workspaceId: stored.workspaceId,
        actorEmail: stored.email,
        actorRole: stored.role,
        action: 'AUTH_MFA_FAILED',
        resourceType: 'AUTH',
        resourceId: stored.email,
        summary: 'Failed MFA verification code attempt',
        ip: req.ip,
      });
      return res.status(401).json({
        success: false,
        mfaRequired: true,
        mfaChallengeToken: String(mfaChallengeToken),
        error: 'Invalid authenticator code.',
      });
    }
    resolvedEmail = stored.email;
    resolvedName = stored.name;
    resolvedRole = stored.role;
    resolvedWorkspaceId = stored.workspaceId || 'ws-default';
    mfaVerified = true;
  } else {
    const result = verifyStaffCredentials(String(email), String(password));
    if (!result.ok) {
      recordAuditEvent({
        actorEmail: String(email || 'unknown'),
        actorRole: 'system',
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'AUTH',
        resourceId: String(email || 'unknown'),
        summary: `Failed sign-in attempt (${result.error})`,
        ip: req.ip,
      });
      return res.status(result.status).json({ success: false, error: result.error });
    }

    const mfaCheck = verifyStaffMfaChallenge(result, totpCode ? String(totpCode) : undefined);
    if (!mfaCheck.ok) {
      return res.status(401).json({
        success: false,
        mfaRequired: true,
        mfaChallengeToken: mfaCheck.challengeToken,
        error: mfaCheck.error,
      });
    }

    resolvedEmail = result.email;
    resolvedName = result.name;
    resolvedRole = result.role;
    resolvedWorkspaceId = result.workspaceId;
    mfaVerified = result.mfaEnabled;

    if (result.userId) {
      const stored = findAuthUserForSession(result.email);
      if (stored) {
        saveAuthUser({ ...stored, lastLoginAt: new Date().toISOString() });
      }
    }
  }

  const token = signSessionToken(resolvedEmail, {
    role: resolvedRole,
    name: resolvedName,
    workspaceId: resolvedWorkspaceId,
    mfaVerified,
  });
  if (!token) {
    return res.status(503).json({ success: false, error: 'Session signing is unavailable.' });
  }

  setSessionCookie(req, res, token);
  recordAuditEvent({
    workspaceId: resolvedWorkspaceId,
    actorEmail: resolvedEmail,
    actorRole: resolvedRole,
    action: 'AUTH_LOGIN_SUCCESS',
    resourceType: 'AUTH',
    resourceId: resolvedEmail,
    summary: `Signed in as ${resolvedRole}${mfaVerified ? ' (MFA verified)' : ''}`,
    ip: req.ip,
  });

  return res.json({
    success: true,
    data: {
      email: resolvedEmail,
      name: resolvedName,
      role: resolvedRole,
      workspaceId: resolvedWorkspaceId,
      mfaVerified,
      token,
    },
  });
});

// POST /api/auth/logout
authRouter.post('/logout', (req, res) => {
  const user = extractSessionFromRequest(req);
  if (user) {
    recordAuditEvent({
      workspaceId: user.workspaceId,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'AUTH_LOGOUT',
      resourceType: 'AUTH',
      resourceId: user.email,
      summary: 'Signed out',
      ip: req.ip,
    });
  }
  clearSessionCookie(res);
  return res.json({ success: true });
});

// GET /api/auth/me
authRouter.get('/me', requireCrmAuth, (req, res) => {
  const user = getRequestUser(req);
  const stored = findAuthUserForSession(user.email);
  return res.json({
    success: true,
    data: {
      email: user.email,
      name: user.name || stored?.name || user.email,
      role: user.role,
      workspaceId: user.workspaceId || stored?.workspaceId || 'ws-default',
      mfaEnabled: Boolean(stored?.mfaEnabled),
    },
  });
});

// POST /api/auth/mfa/setup
authRouter.post('/mfa/setup', requireCrmAuth, requireWriteRole, (req, res) => {
  const user = getRequestUser(req);
  const { secret, otpauthUrl } = generateTotpSecret(user.email);
  const pendingSecretEnc = encryptMfaSecret(secret);
  return res.json({
    success: true,
    data: {
      secret,
      otpauthUrl,
      pendingSecretEnc,
    },
  });
});

// POST /api/auth/mfa/enable
authRouter.post('/mfa/enable', requireCrmAuth, requireWriteRole, (req, res) => {
  const user = getRequestUser(req);
  const { secret, totpCode } = req.body || {};
  if (!secret || !totpCode) {
    return res.status(400).json({ success: false, error: 'Secret and 6-digit totpCode are required.' });
  }
  if (!verifyTotpToken(String(secret), String(totpCode))) {
    return res.status(400).json({ success: false, error: 'Invalid 6-digit authenticator code.' });
  }
  const record = ensureWritableUserRecord(user);
  saveAuthUser({
    ...record,
    mfaEnabled: true,
    mfaSecretEnc: encryptMfaSecret(String(secret).trim()),
  });
  recordAuditEvent({
    workspaceId: user.workspaceId,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'MFA_ENABLED',
    resourceType: 'AUTH',
    resourceId: user.email,
    summary: 'Enabled TOTP multifactor authentication',
    ip: req.ip,
  });
  return res.json({ success: true, data: { mfaEnabled: true } });
});

// POST /api/auth/mfa/disable
authRouter.post('/mfa/disable', requireCrmAuth, requireWriteRole, (req, res) => {
  const user = getRequestUser(req);
  const record = findAuthUserForSession(user.email);
  if (!record || !record.mfaEnabled || !record.mfaSecretEnc) {
    return res.json({ success: true, data: { mfaEnabled: false } });
  }
  const { totpCode } = req.body || {};
  const secret = decryptMfaSecret(record.mfaSecretEnc);
  if (!totpCode || !verifyTotpToken(secret, String(totpCode))) {
    return res.status(400).json({ success: false, error: 'Valid 6-digit totpCode required to disable MFA.' });
  }
  saveAuthUser({
    ...record,
    mfaEnabled: false,
    mfaSecretEnc: undefined,
  });
  recordAuditEvent({
    workspaceId: user.workspaceId,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'MFA_DISABLED',
    resourceType: 'AUTH',
    resourceId: user.email,
    summary: 'Disabled TOTP multifactor authentication',
    ip: req.ip,
  });
  return res.json({ success: true, data: { mfaEnabled: false } });
});
