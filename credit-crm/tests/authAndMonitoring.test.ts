import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  detectEnvPlaceholders,
  isDemoModeEnabled,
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
    process.env.WEBHOOK_SIGNING_SECRET = 'dev-webhook-secret-change-in-prod';
    process.env.TRUEBUILD_ENCRYPTION_KEY = 'placeholder-key';
    const flagged = detectEnvPlaceholders();
    assert.deepEqual(flagged, [
      'CRM_ADMIN_PASSWORD',
      'WEBHOOK_SIGNING_SECRET',
      'TRUEBUILD_ENCRYPTION_KEY',
    ]);

    delete process.env.ALLOW_DEMO_MODE;
    process.env.NODE_ENV = 'development';
    assert.equal(isDemoModeEnabled(), false);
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
    const { getClientReadiness, maskEin } = await import('../shared/clientReadiness.js');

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

  it('renders real consumer identity with zero bracket placeholders in inquiry and v3 dispute drafts', async () => {
    isolateStore();
    const { saveClient } = await import('../server/core/dataStore.js');
    const { runAgent } = await import('../server/core/agentRunner.js');
    const { runV3ParallelResolution } = await import('../server/core/v3Engine.js');

    const baseClient: any = {
      id: 'client-no-placeholders',
      firstName: 'Jordan',
      lastName: 'Rivera',
      email: 'jordan@example.org',
      phone: '5125550199',
      address: '450 Congress Ave',
      city: 'Austin',
      state: 'TX',
      zip: '78701',
      companyName: 'Rivera Consulting LLC',
      ein: '88-4192041',
      plan: 'A',
      stage: 'DISPUTING',
      intakeToken: 'tok-live',
      creditProfile: {
        currentScores: { equifax: 640, experian: 645, transunion: 638 },
        targetScore: 760,
        reportText: '',
        negativeItems: [
          {
            id: 'neg-inq-1',
            type: 'INQUIRY',
            creditor: 'Unknown Auto Finance',
            bureau: 'Experian',
            dateOpened: '2026-08-12',
            balance: 0,
            status: 'Unverified Inquiry',
          },
          {
            id: 'neg-col-1',
            type: 'COLLECTION',
            creditor: 'Example Recovery Partners',
            bureau: 'Equifax',
            accountNumber: '****9182',
            balance: 620,
            status: 'Open Collection',
          },
        ],
        debtAccounts: [],
      },
      agentOutputs: {},
      emailLog: [],
      disputes: [],
      notes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    saveClient(baseClient);

    const inquiryRes = await runAgent(baseClient, 'INQUIRY_MINIMIZER');
    assert.ok(inquiryRes.letters && inquiryRes.letters.length === 1);
    const inqBody = inquiryRes.letters[0].content;
    assert.match(inqBody, /Jordan Rivera/);
    assert.match(inqBody, /450 Congress Ave/);
    assert.match(inqBody, /Austin, TX 78701/);
    assert.doesNotMatch(inqBody, /\[Your Name\]|\[Your Address\]|\[City, State, Zip\]/);

    const v3Out = await runV3ParallelResolution({ ...baseClient, address: '', city: '', state: '', zip: '' });
    assert.ok(v3Out.draftsCreated >= 1);
    for (const letter of v3Out.client.disputes) {
      assert.doesNotMatch(
        letter.content,
        /\[Consumer Address\]|\[CONSUMER NAME \/ ADDRESS\]|\[CONSUMER SIGNATURE\]|\[Your Name\]|\[Your Address\]|\[City, State, Zip\]/
      );
    }
  });
});
