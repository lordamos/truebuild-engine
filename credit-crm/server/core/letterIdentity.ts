import type { Client, CreditProfile, DisputeLetter, NegativeItem } from '../../shared/types/credit.js';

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
  'account details', 'amount', 'as of', 'balance', 'closed', 'current', 'date opened', 'days',
  'jfma', 'jfmamjjasond', 'know your rights', 'last payment', 'no info', 'open', 'opened',
  'original creditor', 'payment history', 'payment history guide', 'recent',
  'status', 'total', 'unknown', 'youve made', 'worst', 'worst payment status',
  'names reported', 'addresses reported', 'employment info', 'accounts',
  'todaycreditcardsloansbanking', 'today credit cards loans banking',
  'potentially negative', 'account info', 'creditor information',
  'institution information', 'self reported accounts', 'off', 'on behalf of',
  'datebalance', 'date balance', 'interest type', 'payments begin',
]);

// Report field labels the PDF parser glues to their values with no space,
// e.g. "Last paymentNo Info", "OpenedMay 01, 2020", "Balance$0".
const FIELD_LABEL_PREFIXES = [
  'account details', 'account number', 'amount', 'as of', 'balance', 'current',
  'date opened', 'last payment', 'no info', 'opened', 'original creditor',
  'payment history', 'status', 'youve made',
];

export function isGarbageCreditorName(raw?: string): boolean {
  const name = String(raw || '').trim();
  if (!name || name.length < 2 || name.length > 70) return true;
  const normalized = name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normalized || GARBAGE_EXACT.has(normalized)) return true;
  // Label prefix with or without a word boundary: catches both
  // "Last payment ..." and concatenated "Last paymentNo Info" /
  // "OpenedMay 01, 2020" (normalized "openedmay 01 2020").
  const compact = normalized.replace(/ /g, '');
  for (const label of FIELD_LABEL_PREFIXES) {
    if (normalized === label || normalized.startsWith(`${label} `)) return true;
    if (compact.startsWith(label.replace(/ /g, ''))) return true;
  }
  if (/^(address\d*|days|recent)\b/.test(normalized)) return true;
  // Experian/Credit Karma header fragments glued to field values, e.g.
  // "due as of Dec 2026.", "AddressPO BOX 105082", "Dec 2026.", "off."
  if (/^(due as of|past due as of|on behalf of|record until|payments begin|phone number|responsibility|interest type|worst payment|current payment|amount past due|original creditor|datebalance|balance histories|payment history guide)\b/.test(normalized)) return true;
  if (/^address(po|\d)/.test(compact)) return true;
  if (compact.startsWith('datebalance')) return true;
  if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \d{4}$/.test(normalized)) return true;
  if (/^(off|on|as of|due|until|begin|guide)$/.test(normalized)) return true;
  if (/\b(payments? on time|of payments|know your rights|payment history|account details|no info)\b/.test(normalized)) return true;
  // Bare date / month-year fragments left over from a field value.
  if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \d{1,2} \d{4}$/.test(normalized)) return true;
  if (/^\d+$/.test(normalized)) return true;
  if (normalized.split(' ').length > 8) return true;
  return false;
}

const STATUS_ACCOUNT_VALUES = new Set([
  'open', 'closed', 'current', 'no info', 'unknown', 'n a', 'na', 'none', 'paid', 'charge off',
]);

// Parser sometimes shifts a status word into the account-number slot
// (Account # "Open", $0). A real $0 tradeline keeps a real account tail,
// so only drop the status-as-account shape when there is no balance either.
export function isGarbageNegativeItem(item: NegativeItem): boolean {
  if (!item || isGarbageCreditorName(item.creditor)) return true;
  const account = String(item.accountNumber || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (STATUS_ACCOUNT_VALUES.has(account) && !(Number(item.balance) > 0)) return true;
  return false;
}

export function cleanNegativeItems(items: NegativeItem[] = []): NegativeItem[] {
  const seen = new Set<string>();
  const cleaned: NegativeItem[] = [];
  for (const item of items) {
    if (isGarbageNegativeItem(item)) continue;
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

// Parser often tags a tradeline "All 3 Bureaus" (or leaves bureau blank)
// when the block has no explicit bureau marker. Such items belong in every
// bureau letter; a plain bureau.includes() check silently dropped all real
// creditors while bureau-tagged garbage lines survived.
export function itemMatchesBureau(item: NegativeItem, bureau: string): boolean {
  const raw = String(item.bureau || '').toLowerCase();
  if (!raw || raw.includes('all 3') || raw.includes('all three')) return true;
  return raw.includes(bureau.toLowerCase());
}

// Regeneration replaces stale drafts instead of appending/keeping them:
// only SENT letters are preserved as history.
export function replaceRegeneratedDrafts(existing: DisputeLetter[] = [], fresh: DisputeLetter[] = []): DisputeLetter[] {
  return [...existing.filter((l) => l.status === 'SENT'), ...fresh];
}

export function isGarbageDraftLetter(letter: DisputeLetter): boolean {
  if (letter.status === 'SENT') return false;
  if (letter.creditor && isGarbageCreditorName(letter.creditor)) return true;
  return /(?:DISPUTED ITEM \d+:|CREDITOR\/FURNISHER:)\s*(?:WORST|LAST\s*PAYMENT|OPENED(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)|RECENT|DAYS|KNOW YOUR RIGHTS|ACCOUNT DETAILS|CURRENT|AMOUNT|DUE AS OF|DATEBALANCE|ADDRESSPO|ON BEHALF OF|OFF\b|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4})/i.test(letter.content || '');
}

export function purgeGarbageDrafts(existing: DisputeLetter[] = []): DisputeLetter[] {
  return existing.filter((l) => !isGarbageDraftLetter(l));
}
