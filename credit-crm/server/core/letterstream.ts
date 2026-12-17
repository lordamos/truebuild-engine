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
  const conn = client.serviceConnections?.letterstream;
  const { bureauInfo, returnAddress, recipientAddress } = prepareLetterStreamAddresses(client, bureau);

  const hasLiveApiKey = Boolean(
    conn?.apiKey &&
      conn?.apiKey.trim().length > 5 &&
      !isPlaceholderValue(conn?.apiKey)
  );
  if (!hasLiveApiKey) {
    throw new Error(
      missingServiceMessage(client, 'LetterStream')
    );
  }

  const estDelivery = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const payload = {
    auth: {
      api_key: conn?.apiKey,
      api_secret: conn?.apiSecret,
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
      Authorization: `Bearer ${conn?.apiKey}`,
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
  const conn = client?.serviceConnections?.letterstream;
  if (!conn?.apiKey || isPlaceholderValue(conn?.apiKey)) {
    return {
      success: false,
      message: client ? missingServiceMessage(client, 'LetterStream') : 'LetterStream is connected per client. The client must sign up for LetterStream themselves and connect their own account on their client record.',
      accountStatus: 'UNCONFIGURED',
    };
  }

  try {
    const res = await fetch('https://api.letterstream.com/v1/account', {
      headers: {
        Authorization: `Bearer ${conn?.apiKey}`,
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
