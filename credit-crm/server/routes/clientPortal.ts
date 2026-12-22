import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import {
  TRUEBUILD_DEFAULT_VENDORS,
  type AutoFillArea,
  type Client,
  type PricingPlan,
  type TrueBuildTradeline,
} from '../../shared/types/credit.js';
import { validateProductionEin } from '../../shared/einGenerator.js';
import { evaluateClientFundability } from '../../shared/fundingReadiness.js';
import { hashPasswordScrypt, timingSafeEqualString, verifyPasswordScrypt } from '../core/auth.js';
import {
  buildClientPortalBundle,
  calculateTrueBuildMetrics,
  clearClientPortalCookie,
  extractClientPortalSession,
  getPortalClientFromReq,
  requireClientPortalAuth,
  setClientPortalCookie,
  signClientPortalToken,
} from '../core/clientAuth.js';
import { runAllAgents } from '../core/agentRunner.js';
import { getAllClients, getRawStore, saveClient } from '../core/dataStore.js';
import { applyIntelligentDocumentsToClient } from '../core/documentIntelligence.js';
import { isPlaceholderValue } from '../core/envConfig.js';
import { buildBrandedProgressReport, runOverseerOrchestration } from '../core/orchestrator.js';
import { parseReport, syncParsedCreditIntoClient } from '../core/reportParser.js';
import { DEFAULT_WORKSPACE_ID, recordAuditEvent, redactSensitiveText } from '../core/security.js';
import { createLetterStreamStripeCheckout, verifyLetterStreamStripeCheckout } from '../core/letterstream.js';
import { extractBatchFromBody } from './documents.js';

export const clientPortalRouter = express.Router();

// GET /api/portal/status
clientPortalRouter.get('/status', (req, res) => {
  const session = extractClientPortalSession(req);
  if (!session) {
    return res.json({ success: true, data: { authenticated: false, client: null } });
  }
  const client = getAllClients().find((c) => c.id === session.clientId);
  if (!client) {
    return res.json({ success: true, data: { authenticated: false, client: null } });
  }
  return res.json({
    success: true,
    data: {
      authenticated: true,
      client: {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: client.email,
        companyName: client.companyName,
        intakeToken: client.intakeToken,
      },
    },
  });
});

