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
  mailjet: boolean;
  letterstream: boolean;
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
  const readiness: ClientReadiness = {
    ein: validateEin(client.ein).valid,
    monitoring: Boolean(c.monitoring?.provider?.trim()),
    mailjet: Boolean(present(c.mailjet?.apiKey) && present(c.mailjet?.secretKey) && c.mailjet?.fromEmail?.trim()),
    letterstream: Boolean(present(c.letterstream?.apiKey)),
    missing: [],
  };
  if (!readiness.ein) readiness.missing.push('EIN');
  if (!readiness.monitoring) readiness.missing.push('credit monitoring');
  if (!readiness.mailjet) readiness.missing.push('Mailjet');
  if (!readiness.letterstream) readiness.missing.push('LetterStream');
  return readiness;
}

export function missingServiceMessage(client: Client, service: 'EIN' | 'monitoring' | 'Mailjet' | 'LetterStream'): string {
  const name = `${client.firstName || ''} ${client.lastName || ''}`.trim() || client.companyName || 'This client';
  if (service === 'EIN') {
    return `${name} has not entered their business EIN yet. The client must enter their own EIN on their client record before this action.`;
  }
  return `${name} has not connected their own ${service} account yet. The client must sign up for ${service} themselves and connect their own account on their client record before this action.`;
}
