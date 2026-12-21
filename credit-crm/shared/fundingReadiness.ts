import type {
  BankRelationship,
  Client,
  EntityReadinessSettings,
  FundingReadinessProfile,
  TrackedCreditAccount,
} from './types/credit.js';

export interface ApplicationVelocitySummary {
  revolving24mCount: number;
  underChase524: boolean;
  banks90dCount: number;
  bankVelocitySafe: boolean;
}

export interface UtilizationAboSummary {
  totalBalance: number;
  totalLimit: number;
  utilizationPct: number;
  cardCount: number;
  cardsWithBalanceCount: number;
  allButOneMet: boolean;
}

export interface EnrichedBankRelationship extends BankRelationship {
  seasoningMonths: number;
  productsCount: number;
  meetsSeasoning3m: boolean;
  meetsSeasoning24m: boolean;
  meets5Products: boolean;
  low5RatingTier: boolean;
}

export function computeSeasoningMonths(
  openedDateIso: string | undefined,
  asOfDate: Date = new Date()
): number {
  if (!openedDateIso) return 0;
  const opened = new Date(openedDateIso);
  if (Number.isNaN(opened.getTime())) return 0;
  const diffMs = asOfDate.getTime() - opened.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24 * 30.4375)));
}

export function computeApplicationVelocity(
  accounts: TrackedCreditAccount[] = [],
  bankRelationships: BankRelationship[] = [],
  asOfDate: Date = new Date()
): ApplicationVelocitySummary {
  const cutoff24m = new Date(asOfDate);
  cutoff24m.setUTCMonth(cutoff24m.getUTCMonth() - 24);

  const cutoff90d = new Date(asOfDate);
  cutoff90d.setUTCDate(cutoff90d.getUTCDate() - 90);

  const revolving24m = accounts.filter((acc) => {
    if (!acc.openedDate) return false;
    const isPersonalRevolving =
      acc.accountType === 'revolving' && !acc.isBusinessAccount && !acc.isAuthorizedUser;
    return isPersonalRevolving && new Date(acc.openedDate) >= cutoff24m;
  });

  const banks90d = bankRelationships.filter((bank) => {
    if (!bank.openedDate) return false;
    return new Date(bank.openedDate) >= cutoff90d;
  });

  return {
    revolving24mCount: revolving24m.length,
    underChase524: revolving24m.length < 5,
    banks90dCount: banks90d.length,
    bankVelocitySafe: banks90d.length <= 3,
  };
}

export function computeUtilizationAndAbo(
  accounts: TrackedCreditAccount[] = []
): UtilizationAboSummary {
  const revolvingCards = accounts.filter(
    (acc) => acc.accountType === 'revolving' && !acc.isBusinessAccount && acc.status !== 'closed'
  );
  const totalBalance = revolvingCards.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
  const totalLimit = revolvingCards.reduce((sum, c) => sum + (Number(c.creditLimit) || 0), 0);
  const utilizationPct = totalLimit > 0 ? (totalBalance / totalLimit) * 100 : 0;
  const cardsWithBalance = revolvingCards.filter((c) => (Number(c.balance) || 0) > 0);
  const allButOneMet = revolvingCards.length > 0 && cardsWithBalance.length <= 1;

  return {
    totalBalance,
    totalLimit,
    utilizationPct,
    cardCount: revolvingCards.length,
    cardsWithBalanceCount: cardsWithBalance.length,
    allButOneMet,
  };
}

export function enrichBankRelationships(
  bankRelationships: BankRelationship[] = [],
  asOfDate: Date = new Date()
): EnrichedBankRelationship[] {
  return bankRelationships.map((bank) => {
    const seasoningMonths = computeSeasoningMonths(bank.openedDate, asOfDate);
    const productsCount = Array.isArray(bank.productsHeld) ? bank.productsHeld.length : 0;
    const closeout = Number(bank.statementCloseoutBalance) || 0;
    return {
      ...bank,
      seasoningMonths,
      productsCount,
      meetsSeasoning3m: seasoningMonths >= 3,
      meetsSeasoning24m: seasoningMonths >= 24,
      meets5Products: productsCount >= 5,
      low5RatingTier: closeout >= 10000 && closeout <= 39000,
    };
  });
}

