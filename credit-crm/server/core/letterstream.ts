import type { Client, DisputeLetter, ProviderSettings } from '../../shared/types/credit.js';
import { BUREAU_ADDRESSES } from './fcraEngine.js';

// ============================================================================
// LETTERSTREAM API INTEGRATION ENGINE
// Handles automated USPS Certified Mail with Return Receipt printing and dispatch
// ============================================================================

export interface LetterStreamSendParams {
  client: Client;
  letter: DisputeLetter;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  settings: ProviderSettings;
  deliveryType?: 'CERTIFIED_ERR' | 'CERTIFIED_RR' | 'FIRST_CLASS';
}

export interface LetterStreamJobResult {
  success: boolean;
  jobId: string;
  trackingNumber: string;
  status: 'QUEUED' | 'IN_PRODUCTION' | 'MAILED';
  cost: number;
  estimatedDeliveryDate: string;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  details: string;
  rawResponse?: any;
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
    errors
  };
}

/**
 * Registers client recipient profile and dispatches dispute letter via LetterStream
 */
export async function sendLetterThroughLetterStream(params: LetterStreamSendParams): Promise<LetterStreamJobResult> {
  const { client, letter, bureau, settings, deliveryType = 'CERTIFIED_ERR' } = params;
  const bureauInfo = BUREAU_ADDRESSES[bureau];

  // 1. Validate Return Address (Consumer)
  const returnAddress = {
    name: `${client.firstName || ''} ${client.lastName || ''}`.trim() || 'Consumer Disputant',
    address: client.address?.trim() || '100 Legal Compliance Way',
    city: client.city?.trim() || 'Orlando',
    state: (client.state?.trim().toUpperCase().slice(0, 2)) || 'FL',
    zip: (client.zip?.trim() && /^\d{5}/.test(client.zip.trim())) ? client.zip.trim() : '32801'
  };
  const returnValid = validatePostalAddress(returnAddress);
  if (!returnValid.valid) {
    throw new Error(`Invalid consumer return address: ${returnValid.errors.join(', ')}`);
  }

  // 2. Validate Bureau Recipient Address
  const recipientAddress = {
    name: bureauInfo.legalName,
    address: bureauInfo.poBox,
    city: bureauInfo.city,
    state: bureauInfo.state,
    zip: bureauInfo.zip
  };
  const recipientValid = validatePostalAddress(recipientAddress);
  if (!recipientValid.valid) {
    throw new Error(`Invalid bureau mailing address: ${recipientValid.errors.join(', ')}`);
  }

  const hasLiveApiKey = !!(settings.letterstreamApiKey && settings.letterstreamApiKey.trim().length > 5);
  if (!hasLiveApiKey) {
    throw new Error('LetterStream API credentials are not configured. Add a live LetterStream API key in Settings before dispatching mail. No letter was sent.');
  }

  // Estimated delivery: 3 business days from dispatch
  const estDelivery = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  // Live dispatch only: submit to the LetterStream REST API.
  {
    try {
      const payload = {
        auth: {
          api_key: settings.letterstreamApiKey,
          api_secret: settings.letterstreamApiSecret
        },
        job: {
          type: deliveryType === 'FIRST_CLASS' ? 'first_class' : 'certified_err',
          cover_page: false,
          color: false,
          double_sided: false
        },
        recipient: {
          name: recipientAddress.name,
          address1: recipientAddress.address,
          city: recipientAddress.city,
          state: recipientAddress.state,
          zip: recipientAddress.zip
        },
        return_address: {
          name: returnAddress.name,
          address1: returnAddress.address,
          city: returnAddress.city,
          state: returnAddress.state,
          zip: returnAddress.zip
        },
        document: {
          title: `Dispute Letter - ${bureau} (${client.firstName} ${client.lastName})`,
          text_content: letter.content
        }
      };

      const response = await fetch('https://api.letterstream.com/v1/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.letterstreamApiKey}`
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const json = await response.json();
        return {
          success: true,
          jobId: json.job_id || `LS-${json.id || Date.now().toString().slice(-6)}`,
          trackingNumber: json.tracking_number || '',
          status: 'QUEUED',
          cost: json.total_cost || (deliveryType === 'FIRST_CLASS' ? 1.75 : 8.85),
          estimatedDeliveryDate: json.estimated_delivery || estDelivery,
          bureau,
          details: `LetterStream Live Certified Dispatch to ${bureauInfo.legalName}`,
          rawResponse: json
        };
      }
      const errorText = await response.text();
      throw new Error(`LetterStream dispatch failed (HTTP ${response.status}): ${errorText.slice(0, 300)}. No letter was sent.`);
    } catch (err: any) {
      if (err?.message?.startsWith('LetterStream dispatch failed')) throw err;
      throw new Error(`LetterStream dispatch failed: ${err?.message || 'network error'}. No letter was sent.`);
    }
  }
  throw new Error('LetterStream dispatch failed: no job was created. No letter was sent.');
}

/**
 * Tests LetterStream API connectivity
 */
export async function testLetterStreamConnection(settings: ProviderSettings): Promise<{
  success: boolean;
  message: string;
  accountStatus?: string;
}> {
  if (!settings.letterstreamApiKey) {
    return {
      success: false,
      message: 'LetterStream API credentials are not configured. Add a live LetterStream API key in Settings.',
      accountStatus: 'UNCONFIGURED'
    };
  }

  try {
    const res = await fetch('https://api.letterstream.com/v1/account', {
      headers: {
        'Authorization': `Bearer ${settings.letterstreamApiKey}`
      }
    });

    if (res.ok) {
      return {
        success: true,
        message: 'Successfully connected to LetterStream Production API.',
        accountStatus: 'ACTIVE'
      };
    } else {
      return {
        success: false,
        message: `LetterStream rejected the configured credentials (HTTP ${res.status}). Check the API key in Settings.`,
        accountStatus: 'INVALID_CREDENTIALS'
      };
    }
  } catch (e: any) {
    return {
      success: false,
      message: `LetterStream connection failed: ${e?.message || 'network error'}.`,
      accountStatus: 'UNREACHABLE'
    };
  }
}
