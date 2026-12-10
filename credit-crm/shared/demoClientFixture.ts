import { scheduleDisputeTimers } from './disputeTimers.js';
import { normalizeItemKey, toBaselineSnapshot } from './disputeEngine.js';
import type { Client } from './types/credit.js';

export const DEMO_CLIENT_ID = 'demo-marcus-vance';

function monthsAgoIso(monthsAgo: number, asOfDate: Date): string {
  const d = new Date(asOfDate);
  d.setUTCMonth(d.getUTCMonth() - monthsAgo);
  return d.toISOString().slice(0, 10);
}

function daysAgoIso(daysAgo: number, asOfDate: Date): string {
  const d = new Date(asOfDate);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Builds a complete, deterministic demo Client fixture showcasing:
 * - Multi-bureau tradeline mismatches for ThreeBureauComparator
 * - Seasoned bank relationships & clean 5/24 / ABO metrics for FundingReadinessPanel & BankStackingPlanner
 * - Round #1/#2 dispute history, tactic checklist progress, and deleted-item baseline for FcraWalkthroughEngine
 */
export function buildDemoClientFixture(asOfDate: Date = new Date()): Client {
  const nowIso = asOfDate.toISOString();
  const round1Delivered = daysAgoIso(22, asOfDate);
  const round1Timers = scheduleDisputeTimers({
    deliveredDate: round1Delivered,
    extended45DayWindow: false,
    responseReceivedDate: daysAgoIso(3, asOfDate),
    followUpDays: 10,
  });
  const round2Delivered = daysAgoIso(12, asOfDate);
  const round2Timers = scheduleDisputeTimers({
    deliveredDate: round2Delivered,
    extended45DayWindow: true,
    responseReceivedDate: daysAgoIso(2, asOfDate),
    followUpDays: 10,
  });

  const negativeItems: Client['creditProfile']['negativeItems'] = [
    {
      id: 'demo-neg-1',
      type: 'COLLECTION',
      bureau: 'Equifax',
      creditor: 'Midland Credit Management',
      accountNumber: 'XXXX-8821',
      balance: 1240,
      dateOpened: '2023-04-10',
      dateOfFirstDelinquency: '2024-03-01',
      impactScore: 5,
      disputeStrategy: 'FORMAL_FCRA',
      notes: 'Reported balance & DOFD conflict with Experian',
    },
    {
      id: 'demo-neg-2',
      type: 'COLLECTION',
      bureau: 'Experian',
      creditor: 'Midland Credit Management',
      accountNumber: '8821',
      balance: 1490,
      dateOpened: '2023-05-15',
      dateOfFirstDelinquency: '2024-05-01',
      impactScore: 5,
      disputeStrategy: 'FORMAL_FCRA',
      notes: 'Higher balance and shifted DOFD on Experian',
    },
    {
      id: 'demo-neg-3',
      type: 'CHARGE_OFF',
      bureau: 'TransUnion',
      creditor: 'First Premier Bank',
      accountNumber: 'XXXX-4410',
      balance: 920,
      dateOpened: '2021-11-01',
      dateOfFirstDelinquency: '2023-09-15',
      impactScore: 4,
      disputeStrategy: 'FORMAL_FCRA',
    },
    {
      id: 'demo-neg-4',
      type: 'CHARGE_OFF',
      bureau: 'Equifax',
      creditor: 'First Premier Bank',
      accountNumber: '4410',
      balance: 780,
      dateOpened: '2021-10-01',
      dateOfFirstDelinquency: '2023-09-15',
      impactScore: 4,
      disputeStrategy: 'FORMAL_FCRA',
    },
  ];

  const baselineSnapshot = negativeItems.map((item) => toBaselineSnapshot(item, nowIso));

  return {
    id: DEMO_CLIENT_ID,
    firstName: 'Marcus',
    lastName: 'Vance (Demo)',
    email: 'marcus.demo@vanceadvisory.com',
    phone: '(321) 555-0184',
    address: '1420 Palm Bay Rd NE, Suite 210',
    city: 'Palm Bay',
    state: 'FL',
    zip: '32905',
    companyName: 'Vance Advisory Group LLC',
    ein: '88-4192041',
    businessType: 'LLC',
    businessProfile: {
      formationState: 'FL',
      formationYear: 2023,
      entityType: 'LLC',
      operatingAgreementFiled: true,
      activeGoodStanding: true,
      einLetterStatus: 'VERIFIED_CP575',
      ownershipPercentage: 100,
      addressType: 'EXECUTIVE_SUITE',
      dedicatedSuiteNumber: '210',
      websiteUrl: 'https://vanceadvisory.com',
      businessEmail: 'marcus@vanceadvisory.com',
      businessPhone: '(321) 555-0190',
      has411Listing: true,
      hasGoogleBusinessProfile: true,
      actualOperationsDescription: 'B2B management consulting and operations advisory',
      currentNaicsCode: '541611',
      hasDedicatedBusinessBank: true,
      businessBankName: 'Navy Federal Business Checking',
      monthsInBusiness: 28,
      averageMonthlyRevenue: 24500,
      comminglingDetected: false,
    },
    fundingReadiness: {
      bankRelationships: [
        {
          id: 'demo-bank-nfcu',
          institutionName: 'Navy Federal Credit Union',
          institutionType: 'credit_union',
          openedDate: monthsAgoIso(6, asOfDate),
          initialDeposit: 12000,
          statementCloseoutBalance: 14500,
          productsHeld: [
            'Checking',
            'Savings',
            'CD / Money Market',
            'Pledge / Secured Loan',
            'Overdraft Protection',
          ],
          hasOverdraftOrNegative: false,
          personalPullBureaus: ['transunion'],
          bankingCheckSystem: 'early_warning',
          pullBehaviorNotes:
            'Membership & savings-secured pledge loan avoid hard pulls; personal cards typically pull TransUnion.',
          createdAt: nowIso,
        },
        {
          id: 'demo-bank-chase',
          institutionName: 'Chase Business Banking',
          institutionType: 'national_bank',
          openedDate: monthsAgoIso(4, asOfDate),
          initialDeposit: 10500,
          statementCloseoutBalance: 11200,
          productsHeld: ['Checking', 'Savings', 'Direct Deposit'],
          hasOverdraftOrNegative: false,
          personalPullBureaus: ['experian'],
          bankingCheckSystem: 'chexsystems',
          pullBehaviorNotes:
            'Sequence Chase early while under 5/24; keep clean business checking cash flow.',
          createdAt: nowIso,
        },
      ],
      trackedAccounts: [
        {
          id: 'demo-acct-1',
          accountName: 'Chase Freedom Unlimited',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(18, asOfDate),
          balance: 400,
          creditLimit: 15000,
          status: 'open',
        },
        {
          id: 'demo-acct-2',
          accountName: 'Amex Blue Cash Everyday',
          accountType: 'revolving',
          isBusinessAccount: false,
          isAuthorizedUser: false,
          openedDate: monthsAgoIso(30, asOfDate),
          balance: 0,
          creditLimit: 10000,
          status: 'open',
        },
      ],
      entitySettings: {
        inquiries90d: 0,
        naicsCode: '541611',
        neutralManagementName: true,
        commercialOrAgentAddress: true,
        domainEmail: true,
        dedicatedBusinessChecking: true,
        updatedAt: nowIso,
      },
    },
    plan: 'A',
    stage: 'DISPUTE_ACTIVE',
    signedAt: monthsAgoIso(2, asOfDate),
    intakeToken: 'demo-intake-token-vance',
    creditProfile: {
      currentScores: {
        equifax: 642,
        experian: 638,
        transunion: 651,
      },
      targetScore: 760,
      reportText: 'Demo tri-bureau audit profile for Marcus Vance.',
      negativeItems,
      debtAccounts: [
        {
          id: 'demo-debt-1',
          creditor: 'Chase Freedom Unlimited',
          balance: 400,
          interestRate: 19.99,
          minimumPayment: 35,
          creditLimit: 15000,
          type: 'CREDIT_CARD',
        },
        {
          id: 'demo-debt-2',
          creditor: 'Amex Blue Cash Everyday',
          balance: 0,
          interestRate: 21.49,
          minimumPayment: 0,
          creditLimit: 10000,
          type: 'CREDIT_CARD',
        },
      ],
      currentUtilization: 1.6,
      totalAvailableCredit: 25000,
      totalDebt: 400,
      oldestAccountAge: 30,
      numberOfInquiries: 0,
    },
    fcraSession: {
      currentStep: 1,
      discrepanciesAudited: [],
      evidenceFiles: [
        {
          id: 'demo-ev-1',
          title: 'Initial 3-Bureau Reports (AnnualCreditReport)',
          type: 'INITIAL_REPORT',
          bureau: 'Experian',
          dateSentOrDelivered: monthsAgoIso(1, asOfDate),
          fileNotes: 'Baseline snapshot captured prior to Round #1 mailings.',
          verified: true,
          createdAt: nowIso,
        },
        {
          id: 'demo-ev-2',
          title: 'Round #1 USPS Certified Mail Receipt (Experian)',
          type: 'CERTIFIED_MAIL_RECEIPT',
          bureau: 'Experian',
          trackingNumber: '9407111899562941008812',
          dateSentOrDelivered: round1Delivered,
          fileNotes: 'Archive USPS proof before 105-day reminder deadline.',
          verified: true,
          createdAt: nowIso,
        },
      ],
      investigationDeadlines: [
        {
          bureau: 'Experian',
          trackingNumber: '9407111899562941008812',
          deliveredDate: round1Delivered,
          day30Deadline: round1Timers.investigationDueDate || undefined,
          investigationWindowDays: round1Timers.investigationWindowDays,
          trackingArchiveDueDate: round1Timers.uspsArchiveByDate || undefined,
          responseReceivedDate: daysAgoIso(3, asOfDate),
          followUpWindowDays: round1Timers.followUpWindowDays,
          followUpTargetDate: round1Timers.followUpTargetDate || undefined,
          angleType: 'FCRA_FORMAL_DISPUTE',
          channel: 'USPS_CERTIFIED',
          status: 'VERIFIED_WITHOUT_METHOD',
          outcomeNotes: 'Verified without Method of Verification; escalate to MOV Round #2.',
        },
        {
          bureau: 'Equifax',
          trackingNumber: '9407111899562941009944',
          deliveredDate: round2Delivered,
          day30Deadline: round2Timers.investigationDueDate || undefined,
          investigationWindowDays: round2Timers.investigationWindowDays,
          trackingArchiveDueDate: round2Timers.uspsArchiveByDate || undefined,
          responseReceivedDate: daysAgoIso(2, asOfDate),
          followUpWindowDays: round2Timers.followUpWindowDays,
          followUpTargetDate: round2Timers.followUpTargetDate || undefined,
          angleType: 'PARTIAL_MOD_AUDIT',
          channel: 'USPS_CERTIFIED',
          status: 'PARTIALLY_MODIFIED',
          outcomeNotes: 'Balance altered without DOFD correction; ready for Round #3.',
        },
      ],
      checkedTacticSteps: {
        'FCRA_FORMAL_DISPUTE::Use full official reports (such as annualcreditreport.com) rather than summary monitoring apps alone': true,
        'FCRA_FORMAL_DISPUTE::Specify exact inaccurate fields, dates, or balances so the dispute is concrete rather than boilerplate': true,
        'METHOD_OF_VERIFICATION::Wait the required 30/45-day investigation clock and log exact delivery/response dates': true,
      },
      disputeRounds: [
        {
          id: 'demo-round-2',
          roundNumber: 2,
          bureau: 'Equifax',
          angleType: 'PARTIAL_MOD_AUDIT',
          channel: 'USPS_CERTIFIED',
          trackingNumber: '9407111899562941009944',
          deliveredDate: round2Delivered,
          investigationWindowDays: round2Timers.investigationWindowDays,
          investigationDueDate: round2Timers.investigationDueDate || undefined,
          trackingArchiveDueDate: round2Timers.uspsArchiveByDate || undefined,
          responseReceivedDate: daysAgoIso(2, asOfDate),
          followUpWindowDays: round2Timers.followUpWindowDays,
          followUpTargetDate: round2Timers.followUpTargetDate || undefined,
          outcome: 'PARTIALLY_MODIFIED',
          nextAction: 'Audit modified balance vs baseline snapshot within 7-14d window',
          humanReviewed: true,
          createdAt: nowIso,
        },
        {
          id: 'demo-round-1',
          roundNumber: 1,
          bureau: 'Experian',
          angleType: 'FCRA_FORMAL_DISPUTE',
          channel: 'USPS_CERTIFIED',
          trackingNumber: '9407111899562941008812',
          deliveredDate: round1Delivered,
          investigationWindowDays: round1Timers.investigationWindowDays,
          investigationDueDate: round1Timers.investigationDueDate || undefined,
          trackingArchiveDueDate: round1Timers.uspsArchiveByDate || undefined,
          responseReceivedDate: daysAgoIso(3, asOfDate),
          followUpWindowDays: round1Timers.followUpWindowDays,
          followUpTargetDate: round1Timers.followUpTargetDate || undefined,
          outcome: 'VERIFIED_UNCHANGED',
          nextAction: 'Escalate to Method of Verification (MOV) Round #2',
          humanReviewed: true,
          createdAt: nowIso,
        },
      ],
      baselineSnapshot,
      deletedHistory: [
        {
          id: 'demo-del-1',
          itemKey: normalizeItemKey({
            bureau: 'Experian',
            itemType: 'COLLECTION',
            creditor: 'Portfolio Recovery Associates',
            accountNumberMasked: 'XXXX-3109',
          }),
          bureau: 'Experian',
          creditor: 'Portfolio Recovery Associates',
          itemType: 'COLLECTION',
          accountNumberMasked: 'XXXX-3109',
          deletedOn: monthsAgoIso(2, asOfDate),
          roundNumber: 1,
          noticeReceived: false,
        },
      ],
      completedSteps: [1, 2, 3],
      updatedAt: nowIso,
    },
    agentOutputs: {},
    emailLog: [],
    disputes: [],
    invoice: {
      id: 'demo-inv-1',
      clientId: DEMO_CLIENT_ID,
      amount: 1000,
      lineItem: 'Commercial Underwriting & Business Credit Consulting Services',
      status: 'PAID',
      issuedAt: monthsAgoIso(2, asOfDate),
      dueAt: monthsAgoIso(1, asOfDate),
      paidAt: monthsAgoIso(1, asOfDate),
      overdueAlertSent: false,
    },
    notes: 'Demo client seeded for immediate preview of 3-Bureau Comparator, Funding Readiness, Bank Stacking Planner, and FCRA Rounds.',
    createdAt: monthsAgoIso(2, asOfDate),
    updatedAt: nowIso,
  };
}
