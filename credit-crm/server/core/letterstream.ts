import crypto from 'crypto';
import type { Client, DisputeLetter } from '../../shared/types/credit.js';
import { missingServiceMessage } from '../../shared/clientReadiness.js';
import { isGeneratedSeedEin } from '../../shared/einGenerator.js';
import { BUREAU_ADDRESSES } from './fcraEngine.js';
import { isPlaceholderValue } from './envConfig.js';

export interface LetterStreamSendParams {
  client: Client;
  letter: DisputeLetter;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  deliveryType?: 'CERTIFIED_ERR' | 'CERTIFIED_RR' | 'FIRST_CLASS';
  correlationId?: string;
}

export interface LetterStreamJobResult {
  success: boolean;
  simulated?: boolean;
  jobId: string;
  trackingNumber: string;
  status: 'QUEUED' | 'IN_PRODUCTION' | 'MAILED' | 'SIMULATED';
  cost: number;
  estimatedDeliveryDate: string;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  details: string;
  rawResponse?: any;
}

export function generateSimulatedTracking(correlationId: string): string {
  const hash = crypto.createHash('sha256').update(correlationId).digest('hex').slice(0, 10).toUpperCase();
  return `SIM-9407-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 10)}`;
}

/**
 * Validates consumer and bureau postal address formatting prior to LetterStream submission
 */
export function validatePostalAddress(addr: {
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!addr.name || addr.name.trim().length < 2) errors.push('Recipient name is required');
  if (!addr.address || addr.address.trim().length < 3) errors.push('Street address is required');
  if (!addr.city || addr.city.trim().length < 2) errors.push('City is required');
  if (!addr.state || addr.state.trim().length !== 2) errors.push('Two-letter state code is required (e.g. FL, GA)');
  if (!addr.zip || !/^\d{5}(-\d{4})?$/.test(addr.zip.trim())) errors.push('Valid 5-digit ZIP code is required');

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function prepareLetterStreamAddresses(client: Client, bureau: 'Equifax' | 'Experian' | 'TransUnion') {
  const bureauInfo = BUREAU_ADDRESSES[bureau];

  const returnAddress = {
    name: `${client.firstName || ''} ${client.lastName || ''}`.trim() || 'Consumer Disputant',
    address: client.address?.trim() || '',
    city: client.city?.trim() || '',
    state: client.state?.trim().toUpperCase().slice(0, 2) || '',
    zip: client.zip?.trim() || '',
  };
  const returnValid = validatePostalAddress(returnAddress);
  if (!returnValid.valid) {
    throw new Error(`Invalid consumer return address: ${returnValid.errors.join(', ')}`);
  }

  const recipientAddress = {
    name: bureauInfo.legalName,
    address: bureauInfo.poBox,
    city: bureauInfo.city,
    state: bureauInfo.state,
    zip: bureauInfo.zip,
  };
  const recipientValid = validatePostalAddress(recipientAddress);
  if (!recipientValid.valid) {
    throw new Error(`Invalid bureau mailing address: ${recipientValid.errors.join(', ')}`);
  }

  return { bureauInfo, returnAddress, recipientAddress };
}

export function resolveLetterStreamCredentials(client: Client): {
  apiKey: string;
  apiSecret?: string;
  source: 'CLIENT' | 'AGENCY_PAID';
} | null {
  const conn = client.serviceConnections?.letterstream;
  if (conn?.apiKey && conn.apiKey.trim().length > 5 && !isPlaceholderValue(conn.apiKey)) {
    return {
      apiKey: conn.apiKey.trim(),
      apiSecret: conn.apiSecret?.trim(),
      source: 'CLIENT',
    };
  }
  if (conn?.mode === 'AGENCY_PAID' && conn?.stripePaymentStatus === 'PAID') {
    const agencyKey = (process.env.AGENCY_LETTERSTREAM_API_KEY || '').trim();
    const agencySecret = (process.env.AGENCY_LETTERSTREAM_API_SECRET || '').trim();
    if (agencyKey && agencyKey.length > 5 && !isPlaceholderValue(agencyKey)) {
      return { apiKey: agencyKey, apiSecret: agencySecret || undefined, source: 'AGENCY_PAID' };
    }
  }
  return null;
}

export async function createLetterStreamStripeCheckout(params: {
  client: Client;
  letterCount: number;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ checkoutUrl: string; sessionId: string; unitPriceCents: number; totalCents: number }> {
  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!stripeKey || isPlaceholderValue(stripeKey)) {
    throw new Error('STRIPE_SECRET_KEY is not configured on the server. Connect client LetterStream API keys or configure Stripe on the server.');
  }
  const agencyKey = (process.env.AGENCY_LETTERSTREAM_API_KEY || '').trim();
  if (!agencyKey || isPlaceholderValue(agencyKey)) {
    throw new Error('AGENCY_LETTERSTREAM_API_KEY is not configured on the server for agency-managed mailing.');
  }

  const count = Math.max(1, Math.min(25, Math.round(params.letterCount || 1)));
  const unitPriceCents = Number(process.env.LETTERSTREAM_CERTIFIED_PRICE_CENTS) || 995;
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(unitPriceCents));
  form.set('line_items[0][price_data][product_data][name]', `Certified USPS Dispute Mailing (${count} letter${count === 1 ? '' : 's'})`);
  form.set('line_items[0][price_data][product_data][description]', 'Agency LetterStream certified mail fulfillment & USPS tracking');
  form.set('line_items[0][quantity]', String(count));
  if (params.client.email) form.set('customer_email', params.client.email);
  form.set('metadata[clientId]', params.client.id);
  form.set('metadata[service]', 'LETTERSTREAM_CERTIFIED_MAIL');
  form.set('metadata[letterCount]', String(count));

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json()) as any;
  if (!res.ok || !json?.url || !json?.id) {
    throw new Error(json?.error?.message || `Stripe Checkout failed (HTTP ${res.status})`);
  }
  return {
    checkoutUrl: json.url,
    sessionId: json.id,
    unitPriceCents,
    totalCents: unitPriceCents * count,
  };
}

