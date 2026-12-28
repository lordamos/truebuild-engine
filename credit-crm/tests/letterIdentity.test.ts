import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNegativeItems, isGarbageCreditorName, letterDateOfBirth, letterSsnLast4 } from '../server/core/letterIdentity.js';
import { generateClientCustomDisputeLetters } from '../server/core/letterCustomizer.js';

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
});
