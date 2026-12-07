import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addBusinessDaysIso,
  auditBaselineAndReinsertions,
  computePartialModification,
  detectReinsertion,
  normalizeItemKey,
  suggestNextRoundAngle,
  toBaselineSnapshot,
} from '../shared/disputeEngine.js';
import type { NegativeItem } from '../shared/types/credit.js';

describe('disputeEngine', () => {
  it('flags partially_modified when tracked baseline fields change', () => {
    const prevItem: NegativeItem = {
      id: 'neg-1',
      type: 'CHARGE_OFF',
      bureau: 'Experian',
      creditor: 'First Premier Bank',
      accountNumber: 'XXXX-4410',
      balance: 4200,
      dateOpened: '2022-01-15',
      dateOfFirstDelinquency: '2024-02-01',
      impactScore: 5,
      disputeStrategy: 'FORMAL_FCRA',
    };
    const baseline = toBaselineSnapshot(prevItem, '2026-10-01T00:00:00Z');
    const updatedItem: NegativeItem = {
      ...prevItem,
      balance: 3900,
    };

    const res = computePartialModification(baseline, updatedItem);
    assert.equal(res.diffStatus, 'partially_modified');
    assert.equal(res.isPartiallyModified, true);
    assert.deepEqual(res.changedFields.balance, { old: 4200, new: 3900 });
  });

  it('detects reinsertion across normalized creditor/account keys and computes 5-business-day notice', () => {
    const deletedHistory = [
      {
        id: 'del-1',
        itemKey: normalizeItemKey({
          bureau: 'experian',
          itemType: 'COLLECTION',
          creditor: 'Acme Collections',
          accountNumberMasked: 'XXXX-4410',
        }),
        bureau: 'experian',
        creditor: 'Acme Collections',
        itemType: 'COLLECTION' as const,
        accountNumberMasked: 'XXXX-4410',
        deletedOn: '2026-10-01',
        roundNumber: 1,
        noticeReceived: false,
      },
    ];

    const currentItems: NegativeItem[] = [
      {
        id: 'neg-2',
        type: 'COLLECTION',
        bureau: 'Experian',
        creditor: 'AcmeCollections',
        accountNumber: '4410',
        balance: 950,
        impactScore: 4,
        disputeStrategy: 'DEBT_VALIDATION',
      },
    ];

    const hits = detectReinsertion(currentItems, deletedHistory, {
      noticeReceived: false,
      detectedDate: '2026-12-04', // Friday -> +5 business days skips weekends -> 2026-12-11
    });

    assert.equal(hits.length, 1);
    assert.equal(hits[0].priorDeletedSnapshotId, 'del-1');
    assert.equal(hits[0].potentialNoticeIssue, true);
    assert.equal(hits[0].fiveBusinessDayNoticeTarget, '2026-12-11');
    assert.equal(addBusinessDaysIso('2026-12-04', 5), '2026-12-11');

    const audit = auditBaselineAndReinsertions(currentItems, [], deletedHistory, {
      noticeReceived: false,
      detectedDate: '2026-12-04',
    });
    assert.equal(audit.newItemsCount, 1);
    assert.equal(audit.reinsertions.length, 1);
  });

  it('suggests the next escalation angle based on round outcome', () => {
    assert.equal(suggestNextRoundAngle('REINSERTED', 'FCRA_FORMAL_DISPUTE'), 'REINSERTION_CHALLENGE');
    assert.equal(
      suggestNextRoundAngle('PARTIALLY_MODIFIED', 'FCRA_FORMAL_DISPUTE'),
      'PARTIAL_MOD_AUDIT'
    );
    assert.equal(
      suggestNextRoundAngle('VERIFIED_UNCHANGED', 'FCRA_FORMAL_DISPUTE'),
      'METHOD_OF_VERIFICATION'
    );
    assert.equal(
      suggestNextRoundAngle('VERIFIED_UNCHANGED', 'METHOD_OF_VERIFICATION'),
      'CFPB_COMPLAINT'
    );
    assert.equal(suggestNextRoundAngle('VERIFIED_UNCHANGED', 'CFPB_COMPLAINT'), 'LEGAL_THREAT');
  });
});