// POST /api/portal/register — Self-service client sign-up & onboarding portal creation
clientPortalRouter.post('/register', (req, res) => {
  const body = req.body || {};
  const firstName = String(body.firstName || '').trim();
  const lastName = String(body.lastName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const companyName = String(body.companyName || '').trim();
  const phone = String(body.phone || '').trim();
  const plan: PricingPlan = body.plan === 'B' ? 'B' : 'A';
  const hasCompany =
    typeof body.hasCompany === 'boolean'
      ? body.hasCompany
      : Boolean(companyName || (body.ein && String(body.ein).trim()) || plan === 'B');
  const inviteCode = String(body.inviteToken || body.accessCode || '').trim();

  if (!firstName || !lastName) {
    return res.status(400).json({ success: false, error: 'First and last name are required.' });
  }
  if (!email || !email.includes('@')) {
    return res.status(400).json({ success: false, error: 'Valid email address is required.' });
  }
  if (password.length < 8 || isPlaceholderValue(password)) {
    return res.status(400).json({ success: false, error: 'Password must be at least 8 characters.' });
  }

  const allClients = getAllClients();
  const existing = allClients.find((c) => c.email.trim().toLowerCase() === email);
  if (existing) {
    if (existing.portalPasswordHash) {
      return res.status(409).json({
        success: false,
        error: 'An account with that email already exists. Sign in via Client Portal Login.',
      });
    }
    // Existing CRM-created client without portal password yet: require matching inviteToken/accessCode to claim
    if (!inviteCode || (inviteCode !== existing.intakeToken && !existing.intakeToken.startsWith(inviteCode))) {
      return res.status(409).json({
        success: false,
        error: 'A dossier for this email already exists. Sign in using your Portal Access Token from your welcome link or contact your advisor.',
      });
    }
    existing.portalPasswordHash = hashPasswordScrypt(password);
    existing.portalLastLoginAt = new Date().toISOString();
    if (!existing.firstName) existing.firstName = firstName;
    if (!existing.lastName) existing.lastName = lastName;
    if (companyName && !existing.companyName) existing.companyName = companyName;
    if (phone && !existing.phone) existing.phone = phone;
    saveClient(existing);

    const token = signClientPortalToken(existing);
    if (token) setClientPortalCookie(req, res, token);
    recordAuditEvent({
      workspaceId: existing.workspaceId || DEFAULT_WORKSPACE_ID,
      actorEmail: existing.email,
      actorRole: 'client_portal',
      action: 'CLIENT_PORTAL_CLAIMED',
      resourceType: 'PORTAL',
      resourceId: existing.id,
      summary: `Existing client activated self-service portal login (${existing.email})`,
      ip: req.ip,
    });
    return res.status(200).json({
      success: true,
      data: {
        token,
        intakeToken: existing.intakeToken,
        client: {
          id: existing.id,
          firstName: existing.firstName,
          lastName: existing.lastName,
          email: existing.email,
          companyName: existing.companyName,
        },
      },
    });
  }

  let normalizedEin: string | undefined;
  if (body.ein !== undefined && String(body.ein).trim() !== '') {
    const seedEins = [
      ...(getRawStore().seedEinRegistry || []),
      ...allClients.filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
    ];
    const check = validateProductionEin(String(body.ein), { allowSeeded: false, extraSeedEins: seedEins });
    if (!check.valid) {
      return res.status(400).json({ success: false, error: check.reason });
    }
    normalizedEin = check.formatted;
  }

  const now = new Date().toISOString();
  const isPlanA = plan === 'A';
  const retainerAmount = isPlanA ? 250 : 0;
  const approvalFeeAmount = isPlanA ? 1000 : 1500;
  const invoiceAmount = retainerAmount + approvalFeeAmount;
  const cleanSsn4 = typeof body.ssnLast4 === 'string' && /^\d{4}$/.test(body.ssnLast4.replace(/\D/g, '').slice(-4))
    ? body.ssnLast4.replace(/\D/g, '').slice(-4)
    : undefined;
  const created: Client = {
    id: uuidv4(),
    workspaceId: DEFAULT_WORKSPACE_ID,
    firstName,
    lastName,
    ...(typeof body.dateOfBirth === 'string' && body.dateOfBirth.trim() ? { dateOfBirth: body.dateOfBirth.trim() } : {}),
    ...(cleanSsn4 ? { ssnLast4: cleanSsn4 } : {}),
    email,
    phone,
    address: String(body.address || ''),
    city: String(body.city || ''),
    state: String(body.state || ''),
    zip: String(body.zip || ''),
    companyName,
    hasCompany,
    ein: normalizedEin,
    selfRegistered: true,
    portalPasswordHash: hashPasswordScrypt(password),
    portalLastLoginAt: now,
    documents: [],
    plan,
    stage: 'NEW',
    signedAt: now,
    intakeToken: uuidv4(),
    creditProfile: {
      currentScores: {},
      scoreHistory: [],
      targetScore: 750,
      reportText: '',
      negativeItems: [],
      debtAccounts: [],
    },
    truebuildProfile: {
      dunsNumber: 'Pending D&B Generation',
      metrics: calculateTrueBuildMetrics([], []),
      tradelines: [],
      paymentRecords: [],
    },
    agentOutputs: {},
    emailLog: [],
    disputes: [],
    invoice: {
      id: uuidv4(),
      clientId: '',
      amount: invoiceAmount,
      retainerAmount,
      retainerStatus: isPlanA ? 'PENDING' : 'WAIVED',
      approvalFeeAmount,
      lineItem: isPlanA
        ? 'Tier A — $250 Initial Retainer + $1,000 Upon Approval'
        : 'Tier B — $0 Upfront + $1,500 Deferred Performance Fee',
      status: 'PENDING',
      issuedAt: '',
      dueAt: '',
      overdueAlertSent: false,
    },
    notes: 'Self-registered via TrueBuild Client Portal',
    createdAt: now,
    updatedAt: now,
  };
  created.invoice!.clientId = created.id;
  const saved = saveClient(created);

  const token = signClientPortalToken(saved);
  if (!token) {
    return res.status(503).json({ success: false, error: 'Portal session signing unavailable.' });
  }
  setClientPortalCookie(req, res, token);
  recordAuditEvent({
    workspaceId: saved.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: saved.email,
    actorRole: 'client_portal',
    action: 'CLIENT_PORTAL_REGISTERED',
    resourceType: 'PORTAL',
    resourceId: saved.id,
    summary: `New client registered via self-service portal (${saved.email})`,
    ip: req.ip,
  });

  return res.status(201).json({
    success: true,
    data: {
      token,
      intakeToken: saved.intakeToken,
      client: {
        id: saved.id,
        firstName: saved.firstName,
        lastName: saved.lastName,
        email: saved.email,
        companyName: saved.companyName,
      },
    },
  });
});

// POST /api/portal/login
clientPortalRouter.post('/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    return res.status(400).json({ success: false, error: 'Email and password are required.' });
  }

  const client = getAllClients().find((c) => c.email.trim().toLowerCase() === email);
  if (!client) {
    return res.status(401).json({ success: false, error: 'Invalid client credentials.' });
  }

  let valid = false;
  if (client.portalPasswordHash && verifyPasswordScrypt(password, client.portalPasswordHash)) {
    valid = true;
  } else if (!client.portalPasswordHash && client.intakeToken && timingSafeEqualString(password, client.intakeToken)) {
    // Allow advisor-invited clients without a portal password yet to sign in using their portal access token
    valid = true;
  }

  if (!valid) {
    return res.status(401).json({ success: false, error: 'Invalid client credentials.' });
  }

  client.portalLastLoginAt = new Date().toISOString();
  saveClient(client);

  const token = signClientPortalToken(client);
  if (!token) {
    return res.status(503).json({ success: false, error: 'Portal session signing unavailable.' });
  }
  setClientPortalCookie(req, res, token);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: client.email,
    actorRole: 'client_portal',
    action: 'CLIENT_PORTAL_LOGIN',
    resourceType: 'PORTAL',
    resourceId: client.id,
    summary: `Client signed into self-service portal (${client.email})`,
    ip: req.ip,
  });

  return res.json({
    success: true,
    data: {
      token,
      intakeToken: client.intakeToken,
      client: {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: client.email,
        companyName: client.companyName,
      },
    },
  });
});

