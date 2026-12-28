// ============================================================
// CREDIT REPORT PARSER & PERSONAL CREDIT SYNCHRONIZER
// Extracts scores, personal info, all positive/debt tradelines,
// negative items, inquiries, balances, limits, APR, DOFD, and
// summary metrics from tri-bureau, IdentityIQ, SmartCredit,
// Experian, Equifax, TransUnion, AnnualCreditReport, PDF, HTML,
// CSV, and raw text credit reports.
// ============================================================
import { v4 as uuidv4 } from 'uuid';
import type {
  Client,
  CreditBureauTag,
  CreditProfile,
  CreditReportPersonalInfo,
  CreditReportSummaryMetrics,
  DebtAccount,
  NegativeItem,
  TrackedCreditAccount,
} from '../../shared/types/credit.js';
import { getOrInitFundingReadiness } from '../../shared/fundingReadiness.js';
import { cleanNegativeItems, isGarbageCreditorName } from './letterIdentity.js';

export interface ParsedReport {
  scores: {
    equifax?: number;
    experian?: number;
    transunion?: number;
  };
  negativeItems: NegativeItem[];
  debtAccounts: DebtAccount[];
  inquiries: NegativeItem[];
  totalAvailableCredit: number;
  totalDebt: number;
  currentUtilization: number;
  numberOfInquiries: number;
  oldestAccountAge: number;
  personalInfoOnReport?: CreditReportPersonalInfo;
  reportSummary?: CreditReportSummaryMetrics;
  bureauTag?: CreditBureauTag;
  raw: string;
  parseNotes: string[];
}

export interface SyncCreditProfileOptions {
  replaceCollections?: boolean;
  /** Bureaus whose stored items this sync replaces (re-upload/re-parse). */
  replaceBureaus?: string[];
  sourceLabel?: string;
  monitoringProvider?: string;
  fillIdentityFromReport?: boolean;
  bureauHint?: CreditBureauTag;
}

const KNOWN_BUREAU_NOISE = /^(equifax|experian|transunion|credit bureau|account summary|credit report|personal information|inquiries|hard inquiries|public records|revolving accounts|installment accounts|mortgage accounts|collections|negative items|customer statement|summary|total|balance|credit limit|status|opened|date opened|payment history|score|fico|vantagescore|identityiq|smartcredit|annualcreditreport|credit karma|myfreescorenow)$/i;

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function normalizeDateIso(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;

  const mdy = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
  if (mdy) {
    const year = mdy[3].length === 2 ? (Number(mdy[3]) > 50 ? `19${mdy[3]}` : `20${mdy[3]}`) : mdy[3];
    return `${year}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }

  const my = s.match(/\b(\d{1,2})[/-](\d{4})\b/);
  if (my) {
    return `${my[2]}-${my[1].padStart(2, '0')}-01`;
  }

  const wordDate = s.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (wordDate) {
    const mon = MONTH_MAP[wordDate[1].toLowerCase()];
    if (mon) return `${wordDate[3]}-${mon}-${wordDate[2].padStart(2, '0')}`;
  }

  const wordMonthYear = s.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{4})\b/i);
  if (wordMonthYear) {
    const mon = MONTH_MAP[wordMonthYear[1].toLowerCase()];
    if (mon) return `${wordMonthYear[2]}-${mon}-01`;
  }

  return undefined;
}

function monthsBetween(isoDate: string, now: Date = new Date()): number | null {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const months = (now.getFullYear() - parsed.getFullYear()) * 12 + (now.getMonth() - parsed.getMonth());
  return months >= 0 && months < 1200 ? months : null;
}

function parseMoney(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function extractMoneyAfterLabels(text: string, labels: string[]): number | undefined {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:${escaped})\\s*[:=]?\\s*\\$?([\\d,]+(?:\\.\\d{1,2})?)`, 'i');
    const m = text.match(re);
    if (m?.[1]) {
      const val = parseMoney(m[1]);
      if (val !== undefined) return val;
    }
  }
  return undefined;
}

