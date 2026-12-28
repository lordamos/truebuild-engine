import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNegativeItems, isGarbageCreditorName, itemMatchesBureau, letterDateOfBirth, letterSsnLast4, purgeGarbageDrafts, replaceRegeneratedDrafts } from '../server/core/letterIdentity.js';
import { generateClientCustomDisputeLetters } from '../server/core/letterCustomizer.js';
import { parseReport } from '../server/core/reportParser.js';

const item = (creditor: string, balance = 479) => ({
  id: Math.random().toString(), type: 'COLLECTION' as const, bureau: 'Experian', creditor,
  balance, impactScore: 4 as const, disputeStrategy: 'DEBT_VALIDATION' as const,
});

describe('letterIdentity', () => {
  it('uses profile SSN last4 and DOB, never dossier id', () => {
    const client: any = { id: '17d97db2-7bf8-4790-9a47-ab3108481d1b', ssnLast4: '7319', dateOfBirth: '1988-04-12' };
    assert.equal(letterSsnLast4(client), '7319');
    assert.equal(letterDateOfBirth(client), '04/12/1988');
    assert.equal(letterSsnLast4({ id: client.id } as any), 'XXXX');
  });

  it('filters parser garbage and dedupes identical items', () => {
    for (const name of ['RECENT', 'DAYS', 'KNOW YOUR RIGHTS', 'ADDRESS200 14TH AVE E,', 'ACCOUNT DETAILS', 'CURRENT', "YOU'VE MADE 25% OF PAYMENTS", 'JFMAMJJASOND', 'Amount']) {
      assert.equal(isGarbageCreditorName(name), true, name);
    }
    const cleaned = cleanNegativeItems([
      item('JEFFERSON CAPITAL SYSTEMS'), item('JEFFERSON CAPITAL SYSTEMS'),
      item('JEFFERSON CAPITAL SYSTEMS', 1042), item('RECENT'), item('CREDIT CONTROL, LLC', 1090),
    ] as any);
    assert.equal(cleaned.length, 3);
  });

  it('filters concatenated field labels and status-as-account items, keeps real creditors', () => {
    for (const name of ['Last paymentNo Info', 'OpenedMay 01, 2020', 'OpenedNov 01, 2025', 'No Info', 'Open', 'May 01 2020']) {
      assert.equal(isGarbageCreditorName(name), true, name);
    }
    for (const name of ['CREDIT ACCEPTANCE', 'JEFFERSON CAPITAL SYSTEMS', 'LVNV FUNDING LLC', 'MISSION LANE', 'PREMIER BANKCARD']) {
      assert.equal(isGarbageCreditorName(name), false, name);
    }
    const cleaned = cleanNegativeItems([
      { ...item('Last paymentNo Info', 0) },
      { ...item('OpenedMay 01, 2020', 0) },
      { ...item('SOME CREDITOR', 0), accountNumber: 'Open' },
      { ...item('MISSION LANE', 0), accountNumber: 'XXXX4821' },
      { ...item('CREDIT ACCEPTANCE', 11280), accountNumber: 'XXXX9034' },
    ] as any);
    assert.deepEqual(cleaned.map(i => i.creditor), ['MISSION LANE', 'CREDIT ACCEPTANCE']);
  });

  it('generated bureau letter carries identity and clean items', () => {
    const client: any = {
      id: '17d97db2-7bf8-4790-9a47-ab3108481d1b', firstName: 'Test', lastName: 'Client',
      address: '1 Main St', city: 'Palm Bay', state: 'FL', zip: '32909', phone: '555', email: 't@example.com',
      ssnLast4: '7319', dateOfBirth: '1988-04-12', documents: [],
    };
    const profile: any = { negativeItems: [item('JEFFERSON CAPITAL SYSTEMS'), item('JEFFERSON CAPITAL SYSTEMS'), item('RECENT')] };
    const letters = generateClientCustomDisputeLetters(client, profile, { targetBureaus: ['Experian'] });
    assert.equal(letters.length, 1);
    assert.match(letters[0].content, /SSN: XXX-XX-7319/);
    assert.match(letters[0].content, /Date of Birth: 04\/12\/1988/);
    assert.doesNotMatch(letters[0].content, /1d1b|XX\/XX\/19XX|RECENT/);
    assert.equal((letters[0].content.match(/DISPUTED ITEM/g) || []).length, 1);
  });

  it('exact live garbage x3 dropped, All-3-Bureaus real creditors retained in TU letter', () => {
    const tu = (creditor: string, balance = 0, bureau = 'TransUnion') => ({ ...item(creditor, balance), bureau });
    const profile: any = { negativeItems: [
      tu('Last paymentNo Info'), tu('Last paymentNo Info'), tu('Last paymentNo Info'),
      tu('OpenedJul 01, 2024'), tu('OpenedOct 01, 2025'),
      { ...tu('SOME CREDITOR'), accountNumber: 'Open' },
      tu('CREDIT ACCEPTANCE', 11280, 'All 3 Bureaus'),
      tu('JEFFERSON CAPITAL SYSTEMS', 1964, 'All 3 Bureaus'),
      tu('LVNV FUNDING LLC', 432, ''),
    ]};
    assert.equal(itemMatchesBureau(profile.negativeItems[6], 'TransUnion'), true);
    const client: any = { id: 'x1', firstName: 'Test', lastName: 'Client', address: '1 Main St', city: 'Palm Bay', state: 'FL', zip: '32909', phone: '555', email: 't@example.com', documents: [] };
    const letters = generateClientCustomDisputeLetters(client, profile, { targetBureaus: ['TransUnion'] });
    assert.equal(letters.length, 1);
    assert.match(letters[0].content, /CREDIT ACCEPTANCE/);
    assert.match(letters[0].content, /JEFFERSON CAPITAL/);
    assert.match(letters[0].content, /LVNV FUNDING/);
    assert.doesNotMatch(letters[0].content, /Last paymentNo Info|OpenedJul|OpenedOct|Account Identifier: Open/);
  });

  it('parser source rejects field-label blocks, keeps real negative tradeline', () => {
    const raw = [
      'TransUnion Credit Report', 'Score: 590', '',
      'Last paymentNo Info', 'Status: Collection', 'Balance: $0', '',
      'OpenedJul 01, 2024', 'Status: Charge Off', 'Balance: $0', '',
      'CREDIT ACCEPTANCE', 'Status: Repossession Charge Off', 'Balance: $11,280', 'Account #: XXXX9034', 'Opened: 08/14/2025',
    ].join('\n');
    const parsed = parseReport(raw, { bureauHint: 'TransUnion' });
    assert.deepEqual(parsed.negativeItems.map(i => i.creditor), ['CREDIT ACCEPTANCE']);
  });

  it('regeneration replaces stale garbage drafts, keeps sent history', () => {
    const stale: any = { id: 'old', status: 'DRAFT', bureau: 'TransUnion', content: 'DISPUTED ITEM 1: LAST PAYMENTNO INFO' };
    const sent: any = { id: 'sent', status: 'SENT', bureau: 'TransUnion', content: 'sent' };
    const fresh: any = { id: 'new', status: 'DRAFT', bureau: 'TransUnion', content: 'DISPUTED ITEM 1: CREDIT ACCEPTANCE' };
    assert.deepEqual(replaceRegeneratedDrafts([stale, sent], [fresh]).map(l => l.id), ['sent', 'new']);
    assert.deepEqual(purgeGarbageDrafts([stale, sent, fresh]).map(l => l.id), ['sent', 'new']);
  });
});
