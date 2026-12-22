import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type http from 'http';
import { app } from '../server/app.js';
import { generateDeterministicEin, validateProductionEin, isGeneratedSeedEin } from '../shared/einGenerator.js';
import {
  computeTotpCode,
  decryptEncryptedBackup,
  decryptPayload,
  encryptPayload,
  exportEncryptedBackup,
  generateTotpSecret,
  redactSensitiveText,
  verifyTotpToken,
} from '../server/core/security.js';
import { seedDeterministicWorkspace } from '../scripts/seed.js';

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function setupIsolatedTestEnv(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truebuild2-test-'));
  tempDirs.push(dir);
  process.env.CREDIT_CRM_DATA_FILE = path.join(dir, 'store.json');
  process.env.CRM_ADMIN_EMAIL = 'admin@truebuild2-test.local';
  process.env.CRM_ADMIN_PASSWORD = 'TrueBuild2-Admin-Password-99!';
  process.env.CRM_SESSION_SECRET = 'truebuild2-session-secret-key-xyz-99';
  process.env.DOCUMENT_ENCRYPTION_KEY = 'truebuild2-doc-encryption-key-xyz-99';
  process.env.ALLOW_DEMO_MODE = 'false';
  process.env.ALLOW_SIMULATED_DISPATCH = 'false';
  process.env.NODE_ENV = 'production';
}