function extractFieldAfterLabels(text: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|\\n|\\|)\\s*(?:${escaped})\\s*[:=]\\s*([^\\n|]{1,100})`, 'i');
    const m = text.match(re);
    const val = m?.[1]?.trim();
    if (val && !/^(-+|n\/a|none|unknown|--)$/i.test(val)) return val;
  }
  return undefined;
}

function sanitizeAccountNumber(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const tail = trimmed.match(/([X*#\d]{2,12}[\d]{2,6}|\*{2,}\d{2,6}|X{2,}\d{2,6}|#\s*\d{3,6})/i)?.[1] || trimmed;
  const digits = tail.replace(/\D/g, '');
  if (digits.length >= 4 && (/[X*#]/i.test(trimmed) || digits.length >= 6)) {
    return `****${digits.slice(-4)}`;
  }
  return tail.slice(0, 20);
}

function detectBureau(text: string): string {
  const hasEQ = /equifax|\beq\b/i.test(text);
  const hasEX = /experian|\bex\b/i.test(text);
  const hasTU = /transunion|\btu\b/i.test(text);
  const found: string[] = [];
  if (hasEQ) found.push('Equifax');
  if (hasEX) found.push('Experian');
  if (hasTU) found.push('TransUnion');
  if (found.length === 1) return found[0];
  if (found.length === 3) return 'All 3 Bureaus';
  if (found.length === 2) return found.join(' & ');
  return 'All 3 Bureaus';
}

function normalizeBureauName(raw: string): 'Equifax' | 'Experian' | 'TransUnion' | 'All 3 Bureaus' {
  const low = raw.toLowerCase();
  const hasEQ = low.includes('equifax') || /\beq\b/.test(low);
  const hasEX = low.includes('experian') || /\bex\b/.test(low);
  const hasTU = low.includes('transunion') || /\btu\b/.test(low);
  if (hasEQ && !hasEX && !hasTU) return 'Equifax';
  if (hasEX && !hasEQ && !hasTU) return 'Experian';
  if (hasTU && !hasEQ && !hasEX) return 'TransUnion';
  return 'All 3 Bureaus';
}

function classifyAccountType(text: string): DebtAccount['type'] {
  const low = text.toLowerCase();
  if (/mortgage|real\s*estate|home\s*loan|fha|va\s*loan|heloc/.test(low)) return 'MORTGAGE';
  if (/auto\s*(?:loan|finance)?|vehicle|toyota|honda|ford\s*credit|ally\s*auto|santander|capital\s*one\s*auto|car\s*loan/.test(low)) return 'AUTO';
  if (/student\s*loan|education\s*loan|navient|nelnet|mohela|aidvantage|fedloan|sallie\s*mae|edfinancial|great\s*lakes/.test(low)) return 'STUDENT';
  if (/medical|hospital|clinic|healthcare|ambulance|dental/.test(low)) return 'MEDICAL';
  if (/personal\s*loan|installment|credit[\s-]*builder|pledge\s*loan|self\s*(?:inc|financial)|credit\s*strong|sofi|upstart|prosper|lending\s*club|marcus|\bloan\b/.test(low)) {
    return 'PERSONAL_LOAN';
  }
  if (/credit\s*card|revolving|charge\s*card|line\s*of\s*credit|visa|mastercard|amex|american\s*express|discover|chase|citi(?:bank)?|capital\s*one|bank\s*of\s*america|wells\s*fargo|navy\s*federal|usaa|barclays|synchrony|apple\s*card|goldman/.test(low)) {
    return 'CREDIT_CARD';
  }
  return 'OTHER';
}

function extractScores(raw: string, bureauHint?: CreditBureauTag): ParsedReport['scores'] {
  const scores: ParsedReport['scores'] = {};

  const trySet = (bureau: 'equifax' | 'experian' | 'transunion', candidate?: number) => {
    if (candidate !== undefined && candidate >= 300 && candidate <= 850 && !scores[bureau]) {
      scores[bureau] = candidate;
    }
  };

  if (bureauHint) {
    const hintKey = bureauHint.toLowerCase() as 'equifax' | 'experian' | 'transunion';
    const explicitForHint = new RegExp(
      `\\b${bureauHint}(?:[ \\t]+(?:credit|fico|vantage(?:score)?|score|bureau|\\d)){0,4}[ \\t]*(?:[:=|\\-–][ \\t]*|[ \\t]+)(\\d{3})\\b`,
      'i'
    ).exec(raw);
    if (explicitForHint?.[1]) {
      trySet(hintKey, Number(explicitForHint[1]));
    }
  }

  // Pattern 1: Tri-bureau columnar header followed by 3 scores on same/next line(s)
  // e.g. "TransUnion | Experian | Equifax\n648 | 635 | 642"
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const eqIdx = line.search(/\bequifax\b/i);
    const exIdx = line.search(/\bexperian\b/i);
    const tuIdx = line.search(/\btrans\s*union\b/i);
    if (eqIdx >= 0 && exIdx >= 0 && tuIdx >= 0) {
      const ordered = [
        { b: 'equifax' as const, idx: eqIdx },
        { b: 'experian' as const, idx: exIdx },
        { b: 'transunion' as const, idx: tuIdx },
      ].sort((a, c) => a.idx - c.idx);

      for (let look = i; look <= Math.min(lines.length - 1, i + 4); look++) {
        const nums = [...lines[look].matchAll(/\b([3-8]\d{2})\b/g)].map((m) => Number(m[1]));
        const valid = nums.filter((n) => n >= 300 && n <= 850);
        if (valid.length === 3) {
          trySet(ordered[0].b, valid[0]);
          trySet(ordered[1].b, valid[1]);
          trySet(ordered[2].b, valid[2]);
          break;
        }
      }
    }
  }

  // Pattern 2: Same-line bureau label + optional score words ("Equifax Credit Score: 642", "Experian 642")
  // Strictly uses horizontal whitespace [ \t] so table header rows don't grab the first number from the row below.
  const scoreMatchers: Array<[keyof ParsedReport['scores'], RegExp[]]> = [
    [
      'equifax',
      [
        /\bequifax(?:[ \t]+(?:credit|fico|vantage(?:score)?|score|bureau|\d)){0,4}[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/i,
        /\bEQ[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/,
        /\b(\d{3})[ \t]{1,6}equifax\b/i,
      ],
    ],
    [
      'experian',
      [
        /\bexperian(?:[ \t]+(?:credit|fico|vantage(?:score)?|score|bureau|\d)){0,4}[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/i,
        /\bEX[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/,
        /\b(\d{3})[ \t]{1,6}experian\b/i,
      ],
    ],
    [
      'transunion',
      [
        /\btrans[ \t]*union(?:[ \t]+(?:credit|fico|vantage(?:score)?|score|bureau|\d)){0,4}[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/i,
        /\bTU[ \t]*(?:[:=|\-–][ \t]*|[ \t]+)(\d{3})\b/,
        /\b(\d{3})[ \t]{1,6}trans[ \t]*union\b/i,
      ],
    ],
  ];

  for (const [bureau, patterns] of scoreMatchers) {
    for (const pat of patterns) {
      const m = raw.match(pat);
      if (m?.[1]) {
        trySet(bureau, Number(m[1]));
      }
    }
  }

  // Pattern 3: Single-bureau vertical card ("Equifax\nCredit Score\n642") when line doesn't contain other bureaus
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i].trim();
    const mentionsEq = /\bequifax\b/i.test(cur);
    const mentionsEx = /\bexperian\b/i.test(cur);
    const mentionsTu = /\btrans\s*union\b/i.test(cur);
    const totalMentioned = Number(mentionsEq) + Number(mentionsEx) + Number(mentionsTu);
    if (totalMentioned !== 1) continue;

    const targetBureau: 'equifax' | 'experian' | 'transunion' = mentionsEq
      ? 'equifax'
      : mentionsEx
      ? 'experian'
      : 'transunion';
    if (scores[targetBureau]) continue;

    for (let look = i + 1; look <= Math.min(lines.length - 1, i + 2); look++) {
      const next = lines[look].trim();
      if (/^(?:Equifax|Experian|Trans\s*Union)\b/i.test(next)) break;
      const m = next.match(/^\b([3-8]\d{2})\b$/);
      if (m?.[1]) {
        trySet(targetBureau, Number(m[1]));
        break;
      }
    }
  }

  // Pattern 4: Standalone single-bureau report generic score ("FICO Score 8: 682", "Credit Score: 690", "Your Score: 675")
  if (bureauHint) {
    const hintKey = bureauHint.toLowerCase() as 'equifax' | 'experian' | 'transunion';
    if (!scores[hintKey]) {
      const genericPatterns = [
        /(?:fico(?:\s*(?:score|bankcard|auto))?(?:\s*\d+)?|vantage\s*score(?:\s*\d+)?|credit\s*score|your\s+(?:credit\s+)?score|current\s+score)\s*(?:is)?\s*[:=|\-–]?\s*([3-8]\d{2})\b/i,
        /^([3-8]\d{2})\s*(?:of\s*850|\/\s*850)\b/im,
      ];
      for (const pat of genericPatterns) {
        const m = raw.match(pat);
        if (m?.[1]) {
          trySet(hintKey, Number(m[1]));
          break;
        }
      }
    }
  }

  // Credit Karma header: "591\nCalculated using VantageScore 3.0\nProvided by Equifax"
  const ck = raw.match(/^\s*([3-8]\d{2})\s*\nCalculated using[^\n]*\nProvided by (Equifax|TransUnion|Experian)/im);
  if (ck?.[1] && ck[2]) {
    trySet(ck[2].toLowerCase() as 'equifax' | 'experian' | 'transunion', Number(ck[1]));
  }

  return scores;
}

export function normalizeStreetAddress(raw?: string | null): string {
  if (!raw) return '';
  let s = raw.trim().replace(/\s+/g, ' ');
  if (!s) return '';

  // Fix common OCR / column-wrapped street glitches such as "2055 WARRIOR SEAVE" -> "2055 WARRIOR AVE SE"
  s = s.replace(
    /\b([A-Za-z0-9]+)\s+(SE|SW|NE|NW)(AVE|AV|ST|STR|RD|DR|BLVD|LN|CT|WAY|PL|PKWY|CIR)\b\.?/gi,
    (_m, street, dir, suffix) => `${street} ${suffix} ${dir}`
  );
  s = s.replace(
    /\b(SE|SW|NE|NW)(AVE|AV|ST|STR|RD|DR|BLVD|LN|CT|WAY|PL|PKWY|CIR)\b\.?/gi,
    (_m, dir, suffix) => `${suffix} ${dir}`
  );
  s = s.replace(
    /\b(AVE|ST|RD|DR|BLVD|LN|CT|WAY|PL|PKWY|CIR)(SE|SW|NE|NW)\b/gi,
    (_m, suffix, dir) => `${suffix} ${dir}`
  );

  const upperTokens = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'PO', 'APT', 'STE', 'UNIT', 'US', 'SR', 'CR']);
  return s
    .split(' ')
    .map((tok, idx) => {
      const bare = tok.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (upperTokens.has(bare)) return bare;
      if (/^\d+[A-Z]*$/.test(bare)) return bare;
      if (/^[A-Za-z]/.test(tok) && (tok === tok.toUpperCase() || idx >= 0)) {
        const low = tok.toLowerCase();
        if (low === 'ave' || low === 'av') return 'Ave';
        if (low === 'blvd') return 'Blvd';
        if (low === 'pkwy') return 'Pkwy';
        if (low === 'st' || low === 'str') return 'St';
        if (low === 'rd') return 'Rd';
        if (low === 'dr') return 'Dr';
        if (low === 'ln') return 'Ln';
        if (low === 'ct') return 'Ct';
        if (low === 'cir') return 'Cir';
        if (tok === tok.toUpperCase()) {
          return low.charAt(0).toUpperCase() + low.slice(1);
        }
      }
      return tok;
    })
    .join(' ');
}

const VALID_US_STATES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC',
]);

export function validateCityStateZip(city?: string, state?: string, zip?: string): {
  city?: string;
  state?: string;
  zip?: string;
} {
  const cleanCity = city ? city.trim().replace(/\s+/g, ' ') : undefined;
  const cleanState = state ? state.trim().toUpperCase() : undefined;
  const cleanZip = zip ? zip.trim() : undefined;
  return {
    ...(cleanCity && /^[A-Za-z][A-Za-z .'-]{1,40}$/.test(cleanCity) && !/\b(score|bureau|report|credit|account|balance)\b/i.test(cleanCity)
      ? { city: cleanCity }
      : {}),
    ...(cleanState && VALID_US_STATES.has(cleanState) ? { state: cleanState } : {}),
    ...(cleanZip && /^\d{5}(-\d{4})?$/.test(cleanZip) ? { zip: cleanZip } : {}),
  };
}

export function arePersonNamesCompatible(a?: string, b?: string): boolean {
  const norm = (v?: string) =>
    String(v || '')
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  const ta = norm(a);
  const tb = norm(b);
  if (ta.length === 0 || tb.length === 0) return true;
  const setA = new Set(ta);
  const setB = new Set(tb);
  const firstMatches = ta[0] === tb[0] || setB.has(ta[0]);
  const lastMatches = ta[ta.length - 1] === tb[tb.length - 1] || setA.has(tb[tb.length - 1]);
  return firstMatches && lastMatches;
}

export function splitAndNormalizeUsAddress(raw: string): {
  street: string;
  city?: string;
  state?: string;
  zip?: string;
  formatted: string;
} {
  const cleaned = String(raw || '').trim();
  const fullMatch = cleaned.match(
    /^([^,\n]+),\s*([A-Za-z .'-]+?)[,\s]+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/
  );
  if (fullMatch) {
    const street = normalizeStreetAddress(fullMatch[1].trim());
    const csv = validateCityStateZip(
      fullMatch[2].trim(),
      fullMatch[3].toUpperCase(),
      fullMatch[4]
    );
    const tail = [csv.state, csv.zip].filter(Boolean).join(' ');
    const formatted = [street, csv.city, tail].filter(Boolean).join(', ');
    return { street, city: csv.city, state: csv.state, zip: csv.zip, formatted };
  }
  const streetOnly = normalizeStreetAddress(cleaned);
  return { street: streetOnly, formatted: streetOnly };
}

export function extractReportPersonalInfo(raw: string): CreditReportPersonalInfo | undefined {
  const info: CreditReportPersonalInfo = {};
  const variants = new Set<string>();

  const name = extractFieldAfterLabels(raw, [
    'Consumer Name',
    'Applicant Name',
    'Prepared For',
    'Report For',
    'Full Name',
    'Account Holder',
    'Name',
  ]);
  if (name && name.length >= 3 && !KNOWN_BUREAU_NOISE.test(name) && !/\d/.test(name)) {
    const pieces = name
      .split(/\s*(?:\/|\||;)\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 3 && !KNOWN_BUREAU_NOISE.test(s));
    if (pieces.length > 1) {
      info.fullName = pieces[0];
      for (const p of pieces) variants.add(p);
    } else {
      info.fullName = name;
      variants.add(name);
    }
  }

  for (const label of ['Also Known As', 'AKA', 'Name Variations', 'Previous Name', 'Former Name']) {
    const alt = extractFieldAfterLabels(raw, [label]);
    if (alt && !KNOWN_BUREAU_NOISE.test(alt) && !/\d/.test(alt)) {
      for (const piece of alt.split(/\s*[;|/]\s*/)) {
        const clean = piece.trim();
        if (clean.length >= 3 && clean.length <= 70) variants.add(clean);
      }
    }
  }
  if (variants.size > 1) {
    info.nameVariants = Array.from(variants);
  }

  const dobRaw = extractFieldAfterLabels(raw, ['Date of Birth', 'Birth Date', 'DOB']);
  if (dobRaw) {
    info.dateOfBirth = normalizeDateIso(dobRaw) || dobRaw;
    const yr = dobRaw.match(/\b(19\d{2}|20[0-2]\d)\b/)?.[1];
    if (yr) info.yearOfBirth = yr;
  } else {
    const yob = extractFieldAfterLabels(raw, ['Year of Birth', 'Birth Year']);
    if (yob && /\b(19\d{2}|20[0-2]\d)\b/.test(yob)) {
      info.yearOfBirth = yob.match(/\b(19\d{2}|20[0-2]\d)\b/)?.[1];
    }
  }

  // Extract SSN Last 4 safely without retaining raw 9-digit SSN
  const ssnMatch = raw.match(/(?:SSN|Social Security(?:\s*Number)?)[:\s#]*([X*x\d]{3}[-\s]?[X*x\d]{2}[-\s]?(\d{4}))/i);
  if (ssnMatch?.[2]) {
    info.ssnLast4 = ssnMatch[2];
  } else {
    const last4Match = raw.match(/(?:SSN\s*Last\s*4|Last\s*4\s*SSN)[:\s#]*(\d{4})/i);
    if (last4Match?.[1]) info.ssnLast4 = last4Match[1];
  }

  const curAddr = extractFieldAfterLabels(raw, [
    'Current Address',
    'Residential Address',
    'Home Address',
    'Mailing Address',
    'Address',
  ]);
  if (curAddr && !/P\.?\s*O\.?\s*Box\s*(?:740256|740241|4500|2000)/i.test(curAddr)) {
    info.currentAddress = splitAndNormalizeUsAddress(curAddr).formatted;
  }

  const prevAddr = extractFieldAfterLabels(raw, ['Previous Address', 'Former Address', 'Previous Addresses']);
  if (prevAddr) {
    info.previousAddresses = prevAddr
      .split(/\s*;\s*|\s*\|\s*/)
      .map((s) => splitAndNormalizeUsAddress(s).formatted)
      .filter((s) => s.length >= 5)
      .slice(0, 5);
  }

  const emp = extractFieldAfterLabels(raw, ['Current Employer', 'Employer', 'Employment', 'Occupation']);
  if (emp && emp.length >= 2) {
    info.employers = emp
      .split(/\s*;\s*|\s*\|\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 5);
  }

  const phone = extractFieldAfterLabels(raw, ['Phone', 'Telephone', 'Home Phone', 'Mobile']);
  if (phone && /\d{3}[-.\s)]*\d{3}[-.\s]*\d{4}/.test(phone)) {
    info.phone = phone;
  }

  return Object.keys(info).length > 0 ? info : undefined;
}

function cleanCreditorHeader(line: string): string | null {
  let s = line
    .replace(/^(?:Account|Creditor|Lender|Account Name|Furnisher|Collection Agency)\s*[:=]\s*/i, '')
    .trim();

  // Strip trailing status/balance metadata on the same line (e.g. "Capital One Auto Balance $12,300 Current")
  s = s.replace(/\s+(?:Balance|Current Balance|Credit Limit|Limit|Status|Date Opened|Opened|APR|Payment|In Collections|Charge.?Off|Past Due|Current|Open|Closed)\b.*$/i, '').trim();
  s = s.replace(/^[\-\*•\d.)\s]+/, '').replace(/[|:\-–]+$/, '').trim();

  if (!s || s.length < 2 || s.length > 65) return null;
  if (KNOWN_BUREAU_NOISE.test(s) || isGarbageCreditorName(s)) return null;
  if (/^\$?[\d,.\s/%-]+$/.test(s)) return null;
  return s;
}

const FIELD_LABEL_LINE_RE = /^(?:Last\s*payment|Payment\s*history|Account\s*details|Know\s*your\s*rights|Status|Account\s*Status|Payment\s*Status|Balance|Current\s*Balance|Past\s*Due|Amount\s*Owed|Credit\s*Limit|Limit|High\s*(?:Balance|Credit)|Original\s*Amount|Opened|Date\s*Opened|DOFD|Date\s*of\s*First\s*Delinquency|APR|Interest\s*Rate|Monthly\s*Payment|Min(?:imum)?\s*Payment|Bureau|Account\s*#|Acct\s*#|Account\s*Number|Notes|Type|Equifax|Experian|Trans\s*Union)\b/i;

function splitAccountBlocks(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const rawRough = normalized.split(/\n{2,}|\n[-=_]{3,}\n/);

  // Re-attach standalone creditor heading paragraphs (e.g. HTML <div>CREDITOR</div>\n\n<div>Status: ...</div>)
  // to the immediately following field-label paragraph.
  const roughBlocks: string[] = [];
  for (let idx = 0; idx < rawRough.length; idx++) {
    const cur = rawRough[idx].trim();
    if (!cur) continue;
    const curLines = cur.split('\n').map((l) => l.trim()).filter(Boolean);
    const nextTrimmed = (rawRough[idx + 1] || '').trim();
    const nextFirstLine = nextTrimmed.split('\n').map((l) => l.trim()).find(Boolean) || '';

    const isStandaloneHeading =
      curLines.length === 1 &&
      !KNOWN_BUREAU_NOISE.test(cur) && !isGarbageCreditorName(cur) &&
      !FIELD_LABEL_LINE_RE.test(cur) &&
      !/[:=$]/.test(cur) &&
      cur.length >= 3 &&
      cur.length <= 65 &&
      !/\b\d{3}\b/.test(cur);

    if (isStandaloneHeading && FIELD_LABEL_LINE_RE.test(nextFirstLine)) {
      roughBlocks.push(`${cur}\n${nextTrimmed}`);
      idx += 1;
    } else {
      roughBlocks.push(cur);
    }
  }

  const refined: string[] = [];

  for (const blk of roughBlocks) {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    let current: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const nextLine = lines[i + 1] || '';

      const isExplicitHeader = /^(?:Account(?:\s+Name)?|Creditor|Lender|Collection\s+Agency)\s*[:=]/i.test(line);
      const isReportHeaderScoreLine =
        KNOWN_BUREAU_NOISE.test(line) ||
        (/^(?:equifax|experian|trans\s*union)\b/i.test(line) && /\b\d{3}\b/.test(line) && !/balance|status|limit|opened/i.test(line));

      const looksLikeCreditorHeading =
        !isReportHeaderScoreLine && !isGarbageCreditorName(line) &&
        !FIELD_LABEL_LINE_RE.test(line) &&
        !/[:=$]/.test(line) &&
        line.length >= 3 &&
        line.length <= 60 &&
        /^[A-Za-z][A-Za-z0-9 &/'.,\-]+$/.test(line) &&
        FIELD_LABEL_LINE_RE.test(nextLine);

      if (isReportHeaderScoreLine && current.length > 0 && !current.some((l) => FIELD_LABEL_LINE_RE.test(l))) {
        current = [];
        continue;
      }

      if (current.length > 0 && (isExplicitHeader || looksLikeCreditorHeading)) {
        refined.push(current.join('\n'));
        current = [line];
      } else if (!isReportHeaderScoreLine || current.length > 0) {
        current.push(line);
      }
    }
    if (current.length > 0) refined.push(current.join('\n'));
  }

  return refined;
}

function detectNegativeCategory(blockText: string): {
  type: NegativeItem['type'];
  impactScore: NegativeItem['impactScore'];
  disputeStrategy: NegativeItem['disputeStrategy'];
} | null {
  const low = blockText.toLowerCase();
  if (/bankruptcy|chapter\s*7|chapter\s*13/.test(low)) {
    return { type: 'BANKRUPTCY', impactScore: 5, disputeStrategy: 'FORMAL_FCRA' };
  }
  if (/tax\s*lien|civil\s*judgment|public\s*record|judgment/.test(low)) {
    return { type: 'JUDGMENT', impactScore: 5, disputeStrategy: 'FORMAL_FCRA' };
  }
  if (/charge[\s-]*off|charged[\s-]*off|profit\s+and\s+loss|written\s*off|repossession|repossessed|foreclosure/.test(low)) {
    return { type: 'CHARGE_OFF', impactScore: 5, disputeStrategy: 'FORMAL_FCRA' };
  }
  if (/in\s+collections?|collection\s+account|placed\s+for\s+collection|portfolio\s+recovery|midland|lvnv|cavalry|jefferson\s+capital|enhanced\s+recovery|\bcollection\b/.test(low)) {
    return { type: 'COLLECTION', impactScore: 5, disputeStrategy: 'DEBT_VALIDATION' };
  }
  if (/(?:30|60|90|120|150)\s*(?:\+)?\s*days?\s*(?:late|past\s+due)|late\s*payment|past\s*due|delinquent/.test(low)) {
    const severe = /(?:90|120|150)\s*(?:\+)?\s*days|delinquent/.test(low);
    return {
      type: 'LATE_PAYMENT',
      impactScore: severe ? 4 : 3,
      disputeStrategy: 'GOODWILL',
    };
  }
  return null;
}

function parsePerBureauVariants(block: string): Array<{
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  balance?: number;
  creditLimit?: number;
  dateOpened?: string;
  dofd?: string;
  status?: string;
  accountNumber?: string;
}> {
  const variants: Array<{
    bureau: 'Equifax' | 'Experian' | 'TransUnion';
    balance?: number;
    creditLimit?: number;
    dateOpened?: string;
    dofd?: string;
    status?: string;
    accountNumber?: string;
  }> = [];

  const bureauDefs: Array<{ name: 'Equifax' | 'Experian' | 'TransUnion'; re: RegExp }> = [
    { name: 'Equifax', re: /^(?:Equifax|EQ)\s*[:|\-–]\s*(.+)$/im },
    { name: 'Experian', re: /^(?:Experian|EX)\s*[:|\-–]\s*(.+)$/im },
    { name: 'TransUnion', re: /^(?:Trans\s*Union|TU)\s*[:|\-–]\s*(.+)$/im },
  ];

  for (const def of bureauDefs) {
    const m = block.match(def.re);
    if (m?.[1]) {
      const seg = m[1];
      variants.push({
        bureau: def.name,
        balance: extractMoneyAfterLabels(seg, ['Balance', 'Bal', 'Past Due', 'Amount']) ??
          parseMoney(seg.match(/\$([\d,]+(?:\.\d{2})?)/)?.[1]),
        creditLimit: extractMoneyAfterLabels(seg, ['Credit Limit', 'Limit', 'High Balance', 'High Credit']),
        dateOpened: normalizeDateIso(extractFieldAfterLabels(seg, ['Opened', 'Date Opened'])),
        dofd: normalizeDateIso(extractFieldAfterLabels(seg, ['DOFD', 'First Delinquency', 'Delinquency'])),
        status: extractFieldAfterLabels(seg, ['Status', 'Payment Status']) || seg.split('|').find((p) => /collection|charge|late|open|closed|paid/i.test(p))?.trim(),
        accountNumber: sanitizeAccountNumber(extractFieldAfterLabels(seg, ['Account #', 'Acct #', 'Account Number'])),
      });
    }
  }

  return variants;
}

function parseInquiries(raw: string, bureauHint?: CreditBureauTag): NegativeItem[] {
  const inquiries: NegativeItem[] = [];
  const seen = new Set<string>();

  const pushInquiry = (creditor: string, bureauRaw?: string, dateRaw?: string, note?: string) => {
    const cleanName = cleanCreditorHeader(creditor) || creditor.trim();
    if (!cleanName || cleanName.length < 2 || KNOWN_BUREAU_NOISE.test(cleanName) || isGarbageCreditorName(cleanName)) return;
    if (/^(date|type|inquiry|hard inquiry|soft inquiry|permissible|creditor name)$/i.test(cleanName)) return;
    const normalizedDetected = normalizeBureauName(bureauRaw || 'All 3 Bureaus');
    const bureau = bureauHint && normalizedDetected === 'All 3 Bureaus' ? bureauHint : normalizedDetected;
    const dateOpened = normalizeDateIso(dateRaw);
    const key = `${cleanName.toLowerCase()}|${bureau.toLowerCase()}|${dateOpened || ''}`;
    if (seen.has(key)) return;
    seen.add(key);

    inquiries.push({
      id: uuidv4(),
      type: 'INQUIRY',
      bureau,
      creditor: cleanName,
      dateOpened,
      impactScore: 2,
      disputeStrategy: 'FORMAL_FCRA',
      notes: note || 'Hard inquiry extracted from credit report',
    });
  };

  // Strategy 1: Hard Inquiries section scanning
  const secMatch = raw.match(/(?:hard\s+inquiries|inquiries\s*\(?(?:past\s*24|last\s*24)?[^)\n]*\)?)\s*\n([\s\S]{10,2500}?)(?=\n\s*(?:public\s+records|consumer\s+statement|credit\s+score|summary|accounts|revolving|collections|personal\s+information)\b|$)/i);
  if (secMatch?.[1]) {
    const secLines = secMatch[1].split('\n').map((l) => l.trim()).filter(Boolean);
    for (const line of secLines) {
      if (/^(creditor|organization|company|subscriber)\b.*\b(date|bureau)\b/i.test(line)) continue;
      if (/^soft\s+inquir/i.test(line)) continue;

      // Pattern A: "02/14/2025 | CHASE CARD SERVICES | Experian" or "DATE CREDITOR BUREAU"
      const dateFirst = line.match(/^(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\s*[|\-–,]?\s*([A-Za-z0-9 &/'.,\-]+?)(?:\s*[|\-(,]\s*(Equifax|Experian|TransUnion|EQ|EX|TU)\b.*)?$/i);
      if (dateFirst) {
        pushInquiry(dateFirst[2], dateFirst[3] || detectBureau(line), dateFirst[1]);
        continue;
      }

      // Pattern B: "CHASE CARD SERVICES | 02/14/2025 | Experian" or "CHASE - 02/14/2025 (TransUnion)"
      const credFirst = line.match(/^([A-Za-z][A-Za-z0-9 &/'.,\-]{2,55}?)\s*[|\-–(]\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})[^A-Za-z]*(Equifax|Experian|TransUnion|EQ|EX|TU)?/i);
      if (credFirst) {
        pushInquiry(credFirst[1], credFirst[3] || detectBureau(line), credFirst[2]);
        continue;
      }

      // Pattern C: "Inquiry: Capital One Date: 01/12/2025 Bureau: Equifax"
      const labeled = line.match(/^(?:Inquiry\s*[:=]\s*)?([A-Za-z][A-Za-z0-9 &/'.,\-]{2,55}?)(?:\s+Date[:\s]+(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}))?(?:\s+Bureau[:\s]+(Equifax|Experian|TransUnion))?$/i);
      if (labeled && (/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line) || /equifax|experian|transunion/i.test(line))) {
        pushInquiry(labeled[1], labeled[3] || detectBureau(line), labeled[2]);
      }
    }
  }

  // Strategy 2: Inline inquiry lines anywhere in the report
  for (const line of raw.split('\n')) {
    if (!/\binquir(?:y|ies)\b/i.test(line) || /soft\s+inquir|total\s+inquir|number\s+of\s+inquir|inquiries\s*\(/i.test(line)) {
      continue;
    }
    const m = line.match(/(?:hard\s+)?inquiry[:\s\-–]+([A-Za-z0-9 &/'.,\-]{2,55}?)(?=\s+(?:on|date|bureau|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|equifax|experian|transunion)|$)/i);
    if (m?.[1]) {
      const dateM = line.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/);
      pushInquiry(m[1], detectBureau(line), dateM?.[1]);
    }
  }

  // Strategy 3: Credit Karma "CREDITOR\nInquiry: Aug. 12, 2025"
  const ckLines = raw.split('\n').map((l) => l.trim());
  for (let i = 1; i < ckLines.length; i++) {
    const m = ckLines[i].match(/^Inquiry:\s*(.+)$/i);
    if (m && ckLines[i - 1] && !/hard inquiries/i.test(ckLines[i - 1])) {
      pushInquiry(ckLines[i - 1], bureauHint || detectBureau(raw.slice(0, 2000)), m[1]);
    }
  }

  return inquiries;
}

// ------------------------------------------------------------
// Dedicated layout parsers. Generic block splitting mangles two
// common PDF text layouts:
//  * Credit Karma printouts (Equifax/TransUnion): creditor line,
//    "Reported: ...", then concatenated labels ("OpenedAug. 14,
//    2025", "Worst Payment StatusCharge-off"). Generic splitting
//    promoted "Worst" to a creditor and lost every real creditor.
//  * Experian native reports: heading, optional "Potentially
//    Negative", "Account Info", concatenated "Account NameX" /
//    "StatusCollection account. $1,090 past\ndue as of Dec 2026."
//    Generic splitting promoted status fragments to creditors.
// ------------------------------------------------------------

interface DedicatedParse {
  negativeItems: NegativeItem[];
  debtAccounts: DebtAccount[];
  dateOpenedCandidates: string[];
}

function moneyAfterLabelLine(lines: string[], label: string): number | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.toLowerCase() === label.toLowerCase()) {
      const next = lines[i + 1] || '';
      const m = next.match(/\$([\d,]+(?:\.\d{1,2})?)/);
      if (m) return parseMoney(m[1]);
      if (/^no info|-$/i.test(next.trim())) return undefined;
    }
    const glued = line.match(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\$([\\d,]+(?:\\.\\d{1,2})?)`, 'i'));
    if (glued) return parseMoney(glued[1]);
  }
  return undefined;
}

