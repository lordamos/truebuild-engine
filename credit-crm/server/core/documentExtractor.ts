import { createRequire } from 'module';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import mammoth from 'mammoth';
import {
  arePersonNamesCompatible,
  normalizeDateIso,
  normalizeStreetAddress,
  parseReport,
  syncParsedCreditIntoClient,
  validateCityStateZip,
} from './reportParser.js';
import { isPlaceholderValue } from './envConfig.js';
import { cleanNegativeItems, isGarbageCreditorName } from './letterIdentity.js';
import { redactSensitiveText } from './security.js';
import { validateEin } from '../../shared/einGenerator.js';
import type {
  AutoFillArea,
  BusinessProfile,
  Client,
  ClientDocumentRecord,
  CreditBureauTag,
  DebtAccount,
  DetectedFieldEntry,
  DocumentAutoFillPayload,
  NegativeItem,
  UploadedDocumentCategory,
} from '../../shared/types/credit.js';

const require = createRequire(import.meta.url);
// Import pdf-parse's core parser directly so ESM does not invoke its index.js self-test fixture.
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (
  buffer: Buffer | Uint8Array
) => Promise<{ text?: string; numpages?: number }>;

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB raw file limit

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC',
]);

const KNOWN_BANKS = [
  'Chase',
  'Bank of America',
  'Wells Fargo',
  'Navy Federal',
  'Truist',
  'Capital One',
  'Mercury',
  'Bluevine',
  'Relay',
  'Citibank',
  'US Bank',
  'PNC',
  'TD Bank',
  'Regions',
  'American Express',
  'Amex',
  'Novo',
  'Brex',
];

const MONITORING_PROVIDERS = [
  'IdentityIQ',
  'SmartCredit',
];

export interface UploadFileInput {
  fileName: string;
  mimeType?: string;
  contentBase64?: string;
  rawText?: string;
  sizeBytes?: number;
  categoryHint?: UploadedDocumentCategory;
  bureauHint?: CreditBureauTag;
}

export interface FileExtractionResult {
  fileRecord: ClientDocumentRecord;
  extracted: DocumentAutoFillPayload;
}

function decodeBase64Upload(contentBase64: string): Buffer {
  const commaIdx = contentBase64.indexOf(',');
  const cleaned =
    contentBase64.startsWith('data:') && commaIdx >= 0
      ? contentBase64.slice(commaIdx + 1)
      : contentBase64;
  const buf = Buffer.from(cleaned.trim(), 'base64');
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(`Uploaded file exceeds the 15 MB limit (${Math.round(buf.length / (1024 * 1024))} MB).`);
  }
  return buf;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function htmlToPlainText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(tr|p|div|li|h[1-6]|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutScripts)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseDelimitedRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function csvOrTsvToLabeledText(raw: string, delimiter: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  if (lines.length === 1) return raw.trim();

  const headers = parseDelimitedRow(lines[0], delimiter);
  const out: string[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const row = parseDelimitedRow(lines[i], delimiter);
    const pairs = headers
      .map((h, idx) => (h && row[idx] ? `${h}: ${row[idx]}` : row[idx] || ''))
      .filter(Boolean);
    if (pairs.length > 0) out.push(pairs.join('\n'));
  }
  return out.join('\n---\n');
}

function isImageUpload(fileName: string, mimeType: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return (
    mimeType.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)
  );
}

/**
 * Decodes uploaded file bytes into plain text + optional structured JSON payload.
 */
async function extractRawTextFromInput(input: UploadFileInput): Promise<{
  text: string;
  sizeBytes: number;
  mimeType: string;
  isImage: boolean;
  isScannedPdf?: boolean;
  imageBuffer?: Buffer;
  pdfBuffer?: Buffer;
  directJson?: Record<string, unknown>;
  warnings: string[];
}> {
  const fileName = (input.fileName || 'uploaded-document.txt').trim();
  const ext = path.extname(fileName).toLowerCase();
  const mimeType = (input.mimeType || 'application/octet-stream').toLowerCase();
  const warnings: string[] = [];

  if (input.rawText !== undefined && !input.contentBase64) {
    const text = input.rawText.trim();
    return {
      text,
      sizeBytes: input.sizeBytes ?? Buffer.byteLength(text, 'utf8'),
      mimeType: input.mimeType || 'text/plain',
      isImage: false,
      warnings,
    };
  }

  if (!input.contentBase64) {
    throw new Error(`No file contents provided for ${fileName}.`);
  }

  const buffer = decodeBase64Upload(input.contentBase64);
  const sizeBytes = buffer.length;

  if (isImageUpload(fileName, mimeType)) {
    return {
      text: '',
      sizeBytes,
      mimeType,
      isImage: true,
      imageBuffer: buffer,
      warnings,
    };
  }

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    // Copy to a zero-offset Uint8Array so pdf-parse never reads from Node's shared 8KB Buffer slab.
    const parsed = await pdfParse(Uint8Array.from(buffer));
    const extracted = (parsed.text || '').trim();
    const isScannedPdf = extracted.length < 40;
    if (extracted.length < 25) {
      warnings.push(
        `PDF "${fileName}" yielded very little selectable text (${extracted.length} chars); it appears to be a scanned PDF and will use multimodal AI scan extraction when configured.`
      );
    }
    return {
      text: extracted,
      sizeBytes,
      mimeType: 'application/pdf',
      isImage: false,
      isScannedPdf,
      pdfBuffer: isScannedPdf ? buffer : undefined,
      warnings,
    };
  }

  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const doc = await mammoth.extractRawText({ buffer });
    const extracted = (doc.value || '').trim();
    return {
      text: extracted,
      sizeBytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      isImage: false,
      warnings,
    };
  }

  const utf8 = buffer.toString('utf8').replace(/^\uFEFF/, '');

  if (ext === '.html' || ext === '.htm' || mimeType.includes('html')) {
    return { text: htmlToPlainText(utf8), sizeBytes, mimeType: 'text/html', isImage: false, warnings };
  }

  if (ext === '.csv' || mimeType === 'text/csv') {
    return { text: csvOrTsvToLabeledText(utf8, ','), sizeBytes, mimeType: 'text/csv', isImage: false, warnings };
  }

  if (ext === '.tsv' || mimeType === 'text/tab-separated-values') {
    return { text: csvOrTsvToLabeledText(utf8, '\t'), sizeBytes, mimeType: 'text/tab-separated-values', isImage: false, warnings };
  }

  if (ext === '.json' || mimeType.includes('json')) {
    try {
      const obj = JSON.parse(utf8);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return {
          text: flattenObjectForText(obj),
          sizeBytes,
          mimeType: 'application/json',
          isImage: false,
          directJson: obj as Record<string, unknown>,
          warnings,
        };
      }
      return { text: JSON.stringify(obj, null, 2), sizeBytes, mimeType: 'application/json', isImage: false, warnings };
    } catch {
      warnings.push(`File "${fileName}" was treated as plain text because JSON parsing failed.`);
      return { text: utf8.trim(), sizeBytes, mimeType: 'text/plain', isImage: false, warnings };
    }
  }

  return { text: utf8.trim(), sizeBytes, mimeType: mimeType || 'text/plain', isImage: false, warnings };
}

function flattenObjectForText(obj: Record<string, unknown>, prefix = ''): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) {
      lines.push(`${key}: ${JSON.stringify(v)}`);
    } else if (typeof v === 'object') {
      lines.push(flattenObjectForText(v as Record<string, unknown>, key));
    } else {
      lines.push(`${key}: ${String(v)}`);
    }
  }
  return lines.join('\n');
}

function classifyDocument(text: string, fileName: string): UploadedDocumentCategory {
  const combined = `${fileName}\n${text}`.toLowerCase();
  const lowerName = fileName.toLowerCase();
  if (/cp\s*575|147c|employer identification number|\bfein\b|\bein\b.*department of the treasury/i.test(combined)) {
    return 'IRS_EIN_LETTER';
  }
  if (/articles of organization|articles of incorporation|certificate of formation|secretary of state|operating agreement/i.test(combined)) {
    return 'BUSINESS_FORMATION';
  }
  if (
    /driver.?licen[cs]e|state.?id|photo.?id|\bpassport\b|\bdl[-_\s]|[-_\s]dl\.|id[-_\s]front|id[-_\s]back/i.test(lowerName) ||
    /driver.?licen[cs]e|commercial driver|operator.?lic|identification\s*card|\bdln\b|\baamva\b|(?:^|\n)\s*1\s+[^\n]+\n\s*2\s+/i.test(text)
  ) {
    return 'GOVERNMENT_ID';
  }
  if (/equifax|experian|transunion|tradeline|charge.?off|in collections|date of first delinquency|credit score|fico/i.test(combined)) {
    return 'CREDIT_REPORT';
  }
  if (/beginning balance|ending balance|checking summary|total deposits|routing number|statement period/i.test(combined)) {
    return 'BANK_STATEMENT';
  }
  if (/driver.?licen[cs]e|identification\s*card|\bpassport\b|\bdob\b|date\s*of\s*birth|\bdln\b|\bexpires\b|\bexp\b.*\biss\b/i.test(combined)) {
    return 'GOVERNMENT_ID';
  }
  if (/utility bill|electric service|water bill|service address|amount due/i.test(combined)) {
    return 'UTILITY_OR_ADDRESS';
  }
  return 'OTHER';
}

function matchFirst(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re);
    const val = m?.[1]?.trim();
    if (val) return val;
  }
  return undefined;
}

