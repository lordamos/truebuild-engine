import express from 'express';
import type { ProviderSettings } from '../../shared/types/credit.js';
import { getSettings, saveSettings } from '../core/dataStore.js';
import { testLetterStreamConnection } from '../core/letterstream.js';
import { testMailjetConnection } from '../core/mailer.js';

export const settingsRouter = express.Router();

// Agency profile only. EIN, credit monitoring, Mailjet, and LetterStream
// are signed up for and connected by each client on their client record.
settingsRouter.get('/', (_req, res) => {
  res.json({ success: true, data: getSettings() });
});

settingsRouter.post('/', (req, res) => {
  const current = getSettings();
  const incoming = { ...(req.body || {}) } as Partial<ProviderSettings> & Record<string, unknown>;
  const allowed: Array<keyof ProviderSettings> = ['name', 'email', 'phone', 'address', 'city', 'state', 'zip', 'companyName'];
  const clean: Partial<ProviderSettings> = {};
  for (const field of allowed) {
    if (incoming[field] !== undefined) clean[field] = incoming[field] as never;
  }
  const saved = saveSettings({ ...current, ...clean });
  res.json({ success: true, data: saved });
});

settingsRouter.post('/test-letterstream', async (_req, res) => {
  const result = await testLetterStreamConnection();
  res.status(422).json({ success: false, message: result.message, status: result.accountStatus });
});

settingsRouter.post('/test-mailjet', async (_req, res) => {
  const result = await testMailjetConnection();
  res.status(422).json({ success: false, message: result.message, status: result.status });
});