// POST /api/portal/logout
clientPortalRouter.post('/logout', (_req, res) => {
  clearClientPortalCookie(res);
  res.json({ success: true });
});

// GET /api/portal/me — Authenticated self-service portal dashboard payload
clientPortalRouter.get('/me', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  res.json({ success: true, data: buildClientPortalBundle(client) });
});

// PATCH /api/portal/profile — Client updates their own identity, entity, EIN, and baseline scores
clientPortalRouter.patch('/profile', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const body = req.body || {};

  if (typeof body.firstName === 'string') client.firstName = body.firstName.trim();
  if (typeof body.lastName === 'string') client.lastName = body.lastName.trim();
  if (typeof body.dateOfBirth === 'string') client.dateOfBirth = body.dateOfBirth.trim();
  if (typeof body.ssnLast4 === 'string') {
    const cleanSsn4 = body.ssnLast4.replace(/\D/g, '').slice(-4);
    if (!body.ssnLast4.trim()) client.ssnLast4 = undefined;
    else if (cleanSsn4.length === 4) client.ssnLast4 = cleanSsn4;
  }
  if (typeof body.phone === 'string') client.phone = body.phone.trim();
  if (typeof body.address === 'string') client.address = body.address.trim();
  if (typeof body.city === 'string') client.city = body.city.trim();
  if (typeof body.state === 'string') client.state = body.state.trim().toUpperCase().slice(0, 2);
  if (typeof body.zip === 'string') client.zip = body.zip.trim();
  if (typeof body.companyName === 'string') client.companyName = body.companyName.trim();
  if (typeof body.businessType === 'string') client.businessType = body.businessType.trim() as any;
  if (body.serviceConnections && typeof body.serviceConnections === 'object') {
    const existingSc: any = client.serviceConnections || {};
    const inc: any = body.serviceConnections;
    const mergedSc: any = { ...existingSc };
    if (inc.dispatchMode) mergedSc.dispatchMode = inc.dispatchMode;
    for (const k of ['monitoring', 'mailjet', 'letterstream']) {
      if (inc[k] && typeof inc[k] === 'object') {
        mergedSc[k] = { ...(existingSc[k] || {}) };
        for (const [f, v] of Object.entries(inc[k])) {
          if (v === '***masked***') continue;
          if (k === 'letterstream' && f === 'stripePaymentStatus') continue;
          mergedSc[k][f] = v;
        }
      }
    }
    client.serviceConnections = mergedSc;
  }
  if (typeof body.hasCompany === 'boolean') {
    client.hasCompany = body.hasCompany;
    if (!body.hasCompany && !body.companyName) {
      client.companyName = '';
      client.businessType = undefined;
    }
  } else if (client.companyName?.trim() || client.ein?.trim() || client.businessProfile?.entityType) {
    client.hasCompany = true;
  }

  if (body.ein !== undefined && String(body.ein).trim() !== '' && !String(body.ein).includes('*')) {
    const seedEins = [
      ...(getRawStore().seedEinRegistry || []),
      ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
    ];
    const check = validateProductionEin(String(body.ein), {
      allowSeeded: Boolean(client.seeded),
      extraSeedEins: seedEins,
    });
    if (!check.valid) {
      return res.status(400).json({ success: false, error: check.reason });
    }
    client.ein = check.formatted;
  }

  if (body.businessProfile && typeof body.businessProfile === 'object') {
    client.businessProfile = { ...(client.businessProfile || {}), ...body.businessProfile };
  }

  if (body.currentScores && typeof body.currentScores === 'object') {
    const nextScores = { ...client.creditProfile.currentScores, ...body.currentScores };
    client.creditProfile.currentScores = nextScores;
    if (!client.creditProfile.scoreHistory) client.creditProfile.scoreHistory = [];
    client.creditProfile.scoreHistory.push({
      date: new Date().toISOString().split('T')[0],
      equifax: nextScores.equifax ?? null,
      experian: nextScores.experian ?? null,
      transunion: nextScores.transunion ?? null,
      source: 'Client Portal Profile Update',
    });
  }

  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: client.email,
    actorRole: 'client_portal',
    action: 'CLIENT_PORTAL_PROFILE_UPDATED',
    resourceType: 'PORTAL',
    resourceId: client.id,
    summary: `Client updated profile & entity info (${client.companyName || 'personal'})`,
    ip: req.ip,
  });

  res.json({ success: true, data: buildClientPortalBundle(client) });
});

