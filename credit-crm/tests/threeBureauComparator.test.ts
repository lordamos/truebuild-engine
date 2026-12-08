import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupTradelinesByBureau,
  negativeItemsToBureauRows,
} from '../shared/threeBureauComparator.js';
import type { NegativeItem } from '../shared/types/credit.js';

describe('threeBureauComparator', () => {
  it('groups tradelines across bureaus and detects balance, date, and status mismatches', () => {
    const grouped = groupTradelinesByBureau([
      {
        furnisherName: 'Capital One',
        itemCategory: 'collection',
        bureau: 'Equifax',
        balance: 1200,
        creditLimit: 2000,
        dateOpened: '2022-01-10',
        dofd: '2024-03-01',
        status: 'Collection',
        accountNumber: 'XXXX1122',
      },
      {
        furnisherName: 'Capital One',
        itemCategory: 'collection',
        bureau: 'Experian',
        balance: 1450,
        creditLimit: 2000,
        dateOpened: '2022-02-10',
        dofd: '2024-03-01',
        status: 'Charge-Off',
        accountNumber: 'XXXX1122',
      },
    ]);

    assert.equal(grouped.length, 1);
    const fields = grouped[0].discrepancies.map((d) => d.field);
    assert.deepEqual(fields, ['balance', 'dateOpened', 'status']);
  });

  it('converts NegativeItem entries into comparable bureau rows', () => {
    const items: NegativeItem[] = [
      {
        id: 'n1',
        type: 'CHARGE_OFF',
        bureau: 'Equifax',
        creditor: 'Midland Credit',
        accountNumber: '8821',
        balance: 800,
        impactScore: 5,
        disputeStrategy: 'FORMAL_FCRA',
      },
      {
        id: 'n2',
        type: 'CHARGE_OFF',
        bureau: 'TransUnion',
        creditor: 'Midland Credit',
        accountNumber: '8821',
        balance: 950,
        impactScore: 5,
        disputeStrategy: 'FORMAL_FCRA',
      },
    ];

    const rows = negativeItemsToBureauRows(items, []);
    const grouped = groupTradelinesByBureau(rows, true);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].discrepancies[0].field, 'balance');
  });
});
