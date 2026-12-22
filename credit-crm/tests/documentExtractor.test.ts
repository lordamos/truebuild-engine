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

  it('uses multi-provider Vision/PDF AI cascade for scanned Driver License images & scanned PDFs', async () => {
    const { extractDocumentAutoFill } = await import('../server/core/documentExtractor.js');

    const prevOpenRouter = process.env.OPENROUTER_API_KEY;
    const prevAnthropic = process.env.ANTHROPIC_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevFetch = globalThis.fetch;

    const calls: Array<{ url: string; body: any }> = [];
    delete process.env.OPENROUTER_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-vision-key-9991';
    process.env.OPENAI_API_KEY = 'sk-openai-test-fallback-key-9992';
    delete process.env.GEMINI_API_KEY;

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, body: parsedBody });

      // Simulate Anthropic returning valid DL Vision JSON on first image scan, then failing on second so OpenAI handles scanned PDF failover!
      if (url.includes('api.anthropic.com') && calls.length === 1) {
        return new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  documentCategory: 'GOVERNMENT_ID',
                  identity: {
                    firstName: 'JORDAN',
                    lastName: 'RIVERA',
                    dateOfBirth: '04/12/1988',
                    address: '742 HARBOR VIEW AVE',
                    city: 'PALM BAY',
                    state: 'FL',
                    zip: '32905',
                  },
                }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('api.anthropic.com')) {
        return new Response('rate limit', { status: 429 });
      }

      if (url.includes('api.openai.com/v1/responses')) {
        return new Response(
          JSON.stringify({
            output_text: JSON.stringify({
              documentCategory: 'GOVERNMENT_ID',
              identity: {
                firstName: 'Jordan',
                lastName: 'Rivera',
                dateOfBirth: '1988-04-12',
                address: '742 Harbor View Ave',
                city: 'Palm Bay',
                state: 'FL',
                zip: '32905',
              },
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    try {
      const png1x1Base64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

      const imgRes = await extractDocumentAutoFill(
        {
          fileName: 'IMG_front_scan.png',
          mimeType: 'image/png',
          contentBase64: png1x1Base64,
          categoryHint: 'GOVERNMENT_ID',
        },
        { useAi: true }
      );

      assert.equal(imgRes.extracted.extractionMethod, 'AI_VISION');
      assert.equal(imgRes.extracted.category, 'GOVERNMENT_ID');
      assert.equal(imgRes.extracted.identity.firstName, 'Jordan');
      assert.equal(imgRes.extracted.identity.lastName, 'Rivera');
      assert.equal(imgRes.extracted.identity.dateOfBirth, '1988-04-12');
      assert.equal(imgRes.extracted.identity.address, '742 Harbor View Ave');
      assert.equal(imgRes.extracted.identity.city, 'Palm Bay');
      assert.equal(imgRes.extracted.identity.state, 'FL');
      assert.equal(imgRes.extracted.identity.zip, '32905');
      assert.equal(calls[0].body.messages[0].content[0].type, 'image');

      // Minimal image-only / sparse PDF with zero selectable text triggers native PDF multimodal extraction
      const sparsePdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF',
        'utf8'
      ).toString('base64');

      const pdfRes = await extractDocumentAutoFill(
        {
          fileName: 'scanned_id_document.pdf',
          mimeType: 'application/pdf',
          contentBase64: sparsePdf,
        },
        { useAi: true }
      );

      assert.equal(pdfRes.extracted.extractionMethod, 'AI_VISION');
      assert.equal(pdfRes.extracted.category, 'GOVERNMENT_ID');
      assert.equal(pdfRes.extracted.identity.firstName, 'Jordan');
      assert.equal(pdfRes.extracted.identity.dateOfBirth, '1988-04-12');
      assert.ok(calls.some((c) => c.url.includes('api.anthropic.com') && JSON.stringify(c.body).includes('"type":"document"')));
      assert.ok(calls.some((c) => c.url.includes('api.openai.com/v1/responses') && JSON.stringify(c.body).includes('"type":"input_file"')));
    } finally {
      globalThis.fetch = prevFetch;
      if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOpenRouter;
      if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = prevAnthropic;
      if (prevOpenai === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenai;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });

  it('prioritizes Driver License FIRST for name, address, and DOB over credit reports in batch and sequential uploads', async () => {
    const { extractDocumentAutoFill, mergeDocumentAutoFills, applyAutoFillToClient } = await import(
      '../server/core/documentExtractor.js'
    );
    const { enrichAutoFillBatch, applyIntelligentDocumentsToClient } = await import(
      '../server/core/documentIntelligence.js'
    );

    const creditReportInput = {
      fileName: 'experian_full_report.txt',
      rawText: [
        'EXPERIAN PERSONAL CREDIT FILE',
        'Consumer Name: Jordan X Legacy',
        'Date of Birth: 1987-01-01',
        'Current Address: 999 Old Legacy Ln, Orlando, FL 32801',
        'FICO Score 8: 702',
        'Account: Chase Sapphire Preferred',
        'Credit Card | Open | Balance: $1,200 | Credit Limit: $10,000',
      ].join('\n'),
    };

    const driverLicenseInput = {
      fileName: 'florida_drivers_license.txt',
      categoryHint: 'GOVERNMENT_ID' as const,
      rawText: [
        'FLORIDA DRIVER LICENSE CLASS E',
        '1 RIVERA',
        '2 JORDAN',
        '3 DOB: 04/12/1988',
        '8 742 HARBOR VIEW AVE',
        'PALM BAY FL 32905',
      ].join('\n'),
    };

    // 1. Batch with Credit Report uploaded FIRST and Driver License SECOND -> Driver License MUST win!
    const reportRes = await extractDocumentAutoFill(creditReportInput, { useAi: false });
    const dlRes = await extractDocumentAutoFill(driverLicenseInput, { useAi: false });

    assert.equal(dlRes.extracted.category, 'GOVERNMENT_ID');
    assert.equal(dlRes.extracted.identity.firstName, 'Jordan');
    assert.equal(dlRes.extracted.identity.lastName, 'Rivera');
    assert.equal(dlRes.extracted.identity.dateOfBirth, '1988-04-12');
    assert.equal(dlRes.extracted.identity.address, '742 Harbor View Ave');
    assert.equal(dlRes.extracted.identity.city, 'Palm Bay');
    assert.equal(dlRes.extracted.identity.state, 'FL');
    assert.equal(dlRes.extracted.identity.zip, '32905');

    const batchInputs = [creditReportInput, driverLicenseInput];
    const perFile = [reportRes, dlRes];
    const mergedBatch = mergeDocumentAutoFills(perFile);
    const enriched = enrichAutoFillBatch(perFile, mergedBatch, batchInputs, null);

    assert.equal(enriched.merged.identity.firstName, 'Jordan');
    assert.equal(enriched.merged.identity.lastName, 'Rivera');
    assert.equal(enriched.merged.identity.dateOfBirth, '1988-04-12');
    assert.equal(enriched.merged.identity.address, '742 Harbor View Ave');
    assert.equal(enriched.merged.creditProfile.personalInfoOnReport?.currentAddress, '742 Harbor View Ave, Palm Bay, FL 32905');
    assert.ok(
      enriched.merged.creditProfile.personalInfoOnReport?.previousAddresses?.some((a) => a.includes('999 Old Legacy Ln'))
    );

    const clientBatch: any = makeBlankClient();
    applyIntelligentDocumentsToClient(
      clientBatch,
      enriched.merged,
      ['identity', 'creditProfile'],
      enriched.files
    );

    assert.equal(clientBatch.firstName, 'Jordan');
    assert.equal(clientBatch.lastName, 'Rivera');
    assert.equal(clientBatch.dateOfBirth, '1988-04-12');
    assert.equal(clientBatch.address, '742 Harbor View Ave');
    assert.equal(clientBatch.city, 'Palm Bay');
    assert.equal(clientBatch.state, 'FL');
    assert.equal(clientBatch.zip, '32905');
    assert.equal(clientBatch.fieldSources?.address?.category, 'GOVERNMENT_ID');
    assert.equal(clientBatch.fieldSources?.dateOfBirth?.category, 'GOVERNMENT_ID');
    assert.equal(clientBatch.fieldSources?.firstName?.category, 'GOVERNMENT_ID');
    assert.equal(clientBatch.creditProfile.currentScores.experian, 702);

    // 2. Sequential: Credit Report uploaded FIRST, then Driver's License SECOND -> DL overwrites stale report identity
    const seqClientA: any = makeBlankClient();
    const enrichedReportOnly = enrichAutoFillBatch([reportRes], mergeDocumentAutoFills([reportRes]), [creditReportInput], seqClientA);
    applyIntelligentDocumentsToClient(seqClientA, enrichedReportOnly.merged, ['identity', 'creditProfile'], enrichedReportOnly.files);
    assert.equal(seqClientA.lastName, 'Legacy');
    assert.equal(seqClientA.address, '999 Old Legacy Ln');

    const enrichedDlOnly = enrichAutoFillBatch([dlRes], mergeDocumentAutoFills([dlRes]), [driverLicenseInput], seqClientA);
    applyIntelligentDocumentsToClient(seqClientA, enrichedDlOnly.merged, ['identity'], enrichedDlOnly.files);
    assert.equal(seqClientA.firstName, 'Jordan');
    assert.equal(seqClientA.lastName, 'Rivera');
    assert.equal(seqClientA.dateOfBirth, '1988-04-12');
    assert.equal(seqClientA.address, '742 Harbor View Ave');
    assert.equal(seqClientA.city, 'Palm Bay');
    assert.equal(seqClientA.fieldSources?.address?.category, 'GOVERNMENT_ID');

    // 3. Sequential: Driver's License applied FIRST, then subsequent Credit Report CANNOT overwrite DL name, address, or DOB
    const seqClientB: any = makeBlankClient();
    const enrichedDlFirst = enrichAutoFillBatch([dlRes], mergeDocumentAutoFills([dlRes]), [driverLicenseInput], seqClientB);
    applyIntelligentDocumentsToClient(seqClientB, enrichedDlFirst.merged, ['identity'], enrichedDlFirst.files);

    const reportSecond = await extractDocumentAutoFill(
      {
        fileName: 'transunion_new_report.txt',
        rawText: [
          'TRANSUNION PERSONAL FILE',
          'Consumer Name: Jordan Wrongname',
          'Date of Birth: 1990-12-31',
          'Current Address: 111 Wrong Street, Tampa, FL 33602',
          'Credit Score: 715',
        ].join('\n'),
      },
      { useAi: false }
    );
    applyAutoFillToClient(seqClientB, reportSecond.extracted, ['identity', 'creditProfile'], [reportSecond.fileRecord]);

    assert.equal(seqClientB.firstName, 'Jordan');
    assert.equal(seqClientB.lastName, 'Rivera');
    assert.equal(seqClientB.dateOfBirth, '1988-04-12');
    assert.equal(seqClientB.address, '742 Harbor View Ave');
    assert.equal(seqClientB.city, 'Palm Bay');
    assert.equal(seqClientB.state, 'FL');
    assert.equal(seqClientB.zip, '32905');
    assert.equal(seqClientB.creditProfile.currentScores.transunion, 715);
    assert.equal(seqClientB.creditProfile.personalInfoOnReport?.currentAddress, '742 Harbor View Ave, Palm Bay, FL 32905');
    assert.ok(seqClientB.creditProfile.personalInfoOnReport?.previousAddresses?.some((a: string) => a.includes('111 Wrong Street')));
  });

  it('normalizes SEAVE addresses, blocks collector LLC/EIN/Credit Karma scraping, flags name variants, and honors selective field diffs', async () => {
    const { normalizeStreetAddress } = await import('../server/core/reportParser.js');
    const { mergeDocumentAutoFills } = await import('../server/core/documentExtractor.js');
    const { enrichAutoFillBatch } = await import('../server/core/documentIntelligence.js');

    assert.equal(normalizeStreetAddress('2055 WARRIOR SEAVE'), '2055 Warrior Ave SE');

    const dirtyReportText = [
      'TRANSUNION CONSUMER CREDIT REPORT - VIA CREDIT KARMA',
      'Name: HAYOE NICHOLAS / HAYLE NICHOLAS',
      'Current Address: 2055 WARRIOR SEAVE, BESSEMER, AL 35020',
      'TransUnion Score: 642',
      'Collection Account: CREDIT CONTROL LLC | Tax ID 12-3454486 | Balance: $920 | Status: Open Collection',
    ].join('\n');

    const res = await extractDocumentAutoFill(
      {
        fileName: 'transunion_ck_report.txt',
        rawText: dirtyReportText,
        categoryHint: 'CREDIT_REPORT',
        bureauHint: 'TransUnion',
      },
      { useAi: false }
    );

    // 1. Address normalized cleanly
    assert.equal(res.extracted.identity.address, '2055 Warrior Ave SE');
    // 2. Credit Karma is NEVER auto-filled as monitoringProvider
    assert.ok(!res.extracted.serviceConnections?.monitoringProvider);
    // 3. Collection Agency LLC and random report EIN are NEVER extracted as client business
    assert.ok(!res.extracted.business?.companyName);
    assert.ok(!res.extracted.business?.ein);
    // 4. Slash-delimited name variants extracted cleanly from report
    assert.ok((res.extracted.creditProfile.personalInfoOnReport?.nameVariants?.length ?? 0) >= 2);

    const existingClient: any = makeBlankClient();
    existingClient.firstName = 'Darwin';
    existingClient.lastName = 'Hayle';
    existingClient.email = 'darwin@example.com';

    const enriched = enrichAutoFillBatch(
      [res],
      mergeDocumentAutoFills([res]),
      [{ fileName: 'transunion_ck_report.txt', rawText: dirtyReportText }],
      existingClient
    );
    assert.ok(enriched.conflicts.some((c) => c.field === 'fullName' && c.severity === 'HIGH'));

    // 5. Selective diff application applies ONLY chosen keys, flags mismatch vs legal name, and keeps verified fields
    const updated = applyAutoFillToClient(
      existingClient,
      res.extracted,
      ['identity', 'creditProfile'],
      [res.fileRecord],
      ['address', 'city', 'state', 'zip']
    );
    assert.ok(updated.updatedFields.includes('address'));
    assert.equal(existingClient.firstName, 'Darwin');
    assert.equal(existingClient.lastName, 'Hayle');
    assert.equal(existingClient.address, '2055 Warrior Ave SE');
    assert.equal(existingClient.creditProfile.currentScores.transunion, 642);
    assert.ok(existingClient.creditProfile.personalInfoOnReport?.identityMismatchWarning);
  });

  it('recovers from NVIDIA HTTP 404 by trying fallback models and discovering live /v1/models without noisy text-PDF warnings', async () => {
    const { extractDocumentAutoFill } = await import('../server/core/documentExtractor.js');

    const prevOpenRouter = process.env.OPENROUTER_API_KEY;
    const prevAnthropic = process.env.ANTHROPIC_API_KEY;
    const prevOpenai = process.env.OPENAI_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevNvidia = process.env.NVIDIA_API_KEY;
    const prevNvidiaModel = process.env.NVIDIA_TEXT_MODEL;
    const prevFetch = globalThis.fetch;

    delete process.env.OPENROUTER_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    process.env.NVIDIA_API_KEY = 'nvapi-test-404-recovery-key-9911';
    process.env.NVIDIA_TEXT_MODEL = 'deprecated/old-model-404';

    const triedModels: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url === 'https://integrate.api.nvidia.com/v1/models') {
        return new Response(
          JSON.stringify({ data: [{ id: 'nvidia/llama-3.1-nemotron-ultra-253b-v1' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        triedModels.push(body.model);
        if (body.model === 'nvidia/llama-3.1-nemotron-ultra-253b-v1') {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      documentCategory: 'CREDIT_REPORT',
                      scores: { transunion: 699 },
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ detail: `Function '${body.model}': Not found` }), { status: 404 });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    try {
      const res = await extractDocumentAutoFill(
        {
          fileName: 'transunion_text.txt',
          rawText: 'TransUnion Consumer Report\nConsumer Name: Alex Rivera\nTransUnion Score: 699\nAccount: Chase Sapphire\nBalance: $200',
        },
        { useAi: true }
      );
      assert.equal(res.extracted.extractionMethod, 'DETERMINISTIC+AI');
      assert.equal(res.extracted.creditProfile.scores?.transunion, 699);
      assert.ok(triedModels.includes('deprecated/old-model-404'));
      assert.ok(triedModels.includes('nvidia/llama-3.1-nemotron-ultra-253b-v1'));

      // Even if ALL models return 404 on a searchable text report, deterministic parse succeeds cleanly without scary warning banner
      globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'Function not found for account' }), { status: 404 })) as typeof fetch;
      const fallbackRes = await extractDocumentAutoFill(
        {
          fileName: 'equifax_text.txt',
          rawText: 'Equifax Consumer Report\nConsumer Name: Alex Rivera\nEquifax Score: 688\nAccount: Discover It\nBalance: $100',
        },
        { useAi: true }
      );
      assert.equal(fallbackRes.extracted.extractionMethod, 'DETERMINISTIC');
      assert.equal(fallbackRes.extracted.creditProfile.scores?.equifax, 688);
      assert.equal(fallbackRes.extracted.warnings.some((w) => w.includes('AI extraction unavailable')), false);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOpenRouter;
      if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = prevAnthropic;
      if (prevOpenai === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenai;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = prevNvidia;
      if (prevNvidiaModel === undefined) delete process.env.NVIDIA_TEXT_MODEL;
      else process.env.NVIDIA_TEXT_MODEL = prevNvidiaModel;
    }
  });

  it('uses OpenRouter first for images, scanned PDFs (file-parser mistral-ocr), and text fallback', async () => {
    const { extractDocumentAutoFill, resolveConfiguredAiProviders } = await import(
      '../server/core/documentExtractor.js'
    );

    const prevOpenRouter = process.env.OPENROUTER_API_KEY;
    const prevNvidia = process.env.NVIDIA_API_KEY;
    const prevOpenRouterModel = process.env.OPENROUTER_MODEL;
    const prevFetch = globalThis.fetch;

    process.env.OPENROUTER_API_KEY = 'sk-or-v1-test-openrouter-key-1122';
    process.env.NVIDIA_API_KEY = 'nvapi-secondary-should-stay-second';
    process.env.OPENROUTER_MODEL = 'google/gemini-2.5-flash';

    const providers = resolveConfiguredAiProviders();
    assert.equal(providers[0]?.provider, 'OPENROUTER');
    assert.equal(providers[0]?.supportsPdfBinary, true);

    const capturedBodies: any[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      assert.ok(url.includes('openrouter.ai/api/v1/chat/completions'), `Unexpected URL: ${url}`);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      capturedBodies.push(body);
      // Simulate first model returning 404 once to prove OpenRouter fallback cascade
      if (capturedBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'Model not available' } }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          model: body.model,
          choices: [
            {
              message: {
                content: JSON.stringify({
                  documentCategory: 'GOVERNMENT_ID',
                  identity: {
                    firstName: 'DARWIN',
                    lastName: 'HAYLE',
                    dateOfBirth: '1985-07-20',
                    address: '2055 WARRIOR SEAVE',
                    city: 'BESSEMER',
                    state: 'AL',
                    zip: '35020',
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const sparsePdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF',
        'utf8'
      ).toString('base64');

      const pdfRes = await extractDocumentAutoFill(
        {
          fileName: 'drivers_license_scan.pdf',
          mimeType: 'application/pdf',
          contentBase64: sparsePdf,
        },
        { useAi: true }
      );

      assert.equal(pdfRes.extracted.extractionMethod, 'AI_VISION');
      assert.equal(pdfRes.extracted.identity.firstName, 'Darwin');
      assert.equal(pdfRes.extracted.identity.lastName, 'Hayle');
      assert.equal(pdfRes.extracted.identity.address, '2055 Warrior Ave SE');
      assert.ok(capturedBodies.some((b) => JSON.stringify(b.plugins || []).includes('mistral-ocr')));
      assert.ok(
        capturedBodies.some((b) => JSON.stringify(b.messages || []).includes('"type":"file"'))
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOpenRouter;
      if (prevNvidia === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = prevNvidia;
      if (prevOpenRouterModel === undefined) delete process.env.OPENROUTER_MODEL;
      else process.env.OPENROUTER_MODEL = prevOpenRouterModel;
    }
  });
});