// POST /api/portal/documents/extract — Client uploads files (ID, EIN CP575, LLC Docs, Credit Report) to read & auto-fill profile
clientPortalRouter.post('/documents/extract', requireClientPortalAuth, async (req, res) => {
  const client = getPortalClientFromReq(req);
  try {
    const batch = await extractBatchFromBody(req.body, client);
    if (!batch) {
      return res.status(400).json({
        success: false,
        error: 'Upload at least one file (`files[]` or `fileName` + `contentBase64`).',
      });
    }
    const { merged, files, conflicts, duplicatesCount, missingChecklist } = batch;
    const autoApply = req.body?.autoApply !== false;

    let updatedFields: string[] = [];
    let rejectedFields: string[] = [];
    if (autoApply) {
      const areas: AutoFillArea[] = Array.isArray(req.body?.selectedAreas)
        ? req.body.selectedAreas
        : ['identity', 'business', 'creditProfile', 'serviceConnections'];
      const seedEins = [
        ...(getRawStore().seedEinRegistry || []),
        ...getAllClients().filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
      ];
      const out = applyIntelligentDocumentsToClient(client, merged, areas, files, { extraSeedEins: seedEins });
      updatedFields = out.updatedFields;
      rejectedFields = out.rejectedFields;
      if (
        files.some((f) => ['IRS_EIN_LETTER', 'BUSINESS_FORMATION', 'BANK_STATEMENT'].includes(String(f.category || '').toUpperCase())) ||
        Boolean(client.companyName?.trim() || client.ein?.trim())
      ) {
        client.hasCompany = true;
      }
      evaluateClientFundability(client);
      saveClient(client);

      recordAuditEvent({
        workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
        actorEmail: client.email,
        actorRole: 'client_portal',
        action: 'CLIENT_PORTAL_DOCUMENTS_APPLIED',
        resourceType: 'DOCUMENT',
        resourceId: client.id,
        summary: `Client uploaded ${files.length} document(s) and auto-filled ${updatedFields.length} field(s)`,
        ip: req.ip,
      });
    }

    return res.json({
      success: true,
      data: {
        merged,
        files: files.map((f) => ({ ...f, encryptedContent: undefined })),
        conflicts,
        duplicatesCount,
        missingChecklist,
        updatedFields,
        rejectedFields,
        portal: buildClientPortalBundle(client),
      },
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Document upload extraction failed.' });
  }
});

// POST /api/portal/documents/apply — Apply extracted fields & persist uploaded docs onto client's own portal
clientPortalRouter.post('/documents/apply', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const { extraction, selectedAreas, files, selectedFieldKeys } = req.body || {};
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
    const out = applyIntelligentDocumentsToClient(
      client,
      extraction,
      areas,
      Array.isArray(files) ? files : [],
      {
        extraSeedEins: seedEins,
        selectedFieldKeys: Array.isArray(selectedFieldKeys) ? selectedFieldKeys : undefined,
      }
    );
    if (
      (Array.isArray(files) && files.some((f: any) => ['IRS_EIN_LETTER', 'BUSINESS_FORMATION', 'BANK_STATEMENT'].includes(String(f?.category || '').toUpperCase()))) ||
      Boolean(client.companyName?.trim() || client.ein?.trim())
    ) {
      client.hasCompany = true;
    }
    evaluateClientFundability(client);
    saveClient(client);

    recordAuditEvent({
      workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
      actorEmail: client.email,
      actorRole: 'client_portal',
      action: 'CLIENT_PORTAL_DOCUMENTS_APPLIED',
      resourceType: 'DOCUMENT',
      resourceId: client.id,
      summary: `Client saved ${Array.isArray(files) ? files.length : 0} document(s) and auto-filled ${out.updatedFields.length} field(s)`,
      ip: req.ip,
    });

    res.json({
      success: true,
      data: {
        updatedFields: out.updatedFields,
        rejectedFields: out.rejectedFields,
        conflicts: out.conflicts,
        portal: buildClientPortalBundle(client),
      },
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || 'Failed to apply document fields.' });
  }
});

