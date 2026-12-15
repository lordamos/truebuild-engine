import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { generateDeterministicEin, validateEin } from '../shared/einGenerator.js';
import { seedDeterministicWorkspace } from '../scripts/seed.js';
import { verifyAdminCredentials } from '../server/core/auth.js';
import {
  dispatchCertifiedMailThroughPipeline,
  dispatchEmailThroughPipeline,
} from '../server/core/dispatchPipeline.js';
import { getMonitoringSyncStatus } from '../server/core/monitoring.js';
import { getDispatchEvents, getSeedRuns } from '../server/core/dataStore.js';

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];

function createTempStoreFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-seed-test-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'store.json');
  process.env.CREDIT_CRM_DATA_FILE = file;
  return file;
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

describe('deterministic seed, EIN generation, dispatch pipeline, and monitoring', () => {
  it('generates deterministic, valid IRS-prefix EINs and rejects placeholders', () => {
    const einA1 = generateDeterministicEin('ci-seed:shell');
    const einA2 = generateDeterministicEin('ci-seed:shell');
    const einB = generateDeterministicEin('ci-seed:client:vance');

    assert.equal(einA1, einA2);
    assert.notEqual(einA1, einB);
    assert.equal(validateEin(einA1).valid, true);
    assert.equal(validateEin(einB).valid, true);

    for (const invalid of ['XX-XXXXXXX', '00-0000000', '12-3456789', '07-1234567', '12345']) {
      assert.equal(validateEin(invalid).valid, false, `Expected ${invalid} to fail validation`);
    }
  });

  it('seeds shell, auth, client, and EIN idempotently with intact relationships and monitoring telemetry', async () => {
    createTempStoreFile();
    process.env.ALLOW_SIMULATED_DISPATCH = 'true';
    process.env.CRM_SESSION_SECRET = 'test-session-secret-for-seed-99';

    const first = await seedDeterministicWorkspace({
      seedKey: 'unit-seed-v1',
      mode: 'CI_AUDIT',
      simulateDispatch: true,
      adminPassword: 'SeedAdminPassword!2026',
      fixedTimestamp: '2026-12-14T00:00:00.000Z',
    });

    assert.equal(first.seedRun.integrityPassed, true);
    assert.equal(first.seedRun.counts.einsValidated, 2);
    assert.equal(first.shell.ein, '');
    assert.equal(first.clients.length, 2);
    assert.equal(first.authUser.shellId, first.shell.id);
    for (const client of first.clients) {
      assert.equal(client.shellId, first.shell.id);
      assert.equal(client.ownerUserId, first.authUser.id);
      assert.equal(client.invoice?.clientId, client.id);
      for (const letter of client.disputes) {
        assert.equal(letter.clientId, client.id);
      }
      assert.equal(validateEin(client.ein).valid, true);
    }

    // Seeded auth user works through verifyAdminCredentials
    const loginRes = verifyAdminCredentials(first.authUser.email, 'SeedAdminPassword!2026');
    assert.equal(loginRes.ok, true);

    // Re-running deterministic seed is idempotent without duplicating records
    const second = await seedDeterministicWorkspace({
      seedKey: 'unit-seed-v1',
      mode: 'CI_AUDIT',
      simulateDispatch: true,
      adminPassword: 'SeedAdminPassword!2026',
      fixedTimestamp: '2026-12-14T00:00:00.000Z',
    });
    assert.equal(second.shell.ein, first.shell.ein);
    assert.equal(second.clients[0].ein, first.clients[0].ein);

    const status = getMonitoringSyncStatus();
    assert.equal(status.integrity.passed, true);
    assert.equal(status.integrity.counts.clients, 2);
    assert.equal(getSeedRuns().length, 2);
    assert.ok(getDispatchEvents().length >= 4);
    assert.ok(status.dispatchSummary.simulated >= 2);
  });

  it('blocks simulated dispatch in production mode and records DISPATCH_FAILED monitoring events', async () => {
    createTempStoreFile();
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_SIMULATED_DISPATCH;

    const seeded = await seedDeterministicWorkspace({
      seedKey: 'prod-block-test',
      simulateDispatch: false,
      adminPassword: 'SeedAdminPassword!2026',
    });

    const emailAttempt = await dispatchEmailThroughPipeline({
      clientId: seeded.clients[0].id,
      stage: 'WELCOME',
      simulate: true,
      email: {
        toEmail: seeded.clients[0].email,
        toName: 'Marcus Vance',
        subject: 'Test',
        htmlBody: '<p>Test</p>',
      },
    });
    assert.equal(emailAttempt.result.success, false);
    assert.ok(emailAttempt.events.some((e) => e.eventType === 'DISPATCH_FAILED'));

    const mailAttempt = await dispatchCertifiedMailThroughPipeline({
      client: seeded.clients[0],
      letter: seeded.clients[0].disputes[0],
      bureau: 'Experian',
      simulate: true,
    });
    assert.equal(mailAttempt.success, false);
    assert.ok(mailAttempt.events.some((e) => e.eventType === 'DISPATCH_FAILED'));

    const status = getMonitoringSyncStatus();
    assert.ok(status.dispatchSummary.failed >= 2);
    assert.equal(status.dispatchSummary.simulated, 0);
  });
});
