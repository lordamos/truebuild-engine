import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import {
  TRUEBUILD_DEFAULT_VENDORS,
  type Client,
  type TrueBuildMetrics,
  type TrueBuildPaymentRecord,
  type TrueBuildTradeline,
} from '../../shared/types/credit.js';
import { maskEin } from '../../shared/clientReadiness.js';
import { inferApprovalStatus, inferLifecycleStage } from '../../shared/disputeLifecycle.js';
import { parseCookieHeader, resolveSessionSecret, timingSafeEqualString } from './auth.js';
import { evaluateClientFundability } from '../../shared/fundingReadiness.js';
import { getClientById, getSettings } from './dataStore.js';
import { computeMissingDocumentChecklist } from './documentIntelligence.js';

export const CLIENT_SESSION_COOKIE_NAME = 'tb_client_session';
const CLIENT_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

export interface ClientPortalSession {
  tokenKind: 'client-portal';
  role: 'client';
  clientId: string;
  email: string;
  workspaceId: string;
  iat: number;
  exp: number;
}

export function signClientPortalToken(client: Pick<Client, 'id' | 'email' | 'workspaceId'>): string | null {
  const secret = resolveSessionSecret();
  if (!secret) return null;
  const now = Date.now();
  const payload: ClientPortalSession = {
    tokenKind: 'client-portal',
    role: 'client',
    clientId: client.id,
    email: client.email,
    workspaceId: client.workspaceId || 'ws-default',
    iat: now,
    exp: now + CLIENT_SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', `client-portal-v1::${secret}`).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyClientPortalToken(token?: string | null): ClientPortalSession | null {
  if (!token) return null;
  const secret = resolveSessionSecret();
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', `client-portal-v1::${secret}`)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeEqualString(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ClientPortalSession;
    if (
      payload.tokenKind !== 'client-portal' ||
      payload.role !== 'client' ||
      !payload.clientId ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function extractClientPortalSession(req: Request): ClientPortalSession | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const s = verifyClientPortalToken(bearer);
    if (s) return s;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[CLIENT_SESSION_COOKIE_NAME]) {
    return verifyClientPortalToken(cookies[CLIENT_SESSION_COOKIE_NAME]);
  }
  return null;
}

export function setClientPortalCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(CLIENT_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttps),
    maxAge: CLIENT_SESSION_TTL_MS,
    path: '/',
  });
}

export function clearClientPortalCookie(res: Response): void {
  res.clearCookie(CLIENT_SESSION_COOKIE_NAME, { path: '/' });
}

export function requireClientPortalAuth(req: Request, res: Response, next: NextFunction): void {
  const session = extractClientPortalSession(req);
  if (!session) {
    res.status(401).json({ success: false, error: 'Client portal sign-in required.' });
    return;
  }
  const client = getClientById(session.clientId);
  if (!client) {
    res.status(401).json({ success: false, error: 'Client portal account not found.' });
    return;
  }
  (req as Request & { portalClient?: Client; portalSession?: ClientPortalSession }).portalClient = client;
  (req as Request & { portalClient?: Client; portalSession?: ClientPortalSession }).portalSession = session;
  next();
}

export function getPortalClientFromReq(req: Request): Client {
  return (req as Request & { portalClient: Client }).portalClient;
}