// POST /api/portal/submit-report — Client submits uploaded/pasted credit report for automated analysis & roadmap
clientPortalRouter.post('/submit-report', requireClientPortalAuth, async (req, res) => {
  const client = getPortalClientFromReq(req);
  const reportText = String(req.body?.reportText || '').trim();
  if (reportText.length < 50 && !client.creditProfile.reportText) {
    return res.status(400).json({ success: false, error: 'Provide at least 50 characters of credit report text or upload a report file.' });
  }

  if (reportText.length >= 50) {
    const parsed = parseReport(reportText);
    syncParsedCreditIntoClient(
      client,
      { ...parsed, reportText },
      {
        sourceLabel: 'Client Portal Report Submission',
        fillIdentityFromReport: true,
      }
    );
  } else if (client.creditProfile.reportText && client.creditProfile.reportText.length >= 50) {
    const parsed = parseReport(client.creditProfile.reportText);
    syncParsedCreditIntoClient(
      client,
      { ...parsed, reportText: client.creditProfile.reportText },
      {
        sourceLabel: 'Client Portal Stored Report',
        fillIdentityFromReport: true,
      }
    );
  }

  evaluateClientFundability(client);
  saveClient(client);

  // Trigger Overseer orchestration synchronously (stages recommended drafts for admin approval!)
  runOverseerOrchestration(client, client.email);

  // Run full agent suite asynchronously in background
  runAllAgents(client)
    .then((outputs) => {
      const updated = getAllClients().find((c) => c.id === client.id);
      if (!updated) return;
      const newDisputes = Object.values(outputs).flatMap((r) => r?.letters ?? []);
      updated.agentOutputs = { ...updated.agentOutputs, ...outputs };
      if (newDisputes.length > 0 && updated.disputes.length === 0) {
        updated.disputes = newDisputes;
      }
      if (updated.stage === 'NEW') updated.stage = 'DOCS_VERIFIED';
      saveClient(updated);
    })
    .catch(() => {});

  return res.json({
    success: true,
    data: {
      message: 'Credit report ingested and analyzed. Your credit-building roadmap & pending recommendations are ready.',
      portal: buildClientPortalBundle(client),
    },
  });
});