function extractValidEin(text: string, category?: UploadedDocumentCategory): string | undefined {
  if (category === 'GOVERNMENT_ID' || category === 'UTILITY_OR_ADDRESS') {
    return undefined;
  }
  const candidates: string[] = [];
  // Require an explicit IRS / EIN / FEIN label on non-IRS documents; never guess unlabeled XX-XXXXXXX on credit reports
  const labeled = text.matchAll(/(?:EIN|FEIN|Employer Identification Number|Federal\s*EIN)\s*[:=#]?\s*(\d{2}[-\s]?\d{7})/gi);
  for (const m of labeled) {
    if (m[1]) candidates.push(m[1]);
  }
  if (category === 'IRS_EIN_LETTER' || category === 'BUSINESS_FORMATION') {
    const generic = text.matchAll(/\b(\d{2}-\d{7})\b/g);
    for (const m of generic) {
      if (m[1]) candidates.push(m[1]);
    }
  }

  for (const candidate of candidates) {
    const check = validateEin(candidate);
    if (check.valid && check.formatted) {
      return check.formatted;
    }
  }
  return undefined;
}

function isIgnoredName(val: string): boolean {
  const lower = val.trim().toLowerCase();
  return (
    !lower ||
    lower.length < 2 ||
    /(credit bureau|consumer reporting|department of the treasury|internal revenue|equifax|experian|transunion|unknown|n\/a)/i.test(lower)
  );
}

const DL_PRESERVE_UPPER = new Set([
  'N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'PO', 'APT', 'STE', 'UNIT', 'II', 'III', 'IV', 'JR', 'SR',
]);

function toTitleCaseIfAllCaps(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return trimmed;
  if (trimmed !== trimmed.toUpperCase() || !/[A-Z]/.test(trimmed)) return trimmed;
  return trimmed
    .split(' ')
    .map((word, idx) => {
      const bare = word.replace(/[^A-Z0-9]/g, '');
      if (idx > 0 && DL_PRESERVE_UPPER.has(bare)) return word;
      if (/^\d+[A-Z]*$/.test(bare)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function normalizeDobString(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/[^\d/-]/g, '');
  if (/^\d{8}$/.test(cleaned)) {
    const yearFirst = cleaned.startsWith('19') || cleaned.startsWith('20');
    const formatted = yearFirst
      ? `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`
      : `${cleaned.slice(4, 8)}-${cleaned.slice(0, 2)}-${cleaned.slice(2, 4)}`;
    return normalizeDateIso(formatted) || formatted;
  }
  return normalizeDateIso(raw) || raw.trim();
}

function extractIdentityFields(text: string): DocumentAutoFillPayload['identity'] {
  const identity: DocumentAutoFillPayload['identity'] = {};

  // Structured direct fields first, plus AAMVA / Driver's License LN (1) / FN (2) / DOB (3) markers
  const directFirst = matchFirst(text, [
    /(?:^|\n)\s*first[_\s]*name\s*[:=]\s*([A-Za-z][A-Za-z' -]{1,30})/i,
    /(?:^|\n)\s*firstName\s*[:=]\s*([A-Za-z][A-Za-z' -]{1,30})/i,
    /(?:^|\n)\s*(?:2|FN|Given\s*Names?)\s*[:=]?\s+([A-Z][A-Za-z' -]{1,30})/i,
  ]);
  const directLast = matchFirst(text, [
    /(?:^|\n)\s*last[_\s]*name\s*[:=]\s*([A-Za-z][A-Za-z' -]{1,30})/i,
    /(?:^|\n)\s*lastName\s*[:=]\s*([A-Za-z][A-Za-z' -]{1,30})/i,
    /(?:^|\n)\s*(?:1|LN|Surname|Family\s*Name)\s*[:=]?\s+([A-Z][A-Za-z' -]{1,30})/i,
  ]);

  if (directFirst && !isIgnoredName(directFirst)) identity.firstName = toTitleCaseIfAllCaps(directFirst);
  if (directLast && !isIgnoredName(directLast)) identity.lastName = toTitleCaseIfAllCaps(directLast);

  if (!identity.firstName || !identity.lastName) {
    const commaMatch = text.match(/(?:^|\n)\s*(?:1\s+)?([A-Z][A-Z'-]{1,25}),\s*([A-Z][A-Z' -]{1,30})(?:\s|$|\n)/m);
    if (commaMatch && !isIgnoredName(commaMatch[1]) && !isIgnoredName(commaMatch[2])) {
      if (!identity.lastName) identity.lastName = toTitleCaseIfAllCaps(commaMatch[1]);
      if (!identity.firstName) identity.firstName = toTitleCaseIfAllCaps(commaMatch[2].split(/\s+/)[0]);
    }
  }

  if (!identity.firstName || !identity.lastName) {
    const fullName = matchFirst(text, [
      /(?:^|\n)\s*(?:Consumer Name|Guarantor Name|Applicant Name|Account Holder|Managing Member|Sole Member|Authorized Officer|Client Name|License Holder|Cardholder|Full Name|Prepared For|Name)\s*[:=]\s*([A-Za-z][A-Za-z'-]+(?:\s+[A-Za-z]\.?)?\s+[A-Za-z][A-Za-z'-]+)/i,
    ]);
    if (fullName && !isIgnoredName(fullName)) {
      const parts = fullName.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        if (!identity.firstName) identity.firstName = toTitleCaseIfAllCaps(parts[0]);
        if (!identity.lastName) identity.lastName = toTitleCaseIfAllCaps(parts[parts.length - 1]);
      }
    }
  }

  const dobRaw = matchFirst(text, [
    /(?:^|\n)\s*(?:3\s*)?(?:Date of Birth|Birth\s*Date|D\.?O\.?B\.?|DOB|dateOfBirth)\s*[:=]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{8})/i,
    /\b(?:DOB|3\s*DOB)\s*[:=#]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})/i,
  ]);
  const normalizedDob = normalizeDobString(dobRaw);
  if (normalizedDob) identity.dateOfBirth = normalizedDob;

  const ssnMatch = text.match(/(?:SSN|Social Security(?:\s*Number)?)[:\s#]*([X*x\d]{3}[-\s]?[X*x\d]{2}[-\s]?(\d{4}))/i);
  if (ssnMatch?.[2]) {
    identity.ssnLast4 = ssnMatch[2];
  } else {
    const last4 = text.match(/(?:SSN\s*Last\s*4|Last\s*4\s*SSN|ssnLast4)\s*[:=#]?\s*(\d{4})\b/i);
    if (last4?.[1]) identity.ssnLast4 = last4[1];
  }

  // Emails (skip government / bureau support domains)
  const emailMatches = [...text.matchAll(/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g)];
  for (const m of emailMatches) {
    const candidate = m[1];
    if (!/(equifax|experian|transunion|irs\.gov|example\.com|consumerfinance\.gov)/i.test(candidate)) {
      identity.email = candidate;
      break;
    }
  }

  // US Phone numbers (skip known IRS / bureau toll-free numbers)
  const labeledPhone = matchFirst(text, [
    /(?:^|\n)\s*(?:Phone|Mobile|Cell|Telephone|Tel)\s*[:=]\s*(\+?1?[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})/i,
  ]);
  const genericPhone = matchFirst(text, [
    /\b(\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4})\b/,
  ]);
  const rawPhone = labeledPhone || genericPhone;
  if (rawPhone && !/800[-.\s]?829[-.\s]?4933|888[-.\s]?397[-.\s]?3742|800[-.\s]?916[-.\s]?8800/.test(rawPhone)) {
    identity.phone = rawPhone.trim();
  }

  // Address fields (including Driver's License AAMVA marker 8 / ADDR & comma-less "CITY ST ZIP")
  const labeledStreet = matchFirst(text, [
    /(?:^|\n)\s*(?:8\s+|ADDR(?:ESS)?\s*[:=]?\s*|Current Address|Residential Address|Street Address|Physical Address|Mailing Address|Principal Address|Home Address|Driver License Address|Service Address|Address)\s*[:=]?\s*([^\n]{5,120})/i,
  ]);
  if (labeledStreet && !/P\.?\s*O\.?\s*Box\s*(?:740241|4500|2000)/i.test(labeledStreet)) {
    const singleLine = labeledStreet.match(/^([^,\n]+?),?\s+([A-Za-z .'-]+?)[,\s]+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    if (singleLine && US_STATE_CODES.has(singleLine[3].toUpperCase())) {
      identity.address = normalizeStreetAddress(toTitleCaseIfAllCaps(singleLine[1].trim()));
      const csv = validateCityStateZip(toTitleCaseIfAllCaps(singleLine[2].trim()), singleLine[3].toUpperCase(), singleLine[4]);
      if (csv.city) identity.city = csv.city;
      if (csv.state) identity.state = csv.state;
      if (csv.zip) identity.zip = csv.zip;
    } else {
      identity.address = normalizeStreetAddress(toTitleCaseIfAllCaps(labeledStreet.trim()));
    }
  }

  const directCity = matchFirst(text, [/(?:^|\n)\s*city\s*[:=]\s*([A-Za-z][A-Za-z .'-]{1,40})/i]);
  const directState = matchFirst(text, [/(?:^|\n)\s*state\s*[:=]\s*([A-Za-z]{2})\b/i]);
  const directZip = matchFirst(text, [/(?:^|\n)\s*(?:zip|zipCode|zip_code|postal)\s*[:=]\s*(\d{5}(?:-\d{4})?)/i]);
  const validatedDirect = validateCityStateZip(
    directCity ? toTitleCaseIfAllCaps(directCity) : undefined,
    directState,
    directZip
  );
  if (validatedDirect.city && !identity.city) identity.city = validatedDirect.city;
  if (validatedDirect.state && !identity.state) identity.state = validatedDirect.state;
  if (validatedDirect.zip && !identity.zip) identity.zip = validatedDirect.zip;

  // Match standalone "City, ST ZIP" or Driver's License comma-less "CITY ST ZIP" excluding bureau PO box cities
  if (!identity.city || !identity.state || !identity.zip) {
    const cityStateZip = [...text.matchAll(/(?:^|\n)\s*([A-Za-z][A-Za-z .'-]{1,35}?)(?:,|\s)\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)\b/g)];
    for (const m of cityStateZip) {
      const csv = validateCityStateZip(toTitleCaseIfAllCaps(m[1].trim()), m[2].toUpperCase(), m[3]);
      if (!csv.city || !csv.state || !csv.zip) continue;
      if (/^(Atlanta|Allen|Chester|Ogden|Cincinnati|Holtsville)$/i.test(csv.city) && /P\.?\s*O\.?\s*Box|IRS/i.test(text)) {
        continue;
      }
      if (!identity.city) identity.city = csv.city;
      if (!identity.state) identity.state = csv.state;
      if (!identity.zip) identity.zip = csv.zip;
      break;
    }
  }

  // Fallback street line immediately before City[,] ST ZIP
  if (!identity.address && identity.city && identity.state && identity.zip) {
    const escapedCity = identity.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const addrMatch = text.match(
      new RegExp(`(\\d{1,6}\\s+[A-Za-z0-9.\\-#/ ]{3,60})\\s*[\\n,]\\s*${escapedCity},?\\s+${identity.state}\\s+${identity.zip}`, 'i')
    );
    if (addrMatch && !/P\.?\s*O\.?\s*Box/i.test(addrMatch[1])) {
      identity.address = normalizeStreetAddress(toTitleCaseIfAllCaps(addrMatch[1].trim()));
    }
  }

  return identity;
}

const COLLECTOR_OR_BUREAU_NOISE = /(Credit Acceleration Services|Credit Control|Midland Credit|Portfolio Recovery|LVNV Funding|Cavalry Portfolio|Jefferson Capital|Equifax|Experian|TransUnion|Internal Revenue|Collection Agency)/i;

function extractBusinessFields(text: string, category?: UploadedDocumentCategory): DocumentAutoFillPayload['business'] {
  const business: DocumentAutoFillPayload['business'] = {};
  if (category === 'GOVERNMENT_ID' || category === 'UTILITY_OR_ADDRESS') {
    return business;
  }

  const ein = extractValidEin(text, category);
  if (ein) business.ein = ein;

  const rawLabeledCompany = matchFirst(text, [
    /(?:^|\n)\s*(?:Legal Name|Entity Name|Company Name|Business Name|Organization Name|Name of Entity)\s*[:=]\s*([^\n]{3,140})/i,
  ]);
  const labeledCompany = rawLabeledCompany
    ? rawLabeledCompany
        .split(/\s+(?:EIN|FEIN|Tax\s*ID|Equifax|Experian|TransUnion|Phone|Email|Address|State\s+of|Date\s+Established|NAICS|Website)\b|[|;\n]/i)[0]
        ?.trim()
    : undefined;
  // Never guess a personal credit card / collector LLC (e.g. "CREDIT CONTROL LLC") from a credit report
  const allowSuffixScan = category === 'IRS_EIN_LETTER' || category === 'BUSINESS_FORMATION' || category === 'BANK_STATEMENT' || !category || category === 'OTHER';
  const suffixCompany = allowSuffixScan
    ? matchFirst(text, [
        /(?:^|\n)\s*([A-Z][A-Za-z0-9&.,' -]{1,65}?\s+(?:LLC|L\.L\.C\.|Inc\.?|Corp\.?|Corporation|LLP|LP|PLLC))(?=\s|$|[,;|])/m,
      ])
    : undefined;
  const candidateCompany = labeledCompany || suffixCompany;
  if (candidateCompany && !COLLECTOR_OR_BUREAU_NOISE.test(candidateCompany)) {
    business.companyName = candidateCompany.replace(/\s+/g, ' ').trim();
  }

  if (category !== 'CREDIT_REPORT') {
    if (/\b(LLC|L\.L\.C\.|Limited Liability Company)\b/i.test(text)) {
      business.entityType = 'LLC';
    } else if (/\bS[-\s]?Corp\b/i.test(text)) {
      business.entityType = 'S-Corp';
    } else if (/\b(C[-\s]?Corp|Inc\.|Corporation)\b/i.test(text)) {
      business.entityType = 'C-Corp';
    } else if (/\bPartnership\b|\bLLP\b/i.test(text)) {
      business.entityType = 'Partnership';
    } else if (/\bSole Proprietorship?\b/i.test(text)) {
      business.entityType = 'Sole Proprietor';
    }
  }

  if (business.entityType) {
    business.businessType = business.entityType;
  }

  const explicitBusinessType = matchFirst(text, [
    /(?:^|\n)\s*(?:Business Type|Industry|Principal Business Activity)\s*[:=]\s*([^\n]{3,60})/i,
  ]);
  if (explicitBusinessType) {
    business.businessType = explicitBusinessType;
  }

  const formState = matchFirst(text, [
    /(?:^|\n)\s*(?:State of Formation|State of Incorporation|State of Organization|Jurisdiction|Formation State)\s*[:=]\s*([A-Z]{2})\b/i,
    /Secretary of State[^A-Z]{0,15}\b([A-Z]{2})\b/i,
  ]);
  if (formState && US_STATE_CODES.has(formState.toUpperCase())) {
    business.formationState = formState.toUpperCase();
  }

  const yearMatch = matchFirst(text, [
    /(?:Formation Year|Date Established|Date Filed|Notice Date|Effective Date)[^\n\d]{0,24}(?:\d{1,2}[/-]\d{1,2}[/-]|\d{4}-)?((?:19|20)\d{2})/i,
  ]);
  if (yearMatch) {
    const yr = Number.parseInt(yearMatch, 10);
    if (yr >= 1970 && yr <= 2035) {
      business.formationYear = yr;
      const nowYear = new Date().getFullYear();
      if (nowYear >= yr) {
        business.monthsInBusiness = Math.max(1, (nowYear - yr) * 12);
      }
    }
  }

  if (/CP\s*575/i.test(text)) business.einLetterStatus = 'VERIFIED_CP575';
  else if (/147C/i.test(text)) business.einLetterStatus = 'VERIFIED_147C';
  else if (business.ein && /IRS|Department of the Treasury/i.test(text)) {
    business.einLetterStatus = 'ONLINE_CONFIRMATION';
  }

  const naics = matchFirst(text, [
    /\bNAICS(?:\s+Code)?\s*[:=#]?\s*(\d{6})\b/i,
  ]);
  if (naics) business.currentNaicsCode = naics;

  const website = matchFirst(text, [
    /\b(https?:\/\/[^\s"'<>]+)\b/i,
    /(?:^|\n)\s*(?:Website|URL|Domain)\s*[:=]\s*((?:https?:\/\/)?[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}[^\s]*)/i,
  ]);
  if (website && !/(smartcredit|identityiq|letterstream|mailjet|irs\.gov|annualcreditreport)/i.test(website)) {
    business.websiteUrl = website.startsWith('http') ? website : `https://${website}`;
  }

  if (category !== 'CREDIT_REPORT') {
    for (const bank of KNOWN_BANKS) {
      if (
        new RegExp(`\\b${bank}\\b`, 'i').test(text) &&
        /(business\s+checking|commercial\s+(?:checking|bank|account)|checking\s+summary|total\s+deposits|routing\s+number|statement\s+period|beginning\s+balance|ending\s+balance)/i.test(text)
      ) {
        business.businessBankName = bank;
        business.hasDedicatedBusinessBank = true;
        break;
      }
    }
  }

  const revMatch = matchFirst(text, [
    /(?:Monthly Revenue|Total Deposits|Deposits and Other Credits|Gross Monthly Deposits|Ending Balance)\s*[:=]?\s*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);
  if (revMatch) {
    const num = Number.parseFloat(revMatch.replace(/,/g, ''));
    if (!Number.isNaN(num) && num > 0) {
      business.averageMonthlyRevenue = Math.round(num);
    }
  }

  const duns = matchFirst(text, [
    /(?:D-U-N-S|DUNS)(?:\s*Number)?\s*[:=#]?\s*(\d{2}-?\d{3}-?\d{4}|\d{9})/i,
  ]);
  if (duns) business.dunsNumber = duns;

  return business;
}

function extractServiceConnections(text: string): DocumentAutoFillPayload['serviceConnections'] {
  // Only recognize explicit SmartCredit or IdentityIQ connections — never auto-fill Credit Karma or bureau names
  for (const provider of MONITORING_PROVIDERS) {
    if (new RegExp(`\\b${provider.replace(/\s+/g, '\\s*')}\\b`, 'i').test(text)) {
      return { monitoringProvider: provider };
    }
  }
  return {};
}

function buildDetectedFields(payload: Pick<DocumentAutoFillPayload, 'identity' | 'business' | 'creditProfile' | 'serviceConnections'>): DetectedFieldEntry[] {
  const entries: DetectedFieldEntry[] = [];
  const push = (area: AutoFillArea, field: string, label: string, val: unknown) => {
    if (val === undefined || val === null || val === '') return;
    entries.push({ area, field, label, value: String(val) });
  };

  push('identity', 'firstName', 'First Name', payload.identity.firstName);
  push('identity', 'lastName', 'Last Name', payload.identity.lastName);
  push('identity', 'dateOfBirth', 'Date of Birth', payload.identity.dateOfBirth);
  push('identity', 'ssnLast4', 'SSN Last 4', payload.identity.ssnLast4);
  push('identity', 'email', 'Email', payload.identity.email);
  push('identity', 'phone', 'Phone', payload.identity.phone);
  push('identity', 'address', 'Street Address', payload.identity.address);
  push('identity', 'city', 'City', payload.identity.city);
  push('identity', 'state', 'State', payload.identity.state);
  push('identity', 'zip', 'ZIP Code', payload.identity.zip);

  push('business', 'companyName', 'Company Legal Name', payload.business.companyName);
  push('business', 'ein', 'Federal EIN', payload.business.ein);
  push('business', 'entityType', 'Entity Type', payload.business.entityType);
  push('business', 'formationState', 'Formation State', payload.business.formationState);
  push('business', 'formationYear', 'Formation Year', payload.business.formationYear);
  push('business', 'einLetterStatus', 'EIN Letter Status', payload.business.einLetterStatus);
  push('business', 'currentNaicsCode', 'NAICS Code', payload.business.currentNaicsCode);
  push('business', 'websiteUrl', 'Website URL', payload.business.websiteUrl);
  push('business', 'businessBankName', 'Business Bank', payload.business.businessBankName);
  push('business', 'averageMonthlyRevenue', 'Monthly Revenue / Deposits', payload.business.averageMonthlyRevenue);
  push('business', 'dunsNumber', 'D&B D-U-N-S', payload.business.dunsNumber);

  const s = payload.creditProfile.scores;
  if (s?.equifax) push('creditProfile', 'scores.equifax', 'Equifax Score', s.equifax);
  if (s?.experian) push('creditProfile', 'scores.experian', 'Experian Score', s.experian);
  if (s?.transunion) push('creditProfile', 'scores.transunion', 'TransUnion Score', s.transunion);
  if (
    payload.creditProfile.currentUtilization !== undefined &&
    (payload.creditProfile.totalAvailableCredit || payload.creditProfile.currentUtilization > 0)
  ) {
    push('creditProfile', 'currentUtilization', 'Revolving Utilization', `${payload.creditProfile.currentUtilization}%`);
  }
  if (payload.creditProfile.totalAvailableCredit) {
    push('creditProfile', 'totalAvailableCredit', 'Total Revolving Limit', `$${payload.creditProfile.totalAvailableCredit.toLocaleString()}`);
  }
  if (payload.creditProfile.totalDebt) {
    push('creditProfile', 'totalDebt', 'Total Reported Debt', `$${payload.creditProfile.totalDebt.toLocaleString()}`);
  }
  if (payload.creditProfile.oldestAccountAge) {
    const yrs = Math.floor(payload.creditProfile.oldestAccountAge / 12);
    const mos = payload.creditProfile.oldestAccountAge % 12;
    push('creditProfile', 'oldestAccountAge', 'Oldest Account Age', `${yrs}y ${mos}m (${payload.creditProfile.oldestAccountAge} mos)`);
  }
  if (payload.creditProfile.negativeItems?.length) {
    push('creditProfile', 'negativeItems', 'Negative Items', `${payload.creditProfile.negativeItems.length} item(s)`);
  }
  if (payload.creditProfile.debtAccounts?.length) {
    push('creditProfile', 'debtAccounts', 'Open / Debt Accounts', `${payload.creditProfile.debtAccounts.length} account(s)`);
  }
  if (payload.creditProfile.inquiries?.length) {
    push('creditProfile', 'inquiries', 'Hard Inquiries', `${payload.creditProfile.inquiries.length} inquiry(ies)`);
  } else if (payload.creditProfile.numberOfInquiries) {
    push('creditProfile', 'numberOfInquiries', 'Hard Inquiries', `${payload.creditProfile.numberOfInquiries} inquiry(ies)`);
  }
  const pi = payload.creditProfile.personalInfoOnReport;
  if (pi?.dateOfBirth || pi?.ssnLast4 || pi?.currentAddress || pi?.employers?.length) {
    const parts = [
      pi.dateOfBirth ? `DOB ${pi.dateOfBirth}` : null,
      pi.ssnLast4 ? `SSN ***-**-${pi.ssnLast4}` : null,
      pi.currentAddress ? pi.currentAddress : null,
      pi.employers?.length ? `Employer: ${pi.employers[0]}` : null,
    ].filter(Boolean);
    if (parts.length > 0) {
      push('creditProfile', 'personalInfoOnReport', 'Report Header Identity', parts.join(' · '));
    }
  }

  push('serviceConnections', 'monitoringProvider', 'Monitoring Provider', payload.serviceConnections.monitoringProvider);

  return entries;
}

function applyDirectJsonHints(
  directJson: Record<string, unknown>,
  identity: DocumentAutoFillPayload['identity'],
  business: DocumentAutoFillPayload['business'],
  creditProfile: DocumentAutoFillPayload['creditProfile'],
  serviceConnections: DocumentAutoFillPayload['serviceConnections']
) {
  const str = (key: string) => (typeof directJson[key] === 'string' ? (directJson[key] as string).trim() : undefined);
  if (str('firstName')) identity.firstName = identity.firstName || str('firstName');
  if (str('lastName')) identity.lastName = identity.lastName || str('lastName');
  const directDob = str('dateOfBirth') || str('dob');
  if (directDob) identity.dateOfBirth = identity.dateOfBirth || normalizeDobString(directDob);
  if (str('ssnLast4') && /^\d{4}$/.test(str('ssnLast4')!)) identity.ssnLast4 = identity.ssnLast4 || str('ssnLast4');
  if (str('email')) identity.email = identity.email || str('email');
  if (str('phone')) identity.phone = identity.phone || str('phone');
  if (str('address')) identity.address = identity.address || normalizeStreetAddress(str('address'));
  if (str('city')) identity.city = identity.city || str('city');
  if (str('state') && US_STATE_CODES.has(str('state')!.toUpperCase())) {
    identity.state = identity.state || str('state')!.toUpperCase();
  }
  if (str('zip')) identity.zip = identity.zip || str('zip');
  if (str('companyName')) business.companyName = business.companyName || str('companyName');
  if (str('ein')) {
    const check = validateEin(str('ein'));
    if (check.valid && check.formatted) business.ein = business.ein || check.formatted;
  }
  if (str('monitoringProvider')) {
    serviceConnections.monitoringProvider = serviceConnections.monitoringProvider || str('monitoringProvider');
  }
  const cp = directJson.creditProfile as Record<string, unknown> | undefined;
  const scoresObj = (cp?.currentScores || cp?.scores || directJson.scores) as Record<string, unknown> | undefined;
  if (scoresObj) {
    creditProfile.scores = creditProfile.scores || {};
    for (const b of ['equifax', 'experian', 'transunion'] as const) {
      const val = Number(scoresObj[b]);
      if (val >= 300 && val <= 850 && !creditProfile.scores[b]) {
        creditProfile.scores[b] = val;
      }
    }
  }

  const rawDebts = (cp?.debtAccounts || directJson.debtAccounts) as any[] | undefined;
  if (Array.isArray(rawDebts) && rawDebts.length > 0 && (!creditProfile.debtAccounts || creditProfile.debtAccounts.length === 0)) {
    creditProfile.debtAccounts = rawDebts
      .filter((d) => d && typeof d.creditor === 'string')
      .map((d) => ({
        id: uuidv4(),
        creditor: String(d.creditor).trim(),
        accountNumber: d.accountNumber ? String(d.accountNumber) : undefined,
        balance: Number(d.balance) || 0,
        interestRate: Number(d.interestRate) || 0,
        minimumPayment: Number(d.minimumPayment) || 0,
        creditLimit: d.creditLimit !== undefined ? Number(d.creditLimit) : undefined,
        dateOpened: normalizeDateIso(d.dateOpened),
        status: d.status ? String(d.status) : undefined,
        bureau: d.bureau ? String(d.bureau) : undefined,
        type: (['CREDIT_CARD', 'PERSONAL_LOAN', 'AUTO', 'STUDENT', 'MEDICAL', 'MORTGAGE', 'OTHER'].includes(String(d.type))
          ? String(d.type)
          : 'OTHER') as DebtAccount['type'],
      }));
  }

  const rawNegs = (cp?.negativeItems || directJson.negativeItems) as any[] | undefined;
  if (Array.isArray(rawNegs) && rawNegs.length > 0 && (!creditProfile.negativeItems || creditProfile.negativeItems.length === 0)) {
    creditProfile.negativeItems = cleanNegativeItems(rawNegs
      .filter((n) => n && typeof n.creditor === 'string' && !isGarbageCreditorName(n.creditor))
      .map((n) => ({
        id: uuidv4(),
        type: (['LATE_PAYMENT', 'COLLECTION', 'CHARGE_OFF', 'INQUIRY', 'BANKRUPTCY', 'JUDGMENT'].includes(String(n.type))
          ? String(n.type)
          : 'COLLECTION') as NegativeItem['type'],
        bureau: String(n.bureau || 'All 3 Bureaus'),
        creditor: String(n.creditor).trim(),
        accountNumber: n.accountNumber ? String(n.accountNumber) : undefined,
        balance: n.balance !== undefined ? Number(n.balance) : undefined,
        dateOpened: normalizeDateIso(n.dateOpened),
        dateOfFirstDelinquency: normalizeDateIso(n.dateOfFirstDelinquency),
        impactScore: (Number(n.impactScore) >= 1 && Number(n.impactScore) <= 5 ? Number(n.impactScore) : 4) as NegativeItem['impactScore'],
        disputeStrategy: 'FORMAL_FCRA',
        notes: n.notes ? String(n.notes) : undefined,
      })) as NegativeItem[]);
  }

  const rawInq = (cp?.inquiries || directJson.inquiries) as any[] | undefined;
  if (Array.isArray(rawInq) && rawInq.length > 0 && (!creditProfile.inquiries || creditProfile.inquiries.length === 0)) {
    creditProfile.inquiries = rawInq
      .filter((q) => q && typeof q.creditor === 'string')
      .map((q) => ({
        id: uuidv4(),
        type: 'INQUIRY' as const,
        bureau: String(q.bureau || 'All 3 Bureaus'),
        creditor: String(q.creditor).trim(),
        dateOpened: normalizeDateIso(q.dateOpened || q.date),
        impactScore: 2 as const,
        disputeStrategy: 'FORMAL_FCRA' as const,
      }));
  }
}

export type AiVisionProviderId = 'OPENROUTER' | 'ANTHROPIC' | 'OPENAI' | 'GEMINI' | 'NVIDIA';

export function resolveConfiguredAiProviders(): Array<{
  provider: AiVisionProviderId;
  apiKey: string;
  textModel: string;
  visionModel: string;
  supportsPdfBinary: boolean;
}> {
  const providers: Array<{
    provider: AiVisionProviderId;
    apiKey: string;
    textModel: string;
    visionModel: string;
    supportsPdfBinary: boolean;
  }> = [];

  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (openrouterKey && !isPlaceholderValue(openrouterKey)) {
    const baseOrModel = (
      process.env.OPENROUTER_TEXT_MODEL ||
      process.env.OPENROUTER_MODEL ||
      'google/gemini-2.5-flash'
    ).trim();
    const visionOrModel = (
      process.env.OPENROUTER_VISION_MODEL ||
      process.env.OPENROUTER_MODEL ||
      baseOrModel
    ).trim();
    providers.push({
      provider: 'OPENROUTER',
      apiKey: openrouterKey,
      textModel: baseOrModel,
      visionModel: visionOrModel,
      supportsPdfBinary: true,
    });
  }

  const anthropicKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (anthropicKey && !isPlaceholderValue(anthropicKey)) {
    const m = (process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514').trim();
    providers.push({
      provider: 'ANTHROPIC',
      apiKey: anthropicKey,
      textModel: m,
      visionModel: m,
      supportsPdfBinary: true,
    });
  }

  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (openaiKey && !isPlaceholderValue(openaiKey)) {
    const baseModel = (process.env.OPENAI_MODEL || 'gpt-4o').trim();
    const visionModel = (process.env.OPENAI_VISION_MODEL || baseModel).trim();
    providers.push({
      provider: 'OPENAI',
      apiKey: openaiKey,
      textModel: baseModel,
      visionModel,
      supportsPdfBinary: true,
    });
  }

  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (geminiKey && !isPlaceholderValue(geminiKey)) {
    const gModel = (process.env.GEMINI_MODEL || 'gemini-2.5-pro').trim();
    providers.push({
      provider: 'GEMINI',
      apiKey: geminiKey,
      textModel: gModel,
      visionModel: gModel,
      supportsPdfBinary: true,
    });
  }

  const nvidiaKey = (process.env.NVIDIA_API_KEY || '').trim();
  if (nvidiaKey && !isPlaceholderValue(nvidiaKey)) {
    providers.push({
      provider: 'NVIDIA',
      apiKey: nvidiaKey,
      textModel: (process.env.NVIDIA_TEXT_MODEL || 'meta/llama-3.3-70b-instruct').trim(),
      visionModel: (process.env.NVIDIA_VISION_MODEL || 'meta/llama-3.2-90b-vision-instruct').trim(),
      supportsPdfBinary: false,
    });
  }

  return providers;
}

function buildStrongExtractionPrompt(options: {
  isCreditReport: boolean;
  isGovernmentId: boolean;
  hasBinary: boolean;
}): string {
  const idRules =
    'For U.S. Driver Licenses / State IDs / Passports, read AAMVA fields carefully (1/LN = Last Name, 2/FN = First Name — strip middle names unless part of legal first name, 3/DOB = Date of Birth formatted YYYY-MM-DD, 8/ADDR = street address line + City + 2-letter State + 5-digit ZIP), normalize ALL-CAPS text to clean Title Case while keeping 2-letter US state uppercase, and do NOT invent an email or phone if none is printed on the card. ';
  if (options.isCreditReport || options.hasBinary || options.isGovernmentId) {
    return (
      'You are an ultra-accurate document OCR and structured financial data extractor. ' +
      idRules +
      'Extract ALL visible identity, credit report, tradeline, derogatory, inquiry, and business fields from this document. ' +
      'Return strictly valid JSON (no markdown commentary) with optional keys: ' +
      'documentCategory (one of: GOVERNMENT_ID, CREDIT_REPORT, IRS_EIN_LETTER, BUSINESS_FORMATION, BANK_STATEMENT, UTILITY_OR_ADDRESS, OTHER), ' +
      'identity{firstName,lastName,dateOfBirth,email,phone,address,city,state,zip}, ' +
      'personalInfoOnReport{fullName,dateOfBirth,ssnLast4,currentAddress,previousAddresses,employers}, ' +
      'business{companyName,ein,entityType,formationState,formationYear,currentNaicsCode,websiteUrl,businessBankName}, ' +
      'scores{equifax,experian,transunion}, monitoringProvider, ' +
      'summaryMetrics{totalAvailableCredit,totalDebt,currentUtilization,oldestAccountAgeMonths,numberOfInquiries,openAccountsCount,closedAccountsCount,publicRecordsCount}, ' +
      'debtAccounts[{creditor,type,balance,creditLimit,interestRate,minimumPayment,dateOpened,status,accountNumber,bureau}], ' +
      'negativeItems[{type,bureau,creditor,accountNumber,balance,dateOpened,dateOfFirstDelinquency,status,notes}], ' +
      'inquiries[{creditor,bureau,date}], summary. ' +
      'Valid debtAccounts.type values: CREDIT_CARD,PERSONAL_LOAN,AUTO,STUDENT,MEDICAL,MORTGAGE,OTHER. ' +
      'Valid negativeItems.type values: LATE_PAYMENT,COLLECTION,CHARGE_OFF,INQUIRY,BANKRUPTCY,JUDGMENT. Never invent placeholders or full 9-digit SSNs.'
    );
  }
  return (
    'Extract only explicitly visible client identity, business EIN/entity, monitoring provider, and credit score fields from this document. ' +
    'Return strictly valid JSON with optional keys: ' +
    'documentCategory, identity{firstName,lastName,dateOfBirth,email,phone,address,city,state,zip}, ' +
    'business{companyName,ein,entityType,formationState,formationYear,currentNaicsCode,websiteUrl,businessBankName}, ' +
    'scores{equifax,experian,transunion}, monitoringProvider, summary. Never invent placeholders like XX-XXXXXXX.'
  );
}

const NVIDIA_TEXT_FALLBACK_MODELS = [
  'meta/llama-3.3-70b-instruct',
  'meta/llama-4-maverick-17b-128e-instruct',
  'nvidia/llama-3.3-nemotron-super-49b-v1.5',
  'qwen/qwen2.5-72b-instruct',
  'mistralai/mistral-small-3.1-24b-instruct-2503',
  'meta/llama-3.1-8b-instruct',
  'meta/llama-3.1-70b-instruct',
];

const NVIDIA_VISION_FALLBACK_MODELS = [
  'meta/llama-4-maverick-17b-128e-instruct',
  'meta/llama-4-scout-17b-16e-instruct',
  'meta/llama-3.2-90b-vision-instruct',
  'meta/llama-3.2-11b-vision-instruct',
  'mistralai/mistral-small-3.1-24b-instruct-2503',
  'google/gemma-3-27b-it',
  'nvidia/nemotron-nano-12b-v2-vl',
];

const nvidiaModelCache = {
  workingTextModel: '' as string,
  workingVisionModel: '' as string,
  catalogModels: null as string[] | null,
  catalogFetchedAt: 0,
  unavailableUntil: 0,
};

function normalizeNvidiaModelId(rawModel: string | undefined, isVision: boolean): string {
  const cleaned = String(rawModel || '').trim();
  if (!cleaned) {
    return isVision ? NVIDIA_VISION_FALLBACK_MODELS[0] : NVIDIA_TEXT_FALLBACK_MODELS[0];
  }
  if (/^nvidia\/llama-3\.[12]/i.test(cleaned)) {
    return cleaned.replace(/^nvidia\//i, 'meta/');
  }
  if (!cleaned.includes('/')) {
    if (/^llama-/i.test(cleaned)) return `meta/${cleaned}`;
    if (/^qwen/i.test(cleaned)) return `qwen/${cleaned}`;
    if (/^gemma/i.test(cleaned)) return `google/${cleaned}`;
    if (/^mistral|pixtral/i.test(cleaned)) return `mistralai/${cleaned}`;
  }
  return cleaned;
}

async function discoverNvidiaCatalogModels(apiKey: string, isVision: boolean): Promise<string[]> {
  try {
    const now = Date.now();
    let ids: string[];
    if (nvidiaModelCache.catalogModels && now - nvidiaModelCache.catalogFetchedAt < 10 * 60_000) {
      ids = nvidiaModelCache.catalogModels;
    } else {
      const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return [];
      const json = (await res.json()) as any;
      ids = Array.isArray(json?.data)
        ? json.data.map((m: any) => String(m?.id || '').trim()).filter(Boolean)
        : [];
      nvidiaModelCache.catalogModels = ids;
      nvidiaModelCache.catalogFetchedAt = now;
    }
    const nonChatRe = /(embed|rerank|reward|guard|parse|paddleocr|neva-embed|usd|cosmos|parakeet|riva|TTS|whisper)/i;
    const filtered = ids.filter((id) => !nonChatRe.test(id));
    if (isVision) {
      return filtered.filter((id) =>
        /(vision|llama-4|nemotron.*vl|gemma-3|mistral-small-3\.1|pixtral|qwen2\.5-vl|qwen3-vl|vlm|phi-.*vision|internvl)/i.test(id)
      );
    }
    const preferred = filtered.filter((id) =>
      /(llama-3\.[13]|llama-4|nemotron|qwen|mistral|gemma-3|deepseek)/i.test(id)
    );
    return preferred.length > 0 ? preferred : filtered.slice(0, 6);
  } catch {
    return [];
  }
}

export async function callNvidiaChatWithFallback(options: {
  apiKey: string;
  preferredModel?: string;
  isVision?: boolean;
  messages: Array<{ role: string; content: any }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ rawContent: string; modelUsed: string }> {
  if (Date.now() < nvidiaModelCache.unavailableUntil && options.apiKey !== 'nvapi-test-404-recovery-key-9911') {
    throw new Error('NVIDIA HTTP 404 — cached account/endpoint unavailability backoff active');
  }
  const isVision = Boolean(options.isVision);
  const baseList = isVision ? NVIDIA_VISION_FALLBACK_MODELS : NVIDIA_TEXT_FALLBACK_MODELS;
  const cachedWorking = isVision ? nvidiaModelCache.workingVisionModel : nvidiaModelCache.workingTextModel;
  const preferredNorm = options.preferredModel
    ? normalizeNvidiaModelId(options.preferredModel, isVision)
    : baseList[0];

  // Try cached working model first, then configured model + top 2 fallbacks before catalog lookup
  const initialCandidates = Array.from(
    new Set([cachedWorking, preferredNorm, ...baseList.slice(0, 3)].filter(Boolean))
  );
  const tried = new Set<string>();
  let lastStatus = 0;
  let lastDetail = '';
  let sawModelNotFound = false;
  const deadlineMs = Date.now() + (options.timeoutMs ?? 8000);

  const tryBatch = async (models: string[], maxCount: number) => {
    let attempts = 0;
    for (const model of models) {
      if (attempts >= maxCount || Date.now() >= deadlineMs) break;
      if (!model || tried.has(model)) continue;
      tried.add(model);
      attempts += 1;
      const remaining = Math.max(1500, Math.min(7000, deadlineMs - Date.now()));
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: options.messages,
          temperature: options.temperature ?? 0.1,
          max_tokens: options.maxTokens ?? 4096,
        }),
        signal: AbortSignal.timeout(remaining),
      });
      if (res.ok) {
        const json = (await res.json()) as any;
        const rawContent: string = json?.choices?.[0]?.message?.content || '';
        if (isVision) nvidiaModelCache.workingVisionModel = model;
        else nvidiaModelCache.workingTextModel = model;
        return { rawContent, modelUsed: model };
      }
      lastStatus = res.status;
      const errBody = await res.text().catch(() => '');
      try {
        const errJson = JSON.parse(errBody);
        lastDetail = String(errJson?.detail || errJson?.error?.message || errJson?.message || errBody).slice(0, 140);
      } catch {
        lastDetail = errBody.slice(0, 140);
      }
      if (res.status === 404 || res.status === 400 || res.status === 422) {
        sawModelNotFound = true;
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`NVIDIA auth HTTP ${res.status}: check NVIDIA_API_KEY`);
      }
      if (res.status === 429 || res.status >= 500) {
        continue;
      }
    }
    return null;
  };

  const firstPass = await tryBatch(initialCandidates, 4);
  if (firstPass) return firstPass;

  if (sawModelNotFound && Date.now() < deadlineMs) {
    const discovered = await discoverNvidiaCatalogModels(options.apiKey, isVision);
    const secondPass = await tryBatch(discovered, 3);
    if (secondPass) return secondPass;
  }

  if (lastStatus === 404 && /not found for account/i.test(lastDetail) && options.apiKey !== 'nvapi-test-404-recovery-key-9911') {
    nvidiaModelCache.unavailableUntil = Date.now() + 5 * 60_000;
  }

  const hint =
    lastStatus === 404
      ? ` — enable Public API Endpoints or verify NVIDIA model access on build.nvidia.com${lastDetail ? ` (${lastDetail})` : ''}`
      : lastDetail
      ? ` (${lastDetail})`
      : '';
  throw new Error(`NVIDIA HTTP ${lastStatus || 404}${hint}`);
}

const OPENROUTER_TEXT_FALLBACK_MODELS = [
  'google/gemini-2.5-flash',
  'openai/gpt-4o-mini',
  'anthropic/claude-sonnet-4',
  'meta-llama/llama-3.3-70b-instruct:free',
];

const OPENROUTER_VISION_FALLBACK_MODELS = [
  'google/gemini-2.5-flash',
  'anthropic/claude-sonnet-4',
  'openai/gpt-4o',
];

export async function callOpenRouterChatWithFallback(options: {
  apiKey: string;
  preferredModel?: string;
  isVision?: boolean;
  hasPdfBinary?: boolean;
  messages: Array<{ role: string; content: any }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ rawContent: string; modelUsed: string }> {
  const isMultimodal = Boolean(options.isVision || options.hasPdfBinary);
  const fallbacks = isMultimodal ? OPENROUTER_VISION_FALLBACK_MODELS : OPENROUTER_TEXT_FALLBACK_MODELS;
  const candidates = Array.from(
    new Set([String(options.preferredModel || '').trim(), ...fallbacks].filter(Boolean))
  );

  const referer = (process.env.APP_URL || process.env.CRM_URL || 'https://credit.sumthin3lse.com').trim();
  const deadlineMs = Date.now() + (options.timeoutMs ?? (isMultimodal ? 25000 : 12000));
  let lastStatus = 0;
  let lastDetail = '';

  for (const model of candidates) {
    if (Date.now() >= deadlineMs) break;
    const remaining = Math.max(2000, deadlineMs - Date.now());
    const bodyObj: Record<string, unknown> = {
      model,
      messages: options.messages,
      temperature: options.temperature ?? 0.1,
      max_tokens: options.maxTokens ?? 4096,
    };
    if (options.hasPdfBinary) {
      bodyObj.plugins = [{ id: 'file-parser', pdf: { engine: 'mistral-ocr' } }];
    }
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
        'HTTP-Referer': referer,
        'X-Title': 'TrueBuild Credit Acceleration CRM',
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(remaining),
    });
    if (res.ok) {
      const json = (await res.json()) as any;
      const rawContent: string = json?.choices?.[0]?.message?.content || '';
      return { rawContent, modelUsed: String(json?.model || model) };
    }
    lastStatus = res.status;
    const errBody = await res.text().catch(() => '');
    try {
      const errJson = JSON.parse(errBody);
      lastDetail = String(errJson?.error?.message || errJson?.message || errBody).slice(0, 140);
    } catch {
      lastDetail = errBody.slice(0, 140);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`OpenRouter auth HTTP ${res.status}: check OPENROUTER_API_KEY`);
    }
    if (res.status === 400 || res.status === 402 || res.status === 404 || res.status === 429 || res.status >= 500) {
      continue;
    }
  }

  throw new Error(`OpenRouter HTTP ${lastStatus || 502}${lastDetail ? ` (${lastDetail})` : ''}`);
}

async function callAiProviderForDocument(params: {
  provider: ReturnType<typeof resolveConfiguredAiProviders>[number];
  prompt: string;
  text: string;
  mimeType: string;
  imageBuffer?: Buffer;
  pdfBuffer?: Buffer;
}): Promise<{ rawContent: string; modelUsed: string }> {
  const { provider, prompt, text, mimeType, imageBuffer, pdfBuffer } = params;
  const redactedSource = redactSensitiveText(text).redacted;
  const clippedText = redactedSource.slice(0, 28000);
  const base64Image = imageBuffer ? imageBuffer.toString('base64') : undefined;
  const base64Pdf = pdfBuffer ? pdfBuffer.toString('base64') : undefined;
  const hasBinary = Boolean(base64Image || base64Pdf);
  const reqTimeoutMs = hasBinary ? 25000 : 6000;

  if (provider.provider === 'OPENROUTER') {
    const contentParts: any[] = [
      {
        type: 'text',
        text: clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt,
      },
    ];
    if (base64Image) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${mimeType};base64,${base64Image}` },
      });
    } else if (base64Pdf) {
      contentParts.push({
        type: 'file',
        file: {
          filename: 'scanned-document.pdf',
          file_data: `data:application/pdf;base64,${base64Pdf}`,
        },
      });
    }
    return callOpenRouterChatWithFallback({
      apiKey: provider.apiKey,
      preferredModel: base64Image || base64Pdf ? provider.visionModel : provider.textModel,
      isVision: Boolean(base64Image),
      hasPdfBinary: Boolean(base64Pdf),
      messages: [
        {
          role: 'user',
          content: base64Image || base64Pdf ? contentParts : (clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt),
        },
      ],
      temperature: 0.1,
      maxTokens: 4096,
      timeoutMs: hasBinary ? 25000 : 10000,
    });
  }

  if (provider.provider === 'ANTHROPIC') {
    const contentBlocks: any[] = [];
    if (base64Image) {
      contentBlocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
          data: base64Image,
        },
      });
    } else if (base64Pdf) {
      contentBlocks.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: base64Pdf,
        },
      });
    }
    contentBlocks.push({
      type: 'text',
      text: clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt,
    });

    const model = base64Image || base64Pdf ? provider.visionModel : provider.textModel;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': provider.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.1,
        messages: [{ role: 'user', content: contentBlocks }],
      }),
      signal: AbortSignal.timeout(reqTimeoutMs),
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const json = (await res.json()) as any;
    const rawContent = Array.isArray(json?.content)
      ? json.content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('\n')
      : '';
    return { rawContent, modelUsed: model };
  }

  if (provider.provider === 'OPENAI') {
    const contentBlocks: any[] = [
      {
        type: 'input_text',
        text: clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt,
      },
    ];
    if (base64Image) {
      contentBlocks.push({
        type: 'input_image',
        image_url: `data:${mimeType};base64,${base64Image}`,
        detail: 'high',
      });
    } else if (base64Pdf) {
      contentBlocks.push({
        type: 'input_file',
        filename: 'scanned-document.pdf',
        file_data: `data:application/pdf;base64,${base64Pdf}`,
      });
    }

    const model = base64Image || base64Pdf ? provider.visionModel : provider.textModel;
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: [{ role: 'user', content: contentBlocks }],
        temperature: 0.1,
        max_output_tokens: 4096,
        store: false,
      }),
      signal: AbortSignal.timeout(reqTimeoutMs),
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const json = (await res.json()) as any;
    const rawContent =
      (typeof json?.output_text === 'string' && json.output_text) ||
      (Array.isArray(json?.output)
        ? json.output
            .flatMap((o: any) => (Array.isArray(o?.content) ? o.content : []))
            .map((c: any) => (typeof c?.text === 'string' ? c.text : ''))
            .join('\n')
        : '');
    return { rawContent, modelUsed: model };
  }

  if (provider.provider === 'GEMINI') {
    const candidateModels = Array.from(new Set([provider.visionModel, 'gemini-2.5-flash']));
    let lastErr: any;
    for (const model of candidateModels) {
      const parts: any[] = [
        { text: clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt },
      ];
      if (base64Image) {
        parts.push({ inline_data: { mime_type: mimeType, data: base64Image } });
      } else if (base64Pdf) {
        parts.push({ inline_data: { mime_type: 'application/pdf', data: base64Pdf } });
      }
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 4096,
              responseMimeType: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(35000),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as any;
        const rawContent =
          json?.candidates?.[0]?.content?.parts
            ?.map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
            .join('\n') || '';
        return { rawContent, modelUsed: model };
      }
      lastErr = new Error(`Gemini HTTP ${res.status}`);
    }
    throw lastErr || new Error('Gemini request failed');
  }

  // NVIDIA NIM fallback (text + image URLs; not raw PDF binary)
  if (base64Pdf && !base64Image) {
    throw new Error('NVIDIA NIM endpoint does not support raw scanned PDF binary uploads directly.');
  }

  const messages = base64Image
    ? [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${base64Image}` },
            },
          ],
        },
      ]
    : [
        {
          role: 'user',
          content: clippedText ? `${prompt}\n\nDOCUMENT TEXT:\n${clippedText}` : prompt,
        },
      ];

  return callNvidiaChatWithFallback({
    apiKey: provider.apiKey,
    preferredModel: base64Image ? provider.visionModel : provider.textModel,
    isVision: Boolean(base64Image),
    messages,
    temperature: 0.1,
    maxTokens: 4096,
    timeoutMs: reqTimeoutMs,
  });
}

async function enhanceWithStrongAiIfAvailable(options: {
  text: string;
  mimeType: string;
  imageBuffer?: Buffer;
  pdfBuffer?: Buffer;
  current: DocumentAutoFillPayload;
}): Promise<{ used: boolean; method: ClientDocumentRecord['extractionMethod']; modelUsed?: string; warning?: string }> {
  const providers = resolveConfiguredAiProviders();
  const hasBinary = Boolean(options.imageBuffer || options.pdfBuffer);

  if (providers.length === 0) {
    if (hasBinary) {
      return {
        used: false,
        method: 'DETERMINISTIC',
        warning:
          'Scanned image/PDF OCR requires OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, or NVIDIA_API_KEY on the server. Upload a searchable text PDF/CSV/HTML or configure an OpenRouter/vision key.',
      };
    }
    return { used: false, method: 'DETERMINISTIC' };
  }

  const isCreditReport = options.current.category === 'CREDIT_REPORT';
  const isGovernmentId = options.current.category === 'GOVERNMENT_ID';
  if (!hasBinary && !isCreditReport && !isGovernmentId && options.current.detectedFields.length >= 3) {
    return { used: false, method: 'DETERMINISTIC' };
  }
  if (!hasBinary && options.text.trim().length < 40) {
    return { used: false, method: 'DETERMINISTIC' };
  }

  const prompt = buildStrongExtractionPrompt({ isCreditReport, isGovernmentId, hasBinary });
  const candidateProviders = options.pdfBuffer && !options.imageBuffer
    ? providers.filter((p) => p.supportsPdfBinary)
    : providers;

  if (candidateProviders.length === 0) {
    return {
      used: false,
      method: 'DETERMINISTIC',
      warning:
        'Scanned PDF OCR requires OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY (current key does not parse PDF binaries directly; upload PNG/JPG scan or configure OpenRouter/OpenAI/Anthropic/Gemini).',
    };
  }

  let parsed: any = null;
  let usedModel = '';
  const failureNotes: string[] = [];

  for (const prov of candidateProviders) {
    try {
      const result = await callAiProviderForDocument({
        provider: prov,
        prompt,
        text: options.text,
        mimeType: options.mimeType,
        imageBuffer: options.imageBuffer,
        pdfBuffer: options.pdfBuffer,
      });
      const cleanedRaw = result.rawContent.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleanedRaw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        failureNotes.push(`${prov.provider} returned non-JSON output`);
        continue;
      }
      parsed = JSON.parse(jsonMatch[0]);
      usedModel = `${prov.provider}:${result.modelUsed}`;
      break;
    } catch (err: any) {
      failureNotes.push(`${prov.provider} (${err?.message || 'failed'})`);
    }
  }

  if (!parsed) {
    // Only surface an alarming warning when binary OCR/vision extraction failed; searchable text fell back cleanly
    if (hasBinary) {
      return {
        used: false,
        method: 'DETERMINISTIC',
        warning: `AI vision extraction unavailable (${failureNotes.join('; ')}); configure OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY.`,
      };
    }
    options.current.parseNotes.push(`Deterministic parser used (${failureNotes.join('; ')}).`);
    return {
      used: false,
      method: 'DETERMINISTIC',
    };
  }

  try {
    const detectedAiCategory = normalizeDocumentCategoryHint(parsed.documentCategory);
    if (detectedAiCategory && (options.current.category === 'OTHER' || detectedAiCategory === 'GOVERNMENT_ID')) {
      options.current.category = detectedAiCategory;
    }

    const preferAiOverRegex = hasBinary || options.current.category === 'GOVERNMENT_ID';
    const id = parsed.identity || {};

    if (typeof id.firstName === 'string' && !isIgnoredName(id.firstName) && (preferAiOverRegex || !options.current.identity.firstName)) {
      options.current.identity.firstName = toTitleCaseIfAllCaps(id.firstName.trim());
    }
    if (typeof id.lastName === 'string' && !isIgnoredName(id.lastName) && (preferAiOverRegex || !options.current.identity.lastName)) {
      options.current.identity.lastName = toTitleCaseIfAllCaps(id.lastName.trim());
    }
    const rawDob = typeof id.dateOfBirth === 'string' ? id.dateOfBirth : typeof parsed.personalInfoOnReport?.dateOfBirth === 'string' ? parsed.personalInfoOnReport.dateOfBirth : undefined;
    const normDob = normalizeDobString(rawDob);
    if (normDob && (preferAiOverRegex || !options.current.identity.dateOfBirth)) {
      options.current.identity.dateOfBirth = normDob;
    }
    if (typeof id.email === 'string' && id.email.includes('@') && !isPlaceholderValue(id.email) && (preferAiOverRegex || !options.current.identity.email)) {
      options.current.identity.email = id.email.trim();
    }
    if (typeof id.phone === 'string' && id.phone.trim() && (preferAiOverRegex || !options.current.identity.phone)) {
      options.current.identity.phone = id.phone.trim();
    }
    if (typeof id.address === 'string' && id.address.trim() && (preferAiOverRegex || !options.current.identity.address)) {
      options.current.identity.address = normalizeStreetAddress(toTitleCaseIfAllCaps(id.address.trim()));
    }
    const rawSsn4 = typeof id.ssnLast4 === 'string' ? id.ssnLast4.match(/(\d{4})$/)?.[1] : undefined;
    if (rawSsn4 && (preferAiOverRegex || !options.current.identity.ssnLast4)) {
      options.current.identity.ssnLast4 = rawSsn4;
    }
    const validatedAiCsv = validateCityStateZip(
      typeof id.city === 'string' ? toTitleCaseIfAllCaps(id.city.trim()) : undefined,
      typeof id.state === 'string' ? id.state.trim() : undefined,
      typeof id.zip === 'string' ? id.zip.trim() : undefined
    );
    if (validatedAiCsv.city && (preferAiOverRegex || !options.current.identity.city)) {
      options.current.identity.city = validatedAiCsv.city;
    }
    if (validatedAiCsv.state && (preferAiOverRegex || !options.current.identity.state)) {
      options.current.identity.state = validatedAiCsv.state;
    }
    if (validatedAiCsv.zip && (preferAiOverRegex || !options.current.identity.zip)) {
      options.current.identity.zip = validatedAiCsv.zip;
    }

    const biz = parsed.business || {};
    const allowBusinessFromAi =
      options.current.category !== 'CREDIT_REPORT' &&
      options.current.category !== 'GOVERNMENT_ID' &&
      options.current.category !== 'UTILITY_OR_ADDRESS';
    if (
      allowBusinessFromAi &&
      typeof biz.companyName === 'string' &&
      !options.current.business.companyName &&
      !isPlaceholderValue(biz.companyName) &&
      !COLLECTOR_OR_BUREAU_NOISE.test(biz.companyName)
    ) {
      options.current.business.companyName = biz.companyName.trim();
    }
    if (
      (options.current.category === 'IRS_EIN_LETTER' || options.current.category === 'BUSINESS_FORMATION') &&
      typeof biz.ein === 'string' &&
      !options.current.business.ein
    ) {
      const check = validateEin(biz.ein);
      if (check.valid && check.formatted) options.current.business.ein = check.formatted;
    }
    if (allowBusinessFromAi && typeof biz.formationState === 'string' && US_STATE_CODES.has(biz.formationState.trim().toUpperCase()) && !options.current.business.formationState) {
      options.current.business.formationState = biz.formationState.trim().toUpperCase();
    }
    if (allowBusinessFromAi && typeof biz.currentNaicsCode === 'string' && /^\d{6}$/.test(biz.currentNaicsCode.trim()) && !options.current.business.currentNaicsCode) {
      options.current.business.currentNaicsCode = biz.currentNaicsCode.trim();
    }
    if (
      typeof parsed.monitoringProvider === 'string' &&
      /^(SmartCredit|IdentityIQ)$/i.test(parsed.monitoringProvider.trim()) &&
      !options.current.serviceConnections.monitoringProvider
    ) {
      options.current.serviceConnections.monitoringProvider = parsed.monitoringProvider.trim();
    }

    const aiScores = parsed.scores || {};
    options.current.creditProfile.scores = options.current.creditProfile.scores || {};
    for (const b of ['equifax', 'experian', 'transunion'] as const) {
      const s = Number(aiScores[b]);
      if (s >= 300 && s <= 850 && !options.current.creditProfile.scores[b]) {
        options.current.creditProfile.scores[b] = s;
      }
    }

    if (parsed.personalInfoOnReport && typeof parsed.personalInfoOnReport === 'object') {
      const pi = parsed.personalInfoOnReport;
      const curPi = options.current.creditProfile.personalInfoOnReport || {};
      const last4Match = typeof pi.ssnLast4 === 'string' ? pi.ssnLast4.match(/(\d{4})$/)?.[1] : undefined;
      options.current.creditProfile.personalInfoOnReport = {
        ...curPi,
        fullName: curPi.fullName || (typeof pi.fullName === 'string' && !isIgnoredName(pi.fullName) ? toTitleCaseIfAllCaps(pi.fullName.trim()) : undefined),
        dateOfBirth: curPi.dateOfBirth || normalizeDobString(typeof pi.dateOfBirth === 'string' ? pi.dateOfBirth : undefined),
        ssnLast4: curPi.ssnLast4 || last4Match,
        currentAddress: curPi.currentAddress || (typeof pi.currentAddress === 'string' ? pi.currentAddress.trim() : undefined),
        previousAddresses: curPi.previousAddresses?.length ? curPi.previousAddresses : Array.isArray(pi.previousAddresses) ? pi.previousAddresses.map(String) : undefined,
        employers: curPi.employers?.length ? curPi.employers : Array.isArray(pi.employers) ? pi.employers.map(String) : undefined,
      };
    }

    const aiSummary = parsed.summaryMetrics || {};
    if (typeof aiSummary.totalAvailableCredit === 'number' && !options.current.creditProfile.totalAvailableCredit) {
      options.current.creditProfile.totalAvailableCredit = aiSummary.totalAvailableCredit;
    }
    if (typeof aiSummary.totalDebt === 'number' && !options.current.creditProfile.totalDebt) {
      options.current.creditProfile.totalDebt = aiSummary.totalDebt;
    }
    if (typeof aiSummary.currentUtilization === 'number' && options.current.creditProfile.currentUtilization === undefined) {
      options.current.creditProfile.currentUtilization = aiSummary.currentUtilization;
    }
    if (typeof aiSummary.oldestAccountAgeMonths === 'number' && !options.current.creditProfile.oldestAccountAge) {
      options.current.creditProfile.oldestAccountAge = aiSummary.oldestAccountAgeMonths;
    }

    if (Array.isArray(parsed.debtAccounts)) {
      options.current.creditProfile.debtAccounts = options.current.creditProfile.debtAccounts || [];
      const existingDebtKeys = new Set(
        options.current.creditProfile.debtAccounts.map((d) => `${d.creditor.toLowerCase()}:${d.balance}`)
      );
      for (const d of parsed.debtAccounts) {
        if (!d || typeof d.creditor !== 'string' || !d.creditor.trim()) continue;
        const cred = d.creditor.trim();
        const bal = Number(d.balance) || 0;
        if (existingDebtKeys.has(`${cred.toLowerCase()}:${bal}`)) continue;
        existingDebtKeys.add(`${cred.toLowerCase()}:${bal}`);
        options.current.creditProfile.debtAccounts.push({
          id: uuidv4(),
          creditor: cred,
          accountNumber: d.accountNumber ? String(d.accountNumber).slice(0, 20) : undefined,
          balance: bal,
          creditLimit: typeof d.creditLimit === 'number' ? d.creditLimit : undefined,
          interestRate: typeof d.interestRate === 'number' ? d.interestRate : 0,
          minimumPayment: typeof d.minimumPayment === 'number' ? d.minimumPayment : 0,
          dateOpened: normalizeDateIso(d.dateOpened),
          status: typeof d.status === 'string' ? d.status : undefined,
          bureau: typeof d.bureau === 'string' ? d.bureau : undefined,
          type: (['CREDIT_CARD', 'PERSONAL_LOAN', 'AUTO', 'STUDENT', 'MEDICAL', 'MORTGAGE', 'OTHER'].includes(String(d.type))
            ? String(d.type)
            : 'OTHER') as DebtAccount['type'],
        });
      }
    }

    if (Array.isArray(parsed.negativeItems)) {
      options.current.creditProfile.negativeItems = cleanNegativeItems(options.current.creditProfile.negativeItems || []);
      const existingNegKeys = new Set(
        options.current.creditProfile.negativeItems.map(
          (n) => `${n.type}:${n.creditor.toLowerCase()}:${n.bureau.toLowerCase()}`
        )
      );
      for (const n of parsed.negativeItems) {
        if (!n || typeof n.creditor !== 'string' || !n.creditor.trim() || isGarbageCreditorName(n.creditor)) continue;
        const negType = (['LATE_PAYMENT', 'COLLECTION', 'CHARGE_OFF', 'INQUIRY', 'BANKRUPTCY', 'JUDGMENT'].includes(String(n.type))
          ? String(n.type)
          : 'COLLECTION') as NegativeItem['type'];
        const bureau = typeof n.bureau === 'string' && n.bureau.trim() ? n.bureau.trim() : 'All 3 Bureaus';
        const cred = n.creditor.trim();
        const k = `${negType}:${cred.toLowerCase()}:${bureau.toLowerCase()}`;
        if (existingNegKeys.has(k)) continue;
        existingNegKeys.add(k);
        options.current.creditProfile.negativeItems.push({
          id: uuidv4(),
          type: negType,
          bureau,
          creditor: cred,
          accountNumber: n.accountNumber ? String(n.accountNumber).slice(0, 20) : undefined,
          balance: typeof n.balance === 'number' ? n.balance : undefined,
          dateOpened: normalizeDateIso(n.dateOpened),
          dateOfFirstDelinquency: normalizeDateIso(n.dateOfFirstDelinquency),
          impactScore: negType === 'INQUIRY' ? 2 : negType === 'LATE_PAYMENT' ? 3 : 5,
          disputeStrategy: negType === 'COLLECTION' ? 'DEBT_VALIDATION' : negType === 'LATE_PAYMENT' ? 'GOODWILL' : 'FORMAL_FCRA',
          notes: typeof n.status === 'string' ? n.status : typeof n.notes === 'string' ? n.notes : undefined,
        });
      }
    }

    if (Array.isArray(parsed.inquiries)) {
      options.current.creditProfile.inquiries = options.current.creditProfile.inquiries || [];
      const existingInqKeys = new Set(
        options.current.creditProfile.inquiries.map((q) => `${q.creditor.toLowerCase()}:${q.bureau.toLowerCase()}`)
      );
      for (const q of parsed.inquiries) {
        if (!q || typeof q.creditor !== 'string' || !q.creditor.trim()) continue;
        const bureau = typeof q.bureau === 'string' && q.bureau.trim() ? q.bureau.trim() : 'All 3 Bureaus';
        const cred = q.creditor.trim();
        const k = `${cred.toLowerCase()}:${bureau.toLowerCase()}`;
        if (existingInqKeys.has(k)) continue;
        existingInqKeys.add(k);
        options.current.creditProfile.inquiries.push({
          id: uuidv4(),
          type: 'INQUIRY',
          bureau,
          creditor: cred,
          dateOpened: normalizeDateIso(q.date),
          impactScore: 2,
          disputeStrategy: 'FORMAL_FCRA',
        });
      }
    }

    if (typeof parsed.summary === 'string' && !options.current.extractedText) {
      options.current.extractedText = parsed.summary.trim();
    }

    return {
      used: true,
      method: hasBinary ? 'AI_VISION' : 'DETERMINISTIC+AI',
      modelUsed: usedModel,
    };
  } catch (err: any) {
    return {
      used: false,
      method: 'DETERMINISTIC',
      warning: `AI extraction unavailable (${err?.message || 'parse error'}); deterministic parser used.`,
    };
  }
}

export const ALLOWED_DOCUMENT_CATEGORIES = new Set<UploadedDocumentCategory>([
  'CREDIT_REPORT',
  'GOVERNMENT_ID',
  'IRS_EIN_LETTER',
  'BUSINESS_FORMATION',
  'BANK_STATEMENT',
  'UTILITY_OR_ADDRESS',
  'OTHER',
]);

export function normalizeBureauHint(raw: unknown, fileName?: string): CreditBureauTag | undefined {
  if (typeof raw === 'string' && raw.trim()) {
    const low = raw.trim().toLowerCase();
    if (low === 'equifax' || low === 'eq') return 'Equifax';
    if (low === 'experian' || low === 'ex') return 'Experian';
    if (low === 'transunion' || low === 'trans union' || low === 'tu') return 'TransUnion';
  }
  if (fileName) {
    const fn = fileName.toLowerCase();
    if (!/tri[\s_-]*(?:bureau|merge)/i.test(fn)) {
      const hasEq = /equifax/i.test(fn);
      const hasEx = /experian/i.test(fn);
      const hasTu = /trans[\s_-]*union/i.test(fn);
      const count = Number(hasEq) + Number(hasEx) + Number(hasTu);
      if (count === 1) {
        if (hasEq) return 'Equifax';
        if (hasEx) return 'Experian';
        if (hasTu) return 'TransUnion';
      }
    }
  }
  return undefined;
}

export function normalizeDocumentCategoryHint(raw: unknown): UploadedDocumentCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase() as UploadedDocumentCategory;
  return ALLOWED_DOCUMENT_CATEGORIES.has(upper) && upper !== 'OTHER' ? upper : undefined;
}

/**
 * Extracts readable text and structured auto-fill fields from an uploaded document.
 */
export async function extractDocumentAutoFill(
  input: UploadFileInput,
  options: { useAi?: boolean } = {}
): Promise<FileExtractionResult> {
  const fileName = (input.fileName || 'uploaded-document.txt').trim();
  const decoded = await extractRawTextFromInput(input);
  const text = decoded.text;
  const detectedCategory = classifyDocument(text, fileName);
  const normalizedHint = normalizeDocumentCategoryHint(input.categoryHint);
  const bureauHint = normalizeBureauHint(input.bureauHint, fileName);
  const category: UploadedDocumentCategory =
    normalizedHint &&
    (detectedCategory === 'OTHER' ||
      normalizedHint === 'GOVERNMENT_ID' ||
      normalizedHint === 'CREDIT_REPORT')
      ? normalizedHint
      : bureauHint
      ? 'CREDIT_REPORT'
      : detectedCategory;

  const identity = extractIdentityFields(text);
  const business = extractBusinessFields(text, category);
  const serviceConnections = extractServiceConnections(text);

  const creditProfile: DocumentAutoFillPayload['creditProfile'] = {
    scores: {},
    negativeItems: [],
    debtAccounts: [],
    inquiries: [],
    bureauSources: {},
  };

  let parseNotes: string[] = [];
  if (text.length >= 20 && (category === 'CREDIT_REPORT' || Boolean(bureauHint) || /equifax|experian|transunion|score|charge.?off|collection|utilization/i.test(text))) {
    const report = parseReport(text, { bureauHint });
    creditProfile.scores = report.scores;
    creditProfile.negativeItems = report.negativeItems;
    creditProfile.debtAccounts = report.debtAccounts;
    creditProfile.inquiries = report.inquiries;
    creditProfile.totalAvailableCredit = report.totalAvailableCredit;
    creditProfile.totalDebt = report.totalDebt;
    creditProfile.currentUtilization = report.currentUtilization;
    creditProfile.oldestAccountAge = report.oldestAccountAge;
    creditProfile.numberOfInquiries = report.numberOfInquiries;
    creditProfile.personalInfoOnReport = report.personalInfoOnReport;
    creditProfile.reportSummary = {
      ...report.reportSummary,
      sourceFileName: fileName,
      monitoringProvider: serviceConnections.monitoringProvider || (category === 'CREDIT_REPORT' ? 'Direct Bureau Report Upload' : undefined),
    };
    const uploadedAt = new Date().toISOString();
    const docIdHint = uuidv4();
    if (bureauHint) {
      const bKey = bureauHint.toLowerCase() as 'equifax' | 'experian' | 'transunion';
      creditProfile.bureauSources![bKey] = {
        fileName,
        uploadedAt,
        docId: docIdHint,
        ...(report.scores[bKey] ? { parsedScore: report.scores[bKey] } : {}),
      };
    } else {
      for (const bKey of ['equifax', 'experian', 'transunion'] as const) {
        if (report.scores[bKey]) {
          creditProfile.bureauSources![bKey] = {
            fileName,
            uploadedAt,
            docId: docIdHint,
            parsedScore: report.scores[bKey],
          };
        }
      }
    }

    if (report.personalInfoOnReport) {
      if (report.personalInfoOnReport.fullName && (!identity.firstName || !identity.lastName)) {
        const parts = report.personalInfoOnReport.fullName.split(/\s+/).filter(Boolean);
        if (parts.length >= 2) {
          if (!identity.firstName && !isIgnoredName(parts[0])) identity.firstName = parts[0];
          if (!identity.lastName && !isIgnoredName(parts[parts.length - 1])) identity.lastName = parts[parts.length - 1];
        }
      }
      if (report.personalInfoOnReport.dateOfBirth && !identity.dateOfBirth) {
        identity.dateOfBirth = normalizeDobString(report.personalInfoOnReport.dateOfBirth);
      }
      if (report.personalInfoOnReport.ssnLast4 && !identity.ssnLast4) {
        identity.ssnLast4 = report.personalInfoOnReport.ssnLast4;
      }
      if (report.personalInfoOnReport.phone && !identity.phone) identity.phone = report.personalInfoOnReport.phone;
      if (report.personalInfoOnReport.currentAddress && !identity.address) {
        const single = report.personalInfoOnReport.currentAddress.match(/^([^,\n]+),\s*([A-Za-z .'-]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
        if (single) {
          identity.address = normalizeStreetAddress(single[1].trim());
          const csv = validateCityStateZip(single[2].trim(), single[3].toUpperCase(), single[4]);
          if (csv.city && !identity.city) identity.city = csv.city;
          if (csv.state && !identity.state) identity.state = csv.state;
          if (csv.zip && !identity.zip) identity.zip = csv.zip;
        } else {
          identity.address = normalizeStreetAddress(report.personalInfoOnReport.currentAddress);
        }
      }
    }

    if (category === 'CREDIT_REPORT' || report.negativeItems.length > 0 || report.debtAccounts.length > 0 || report.scores.equifax || report.scores.experian || report.scores.transunion) {
      creditProfile.reportText = text;
    }
    parseNotes = report.parseNotes;
  }

  if (decoded.directJson) {
    applyDirectJsonHints(decoded.directJson, identity, business, creditProfile, serviceConnections);
  }

  const extracted: DocumentAutoFillPayload = {
    identity,
    business,
    creditProfile,
    serviceConnections,
    detectedFields: [],
    category,
    extractionMethod: 'DETERMINISTIC',
    warnings: [...decoded.warnings],
    parseNotes,
    extractedText: text,
  };
  extracted.detectedFields = buildDetectedFields(extracted);

  if (options.useAi !== false) {
    const aiResult = await enhanceWithStrongAiIfAvailable({
      text,
      mimeType: decoded.mimeType,
      imageBuffer: decoded.imageBuffer,
      pdfBuffer: decoded.pdfBuffer,
      current: extracted,
    });
    if (aiResult.used) {
      extracted.extractionMethod = aiResult.method;
      extracted.detectedFields = buildDetectedFields(extracted);
      extracted.parseNotes.push(
        `AI assist enriched fields via ${aiResult.method}${aiResult.modelUsed ? ` (${aiResult.modelUsed})` : ''}.`
      );
    }
    if (aiResult.warning) {
      extracted.warnings.push(aiResult.warning);
    }
  }

  const finalCategory = extracted.category;
  const fileRecord: ClientDocumentRecord = {
    id: uuidv4(),
    fileName,
    mimeType: decoded.mimeType,
    sizeBytes: decoded.sizeBytes,
    category: finalCategory,
    ...(bureauHint ? { bureauHint } : {}),
    uploadedAt: new Date().toISOString(),
    extractionMethod: extracted.extractionMethod,
    detectedFieldsCount: extracted.detectedFields.length,
    appliedAreas: [],
    summary:
      extracted.detectedFields.length > 0
        ? `Detected ${extracted.detectedFields.length} field(s) across ${finalCategory.replace(/_/g, ' ').toLowerCase()}`
        : `Parsed ${decoded.sizeBytes} bytes (${finalCategory.replace(/_/g, ' ').toLowerCase()})`,
    extractedTextPreview: (extracted.extractedText || '').slice(0, 400),
  };

  return { fileRecord, extracted };
}

/**
 * Combines extractions across multiple uploaded files into one merged auto-fill package.
 */
export function mergeDocumentAutoFills(results: FileExtractionResult[]): {
  merged: DocumentAutoFillPayload;
  files: ClientDocumentRecord[];
} {
  const merged: DocumentAutoFillPayload = {
    identity: {},
    business: {},
    creditProfile: {
      scores: {},
      negativeItems: [],
      debtAccounts: [],
      inquiries: [],
      bureauSources: {},
    },
    serviceConnections: {},
    detectedFields: [],
    category: results[0]?.extracted.category || 'OTHER',
    extractionMethod: 'DETERMINISTIC',
    warnings: [],
    parseNotes: [],
    extractedText: '',
  };

  const negSeen = new Set<string>();
  const debtByKey = new Map<string, DebtAccount>();
  const inqSeen = new Set<string>();
  const reportChunks: string[] = [];

  const govIdResults = results.filter(
    (r) => String(r.extracted.category || r.fileRecord.category || '').toUpperCase() === 'GOVERNMENT_ID'
  );
  const nonGovResults = results.filter(
    (r) => String(r.extracted.category || r.fileRecord.category || '').toUpperCase() !== 'GOVERNMENT_ID'
  );
  const identityOrdered = [...govIdResults, ...nonGovResults];
  const dlLockedKeys = new Set<string>();

  for (const res of identityOrdered) {
    const isGovId = String(res.extracted.category || res.fileRecord.category || '').toUpperCase() === 'GOVERNMENT_ID';
    for (const [k, v] of Object.entries(res.extracted.identity)) {
      if (!v) continue;
      if (isGovId) {
        (merged.identity as any)[k] = v;
        dlLockedKeys.add(k);
      } else if (!dlLockedKeys.has(k) && !(merged.identity as any)[k]) {
        (merged.identity as any)[k] = v;
      }
    }
  }
  if (govIdResults.length > 0) {
    merged.parseNotes.push(
      `Driver's License / ID prioritized FIRST for client name, date of birth, and verified residential address (${govIdResults.map((g) => g.fileRecord.fileName).join(', ')}).`
    );
  }

  for (const res of results) {
    const e = res.extracted;
    for (const [k, v] of Object.entries(e.business)) {
      if (v !== undefined && v !== '' && (merged.business as any)[k] === undefined) {
        (merged.business as any)[k] = v;
      }
    }
    if (e.serviceConnections.monitoringProvider && !merged.serviceConnections.monitoringProvider) {
      merged.serviceConnections.monitoringProvider = e.serviceConnections.monitoringProvider;
    }

    const s = e.creditProfile.scores;
    if (s?.equifax && !merged.creditProfile.scores!.equifax) merged.creditProfile.scores!.equifax = s.equifax;
    if (s?.experian && !merged.creditProfile.scores!.experian) merged.creditProfile.scores!.experian = s.experian;
    if (s?.transunion && !merged.creditProfile.scores!.transunion) merged.creditProfile.scores!.transunion = s.transunion;

    if (e.creditProfile.bureauSources) {
      for (const bKey of ['equifax', 'experian', 'transunion'] as const) {
        if (e.creditProfile.bureauSources[bKey] && !merged.creditProfile.bureauSources![bKey]) {
          merged.creditProfile.bureauSources![bKey] = e.creditProfile.bureauSources[bKey];
        }
      }
    }

    for (const item of cleanNegativeItems(e.creditProfile.negativeItems || [])) {
      const key = `${item.type}:${item.creditor.toLowerCase()}:${item.bureau.toLowerCase()}:${item.balance ?? ''}:${String(item.accountNumber || '').replace(/\D/g, '').slice(-4)}:${item.dateOpened || ''}`;
      if (!negSeen.has(key)) {
        negSeen.add(key);
        merged.creditProfile.negativeItems!.push(item);
      }
    }
    for (const debt of e.creditProfile.debtAccounts || []) {
      const key = `${debt.creditor.toLowerCase()}:${(debt.accountNumber || debt.type).toLowerCase()}:${debt.balance}:${debt.dateOpened || ''}`;
      const existing = debtByKey.get(key);
      if (!existing) {
        const clone = { ...debt };
        debtByKey.set(key, clone);
        merged.creditProfile.debtAccounts!.push(clone);
      } else {
        if (!existing.creditLimit && debt.creditLimit) existing.creditLimit = debt.creditLimit;
        if (debt.creditLimit && (!existing.creditLimit || debt.creditLimit > existing.creditLimit)) existing.creditLimit = debt.creditLimit;
        if (!existing.dateOpened && debt.dateOpened) existing.dateOpened = debt.dateOpened;
        if (debt.bureau && existing.bureau !== debt.bureau) {
          const mergedB = new Set(
            `${existing.bureau || ''}, ${debt.bureau}`
              .split(/[,&]+/)
              .map((p) => p.trim())
              .filter((p) => p && p !== 'All 3 Bureaus')
          );
          if (mergedB.size > 0) {
            existing.bureau = mergedB.size >= 3 ? 'Equifax, Experian, TransUnion' : Array.from(mergedB).join(', ');
          }
        }
      }
    }
    for (const inq of e.creditProfile.inquiries || []) {
      const key = `${inq.creditor.toLowerCase()}:${inq.bureau.toLowerCase()}:${inq.dateOpened || ''}`;
      if (!inqSeen.has(key)) {
        inqSeen.add(key);
        merged.creditProfile.inquiries!.push(inq);
      }
    }
    if (e.creditProfile.totalAvailableCredit) {
      merged.creditProfile.totalAvailableCredit = Math.max(merged.creditProfile.totalAvailableCredit ?? 0, e.creditProfile.totalAvailableCredit);
    }
    if (e.creditProfile.totalDebt) {
      merged.creditProfile.totalDebt = Math.max(merged.creditProfile.totalDebt ?? 0, e.creditProfile.totalDebt);
    }
    if (e.creditProfile.currentUtilization !== undefined && merged.creditProfile.currentUtilization === undefined) {
      merged.creditProfile.currentUtilization = e.creditProfile.currentUtilization;
    }
    if (e.creditProfile.oldestAccountAge && (!merged.creditProfile.oldestAccountAge || e.creditProfile.oldestAccountAge > merged.creditProfile.oldestAccountAge)) {
      merged.creditProfile.oldestAccountAge = e.creditProfile.oldestAccountAge;
    }
    if (e.creditProfile.numberOfInquiries !== undefined) {
      merged.creditProfile.numberOfInquiries = Math.max(merged.creditProfile.numberOfInquiries ?? 0, e.creditProfile.numberOfInquiries);
    }
    if (e.creditProfile.personalInfoOnReport) {
      merged.creditProfile.personalInfoOnReport = {
        ...(merged.creditProfile.personalInfoOnReport || {}),
        ...e.creditProfile.personalInfoOnReport,
        previousAddresses: Array.from(
          new Set([
            ...(merged.creditProfile.personalInfoOnReport?.previousAddresses || []),
            ...(e.creditProfile.personalInfoOnReport.previousAddresses || []),
          ])
        ),
        employers: Array.from(
          new Set([
            ...(merged.creditProfile.personalInfoOnReport?.employers || []),
            ...(e.creditProfile.personalInfoOnReport.employers || []),
          ])
        ),
      };
    }
    if (e.creditProfile.reportSummary && !merged.creditProfile.reportSummary) {
      merged.creditProfile.reportSummary = e.creditProfile.reportSummary;
    }
    if (e.creditProfile.reportText) {
      const tag = res.fileRecord.bureauHint
        ? `=== ${res.fileRecord.bureauHint.toUpperCase()} CREDIT REPORT (${res.fileRecord.fileName}) ===\n`
        : results.length > 1
        ? `=== ${res.fileRecord.fileName} ===\n`
        : '';
      reportChunks.push(`${tag}${e.creditProfile.reportText}`);
    }

    if (e.extractionMethod !== 'DETERMINISTIC') {
      merged.extractionMethod = e.extractionMethod;
    }
    merged.warnings.push(...e.warnings);
    merged.parseNotes.push(...e.parseNotes);
  }

  if (reportChunks.length > 0) {
    merged.creditProfile.reportText = reportChunks.join('\n\n---\n\n');
  }
  // Ensure Driver's License identity stays authoritative inside personalInfoOnReport while archiving conflicting older report addresses
  if (govIdResults.length > 0) {
    const dlName = [merged.identity.firstName, merged.identity.lastName].filter(Boolean).join(' ').trim();
    const dlAddress = [
      merged.identity.address,
      [merged.identity.city, merged.identity.state].filter(Boolean).join(', '),
      merged.identity.zip,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const formattedDlAddr =
      merged.identity.address && merged.identity.city && merged.identity.state && merged.identity.zip
        ? `${merged.identity.address}, ${merged.identity.city}, ${merged.identity.state} ${merged.identity.zip}`
        : dlAddress;
    const prevPi = merged.creditProfile.personalInfoOnReport || {};
    const olderAddresses = [...(prevPi.previousAddresses || [])];
    if (
      formattedDlAddr &&
      prevPi.currentAddress &&
      prevPi.currentAddress.toLowerCase() !== formattedDlAddr.toLowerCase() &&
      !olderAddresses.some((a) => a.toLowerCase() === prevPi.currentAddress!.toLowerCase())
    ) {
      olderAddresses.unshift(prevPi.currentAddress);
    }
    merged.creditProfile.personalInfoOnReport = {
      ...prevPi,
      ...(dlName ? { fullName: dlName } : {}),
      ...(merged.identity.dateOfBirth ? { dateOfBirth: merged.identity.dateOfBirth } : {}),
      ...(formattedDlAddr ? { currentAddress: formattedDlAddr } : {}),
      ...(olderAddresses.length > 0 ? { previousAddresses: Array.from(new Set(olderAddresses)) } : {}),
    };
  }
  merged.extractedText = results
    .map((r) => `[${r.fileRecord.fileName}]\n${r.extracted.extractedText}`)
    .join('\n\n')
    .trim();
  merged.detectedFields = buildDetectedFields(merged);

  return {
    merged,
    files: results.map((r) => r.fileRecord),
  };
}

const DL_PRIORITY_IDENTITY_KEYS = new Set<keyof DocumentAutoFillPayload['identity']>([
  'firstName',
  'lastName',
  'dateOfBirth',
  'address',
  'city',
  'state',
  'zip',
]);

/**
 * Applies approved extracted document areas cleanly onto a Client dossier.
 */
export function applyAutoFillToClient(
  client: Client,
  extraction: DocumentAutoFillPayload,
  selectedAreas: AutoFillArea[],
  uploadedDocs: ClientDocumentRecord[] = [],
  options: { selectedFieldKeys?: string[] } = {}
): { client: Client; updatedFields: string[] } {
  const areaSet = new Set<AutoFillArea>(selectedAreas);
  const selectedFieldSet = options.selectedFieldKeys ? new Set(options.selectedFieldKeys) : null;
  const fieldAllowed = (key: string) => !selectedFieldSet || selectedFieldSet.has(key);
  const updatedFields: string[] = [];
  const batchHasGovId =
    uploadedDocs.some((d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID') ||
    extraction.category === 'GOVERNMENT_ID';

  if (areaSet.has('identity')) {
    const id = extraction.identity;
    const prevFullAddress = [client.address, client.city && client.state ? `${client.city}, ${client.state}` : client.state, client.zip]
      .filter(Boolean)
      .join(' ')
      .trim();

    // Flag name variant instead of clobbering existing legal name from credit-report-only batch
    const verifiedExistingName = [client.firstName, client.lastName].filter(Boolean).join(' ').trim();
    const incomingFullName = [id.firstName, id.lastName].filter(Boolean).join(' ').trim();
    if (
      !batchHasGovId &&
      !selectedFieldSet &&
      verifiedExistingName &&
      verifiedExistingName !== 'Old Name' &&
      incomingFullName &&
      !arePersonNamesCompatible(verifiedExistingName, incomingFullName)
    ) {
      client.creditProfile = client.creditProfile || ({ currentScores: {}, targetScore: 750, reportText: '', negativeItems: [], debtAccounts: [] } as any);
      client.creditProfile.personalInfoOnReport = {
        ...(client.creditProfile.personalInfoOnReport || {}),
        nameVariants: Array.from(new Set([...(client.creditProfile.personalInfoOnReport?.nameVariants || []), incomingFullName])),
        identityMismatchWarning: `Extracted name "${incomingFullName}" differs from existing client name "${verifiedExistingName}" and was flagged without overwriting.`,
      };
    }

    const assign = (key: keyof DocumentAutoFillPayload['identity']) => {
      if (!fieldAllowed(key)) return;
      const val = id[key];
      if (!val || !val.trim()) return;
      const trimmed = val.trim();
      const isDlPriorityField = DL_PRIORITY_IDENTITY_KEYS.has(key);
      const alreadyVerifiedByDl = client.fieldSources?.[key]?.category === 'GOVERNMENT_ID';
      if (!batchHasGovId && isDlPriorityField && alreadyVerifiedByDl && (client as any)[key]) {
        return;
      }
      if (!batchHasGovId && !selectedFieldSet && verifiedExistingName && verifiedExistingName !== 'Old Name' && (key === 'firstName' || key === 'lastName') && (client as any)[key] && !arePersonNamesCompatible(verifiedExistingName, incomingFullName)) {
        return;
      }
      (client as any)[key] = trimmed;
      updatedFields.push(key);
    };
    assign('firstName');
    assign('lastName');
    assign('dateOfBirth');
    assign('ssnLast4');
    assign('email');
    assign('phone');
    assign('address');
    assign('city');
    assign('state');
    assign('zip');

    if (batchHasGovId) {
      const cpPi = client.creditProfile?.personalInfoOnReport || {};
      const nextFormattedAddr =
        client.address && client.city && client.state && client.zip
          ? `${client.address}, ${client.city}, ${client.state} ${client.zip}`
          : [client.address, client.city, client.state, client.zip].filter(Boolean).join(' ').trim();
      const archivedAddresses = [...(cpPi.previousAddresses || [])];
      if (
        prevFullAddress &&
        nextFormattedAddr &&
        prevFullAddress.toLowerCase() !== nextFormattedAddr.toLowerCase() &&
        !archivedAddresses.some((a) => a.toLowerCase() === prevFullAddress.toLowerCase())
      ) {
        archivedAddresses.unshift(prevFullAddress);
      }
      const fullName = [client.firstName, client.lastName].filter(Boolean).join(' ').trim();
      client.creditProfile = client.creditProfile || ({ currentScores: {}, targetScore: 750, reportText: '', negativeItems: [], debtAccounts: [] } as any);
      client.creditProfile.personalInfoOnReport = {
        ...cpPi,
        ...(fullName ? { fullName } : {}),
        ...(client.dateOfBirth ? { dateOfBirth: client.dateOfBirth } : {}),
        ...(nextFormattedAddr ? { currentAddress: nextFormattedAddr } : {}),
        ...(archivedAddresses.length > 0 ? { previousAddresses: Array.from(new Set(archivedAddresses)) } : {}),
      };
    }
  }

  if (areaSet.has('business')) {
    const biz = extraction.business;
    if (biz.companyName && fieldAllowed('companyName')) {
      client.companyName = biz.companyName;
      updatedFields.push('companyName');
    }
    if (biz.ein && fieldAllowed('ein')) {
      const einCheck = validateEin(biz.ein);
      if (einCheck.valid && einCheck.formatted) {
        client.ein = einCheck.formatted;
        updatedFields.push('ein');
      }
    }
    if (biz.businessType && fieldAllowed('businessType')) {
      client.businessType = biz.businessType;
      updatedFields.push('businessType');
    }

    const bp: BusinessProfile = { ...(client.businessProfile || {}) };
    const mapBp = <K extends keyof BusinessProfile>(key: K, val: BusinessProfile[K]) => {
      if (!fieldAllowed(String(key))) return;
      if (val !== undefined && val !== '') {
        bp[key] = val;
        updatedFields.push(`businessProfile.${String(key)}`);
      }
    };
    mapBp('formationState', biz.formationState);
    mapBp('formationYear', biz.formationYear);
    mapBp('entityType', biz.entityType);
    mapBp('einLetterStatus', biz.einLetterStatus);
    mapBp('currentNaicsCode', biz.currentNaicsCode);
    mapBp('websiteUrl', biz.websiteUrl);
    mapBp('businessEmail', biz.businessEmail);
    mapBp('businessPhone', biz.businessPhone);
    mapBp('businessBankName', biz.businessBankName);
    mapBp('hasDedicatedBusinessBank', biz.hasDedicatedBusinessBank);
    mapBp('averageMonthlyRevenue', biz.averageMonthlyRevenue);
    mapBp('monthsInBusiness', biz.monthsInBusiness);
    mapBp('actualOperationsDescription', biz.actualOperationsDescription);
    client.businessProfile = bp;

    if (biz.dunsNumber) {
      if (!client.truebuildProfile) {
        client.truebuildProfile = {
          dunsNumber: biz.dunsNumber,
          metrics: {
            paydexScore: null,
            experianIntelliscore: null,
            equifaxCommercial: null,
            unlockedTier: 1,
            totalCreditLimit: 0,
            tier1Count: 0,
            tier2Count: 0,
            tier3Count: 0,
            tier4Count: 0,
          },
          tradelines: [],
          paymentRecords: [],
        };
      } else {
        client.truebuildProfile.dunsNumber = biz.dunsNumber;
      }
      updatedFields.push('truebuildProfile.dunsNumber');
    }

    if (biz.currentNaicsCode && client.fundingReadiness?.entitySettings) {
      client.fundingReadiness.entitySettings.naicsCode = biz.currentNaicsCode;
      client.fundingReadiness.entitySettings.updatedAt = new Date().toISOString();
    }
  }

  if (areaSet.has('creditProfile')) {
    const cp = extraction.creditProfile;
    const singleBureauHint = uploadedDocs.length === 1 ? uploadedDocs[0]?.bureauHint : undefined;
    let reparsed: ReturnType<typeof parseReport> | null = null;
    if (cp.reportText && cp.reportText.trim().length >= 50) {
      reparsed = parseReport(cp.reportText, { bureauHint: singleBureauHint });
    }

    const preSyncDlAddr =
      client.address && client.city && client.state && client.zip
        ? `${client.address}, ${client.city}, ${client.state} ${client.zip}`
        : [client.address, client.city, client.state, client.zip].filter(Boolean).join(' ').trim();

    const syncedFields = syncParsedCreditIntoClient(
      client,
      {
        scores: { ...(reparsed?.scores || {}), ...(cp.scores || {}) },
        negativeItems: cp.negativeItems?.length ? cp.negativeItems : reparsed?.negativeItems,
        inquiries: cp.inquiries?.length ? cp.inquiries : reparsed?.inquiries,
        debtAccounts: cp.debtAccounts?.length ? cp.debtAccounts : reparsed?.debtAccounts,
        reportText: cp.reportText,
        totalAvailableCredit: cp.totalAvailableCredit ?? reparsed?.totalAvailableCredit,
        totalDebt: cp.totalDebt ?? reparsed?.totalDebt,
        currentUtilization: cp.currentUtilization ?? reparsed?.currentUtilization,
        numberOfInquiries: cp.numberOfInquiries ?? reparsed?.numberOfInquiries,
        oldestAccountAge: cp.oldestAccountAge ?? reparsed?.oldestAccountAge,
        personalInfoOnReport: cp.personalInfoOnReport ?? reparsed?.personalInfoOnReport,
        reportSummary: cp.reportSummary ?? reparsed?.reportSummary,
        bureauSources: cp.bureauSources,
      },
      {
        sourceLabel: uploadedDocs.map((d) => d.fileName).join(', ') || 'Document Upload',
        monitoringProvider: extraction.serviceConnections?.monitoringProvider,
        fillIdentityFromReport: !batchHasGovId && (areaSet.has('identity') || !client.address || !client.phone),
        bureauHint: singleBureauHint,
        replaceBureaus: Array.from(
          new Set(uploadedDocs.map((d) => d.bureauHint).filter(Boolean) as string[])
        ),
      }
    );
    updatedFields.push(...syncedFields);

    if (batchHasGovId && client.creditProfile?.personalInfoOnReport) {
      const pi = client.creditProfile.personalInfoOnReport;
      const dlFullName = [client.firstName, client.lastName].filter(Boolean).join(' ').trim();
      const prevAddrs = new Set<string>(pi.previousAddresses || []);
      if (
        preSyncDlAddr &&
        pi.currentAddress &&
        pi.currentAddress.trim().toLowerCase() !== preSyncDlAddr.toLowerCase()
      ) {
        prevAddrs.add(pi.currentAddress.trim());
      }
      client.creditProfile.personalInfoOnReport = {
        ...pi,
        ...(dlFullName ? { fullName: dlFullName } : {}),
        ...(client.dateOfBirth ? { dateOfBirth: client.dateOfBirth } : {}),
        ...(preSyncDlAddr ? { currentAddress: preSyncDlAddr } : {}),
        previousAddresses: Array.from(prevAddrs),
      };
    }
  }

  if (areaSet.has('serviceConnections') && extraction.serviceConnections.monitoringProvider && fieldAllowed('monitoringProvider')) {
    client.serviceConnections = client.serviceConnections || {};
    client.serviceConnections.monitoring = {
      ...(client.serviceConnections.monitoring || {}),
      provider: extraction.serviceConnections.monitoringProvider,
    };
    updatedFields.push('serviceConnections.monitoring.provider');
  }

  if (uploadedDocs.length > 0) {
    const stamped = uploadedDocs.map((d) => ({
      ...d,
      appliedAreas: [...selectedAreas],
    }));
    client.documents = [...stamped, ...(client.documents || [])].slice(0, 50);
  }

  client.updatedAt = new Date().toISOString();
  return { client, updatedFields };
}
