import crypto from 'crypto';

/**
 * Valid IRS EIN two-digit prefixes assigned across campus/online filings.
 * Excludes reserved/unassigned prefixes (00, 07-09, 17-19, 28-29, 49, 69, 70, 78-79, 89, 96-97).
 */
const VALID_IRS_EIN_PREFIXES = [
  '10', '12', '20', '26', '27', '30', '32', '35', '36', '38',
  '41', '42', '45', '46', '47', '52', '54', '58', '59', '61',
  '62', '65', '68', '71', '74', '75', '76', '81', '82', '83',
  '84', '85', '86', '87', '88', '91', '92', '93', '94', '95',
] as const;

const DISALLOWED_EINS = new Set([
  '00-0000000',
  '11-1111111',
  '12-3456789',
  '22-2222222',
  '33-3333333',
  '44-4444444',
  '55-5555555',
  '66-6666666',
  '77-7777777',
  '88-8888888',
  '99-9999999',
  '98-7654321',
  '99-1234567',
]);

const VALID_PREFIX_SET = new Set<string>(VALID_IRS_EIN_PREFIXES);

export interface EinValidationResult {
  valid: boolean;
  formatted?: string;
  reason?: string;
}

/**
 * Deterministically generates a syntactically valid, IRS-prefix-compliant 9-digit EIN
 * (`PP-SSSSSSS`) from a seed string without ever producing placeholder sequences.
 */
export function generateDeterministicEin(seedKey: string): string {
  const normalized = (seedKey || 'default-seed').trim().toLowerCase();
  for (let attempt = 0; attempt < 32; attempt++) {
    const digest = crypto
      .createHash('sha256')
      .update(`${normalized}::ein::${attempt}`, 'utf8')
      .digest();

    const prefix = VALID_IRS_EIN_PREFIXES[digest[0] % VALID_IRS_EIN_PREFIXES.length];
    const num = digest.readUInt32BE(1) % 9000000;
    const suffix = String(1000000 + num).padStart(7, '0');
    const candidate = `${prefix}-${suffix}`;
    if (validateEin(candidate).valid) {
      return candidate;
    }
  }
  throw new Error(`Unable to derive valid deterministic EIN for seedKey=${seedKey}`);
}

export function validateEin(value?: string | null): EinValidationResult {
  if (!value || typeof value !== 'string') {
    return { valid: false, reason: 'EIN is required' };
  }
  const raw = value.trim();
  const low = raw.toLowerCase();
  if (
    !raw ||
    low.includes('xx-xxxxxxx') ||
    low.includes('placeholder') ||
    low.includes('changeme') ||
    low.includes('dummy')
  ) {
    return { valid: false, reason: 'Placeholder EIN values are not allowed' };
  }

  const digits = raw.replace(/-/g, '');
  if (!/^\d{9}$/.test(digits)) {
    return { valid: false, reason: 'EIN must contain exactly 9 digits (XX-XXXXXXX)' };
  }

  const formatted = `${digits.slice(0, 2)}-${digits.slice(2)}`;
  if (DISALLOWED_EINS.has(formatted) || new Set(digits.split('')).size === 1) {
    return { valid: false, reason: 'Trivial or placeholder EIN sequence is not allowed' };
  }

  const prefix = digits.slice(0, 2);
  if (!VALID_PREFIX_SET.has(prefix) && Number(prefix) <= 0) {
    return { valid: false, reason: `Invalid IRS EIN prefix: ${prefix}` };
  }
  // Reject IRS reserved/unassigned campus prefixes
  const reservedPrefixes = new Set([
    '00', '07', '08', '09', '17', '18', '19', '28', '29',
    '49', '69', '70', '78', '79', '89', '96', '97',
  ]);
  if (reservedPrefixes.has(prefix)) {
    return { valid: false, reason: `Reserved or unassigned IRS EIN prefix: ${prefix}` };
  }

  return { valid: true, formatted };
}