export function buildDefaultEntitySettings(client: Client): EntityReadinessSettings {
  const biz = client.businessProfile;
  const companyLower = (client.companyName || '').toLowerCase();
  const hasHighRiskWord = ['credit', 'repair', 'funding', 'capital', 'consulting', 'crypto'].some(
    (kw) => companyLower.includes(kw)
  );
  const commercialAddress =
    biz?.addressType === 'BRICK_AND_MORTAR' || biz?.addressType === 'EXECUTIVE_SUITE';

  return {
    inquiries90d: Math.max(0, Number(client.creditProfile?.numberOfInquiries) || 0),
    naicsCode: biz?.currentNaicsCode || '541611',
    neutralManagementName: Boolean(client.companyName && !hasHighRiskWord),
    commercialOrAgentAddress: Boolean(commercialAddress),
    domainEmail: Boolean(
      biz?.businessEmail && !/@(gmail|yahoo|hotmail|outlook|aol)\./i.test(biz.businessEmail)
    ),
    dedicatedBusinessChecking: Boolean(biz?.hasDedicatedBusinessBank),
    updatedAt: new Date().toISOString(),
  };
}

export function getOrInitFundingReadiness(client: Client): FundingReadinessProfile {
  if (client.fundingReadiness) {
    return {
      bankRelationships: client.fundingReadiness.bankRelationships ?? [],
      trackedAccounts: client.fundingReadiness.trackedAccounts ?? [],
      entitySettings: client.fundingReadiness.entitySettings ?? buildDefaultEntitySettings(client),
    };
  }

  const seededAccounts: TrackedCreditAccount[] = (client.creditProfile?.debtAccounts ?? [])
    .filter((acc) => acc.type === 'CREDIT_CARD')
    .map((acc) => ({
      id: acc.id,
      accountName: acc.creditor,
      accountType: 'revolving' as const,
      isBusinessAccount: false,
      isAuthorizedUser: false,
      openedDate: client.createdAt ? client.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10),
      balance: Number(acc.balance) || 0,
      creditLimit: Number(acc.creditLimit) || 0,
      status: 'open' as const,
    }));

  return {
    bankRelationships: [],
    trackedAccounts: seededAccounts,
    entitySettings: buildDefaultEntitySettings(client),
  };
}

export interface FundabilityEvaluationInput {
  accounts?: TrackedCreditAccount[];
  bankRelationships?: BankRelationship[];
  entity?: Partial<EntityReadinessSettings>;
  inquiries90d?: number;
  recentChargeOffs24m?: number;
  asOfDate?: Date;
}

export interface FundabilityEvaluation {
  fundabilityScore: number;
  benchmarkMet: boolean;
  utilizationPct: number;
  allButOneZero: boolean;
  count524: number;
  maxPrimaryLimit: number;
  seasonedBankCount: number;
  entityScore: number;
  blockers: string[];
  recommendations: string[];
  personalTrack: {
    personalScore: number;
    utilizationPct: number;
    allButOneZero: boolean;
    count524: number;
    inquiries90d: number;
    recentChargeOffs24m: number;
    maxPrimaryLimit: number;
    blockers: string[];
  };
  businessTrack: {
    entityScore: number;
    bankVelocitySafe: boolean;
    banks90dCount: number;
    seasonedBankCount: number;
    totalBanksLogged: number;
    blockers: string[];
  };
}