function fieldAfterGluedLabel(lines: string[], label: string): string | undefined {
  for (const line of lines) {
    const m = line.match(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?\\s*(.+)$`, 'i'));
    if (m?.[1] && !/^no info$/i.test(m[1].trim())) return m[1].trim();
  }
  return undefined;
}

function negativeFromStatus(statusText: string, isCollection: boolean): {
  type: NegativeItem['type'];
  impactScore: NegativeItem['impactScore'];
  disputeStrategy: NegativeItem['disputeStrategy'];
} | null {
  const low = statusText.toLowerCase();
  if (/bankruptcy|chapter\s*7|chapter\s*13/.test(low)) return { type: 'BANKRUPTCY', impactScore: 5, disputeStrategy: 'FORMAL_FCRA' };
  if (isCollection || /collection account|in collections|placed for collection/.test(low)) {
    return { type: 'COLLECTION', impactScore: 5, disputeStrategy: 'DEBT_VALIDATION' };
  }
  if (/charge[\s-]*off|charged[\s-]*off|written\s*off|repossession|repossessed|foreclosure|profit and loss/.test(low)) {
    return { type: 'CHARGE_OFF', impactScore: 5, disputeStrategy: 'FORMAL_FCRA' };
  }
  if (/(?:30|60|90|120|150)(?:\s*-\s*\d+)?\s*days?\s*(?:late|past due)|past due|delinquent/.test(low)) {
    return { type: 'LATE_PAYMENT', impactScore: 4, disputeStrategy: 'FORMAL_FCRA' };
  }
  return null;
}

const CK_CATEGORIES = /^(AUTO LOANS|CREDIT CARDS|OTHER LOANS|STUDENT LOANS|RENT AND UTILITIES|OTHER ACCOUNTS|Collections|Hard Inquiries|Public Records)$/i;

function parseCreditKarmaReport(raw: string, bureau: string): DedicatedParse | null {
  if (!/creditkarma\.com|Your Credit Health \| Credit Karma/i.test(raw)) return null;
  const lines = raw.split('\n').map((l) => l.trim());
  const starts: Array<{ creditor: string; lineIdx: number; category: string }> = [];
  let category = '';
  for (let i = 0; i < lines.length; i++) {
    if (CK_CATEGORIES.test(lines[i])) category = lines[i];
    if (/^Reported:\s/i.test(lines[i]) && i > 0) {
      const creditor = lines[i - 1].replace(/\/$/, '').trim();
      if (creditor && !CK_CATEGORIES.test(creditor) && !isGarbageCreditorName(creditor)) {
        starts.push({ creditor, lineIdx: i - 1, category });
      }
    }
  }
  if (starts.length < 3) return null;

  const negativeItems: NegativeItem[] = [];
  const debtAccounts: DebtAccount[] = [];
  const dateOpenedCandidates: string[] = [];

  for (let s = 0; s < starts.length; s++) {
    const start = starts[s];
    const end = s + 1 < starts.length ? starts[s + 1].lineIdx : lines.length;
    const blockLines = lines.slice(start.lineIdx, end).filter(Boolean);
    const block = blockLines.join('\n');
    // Stop fields at Creditor Information so address/phone never leak in.
    const infoIdx = blockLines.findIndex((l) => /^Creditor Information$/i.test(l));
    const fieldLines = infoIdx >= 0 ? blockLines.slice(0, infoIdx) : blockLines;

    const balance = moneyAfterLabelLine(fieldLines, 'Balance') ?? 0;
    const creditLimit = moneyAfterLabelLine(fieldLines, 'Credit limit');
    const highBalance = moneyAfterLabelLine(fieldLines, 'Highest Balance');
    const openedRaw = fieldAfterGluedLabel(fieldLines, 'Opened');
    const dateOpened = normalizeDateIso(openedRaw);
    if (dateOpened) dateOpenedCandidates.push(dateOpened);
    const currentStatus = fieldAfterGluedLabel(fieldLines, 'Current Payment Status') || '';
    const accountStatus = fieldAfterGluedLabel(fieldLines, 'Account status') || '';
    const remarks = fieldAfterGluedLabel(fieldLines, 'Remarks') || '';
    const typeRaw = fieldAfterGluedLabel(fieldLines, 'Type') || '';
    const originalCreditor = fieldAfterGluedLabel(fieldLines, 'Original Creditor Name');
    const isCollection = /^collections$/i.test(start.category) || /collection account/i.test(block) ||
      /left to pay on this collection/i.test(block);
    const statusText = [currentStatus, accountStatus, remarks].join(' ');
    const neg = negativeFromStatus(statusText, isCollection);
    const accountType = classifyAccountType(`${start.category} ${typeRaw} ${start.creditor}`);

    if (neg) {
      negativeItems.push({
        id: uuidv4(),
        type: neg.type,
        bureau,
        creditor: start.creditor,
        balance,
        dateOpened,
        impactScore: neg.impactScore,
        disputeStrategy: neg.disputeStrategy,
        notes: [currentStatus || accountStatus, originalCreditor ? `Original creditor: ${originalCreditor}` : '']
          .filter(Boolean).join(' · ') || 'Extracted from credit report',
      });
    }
    if (!isCollection) {
      debtAccounts.push({
        id: uuidv4(),
        creditor: start.creditor,
        balance,
        interestRate: accountType === 'CREDIT_CARD' ? 21.99 : accountType === 'AUTO' ? 6.9 : accountType === 'STUDENT' ? 5.5 : 10.99,
        minimumPayment: balance > 0 ? Math.max(25, Math.round(balance * 0.025)) : 0,
        creditLimit: creditLimit ?? highBalance,
        highBalance,
        dateOpened,
        status: accountStatus || currentStatus || 'Open',
        paymentStatus: neg ? currentStatus || 'Derogatory' : 'Current',
        bureau,
        type: accountType,
      });
    }
  }
  return { negativeItems, debtAccounts, dateOpenedCandidates };
}

function parseExperianNativeReport(raw: string): DedicatedParse | null {
  if (!/Account Info\nAccount Name/i.test(raw) || !/Potentially Negative|On Record Until/i.test(raw)) return null;
  const lines = raw.split('\n').map((l) => l.trim());
  const starts: Array<{ creditor: string; lineIdx: number; potentiallyNegative: boolean }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^Account Info$/i.test(lines[i])) continue;
    // Heading sits 1-2 lines above (optional "Potentially Negative" between).
    let j = i - 1;
    let potentiallyNegative = false;
    // Skip icon glyphs / blank lines between heading and "Account Info".
    while (j >= 0 && (!lines[j] || !/[A-Za-z0-9]/.test(lines[j]))) j -= 1;
    if (j >= 0 && /^Potentially Negative$/i.test(lines[j])) {
      potentiallyNegative = true;
      j -= 1;
      while (j >= 0 && (!lines[j] || !/[A-Za-z0-9]/.test(lines[j]))) j -= 1;
    }
    const creditor = (lines[j] || '').trim();
    if (creditor && !isGarbageCreditorName(creditor) && !KNOWN_BUREAU_NOISE.test(creditor)) {
      starts.push({ creditor, lineIdx: j, potentiallyNegative });
    }
  }
  if (starts.length < 3) return null;

  const negativeItems: NegativeItem[] = [];
  const debtAccounts: DebtAccount[] = [];
  const dateOpenedCandidates: string[] = [];

  for (let s = 0; s < starts.length; s++) {
    const start = starts[s];
    const end = s + 1 < starts.length ? starts[s + 1].lineIdx : lines.length;
    const blockLines = lines.slice(start.lineIdx, end).filter(Boolean);
    const block = blockLines.join('\n');
    // Account Info fields only: cut at Payment History / Balance Histories.
    const cutIdx = blockLines.findIndex((l) => /^(Payment History|Balance Histories|Historical Info|Contact Info)$/i.test(l));
    const fieldLines = cutIdx >= 0 ? blockLines.slice(0, cutIdx) : blockLines;

    const accountNumber = sanitizeAccountNumber(fieldAfterGluedLabel(fieldLines, 'Account Number'));
    const accountTypeRaw = fieldAfterGluedLabel(fieldLines, 'Account Type') || '';
    const dateOpened = normalizeDateIso(fieldAfterGluedLabel(fieldLines, 'Date Opened'));
    if (dateOpened) dateOpenedCandidates.push(dateOpened);
    // Status may wrap: "StatusCollection account. $1,090 past" / "due as of Dec 2026."
    let status = fieldAfterGluedLabel(fieldLines, 'Status') || '';
    const statusIdx = fieldLines.findIndex((l) => /^Status/i.test(l) && !/^Status Updated/i.test(l));
    if (statusIdx >= 0 && fieldLines[statusIdx + 1] && /^(due as of|as of)/i.test(fieldLines[statusIdx + 1])) {
      status = `${status} ${fieldLines[statusIdx + 1]}`;
    }
    const balance = moneyAfterLabelLine(fieldLines, 'Balance') ?? 0;
    const creditLimit = moneyAfterLabelLine(fieldLines, 'Credit Limit');
    const highBalance = moneyAfterLabelLine(fieldLines, 'Highest Balance') ??
      moneyAfterLabelLine(fieldLines, 'Original Balance');
    const originalCreditor = fieldAfterGluedLabel(blockLines, 'Original Creditor');
    const isCollection = /collection|debt buyer/i.test(accountTypeRaw) || /collection account/i.test(status);
    const neg = negativeFromStatus(status, isCollection) ||
      (start.potentiallyNegative && !/never late|paid, closed/i.test(status)
        ? { type: 'LATE_PAYMENT' as const, impactScore: 4 as const, disputeStrategy: 'FORMAL_FCRA' as const }
        : null);
    const accountType = classifyAccountType(`${accountTypeRaw} ${start.creditor}`);

    if (neg) {
      negativeItems.push({
        id: uuidv4(),
        type: neg.type,
        bureau: 'Experian',
        creditor: start.creditor,
        accountNumber,
        balance,
        dateOpened,
        impactScore: neg.impactScore,
        disputeStrategy: neg.disputeStrategy,
        notes: [status, originalCreditor ? `Original creditor: ${originalCreditor}` : '']
          .filter(Boolean).join(' · ') || 'Extracted from Experian report',
      });
    }
    if (!isCollection) {
      debtAccounts.push({
        id: uuidv4(),
        creditor: start.creditor,
        accountNumber,
        balance,
        interestRate: accountType === 'CREDIT_CARD' ? 21.99 : accountType === 'AUTO' ? 6.9 : accountType === 'STUDENT' ? 5.5 : 10.99,
        minimumPayment: balance > 0 ? Math.max(25, Math.round(balance * 0.025)) : 0,
        creditLimit: creditLimit ?? highBalance,
        highBalance,
        dateOpened,
        status: status || 'Open',
        paymentStatus: neg ? status || 'Derogatory' : 'Current',
        bureau: 'Experian',
        type: accountType,
      });
    }
    void block;
  }
  return { negativeItems, debtAccounts, dateOpenedCandidates };
}


/**
 * Full deterministic credit report parser.
 */
export function parseReport(rawText: string, options: { bureauHint?: CreditBureauTag } = {}): ParsedReport {
  const raw = rawText.trim();
  const parseNotes: string[] = [];
  const bureauHint = options.bureauHint;

  const scores = extractScores(raw, bureauHint);
  const personalInfoOnReport = extractReportPersonalInfo(raw);

  if (bureauHint) parseNotes.push(`Single-bureau report target: ${bureauHint}`);
  if (scores.equifax) parseNotes.push(`Equifax score detected: ${scores.equifax}`);
  if (scores.experian) parseNotes.push(`Experian score detected: ${scores.experian}`);
  if (scores.transunion) parseNotes.push(`TransUnion score detected: ${scores.transunion}`);
  if (personalInfoOnReport?.fullName || personalInfoOnReport?.currentAddress) {
    parseNotes.push(
      `Personal info detected: ${[personalInfoOnReport.fullName, personalInfoOnReport.currentAddress].filter(Boolean).join(' · ')}`
    );
  }

  const negativeItems: NegativeItem[] = [];
  const debtAccounts: DebtAccount[] = [];
  const negSeen = new Set<string>();
  const debtSeen = new Set<string>();

  const addNeg = (item: NegativeItem) => {
    const key = `${item.type}:${item.creditor.toLowerCase()}:${item.bureau.toLowerCase()}:${item.accountNumber || ''}:${item.balance ?? ''}:${item.dateOpened || ''}`;
    if (negSeen.has(key)) return;
    negSeen.add(key);
    negativeItems.push(item);
  };

  const addDebt = (acct: DebtAccount) => {
    const key = `${acct.creditor.toLowerCase()}:${acct.accountNumber || acct.type}:${acct.balance}:${acct.dateOpened || ''}:${(acct.bureau || '').toLowerCase()}`;
    if (debtSeen.has(key)) return;
    debtSeen.add(key);
    debtAccounts.push(acct);
  };

  const dedicated =
    parseExperianNativeReport(raw) ||
    parseCreditKarmaReport(raw, bureauHint || normalizeBureauName(detectBureau(raw.slice(0, 3000))));
  const blocks = dedicated ? [] : splitAccountBlocks(raw);
  const dateOpenedCandidates: string[] = dedicated ? [...dedicated.dateOpenedCandidates] : [];
  if (dedicated) {
    parseNotes.push('Dedicated layout parser used (Credit Karma / Experian native)');
    for (const item of dedicated.negativeItems) addNeg(item);
    for (const acct of dedicated.debtAccounts) addDebt(acct);
  }

  for (const block of blocks) {
    // Skip personal info / score header / inquiry section blocks from account parsing
    if (/^(?:hard\s+inquiries|inquiries\b|personal\s+information|credit\s+score\s+summary|bureau\s+scores)/i.test(block.trim())) {
      continue;
    }

    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const explicitCreditor = extractFieldAfterLabels(block, [
      'Creditor',
      'Creditor Name',
      'Account Name',
      'Account',
      'Lender',
      'Furnisher',
      'Collection Agency',
      'Institution',
    ]);

    const firstLineCreditor = cleanCreditorHeader(lines[0] || '');
    const creditor = explicitCreditor ? (cleanCreditorHeader(explicitCreditor) || explicitCreditor) : firstLineCreditor;
    if (!creditor || KNOWN_BUREAU_NOISE.test(creditor) || isGarbageCreditorName(creditor)) continue;

    // Require at least one account/credit signal inside the block so prose/headers aren't misread as accounts
    const hasAccountSignal =
      /(?:balance|credit\s*limit|limit|high\s*(?:balance|credit)|status|opened|date\s*opened|apr|interest\s*rate|monthly\s*payment|min(?:imum)?\s*payment|charge[\s-]*off|collection|past\s*due|days?\s*late|bankruptcy|repossession|judgment|credit\s*card|auto\s*loan|student\s*loan|mortgage|personal\s*loan|installment|pays\s+as\s+agreed|current|open|closed|dofd|account\s*#)/i.test(block);
    if (!hasAccountSignal) continue;

    const bureauVariants = parsePerBureauVariants(block);
    const negSignal = detectNegativeCategory(block);

    const commonBalance =
      extractMoneyAfterLabels(block, ['Balance', 'Current Balance', 'Amount Owed', 'Unpaid Balance', 'Past Due']) ??
      parseMoney(block.match(/\$([\d,]+(?:\.\d{1,2})?)/)?.[1]) ??
      0;
    const commonLimit = extractMoneyAfterLabels(block, ['Credit Limit', 'Limit', 'Credit Line']);
    const commonHighBal = extractMoneyAfterLabels(block, ['High Balance', 'High Credit', 'Original Amount']);
    const commonApr = extractMoneyAfterLabels(block, ['APR', 'Interest Rate']) ?? 0;
    const commonMinPay = extractMoneyAfterLabels(block, ['Monthly Payment', 'Scheduled Payment', 'Min Payment', 'Minimum Payment']) ?? 0;
    const commonOpened = normalizeDateIso(extractFieldAfterLabels(block, ['Date Opened', 'Opened']));
    const commonDofd = normalizeDateIso(extractFieldAfterLabels(block, ['Date of First Delinquency', 'DOFD', 'First Delinquency']));
    const commonAcctNum = sanitizeAccountNumber(extractFieldAfterLabels(block, ['Account Number', 'Account #', 'Acct #']));
    const commonStatus = extractFieldAfterLabels(block, ['Account Status', 'Status', 'Payment Status']) ||
      (negSignal ? negSignal.type.replace(/_/g, ' ') : /\bclosed\b/i.test(block) ? 'Closed' : /\bpaid\b/i.test(block) ? 'Paid' : /\bopen|current|pays as agreed\b/i.test(block) ? 'Open / Current' : undefined);
    const commonPaymentStatus = extractFieldAfterLabels(block, ['Payment Status', 'Pay Status']);

    if (commonOpened) dateOpenedCandidates.push(commonOpened);

    const accountType = classifyAccountType(block);

    // 1. Add Negative Item(s) if block contains derogatory / late reporting
    if (negSignal) {
      if (bureauVariants.length >= 2) {
        for (const bv of bureauVariants) {
          if (bv.dateOpened) dateOpenedCandidates.push(bv.dateOpened);
          addNeg({
            id: uuidv4(),
            type: negSignal.type,
            bureau: bv.bureau,
            creditor,
            accountNumber: bv.accountNumber || commonAcctNum,
            balance: bv.balance ?? commonBalance,
            dateOpened: bv.dateOpened || commonOpened,
            dateOfFirstDelinquency: bv.dofd || commonDofd,
            impactScore: negSignal.impactScore,
            disputeStrategy: negSignal.disputeStrategy,
            notes: bv.status || commonStatus || `Extracted from ${bv.bureau} report`,
          });
        }
      } else {
        const detectedB = detectBureau(block);
        addNeg({
          id: uuidv4(),
          type: negSignal.type,
          bureau: bureauHint && detectedB === 'All 3 Bureaus' ? bureauHint : detectedB,
          creditor,
          accountNumber: commonAcctNum,
          balance: commonBalance,
          dateOpened: commonOpened,
          dateOfFirstDelinquency: commonDofd,
          impactScore: negSignal.impactScore,
          disputeStrategy: negSignal.disputeStrategy,
          notes: commonStatus || 'Extracted from credit report',
        });
      }
    }

    // 2. Add to debtAccounts for ALL non-collection/non-public-record tradelines (including $0-balance open cards & late-pay active cards)
    const isPureDerogOrPublicRecord =
      negSignal &&
      (negSignal.type === 'COLLECTION' ||
        negSignal.type === 'CHARGE_OFF' ||
        negSignal.type === 'BANKRUPTCY' ||
        negSignal.type === 'JUDGMENT');

    const looksLikeActiveOrPositiveTradeline =
      !isPureDerogOrPublicRecord &&
      (accountType !== 'OTHER' ||
        commonLimit !== undefined ||
        commonHighBal !== undefined ||
        commonMinPay > 0 ||
        commonApr > 0 ||
        /\b(?:balance|credit\s*limit|open|current|closed|paid)\b/i.test(block));

    if (looksLikeActiveOrPositiveTradeline) {
      const detectedDebtB = detectBureau(block);
      addDebt({
        id: uuidv4(),
        creditor,
        accountNumber: commonAcctNum,
        balance: commonBalance,
        interestRate: commonApr || (accountType === 'CREDIT_CARD' ? 21.99 : accountType === 'AUTO' ? 6.9 : accountType === 'STUDENT' ? 5.5 : 10.99),
        minimumPayment: commonMinPay || Math.max(commonBalance > 0 ? 25 : 0, Math.round(commonBalance * 0.025)),
        creditLimit: commonLimit ?? commonHighBal,
        highBalance: commonHighBal,
        dateOpened: commonOpened,
        status: commonStatus || 'Open',
        paymentStatus: commonPaymentStatus || (negSignal ? 'Late' : 'Current'),
        bureau: bureauHint && detectedDebtB === 'All 3 Bureaus' ? bureauHint : detectedDebtB,
        type: accountType,
      });
    }
  }

  // Fallback global date opened scan if blocks had inline dates
  for (const m of raw.matchAll(/(?:date\s*opened|opened)[:\s]+(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}[/-]\d{4}|\d{4}-\d{2}-\d{2})/gi)) {
    const iso = normalizeDateIso(m[1]);
    if (iso) dateOpenedCandidates.push(iso);
  }

  const inquiries = cleanNegativeItems(parseInquiries(raw, bureauHint));
  const cleanedNegs = cleanNegativeItems(negativeItems);
  negativeItems.splice(0, negativeItems.length, ...cleanedNegs);
  const cleanedDebts = debtAccounts.filter((d) => !isGarbageCreditorName(d.creditor));
  debtAccounts.splice(0, debtAccounts.length, ...cleanedDebts);

  // Explicit report summary numbers (if printed in summary section)
  const explicitTotalLimit = extractMoneyAfterLabels(raw, [
    'Total Credit Limit',
    'Total Available Credit',
    'Revolving Limit',
    'Total Revolving Limit',
  ]);
  const explicitTotalBalance = extractMoneyAfterLabels(raw, [
    'Total Balance',
    'Total Debt',
    'Total Balances',
  ]);
  const explicitUtil = extractMoneyAfterLabels(raw, [
    'Credit Card Utilization',
    'Revolving Utilization',
    'Utilization',
  ]);
  const explicitInquiriesCount = extractMoneyAfterLabels(raw, [
    'Number of Inquiries',
    'Total Inquiries',
    'Hard Inquiries',
    'Inquiries (24 months)',
  ]);
  const explicitOpenAccounts = extractMoneyAfterLabels(raw, ['Open Accounts', 'Total Open Accounts']);
  const explicitClosedAccounts = extractMoneyAfterLabels(raw, ['Closed Accounts', 'Total Closed Accounts']);
  const explicitDelinquentCount = extractMoneyAfterLabels(raw, ['Delinquent Accounts', 'Derogatory Accounts', 'Negative Accounts']);
  const explicitPublicRecordsCount = extractMoneyAfterLabels(raw, ['Public Records']);

  const creditCards = debtAccounts.filter((d) => d.type === 'CREDIT_CARD');
  const summedLimits = creditCards.reduce((s, d) => s + (d.creditLimit ?? 0), 0);
  const summedCardBalance = creditCards.reduce((s, d) => s + d.balance, 0);
  const summedDebtAccounts = debtAccounts.reduce((s, d) => s + d.balance, 0);
  const debtKeys = new Set(debtAccounts.map((d) => `${d.creditor.toLowerCase()}|${d.balance}`));
  const summedDerogDebt = negativeItems
    .filter((n) => (n.type === 'COLLECTION' || n.type === 'CHARGE_OFF') &&
      !debtKeys.has(`${n.creditor.toLowerCase()}|${n.balance ?? 0}`))
    .reduce((s, n) => s + (n.balance ?? 0), 0);

  const totalAvailableCredit = summedLimits > 0 ? summedLimits : explicitTotalLimit ?? 0;
  const totalDebt =
    summedDebtAccounts > 0
      ? summedDebtAccounts + summedDerogDebt
      : summedDerogDebt > 0
      ? summedDerogDebt
      : explicitTotalBalance ?? 0;

  let currentUtilization = 0;
  if (summedLimits > 0) {
    currentUtilization = Math.round((summedCardBalance / summedLimits) * 100);
  } else if (explicitTotalLimit && explicitTotalLimit > 0 && explicitTotalBalance !== undefined) {
    currentUtilization = Math.round((explicitTotalBalance / explicitTotalLimit) * 100);
  } else if (explicitUtil !== undefined && explicitUtil <= 100) {
    currentUtilization = Math.round(explicitUtil);
  }

  let oldestAccountAge = 0;
  const now = new Date();
  for (const iso of dateOpenedCandidates) {
    const m = monthsBetween(iso, now);
    if (m !== null && m > oldestAccountAge) oldestAccountAge = m;
  }
  if (oldestAccountAge === 0) {
    const yrsMo = raw.match(/(?:oldest\s*account|age\s*of\s*oldest|credit\s*history\s*length)[:\s]+(\d+)\s*yr?s?\s*(?:,?\s*(\d+)\s*mo?s?)?/i);
    if (yrsMo) {
      oldestAccountAge = Number(yrsMo[1]) * 12 + Number(yrsMo[2] || 0);
    }
  }

  const numberOfInquiries =
    inquiries.length > 0
      ? inquiries.length
      : explicitInquiriesCount !== undefined
      ? Math.round(explicitInquiriesCount)
      : 0;

  const openAccountsCount =
    explicitOpenAccounts !== undefined
      ? Math.round(explicitOpenAccounts)
      : debtAccounts.filter((d) => !/closed/i.test(d.status || '')).length;
  const closedAccountsCount =
    explicitClosedAccounts !== undefined
      ? Math.round(explicitClosedAccounts)
      : debtAccounts.filter((d) => /closed/i.test(d.status || '')).length;
  const positiveAccountsCount = debtAccounts.filter((d) => !/late|delinquent|past due/i.test(d.paymentStatus || '')).length;
  const delinquentAccountsCount =
    explicitDelinquentCount !== undefined
      ? Math.round(explicitDelinquentCount)
      : negativeItems.filter((n) => n.type !== 'INQUIRY').length;
  const publicRecordsCount =
    explicitPublicRecordsCount !== undefined
      ? Math.round(explicitPublicRecordsCount)
      : negativeItems.filter((n) => n.type === 'BANKRUPTCY' || n.type === 'JUDGMENT').length;

  const monthlyPaymentsTotal = debtAccounts.reduce((s, d) => s + (d.minimumPayment || 0), 0);

  const reportSummary: CreditReportSummaryMetrics = {
    openAccountsCount,
    closedAccountsCount,
    positiveAccountsCount,
    delinquentAccountsCount,
    publicRecordsCount,
    totalBalances: totalDebt,
    totalCreditLimits: totalAvailableCredit,
    monthlyPaymentsTotal,
    lastParsedAt: new Date().toISOString(),
  };

  parseNotes.push(`Found ${negativeItems.length} derogatory item(s)`);
  parseNotes.push(`Found ${debtAccounts.length} positive/debt account(s) (limit $${totalAvailableCredit.toLocaleString()}, utilization ${currentUtilization}%)`);
  parseNotes.push(`Found ${numberOfInquiries} hard inquiry/inquiries`);
  if (oldestAccountAge > 0) {
    parseNotes.push(`Oldest account age: ${Math.floor(oldestAccountAge / 12)}y ${oldestAccountAge % 12}m`);
  }

  return {
    scores,
    negativeItems,
    debtAccounts,
    inquiries,
    totalAvailableCredit,
    totalDebt,
    currentUtilization,
    numberOfInquiries,
    oldestAccountAge,
    personalInfoOnReport,
    reportSummary,
    bureauTag: bureauHint,
    raw,
    parseNotes,
  };
}

/**
 * Recomputes portfolio rollups on a client's CreditProfile without losing parsed values
 * when explicit items exist or only summary numbers were present.
 */
export function recomputeCreditProfileMetrics(client: Client): void {
  const cp = client.creditProfile;
  if (!cp) return;

  const cards = (cp.debtAccounts || []).filter((d) => d.type === 'CREDIT_CARD');
  const summedLimits = cards.reduce((s, d) => s + (d.creditLimit ?? 0), 0);
  const summedCardBalance = cards.reduce((s, d) => s + (d.balance || 0), 0);
  const summedDebt = (cp.debtAccounts || []).reduce((s, d) => s + (d.balance || 0), 0);
  const representedDebt = new Set((cp.debtAccounts || []).map((d) => `${d.creditor.toLowerCase()}|${d.balance || 0}`));
  const summedDerog = (cp.negativeItems || [])
    .filter((n) => (n.type === 'COLLECTION' || n.type === 'CHARGE_OFF') &&
      !representedDebt.has(`${n.creditor.toLowerCase()}|${n.balance ?? 0}`))
    .reduce((s, n) => s + (n.balance ?? 0), 0);

  if ((cp.debtAccounts || []).length > 0) {
    cp.totalAvailableCredit = summedLimits;
    cp.currentUtilization = summedLimits > 0 ? Math.round((summedCardBalance / summedLimits) * 100) : 0;
    cp.totalDebt = summedDebt + summedDerog;
  } else if (summedDerog > 0) {
    cp.totalDebt = summedDerog;
  }

  const inquiryItems = (cp.negativeItems || []).filter((n) => n.type === 'INQUIRY');
  if (inquiryItems.length > 0) {
    cp.numberOfInquiries = inquiryItems.length;
  }

  let oldestMonths = cp.oldestAccountAge ?? 0;
  const now = new Date();
  for (const d of cp.debtAccounts || []) {
    const m = d.dateOpened ? monthsBetween(normalizeDateIso(d.dateOpened) || d.dateOpened, now) : null;
    if (m !== null && m > oldestMonths) oldestMonths = m;
  }
  for (const n of cp.negativeItems || []) {
    const m = n.dateOpened ? monthsBetween(normalizeDateIso(n.dateOpened) || n.dateOpened, now) : null;
    if (m !== null && m > oldestMonths) oldestMonths = m;
  }
  if (oldestMonths > 0) {
    cp.oldestAccountAge = oldestMonths;
  }

  cp.reportSummary = {
    ...(cp.reportSummary || {}),
    openAccountsCount:
      cp.debtAccounts.length > 0
        ? cp.debtAccounts.filter((d) => !/closed/i.test(d.status || '')).length
        : cp.reportSummary?.openAccountsCount,
    closedAccountsCount:
      cp.debtAccounts.length > 0
        ? cp.debtAccounts.filter((d) => /closed/i.test(d.status || '')).length
        : cp.reportSummary?.closedAccountsCount,
    positiveAccountsCount:
      cp.debtAccounts.length > 0
        ? cp.debtAccounts.filter((d) => !/late|delinquent|past due/i.test(d.paymentStatus || '')).length
        : cp.reportSummary?.positiveAccountsCount,
    delinquentAccountsCount: (cp.negativeItems || []).filter((n) => n.type !== 'INQUIRY').length,
    publicRecordsCount: (cp.negativeItems || []).filter((n) => n.type === 'BANKRUPTCY' || n.type === 'JUDGMENT').length,
    totalBalances: cp.totalDebt ?? cp.reportSummary?.totalBalances ?? 0,
    totalCreditLimits: cp.totalAvailableCredit ?? cp.reportSummary?.totalCreditLimits ?? 0,
    monthlyPaymentsTotal: (cp.debtAccounts || []).reduce((s, d) => s + (d.minimumPayment || 0), 0),
    lastParsedAt: new Date().toISOString(),
  };
}

/**
 * Syncs client.creditProfile.debtAccounts into client.fundingReadiness.trackedAccounts
 * cleanly without duplicating accounts or overwriting manually managed bank relationships.
 */
export function syncDebtAccountsToFundingReadiness(client: Client): void {
  const debts = client.creditProfile?.debtAccounts || [];
  if (debts.length === 0) return;

  const readiness = getOrInitFundingReadiness(client);
  const existing = [...readiness.trackedAccounts];
  const fallbackDate = client.createdAt ? client.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10);

  for (const acc of debts) {
    if (acc.type === 'MEDICAL') continue;
    const mappedType: TrackedCreditAccount['accountType'] =
      acc.type === 'CREDIT_CARD' ? 'revolving' : 'installment';

    const matchIdx = existing.findIndex(
      (t) => t.id === acc.id || t.accountName.trim().toLowerCase() === acc.creditor.trim().toLowerCase()
    );
    const closed = /closed|paid off/i.test(acc.status || '');
    const openedDate = (acc.dateOpened && normalizeDateIso(acc.dateOpened)) || fallbackDate;

    if (matchIdx >= 0) {
      const prev = existing[matchIdx];
      existing[matchIdx] = {
        ...prev,
        balance: Number.isFinite(acc.balance) ? acc.balance : prev.balance,
        creditLimit: acc.creditLimit !== undefined && acc.creditLimit > 0 ? acc.creditLimit : prev.creditLimit,
        openedDate: prev.openedDate || openedDate,
        status: closed ? 'closed' : prev.status || 'open',
      };
    } else {
      existing.push({
        id: acc.id,
        accountName: acc.creditor,
        accountType: mappedType,
        isBusinessAccount: false,
        isAuthorizedUser: false,
        openedDate,
        balance: Number(acc.balance) || 0,
        creditLimit: Number(acc.creditLimit) || Number(acc.highBalance) || 0,
        status: closed ? 'closed' : 'open',
      });
    }
  }

  client.fundingReadiness = {
    ...readiness,
    trackedAccounts: existing,
  };
}

/**
 * Shared credit-report-to-client synchronizer used across document upload auto-fill,
 * portal submit-report, and staff parse-and-run endpoints.
 */
export function syncParsedCreditIntoClient(
  client: Client,
  incoming: {
    scores?: { equifax?: number; experian?: number; transunion?: number };
    negativeItems?: NegativeItem[];
    inquiries?: NegativeItem[];
    debtAccounts?: DebtAccount[];
    reportText?: string;
    totalAvailableCredit?: number;
    totalDebt?: number;
    currentUtilization?: number;
    numberOfInquiries?: number;
    oldestAccountAge?: number;
    personalInfoOnReport?: CreditReportPersonalInfo;
    reportSummary?: CreditReportSummaryMetrics;
    bureauSources?: CreditProfile['bureauSources'];
  },
  options: SyncCreditProfileOptions = {}
): string[] {
  const updatedFields: string[] = [];
  const cp = client.creditProfile;

  if (incoming.scores) {
    const mergedScores = { ...cp.currentScores };
    for (const b of ['equifax', 'experian', 'transunion'] as const) {
      const score = incoming.scores[b];
      if (typeof score === 'number' && score >= 300 && score <= 850) {
        mergedScores[b] = score;
        updatedFields.push(`creditProfile.currentScores.${b}`);
      }
    }
    cp.currentScores = mergedScores;
  }

  const nowIso = new Date().toISOString();
  const nextSources: NonNullable<CreditProfile['bureauSources']> = { ...(cp.bureauSources || {}) };
  if (incoming.bureauSources) {
    for (const b of ['equifax', 'experian', 'transunion'] as const) {
      if (incoming.bureauSources[b]) {
        nextSources[b] = incoming.bureauSources[b];
      }
    }
  }
  if (options.bureauHint) {
    const key = options.bureauHint.toLowerCase() as 'equifax' | 'experian' | 'transunion';
    nextSources[key] = {
      fileName: options.sourceLabel || `${options.bureauHint} Report`,
      uploadedAt: nowIso,
    };
  }
  if (Object.keys(nextSources).length > 0) {
    cp.bureauSources = nextSources;
    updatedFields.push('creditProfile.bureauSources');
  }

  if (incoming.reportText && incoming.reportText.trim().length > 20) {
    const nextText = incoming.reportText.trim();
    if (
      cp.reportText &&
      cp.reportText.trim().length >= 50 &&
      !nextText.includes(cp.reportText.trim().slice(0, Math.min(80, cp.reportText.trim().length)))
    ) {
      const header = options.bureauHint
        ? `\n\n=== ${options.bureauHint.toUpperCase()} CREDIT REPORT${options.sourceLabel ? ` (${options.sourceLabel})` : ''} ===\n`
        : options.sourceLabel
        ? `\n\n=== ${options.sourceLabel.toUpperCase()} ===\n`
        : '\n\n---\n\n';
      cp.reportText = `${cp.reportText.trim()}${header}${nextText}`.slice(0, 250000);
    } else {
      cp.reportText = nextText;
    }
    updatedFields.push('creditProfile.reportText');
  }

  cp.negativeItems = cleanNegativeItems(cp.negativeItems || []);
  cp.debtAccounts = (cp.debtAccounts || []).filter((d) => !isGarbageCreditorName(d.creditor));
  // Re-uploading a bureau report replaces that bureau's stored items instead
  // of appending: stale parser garbage and superseded balances must not
  // accumulate across re-parses (inflated counts/utilization).
  const replaceBureaus = new Set(
    [...(options.replaceBureaus || []), ...(options.bureauHint ? [options.bureauHint] : [])]
      .map((b) => b.toLowerCase())
  );
  const incomingHasItems = Boolean(
    (incoming.negativeItems?.length || incoming.inquiries?.length || incoming.debtAccounts?.length)
  );
  if (replaceBureaus.size > 0 && incomingHasItems) {
    cp.negativeItems = cp.negativeItems.filter(
      (i) => !replaceBureaus.has(String(i.bureau || '').toLowerCase())
    );
    cp.debtAccounts = cp.debtAccounts.filter(
      (d) => !replaceBureaus.has(String(d.bureau || '').toLowerCase())
    );
  }
  const incomingNegs: NegativeItem[] = cleanNegativeItems([
    ...(incoming.negativeItems || []),
    ...(incoming.inquiries || []).map((inq) => ({ ...inq, type: 'INQUIRY' as const })),
  ]);

  if (incomingNegs.length > 0) {
    const keyOf = (i: NegativeItem) =>
      `${i.type}:${i.creditor.toLowerCase()}:${(i.bureau || 'all 3 bureaus').toLowerCase()}:${i.balance ?? ''}:${String(i.accountNumber || '').replace(/\D/g, '').slice(-4)}:${i.dateOpened || ''}`;
    const existingByKey = new Map(cp.negativeItems.map((i) => [keyOf(i), i]));
    let added = 0;
    for (const item of incomingNegs) {
      const k = keyOf(item);
      const prev = existingByKey.get(k);
      if (!prev) {
        cp.negativeItems.push({ ...item, id: item.id || uuidv4() });
        existingByKey.set(k, item);
        added += 1;
      } else {
        if (!prev.accountNumber && item.accountNumber) prev.accountNumber = item.accountNumber;
        if ((prev.balance === undefined || prev.balance === 0) && item.balance) prev.balance = item.balance;
        if (!prev.dateOpened && item.dateOpened) prev.dateOpened = item.dateOpened;
        if (!prev.dateOfFirstDelinquency && item.dateOfFirstDelinquency) prev.dateOfFirstDelinquency = item.dateOfFirstDelinquency;
        if (!prev.notes && item.notes) prev.notes = item.notes;
      }
    }
    if (added > 0) updatedFields.push(`creditProfile.negativeItems(+${added})`);
  }

  if (incoming.debtAccounts) incoming.debtAccounts = incoming.debtAccounts.filter((d) => !isGarbageCreditorName(d.creditor));
  if (incoming.debtAccounts && incoming.debtAccounts.length > 0) {
    const keyOfDebt = (d: DebtAccount) =>
      `${d.creditor.toLowerCase()}:${(d.accountNumber || d.type).toLowerCase()}:${d.balance}:${d.dateOpened || ''}`;
    const existingDebt = new Map(cp.debtAccounts.map((d) => [keyOfDebt(d), d]));
    let addedDebt = 0;
    for (const debt of incoming.debtAccounts) {
      const k = keyOfDebt(debt);
      const prev = existingDebt.get(k);
      if (!prev) {
        cp.debtAccounts.push({ ...debt, id: debt.id || uuidv4() });
        existingDebt.set(k, debt);
        addedDebt += 1;
      } else {
        if (debt.balance >= 0) prev.balance = debt.balance;
        if (debt.creditLimit && (!prev.creditLimit || debt.creditLimit > prev.creditLimit)) prev.creditLimit = debt.creditLimit;
        if (debt.interestRate) prev.interestRate = debt.interestRate;
        if (debt.minimumPayment) prev.minimumPayment = debt.minimumPayment;
        if (!prev.dateOpened && debt.dateOpened) prev.dateOpened = debt.dateOpened;
        if (!prev.accountNumber && debt.accountNumber) prev.accountNumber = debt.accountNumber;
        if (debt.status) prev.status = debt.status;
        if (debt.paymentStatus) prev.paymentStatus = debt.paymentStatus;
        if (debt.bureau) {
          if (!prev.bureau || prev.bureau === 'All 3 Bureaus') {
            prev.bureau = debt.bureau;
          } else if (debt.bureau !== 'All 3 Bureaus') {
            const parts = new Set(
              `${prev.bureau}, ${debt.bureau}`
                .split(/[,&]+/)
                .map((s) => s.trim())
                .filter(Boolean)
            );
            prev.bureau = parts.size >= 3 ? 'Equifax, Experian, TransUnion' : Array.from(parts).join(', ');
          }
        }
      }
    }
    if (addedDebt > 0) updatedFields.push(`creditProfile.debtAccounts(+${addedDebt})`);
  }

  if (incoming.totalAvailableCredit !== undefined && incoming.totalAvailableCredit > 0) {
    cp.totalAvailableCredit = Math.max(cp.totalAvailableCredit ?? 0, incoming.totalAvailableCredit);
    updatedFields.push('creditProfile.totalAvailableCredit');
  }
  if (incoming.totalDebt !== undefined && incoming.totalDebt > 0) {
    cp.totalDebt = Math.max(cp.totalDebt ?? 0, incoming.totalDebt);
    updatedFields.push('creditProfile.totalDebt');
  }
  if (incoming.currentUtilization !== undefined) {
    cp.currentUtilization = incoming.currentUtilization;
    updatedFields.push('creditProfile.currentUtilization');
  }
  if (incoming.numberOfInquiries !== undefined) {
    cp.numberOfInquiries = Math.max(cp.numberOfInquiries ?? 0, incoming.numberOfInquiries);
    updatedFields.push('creditProfile.numberOfInquiries');
  }
  if (incoming.oldestAccountAge !== undefined && incoming.oldestAccountAge > 0) {
    cp.oldestAccountAge = Math.max(cp.oldestAccountAge ?? 0, incoming.oldestAccountAge);
    updatedFields.push('creditProfile.oldestAccountAge');
  }

  if (incoming.personalInfoOnReport) {
    const hasGovIdDoc = (client.documents || []).some(
      (d) => !d.archived && String(d.category || '').toUpperCase() === 'GOVERNMENT_ID'
    );
    const isGovProtected = (field: string) =>
      client.fieldSources?.[field]?.category === 'GOVERNMENT_ID' ||
      (hasGovIdDoc && Boolean((client as any)[field]));

    const verifiedDlAddress =
      isGovProtected('address') && client.address
        ? client.address && client.city && client.state && client.zip
          ? `${client.address}, ${client.city}, ${client.state} ${client.zip}`
          : [client.address, client.city, client.state, client.zip].filter(Boolean).join(' ').trim()
        : undefined;
    const verifiedDlName =
      (isGovProtected('firstName') || isGovProtected('lastName')) && (client.firstName || client.lastName)
        ? [client.firstName, client.lastName].filter(Boolean).join(' ').trim()
        : undefined;
    const verifiedDlDob = isGovProtected('dateOfBirth') && client.dateOfBirth ? client.dateOfBirth : undefined;

    const prevAddresses = new Set<string>([
      ...(cp.personalInfoOnReport?.previousAddresses || []),
      ...(incoming.personalInfoOnReport.previousAddresses || []),
    ]);
    if (
      verifiedDlAddress &&
      incoming.personalInfoOnReport.currentAddress &&
      incoming.personalInfoOnReport.currentAddress.trim().toLowerCase() !== verifiedDlAddress.toLowerCase()
    ) {
      prevAddresses.add(incoming.personalInfoOnReport.currentAddress.trim());
    }

    const nextVariants = new Set<string>([
      ...(cp.personalInfoOnReport?.nameVariants || []),
      ...(incoming.personalInfoOnReport.nameVariants || []),
    ]);
    const verifiedClientFullName = [client.firstName, client.lastName].filter(Boolean).join(' ').trim();
    const reportFullName = incoming.personalInfoOnReport.fullName?.trim();
    let mismatchWarning = cp.personalInfoOnReport?.identityMismatchWarning;
    if (
      verifiedClientFullName &&
      reportFullName &&
      !arePersonNamesCompatible(verifiedClientFullName, reportFullName)
    ) {
      nextVariants.add(reportFullName);
      mismatchWarning = `Report lists name "${reportFullName}", which differs from verified client legal name "${verifiedClientFullName}". Legal name was preserved; review possible name variant / mixed file.`;
    }

    cp.personalInfoOnReport = {
      ...(cp.personalInfoOnReport || {}),
      ...incoming.personalInfoOnReport,
      ...(verifiedDlName ? { fullName: verifiedDlName } : {}),
      ...(verifiedDlDob ? { dateOfBirth: verifiedDlDob } : {}),
      ...(verifiedDlAddress ? { currentAddress: verifiedDlAddress } : {}),
      ...(nextVariants.size > 0 ? { nameVariants: Array.from(nextVariants) } : {}),
      ...(mismatchWarning ? { identityMismatchWarning: mismatchWarning } : {}),
      previousAddresses: Array.from(prevAddresses),
      employers: Array.from(
        new Set([
          ...(cp.personalInfoOnReport?.employers || []),
          ...(incoming.personalInfoOnReport.employers || []),
        ])
      ),
    };
    updatedFields.push('creditProfile.personalInfoOnReport');

    if (incoming.personalInfoOnReport.ssnLast4 && /^\d{4}$/.test(incoming.personalInfoOnReport.ssnLast4) && !client.ssnLast4) {
      client.ssnLast4 = incoming.personalInfoOnReport.ssnLast4;
      updatedFields.push('ssnLast4');
    }

    if (options.fillIdentityFromReport) {
      const pi = incoming.personalInfoOnReport;
      if (pi.fullName && !client.firstName && !client.lastName) {
        const parts = pi.fullName.trim().split(/\s+/);
        if (parts.length >= 2) {
          if (!isGovProtected('firstName')) {
            client.firstName = parts[0];
            updatedFields.push('firstName');
          }
          if (!isGovProtected('lastName')) {
            client.lastName = parts[parts.length - 1];
            updatedFields.push('lastName');
          }
        }
      }
      if (pi.dateOfBirth && !client.dateOfBirth && !isGovProtected('dateOfBirth')) {
        client.dateOfBirth = pi.dateOfBirth;
        updatedFields.push('dateOfBirth');
      }
      if (pi.phone && !client.phone) {
        client.phone = pi.phone;
        updatedFields.push('phone');
      }
      if (pi.currentAddress && !client.address && !isGovProtected('address')) {
        const parsedAddr = splitAndNormalizeUsAddress(pi.currentAddress);
        client.address = parsedAddr.street;
        if (parsedAddr.city && !client.city && !isGovProtected('city')) client.city = parsedAddr.city;
        if (parsedAddr.state && !client.state && !isGovProtected('state')) client.state = parsedAddr.state;
        if (parsedAddr.zip && !client.zip && !isGovProtected('zip')) client.zip = parsedAddr.zip;
        updatedFields.push('address');
      }
    }
  }

  if (incoming.reportSummary) {
    cp.reportSummary = {
      ...(cp.reportSummary || {}),
      ...incoming.reportSummary,
      ...(options.monitoringProvider ? { monitoringProvider: options.monitoringProvider } : {}),
      ...(options.sourceLabel ? { sourceFileName: options.sourceLabel } : {}),
    };
  }

  recomputeCreditProfileMetrics(client);
  syncDebtAccountsToFundingReadiness(client);

  // Record score snapshot when valid scores are available
  const cs = cp.currentScores;
  if (cs && (cs.equifax || cs.experian || cs.transunion)) {
    if (!cp.scoreHistory) cp.scoreHistory = [];
    const today = new Date().toISOString().split('T')[0];
    const last = cp.scoreHistory[cp.scoreHistory.length - 1];
    const changed =
      !last ||
      last.equifax !== (cs.equifax ?? null) ||
      last.experian !== (cs.experian ?? null) ||
      last.transunion !== (cs.transunion ?? null);
    if (changed) {
      cp.scoreHistory.push({
        date: today,
        equifax: cs.equifax ?? null,
        experian: cs.experian ?? null,
        transunion: cs.transunion ?? null,
        source: options.sourceLabel || 'Credit Report Ingestion',
      });
    }
  }

  return Array.from(new Set(updatedFields));
}
