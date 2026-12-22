import type { Client, CreditBureauTag } from './types/credit.js';
import { validateEin } from './einGenerator.js';

/**
 * Per-client service readiness. EIN, credit monitoring, Mailjet, and
 * LetterStream are each signed up for and connected by the client.
 * None of them is global agency configuration.
 */
export interface ClientReadiness {
  ein: boolean;
  monitoring: boolean;
  directReports: boolean;
  uploadedBureausCount: number;
  missingBureaus: CreditBureauTag[];
  bureauWaived: boolean;
  mailjet: boolean;
  letterstream: boolean;
  businessApplicable: boolean;
  missing: string[];
}

export function maskEin(ein?: string | null): string {
  const digits = (ein || '').replace(/\D/g, '');
  if (digits.length !== 9) return ein ? '***' : '';
  return `**-***${digits.slice(-4)}`;
}

function present(v?: string | null): boolean {
  return Boolean(v && v.trim().length > 5 && !/placeholder|changeme|xx-xxxxxxx/i.test(v));
}

export function getClientReadiness(client: Client): ClientReadiness {
  const c = client.serviceConnections || {};
  const scores = client.creditProfile?.currentScores || {};
  const bureauSources = client.creditProfile?.bureauSources || {};
  const creditDocs = (client.documents || []).filter(
    (d) => !d.archived && String(d.category || '').toUpperCase() === 'CREDIT_REPORT'
  );
  const eqOk = Boolean(scores.equifax || bureauSources.equifax || creditDocs.some((d) => d.bureauHint === 'Equifax'));
  const exOk = Boolean(scores.experian || bureauSources.experian || creditDocs.some((d) => d.bureauHint === 'Experian'));
  const tuOk = Boolean(scores.transunion || bureauSources.transunion || creditDocs.some((d) => d.bureauHint === 'TransUnion'));
  const missingBureaus: CreditBureauTag[] = [];
  if (!eqOk) missingBureaus.push('Equifax');
  if (!exOk) missingBureaus.push('Experian');
  if (!tuOk) missingBureaus.push('TransUnion');
  const bureausCovered = 3 - missingBureaus.length;

  const directReports =
    Boolean(client.creditProfile?.reportText && client.creditProfile.reportText.trim().length >= 50) ||
    creditDocs.length > 0 ||
    bureausCovered > 0;

  const hasCompanyFlag = (client as Client & { hasCompany?: boolean }).hasCompany;
  const businessApplicable =
    hasCompanyFlag !== undefined
      ? hasCompanyFlag
      : Boolean(client.companyName?.trim() || client.ein?.trim() || client.businessProfile?.entityType);

  const agencyMailjetAvailable = Boolean(
    c.mailjet?.mode === 'AGENCY_MANAGED' &&
      c.letterstream?.mode === 'AGENCY_PAID' &&
      c.letterstream?.stripePaymentStatus === 'PAID'
  );
  const agencyLetterStreamPaid = Boolean(
    c.letterstream?.mode === 'AGENCY_PAID' && c.letterstream?.stripePaymentStatus === 'PAID'
  );

  const readiness: ClientReadiness = {
    ein: validateEin(client.ein).valid,
    monitoring: Boolean(c.monitoring?.provider?.trim()),
    directReports,
    uploadedBureausCount: bureausCovered,
    missingBureaus,
    bureauWaived: Boolean(client.bureauWaiver?.waived),
    mailjet: Boolean(
      (present(c.mailjet?.apiKey) && present(c.mailjet?.secretKey) && c.mailjet?.fromEmail?.trim()) ||
        agencyMailjetAvailable
    ),
    letterstream: Boolean(present(c.letterstream?.apiKey) || agencyLetterStreamPaid),
    businessApplicable,
    missing: [],
  };
  if (businessApplicable && !readiness.ein) readiness.missing.push('EIN');
  if (missingBureaus.length > 0 && !readiness.bureauWaived && !readiness.monitoring) {
    readiness.missing.push(`Missing bureau report(s): ${missingBureaus.join(', ')}`);
  } else if (!readiness.monitoring && !readiness.directReports) {
    readiness.missing.push('3 credit reports (or monitoring)');
  }
  if (!readiness.mailjet) readiness.missing.push('Mailjet');
  if (!readiness.letterstream) readiness.missing.push('LetterStream');
  return readiness;
}

export function canAdvanceToDocsVerified(
  client: Client,
  options?: { waiveIncompleteBureaus?: boolean; waiverReason?: string }
): { allowed: boolean; missingBureaus: CreditBureauTag[]; reason?: string } {
  const r = getClientReadiness(client);
  if (r.missingBureaus.length === 0) {
    return { allowed: true, missingBureaus: [] };
  }
  const hasPriorWaiver = Boolean(client.bureauWaiver?.waived);
  const hasNewWaiver = Boolean(options?.waiveIncompleteBureaus && options?.waiverReason && options.waiverReason.trim().length >= 3);
  if (hasPriorWaiver || hasNewWaiver) {
    return { allowed: true, missingBureaus: r.missingBureaus };
  }
  return {
    allowed: false,
    missingBureaus: r.missingBureaus,
    reason: `Docs Verified blocked: missing ${r.missingBureaus.join(', ')} (${r.uploadedBureausCount}/3 bureaus covered). Upload all 3 bureau credit reports or confirm an explicit partial-bureau waiver.`,
  };
}

export function getClientPlanFeeSummary(client: Pick<Client, 'plan' | 'invoice'>) {
  const inv = client.invoice;
  const isPlanA = client.plan === 'A';
  const retainerAmount = inv?.retainerAmount ?? (isPlanA ? 250 : 0);
  const approvalFeeAmount = inv?.approvalFeeAmount ?? (isPlanA ? 1000 : 1500);
  const totalAgreementAmount = isPlanA ? retainerAmount + approvalFeeAmount : approvalFeeAmount;
  const retainerStatus = isPlanA ? (inv?.retainerStatus || (inv?.status === 'PAID' ? 'PAID' : 'PENDING')) : 'WAIVED';
  const approvalStatus = inv?.status || 'PENDING';
  return {
    totalAgreementAmount,
    retainerAmount,
    retainerStatus,
    approvalFeeAmount,
    approvalStatus,
    summaryLabel: isPlanA
      ? `$${totalAgreementAmount.toLocaleString()} Total ($${retainerAmount} Initial: ${retainerStatus} · $${approvalFeeAmount.toLocaleString()} Approval: ${approvalStatus})`
      : `$${approvalFeeAmount.toLocaleString()} Total ($0 Initial · $${approvalFeeAmount.toLocaleString()} Approval: ${approvalStatus})`,
  };
}

export function missingServiceMessage(client: Client, service: 'EIN' | 'monitoring' | 'Mailjet' | 'LetterStream'): string {
  const name = `${client.firstName || ''} ${client.lastName || ''}`.trim() || client.companyName || 'This client';
  if (service === 'EIN') {
    return `${name} has not entered their business EIN yet. The client must enter their own EIN on their client record before this action.`;
  }
  if (service === 'monitoring') {
    return `${name} has not uploaded their 3 credit reports or connected a monitoring account yet.`;
  }
  return `${name} has not connected their own ${service} account yet. The client must sign up for ${service} themselves and connect their own account on their client record before this action.`;
}