export async function verifyLetterStreamStripeCheckout(sessionId: string): Promise<{
  paid: boolean;
  status: string;
  letterCount: number;
  clientId?: string;
}> {
  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!stripeKey || isPlaceholderValue(stripeKey)) {
    throw new Error('STRIPE_SECRET_KEY is not configured on the server.');
  }
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${stripeKey}` },
    signal: AbortSignal.timeout(12000),
  });
  const json = (await res.json()) as any;
  if (!res.ok) {
    throw new Error(json?.error?.message || `Stripe verification failed (HTTP ${res.status})`);
  }
  return {
    paid: json.payment_status === 'paid',
    status: String(json.payment_status || 'unpaid'),
    letterCount: Number(json.metadata?.letterCount || 1),
    clientId: json.metadata?.clientId,
  };
}

/**
 * Live LetterStream dispatch only (no silent simulated fallback).
 */
export async function sendLetterThroughLetterStream(
  params: LetterStreamSendParams
): Promise<LetterStreamJobResult> {
  const { client, letter, bureau, deliveryType = 'CERTIFIED_ERR' } = params;
  if (!client.seeded && client.ein && isGeneratedSeedEin(client.ein)) {
    throw new Error('Generated test/seed EIN cannot be present on a live client record during production correspondence dispatch.');
  }
  const { bureauInfo, returnAddress, recipientAddress } = prepareLetterStreamAddresses(client, bureau);

  const creds = resolveLetterStreamCredentials(client);
  if (!creds) {
    if (client.serviceConnections?.letterstream?.mode === 'AGENCY_PAID') {
      throw new Error(
        client.serviceConnections.letterstream.stripePaymentStatus === 'PAID'
          ? 'AGENCY_LETTERSTREAM_API_KEY is not configured on the server.'
          : 'Complete Stripe postage payment first before sending via agency LetterStream.'
      );
    }
    throw new Error(
      missingServiceMessage(client, 'LetterStream')
    );
  }

  const estDelivery = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const payload = {
    auth: {
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
    },
    job: {
      type: deliveryType === 'FIRST_CLASS' ? 'first_class' : 'certified_err',
      cover_page: false,
      color: false,
      double_sided: false,
    },
    recipient: {
      name: recipientAddress.name,
      address1: recipientAddress.address,
      city: recipientAddress.city,
      state: recipientAddress.state,
      zip: recipientAddress.zip,
    },
    return_address: {
      name: returnAddress.name,
      address1: returnAddress.address,
      city: returnAddress.city,
      state: returnAddress.state,
      zip: returnAddress.zip,
    },
    document: {
      title: `Dispute Letter - ${bureau} (${client.firstName} ${client.lastName})`,
      text_content: letter.content,
    },
  };

  const response = await fetch('https://api.letterstream.com/v1/jobs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${creds.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(
      `LetterStream API error (HTTP ${response.status})${errBody ? `: ${errBody.slice(0, 200)}` : ''}`
    );
  }

  const json = await response.json();
  return {
    success: true,
    simulated: false,
    jobId: json.job_id || `LS-${json.id || Date.now().toString().slice(-6)}`,
    trackingNumber: json.tracking_number || '',
    status: 'QUEUED',
    cost: json.total_cost || (deliveryType === 'FIRST_CLASS' ? 1.75 : 8.85),
    estimatedDeliveryDate: json.estimated_delivery || estDelivery,
    bureau,
    details: `LetterStream Live Certified Dispatch to ${bureauInfo.legalName}`,
    rawResponse: json,
  };
}

/**
 * Tests LetterStream API connectivity truthfully (no fake success on missing keys or failures).
 */
export async function testLetterStreamConnection(client?: Client): Promise<{
  success: boolean;
  message: string;
  accountStatus: string;
}> {
  const creds = client ? resolveLetterStreamCredentials(client) : null;
  if (!creds) {
    return {
      success: false,
      message: client ? missingServiceMessage(client, 'LetterStream') : 'LetterStream is connected per client. The client must sign up for LetterStream themselves and connect their own account on their client record.',
      accountStatus: 'UNCONFIGURED',
    };
  }

  try {
    const res = await fetch('https://api.letterstream.com/v1/account', {
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.ok) {
      return {
        success: true,
        message: 'Successfully connected to LetterStream Production API.',
        accountStatus: 'ACTIVE',
      };
    }
    return {
      success: false,
      message: `LetterStream rejected the configured credentials (HTTP ${res.status}). Check the API key in Settings.`,
      accountStatus: 'INVALID_CREDENTIALS',
    };
  } catch (e: any) {
    return {
      success: false,
      message: `LetterStream API unreachable: ${e?.message || 'network error'}`,
      accountStatus: 'ERROR',
    };
  }
}
