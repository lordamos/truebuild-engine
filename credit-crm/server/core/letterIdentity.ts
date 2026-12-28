import type { Client, CreditProfile, NegativeItem } from '../../shared/types/credit.js';

export function letterSsnLast4(client: Client, profile?: CreditProfile): string {
  const candidates = [client.ssnLast4, profile?.personalInfoOnReport?.ssnLast4];
  for (const candidate of candidates) {
    const digits = String(candidate || '').replace(/\D/g, '');
    if (/^\d{4}$/.test(digits.slice(-4)) && digits.length >= 4) return digits.slice(-4);
  }
  return 'XXXX';
}

export function letterDateOfBirth(client: Client, profile?: CreditProfile): string {
  const raw = String(client.dateOfBirth || profile?.personalInfoOnReport?.dateOfBirth || '').trim();
  if (!raw) return '[Enter Date of Birth]';
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[2].padStart(2, '0')}/${iso[3].padStart(2, '0')}/${iso[1]}`;
  const mdy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (mdy) return `${mdy[1].padStart(2, '0')}/${mdy[2].padStart(2, '0')}/${mdy[3]}`;
  return '[Enter Date of Birth]';
}

const GARBAGE_EXACT = new Set([
  'account details', 'amount', 'as of', 'balance', 'current', 'date opened', 'days',
  'jfma', 'jfmamjjasond', 'know your rights', 'last payment', 'opened',
  'original creditor', 'payment history', 'payment history guide', 'recent',
  'status', 'total', 'unknown', 'youve made',
]);

export function isGarbageCreditorName(raw?: string): boolean {
  const name = String(raw || '').trim();
  if (!name || name.length < 2 || name.length > 70) return true;
  const normalized = name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normalized || GARBAGE_EXACT.has(normalized)) return true;
  if (/^(account details|address\d*|amount|as of|balance|current|date opened|days|last payment|opened|original creditor|payment history|recent|status|youve made)\b/.test(normalized)) return true;
  if (/\b(payments? on time|of payments|know your rights|payment history|account details)\b/.test(normalized)) return true;
  if (/^\d+$/.test(normalized)) return true;
  if (normalized.split(' ').length > 8) return true;
  return false;
}

export function cleanNegativeItems(items: NegativeItem[] = []): NegativeItem[] {
  const seen = new Set<string>();
  const cleaned: NegativeItem[] = [];
  for (const item of items) {
    if (!item || isGarbageCreditorName(item.creditor)) continue;
    const creditor = item.creditor.trim().replace(/\s+/g, ' ');
    const accountTail = String(item.accountNumber || '').replace(/\D/g, '').slice(-4);
    const key = [
      String(item.bureau || '').toLowerCase(),
      creditor.toLowerCase().replace(/[^a-z0-9]+/g, ''),
      item.type,
      item.balance ?? '',
      accountTail,
      item.dateOpened || '',
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push({ ...item, creditor });
  }
  return cleaned;
}