export function evaluateFundabilityProfile({
  accounts = [],
  bankRelationships = [],
  entity = {},
  inquiries90d = 0,
  recentChargeOffs24m = 0,
  asOfDate = new Date(),
}: FundabilityEvaluationInput): FundabilityEvaluation {
  const util = computeUtilizationAndAbo(accounts);
  const velocity = computeApplicationVelocity(accounts, bankRelationships, asOfDate);
  const enrichedBanks = enrichBankRelationships(bankRelationships, asOfDate);

  const revolvingCards = accounts.filter(
    (a) => a.accountType === 'revolving' && !a.isBusinessAccount && a.status !== 'closed'
  );
  const allButOneZero = util.cardCount === 0 || util.allButOneMet;
  const maxPrimaryLimit = revolvingCards
    .filter((a) => !a.isAuthorizedUser)
    .reduce((max, a) => Math.max(max, Number(a.creditLimit) || 0), 0);

  const seasonedBanks = enrichedBanks.filter(
    (b) => b.meetsSeasoning3m && b.meets5Products && !b.hasOverdraftOrNegative
  );

  const entityChecks = [
    Boolean(entity.neutralManagementName),
    entity.naicsCode === '541611' || Boolean(entity.naicsCode),
    Boolean(entity.commercialOrAgentAddress),
    Boolean(entity.domainEmail),
    Boolean(entity.dedicatedBusinessChecking),
  ];
  const entityScore = Math.round(
    (entityChecks.filter(Boolean).length / entityChecks.length) * 100
  );

  let score = 100;
  let personalScore = 100;
  const blockers: string[] = [];
  const personalBlockers: string[] = [];
  const businessBlockers: string[] = [];
  const recommendations: string[] = [];

  if (recentChargeOffs24m > 0) {
    const pen = Math.min(35, recentChargeOffs24m * 20);
    score -= pen;
    personalScore -= pen;
    const msg = `${recentChargeOffs24m} charge-off(s) in trailing 12–24 months`;
    blockers.push(msg);
    personalBlockers.push(msg);
  }

  if (util.utilizationPct >= 29) {
    score -= 25;
    personalScore -= 28;
    const msg = `Revolving utilization at ${util.utilizationPct.toFixed(1)}% (target <29%, ideally <11% or 0–2%)`;
    blockers.push(msg);
    personalBlockers.push(msg);
    recommendations.push(
      'Pay down revolving cards or refinance revolving balances into a fixed installment loan while keeping cards open.'
    );
  } else if (util.utilizationPct >= 11) {
    score -= 10;
    personalScore -= 12;
    recommendations.push(
      'Trim revolving utilization below 11% (ideally 0–2%) before stacking applications.'
    );
  }

  if (!allButOneZero) {
    score -= 8;
    personalScore -= 10;
    recommendations.push(
      `Apply All-But-One (ABO): ${util.cardsWithBalanceCount} cards currently report balances > $0.`
    );
  }

  if (maxPrimaryLimit < 10000) {
    score -= 8;
    personalScore -= 10;
    recommendations.push('Build at least one primary revolving limit of $10,000+ over time.');
  }

  if (inquiries90d > 3) {
    score -= 15;
    personalScore -= 18;
    const msg = `${inquiries90d} hard inquiries in last 90 days (target 0, ideally ≤3)`;
    blockers.push(msg);
    personalBlockers.push(msg);
  } else if (inquiries90d > 0) {
    score -= 5;
    personalScore -= 6;
  }

  if (!velocity.underChase524) {
    score -= 12;
    personalScore -= 15;
    const msg = `At ${velocity.revolving24mCount}/5 trailing 24-month personal revolving accounts (Chase 5/24 limit)`;
    blockers.push(msg);
    personalBlockers.push(msg);
  }

  if (!velocity.bankVelocitySafe) {
    score -= 10;
    const msg = `${velocity.banks90dCount} bank account(s) opened in last 90 days (limit to 1–3 to avoid ChexSystems/EWS velocity flags)`;
    blockers.push(msg);
    businessBlockers.push(msg);
  }

  if (seasonedBanks.length === 0) {
    score -= 12;
    recommendations.push(
      'Season 1–3 banks/credit unions (3–6+ months, 5+ products, $10k–$39k low-5 balance tier, zero overdrafts).'
    );
  }

  if (entityScore < 80) {
    score -= 12;
    recommendations.push(
      'Complete entity setup: neutral/management name, NAICS 541611, commercial/registered-agent address, domain email, and separate business checking.'
    );
  }

  const fundabilityScore = Math.max(0, Math.min(100, score));

  return {
    fundabilityScore,
    benchmarkMet: fundabilityScore >= 85 && blockers.length === 0,
    utilizationPct: Number(util.utilizationPct.toFixed(1)),
    allButOneZero,
    count524: velocity.revolving24mCount,
    maxPrimaryLimit,
    seasonedBankCount: seasonedBanks.length,
    entityScore,
    blockers,
    recommendations,
    personalTrack: {
      personalScore: Math.max(0, Math.min(100, personalScore)),
      utilizationPct: Number(util.utilizationPct.toFixed(1)),
      allButOneZero,
      count524: velocity.revolving24mCount,
      inquiries90d,
      recentChargeOffs24m,
      maxPrimaryLimit,
      blockers: personalBlockers,
    },
    businessTrack: {
      entityScore,
      bankVelocitySafe: velocity.bankVelocitySafe,
      banks90dCount: velocity.banks90dCount,
      seasonedBankCount: seasonedBanks.length,
      totalBanksLogged: enrichedBanks.length,
      blockers: businessBlockers,
    },
  };
}

export function evaluateClientFundability(
  client: Client,
  asOfDate: Date = new Date()
): FundabilityEvaluation {
  const profile = getOrInitFundingReadiness(client);
  const recentChargeOffs24m = (client.creditProfile?.negativeItems ?? []).filter(
    (item) => item.type === 'CHARGE_OFF'
  ).length;

  return evaluateFundabilityProfile({
    accounts: profile.trackedAccounts,
    bankRelationships: profile.bankRelationships,
    entity: profile.entitySettings,
    inquiries90d: profile.entitySettings.inquiries90d,
    recentChargeOffs24m,
    asOfDate,
  });
}
