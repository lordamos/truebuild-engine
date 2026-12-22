import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getAllClients, getClientById, getRawStore, saveClient, deleteClient, getClientByToken } from '../core/dataStore.js';
import { dispatchEmail, getClientsNeedingOverdueAlert, getClientsNeedingPostCare } from '../core/emailScheduler.js';
import { runAllAgents, runAllBusinessAudits, runAgent } from '../core/agentRunner.js';
import { parseReport, syncParsedCreditIntoClient } from '../core/reportParser.js';
import { applyIntelligentDocumentsToClient, computeMissingDocumentChecklist } from '../core/documentIntelligence.js';
import { evaluateClientFundability } from '../../shared/fundingReadiness.js';
import { runOverseerOrchestration } from '../core/orchestrator.js';
import { extractBatchFromBody } from './documents.js';
import type {
  AutoFillArea,
  Client,
  PricingPlan,
  PipelineStage,
  TrueBuildVendor,
  TrueBuildTradeline,
  TrueBuildPaymentRecord,
  TrueBuildMetrics
} from '../../shared/types/credit.js';
import { TRUEBUILD_DEFAULT_VENDORS } from '../../shared/types/credit.js';
import {
  generateCrossBureauDiscrepancies,
  initializeFcraSession,
  generateCfpbComplaint,
  generateIntentToSueLetter,
  BUREAU_ADDRESSES
} from '../core/fcraEngine.js';
import { generateClientCustomDisputeLetters } from '../core/letterCustomizer.js';
import { dispatchCertifiedMailThroughPipeline } from '../core/dispatchPipeline.js';
import { isDemoModeEnabled } from '../core/envConfig.js';
import { validateProductionEin } from '../../shared/einGenerator.js';
import { appendLifecycleTransition, canDispatchLetter } from '../../shared/disputeLifecycle.js';
import { getRequestUser } from '../core/auth.js';
import { DEFAULT_WORKSPACE_ID, filterClientsByWorkspace, recordAuditEvent } from '../core/security.js';
import { canAdvanceToDocsVerified, getClientReadiness, maskEin } from '../../shared/clientReadiness.js';
import { createLetterStreamStripeCheckout, verifyLetterStreamStripeCheckout } from '../core/letterstream.js';
import { scheduleDisputeTimers } from '../../shared/disputeTimers.js';
import {
  initializePositiveReportingSuite,
  calculateScoreProjection,
  calculateFactorDiagnostic,
  CREDIT_BUILDER_PRODUCTS
} from '../core/positiveTradelineEngine.js';
import type { PositiveTradeline, RentReportingProfile } from '../../shared/types/credit.js';

export const clientRouter = express.Router();

const MASKED = '***masked***';
function maskClient(client: Client) {
  const copy: any = JSON.parse(JSON.stringify(client));
  delete copy.portalPasswordHash;
  if (copy.ein) copy.ein = maskEin(copy.ein);
  const c = copy.serviceConnections;
  if (c?.monitoring?.apiKey) c.monitoring.apiKey = MASKED;
  if (c?.monitoring?.apiSecret) c.monitoring.apiSecret = MASKED;
  if (c?.mailjet?.apiKey) c.mailjet.apiKey = MASKED;
  if (c?.mailjet?.secretKey) c.mailjet.secretKey = MASKED;
  if (c?.letterstream?.apiKey) c.letterstream.apiKey = MASKED;
  if (c?.letterstream?.apiSecret) c.letterstream.apiSecret = MASKED;
  if (Array.isArray(copy.documents)) {
    copy.documents = copy.documents.map((doc: any) => ({
      ...doc,
      encryptedAtRest: Boolean(doc.encryptedContent),
      encryptedContent: undefined,
    }));
  }
  copy.missingDocumentChecklist = computeMissingDocumentChecklist(client);
  copy.readiness = getClientReadiness(client);
  return copy;
}
function mergeConnections(existing: Client['serviceConnections'], incoming: any): Client['serviceConnections'] {
  if (!incoming || typeof incoming !== 'object') return existing;
  const merged: any = JSON.parse(JSON.stringify(existing || {}));
  for (const svc of ['monitoring', 'mailjet', 'letterstream']) {
    if (incoming[svc] && typeof incoming[svc] === 'object') {
      merged[svc] = { ...(merged[svc] || {}) };
      for (const [k, v] of Object.entries(incoming[svc])) {
        if (v === MASKED) continue; // keep stored secret
        merged[svc][k] = v;
      }
    }
  }
  return merged;
}


