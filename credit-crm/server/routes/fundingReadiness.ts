import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getClientById, saveClient } from '../core/dataStore.js';
import { initializeFcraSession } from '../core/fcraEngine.js';
import { buildDemoClientFixture, DEMO_CLIENT_ID } from '../../shared/demoClientFixture.js';
import type {
  BankRelationship,
  BankingCheckSystem,
  BureauSlug,
  Client,
  InstitutionType,
  TrackedCreditAccount,
} from '../../shared/types/credit.js';
import {
  computeApplicationVelocity,
  computeUtilizationAndAbo,
  enrichBankRelationships,
  evaluateClientFundability,
  getOrInitFundingReadiness,
} from '../../shared/fundingReadiness.js';

export const fundingReadinessRouter = express.Router();

const ALLOWED_INSTITUTION_TYPES = new Set<InstitutionType>([
  'credit_union',
  'national_bank',
  'regional_bank',
  'cdfi',
]);
const ALLOWED_BUREAUS = new Set<BureauSlug>(['equifax', 'experian', 'transunion']);
const ALLOWED_BANK_SYSTEMS = new Set<BankingCheckSystem>([
  'chexsystems',
  'early_warning',
  'sbfe',
  'other',
]);
const ALLOWED_ACCOUNT_TYPES = new Set<TrackedCreditAccount['accountType']>([
  'revolving',
  'installment',
  'au_tradeline',
]);

function buildFundingReadinessPayload(client: Client) {
  const profile = getOrInitFundingReadiness(client);
  return {
    fundingReadiness: profile,
    velocity: computeApplicationVelocity(profile.trackedAccounts, profile.bankRelationships),
    utilization: computeUtilizationAndAbo(profile.trackedAccounts),
    enrichedBanks: enrichBankRelationships(profile.bankRelationships),
    evaluation: evaluateClientFundability(client),
  };
}


// POST /api/clients/seed-demo
fundingReadinessRouter.post('/seed-demo', (_req, res) => {
  const existing = getClientById(DEMO_CLIENT_ID);
  if (existing) {
    return res.status(200).json({ success: true, data: existing, alreadySeeded: true });
  }

  const demo = buildDemoClientFixture();
  const initializedSession = initializeFcraSession(demo);
  demo.fcraSession = {
    ...initializedSession,
    ...demo.fcraSession,
    discrepanciesAudited: initializedSession.discrepanciesAudited,
  };
  saveClient(demo);

  return res.status(201).json({ success: true, data: demo, alreadySeeded: false });
});

// GET /api/clients/:id/funding-readiness
fundingReadinessRouter.get('/:id/funding-readiness', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.fundingReadiness) {
    client.fundingReadiness = getOrInitFundingReadiness(client);
    saveClient(client);
  }

  res.json({
    success: true,
    data: buildFundingReadinessPayload(client),
  });
});

// PUT /api/clients/:id/funding-readiness/settings
fundingReadinessRouter.put('/:id/funding-readiness/settings', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const profile = getOrInitFundingReadiness(client);
  const {
    inquiries90d = 0,
    naicsCode = '541611',
    neutralManagementName = false,
    commercialOrAgentAddress = false,
    domainEmail = false,
    dedicatedBusinessChecking = false,
  } = req.body || {};

  const parsedInquiries = Math.max(0, Number.parseInt(String(inquiries90d), 10) || 0);
  const cleanNaics = String(naicsCode || '541611').trim().slice(0, 20) || '541611';

  profile.entitySettings = {
    inquiries90d: parsedInquiries,
    naicsCode: cleanNaics,
    neutralManagementName: Boolean(neutralManagementName),
    commercialOrAgentAddress: Boolean(commercialOrAgentAddress),
    domainEmail: Boolean(domainEmail),
    dedicatedBusinessChecking: Boolean(dedicatedBusinessChecking),
    updatedAt: new Date().toISOString(),
  };

  client.fundingReadiness = profile;
  saveClient(client);

  res.json({
    success: true,
    data: {
      settings: profile.entitySettings,
      client,
      ...buildFundingReadinessPayload(client),
    },
  });
});