// POST /api/portal/truebuild/tradelines — Client adds a Net-30 vendor tradeline or logs an early payment to build Paydex
clientPortalRouter.post('/truebuild/tradelines', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const vendorId = Number(req.body?.vendorId);
  const action = String(req.body?.action || 'APPLY'); // APPLY | LOG_PAYMENT
  const vendor = TRUEBUILD_DEFAULT_VENDORS.find((v) => v.id === vendorId);
  if (!vendor) {
    return res.status(400).json({ success: false, error: 'Unknown Net-30 / corporate credit vendor.' });
  }

  if (!client.truebuildProfile) {
    client.truebuildProfile = {
      dunsNumber: 'Pending D&B Generation',
      metrics: calculateTrueBuildMetrics([], []),
      tradelines: [],
      paymentRecords: [],
    };
  }

  const metrics = calculateTrueBuildMetrics(client.truebuildProfile.tradelines, client.truebuildProfile.paymentRecords);
  if (vendor.tier > metrics.unlockedTier) {
    return res.status(403).json({
      success: false,
      error: `Vendor "${vendor.name}" requires Tier ${vendor.tier} unlock (currently Tier ${metrics.unlockedTier}). Complete earlier Net-30 trade lines first.`,
    });
  }

  const existingTl = client.truebuildProfile.tradelines.find((t) => t.vendorId === vendor.id);
  let activeTl: TrueBuildTradeline;
  if (existingTl) {
    activeTl = existingTl;
  } else {
    activeTl = {
      id: `tl-${uuidv4().slice(0, 8)}`,
      vendorId: vendor.id,
      vendorName: vendor.name,
      tier: vendor.tier,
      reportsTo: vendor.reportsTo,
      creditLimit: Number(req.body?.creditLimit) || Math.max(500, vendor.minInvoice * 10),
      accountNumber: String(req.body?.accountNumber || `ACC-${Math.floor(100000 + Math.random() * 900000)}`),
      openedDate: new Date().toISOString().split('T')[0],
      status: 'APPROVED',
    };
    client.truebuildProfile.tradelines.push(activeTl);
  }

  if (action === 'LOG_PAYMENT' || req.body?.daysRelativeToDue !== undefined) {
    const todayIso = new Date().toISOString().split('T')[0];
    client.truebuildProfile.paymentRecords.push({
      id: `pay-${uuidv4().slice(0, 8)}`,
      tradelineId: activeTl.id,
      vendorName: activeTl.vendorName,
      invoiceNumber: `INV-${Math.floor(10000 + Math.random() * 90000)}`,
      invoiceAmount: Number(req.body?.amountPaid ?? req.body?.invoiceAmount ?? vendor.minInvoice ?? 250),
      invoiceDate: todayIso,
      paidDate: todayIso,
      daysRelativeToDue: Number(req.body?.daysRelativeToDue ?? -15),
      status: 'PAID',
    });
  }

  client.truebuildProfile.metrics = calculateTrueBuildMetrics(
    client.truebuildProfile.tradelines,
    client.truebuildProfile.paymentRecords
  );
  saveClient(client);

  return res.json({ success: true, data: buildClientPortalBundle(client) });
});

