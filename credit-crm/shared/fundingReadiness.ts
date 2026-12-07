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