function findDuplicateMatches(
  allClients: Client[],
  candidate: {
    firstName?: string;
    lastName?: string;
    email?: string;
    companyName?: string;
    ein?: string;
    excludeId?: string;
  }
) {
  const emailLow = (candidate.email || '').trim().toLowerCase();
  const fullNameLow = `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim().toLowerCase();
  const companyLow = (candidate.companyName || '').trim().toLowerCase();
  const einDigits = (candidate.ein || '').replace(/\D/g, '');

  const matches: Array<{
    id: string;
    fullName: string;
    companyName: string;
    email: string;
    einMasked: string;
    stage: PipelineStage;
    reasons: string[];
  }> = [];

  for (const c of allClients) {
    if (c.archived) continue;
    if (candidate.excludeId && c.id === candidate.excludeId) continue;
    const reasons: string[] = [];
    if (emailLow && c.email && c.email.trim().toLowerCase() === emailLow) reasons.push('Email');
    const cName = `${c.firstName || ''} ${c.lastName || ''}`.trim().toLowerCase();
    if (fullNameLow && cName && fullNameLow.length >= 4 && cName === fullNameLow) reasons.push('Legal Name');
    if (companyLow && c.companyName && companyLow.length >= 3 && c.companyName.trim().toLowerCase() === companyLow) reasons.push('Company Name');
    const cEin = (c.ein || '').replace(/\D/g, '');
    if (einDigits.length === 9 && cEin === einDigits) reasons.push('Federal EIN');
    if (reasons.length > 0) {
      matches.push({
        id: c.id,
        fullName: `${c.firstName} ${c.lastName}`.trim(),
        companyName: c.companyName || '',
        email: c.email || '',
        einMasked: c.ein ? maskEin(c.ein) : '',
        stage: c.stage,
        reasons,
      });
    }
  }
  return matches;
}

// POST /api/clients/check-duplicate
clientRouter.post('/check-duplicate', (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : undefined;
  const scoped = filterClientsByWorkspace(getAllClients(), workspaceId);
  const matches = findDuplicateMatches(scoped, req.body || {});
  res.json({ success: true, data: { hasDuplicates: matches.length > 0, matches } });
});

// GET all clients (workspace-scoped when workspaceId query parameter is specified; excludes archived unless includeArchived=true)
clientRouter.get('/', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const includeArchived = req.query.includeArchived === 'true';
  const scoped = filterClientsByWorkspace(getAllClients(), workspaceId).filter(
    (c) => includeArchived || !c.archived
  );
  res.json({ success: true, data: scoped.map(maskClient) });
});

// GET client by ID
clientRouter.get('/:id', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  res.json({ success: true, data: maskClient(client) });
});

// GET client by intake token (public, pre-fills client portal / intake so fields only need to be entered once)
clientRouter.get('/intake/:token', (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Invalid intake link' });
  res.json({
    success: true,
    data: {
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      dateOfBirth: client.dateOfBirth || client.creditProfile?.personalInfoOnReport?.dateOfBirth || '',
      email: client.email,
      phone: client.phone,
      address: client.address,
      city: client.city,
      state: client.state,
      zip: client.zip,
      companyName: client.companyName,
      hasCompany: client.hasCompany,
      businessType: client.businessType || client.businessProfile?.entityType || '',
      einMasked: client.ein ? `***-**-${client.ein.slice(-4)}` : 'Pending Upload',
      ssnLast4: client.ssnLast4 || client.creditProfile?.personalInfoOnReport?.ssnLast4 || '',
      businessProfile: client.businessProfile || {},
      fieldSources: client.fieldSources || {},
      plan: client.plan,
      stage: client.stage,
    },
  });
});

// POST create new client (internal onboarding)
clientRouter.post('/', async (req, res) => {
  const actor = getRequestUser(req);
  const body = req.body || {};
  const seedEins = [
    ...(getRawStore().seedEinRegistry || []),
    ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
  ];
  let normalizedEin: string | undefined;
  if (body.ein !== undefined && String(body.ein).trim() !== '') {
    const einCheck = validateProductionEin(String(body.ein), { allowSeeded: false, extraSeedEins: seedEins });
    if (!einCheck.valid) {
      return res.status(400).json({ success: false, error: einCheck.reason });
    }
    normalizedEin = einCheck.formatted;
  }

  const plan: PricingPlan = body.plan === 'B' ? 'B' : 'A';
  const isPlanA = plan === 'A';
  const retainerAmount = isPlanA ? 250 : 0;
  const approvalFeeAmount = isPlanA ? 1000 : 1500;
  const invoiceAmount = retainerAmount + approvalFeeAmount;
  const cleanSsn4 =
    typeof body.ssnLast4 === 'string' && /^\d{4}$/.test(body.ssnLast4.replace(/\D/g, '').slice(-4))
      ? body.ssnLast4.replace(/\D/g, '').slice(-4)
      : undefined;
  const baselineScores = body.creditProfile?.currentScores || {};
  const hasAnyScore = Boolean(baselineScores.equifax || baselineScores.experian || baselineScores.transunion);

  const client: Client = {
    id: uuidv4(),
    workspaceId: String(body.workspaceId || actor.workspaceId || DEFAULT_WORKSPACE_ID),
    firstName: body.firstName ?? '',
    lastName: body.lastName ?? '',
    ...(typeof body.dateOfBirth === 'string' && body.dateOfBirth.trim() ? { dateOfBirth: body.dateOfBirth.trim() } : {}),
    ...(cleanSsn4 ? { ssnLast4: cleanSsn4 } : {}),
    email: body.email ?? '',
    phone: body.phone ?? '',
    address: body.address ?? '',
    city: body.city ?? '',
    state: body.state ?? '',
    zip: body.zip ?? '',
    companyName: body.companyName ?? '',
    hasCompany:
      typeof body.hasCompany === 'boolean'
        ? body.hasCompany
        : Boolean(
            String(body.companyName || '').trim() ||
              normalizedEin ||
              body.businessType ||
              (body.businessProfile && Object.keys(body.businessProfile).length > 0)
          ),
    ein: normalizedEin,
    serviceConnections: mergeConnections(undefined, body.serviceConnections),
    businessType: body.businessType,
    businessProfile: body.businessProfile && typeof body.businessProfile === 'object' ? body.businessProfile : undefined,
    documents: Array.isArray(body.documents) ? body.documents.slice(0, 50) : [],
    fieldSources: body.fieldSources && typeof body.fieldSources === 'object' ? body.fieldSources : undefined,
    plan,
    stage: 'NEW',
    signedAt: new Date().toISOString(),
    intakeToken: uuidv4(),
    creditProfile: {
      currentScores: baselineScores,
      scoreHistory: hasAnyScore
        ? [
            {
              date: new Date().toISOString().split('T')[0],
              equifax: baselineScores.equifax ?? null,
              experian: baselineScores.experian ?? null,
              transunion: baselineScores.transunion ?? null,
              source: 'Initial Onboarding',
            },
          ]
        : [],
      targetScore: Number(body.creditProfile?.targetScore) || 750,
      reportText: typeof body.creditProfile?.reportText === 'string' ? body.creditProfile.reportText : '',
      negativeItems: Array.isArray(body.creditProfile?.negativeItems) ? body.creditProfile.negativeItems : [],
      debtAccounts: Array.isArray(body.creditProfile?.debtAccounts) ? body.creditProfile.debtAccounts : [],
      ...(body.creditProfile?.bureauSources ? { bureauSources: body.creditProfile.bureauSources } : {}),
      ...(body.creditProfile?.personalInfoOnReport ? { personalInfoOnReport: body.creditProfile.personalInfoOnReport } : {}),
      ...(body.creditProfile?.reportSummary ? { reportSummary: body.creditProfile.reportSummary } : {}),
      ...(body.creditProfile?.currentUtilization !== undefined ? { currentUtilization: body.creditProfile.currentUtilization } : {}),
      ...(body.creditProfile?.totalAvailableCredit !== undefined ? { totalAvailableCredit: body.creditProfile.totalAvailableCredit } : {}),
      ...(body.creditProfile?.totalDebt !== undefined ? { totalDebt: body.creditProfile.totalDebt } : {}),
      ...(body.creditProfile?.oldestAccountAge !== undefined ? { oldestAccountAge: body.creditProfile.oldestAccountAge } : {}),
      ...(body.creditProfile?.numberOfInquiries !== undefined ? { numberOfInquiries: body.creditProfile.numberOfInquiries } : {}),
    },
    agentOutputs: {},
    emailLog: [],
    disputes: [],
    invoice: {
      id: uuidv4(),
      clientId: '',
      amount: invoiceAmount,
      retainerAmount,
      retainerStatus: isPlanA ? (body.retainerPaid ? 'PAID' : 'PENDING') : 'WAIVED',
      approvalFeeAmount,
      lineItem: isPlanA
        ? 'Tier A — $250 Initial Retainer + $1,000 Upon First Facility Approval'
        : 'Tier B — $0 Upfront + $1,500 Deferred Performance Fee',
      status: 'PENDING',
      issuedAt: '',
      dueAt: '',
      overdueAlertSent: false,
    },
    notes: body.notes ?? '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  client.invoice!.clientId = client.id;

  const saved = saveClient(client);

  // Send welcome email
  try {
    if (saved.email) {
      const emailEntry = await dispatchEmail(saved, 'WELCOME');
      saved.emailLog.push(emailEntry);
      saveClient(saved);
    }
  } catch (e: any) {
    console.error('[clients] Welcome email failed:', e.message);
  }

  res.status(201).json({ success: true, data: maskClient(saved) });
});

// PATCH update client fields
clientRouter.patch('/:id', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  const incoming = { ...(req.body || {}) };
  if (incoming.ein !== undefined && String(incoming.ein).includes('*')) delete incoming.ein;
  if (incoming.serviceConnections !== undefined) {
    incoming.serviceConnections = mergeConnections(client.serviceConnections, incoming.serviceConnections);
  }
  delete incoming.readiness;
  delete incoming.missingDocumentChecklist;
  if (incoming.ssnLast4 !== undefined) {
    const clean4 = String(incoming.ssnLast4 || '').replace(/\D/g, '').slice(-4);
    if (!String(incoming.ssnLast4 || '').trim()) {
      incoming.ssnLast4 = undefined;
    } else if (clean4.length === 4) {
      incoming.ssnLast4 = clean4;
    } else {
      return res.status(400).json({ success: false, error: 'SSN Last 4 must be exactly 4 digits.' });
    }
  }
  const seedEins = [
    ...(getRawStore().seedEinRegistry || []),
    ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
  ];
  if (incoming.ein !== undefined) {
    if (String(incoming.ein).trim() === '') {
      incoming.ein = undefined;
    } else {
      const einCheck = validateProductionEin(String(incoming.ein), {
        allowSeeded: Boolean(client.seeded),
        extraSeedEins: seedEins,
      });
      if (!einCheck.valid) {
        return res.status(400).json({ success: false, error: einCheck.reason });
      }
      incoming.ein = einCheck.formatted;
    }
  }
  const updated = { ...client, ...incoming, id: client.id, updatedAt: new Date().toISOString() };
  evaluateClientFundability(updated);
  saveClient(updated);
  recordAuditEvent({
    workspaceId: updated.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CLIENT_UPDATED',
    resourceType: 'CLIENT',
    resourceId: updated.id,
    summary: `Updated client dossier for ${updated.firstName} ${updated.lastName}`.trim(),
    ip: req.ip,
  });
  res.json({ success: true, data: maskClient(updated) });
});

// PATCH /api/clients/:id/archive — Archive or restore duplicate/inactive dossier cleanly without losing audit trail
clientRouter.patch('/:id/archive', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  const archived = req.body?.archived !== false;
  client.archived = archived;
  client.archivedAt = archived ? new Date().toISOString() : undefined;
  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: archived ? 'CLIENT_ARCHIVED' : 'CLIENT_RESTORED',
    resourceType: 'CLIENT',
    resourceId: client.id,
    summary: `${archived ? 'Archived' : 'Restored'} dossier for ${client.firstName} ${client.lastName}`.trim(),
    ip: req.ip,
  });
  res.json({ success: true, data: maskClient(client) });
});

// PATCH /api/clients/:id/invoice — Update $250 retainer or approval fee payment status
clientRouter.patch('/:id/invoice', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  if (!client.invoice) {
    return res.status(400).json({ success: false, error: 'Client invoice is not initialized.' });
  }
  const { retainerStatus, status } = req.body || {};
  if (retainerStatus && ['PENDING', 'PAID', 'WAIVED'].includes(retainerStatus)) {
    client.invoice.retainerStatus = retainerStatus;
    client.invoice.retainerPaidAt = retainerStatus === 'PAID' ? new Date().toISOString() : undefined;
  }
  if (status && ['PENDING', 'PAID', 'OVERDUE'].includes(status)) {
    client.invoice.status = status;
    client.invoice.paidAt = status === 'PAID' ? new Date().toISOString() : undefined;
  }
  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CLIENT_INVOICE_UPDATED',
    resourceType: 'CLIENT',
    resourceId: client.id,
    summary: `Updated fee status for ${client.firstName} ${client.lastName} (retainer=${client.invoice.retainerStatus}, approval=${client.invoice.status})`,
    ip: req.ip,
  });
  res.json({ success: true, data: maskClient(client) });
});

// POST advance pipeline stage + enforce 3-bureau verification gate before DOCS_VERIFIED
clientRouter.post('/:id/advance', async (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const stageMap: Partial<Record<PipelineStage, { nextStage: PipelineStage; emailStage?: any }>> = {
    NEW: { nextStage: 'DOCS_VERIFIED', emailStage: 'DOCS_VERIFIED' },
    DOCS_VERIFIED: { nextStage: 'SUBMITTED', emailStage: 'SUBMITTED' },
    SUBMITTED: { nextStage: 'APPROVED', emailStage: 'APPROVED' },
    APPROVED: { nextStage: 'INVOICE_SENT', emailStage: undefined },
    INVOICE_SENT: { nextStage: 'PAID', emailStage: 'PAYMENT_CONFIRMED' },
    PAID: { nextStage: 'POST_CARE', emailStage: undefined },
    DISPUTE_ACTIVE: { nextStage: 'POST_CARE', emailStage: undefined },
  };

  const transition = stageMap[client.stage];
  if (!transition) return res.status(400).json({ success: false, error: 'Cannot advance from current stage' });

  if (transition.nextStage === 'DOCS_VERIFIED') {
    const waive = Boolean(req.body?.waiveIncompleteBureaus);
    const waiverReason = typeof req.body?.waiverReason === 'string' ? req.body.waiverReason.trim() : '';
    const check = canAdvanceToDocsVerified(client, { waiveIncompleteBureaus: waive, waiverReason });
    if (!check.allowed) {
      return res.status(400).json({
        success: false,
        code: 'INCOMPLETE_BUREAUS',
        missingBureaus: check.missingBureaus,
        error: check.reason,
      });
    }
    if (check.missingBureaus.length > 0 && waive && !client.bureauWaiver?.waived) {
      client.bureauWaiver = {
        waived: true,
        missingBureaus: check.missingBureaus,
        reason: waiverReason,
        waivedBy: actor.email,
        waivedAt: new Date().toISOString(),
      };
      recordAuditEvent({
        workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'BUREAU_VERIFICATION_WAIVED',
        resourceType: 'CLIENT',
        resourceId: client.id,
        summary: `Explicitly waived missing bureau report(s) (${check.missingBureaus.join(', ')}): ${waiverReason}`,
        ip: req.ip,
      });
    }
  }

  client.stage = transition.nextStage;

  // Set approval date and invoice details
  if (transition.nextStage === 'APPROVED') {
    client.approvedAt = new Date().toISOString();
    if (client.invoice) {
      const due = new Date();
      due.setDate(due.getDate() + 3);
      client.invoice.issuedAt = new Date().toISOString();
      client.invoice.dueAt = due.toISOString();
      client.invoice.status = 'PENDING';
    }
  }
  if (transition.nextStage === 'PAID') {
    if (client.invoice) {
      client.invoice.status = 'PAID';
      client.invoice.paidAt = new Date().toISOString();
      if (client.plan === 'A') {
        client.invoice.retainerStatus = 'PAID';
        client.invoice.retainerPaidAt = client.invoice.retainerPaidAt || client.invoice.paidAt;
      }
    }
  }

  if (transition.emailStage) {
    try {
      const emailEntry = await dispatchEmail(client, transition.emailStage, req.body?.extraData);
      client.emailLog.push(emailEntry);
    } catch (e: any) {
      console.error('[clients] Email send error:', e.message);
    }
  }

  saveClient(client);
  res.json({ success: true, data: maskClient(client) });
});

// POST run all agents (credit + business)
clientRouter.post('/:id/run-agents', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const outputs = await runAllAgents(client);

  // Collect any generated letters
  const newDisputes = Object.values(outputs)
    .flatMap((r) => r?.letters ?? []);

  client.agentOutputs = { ...client.agentOutputs, ...outputs };
  client.disputes = [...client.disputes, ...newDisputes];
  const docsGate = canAdvanceToDocsVerified(client);
  if (client.stage === 'NEW' && docsGate.allowed) {
    client.stage = 'DOCS_VERIFIED';
  }
  
  if (newDisputes.length > 0) {
    const entry = await dispatchEmail(client, 'LETTERS_READY');
    client.emailLog.push(entry);
  }
  
  saveClient(client);
  res.json({
    success: true,
    data: maskClient(client),
    ...(docsGate.allowed ? {} : { stageBlockedReason: docsGate.reason }),
  });
});

// POST run 5-Prompt Business Underwriting & Funding Readiness Engine
clientRouter.post('/:id/run-business-audit', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  // Update business profile if passed in body
  if (req.body && Object.keys(req.body).length > 0) {
    client.businessProfile = { ...(client.businessProfile || {}), ...req.body };
  }

  const outputs = await runAllBusinessAudits(client);
  client.agentOutputs = { ...client.agentOutputs, ...outputs };
  saveClient(client);
  res.json({ success: true, data: client, auditOutputs: outputs });
});

// POST run single specific agent (credit or business prompt)
clientRouter.post('/:id/run-agent/:agentId', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const agentId = req.params.agentId as any;
  const result = await runAgent(client, agentId);
  client.agentOutputs = { ...client.agentOutputs, [agentId]: result };
  if (result.letters && result.letters.length > 0) {
    client.disputes = [...client.disputes, ...result.letters];
  }
  saveClient(client);
  res.json({ success: true, data: client, result });
});

// POST update business profile parameters
clientRouter.post('/:id/business-profile', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  client.businessProfile = { ...(client.businessProfile || {}), ...req.body };
  saveClient(client);
  res.json({ success: true, data: client });
});

// POST update credit profile and re-run agents
clientRouter.post('/:id/credit-profile', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  client.creditProfile = { ...client.creditProfile, ...req.body };
  saveClient(client);
  res.json({ success: true, data: client });
});

// ── TrueBuild Corporate Tradeline & Paydex Engine ──

function calculateTrueBuildMetrics(tradelines: TrueBuildTradeline[] = [], paymentRecords: TrueBuildPaymentRecord[] = []): TrueBuildMetrics {
  const dnbScores: number[] = [];
  const expScores: number[] = [];
  const eqScores: number[] = [];

  for (const p of paymentRecords) {
    const tl = tradelines.find(t => t.id === p.tradelineId);
    const rpts = tl?.reportsTo || '';
    const delta = p.daysRelativeToDue;
    const score = delta <= -30 ? 100 : (delta <= -15 ? 90 : (delta <= 0 ? 80 : (delta <= 15 ? 70 : (delta <= 30 ? 60 : 50))));

    if (rpts.includes('D&B')) dnbScores.push(score);
    if (rpts.includes('Experian')) expScores.push(score);
    if (rpts.includes('Equifax')) eqScores.push(score);
  }

  const paydex = dnbScores.length > 0 ? Math.round(dnbScores.reduce((a, b) => a + b, 0) / dnbScores.length) : null;
  const experian = expScores.length > 0 ? Math.round(expScores.reduce((a, b) => a + b, 0) / expScores.length) : null;
  const equifax = eqScores.length > 0 ? Math.round(eqScores.reduce((a, b) => a + b, 0) / eqScores.length) : null;

  const t1 = tradelines.filter(t => t.tier === 1 && t.status === 'APPROVED').length;
  const t2 = tradelines.filter(t => t.tier === 2 && t.status === 'APPROVED').length;
  const t3 = tradelines.filter(t => t.tier === 3 && t.status === 'APPROVED').length;
  const t4 = tradelines.filter(t => t.tier === 4 && t.status === 'APPROVED').length;

  let unlocked: 1 | 2 | 3 | 4 = 1;
  const eff = paydex || 0;
  if (t1 >= 5 && eff >= 80) unlocked = 2;
  if (unlocked === 2 && t2 >= 3 && eff >= 80) unlocked = 3;
  if (unlocked === 3 && t3 >= 3 && eff >= 80) unlocked = 4;

  const total = tradelines.filter(t => t.status === 'APPROVED').reduce((sum, t) => sum + (t.creditLimit || 0), 0);

  return {
    paydexScore: paydex,
    experianIntelliscore: experian,
    equifaxCommercial: equifax,
    unlockedTier: unlocked,
    totalCreditLimit: total,
    tier1Count: t1,
    tier2Count: t2,
    tier3Count: t3,
    tier4Count: t4,
  };
}

// GET client's TrueBuild profile, metrics and vendor matrix
clientRouter.get('/:id/truebuild', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.truebuildProfile) {
    client.truebuildProfile = {
      dunsNumber: 'Pending D&B Generation',
      metrics: calculateTrueBuildMetrics([], []),
      tradelines: [],
      paymentRecords: [],
    };
    saveClient(client);
  } else {
    client.truebuildProfile.metrics = calculateTrueBuildMetrics(client.truebuildProfile.tradelines, client.truebuildProfile.paymentRecords);
  }

  const appliedVendorIds = new Set(client.truebuildProfile.tradelines.map(t => t.vendorId));
  const unlockedTier = client.truebuildProfile.metrics.unlockedTier;

  const vendors = TRUEBUILD_DEFAULT_VENDORS.map(v => ({
    ...v,
    applied: appliedVendorIds.has(v.id),
    locked: v.tier > unlockedTier,
  }));

  res.json({
    success: true,
    data: {
      profile: client.truebuildProfile,
      vendors,
      metrics: client.truebuildProfile.metrics,
    }
  });
});

// POST link new tradeline for client
clientRouter.post('/:id/truebuild/link-tradeline', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { vendorId, accountNumber, creditLimit } = req.body;
  const vendor = TRUEBUILD_DEFAULT_VENDORS.find(v => v.id === Number(vendorId));
  if (!vendor) return res.status(400).json({ success: false, error: 'Invalid vendor ID' });

  if (!client.truebuildProfile) {
    client.truebuildProfile = {
      dunsNumber: 'Pending D&B Generation',
      metrics: calculateTrueBuildMetrics([], []),
      tradelines: [],
      paymentRecords: [],
    };
  }

  const newTradeline: TrueBuildTradeline = {
    id: uuidv4(),
    vendorId: vendor.id,
    vendorName: vendor.name,
    tier: vendor.tier,
    creditLimit: Number(creditLimit) || 500,
    accountNumber: accountNumber || `ACC-${Math.floor(100000 + Math.random() * 900000)}`,
    openedDate: new Date().toISOString().split('T')[0],
    status: 'APPROVED',
    reportsTo: vendor.reportsTo,
  };

  client.truebuildProfile.tradelines.push(newTradeline);
  client.truebuildProfile.metrics = calculateTrueBuildMetrics(client.truebuildProfile.tradelines, client.truebuildProfile.paymentRecords);
  saveClient(client);

  res.json({ success: true, data: client.truebuildProfile });
});

// POST send specific email manually
clientRouter.post('/:id/send-email', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  const { stage, extraData, simulate } = req.body || {};
  try {
    const emailEntry = await dispatchEmail(client, stage, extraData, { simulate: Boolean(simulate) });
    client.emailLog.push(emailEntry);
    saveClient(client);
    if (emailEntry.status === 'FAILED') {
      return res.status(422).json({
        success: false,
        error: 'Email delivery failed. Verify Mailjet credentials, sender email, and client recipient address.',
        data: emailEntry,
      });
    }
    res.json({ success: true, data: emailEntry });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// POST intake form submission (client-facing)
clientRouter.post('/intake/:token/submit', async (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Invalid intake link' });

  const body = req.body;
  const reportText: string = body.reportText ?? '';

  // AUTO-PARSE the credit report
  if (reportText.length > 50) {
    const parsed = parseReport(reportText);
    syncParsedCreditIntoClient(
      client,
      { ...parsed, reportText },
      { sourceLabel: 'Client Intake Form', fillIdentityFromReport: true }
    );
  }

  if (body.firstName) client.firstName = body.firstName;
  if (body.lastName) client.lastName = body.lastName;
  if (body.dateOfBirth) client.dateOfBirth = String(body.dateOfBirth).trim();
  if (body.ssnLast4) {
    const clean4 = String(body.ssnLast4).replace(/\D/g, '').slice(-4);
    if (clean4.length === 4) client.ssnLast4 = clean4;
  }
  if (body.email) client.email = body.email;
  if (body.phone) client.phone = body.phone;
  if (body.address) client.address = body.address;
  if (body.city) client.city = body.city;
  if (body.state) client.state = String(body.state).trim().toUpperCase().slice(0, 2);
  if (body.zip) client.zip = body.zip;
  if (body.companyName) {
    client.companyName = body.companyName;
    client.hasCompany = true;
  }

  evaluateClientFundability(client);
  saveClient(client);

  // Trigger Overseer orchestration synchronously + run full 8-agent suite in background
  runOverseerOrchestration(client, client.email || 'intake-submit');
  runAllAgents(client).then(outputs => {
    const updated = getClientById(client.id);
    if (!updated) return;
    const newDisputes = Object.values(outputs).flatMap(r => r?.letters ?? []);
    updated.agentOutputs = { ...updated.agentOutputs, ...outputs };
    if (newDisputes.length > 0 && updated.disputes.length === 0) {
      updated.disputes = newDisputes;
    }
    if (updated.stage === 'NEW') updated.stage = 'DOCS_VERIFIED';
    evaluateClientFundability(updated);
    saveClient(updated);
    console.log(`[AutoAgent] ✅ All 8 agents completed for ${client.firstName} ${client.lastName}`);
  }).catch(e => console.error('[AutoAgent] Error:', e.message));

  res.json({ success: true, message: 'Credit report received and being analyzed. All 8 agents are running — you will receive your full dispute package shortly.' });
});

// DELETE client
clientRouter.delete('/:id', (req, res) => {
  const deleted = deleteClient(req.params.id);
  res.json({ success: deleted, error: deleted ? undefined : 'Client not found' });
});

// ── POST: Auto-parse report + run all agents ─────────────────
// The core automation endpoint: paste report → parse → agents → letters
clientRouter.post('/:id/parse-and-run', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { reportText } = req.body;
  const effectiveReport = (typeof reportText === 'string' && reportText.trim().length >= 50)
    ? reportText.trim()
    : (client.creditProfile.reportText || '').trim();
  if (effectiveReport.length < 50) {
    return res.status(400).json({ success: false, error: 'Report text is too short. Upload a report document or paste the full credit report.' });
  }

  // Step 1: Parse & Fill complete Personal Credit profile into client dossier
  const parsed = parseReport(effectiveReport);
  syncParsedCreditIntoClient(
    client,
    { ...parsed, reportText: effectiveReport },
    { sourceLabel: 'Auto Repair / Parse & Run', fillIdentityFromReport: true }
  );
  evaluateClientFundability(client);
  saveClient(client);

  // Step 2: Run all 8 agents + Overseer Orchestrator
  const outputs = await runAllAgents(client);
  const newDisputes = Object.values(outputs).flatMap(r => r?.letters ?? []);
  client.agentOutputs = { ...client.agentOutputs, ...outputs };
  if (newDisputes.length > 0 && client.disputes.length === 0) {
    client.disputes = newDisputes;
  } else if (newDisputes.length > 0) {
    client.disputes = [...client.disputes, ...newDisputes];
  }
  if (client.stage === 'NEW') client.stage = 'DOCS_VERIFIED';

  if (newDisputes.length > 0) {
    const entry = await dispatchEmail(client, 'LETTERS_READY');
    client.emailLog.push(entry);
  }

  const actor = getRequestUser(req);
  runOverseerOrchestration(client, actor.email);
  saveClient(client);

  res.json({
    success: true,
    data: {
      client: maskClient(client),
      parseNotes: parsed.parseNotes,
      summary: {
        scoresFound: Object.keys(parsed.scores).length,
        negativeItems: parsed.negativeItems.length,
        debtAccounts: parsed.debtAccounts.length,
        inquiries: parsed.numberOfInquiries,
        lettersGenerated: newDisputes.length,
        agentsCompleted: Object.keys(outputs).length,
      },
    },
  });
});

// POST run overdue checks (call via cron or manual trigger)
clientRouter.post('/system/check-overdue', async (_req, res) => {
  const clients = getAllClients();
  const overdue = getClientsNeedingOverdueAlert(clients);
  const postCare = getClientsNeedingPostCare(clients);
  const results = [];

  for (const client of overdue) {
    const entry = await dispatchEmail(client, 'OVERDUE_48H');
    client.emailLog.push(entry);
    if (client.invoice) client.invoice.overdueAlertSent = true;
    saveClient(client);
    results.push({ clientId: client.id, action: 'OVERDUE_ALERT_SENT' });
  }

  for (const client of postCare) {
    const entry = await dispatchEmail(client, 'POST_CARE_45DAY');
    client.emailLog.push(entry);
    saveClient(client);
    results.push({ clientId: client.id, action: 'POST_CARE_SENT' });
  }

  res.json({ success: true, data: { processed: results.length, results } });
});

// ============================================================
// FCRA LEGAL STRATEGY & TRI-BUREAU WALKTHROUGH ENDPOINTS
// ============================================================

// GET /api/clients/:id/fcra-session
clientRouter.get('/:id/fcra-session', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
    saveClient(client);
  } else {
    // Refresh discrepancies if negative items changed
    if (client.fcraSession.discrepanciesAudited.length === 0 && client.creditProfile.negativeItems.length > 0) {
      client.fcraSession.discrepanciesAudited = generateCrossBureauDiscrepancies(client, client.creditProfile);
      saveClient(client);
    }
  }

  res.json({
    success: true,
    data: {
      session: client.fcraSession,
      bureauAddresses: BUREAU_ADDRESSES
    }
  });
});

// POST /api/clients/:id/fcra-session/step
clientRouter.post('/:id/fcra-session/step', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { step } = req.body;
  if (!step || step < 1 || step > 5) {
    return res.status(400).json({ success: false, error: 'Step must be between 1 and 5' });
  }

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  client.fcraSession.currentStep = step as 1 | 2 | 3 | 4 | 5;
  if (!client.fcraSession.completedSteps.includes(step)) {
    client.fcraSession.completedSteps.push(step);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({ success: true, data: client.fcraSession });
});

// POST /api/clients/:id/fcra-session/evidence
clientRouter.post('/:id/fcra-session/evidence', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { title, type, bureau, trackingNumber, dateSentOrDelivered, fileNotes, verified } = req.body;
  if (!title || !type) {
    return res.status(400).json({ success: false, error: 'Title and type are required' });
  }

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const newEvidence = {
    id: uuidv4(),
    title,
    type,
    bureau,
    trackingNumber,
    dateSentOrDelivered: dateSentOrDelivered || new Date().toISOString().split('T')[0],
    fileNotes,
    verified: verified ?? true,
    createdAt: new Date().toISOString()
  };

  client.fcraSession.evidenceFiles.push(newEvidence);
  if (!client.fcraSession.completedSteps.includes(4)) {
    client.fcraSession.completedSteps.push(4);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({ success: true, data: client.fcraSession });
});

// POST /api/clients/:id/fcra-session/deadline
clientRouter.post('/:id/fcra-session/deadline', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const {
    bureau,
    deliveredDate,
    trackingNumber,
    status,
    outcomeNotes,
    extended45DayWindow = false,
    responseReceivedDate,
    followUpDays = 10,
    angleType,
    channel,
    reinsertionDetected,
    reinsertionNoticeMissing,
  } = req.body;
  if (!bureau) return res.status(400).json({ success: false, error: 'Bureau is required' });

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const existingIdx = client.fcraSession.investigationDeadlines.findIndex(d => d.bureau === bureau);
  const prev = existingIdx >= 0 ? client.fcraSession.investigationDeadlines[existingIdx] : undefined;

  const effectiveDelivered = deliveredDate || prev?.deliveredDate;
  const effectiveExtended = Boolean(
    extended45DayWindow !== undefined ? extended45DayWindow : prev?.investigationWindowDays === 45
  );
  const effectiveResponseDate = responseReceivedDate || prev?.responseReceivedDate;
  const timers = scheduleDisputeTimers({
    deliveredDate: effectiveDelivered,
    extended45DayWindow: effectiveExtended,
    responseReceivedDate: effectiveResponseDate,
    followUpDays,
  });

  const updatedEntry = {
    bureau: bureau as 'Equifax' | 'Experian' | 'TransUnion',
    trackingNumber: trackingNumber || prev?.trackingNumber,
    deliveredDate: effectiveDelivered,
    day30Deadline: timers.investigationDueDate || prev?.day30Deadline,
    investigationWindowDays: timers.investigationWindowDays,
    trackingArchiveDueDate: timers.uspsArchiveByDate || prev?.trackingArchiveDueDate,
    responseReceivedDate: effectiveResponseDate,
    followUpWindowDays: effectiveResponseDate ? timers.followUpWindowDays : prev?.followUpWindowDays,
    followUpTargetDate: timers.followUpTargetDate || prev?.followUpTargetDate,
    angleType: angleType || prev?.angleType,
    channel: channel || prev?.channel,
    reinsertionDetected:
      reinsertionDetected !== undefined ? Boolean(reinsertionDetected) : prev?.reinsertionDetected,
    reinsertionNoticeMissing:
      reinsertionNoticeMissing !== undefined
        ? Boolean(reinsertionNoticeMissing)
        : prev?.reinsertionNoticeMissing,
    status: status || prev?.status || 'PENDING_DELIVERY',
    outcomeNotes: outcomeNotes || prev?.outcomeNotes,
  };

  if (existingIdx >= 0) {
    client.fcraSession.investigationDeadlines[existingIdx] = updatedEntry;
  } else {
    client.fcraSession.investigationDeadlines.push(updatedEntry);
  }

  if (!client.fcraSession.completedSteps.includes(3)) {
    client.fcraSession.completedSteps.push(3);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({ success: true, data: client.fcraSession });
});

// POST /api/clients/:id/fcra-session/generate-cfpb
clientRouter.post('/:id/fcra-session/generate-cfpb', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { bureau = 'Experian', trackingNumber, deliveryDate } = req.body;
  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const draft = generateCfpbComplaint(client, bureau, trackingNumber, deliveryDate);
  client.fcraSession.cfpbComplaintDraft = draft;
  if (!client.fcraSession.completedSteps.includes(5)) {
    client.fcraSession.completedSteps.push(5);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({ success: true, data: { draft, session: client.fcraSession } });
});

// POST /api/clients/:id/fcra-session/generate-intent-to-sue
clientRouter.post('/:id/fcra-session/generate-intent-to-sue', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { bureau = 'Experian', trackingNumber, deliveryDate } = req.body;
  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const discrepancies = client.fcraSession.discrepanciesAudited.length > 0
    ? client.fcraSession.discrepanciesAudited
    : generateCrossBureauDiscrepancies(client, client.creditProfile);

  const draft = generateIntentToSueLetter(client, bureau, discrepancies, trackingNumber, deliveryDate);
  client.fcraSession.intentToSueDraft = draft;
  if (!client.fcraSession.completedSteps.includes(5)) {
    client.fcraSession.completedSteps.push(5);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({ success: true, data: { draft, session: client.fcraSession } });
});

// ============================================================
// FULLY CUSTOMIZED DISPUTE LETTERS & LETTERSTREAM DISPATCH
// ============================================================

// POST /api/clients/:id/generate-custom-disputes
clientRouter.post('/:id/generate-custom-disputes', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { tone, personalContext, targetBureaus, angleType, channel, roundNumber } = req.body;
  const newLetters = generateClientCustomDisputeLetters(client, client.creditProfile, {
    tone,
    personalContext,
    targetBureaus,
    angleType,
    channel,
    roundNumber
  });

  if (newLetters.length > 0) {
    // Replace or merge with existing disputes
    const existingOther = client.disputes.filter(d => !newLetters.some(nl => nl.bureau === d.bureau));
    client.disputes = [...existingOther, ...newLetters];

    // Also sync to agentOutputs['DISPUTE_LETTER']
    if (client.agentOutputs['DISPUTE_LETTER']) {
      client.agentOutputs['DISPUTE_LETTER'].letters = client.disputes;
    }
    client.updatedAt = new Date().toISOString();
    saveClient(client);
  }

  res.json({
    success: true,
    data: {
      letters: client.disputes,
      generatedCount: newLetters.length,
      client
    }
  });
});

// POST /api/clients/:id/letterstream/send
clientRouter.post('/:id/letterstream/send', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { letterId, deliveryType = 'CERTIFIED_ERR', simulate = false } = req.body || {};

  // Determine which letters to dispatch
  let targetLetters: typeof client.disputes = [];
  if (letterId === 'ALL') {
    targetLetters = client.disputes.filter(l => l.status !== 'SENT');
    if (targetLetters.length === 0) {
      targetLetters = client.disputes; // resend if all were sent
    }
  } else {
    const found = client.disputes.find(l => l.id === letterId);
    if (!found) return res.status(404).json({ success: false, error: 'Dispute letter not found' });
    targetLetters = [found];
  }

  if (targetLetters.length === 0) {
    return res.status(400).json({ success: false, error: 'No dispute letters found to dispatch.' });
  }

  const results = [];
  let succeededCount = 0;

  const actor = getRequestUser(req);
  if (actor.role !== 'admin') {
    return res.status(403).json({
      success: false,
      code: 'ADMIN_ROLE_REQUIRED',
      error: 'Only administrators may dispatch dispute correspondence.',
    });
  }
  for (const letter of targetLetters) {
    const gate = canDispatchLetter(letter);
    if (!gate.ok) {
      return res.status(403).json({
        success: false,
        code: 'ADMIN_APPROVAL_REQUIRED',
        error: gate.reason || 'Human administrator approval is required before sending disputes.',
      });
    }
  }

  for (const letter of targetLetters) {
    const bureau = letter.bureau || 'Experian';
    const dispatchOut = await dispatchCertifiedMailThroughPipeline({
      client,
      letter,
      bureau,
      deliveryType,
      simulate: Boolean(simulate),
    });

    if (!dispatchOut.success || !dispatchOut.jobResult) {
      results.push({
        success: false,
        bureau,
        transportMode: dispatchOut.transportMode,
        error: dispatchOut.error || 'LetterStream dispatch failed',
      });
      continue;
    }

    const jobResult = dispatchOut.jobResult;
    succeededCount++;

    // Update Letter status & tracking
    letter.status = 'SENT';
    letter.sentAt = new Date().toISOString();
    letter.letterstreamJobId = jobResult.jobId;
    letter.trackingNumber = jobResult.trackingNumber;
    letter.certifiedMailStatus = jobResult.status;
    letter.mailingCost = jobResult.cost;
    letter.deliveryType = deliveryType;
    const transitioned = appendLifecycleTransition(
      letter,
      'CORRESPONDENCE_DISPATCHED',
      actor.email,
      `${jobResult.simulated ? '[SIMULATED] ' : ''}Dispatched via LetterStream (Tracking ${jobResult.trackingNumber})`
    );
    letter.lifecycleStage = transitioned.lifecycleStage;
    letter.lifecycleHistory = transitioned.lifecycleHistory;

    // 1. Register into FCRA Evidence Vault (Step 4)
    if (!client.fcraSession) {
      client.fcraSession = initializeFcraSession(client);
    }

    const modePrefix = jobResult.simulated ? '[SIMULATED] ' : '';
    client.fcraSession.evidenceFiles.push({
      id: uuidv4(),
      title: `${modePrefix}LetterStream Certified Mail Dispatch (${bureau})`,
      type: 'CERTIFIED_MAIL_RECEIPT',
      bureau,
      trackingNumber: jobResult.trackingNumber,
      dateSentOrDelivered: new Date().toISOString().split('T')[0],
      fileNotes: `${modePrefix}Job ${jobResult.jobId} · USPS Certified Mail with ERR · Delivery to ${bureau}`,
      verified: !jobResult.simulated,
      createdAt: new Date().toISOString(),
    });

    // 2. Initialize or update 30-Day Statutory Clock (Step 3)
    const existingDeadIdx = client.fcraSession.investigationDeadlines.findIndex(d => d.bureau === bureau);
    const estDelivery = jobResult.estimatedDeliveryDate;
    const d30 = new Date(estDelivery);
    d30.setDate(d30.getDate() + 30);

    const deadlineEntry = {
      bureau,
      trackingNumber: jobResult.trackingNumber,
      deliveredDate: estDelivery,
      day30Deadline: d30.toISOString().split('T')[0],
      status: 'UNDER_INVESTIGATION' as const,
      outcomeNotes: `${modePrefix}Dispatched via LetterStream (Job ${jobResult.jobId}). 30-day investigation clock active.`,
    };

    if (existingDeadIdx >= 0) {
      client.fcraSession.investigationDeadlines[existingDeadIdx] = deadlineEntry;
    } else {
      client.fcraSession.investigationDeadlines.push(deadlineEntry);
    }

    if (!client.fcraSession.completedSteps.includes(2)) client.fcraSession.completedSteps.push(2);
    if (!client.fcraSession.completedSteps.includes(3)) client.fcraSession.completedSteps.push(3);
    if (!client.fcraSession.completedSteps.includes(4)) client.fcraSession.completedSteps.push(4);

    results.push(jobResult);
  }

  if (succeededCount === 0) {
    const firstErr = results.find(
      (r): r is { success: boolean; bureau: 'Equifax' | 'Experian' | 'TransUnion'; transportMode: any; error: string } =>
        'error' in r && typeof r.error === 'string'
    );
    return res.status(422).json({
      success: false,
      error: firstErr?.error || 'LetterStream dispatch failed.',
      data: {
        dispatched: 0,
        results,
      },
    });
  }

  // Set client stage to DISPUTE_ACTIVE if in earlier stage
  if (['NEW', 'DOCS_VERIFIED', 'SUBMITTED', 'APPROVED', 'INVOICE_SENT', 'PAID'].includes(client.stage)) {
    client.stage = 'DISPUTE_ACTIVE';
  }

  client.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      dispatched: succeededCount,
      results,
      client,
    },
  });
});

// ============================================================
// POSITIVE TRADELINES & 6-MONTH DUAL SIMULATOR (RYEZING 10X)
// ============================================================

// GET /api/clients/:id/positive-reporting
clientRouter.get('/:id/positive-reporting', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.positiveReportingSuite) {
    client.positiveReportingSuite = initializePositiveReportingSuite(client);
    saveClient(client);
  }

  res.json({
    success: true,
    data: client.positiveReportingSuite
  });
});

// POST /api/clients/:id/positive-reporting/tradelines
clientRouter.post('/:id/positive-reporting/tradelines', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.positiveReportingSuite) {
    client.positiveReportingSuite = initializePositiveReportingSuite(client);
  }

  const {
    type = 'ELECTRIC',
    providerName,
    accountNumberMasked,
    monthlyAmount = 75,
    startDate,
    backdatedMonths = 12,
    reportingBureaus = ['Equifax', 'Experian', 'TransUnion'],
    notes
  } = req.body;

  if (!providerName) {
    return res.status(400).json({ success: false, error: 'Provider name is required' });
  }

  const newTradeline: PositiveTradeline = {
    id: uuidv4(),
    type,
    providerName,
    accountNumberMasked: accountNumberMasked || `****${Math.floor(1000 + Math.random() * 9000)}`,
    monthlyAmount: Number(monthlyAmount),
    startDate: startDate || new Date(Date.now() - backdatedMonths * 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    backdatedMonths: Number(backdatedMonths),
    reportingBureaus,
    status: 'REPORTING',
    lastReportedDate: new Date().toISOString().split('T')[0],
    onTimePaymentCount: Number(backdatedMonths),
    notes,
    createdAt: new Date().toISOString()
  };

  client.positiveReportingSuite.tradelines.push(newTradeline);

  // Recalculate totals and projection
  const suite = client.positiveReportingSuite;
  suite.totalMonthlyReportingAmount = suite.tradelines.reduce((acc, t) => acc + t.monthlyAmount, 0);
  suite.totalSeasonedMonthsAdded = suite.tradelines.reduce((acc, t) => acc + t.backdatedMonths, 0);

  const rentTradeline = suite.tradelines.find(t => t.type === 'RENT');
  const utilAmount = suite.tradelines.filter(t => t.type !== 'RENT').reduce((acc, t) => acc + t.monthlyAmount, 0);

  suite.projection = calculateScoreProjection({
    startingScore: client.creditProfile.currentScores.experian || 545,
    monthlyRent: rentTradeline ? rentTradeline.monthlyAmount : 1450,
    monthlyUtilities: utilAmount || 200,
    backdatedRentMonths: rentTradeline ? rentTradeline.backdatedMonths : 24,
    disputesPendingCount: client.creditProfile.negativeItems.length || 4,
    creditUtilizationPercent: client.creditProfile.currentUtilization || 50,
    profileSituation: 'REBUILDING'
  });

  suite.factorDiagnostic = calculateFactorDiagnostic(client, suite.tradelines);
  suite.projected6MonthGain = suite.projection[suite.projection.length - 1].scoreGain;
  suite.updatedAt = new Date().toISOString();

  client.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      suite: client.positiveReportingSuite,
      client
    }
  });
});

// DELETE /api/clients/:id/positive-reporting/tradelines/:tradelineId
clientRouter.delete('/:id/positive-reporting/tradelines/:tradelineId', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.positiveReportingSuite) {
    client.positiveReportingSuite = initializePositiveReportingSuite(client);
  }

  client.positiveReportingSuite.tradelines = client.positiveReportingSuite.tradelines.filter(
    t => t.id !== req.params.tradelineId
  );

  const suite = client.positiveReportingSuite;
  suite.totalMonthlyReportingAmount = suite.tradelines.reduce((acc, t) => acc + t.monthlyAmount, 0);
  suite.totalSeasonedMonthsAdded = suite.tradelines.reduce((acc, t) => acc + t.backdatedMonths, 0);
  suite.factorDiagnostic = calculateFactorDiagnostic(client, suite.tradelines);
  suite.updatedAt = new Date().toISOString();

  client.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      suite: client.positiveReportingSuite,
      client
    }
  });
});

// POST /api/clients/:id/positive-reporting/rent-profile
clientRouter.post('/:id/positive-reporting/rent-profile', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.positiveReportingSuite) {
    client.positiveReportingSuite = initializePositiveReportingSuite(client);
  }

  const {
    landlordName,
    propertyAddress,
    monthlyRent,
    leaseStartDate,
    verificationMethod = 'BANK_PLAID',
    backdatingRequested = true,
    backdatedMonths = 24
  } = req.body;

  const rentProfile: RentReportingProfile = {
    landlordName: landlordName || 'Property Management / Landlord',
    propertyAddress: propertyAddress || `${client.address}, ${client.city}, ${client.state} ${client.zip}`,
    monthlyRent: Number(monthlyRent) || 1450,
    leaseStartDate: leaseStartDate || new Date(Date.now() - backdatedMonths * 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    verificationMethod,
    backdatingRequested: Boolean(backdatingRequested),
    backdatedMonths: Number(backdatedMonths),
    status: 'REPORTING',
    verifiedAt: new Date().toISOString()
  };

  client.positiveReportingSuite.rentProfile = rentProfile;

  // Sync to tradeline list
  const existingRentTradeline = client.positiveReportingSuite.tradelines.find(t => t.type === 'RENT');
  if (existingRentTradeline) {
    existingRentTradeline.providerName = rentProfile.landlordName;
    existingRentTradeline.monthlyAmount = rentProfile.monthlyRent;
    existingRentTradeline.backdatedMonths = rentProfile.backdatedMonths;
    existingRentTradeline.onTimePaymentCount = rentProfile.backdatedMonths;
    existingRentTradeline.status = 'REPORTING';
  } else {
    client.positiveReportingSuite.tradelines.unshift({
      id: uuidv4(),
      type: 'RENT',
      providerName: rentProfile.landlordName,
      accountNumberMasked: '****4819',
      monthlyAmount: rentProfile.monthlyRent,
      startDate: rentProfile.leaseStartDate,
      backdatedMonths: rentProfile.backdatedMonths,
      reportingBureaus: ['Equifax', 'Experian', 'TransUnion'],
      status: 'REPORTING',
      lastReportedDate: new Date().toISOString().split('T')[0],
      onTimePaymentCount: rentProfile.backdatedMonths,
      notes: `${rentProfile.backdatedMonths} months retroactive rent verified via ${rentProfile.verificationMethod}`,
      createdAt: new Date().toISOString()
    });
  }

  const suite = client.positiveReportingSuite;
  suite.totalMonthlyReportingAmount = suite.tradelines.reduce((acc, t) => acc + t.monthlyAmount, 0);
  suite.totalSeasonedMonthsAdded = suite.tradelines.reduce((acc, t) => acc + t.backdatedMonths, 0);
  suite.factorDiagnostic = calculateFactorDiagnostic(client, suite.tradelines);

  suite.projection = calculateScoreProjection({
    startingScore: client.creditProfile.currentScores.experian || 545,
    monthlyRent: rentProfile.monthlyRent,
    monthlyUtilities: suite.tradelines.filter(t => t.type !== 'RENT').reduce((acc, t) => acc + t.monthlyAmount, 0) || 200,
    backdatedRentMonths: rentProfile.backdatedMonths,
    disputesPendingCount: client.creditProfile.negativeItems.length || 4,
    creditUtilizationPercent: client.creditProfile.currentUtilization || 50,
    profileSituation: 'REBUILDING'
  });
  suite.projected6MonthGain = suite.projection[suite.projection.length - 1].scoreGain;
  suite.updatedAt = new Date().toISOString();

  client.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      suite: client.positiveReportingSuite,
      client
    }
  });
});

// POST /api/clients/:id/positive-reporting/project
clientRouter.post('/:id/positive-reporting/project', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.positiveReportingSuite) {
    client.positiveReportingSuite = initializePositiveReportingSuite(client);
  }

  const {
    monthlyRent = 1450,
    monthlyUtilities = 240,
    backdatedRentMonths = 24,
    disputesPendingCount = 4,
    creditUtilizationPercent = 55,
    profileSituation = 'REBUILDING'
  } = req.body;

  const startingScore = client.creditProfile.currentScores.experian
    || client.creditProfile.currentScores.transunion
    || client.creditProfile.currentScores.equifax
    || 545;

  const projection = calculateScoreProjection({
    startingScore,
    monthlyRent: Number(monthlyRent),
    monthlyUtilities: Number(monthlyUtilities),
    backdatedRentMonths: Number(backdatedRentMonths),
    disputesPendingCount: Number(disputesPendingCount),
    creditUtilizationPercent: Number(creditUtilizationPercent),
    profileSituation
  });

  client.positiveReportingSuite.projection = projection;
  client.positiveReportingSuite.projected6MonthGain = projection[projection.length - 1].scoreGain;
  client.positiveReportingSuite.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      projection,
      projected6MonthGain: client.positiveReportingSuite.projected6MonthGain
    }
  });
});

// ============================================================
// DOCUMENT UPLOAD & AUTO-FILL ROUTES
// ============================================================

// POST /api/clients/intake/:token/extract-document (public, token-scoped)
clientRouter.post('/intake/:token/extract-document', async (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) {
    return res.status(404).json({ success: false, error: 'Invalid intake link' });
  }

  try {
    const batch = await extractBatchFromBody(req.body);
    if (!batch) {
      return res.status(400).json({
        success: false,
        error: 'Upload at least one file (`files[]` or `fileName` + `contentBase64`).',
      });
    }
    const { merged, files } = batch;
    return res.json({
      success: true,
      data: {
        firstName: merged.identity.firstName || '',
        lastName: merged.identity.lastName || '',
        dateOfBirth: merged.identity.dateOfBirth || merged.creditProfile.personalInfoOnReport?.dateOfBirth || '',
        ssnLast4: merged.identity.ssnLast4 || merged.creditProfile.personalInfoOnReport?.ssnLast4 || '',
        email: merged.identity.email || '',
        phone: merged.identity.phone || '',
        address: merged.identity.address || '',
        city: merged.identity.city || '',
        state: merged.identity.state || '',
        zip: merged.identity.zip || '',
        companyName: merged.business.companyName || '',
        ein: merged.business.ein || '',
        businessType: merged.business.businessType || merged.business.entityType || '',
        formationState: merged.business.formationState || '',
        personalInfoOnReport: merged.creditProfile.personalInfoOnReport,
        reportText: merged.creditProfile.reportText || merged.extractedText,
        scores: merged.creditProfile.scores || {},
        bureauSources: merged.creditProfile.bureauSources || {},
        negativeItemsCount: merged.creditProfile.negativeItems?.length || 0,
        debtAccountsCount: merged.creditProfile.debtAccounts?.length || 0,
        inquiriesCount: merged.creditProfile.inquiries?.length || 0,
        currentUtilization: merged.creditProfile.currentUtilization,
        totalAvailableCredit: merged.creditProfile.totalAvailableCredit,
        totalDebt: merged.creditProfile.totalDebt,
        oldestAccountAge: merged.creditProfile.oldestAccountAge,
        negativeItems: merged.creditProfile.negativeItems || [],
        debtAccounts: merged.creditProfile.debtAccounts || [],
        inquiries: merged.creditProfile.inquiries || [],
        warnings: merged.warnings,
        files,
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Document extraction failed.',
    });
  }
});

// POST /api/clients/:id/documents/extract
clientRouter.post('/:id/documents/extract', async (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  try {
    const batch = await extractBatchFromBody(req.body, client);
    if (!batch) {
      return res.status(400).json({
        success: false,
        error: 'Upload at least one file (`files[]` or `fileName` + `contentBase64`).',
      });
    }
    const { merged, files, conflicts, duplicatesCount, missingChecklist } = batch;
    const seedEins = [
      ...(getRawStore().seedEinRegistry || []),
      ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
    ];

    if (req.body?.autoApply === true) {
      const selectedAreas: AutoFillArea[] = Array.isArray(req.body?.selectedAreas)
        ? req.body.selectedAreas
        : ['identity', 'business', 'creditProfile', 'serviceConnections'];
      const appliedOut = applyIntelligentDocumentsToClient(client, merged, selectedAreas, files, {
        extraSeedEins: seedEins,
      });
      evaluateClientFundability(client);
      if (req.body?.runAiAnalysis === true) {
        const outputs = await runAllAgents(client);
        const newDisputes = Object.values(outputs).flatMap((r) => r?.letters ?? []);
        client.agentOutputs = { ...client.agentOutputs, ...outputs };
        if (newDisputes.length > 0 && client.disputes.length === 0) {
          client.disputes = newDisputes;
        }
        const docsGate = canAdvanceToDocsVerified(client);
        if (client.stage === 'NEW' && docsGate.allowed) client.stage = 'DOCS_VERIFIED';
        runOverseerOrchestration(client, actor.email);
      }
      saveClient(client);
      recordAuditEvent({
        workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'DOCUMENTS_EXTRACTED_AND_APPLIED',
        resourceType: 'DOCUMENT',
        resourceId: client.id,
        summary: `Extracted & applied ${files.length} document(s) (${appliedOut.updatedFields.length} field(s) updated)`,
        ip: req.ip,
      });
      return res.json({
        success: true,
        data: {
          merged,
          files,
          conflicts,
          duplicatesCount,
          missingChecklist: computeMissingDocumentChecklist(client),
          applied: true,
          updatedFields: appliedOut.updatedFields,
          rejectedFields: appliedOut.rejectedFields,
          client: maskClient(client),
        },
      });
    }

    return res.json({
      success: true,
      data: {
        merged,
        files,
        conflicts,
        duplicatesCount,
        missingChecklist,
        applied: false,
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Document extraction failed.',
    });
  }
});

// POST /api/clients/:id/documents/apply
clientRouter.post('/:id/documents/apply', async (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { extraction, selectedAreas, files, runAiAnalysis, selectedFieldKeys } = req.body || {};
  if (!extraction || typeof extraction !== 'object') {
    return res.status(400).json({ success: false, error: 'Missing extracted document payload.' });
  }

  const areas: AutoFillArea[] =
    Array.isArray(selectedAreas) && selectedAreas.length > 0
      ? selectedAreas
      : ['identity', 'business', 'creditProfile', 'serviceConnections'];

  const seedEins = [
    ...(getRawStore().seedEinRegistry || []),
    ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
  ];

  try {
    const appliedOut = applyIntelligentDocumentsToClient(
      client,
      extraction,
      areas,
      Array.isArray(files) ? files : [],
      {
        extraSeedEins: seedEins,
        selectedFieldKeys: Array.isArray(selectedFieldKeys) ? selectedFieldKeys : undefined,
      }
    );
    evaluateClientFundability(client);
    let agentsCompleted = 0;
    if (runAiAnalysis === true) {
      const outputs = await runAllAgents(client);
      const newDisputes = Object.values(outputs).flatMap((r) => r?.letters ?? []);
      client.agentOutputs = { ...client.agentOutputs, ...outputs };
      if (newDisputes.length > 0 && client.disputes.length === 0) {
        client.disputes = newDisputes;
      }
      const docsGate = canAdvanceToDocsVerified(client);
      if (client.stage === 'NEW' && docsGate.allowed) client.stage = 'DOCS_VERIFIED';
      agentsCompleted = Object.keys(outputs).length;
      runOverseerOrchestration(client, actor.email);
    }
    saveClient(client);
    recordAuditEvent({
      workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'DOCUMENTS_APPLIED',
      resourceType: 'DOCUMENT',
      resourceId: client.id,
      summary: `Saved ${Array.isArray(files) ? files.length : 0} document(s) and updated ${appliedOut.updatedFields.length} field(s)${agentsCompleted ? ` + ran ${agentsCompleted} AI agents` : ''}`,
      ip: req.ip,
    });
    return res.json({
      success: true,
      data: {
        updatedFields: appliedOut.updatedFields,
        rejectedFields: appliedOut.rejectedFields,
        conflicts: appliedOut.conflicts,
        agentsCompleted,
        missingChecklist: computeMissingDocumentChecklist(client),
        client: maskClient(client),
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Failed to apply auto-fill to client dossier.',
    });
  }
});

// DELETE /api/clients/:id/documents/:docId — Remove an uploaded document file & clear its bureau link cleanly
clientRouter.delete('/:id/documents/:docId', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  const docId = String(req.params.docId || '').trim();
  const target = (client.documents || []).find((d) => d.id === docId);
  if (!target) return res.status(404).json({ success: false, error: 'Document not found' });

  client.documents = (client.documents || []).filter((d) => d.id !== docId);
  if (client.fieldSources) {
    for (const [fieldKey, attr] of Object.entries(client.fieldSources)) {
      if (attr?.documentId === docId) delete client.fieldSources[fieldKey];
    }
  }
  if (target.bureauHint && client.creditProfile?.bureauSources) {
    const bKey = target.bureauHint.toLowerCase() as 'equifax' | 'experian' | 'transunion';
    if (client.creditProfile.bureauSources[bKey]?.fileName === target.fileName) {
      delete client.creditProfile.bureauSources[bKey];
    }
  }
  evaluateClientFundability(client);
  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DOCUMENT_REMOVED',
    resourceType: 'DOCUMENT',
    resourceId: docId,
    summary: `Removed document "${target.fileName}" from ${client.firstName} ${client.lastName}`,
    ip: req.ip,
  });
  res.json({ success: true, data: { removedFileName: target.fileName, client: maskClient(client) } });
});

// POST /api/clients/:id/billing/letterstream-checkout — Start Stripe Hosted Checkout for agency certified mail fulfillment
clientRouter.post('/:id/billing/letterstream-checkout', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  try {
    const letterCount = Number(req.body?.letterCount) || Math.max(1, client.disputes?.length || 3);
    const origin = `${req.protocol}://${req.get('host')}`;
    const successUrl = String(req.body?.successUrl || `${origin}/#/client/${client.id}?tab=disputes&ls_paid=1&session_id={CHECKOUT_SESSION_ID}`);
    const cancelUrl = String(req.body?.cancelUrl || `${origin}/#/client/${client.id}?tab=disputes&ls_cancel=1`);
    const session = await createLetterStreamStripeCheckout({ client, letterCount, successUrl, cancelUrl });
    client.serviceConnections = {
      ...(client.serviceConnections || {}),
      dispatchMode: 'AGENCY_PAID',
      letterstream: {
        ...(client.serviceConnections?.letterstream || {}),
        mode: 'AGENCY_PAID',
        stripeCheckoutSessionId: session.sessionId,
        stripePaymentStatus: 'PENDING',
      },
    };
    saveClient(client);
    res.json({ success: true, data: session });
  } catch (err: any) {
    res.status(422).json({ success: false, error: err?.message || 'Stripe Checkout creation failed.' });
  }
});

// GET /api/clients/:id/billing/letterstream-verify?session_id=...
clientRouter.get('/:id/billing/letterstream-verify', async (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });
  const sessionId = String(req.query.session_id || client.serviceConnections?.letterstream?.stripeCheckoutSessionId || '').trim();
  if (!sessionId) {
    return res.status(400).json({ success: false, error: 'Missing Stripe Checkout session_id.' });
  }
  try {
    const check = await verifyLetterStreamStripeCheckout(sessionId);
    if (check.paid) {
      client.serviceConnections = {
        ...(client.serviceConnections || {}),
        dispatchMode: 'AGENCY_PAID',
        letterstream: {
          ...(client.serviceConnections?.letterstream || {}),
          mode: 'AGENCY_PAID',
          stripeCheckoutSessionId: sessionId,
          stripePaymentStatus: 'PAID',
          paidCredits: (client.serviceConnections?.letterstream?.paidCredits || 0) + check.letterCount,
          lastPaidAt: new Date().toISOString(),
        },
      };
      saveClient(client);
    }
    res.json({ success: true, data: { ...check, client: maskClient(client) } });
  } catch (err: any) {
    res.status(422).json({ success: false, error: err?.message || 'Stripe verification failed.' });
  }
});