// POST /api/clients/:id/bank-relationships
fundingReadinessRouter.post('/:id/bank-relationships', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const {
    institutionName,
    institutionType = 'credit_union',
    openedDate,
    initialDeposit = 0,
    statementCloseoutBalance = 0,
    productsHeld = [],
    hasOverdraftOrNegative = false,
    internalHistoryNotes = '',
    personalPullBureaus = [],
    bankingCheckSystem = null,
    pullBehaviorNotes = '',
  } = req.body || {};

  if (!institutionName || typeof institutionName !== 'string' || !institutionName.trim()) {
    return res.status(400).json({ success: false, error: 'institutionName is required' });
  }
  if (!ALLOWED_INSTITUTION_TYPES.has(institutionType)) {
    return res.status(400).json({ success: false, error: 'Invalid institutionType' });
  }
  if (!openedDate || typeof openedDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(openedDate)) {
    return res.status(400).json({ success: false, error: 'openedDate must be YYYY-MM-DD' });
  }

  const sanitizedProducts = Array.isArray(productsHeld)
    ? productsHeld.map((prod) => String(prod).trim()).filter(Boolean).slice(0, 25)
    : [];

  const sanitizedBureaus = Array.isArray(personalPullBureaus)
    ? Array.from(
        new Set(
          personalPullBureaus
            .map((b) => String(b).toLowerCase().trim() as BureauSlug)
            .filter((b) => ALLOWED_BUREAUS.has(b))
        )
      )
    : [];

  const cleanBankSystem =
    bankingCheckSystem && ALLOWED_BANK_SYSTEMS.has(bankingCheckSystem)
      ? (bankingCheckSystem as BankingCheckSystem)
      : null;

  const relationship: BankRelationship = {
    id: uuidv4(),
    institutionName: institutionName.trim().slice(0, 160),
    institutionType,
    openedDate,
    initialDeposit: Math.max(0, Number(initialDeposit) || 0),
    statementCloseoutBalance: Math.max(0, Number(statementCloseoutBalance) || 0),
    productsHeld: sanitizedProducts,
    hasOverdraftOrNegative: Boolean(hasOverdraftOrNegative),
    internalHistoryNotes: internalHistoryNotes
      ? String(internalHistoryNotes).trim().slice(0, 1000)
      : undefined,
    personalPullBureaus: sanitizedBureaus,
    bankingCheckSystem: cleanBankSystem,
    pullBehaviorNotes: String(pullBehaviorNotes || '').trim().slice(0, 1000),
    createdAt: new Date().toISOString(),
  };

  const profile = getOrInitFundingReadiness(client);
  profile.bankRelationships.unshift(relationship);
  client.fundingReadiness = profile;
  saveClient(client);

  res.status(201).json({
    success: true,
    data: {
      relationship,
      client,
      ...buildFundingReadinessPayload(client),
    },
  });
});

// DELETE /api/clients/:id/bank-relationships/:relId
fundingReadinessRouter.delete('/:id/bank-relationships/:relId', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const profile = getOrInitFundingReadiness(client);
  const before = profile.bankRelationships.length;
  profile.bankRelationships = profile.bankRelationships.filter((b) => b.id !== req.params.relId);
  if (profile.bankRelationships.length === before) {
    return res.status(404).json({ success: false, error: 'Bank relationship not found' });
  }

  client.fundingReadiness = profile;
  saveClient(client);
  res.json({
    success: true,
    data: {
      client,
      ...buildFundingReadinessPayload(client),
    },
  });
});

// POST /api/clients/:id/funding-readiness/accounts
fundingReadinessRouter.post('/:id/funding-readiness/accounts', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const {
    accountName,
    accountType = 'revolving',
    isBusinessAccount = false,
    isAuthorizedUser = false,
    openedDate,
    balance = 0,
    creditLimit = 0,
    status = 'open',
  } = req.body || {};

  if (!accountName || typeof accountName !== 'string' || !accountName.trim()) {
    return res.status(400).json({ success: false, error: 'accountName is required' });
  }
  if (!ALLOWED_ACCOUNT_TYPES.has(accountType)) {
    return res.status(400).json({ success: false, error: 'Invalid accountType' });
  }
  if (!openedDate || typeof openedDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(openedDate)) {
    return res.status(400).json({ success: false, error: 'openedDate must be YYYY-MM-DD' });
  }

  const account: TrackedCreditAccount = {
    id: uuidv4(),
    accountName: accountName.trim().slice(0, 120),
    accountType,
    isBusinessAccount: Boolean(isBusinessAccount),
    isAuthorizedUser: Boolean(isAuthorizedUser),
    openedDate,
    balance: Math.max(0, Number(balance) || 0),
    creditLimit: Math.max(0, Number(creditLimit) || 0),
    status: status === 'closed' ? 'closed' : 'open',
  };

  const profile = getOrInitFundingReadiness(client);
  profile.trackedAccounts.unshift(account);
  client.fundingReadiness = profile;
  saveClient(client);

  res.status(201).json({
    success: true,
    data: {
      account,
      client,
      ...buildFundingReadinessPayload(client),
    },
  });
});

// DELETE /api/clients/:id/funding-readiness/accounts/:accountId
fundingReadinessRouter.delete('/:id/funding-readiness/accounts/:accountId', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const profile = getOrInitFundingReadiness(client);
  const before = profile.trackedAccounts.length;
  profile.trackedAccounts = profile.trackedAccounts.filter((a) => a.id !== req.params.accountId);
  if (profile.trackedAccounts.length === before) {
    return res.status(404).json({ success: false, error: 'Tracked account not found' });
  }

  client.fundingReadiness = profile;
  saveClient(client);
  res.json({
    success: true,
    data: {
      client,
      ...buildFundingReadinessPayload(client),
    },
  });
});
