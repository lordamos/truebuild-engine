import express from 'express';
import type { ProviderSettings } from '../../shared/types/credit.js';
import { getSettings, saveSettings } from '../core/dataStore.js';
import { testLetterStreamConnection } from '../core/letterstream.js';
import { testMailjetConnection } from '../core/mailer.js';
import { isPlaceholderValue } from '../core/envConfig.js';
import { validateEin } from '../../shared/einGenerator.js';

export const settingsRouter = express.Router();

const SECRET_FIELDS: Array<keyof ProviderSettings> = [
  'mailjetSecretKey',
  'letterstreamApiSecret',
  'monitoringApiKey',
  'monitoringApiSecret',
];

function maskSettings(settings: ProviderSettings): ProviderSettings {
  const masked: ProviderSettings = { ...settings };
  for (const field of SECRET_FIELDS) {
    if (masked[field]) {
      (masked as any)[field] = '***masked***';
    }
  }
  return masked;
}

settingsRouter.get('/', (_req, res) => {
  const settings = getSettings();
  res.json({
    success: true,
    data: maskSettings(settings),
  });
});

settingsRouter.post('/', (req, res) => {
  const current = getSettings();
  const incoming = { ...(req.body || {}) };

  if (incoming.ein !== undefined && String(incoming.ein).trim() !== '') {
    const einCheck = validateEin(String(incoming.ein));
    if (!einCheck.valid) {
      return res.status(400).json({
        success: false,
        error: einCheck.reason || 'Invalid or placeholder EIN.',
      });
    }
    incoming.ein = einCheck.formatted;
  } else if (incoming.ein && isPlaceholderValue(String(incoming.ein))) {
    return res.status(400).json({
      success: false,
      error: 'Placeholder EIN values (e.g. XX-XXXXXXX) are not permitted.',
    });
  }

  for (const field of SECRET_FIELDS) {
    if (incoming[field] === '***masked***') {
      incoming[field] = current[field];
    }
  }

  const saved = saveSettings({ ...current, ...incoming });
  res.json({
    success: true,
    data: maskSettings(saved),
  });
});

settingsRouter.post('/test-letterstream', async (_req, res) => {
  const settings = getSettings();
  const result = await testLetterStreamConnection(settings);
  res.status(result.success ? 200 : 422).json({
    success: result.success,
    message: result.message,
    status: result.accountStatus,
  });
});

settingsRouter.post('/test-mailjet', async (_req, res) => {
  const result = await testMailjetConnection();
  res.status(result.success ? 200 : 422).json({
    success: result.success,
    message: result.message,
    status: result.status,
  });
});
