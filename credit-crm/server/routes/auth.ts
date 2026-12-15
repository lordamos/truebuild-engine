import express from 'express';
import {
  clearSessionCookie,
  extractSessionFromRequest,
  isAuthRequired,
  requireCrmAuth,
  setSessionCookie,
  signSessionToken,
  verifyAdminCredentials,
} from '../core/auth.js';
import { isDemoModeEnabled, isSimulatedDispatchAllowed } from '../core/envConfig.js';

export const authRouter = express.Router();

// GET /api/auth/status
authRouter.get('/status', (req, res) => {
  const authRequired = isAuthRequired();
  const demoEnabled = isDemoModeEnabled();
  const simulatedDispatchAllowed = isSimulatedDispatchAllowed();
  if (!authRequired) {
    return res.json({
      success: true,
      data: {
        authRequired: false,
        authenticated: true,
        demoEnabled,
        simulatedDispatchAllowed,
        user: { email: 'local-preview@sumthin3lse.com', role: 'admin' },
      },
    });
  }

  const user = extractSessionFromRequest(req);
  return res.json({
    success: true,
    data: {
      authRequired: true,
      authenticated: Boolean(user),
      demoEnabled,
      simulatedDispatchAllowed,
      user: user ? { email: user.email, role: user.role } : null,
    },
  });
});

// POST /api/auth/login
authRouter.post('/login', (req, res) => {
  if (!isAuthRequired()) {
    return res.json({
      success: true,
      data: {
        authRequired: false,
        email: 'local-preview@sumthin3lse.com',
      },
    });
  }

  const { email = '', password = '' } = req.body || {};
  const result = verifyAdminCredentials(String(email), String(password));
  if (!result.ok) {
    return res.status(result.status).json({ success: false, error: result.error });
  }

  const token = signSessionToken(result.email);
  if (!token) {
    return res.status(503).json({ success: false, error: 'Session signing is unavailable.' });
  }

  setSessionCookie(req, res, token);
  return res.json({
    success: true,
    data: {
      email: result.email,
      role: 'admin',
      token,
    },
  });
});

// POST /api/auth/logout
authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  return res.json({ success: true });
});

// GET /api/auth/me
authRouter.get('/me', requireCrmAuth, (req, res) => {
  const authRequired = isAuthRequired();
  if (!authRequired) {
    return res.json({
      success: true,
      data: { email: 'local-preview@sumthin3lse.com', role: 'admin' },
    });
  }
  const user = extractSessionFromRequest(req);
  return res.json({
    success: true,
    data: user ? { email: user.email, role: user.role } : null,
  });
});
