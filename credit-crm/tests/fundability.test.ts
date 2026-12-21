import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeApplicationVelocity,
  computeUtilizationAndAbo,
  evaluateFundabilityProfile,
} from '../shared/fundingReadiness.js';

function monthsAgoIso(monthsAgo: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - monthsAgo);
  return d.toISOString().slice(0, 10);
}

describe('evaluateFundabilityProfile', () => {
  it('scores a clean, seasoned, low-utilization profile at or above 85', () => {
    const res = evaluateFundabilityProfile({
      inquiries90d: 0,
      recentChargeOffs24m: 0,
      accounts: [
        {
          id: 'acc-1',
          accountName: 'Chase Sapphire',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(18),
          balance: 400,
          creditLimit: 15000,
          status: 'open',
        },
        {
          id: 'acc-2',
          accountName: 'Amex Blue Cash',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(30),
          balance: 0,
          creditLimit: 10000,
          status: 'open',
        },
      ],
      bankRelationships: [
        {
          id: 'bank-1',
          institutionName: 'Navy Federal Credit Union',
          institutionType: 'credit_union',
          openedDate: monthsAgoIso(6),
          initialDeposit: 15000,
          statementCloseoutBalance: 15000,
          productsHeld: ['Checking', 'Savings', 'CD / Money Market', 'Pledge / Secured Loan', 'Overdraft Protection'],
          hasOverdraftOrNegative: false,
          personalPullBureaus: ['transunion'],
          bankingCheckSystem: 'early_warning',
          createdAt: new Date().toISOString(),
        },
      ],
      entity: {
        neutralManagementName: true,
        naicsCode: '541611',
        commercialOrAgentAddress: true,
        domainEmail: true,
        dedicatedBusinessChecking: true,
      },
    });

    assert.ok(res.fundabilityScore >= 85, `Expected >=85, got ${res.fundabilityScore}`);
    assert.equal(res.benchmarkMet, true);
    assert.equal(res.allButOneZero, true);
    assert.equal(res.seasonedBankCount, 1);
    assert.equal(res.entityScore, 100);
    assert.equal(res.blockers.length, 0);
    assert.ok(res.personalTrack.personalScore >= 85);
    assert.equal(res.personalTrack.count524, 1);
    assert.equal(res.businessTrack.entityScore, 100);
    assert.equal(res.businessTrack.seasonedBankCount, 1);
  });

  it('flags high utilization, multiple non-zero cards, inquiries, and charge-offs', () => {
    const res = evaluateFundabilityProfile({
      inquiries90d: 4,
      recentChargeOffs24m: 1,
      accounts: [
        {
          id: 'acc-1',
          accountName: 'Card A',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(4),
          balance: 2500,
          creditLimit: 5000,
          status: 'open',
        },
        {
          id: 'acc-2',
          accountName: 'Card B',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(2),
          balance: 850,
          creditLimit: 2000,
          status: 'open',
        },
      ],
      bankRelationships: [],
      entity: { naicsCode: '541611' },
    });

    assert.equal(res.benchmarkMet, false);
    assert.equal(res.allButOneZero, false);
    assert.ok(res.blockers.length >= 2, `Expected >=2 blockers, got ${res.blockers.length}`);
    assert.ok(res.recommendations.length >= 2);
  });

  it('enforces Chase 5/24 and 90-day bank velocity limits', () => {
    const accounts = Array.from({ length: 5 }, (_, idx) => ({
      id: `acc-${idx}`,
      accountName: `Card ${idx}`,
      accountType: 'revolving' as const,
      isBusinessAccount: false,
      isAuthorizedUser: false,
      openedDate: monthsAgoIso(idx + 1),
      balance: 0,
      creditLimit: 10000,
      status: 'open' as const,
    }));

    const banks = Array.from({ length: 4 }, (_, idx) => ({
      id: `bank-${idx}`,
      institutionName: `Bank ${idx}`,
      institutionType: 'national_bank' as const,
      openedDate: monthsAgoIso(0),
      initialDeposit: 1000,
      statementCloseoutBalance: 1000,
      productsHeld: ['Checking'],
      hasOverdraftOrNegative: false,
      personalPullBureaus: [],
      createdAt: new Date().toISOString(),
    }));

    const velocity = computeApplicationVelocity(accounts, banks);
    assert.equal(velocity.underChase524, false);
    assert.equal(velocity.bankVelocitySafe, false);

    const util = computeUtilizationAndAbo(accounts);
    assert.equal(util.allButOneMet, true);
  });
});