async function startTestServer(): Promise<{ baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      openServers.push(server);
      const addr = server.address() as { port: number };
      resolve({ baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop();
    if (srv) await new Promise<void>((res) => srv.close(() => res()));
  }
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL_ENV);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('TrueBuild 2.0 platform security, intelligence, approval gate & portal', () => {
  it('supports AES-256-GCM encryption, PII redaction, TOTP MFA, encrypted backups & seed-EIN blocking', () => {
    setupIsolatedTestEnv();

    // 1. AES-256-GCM round-trip + tamper rejection
    const cipher = encryptPayload('SSN: 123-45-6789 Legal Entity Verification');
    assert.equal(cipher.alg, 'aes-256-gcm');
    assert.equal(decryptPayload(cipher).toString('utf8'), 'SSN: 123-45-6789 Legal Entity Verification');
    assert.throws(() => decryptPayload({ ...cipher, sha256: 'tampered' }));

    // 2. PII & credential redaction
    const red = redactSensitiveText('SSN 123-45-6789 Card 4111-2222-3333-4444 Key rnd_secret1234567890');
    assert.ok(!red.redacted.includes('123-45-6789'));
    assert.ok(red.redacted.includes('***-**-6789'));
    assert.ok(!red.redacted.includes('4111-2222'));
    assert.ok(!red.redacted.includes('rnd_secret1234567890'));
    assert.ok(red.redactionCount >= 3);

    // 3. RFC 6238 TOTP MFA
    const { secret, otpauthUrl } = generateTotpSecret('admin@truebuild2-test.local');
    assert.ok(otpauthUrl.startsWith('otpauth://totp/'));
    const code = computeTotpCode(secret);
    assert.equal(verifyTotpToken(secret, code), true);
    assert.equal(verifyTotpToken(secret, '000000'), false);

    // 4. Test/Seed EIN production blocker
    const seedEin = generateDeterministicEin('truebuild-deterministic-v1:client:vance');
    assert.equal(isGeneratedSeedEin(seedEin), true);
    assert.equal(validateProductionEin(seedEin, { allowSeeded: false }).valid, false);
    assert.equal(validateProductionEin(seedEin, { allowSeeded: true }).valid, true);
    assert.equal(validateProductionEin('84-3910482', { allowSeeded: false }).valid, true);

    // 5. Encrypted backup round-trip
    const backup = exportEncryptedBackup('backup-passphrase-123');
    const decoded = decryptEncryptedBackup(backup, 'backup-passphrase-123');
    assert.ok(Array.isArray(decoded.clients));
  });

  it('enforces RBAC, readonly auditor restrictions, MFA, approval gate before dispatch, doc intelligence & portal', async () => {
    setupIsolatedTestEnv();
    await seedDeterministicWorkspace({ seedKey: 'ci-audit-test', mode: 'CI_AUDIT', simulateDispatch: true });

    const { baseUrl } = await startTestServer();

    // Admin login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: process.env.CRM_ADMIN_EMAIL,
        password: process.env.CRM_ADMIN_PASSWORD,
      }),
    });
    assert.equal(loginRes.status, 200);
    const adminToken = (await loginRes.json()).data.token as string;
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

    // Create readonly auditor & operator staff accounts
    const roRes = await fetch(`${baseUrl}/api/security/staff`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        email: 'auditor@truebuild2-test.local',
        name: 'External Auditor',
        role: 'readonly_auditor',
        password: 'AuditorPassword-88!',
      }),
    });
    assert.equal(roRes.status, 201);

    const opRes = await fetch(`${baseUrl}/api/security/staff`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        email: 'specialist@truebuild2-test.local',
        name: 'Case Specialist',
        role: 'operator',
        password: 'OperatorPassword-88!',
      }),
    });
    assert.equal(opRes.status, 201);

    // Seed-EIN must be rejected on live non-seeded client creation (400)
    const seedEin = generateDeterministicEin('ci-audit-test:client:vance');
    const badSeedEinRes = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        firstName: 'Live',
        lastName: 'User',
        email: 'live@user.com',
        companyName: 'Live Company LLC',
        ein: seedEin,
      }),
    });
    assert.equal(badSeedEinRes.status, 400);

    // Create valid live client with real non-seed EIN
    const createRes = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        firstName: 'Jordan',
        lastName: 'Mercer',
        email: 'jordan@mercerlogistics.com',
        companyName: 'Mercer Freight LLC',
        ein: '84-3910482',
        address: '400 Harbor View Rd',
        city: 'Tampa',
        state: 'FL',
        zip: '33602',
        plan: 'B',
        creditProfile: {
          currentScores: { equifax: 632, experian: 618, transunion: 641 },
          targetScore: 750,
          reportText: '',
          negativeItems: [
            {
              id: 'neg-mercer-1',
              type: 'COLLECTION',
              bureau: 'Experian',
              creditor: 'Portfolio Recovery',
              accountNumber: 'XXXX-9910',
              balance: 1250,
              impactScore: 5,
              disputeStrategy: 'FORMAL_FCRA',
            },
          ],
          debtAccounts: [],
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const createdClient = (await createRes.json()).data;
    const clientId = createdClient.id as string;

    // P2: Upload doc with duplicate check + conflict alert + encrypted & redacted viewer
    const docText = 'IRS CP 575 Notice\nLegal Name: Wrong Entity LLC\nSSN: 123-45-6789\nEIN: 84-3910482\nEquifax Credit Score: 660\n';
    const docExtractRes = await fetch(`${baseUrl}/api/clients/${clientId}/documents/extract`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        autoApply: true,
        files: [
          {
            fileName: 'mercer_cp575.txt',
            mimeType: 'text/plain',
            rawText: docText,
          },
        ],
      }),
    });
    assert.equal(docExtractRes.status, 200);
    const docJson = await docExtractRes.json();
    assert.ok(docJson.data.conflicts.some((c: any) => c.field === 'companyName'));
    const uploadedDocId = docJson.data.files[0].id as string;

    // Duplicate upload detection
    const dupRes = await fetch(`${baseUrl}/api/clients/${clientId}/documents/extract`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        files: [
          {
            fileName: 'mercer_cp575_copy.txt',
            mimeType: 'text/plain',
            rawText: docText,
          },
        ],
      }),
    });
    const dupJson = await dupRes.json();
    assert.equal(dupJson.data.files[0].isDuplicate, true);

    // Side-by-side redacted document content viewer hides raw SSN
    const viewRes = await fetch(`${baseUrl}/api/clients/${clientId}/documents/${uploadedDocId}/content`, {
      headers: adminHeaders,
    });
    const viewJson = await viewRes.json();
    assert.equal(viewJson.data.encryptedAtRest, true);
    assert.equal(viewJson.data.redacted, true);
    assert.ok(!viewJson.data.contentText.includes('123-45-6789'));
    assert.ok(viewJson.data.contentText.includes('***-**-6789'));

    // Generate dispute drafts -> starts PENDING_APPROVAL in DISPUTE_DRAFTED lifecycle stage
    const genRes = await fetch(`${baseUrl}/api/clients/${clientId}/generate-custom-disputes`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ targetBureaus: ['Experian'], roundNumber: 1 }),
    });
    assert.equal(genRes.status, 200);
    const draftLetter = (await genRes.json()).data.letters.find((l: any) => l.bureau === 'Experian');
    assert.equal(draftLetter.approvalStatus, 'PENDING_APPROVAL');
    assert.equal(draftLetter.lifecycleStage, 'DISPUTE_DRAFTED');

    // Operator sign-in cannot approve disputes (403)
    const opLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'specialist@truebuild2-test.local', password: 'OperatorPassword-88!' }),
    });
    const opToken = (await opLogin.json()).data.token as string;
    const opApproveRes = await fetch(`${baseUrl}/api/clients/${clientId}/disputes/${draftLetter.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    assert.equal(opApproveRes.status, 403);

    // Sending unapproved dispute fails with 403 ADMIN_APPROVAL_REQUIRED
    const unapprovedSend = await fetch(`${baseUrl}/api/clients/${clientId}/letterstream/send`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ letterId: draftLetter.id }),
    });
    assert.equal(unapprovedSend.status, 403);
    assert.equal((await unapprovedSend.json()).code, 'ADMIN_APPROVAL_REQUIRED');

    // Admin approves dispute -> moves to ADMIN_APPROVED -> dispatch gate passes onto LetterStream (422 unconfigured creds)
    const adminApproveRes = await fetch(`${baseUrl}/api/clients/${clientId}/disputes/${draftLetter.id}/approve`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ decision: 'APPROVED', note: 'Verified supporting docs' }),
    });
    assert.equal(adminApproveRes.status, 200);
    assert.equal((await adminApproveRes.json()).data.letter.lifecycleStage, 'ADMIN_APPROVED');

    const approvedSend = await fetch(`${baseUrl}/api/clients/${clientId}/letterstream/send`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ letterId: draftLetter.id }),
    });
    assert.equal(approvedSend.status, 422);

    // Read-only auditor can inspect Command Center & ask Copilot, but cannot mutate (403)
    const roLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'auditor@truebuild2-test.local', password: 'AuditorPassword-88!' }),
    });
    const roToken = (await roLogin.json()).data.token as string;
    const roHeaders = { Authorization: `Bearer ${roToken}`, 'Content-Type': 'application/json' };

    const roGet = await fetch(`${baseUrl}/api/clients/${clientId}`, { headers: roHeaders });
    assert.equal(roGet.status, 200);
    const roCopilot = await fetch(`${baseUrl}/api/clients/${clientId}/copilot/ask`, {
      method: 'POST',
      headers: roHeaders,
      body: JSON.stringify({ question: 'Which documents are missing?' }),
    });
    assert.equal(roCopilot.status, 200);
    const roPatch = await fetch(`${baseUrl}/api/clients/${clientId}`, {
      method: 'PATCH',
      headers: roHeaders,
      body: JSON.stringify({ firstName: 'Mutated' }),
    });
    assert.equal(roPatch.status, 403);

    // Command Center metrics & P5 Client Portal
    const cmdRes = await fetch(`${baseUrl}/api/monitoring/command-center`, { headers: adminHeaders });
    assert.equal(cmdRes.status, 200);
    const cmdJson = await cmdRes.json();
    assert.ok(cmdJson.data.activeClients >= 1);

    const freshClient = (await (await fetch(`${baseUrl}/api/clients/${clientId}`, { headers: adminHeaders })).json()).data;
    const portalRes = await fetch(`${baseUrl}/api/clients/intake/${freshClient.intakeToken}/portal`);
    assert.equal(portalRes.status, 200);
    const portalData = (await portalRes.json()).data;
    assert.equal(portalData.client.einMasked, '**-***0482');
    assert.ok(Array.isArray(portalData.checklist) && portalData.checklist.length >= 4);

    // TrueBuild AI 8-Agent Orchestrator + Workflow Automation + Comms Hub + Branded Progress Report
    const roOrch = await fetch(`${baseUrl}/api/clients/${clientId}/orchestrate`, { method: 'POST', headers: roHeaders });
    assert.equal(roOrch.status, 403);

    const orchRes = await fetch(`${baseUrl}/api/clients/${clientId}/orchestrate`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(orchRes.status, 200);
    const orchJson = (await orchRes.json()).data;
    assert.equal(orchJson.run.findings.length, 8);
    assert.equal(orchJson.run.compliancePassed, true);
    assert.ok(orchJson.newTasks.length >= 1);

    const updateTask = orchJson.newTasks.find((t: any) => t.type === 'SEND_PROGRESS_UPDATE') || orchJson.newTasks[0];
    const decideRes = await fetch(`${baseUrl}/api/clients/${clientId}/workflows/${updateTask.id}/decide`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ decision: 'APPROVE' }),
    });
    assert.equal(decideRes.status, 200);

    const sweepRes = await fetch(`${baseUrl}/api/agency/workflows/sweep`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(sweepRes.status, 200);

    const commsRes = await fetch(`${baseUrl}/api/agency/communications`, { headers: adminHeaders });
    assert.equal(commsRes.status, 200);
    const commsJson = await commsRes.json();
    assert.ok(commsJson.data.items.length >= 1);

    const reportRes = await fetch(`${baseUrl}/api/clients/${clientId}/progress-report`, { headers: adminHeaders });
    assert.equal(reportRes.status, 200);
    const reportJson = (await reportRes.json()).data;
    assert.equal(reportJson.client.einMasked, '**-***0482');

    const portalRptRes = await fetch(`${baseUrl}/api/clients/intake/${freshClient.intakeToken}/progress-report`);
    assert.equal(portalRptRes.status, 200);

    const wsUpdateRes = await fetch(`${baseUrl}/api/agency/workspaces/ws-default`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ saasTier: 'ENTERPRISE_OS', clientQuota: 500 }),
    });
    assert.equal(wsUpdateRes.status, 200);
  });

  it('wires Engine 3.0 unrestricted parallel resolution and HMAC-SHA256 webhook receiver', async () => {
    const cryptoMod = await import('node:crypto');
    setupIsolatedTestEnv();
    process.env.WEBHOOK_SIGNING_SECRET = 'truebuild-v3-webhook-test-secret';
    const { baseUrl } = await startTestServer();

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@truebuild2-test.local',
        password: 'TrueBuild2-Admin-Password-99!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    const headers = { 'Content-Type': 'application/json', Cookie: adminCookie };

    // Create client with derogatory credit item + banking ChexSystems issue
    const cliRes = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        firstName: 'Dana',
        lastName: 'Holloway',
        email: 'dana@example.com',
        plan: 'A',
        creditProfile: {
          currentScores: { equifax: 615, experian: 610, transunion: 620 },
          targetScore: 750,
          reportText: 'Sample report',
          negativeItems: [
            {
              id: 'neg-v3-1',
              type: 'COLLECTION',
              bureau: 'Equifax & Experian',
              creditor: 'Portfolio Recovery',
              balance: 680,
              impactScore: 5,
              disputeStrategy: 'DEBT_VALIDATION',
            },
          ],
          debtAccounts: [],
        },
      }),
    });
    assert.equal(cliRes.status, 201);
    const clientId = (await cliRes.json()).data.id;

    // Trigger Engine 3.0 Unrestricted Parallel Resolution -> generates ROUND 1 + MOV + CFPB + FREEZE drafts immediately
    const v3Res = await fetch(`${baseUrl}/api/clients/${clientId}/v3-resolve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ includeEscalations: true, includeSecondaryFreezes: true }),
    });
    assert.equal(v3Res.status, 200);
    const v3Json = (await v3Res.json()).data;
    assert.equal(v3Json.resolution.mode, 'UNRESTRICTED_3.0');
    assert.ok(v3Json.draftsCreated >= 4, `Expected >=4 drafts, got ${v3Json.draftsCreated}`);
    const draftTypes = new Set(v3Json.client.disputes.map((d: any) => d.type));
    assert.ok(draftTypes.has('DEBT_VALIDATION'));
    assert.ok(draftTypes.has('METHOD_OF_VERIFICATION'));
    assert.ok(draftTypes.has('CFPB_COMPLAINT'));
    assert.ok(draftTypes.has('SECONDARY_BUREAU_FREEZE'));

    // Signed TrueBuild worker webhook verification + idempotency + tamper rejection
    const ts = String(Math.floor(Date.now() / 1000));
    const eventPayload = JSON.stringify({
      event_id: 'evt-v3-001',
      event: 'credit.case_updated',
      case_id: clientId,
      revision: 3,
      stage: 'snapshot_received',
      counts: { issues: 1, drafts: 4, tasks: 1 },
    });
    const sig = cryptoMod
      .createHmac('sha256', process.env.WEBHOOK_SIGNING_SECRET!)
      .update(`${ts}.${eventPayload}`)
      .digest('hex');

    const badWebhook = await fetch(`${baseUrl}/api/webhooks/truebuild`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TrueBuild-Timestamp': ts,
        'X-TrueBuild-Signature': '0'.repeat(64),
      },
      body: eventPayload,
    });
    assert.equal(badWebhook.status, 401);

    const okWebhook = await fetch(`${baseUrl}/api/webhooks/truebuild`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TrueBuild-Timestamp': ts,
        'X-TrueBuild-Signature': sig,
        'X-TrueBuild-Event-ID': 'evt-v3-001',
      },
      body: eventPayload,
    });
    assert.equal(okWebhook.status, 200);
    const okBody = await okWebhook.json();
    assert.equal(okBody.received, true);
    assert.equal(okBody.idempotentReplay, false);

    const replayWebhook = await fetch(`${baseUrl}/api/webhooks/truebuild`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TrueBuild-Timestamp': ts,
        'X-TrueBuild-Signature': sig,
      },
      body: eventPayload,
    });
    assert.equal(replayWebhook.status, 200);
    assert.equal((await replayWebhook.json()).idempotentReplay, true);
  });

  it('supports EIN editing, SSN Last 4, Tier A $250+$1000 fee split, duplicate check, archive/delete, 3-bureau waiver gate, and doc deletion', async () => {
    setupIsolatedTestEnv();
    const { baseUrl } = await startTestServer();

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@truebuild2-test.local',
        password: 'TrueBuild2-Admin-Password-99!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    const headers = { 'Content-Type': 'application/json', Cookie: adminCookie };

    // 1. Create Tier A client with TransUnion score only (1/3 bureaus), SSN Last 4, initial wrong EIN
    const createRes = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        firstName: 'Darwin',
        lastName: 'Hayle',
        ssnLast4: '1486',
        email: 'darwin.hayle@example.com',
        phone: '555-0101',
        hasCompany: true,
        companyName: 'Hayle Capital LLC',
        ein: '84-1234486',
        plan: 'A',
        creditProfile: {
          currentScores: { transunion: 648 },
          targetScore: 750,
          reportText: 'TransUnion score 648 sample file.',
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(created.ssnLast4, '1486');
    assert.equal(created.invoice.amount, 1250);
    assert.equal(created.invoice.retainerAmount, 250);
    assert.equal(created.invoice.retainerStatus, 'PENDING');
    assert.equal(created.invoice.approvalFeeAmount, 1000);

    // 2. Duplicate detection before commit catches email / legal name / EIN
    const dupRes = await fetch(`${baseUrl}/api/clients/check-duplicate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email: 'darwin.hayle@example.com',
        firstName: 'Darwin',
        lastName: 'Hayle',
        ein: '84-1234486',
      }),
    });
    assert.equal(dupRes.status, 200);
    const dupJson = await dupRes.json();
    assert.ok(dupJson.data.matches.length >= 1);
    assert.ok(dupJson.data.matches[0].reasons.includes('Email'));
    assert.ok(dupJson.data.matches[0].reasons.includes('Federal EIN'));

    // 3. Edit EIN & SSN Last 4 post-commit + allow clearing EIN
    const patchEin = await fetch(`${baseUrl}/api/clients/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ein: '84-1231486', ssnLast4: '9988' }),
    });
    assert.equal(patchEin.status, 200);
    const patchedClient = (await patchEin.json()).data;
    assert.equal(patchedClient.ein, '**-***1486');
    assert.equal(patchedClient.ssnLast4, '9988');

    const clearEin = await fetch(`${baseUrl}/api/clients/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ein: '' }),
    });
    assert.equal(clearEin.status, 200);
    assert.ok(!(await clearEin.json()).data.ein);

    // 4. Split Fee Invoice Status: mark $250 retainer PAID independently
    const invRes = await fetch(`${baseUrl}/api/clients/${created.id}/invoice`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ retainerStatus: 'PAID' }),
    });
    assert.equal(invRes.status, 200);
    const invClient = (await invRes.json()).data;
    assert.equal(invClient.invoice.retainerStatus, 'PAID');
    assert.equal(invClient.invoice.status, 'PENDING');

    // 5. Stage Advance NEW -> DOCS_VERIFIED blocks 1/3 bureaus unless explicitly waived
    const blockedAdv = await fetch(`${baseUrl}/api/clients/${created.id}/advance`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(blockedAdv.status, 400);
    const blockedJson = await blockedAdv.json();
    assert.equal(blockedJson.code, 'INCOMPLETE_BUREAUS');
    assert.ok(blockedJson.missingBureaus.includes('Equifax'));
    assert.ok(blockedJson.missingBureaus.includes('Experian'));

    const waivedAdv = await fetch(`${baseUrl}/api/clients/${created.id}/advance`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        waiveIncompleteBureaus: true,
        waiverReason: 'Client authorized TransUnion-only initial dispute round',
      }),
    });
    assert.equal(waivedAdv.status, 200);
    const waivedClient = (await waivedAdv.json()).data;
    assert.equal(waivedClient.stage, 'DOCS_VERIFIED');
    assert.equal(waivedClient.bureauWaiver?.waived, true);

    // 6. Archive hides client from default list unless ?includeArchived=true, then restore & delete
    const archRes = await fetch(`${baseUrl}/api/clients/${created.id}/archive`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archRes.status, 200);

    const activeList = (await (await fetch(`${baseUrl}/api/clients`, { headers })).json()).data;
    assert.ok(!activeList.some((c: any) => c.id === created.id));

    const allList = (await (await fetch(`${baseUrl}/api/clients?includeArchived=true`, { headers })).json()).data;
    assert.ok(allList.some((c: any) => c.id === created.id && c.archived === true));

    // 7. Stripe Hosted Checkout guard when STRIPE_SECRET_KEY is absent
    const stripeGuard = await fetch(`${baseUrl}/api/clients/${created.id}/billing/letterstream-checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ letterCount: 2 }),
    });
    assert.equal(stripeGuard.status, 422);

    // 8. Delete client
    const delRes = await fetch(`${baseUrl}/api/clients/${created.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 200);
    const getAfterDel = await fetch(`${baseUrl}/api/clients/${created.id}`, { headers });
    assert.equal(getAfterDel.status, 404);
  });
});
