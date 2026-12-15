import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  detectEnvPlaceholders,
  isPlaceholderValue,
  isValidEin,
} from '../server/core/envConfig.js';
import {
  signSessionToken,
  verifyAdminCredentials,
  verifySessionToken,
} from '../server/core/auth.js';
import { getMonitoringSyncStatus } from '../server/core/monitoring.js';

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];

function isolateStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-auth-test-'));
  tempDirs.push(dir);
  process.env.CREDIT_CRM_DATA_FILE = path.join(dir, 'store.json');
}

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('envConfig, auth, and monitoring', () => {
  it('detects placeholder EIN and credential strings while validating real EIN format', () => {
    isolateStore();
    assert.equal(isPlaceholderValue('XX-XXXXXXX'), true);
    assert.equal(isPlaceholderValue('changeme-secret'), true);
    assert.equal(isPlaceholderValue('placeholder_value'), true);
    assert.equal(isPlaceholderValue('88-4192041'), false);

    assert.equal(isValidEin('XX-XXXXXXX'), false);
    assert.equal(isValidEin('12-3456789'), false);
    assert.equal(isValidEin('88-4192041'), true);

    process.env.CRM_ADMIN_PASSWORD = 'changeme';
    const flagged = detectEnvPlaceholders();
    assert.deepEqual(flagged, ['CRM_ADMIN_PASSWORD']);
  });

  it('signs and verifies HMAC session tokens and rejects wrong or placeholder credentials', () => {
    isolateStore();
    process.env.CRM_ADMIN_EMAIL = 'admin@sumthin3lse-test.local';
    process.env.CRM_ADMIN_PASSWORD = 'super-valid-test-password-72';
    process.env.CRM_SESSION_SECRET = 'signing-secret-test-key-72';

    const badPass = verifyAdminCredentials('admin@sumthin3lse-test.local', 'wrong');
    assert.equal(badPass.ok, false);

    const good = verifyAdminCredentials(
      'ADMIN@SUMTHIN3LSE-TEST.LOCAL',
      'super-valid-test-password-72'
    );
    assert.equal(good.ok, true);

    const token = signSessionToken('admin@sumthin3lse-test.local');
    assert.ok(token);
    const verified = verifySessionToken(token);
    assert.equal(verified?.email, 'admin@sumthin3lse-test.local');
    assert.equal(verifySessionToken(`${token}tamper`), null);

    process.env.CRM_ADMIN_PASSWORD = 'changeme';
    const placeholderLogin = verifyAdminCredentials('admin@sumthin3lse-test.local', 'changeme');
    assert.equal(placeholderLogin.ok, false);
    if (!placeholderLogin.ok) {
      assert.equal(placeholderLogin.status, 503);
    }
  });

  it('health blockers exclude per-client EIN, monitoring, Mailjet, and LetterStream', async () => {
    isolateStore();
    const { saveClient } = await import('../server/core/dataStore.js');
    const { getClientReadiness, maskEin } = await import('../../shared/clientReadiness.js');

    const unconfigured = getMonitoringSyncStatus();
    assert.equal(unconfigured.mode, 'UNCONFIGURED');
    assert.equal(unconfigured.clientsWithEin, 0);
    assert.equal(unconfigured.clientsWithMonitoring, 0);
    assert.equal(unconfigured.productionReady, true);
    for (const b of unconfigured.blockers) {
      assert.ok(!/COMPANY_EIN|MONITORING_PROVIDER|Mailjet|LetterStream/.test(b), b);
    }

    const client: any = {
      id: 'client-test-1', firstName: 'Test', lastName: 'Client', email: 't@example.com',
      phone: '', address: '', city: '', state: '', zip: '', companyName: 'Test LLC',
      ein: '88-4192041', plan: 'A', stage: 'NEW', intakeToken: 'tok',
      creditProfile: { currentScores: {}, targetScore: 750, reportText: '', negativeItems: [], debtAccounts: [] },
      agentOutputs: {}, emailLog: [], disputes: [], notes: '',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      serviceConnections: {
        monitoring: { provider: 'IdentityIQ' },
        mailjet: { apiKey: 'test-mailjet-key', secretKey: 'test-mailjet-secret', fromEmail: 't@example.com' },
        letterstream: { apiKey: 'test-letterstream-key' },
      },
    };
    saveClient(client);
    const ready = getMonitoringSyncStatus();
    assert.equal(ready.clientsWithEin, 1);
    assert.equal(ready.clientsWithMonitoring, 1);
    assert.equal(ready.clientsWithMailjet, 1);
    assert.equal(ready.clientsWithLetterstream, 1);
    assert.equal(ready.mode, 'REPORT_PARSER');
    assert.equal(ready.productionReady, true);
    assert.deepEqual(getClientReadiness(client).missing, []);
    assert.equal(maskEin(client.ein), '**-***2041');
    assert.equal(isValidEin('99-1234567'), false);
  });
});