// POST /api/portal/messages
clientPortalRouter.post('/messages', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ success: false, error: 'Message body is required.' });
  const msg = {
    id: `msg-${uuidv4().slice(0, 8)}`,
    senderRole: 'CLIENT' as const,
    senderName: `${client.firstName} ${client.lastName}`.trim() || 'Client',
    body: redactSensitiveText(body).redacted,
    createdAt: new Date().toISOString(),
    readByAdvisor: false,
    readByClient: true,
  };
  client.portalMessages = [...(client.portalMessages || []), msg];
  saveClient(client);
  res.status(201).json({ success: true, data: msg });
});

// POST /api/portal/appointments
clientPortalRouter.post('/appointments', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const appt = {
    id: `appt-${uuidv4().slice(0, 8)}`,
    title: String(req.body?.title || 'Credit Progress Review Call').trim(),
    scheduledAt: String(req.body?.scheduledAt || new Date(Date.now() + 2 * 86400000).toISOString()),
    durationMinutes: Number(req.body?.durationMinutes) || 30,
    status: 'REQUESTED' as const,
    meetingType: req.body?.meetingType || 'PORTAL_CHECKIN',
    notes: typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined,
    createdAt: new Date().toISOString(),
  };
  client.appointments = [appt, ...(client.appointments || [])];
  saveClient(client);
  res.status(201).json({ success: true, data: appt });
});

// GET /api/portal/progress-report
clientPortalRouter.get('/progress-report', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  res.json({ success: true, data: buildBrandedProgressReport(client) });
});

// DELETE /api/portal/documents/:docId — Client removes a mistakenly uploaded or outdated file from their own vault
clientPortalRouter.delete('/documents/:docId', requireClientPortalAuth, (req, res) => {
  const client = getPortalClientFromReq(req);
  const docId = String(req.params.docId || '').trim();
  const docs = client.documents || [];
  const target = docs.find((d) => d.id === docId && !d.archived);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Document not found in your portal vault.' });
  }

  client.documents = docs.filter((d) => d.id !== docId);
  if (client.fieldSources) {
    for (const [fieldKey, attr] of Object.entries(client.fieldSources)) {
      if (attr?.documentId === docId) {
        delete client.fieldSources[fieldKey];
      }
    }
  }

  evaluateClientFundability(client);
  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: client.email,
    actorRole: 'client_portal',
    action: 'CLIENT_PORTAL_DOCUMENT_REMOVED',
    resourceType: 'DOCUMENT',
    resourceId: docId,
    summary: `Client removed document "${target.fileName}" from self-service portal vault`,
    ip: req.ip,
  });

  return res.json({
    success: true,
    data: {
      removedFileName: target.fileName,
      portal: buildClientPortalBundle(client),
    },
  });
});

// POST /api/portal/billing/letterstream-checkout — Start Stripe Checkout so agency mails certified letters for the client
clientPortalRouter.post('/billing/letterstream-checkout', requireClientPortalAuth, async (req, res) => {
  const client = getPortalClientFromReq(req);
  try {
    const letterCount = Number(req.body?.letterCount) || Math.max(1, client.disputes?.length || 3);
    const origin = `${req.protocol}://${req.get('host')}`;
    const successUrl = String(req.body?.successUrl || `${origin}/client-login?ls_paid=1&session_id={CHECKOUT_SESSION_ID}`);
    const cancelUrl = String(req.body?.cancelUrl || `${origin}/client-login?ls_cancel=1`);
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
    res.status(422).json({ success: false, error: err?.message || 'Unable to create Stripe Checkout session.' });
  }
});

// GET /api/portal/billing/letterstream-verify?session_id=...
clientPortalRouter.get('/billing/letterstream-verify', requireClientPortalAuth, async (req, res) => {
  const client = getPortalClientFromReq(req);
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
    res.json({ success: true, data: { ...check, portal: buildClientPortalBundle(client) } });
  } catch (err: any) {
    res.status(422).json({ success: false, error: err?.message || 'Stripe verification failed.' });
  }
});
