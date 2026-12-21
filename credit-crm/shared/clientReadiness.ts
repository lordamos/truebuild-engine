import type { Client } from './types/credit.js';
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
    (d) => String(d.category || '').toUpperCase() === 'CREDIT_REPORT'
  );
  const bureausCovered = [
    Boolean(scores.equifax || bureauSources.equifax || creditDocs.some((d) => d.bureauHint === 'Equifax')),
    Boolean(scores.experian || bureauSources.experian || creditDocs.some((d) => d.bureauHint === 'Experian')),
    Boolean(scores.transunion || bureauSources.transunion || creditDocs.some((d) => d.bureauHint === 'TransUnion')),
  ].filter(Boolean).length;

  const directReports =
    Boolean(client.creditProfile?.reportText && client.creditProfile.reportText.trim().length >= 50) ||
    creditDocs.length > 0 ||
    bureausCovered > 0;

  const hasCompanyFlag = (client as Client & { hasCompany?: boolean }).hasCompany;
  const businessApplicable =
    hasCompanyFlag !== undefined
      ? hasCompanyFlag
      : Boolean(client.companyName?.trim() || client.ein?.trim() || client.businessProfile?.entityType);

  const readiness: ClientReadiness = {
    ein: validateEin(client.ein).valid,
    monitoring: Boolean(c.monitoring?.provider?.trim()),
    directReports,
    uploadedBureausCount: bureausCovered,
    mailjet: Boolean(present(c.mailjet?.apiKey) && present(c.mailjet?.secretKey) && c.mailjet?.fromEmail?.trim()),
    letterstream: Boolean(present(c.letterstream?.apiKey)),
    businessApplicable,
    missing: [],
  };
  if (businessApplicable && !readiness.ein) readiness.missing.push('EIN');
  if (!readiness.monitoring && !readiness.directReports) {
    readiness.missing.push('3 credit reports (or monitoring)');
  }
  if (!readiness.mailjet) readiness.missing.push('Mailjet');
  if (!readiness.letterstream) readiness.missing.push('LetterStream');
  return readiness;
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