export function calculateTrueBuildMetrics(
  tradelines: TrueBuildTradeline[] = [],
  paymentRecords: TrueBuildPaymentRecord[] = []
): TrueBuildMetrics {
  const dnbScores: number[] = [];
  const expScores: number[] = [];
  const eqScores: number[] = [];

  for (const p of paymentRecords) {
    const tl = tradelines.find((t) => t.id === p.tradelineId);
    const rpts = tl?.reportsTo || '';
    const delta = p.daysRelativeToDue;
    const score = delta <= -30 ? 100 : delta <= -15 ? 90 : delta <= 0 ? 80 : delta <= 15 ? 70 : delta <= 30 ? 60 : 50;
    if (rpts.includes('D&B')) dnbScores.push(score);
    if (rpts.includes('Experian')) expScores.push(score);
    if (rpts.includes('Equifax')) eqScores.push(score);
  }

  const paydex = dnbScores.length > 0 ? Math.round(dnbScores.reduce((a, b) => a + b, 0) / dnbScores.length) : null;
  const experian = expScores.length > 0 ? Math.round(expScores.reduce((a, b) => a + b, 0) / expScores.length) : null;
  const equifax = eqScores.length > 0 ? Math.round(eqScores.reduce((a, b) => a + b, 0) / eqScores.length) : null;

  const t1 = tradelines.filter((t) => t.tier === 1 && t.status === 'APPROVED').length;
  const t2 = tradelines.filter((t) => t.tier === 2 && t.status === 'APPROVED').length;
  const t3 = tradelines.filter((t) => t.tier === 3 && t.status === 'APPROVED').length;
  const t4 = tradelines.filter((t) => t.tier === 4 && t.status === 'APPROVED').length;

  let unlocked: 1 | 2 | 3 | 4 = 1;
  const eff = paydex || 0;
  if (t1 >= 5 && eff >= 80) unlocked = 2;
  if (unlocked === 2 && t2 >= 3 && eff >= 80) unlocked = 3;
  if (unlocked === 3 && t3 >= 3 && eff >= 80) unlocked = 4;

  const total = tradelines.filter((t) => t.status === 'APPROVED').reduce((sum, t) => sum + (t.creditLimit || 0), 0);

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

function buildPortalReadiness(client: Client, checklist: ReturnType<typeof computeMissingDocumentChecklist>) {
  const hasCompany =
    client.hasCompany !== undefined
      ? client.hasCompany
      : Boolean(
          client.companyName?.trim() ||
            client.ein?.trim() ||
            client.businessType?.trim() ||
            client.businessProfile?.entityType
        );

  const hasCreditReport =
    checklist.some((i) => i.key === 'CREDIT_REPORT' && i.present) ||
    Boolean(client.creditProfile?.reportText && client.creditProfile.reportText.length >= 50) ||
    Boolean(
      client.creditProfile?.currentScores?.equifax ||
        client.creditProfile?.currentScores?.experian ||
        client.creditProfile?.currentScores?.transunion
    );
  const hasLicense = checklist.some((i) => i.key === 'GOVERNMENT_ID' && i.present);
  const hasPersonalAddress = Boolean(client.address?.trim() && client.state?.trim());
  const hasAiAudit =
    Object.keys(client.agentOutputs || {}).length > 0 ||
    (client.disputes || []).length > 0 ||
    (client.orchestrationRuns || []).length > 0;
  const hasCompanyInfo = Boolean(client.companyName?.trim() && client.ein?.trim());
  const hasCompanyDoc = checklist.some(
    (i) => (i.key === 'IRS_EIN_LETTER' || i.key === 'BUSINESS_FORMATION') && i.present
  );

  const steps: Array<{
    key: string;
    label: string;
    done: boolean;
    targetTab: 'documents' | 'profile' | 'disputes' | 'credit-builder';
    ctaLabel: string;
  }> = [
    {
      key: 'CREDIT_REPORT',
      label: 'Upload Credit Report (PDF / HTML / TXT)',
      done: hasCreditReport,
      targetTab: 'documents',
      ctaLabel: 'Upload Report',
    },
    {
      key: 'GOVERNMENT_ID',
      label: "Upload Driver's License / State ID",
      done: hasLicense,
      targetTab: 'documents',
      ctaLabel: 'Upload Photo ID',
    },
    {
      key: 'PERSONAL_ADDRESS',
      label: 'Confirm Mailing Address for Bureau Disputes',
      done: hasPersonalAddress,
      targetTab: 'profile',
      ctaLabel: 'Complete Address',
    },
    {
      key: 'AI_AUDIT',
      label: 'Run AI Credit Forensic Audit',
      done: hasAiAudit,
      targetTab: 'documents',
      ctaLabel: 'Run Instant Audit',
    },
  ];

  if (hasCompany) {
    steps.push({
      key: 'COMPANY_INFO',
      label: 'Save Company Legal Name & Federal EIN',
      done: hasCompanyInfo,
      targetTab: 'documents',
      ctaLabel: 'Add Company Info',
    });
    steps.push({
      key: 'COMPANY_DOCS',
      label: 'Upload IRS EIN / LLC Formation Docs',
      done: hasCompanyDoc,
      targetTab: 'documents',
      ctaLabel: 'Upload Entity Docs',
    });
  }

  const completedCount = steps.filter((s) => s.done).length;
  const totalCount = steps.length;
  const percent = Math.round((completedCount / Math.max(1, totalCount)) * 100);
  const missingSteps = steps.filter((s) => !s.done);
  const nextStep = missingSteps[0] || {
    key: 'BUILD_CREDIT',
    label: hasCompany ? 'Build Business Net-30 Trade Lines' : 'Track Bureau Dispute Lifecycle',
    done: false,
    targetTab: hasCompany ? ('credit-builder' as const) : ('disputes' as const),
    ctaLabel: hasCompany ? 'Open Net-30 Builder' : 'View Dispute Timeline',
  };

  const negCount = client.creditProfile?.negativeItems?.length || 0;
  const util = client.creditProfile?.currentUtilization || 0;
  const scores = [
    client.creditProfile?.currentScores?.equifax,
    client.creditProfile?.currentScores?.experian,
    client.creditProfile?.currentScores?.transunion,
  ].filter((n): n is number => typeof n === 'number' && n >= 300);
  const avgScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const estimatedUpsidePoints = Math.min(
    140,
    Math.max(avgScore ? Math.max(15, 760 - avgScore) : 0, negCount * 14 + (util > 30 ? 25 : 0))
  );

  const warnings: string[] = [];
  if (!hasLicense) {
    warnings.push("Upload your Driver's License or State ID so bureaus can verify your identity in Round 1.");
  }
  if (!hasPersonalAddress) {
    warnings.push('Add your current street address and ZIP in My Profile so bureau dispute letters mail accurately.');
  }
  if (hasCompany && !client.ein?.trim()) {
    warnings.push('Company / LLC enabled: add your 9-digit Federal EIN or upload your IRS CP-575 notice.');
  }

  return {
    percent,
    completedCount,
    totalCount,
    hasCompany,
    hasCreditReport,
    hasLicense,
    hasAiAudit,
    estimatedUpsidePoints,
    avgScore,
    steps,
    missingSteps,
    nextStep,
    warnings,
  };
}

export function buildClientPortalBundle(client: Client) {
  const settings = getSettings();
  const checklist = computeMissingDocumentChecklist(client);
  const readiness = buildPortalReadiness(client, checklist);
  const scoreHistory =
    client.creditProfile?.scoreHistory && client.creditProfile.scoreHistory.length > 0
      ? client.creditProfile.scoreHistory
      : [
          {
            date: client.createdAt.split('T')[0],
            equifax: client.creditProfile?.currentScores?.equifax ?? null,
            experian: client.creditProfile?.currentScores?.experian ?? null,
            transunion: client.creditProfile?.currentScores?.transunion ?? null,
            source: 'Initial Baseline',
          },
        ];

  const sanitizedDisputes = (client.disputes || [])
    .filter((d) => d.status !== 'DELETED')
    .map((d) => ({
      id: d.id,
      bureau: d.bureau,
      type: d.type,
      roundNumber: d.roundNumber || 1,
      status: d.status,
      approvalStatus: inferApprovalStatus(d),
      lifecycleStage: inferLifecycleStage(d),
      lifecycleHistory: (d.lifecycleHistory || []).map((e) => ({
        stage: e.stage,
        label: e.label,
        timestamp: e.timestamp,
        note: e.note,
      })),
      trackingNumber: d.trackingNumber,
      sentAt: d.sentAt,
      deadline: d.deadline,
    }));

  const safeDocuments = (client.documents || [])
    .filter((d) => !d.archived)
    .map((d) => ({
      id: d.id,
      fileName: d.fileName,
      category: d.category,
      bureauHint: d.bureauHint,
      uploadedAt: d.uploadedAt,
      reviewStatus: d.reviewStatus || 'NEEDS_REVIEW',
      summary: d.summary,
      appliedAreas: d.appliedAreas || [],
      isDuplicate: d.isDuplicate,
      conflicts: d.conflicts || [],
    }));

  const tbProfile = client.truebuildProfile || {
    dunsNumber: 'Pending D&B Generation',
    metrics: calculateTrueBuildMetrics([], []),
    tradelines: [],
    paymentRecords: [],
  };
  tbProfile.metrics = calculateTrueBuildMetrics(tbProfile.tradelines, tbProfile.paymentRecords);
  const appliedVendorIds = new Set(tbProfile.tradelines.map((t) => t.vendorId));
  const vendors = TRUEBUILD_DEFAULT_VENDORS.map((v) => ({
    ...v,
    applied: appliedVendorIds.has(v.id),
    locked: v.tier > tbProfile.metrics.unlockedTier,
  }));

  const education = buildPortalEducation(client);

  return {
    client: {
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      dateOfBirth: client.dateOfBirth || client.creditProfile?.personalInfoOnReport?.dateOfBirth || '',
      ssnLast4: client.ssnLast4 || client.creditProfile?.personalInfoOnReport?.ssnLast4 || '',
      email: client.email,
      phone: client.phone,
      address: client.address,
      city: client.city,
      state: client.state,
      zip: client.zip,
      companyName: client.companyName,
      businessType: client.businessType || '',
      bureauWaiver: client.bureauWaiver,
      serviceConnections: {
        dispatchMode: client.serviceConnections?.dispatchMode,
        monitoring: client.serviceConnections?.monitoring
          ? { provider: client.serviceConnections.monitoring.provider }
          : undefined,
        mailjet: client.serviceConnections?.mailjet
          ? {
              fromEmail: client.serviceConnections.mailjet.fromEmail,
              fromName: client.serviceConnections.mailjet.fromName,
              mode: client.serviceConnections.mailjet.mode,
              apiKeyConfigured: Boolean(client.serviceConnections.mailjet.apiKey),
            }
          : undefined,
        letterstream: client.serviceConnections?.letterstream
          ? {
              mode: client.serviceConnections.letterstream.mode,
              stripePaymentStatus: client.serviceConnections.letterstream.stripePaymentStatus,
              paidCredits: client.serviceConnections.letterstream.paidCredits,
              apiKeyConfigured: Boolean(client.serviceConnections.letterstream.apiKey),
            }
          : undefined,
      },
      hasCompany:
        client.hasCompany !== undefined
          ? client.hasCompany
          : Boolean(
              client.companyName?.trim() ||
                client.ein?.trim() ||
                client.businessType?.trim() ||
                client.businessProfile?.entityType
            ),
      einMasked: client.ein ? maskEin(client.ein) : 'Pending Upload',
      businessProfile: client.businessProfile || {},
      plan: client.plan,
      stage: client.stage,
      agreementSigned: client.stage !== 'NEW' || Boolean(client.signedAt),
      agreementSignedAt: client.signedAt || client.createdAt,
      currentScores: client.creditProfile?.currentScores || {},
      targetScore: client.creditProfile?.targetScore || 750,
      currentUtilization: client.creditProfile?.currentUtilization,
      totalDebt: client.creditProfile?.totalDebt,
      totalAvailableCredit: client.creditProfile?.totalAvailableCredit,
      oldestAccountAge: client.creditProfile?.oldestAccountAge,
      numberOfInquiries: client.creditProfile?.numberOfInquiries,
      personalInfoOnReport: client.creditProfile?.personalInfoOnReport,
      reportSummary: client.creditProfile?.reportSummary,
      bureauSources: client.creditProfile?.bureauSources || {},
      hasReportText: Boolean(client.creditProfile?.reportText && client.creditProfile.reportText.length >= 50),
      debtAccountsCount: client.creditProfile?.debtAccounts?.length || 0,
      debtAccounts: (client.creditProfile?.debtAccounts || []).map((acc) => ({
        id: acc.id,
        creditor: acc.creditor,
        accountNumber: acc.accountNumber,
        type: acc.type,
        balance: acc.balance,
        creditLimit: acc.creditLimit,
        highBalance: acc.highBalance,
        interestRate: acc.interestRate,
        minimumPayment: acc.minimumPayment,
        dateOpened: acc.dateOpened,
        status: acc.status,
        paymentStatus: acc.paymentStatus,
        bureau: acc.bureau,
      })),
      negativeItemsCount: client.creditProfile?.negativeItems?.length || 0,
      negativeItems: (client.creditProfile?.negativeItems || []).map((ni) => ({
        id: ni.id,
        type: ni.type,
        bureau: ni.bureau,
        creditor: ni.creditor,
        accountNumber: ni.accountNumber,
        balance: ni.balance,
        dateOpened: ni.dateOpened,
        dateOfFirstDelinquency: ni.dateOfFirstDelinquency,
        disputeStrategy: ni.disputeStrategy,
        notes: ni.notes,
        impactScore: ni.impactScore,
      })),
      fundability: evaluateClientFundability(client),
      scoreHistory,
      fieldSources: client.fieldSources || {},
    },
    agency: {
      companyName: settings.companyName || 'Sumthin3lse Global Solutions LLC',
      advisorName: settings.name || 'Advisor Team',
      email: settings.email || 'admin@sumthin3lse.com',
      phone: settings.phone || '',
    },
    truebuild: {
      profile: tbProfile,
      vendors,
    },
    disputes: sanitizedDisputes,
    documents: safeDocuments,
    checklist,
    readiness,
    messages: client.portalMessages || [],
    appointments: client.appointments || [],
    invoice: client.invoice || null,
    contractsAndDisclosures: {
      croaNotice:
        'Under the Credit Repair Organizations Act (CROA), no fee is collected until credit repair or funding acceleration services are fully rendered per your agreement.',
      fcraRightsNotice:
        'You have the right under 15 U.S.C. § 1681i to dispute inaccurate, incomplete, or unverifiable tradelines directly with Equifax, Experian, and TransUnion free of charge.',
      planLabel:
        client.plan === 'A'
          ? 'Plan A — Credit Restoration & Repair ($1,000)'
          : 'Plan B — Accelerated Funding Readiness ($1,500)',
      signed: client.stage !== 'NEW' || Boolean(client.signedAt),
      signedAt: client.signedAt || client.createdAt,
    },
    education,
  };
}

function buildPortalEducation(client: Client) {
  const tips: Array<{ id: string; title: string; impact: 'HIGH' | 'MEDIUM'; summary: string }> = [];
  const util = Number(client.creditProfile?.currentUtilization || 0);
  if (util > 9) {
    tips.push({
      id: 'edu-azeo',
      title: `Lower Revolving Utilization from ${util}% toward 1%–6% (AZEO)`,
      impact: 'HIGH',
      summary:
        'All Zero Except One (AZEO) reporting before statement closing dates drives rapid 15–40 point FICO score recovery without paying extra fees.',
    });
  }
  const inquiries = Number(client.creditProfile?.numberOfInquiries || 0);
  if (inquiries > 2) {
    tips.push({
      id: 'edu-inq',
      title: `Pause New Applications Until ${inquiries} Hard Inquiries Age Past 90 Days`,
      impact: 'MEDIUM',
      summary:
        'Lenders apply strict inquiry-velocity rules. Pairing secondary bureau freezes (LexisNexis/Innovis) with a 60-day application pause improves approval odds.',
    });
  }
  if ((client.creditProfile?.negativeItems?.length || 0) > 0) {
    tips.push({
      id: 'edu-fcra',
      title: 'Upload Any Bureau Reinvestigation Letters Sent to Your Residence',
      impact: 'HIGH',
      summary:
        'Credit bureaus mail paper reinvestigation results directly to you. Photograph and upload any bureau reply letters in this portal immediately.',
    });
  }
  tips.push({
    id: 'edu-biz',
    title: 'Build Tier 1 Net-30 Trade References & Early-Pay History',
    impact: 'MEDIUM',
    summary:
      'Open 3–5 Tier 1 Net-30 vendor accounts that report to D&B/Experian Business and pay invoices 10–15 days early to build an 80+ PAYDEX score.',
  });
  return tips;
}
