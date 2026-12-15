import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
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

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
});

describe('envConfig, auth, and monitoring', () => {
  it('detects placeholder EIN and credential strings while validating real EIN format', () => {
    assert.equal(isPlaceholderValue('XX-XXXXXXX'), true);
    assert.equal(isPlaceholderValue('changeme-secret'), true);
    assert.equal(isPlaceholderValue('placeholder_value'), true);
    assert.equal(isPlaceholderValue('88-4192041'), false);

    assert.equal(isValidEin('XX-XXXXXXX'), false);
    assert.equal(isValidEin('12-3456789'), false);
    assert.equal(isValidEin('88-4192041'), true);

    process.env.COMPANY_EIN = 'XX-XXXXXXX';
    process.env.MONITORING_PROVIDER = 'IdentityIQ';
    const flagged = detectEnvPlaceholders();
    assert.deepEqual(flagged, ['COMPANY_EIN']);
  });

  it('signs and verifies HMAC session tokens and rejects wrong or placeholder credentials', () => {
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

  it('computes monitoring sync readiness from non-placeholder env config', () => {
    delete process.env.MONITORING_PROVIDER;
    delete process.env.MONITORING_API_KEY;
    delete process.env.COMPANY_EIN;

    const unconfigured = getMonitoringSyncStatus();
    assert.equal(unconfigured.mode, 'UNCONFIGURED');
    assert.equal(unconfigured.einConfigured, false);
    assert.equal(unconfigured.syncReady, false);

    process.env.MONITORING_PROVIDER = 'IdentityIQ';
    process.env.COMPANY_EIN = '88-4192041';
    const parserReady = getMonitoringSyncStatus();
    assert.equal(parserReady.provider, 'IdentityIQ');
    assert.equal(parserReady.mode, 'REPORT_PARSER');
    assert.equal(parserReady.einConfigured, true);
    assert.equal(parserReady.syncReady, true);
    assert.equal(parserReady.placeholderDetected, false);
  });
});
