import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDemoClientFixture, DEMO_CLIENT_ID } from '../shared/demoClientFixture.js';
import { evaluateClientFundability } from '../shared/fundingReadiness.js';
import {
  groupTradelinesByBureau,
  negativeItemsToBureauRows,
} from '../shared/threeBureauComparator.js';

describe('demoClientFixture', () => {
  it('produces realistic fundability blockers, 3-bureau discrepancies, and dispute rounds', () => {
    const fixedDate = new Date('2026-12-09T12:00:00Z');
    const demo = buildDemoClientFixture(fixedDate);

    assert.equal(demo.id, DEMO_CLIENT_ID);
    const evaluation = evaluateClientFundability(demo, fixedDate);
    assert.equal(evaluation.fundabilityScore, 65);
    assert.equal(evaluation.benchmarkMet, false);
    assert.equal(evaluation.entityScore, 100);
    assert.equal(evaluation.seasonedBankCount, 1);
    assert.ok(evaluation.blockers.some((b) => b.includes('charge-off(s)')));

    const rows = negativeItemsToBureauRows(demo.creditProfile.negativeItems, []);
    const grouped = groupTradelinesByBureau(rows, true);
    assert.equal(grouped.length, 2);
    assert.ok((demo.fcraSession?.disputeRounds?.length ?? 0) >= 2);

    const staticJson = JSON.parse(
      readFileSync(resolve(process.cwd(), 'data/sample-client-fixture.json'), 'utf8')
    );
    assert.equal(staticJson.id, DEMO_CLIENT_ID);
    assert.equal(staticJson.fundingReadiness.bankRelationships.length, 2);
  });
});
