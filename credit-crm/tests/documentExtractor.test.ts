import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAutoFillToClient,
  extractDocumentAutoFill,
  mergeDocumentAutoFills,
} from '../server/core/documentExtractor.js';
import type { Client } from '../shared/types/credit.js';

function buildMinimalPdfBuffer(textLine: string): Buffer {
  const escaped = textLine.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function makeBlankClient(): Client {
  return {
    id: 'cli-test-doc-1',
    firstName: 'Old',
    lastName: 'Name',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    zip: '',
    companyName: '',
    plan: 'A',
    stage: 'NEW',
    intakeToken: 'tok-test-doc-1',
    creditProfile: {
      currentScores: {},
      targetScore: 750,
      reportText: '',
      negativeItems: [],
      debtAccounts: [],
    },
    agentOutputs: {},
    emailLog: [],
    disputes: [],
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe('documentExtractor', () => {
  it('reads IRS CP-575 text and credit report HTML, merges fields, and rejects placeholder EINs', async () => {
    const einLetter = `
      Department of the Treasury - Internal Revenue Service
      Notice CP 575 A
      Legal Name: Coastal Horizon Holdings LLC
      Managing Member: Elena Rivera
      Employer Identification Number: 85-7806884
      Placeholder ignore: XX-XXXXXXX and 00-0000000
      Physical Address: 410 Bayfront Pkwy
      Tampa, FL 33602
      Email: elena@coastalhorizon.com
      Phone: (813) 555-0148
      State of Formation: FL
      Date Established: 04/12/2021
      NAICS Code: 541611
    `;

    const creditHtml = `
      <html><body>
        <h1>IdentityIQ Credit Report</h1>
        <p>Equifax Credit Score: 642</p>
        <p>Experian: 635 | TransUnion: 648</p>
        <div>MIDLAND CREDIT MANAGEMENT</div>
        <div>Status: In Collections | Balance: $1,250 | Bureau: Experian</div>
      </body></html>
    `;

    const einResult = await extractDocumentAutoFill(
      {
        fileName: 'CP575_IRS_Letter.txt',
        mimeType: 'text/plain',
        contentBase64: Buffer.from(einLetter, 'utf8').toString('base64'),
      },
      { useAi: false }
    );

    assert.equal(einResult.extracted.category, 'IRS_EIN_LETTER');
    assert.equal(einResult.extracted.business.ein, '85-7806884');
    assert.equal(einResult.extracted.business.companyName, 'Coastal Horizon Holdings LLC');
    assert.equal(einResult.extracted.business.einLetterStatus, 'VERIFIED_CP575');
    assert.equal(einResult.extracted.business.formationState, 'FL');
    assert.equal(einResult.extracted.business.formationYear, 2021);
    assert.equal(einResult.extracted.business.currentNaicsCode, '541611');
    assert.equal(einResult.extracted.identity.firstName, 'Elena');
    assert.equal(einResult.extracted.identity.lastName, 'Rivera');
    assert.equal(einResult.extracted.identity.email, 'elena@coastalhorizon.com');
    assert.equal(einResult.extracted.identity.city, 'Tampa');
    assert.equal(einResult.extracted.identity.state, 'FL');
    assert.equal(einResult.extracted.identity.zip, '33602');

    const reportResult = await extractDocumentAutoFill(
      {
        fileName: 'identityiq_report.html',
        mimeType: 'text/html',
        contentBase64: Buffer.from(creditHtml, 'utf8').toString('base64'),
      },
      { useAi: false }
    );

    assert.equal(reportResult.extracted.category, 'CREDIT_REPORT');
    assert.equal(reportResult.extracted.serviceConnections.monitoringProvider, 'IdentityIQ');
    assert.equal(reportResult.extracted.creditProfile.scores?.equifax, 642);
    assert.equal(reportResult.extracted.creditProfile.scores?.experian, 635);
    assert.equal(reportResult.extracted.creditProfile.scores?.transunion, 648);
    assert.ok((reportResult.extracted.creditProfile.negativeItems?.length ?? 0) >= 1);

    const { merged, files } = mergeDocumentAutoFills([einResult, reportResult]);
    assert.equal(files.length, 2);
    assert.ok(merged.detectedFields.length >= 10);

    const client = makeBlankClient();
    const applied = applyAutoFillToClient(
      client,
      merged,
      ['identity', 'business', 'creditProfile', 'serviceConnections'],
      files
    );

    assert.ok(applied.updatedFields.includes('ein'));
    assert.equal(client.ein, '85-7806884');
    assert.equal(client.firstName, 'Elena');
    assert.equal(client.companyName, 'Coastal Horizon Holdings LLC');
    assert.equal(client.serviceConnections?.monitoring?.provider, 'IdentityIQ');
    assert.equal(client.creditProfile.currentScores.equifax, 642);
    assert.equal(client.documents?.length, 2);
  });

  it('extracts selectable text from an uploaded PDF file and parses CSV rows', async () => {
    // Force a non-zero Buffer slab byteOffset to verify zero-offset Uint8Array copy handles small PDFs.
    Buffer.alloc(128, 0x20);
    const pdfBuffer = buildMinimalPdfBuffer('Company Name: Summit Peak Ventures LLC EIN: 88-4192041 Equifax: 670');
    const pdfRes = await extractDocumentAutoFill(
      {
        fileName: 'summit_ein.pdf',
        mimeType: 'application/pdf',
        contentBase64: pdfBuffer.toString('base64'),
      },
      { useAi: false }
    );

    assert.equal(pdfRes.extracted.business.ein, '88-4192041');
    assert.equal(pdfRes.extracted.business.companyName, 'Summit Peak Ventures LLC');
    assert.equal(pdfRes.extracted.creditProfile.scores?.equifax, 670);

    const csvText = [
      'First Name,Last Name,Email,Company Name,EIN,City,State,ZIP',
      'Jordan,Blake,jordan@blakegroup.com,Blake Capital LLC,71-8280188,Orlando,FL,32801',
    ].join('\n');
    const csvRes = await extractDocumentAutoFill(
      {
        fileName: 'client_intake.csv',
        mimeType: 'text/csv',
        contentBase64: Buffer.from(csvText, 'utf8').toString('base64'),
      },
      { useAi: false }
    );

    assert.equal(csvRes.extracted.identity.firstName, 'Jordan');
    assert.equal(csvRes.extracted.identity.lastName, 'Blake');
    assert.equal(csvRes.extracted.identity.email, 'jordan@blakegroup.com');
    assert.equal(csvRes.extracted.business.ein, '71-8280188');
    assert.equal(csvRes.extracted.identity.zip, '32801');
  });

  it('extracts complete personal credit details, fills client dossier, syncs funding readiness, and feeds AI analyzers', async () => {
    const { runAllAgents } = await import('../server/core/agentRunner.js');
    const { answerClientCopilotQuestion } = await import('../server/core/copilot.js');

    const fullPersonalReport = `
      IdentityIQ Tri-Bureau Personal Credit Report
      Consumer Name: Marcus Vance
      Date of Birth: 05/14/1986
      SSN: XXX-XX-4912
      Current Address: 742 Palm Bay Rd, Palm Bay, FL 32905
      Employer: Space Coast Engineering
      Phone: (321) 555-0192

      TransUnion | Experian | Equifax
      648 | 635 | 642

      Revolving Accounts
      Account: Chase Sapphire Preferred
      Account #: 4412-XXXX-XXXX-8812
      Credit Card | Status: Open / Pays as agreed
      Date Opened: 03/2018
      Balance: $1,500
      Credit Limit: $10,000
      APR: 21.99%
      Monthly Payment: $45
      Bureau: All 3 Bureaus

      Account: Navy Federal CashRewards
      Credit Card | Status: Open / Current
      Date Opened: 06/2020
      Balance: $0
      Credit Limit: $10,000
      Monthly Payment: $0
      Bureau: Equifax

      Installment & Mortgage Loans
      Account: Ally Financial Auto
      Auto Loan | Status: Open / Current
      Date Opened: 02/2022
      Balance: $14,200
      Original Amount: $24,000
      APR: 6.49%
      Monthly Payment: $485

      Account: Wells Fargo Home Mortgage
      Mortgage | Status: Open / Current
      Date Opened: 01/2019
      Balance: $210,000
      Original Amount: $260,000
      APR: 4.25%
      Monthly Payment: $1,490

      Derogatory Accounts
      Account: Midland Credit Management
      TransUnion: Balance $1,250 | DOFD 04/2022 | In Collections
      Experian: Balance $1,580 | DOFD 08/2022 | Collection Account
      Equifax: Balance $1,250 | DOFD 04/2022 | In Collections

      Account: Capital One Quicksilver
      Credit Card | Status: Open - 30 Days Late 01/2025
      Date Opened: 05/2021
      Balance: $2,500
      Credit Limit: $5,000
      Monthly Payment: $75
      Bureau: Experian

      Hard Inquiries
      02/14/2025 | Chase Card Services | Experian
      01/10/2025 | Amex Bank | TransUnion
    `;

    const extractionRes = await extractDocumentAutoFill(
      {
        fileName: 'marcus_tri_bureau_report.txt',
        mimeType: 'text/plain',
        contentBase64: Buffer.from(fullPersonalReport, 'utf8').toString('base64'),
      },
      { useAi: false }
    );

    const cp = extractionRes.extracted.creditProfile;
    assert.equal(cp.scores?.transunion, 648);
    assert.equal(cp.scores?.experian, 635);
    assert.equal(cp.scores?.equifax, 642);
    assert.equal(cp.personalInfoOnReport?.ssnLast4, '4912');
    assert.equal(cp.personalInfoOnReport?.dateOfBirth, '1986-05-14');
    assert.equal(cp.personalInfoOnReport?.employers?.[0], 'Space Coast Engineering');

    // Should capture ALL debt/open cards ($10k + $10k + $5k = $25k limit, $4k card balances => 16% util) + Auto + Mortgage
    assert.ok((cp.debtAccounts?.length ?? 0) >= 5, `Expected >=5 debt accounts, got ${cp.debtAccounts?.length}`);
    assert.equal(cp.totalAvailableCredit, 25000);
    assert.equal(cp.currentUtilization, 16);
    assert.ok((cp.oldestAccountAge ?? 0) >= 60);
    // Midland split across 3 bureaus + Capital One 30d late + 2 inquiries
    assert.ok((cp.negativeItems?.length ?? 0) >= 4);
    assert.equal(cp.inquiries?.length, 2);
    assert.equal(cp.numberOfInquiries, 2);

    const blankClient = makeBlankClient();
    blankClient.firstName = '';
    blankClient.lastName = '';
    applyAutoFillToClient(
      blankClient,
      extractionRes.extracted,
      ['identity', 'creditProfile', 'serviceConnections'],
      [extractionRes.fileRecord]
    );

    assert.equal(blankClient.firstName, 'Marcus');
    assert.equal(blankClient.lastName, 'Vance');
    assert.equal(blankClient.city, 'Palm Bay');
    assert.equal(blankClient.state, 'FL');
    assert.equal(blankClient.zip, '32905');
    assert.equal(blankClient.creditProfile.totalAvailableCredit, 25000);
    assert.equal(blankClient.creditProfile.currentUtilization, 16);
    assert.equal(blankClient.creditProfile.numberOfInquiries, 2);
    assert.ok((blankClient.fundingReadiness?.trackedAccounts?.length ?? 0) >= 5);
    assert.ok(blankClient.creditProfile.negativeItems.some((n) => n.type === 'INQUIRY' && n.creditor.includes('Amex')));

    // Verify AI analyzers ingest all extracted personal credit data
    const agentOutputs = await runAllAgents(blankClient);
    const auditText = agentOutputs.COMPREHENSIVE_AUDIT?.output || '';
    assert.ok(auditText.includes('Chase Sapphire Preferred'));
    assert.ok(auditText.includes('$25,000'));
    assert.ok(auditText.includes('16%'));
    assert.ok(auditText.includes('Space Coast Engineering'));

    const copilotAnswer = await answerClientCopilotQuestion(
      blankClient,
      'Analyze personal credit utilization and accounts'
    );
    assert.ok(copilotAnswer.answer.includes('16%'));
    assert.ok(copilotAnswer.answer.includes('$25,000'));
    assert.ok(copilotAnswer.answer.includes('Chase Sapphire Preferred'));
  });

  it('merges 3 separate bureau credit reports without SmartCredit cleanly without 3x debt inflation', async () => {
    const { extractDocumentAutoFill, applyAutoFillToClient } = await import('../server/core/documentExtractor.js');
    const { getClientReadiness } = await import('../shared/clientReadiness.js');

    const eqText = [
      'AnnualCreditReport Personal Disclosure — Equifax',
      'FICO Score 8: 682',
      'Account: Chase Freedom Unlimited',
      'Account #: 4111-XXXX-XXXX-9012',
      'Credit Card | Status: Open | Balance: $1,000 | Credit Limit: $10,000',
      'Account: Midland Credit Management',
      'Status: In Collections | Balance: $800',
      'Boilerplate footer: contact Equifax, Experian, or TransUnion to place alerts.',
    ].join('\n');

    const exText = [
      'Experian Personal Credit Profile',
      'Your Score: 674',
      'Account: Chase Freedom Unlimited',
      'Account #: 4111-XXXX-XXXX-9012',
      'Credit Card | Status: Open | Balance: $1,000 | Credit Limit: $10,000',
      'Account: Midland Credit Management',
      'Status: In Collections | Balance: $950',
      '03/01/2026 | Capital One Auto | Inquiry',
    ].join('\n');

    const tuText = [
      'TransUnion Personal File',
      'Credit Score: 691',
      'Account: Chase Freedom Unlimited',
      'Account #: 4111-XXXX-XXXX-9012',
      'Credit Card | Status: Open | Balance: $1,000 | Credit Limit: $10,000',
    ].join('\n');

    const eqRes = await extractDocumentAutoFill(
      { fileName: 'equifax_disclosure.txt', rawText: eqText, categoryHint: 'CREDIT_REPORT', bureauHint: 'Equifax' },
      { useAi: false }
    );
    const exRes = await extractDocumentAutoFill(
      { fileName: 'experian_report.txt', rawText: exText, categoryHint: 'CREDIT_REPORT', bureauHint: 'Experian' },
      { useAi: false }
    );
    const tuRes = await extractDocumentAutoFill(
      { fileName: 'transunion_report.txt', rawText: tuText, categoryHint: 'CREDIT_REPORT', bureauHint: 'TransUnion' },
      { useAi: false }
    );

    assert.equal(eqRes.extracted.creditProfile.scores?.equifax, 682);
    assert.equal(exRes.extracted.creditProfile.scores?.experian, 674);
    assert.equal(tuRes.extracted.creditProfile.scores?.transunion, 691);

    // Apply all 3 one after another sequentially without SmartCredit monitoring configured
    const personalClient: any = makeBlankClient();
    personalClient.companyName = '';
    personalClient.hasCompany = false;
    personalClient.serviceConnections = {};

    for (const r of [eqRes, exRes, tuRes]) {
      applyAutoFillToClient(personalClient, r.extracted, ['creditProfile'], [r.fileRecord]);
    }

    assert.equal(personalClient.creditProfile.currentScores.equifax, 682);
    assert.equal(personalClient.creditProfile.currentScores.experian, 674);
    assert.equal(personalClient.creditProfile.currentScores.transunion, 691);
    // All 3 raw bureau sections retained instead of overwriting earlier uploads
    assert.ok(personalClient.creditProfile.reportText.includes('682'));
    assert.ok(personalClient.creditProfile.reportText.includes('674'));
    assert.ok(personalClient.creditProfile.reportText.includes('691'));
    // Card limit across all 3 reports must not inflate 3x
    assert.equal(personalClient.creditProfile.totalAvailableCredit, 10000);
    assert.equal(personalClient.creditProfile.currentUtilization, 10);
    // Bureau-tagged derogatory discrepancies preserved per bureau
    const midlandEq = personalClient.creditProfile.negativeItems.find((n: any) => n.bureau === 'Equifax' && n.creditor.includes('Midland'));
    const midlandEx = personalClient.creditProfile.negativeItems.find((n: any) => n.bureau === 'Experian' && n.creditor.includes('Midland'));
    assert.equal(midlandEq?.balance, 800);
    assert.equal(midlandEx?.balance, 950);

    const readiness = getClientReadiness(personalClient);
    assert.equal(readiness.directReports, true);
    assert.equal(readiness.uploadedBureausCount, 3);
    assert.ok(!readiness.missing.includes('EIN'));
    assert.ok(!readiness.missing.some((m) => m.toLowerCase().includes('monitoring')));
  });
});
