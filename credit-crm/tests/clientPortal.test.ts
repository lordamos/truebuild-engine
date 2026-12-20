import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { app } from '../server/app.js';

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];
const activeServers: Server[] = [];

function setupIsolatedEnv(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-client-portal-test-'));
  tempDirs.push(dir);
  process.env.NODE_ENV = 'production';
  process.env.CREDIT_CRM_DATA_FILE = path.join(dir, 'store.json');
  process.env.CRM_AUTH_REQUIRED = 'true';
  process.env.CRM_ADMIN_EMAIL = 'admin@sumthin3lse-test.local';
  process.env.CRM_ADMIN_PASSWORD = 'admin-strong-password-991';
  process.env.CRM_SESSION_SECRET = 'client-portal-test-secret-991';
  delete process.env.ALLOW_DEMO_MODE;
  delete process.env.ALLOW_SIMULATED_DISPATCH;

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      activeServers.push(server);
      const addr = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const s = activeServers.pop();
    if (s) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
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

describe('Self-Service Client Portal & Security Isolation', () => {
  it('supports client sign-up, document auto-fill, Net-30 builder, report intake, and strictly blocks staff CRM APIs', async () => {
    const baseUrl = await setupIsolatedEnv();

    // 1. Client Self-Service Registration
    const regRes = await fetch(`${baseUrl}/api/portal/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: 'Jordan',
        lastName: 'Vance',
        email: 'jordan.vance@example.com',
        password: 'ClientPass!2026',
        companyName: 'Vance Logistics LLC',
        plan: 'B',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    assert.equal(regJson.success, true);
    const clientToken: string = regJson.data.token;
    assert.ok(clientToken);
    const setCookieHeader = regRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('tb_client_session='));
    const clientCookie = setCookieHeader.split(';')[0];

    // 2. SECURITY ISOLATION: Client token & cookie MUST NEVER access staff endpoints
    const staffProbePaths = [
      '/api/clients',
      '/api/security/staff',
      '/api/security/audit-logs',
      '/api/workspaces',
      '/api/monitoring/status',
    ];
    for (const probePath of staffProbePaths) {
      const bearerProbe = await fetch(`${baseUrl}${probePath}`, {
        headers: { Authorization: `Bearer ${clientToken}` },
      });
      assert.equal(
        bearerProbe.status,
        401,
        `Expected 401 for client Bearer token on ${probePath}, got ${bearerProbe.status}`
      );

      const cookieProbe = await fetch(`${baseUrl}${probePath}`, {
        headers: { Cookie: clientCookie },
      });
      assert.equal(
        cookieProbe.status,
        401,
        `Expected 401 for client cookie on ${probePath}, got ${cookieProbe.status}`
      );
    }

    // 3. Seed/Synthetic EIN MUST be rejected in production client self-service profile updates
    const clientHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${clientToken}`,
    };
    const badEinRes = await fetch(`${baseUrl}/api/portal/profile`, {
      method: 'PATCH',
      headers: clientHeaders,
      body: JSON.stringify({ ein: '12-3456789' }),
    });
    assert.equal(badEinRes.status, 400);

    // 4. Client uploads & extracts IRS CP-575 document, then applies selected auto-fill fields
    const sampleDocText = [
      'DEPARTMENT OF THE TREASURY - INTERNAL REVENUE SERVICE',
      'Entity Name: VANCE LOGISTICS LLC',
      'EIN: 84-3910482',
      'Address: 420 Harbor Pointe Blvd, Miami, FL 33131',
      'Phone: (305) 555-0194',
      'Experian Score: 642 | Equifax Score: 635 | TransUnion Score: 648',
    ].join('\n');

    const encodedFiles = [
      {
        fileName: 'cp575-ein-letter.txt',
        mimeType: 'text/plain',
        contentBase64: Buffer.from(sampleDocText, 'utf8').toString('base64'),
      },
    ];

    const extractRes = await fetch(`${baseUrl}/api/portal/documents/extract`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        files: encodedFiles,
        autoApply: false,
      }),
    });
    assert.equal(extractRes.status, 200);
    const extractJson = await extractRes.json();
    assert.equal(extractJson.success, true);
    assert.ok(extractJson.data?.merged);
    assert.ok(Array.isArray(extractJson.data?.files));

    const applyRes = await fetch(`${baseUrl}/api/portal/documents/apply`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        extraction: extractJson.data.merged,
        selectedAreas: ['identity', 'business', 'creditProfile'],
        files: extractJson.data.files,
      }),
    });
    assert.equal(applyRes.status, 200);
    const applyJson = await applyRes.json();
    assert.equal(applyJson.data?.portal?.client?.einMasked, '**-***0482');
    assert.equal(applyJson.data?.portal?.client?.scores?.experian || applyJson.data?.portal?.client?.currentScores?.experian, 642);

    // 5. Client adds Tier-1 Net-30 vendor tradeline + logs early payment (-15 days)
    const vendorRes = await fetch(`${baseUrl}/api/portal/truebuild/tradelines`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        vendorId: 1,
        action: 'LOG_PAYMENT',
        daysRelativeToDue: -15,
        amountPaid: 325,
      }),
    });
    assert.equal(vendorRes.status, 200);
    const vendorJson = await vendorRes.json();
    assert.equal(vendorJson.data.truebuild.profile.tradelines.length, 1);
    assert.equal(vendorJson.data.truebuild.profile.paymentRecords.length, 1);
    assert.ok(vendorJson.data.truebuild.profile.metrics.paydexScore >= 80);

    // 6. Client submits raw credit report & verifies consumer-safe progress report
    const reportRes = await fetch(`${baseUrl}/api/portal/submit-report`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        reportText: `Experian 642 Equifax 635 TransUnion 648
Account: Midland Credit Management Balance $1,450 Collection Past Due
Account: Capital One Auto Balance $12,300 Current`,
      }),
    });
    assert.equal(reportRes.status, 200);

    const progressRes = await fetch(`${baseUrl}/api/portal/progress-report`, {
      headers: clientHeaders,
    });
    assert.equal(progressRes.status, 200);

    // 7. Staff Admin CAN see registered client without exposing portalPasswordHash
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@sumthin3lse-test.local',
        password: 'admin-strong-password-991',
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = (adminLoginRes.headers.get('set-cookie') || '').split(';')[0];

    const listRes = await fetch(`${baseUrl}/api/clients`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    const jordan = listJson.data.find((c: any) => c.email === 'jordan.vance@example.com');
    assert.ok(jordan);
    assert.equal('portalPasswordHash' in jordan, false);

    // 8. Client sign-in with wrong password fails, right password succeeds
    const badLogin = await fetch(`${baseUrl}/api/portal/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan.vance@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${baseUrl}/api/portal/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan.vance@example.com', password: 'ClientPass!2026' }),
    });
    assert.equal(goodLogin.status, 200);
  });

  it('supports personal-only clients (company info optional) and honors Driver License photo categoryHint', async () => {
    const baseUrl = await setupIsolatedEnv();

    const regRes = await fetch(`${baseUrl}/api/portal/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: 'Samira',
        lastName: 'Patel',
        email: 'samira.patel@example.com',
        password: 'PersonalCredit!2026',
        plan: 'A',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    const token: string = regJson.data.token;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const meRes = await fetch(`${baseUrl}/api/portal/me`, { headers });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.data.client.hasCompany, false);
    assert.ok(typeof meJson.data.readiness?.percent === 'number');
    assert.ok(meJson.data.readiness.percent < 100);
    assert.ok(meJson.data.readiness.warnings.length >= 1);
    const einChecklistItem = meJson.data.checklist.find((i: any) => i.key === 'IRS_EIN_LETTER');
    assert.equal(einChecklistItem?.required, false);

    // Upload a mobile photo of a Driver's License with categoryHint: 'GOVERNMENT_ID'
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64');
    const idUploadRes = await fetch(`${baseUrl}/api/portal/documents/extract`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        autoApply: true,
        files: [
          {
            fileName: 'IMG_4821.png',
            mimeType: 'image/png',
            contentBase64: fakePng,
            categoryHint: 'GOVERNMENT_ID',
          },
        ],
      }),
    });
    assert.equal(idUploadRes.status, 200);
    const idJson = await idUploadRes.json();
    assert.equal(idJson.data.files[0].category, 'GOVERNMENT_ID');
    const uploadedDocId: string = idJson.data.files[0].id;
    const govChecklist = idJson.data.portal.checklist.find((i: any) => i.key === 'GOVERNMENT_ID');
    assert.equal(govChecklist?.present, true);

    // Upload a Credit Report file via slot with autoApply: true and trigger audit without re-pasting text
    const rptText = [
      'TRI-BUREAU CREDIT SUMMARY',
      'Experian Score: 642 | Equifax Score: 635 | TransUnion Score: 648',
      'Account: Portfolio Recovery Associates Balance $1,850 Collection Past Due',
    ].join('\n');
    const rptUploadRes = await fetch(`${baseUrl}/api/portal/documents/extract`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        autoApply: true,
        files: [
          {
            fileName: 'credit-summary.txt',
            mimeType: 'text/plain',
            contentBase64: Buffer.from(rptText, 'utf8').toString('base64'),
            categoryHint: 'CREDIT_REPORT',
          },
        ],
      }),
    });
    assert.equal(rptUploadRes.status, 200);
    const rptJson = await rptUploadRes.json();
    assert.equal(rptJson.data.portal.client.hasReportText, true);

    const instantAuditRes = await fetch(`${baseUrl}/api/portal/submit-report`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(instantAuditRes.status, 200);
    const instantAuditJson = await instantAuditRes.json();
    assert.equal(instantAuditJson.data.portal.readiness.hasAiAudit, true);

    // Remove the uploaded ID doc via DELETE /api/portal/documents/:docId and verify readiness reflects removal
    const delDocRes = await fetch(`${baseUrl}/api/portal/documents/${uploadedDocId}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delDocRes.status, 200);
    const delDocJson = await delDocRes.json();
    assert.equal(delDocJson.data.portal.readiness.hasLicense, false);

    // Enable optional company info via PATCH /api/portal/profile and confirm EIN checklist updates
    const compRes = await fetch(`${baseUrl}/api/portal/profile`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        hasCompany: true,
        companyName: 'Patel Consulting LLC',
        businessType: 'LLC',
        ein: '84-3910482',
      }),
    });
    assert.equal(compRes.status, 200);
    const compJson = await compRes.json();
    assert.equal(compJson.data.client.hasCompany, true);
    assert.equal(compJson.data.client.einMasked, '**-***0482');
    const einRequiredAfter = compJson.data.checklist.find((i: any) => i.key === 'IRS_EIN_LETTER');
    assert.equal(einRequiredAfter?.required, true);
  });
});
