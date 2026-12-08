import type { CrossBureauAccountAudit, NegativeItem } from './types/credit.js';

export type BureauKey = 'equifax' | 'experian' | 'transunion';

export interface TradelineBureauRow {
  groupKey?: string;
  furnisherName: string;
  itemCategory: string;
  bureau: string;
  balance?: number | string | null;
  creditLimit?: number | string | null;
  dateOpened?: string | null;
  dofd?: string | null;
  status?: string | null;
  accountNumber?: string | null;
}

export interface DiscrepancyFieldValue {
  bureau: BureauKey;
  formatted: string;
}

export interface DiscrepancyFieldHit {
  field: keyof Pick<
    TradelineBureauRow,
    'balance' | 'creditLimit' | 'dateOpened' | 'dofd' | 'status' | 'accountNumber'
  >;
  label: string;
  values: DiscrepancyFieldValue[];
}

export interface GroupedBureauTradeline {
  groupKey: string;
  furnisherName: string;
  itemCategory: string;
  byBureau: Partial<Record<BureauKey, TradelineBureauRow>>;
  discrepancies: DiscrepancyFieldHit[];
}

export function formatMoneyOrDash(val: unknown): string {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(val));
}

export function normalizeComparatorText(v: unknown): string {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const COMPARED_FIELDS: Array<{
  key: DiscrepancyFieldHit['field'];
  label: string;
  fmt: (v: unknown) => string;
}> = [
  { key: 'balance', label: 'Balance', fmt: formatMoneyOrDash },
  { key: 'creditLimit', label: 'Credit Limit', fmt: formatMoneyOrDash },
  { key: 'dateOpened', label: 'Date Opened', fmt: (v) => (v ? String(v) : '—') },
  {
    key: 'dofd',
    label: 'Date of First Delinquency (DOFD)',
    fmt: (v) => (v ? String(v) : '—'),
  },
  { key: 'status', label: 'Status', fmt: (v) => (v ? String(v) : '—') },
  { key: 'accountNumber', label: 'Account Number', fmt: (v) => (v ? String(v) : '—') },
];

export function detectBureauDiscrepancies(
  entriesByBureau: Partial<Record<BureauKey, TradelineBureauRow>>
): DiscrepancyFieldHit[] {
  const bureaus = (['equifax', 'experian', 'transunion'] as const).filter(
    (b) => entriesByBureau[b]
  );
  if (bureaus.length < 2) return [];

  const issues: DiscrepancyFieldHit[] = [];
  for (const field of COMPARED_FIELDS) {
    const distinct = new Set(
      bureaus.map((b) => normalizeComparatorText(entriesByBureau[b]?.[field.key]))
    );
    if (distinct.size > 1) {
      issues.push({
        field: field.key,
        label: field.label,
        values: bureaus.map((b) => ({
          bureau: b,
          formatted: field.fmt(entriesByBureau[b]?.[field.key]),
        })),
      });
    }
  }
  return issues;
}

export function groupTradelinesByBureau(
  tradelines: TradelineBureauRow[] = [],
  onlyDiscrepant: boolean = true
): GroupedBureauTradeline[] {
  const map = new Map<
    string,
    {
      groupKey: string;
      furnisherName: string;
      itemCategory: string;
      byBureau: Partial<Record<BureauKey, TradelineBureauRow>>;
    }
  >();

  for (const row of tradelines) {
    const groupKey =
      row.groupKey ||
      `${normalizeComparatorText(row.furnisherName)}|${normalizeComparatorText(
        row.itemCategory || 'account'
      )}`;
    if (!map.has(groupKey)) {
      map.set(groupKey, {
        groupKey,
        furnisherName: row.furnisherName || 'Unknown Furnisher',
        itemCategory: row.itemCategory || 'tradeline',
        byBureau: {},
      });
    }
    const bureauKey = normalizeComparatorText(row.bureau) as BureauKey;
    if (bureauKey === 'equifax' || bureauKey === 'experian' || bureauKey === 'transunion') {
      map.get(groupKey)!.byBureau[bureauKey] = row;
    }
  }

  return Array.from(map.values())
    .map((g) => ({
      ...g,
      discrepancies: detectBureauDiscrepancies(g.byBureau),
    }))
    .filter((g) => (onlyDiscrepant ? g.discrepancies.length > 0 : true));
}

function parseMoneyString(val?: string): number | null {
  if (!val || val === 'Not Reporting') return null;
  const cleaned = Number(val.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : null;
}

export function negativeItemsToBureauRows(
  negativeItems: NegativeItem[] = [],
  audits: CrossBureauAccountAudit[] = []
): TradelineBureauRow[] {
  const rows: TradelineBureauRow[] = [];
  const rawBureausByCreditor = new Map<string, Set<BureauKey>>();

  for (const item of negativeItems) {
    if (item.type === 'INQUIRY') continue;
    const credKey = normalizeComparatorText(item.creditor);
    if (!rawBureausByCreditor.has(credKey)) {
      rawBureausByCreditor.set(credKey, new Set());
    }
    const bureauTokens = item.bureau
      .split(/[,/]/)
      .map((b) => normalizeComparatorText(b))
      .filter(
        (b): b is BureauKey => b === 'equifax' || b === 'experian' || b === 'transunion'
      );

    for (const b of bureauTokens) {
      rawBureausByCreditor.get(credKey)!.add(b);
      rows.push({
        furnisherName: item.creditor,
        itemCategory: item.type.replace(/_/g, ' ').toLowerCase(),
        bureau: b,
        balance: item.balance ?? null,
        dateOpened: item.dateOpened ?? null,
        dofd: item.dateOfFirstDelinquency ?? null,
        status: item.type.replace(/_/g, ' '),
        accountNumber: item.accountNumber ?? null,
      });
    }
  }

  for (const audit of audits) {
    const credKey = normalizeComparatorText(audit.creditor);
    const existingCount = rawBureausByCreditor.get(credKey)?.size ?? 0;
    if (existingCount >= 2) continue;

    const findVal = (fieldName: string, bureau: BureauKey): string | undefined => {
      const f = audit.fields.find((x) => x.fieldName === fieldName);
      if (!f) return undefined;
      if (bureau === 'equifax') return f.equifaxValue;
      if (bureau === 'experian') return f.experianValue;
      return f.transunionValue;
    };

    for (const b of ['equifax', 'experian', 'transunion'] as const) {
      if (rawBureausByCreditor.get(credKey)?.has(b)) continue;
      const acctVal = findVal('Account Number Masking', b);
      const balVal = findVal('Current Balance', b);
      if (acctVal === 'Not Reporting' && balVal === 'Not Reporting') continue;
      rows.push({
        furnisherName: audit.creditor,
        itemCategory: audit.accountType.replace(/_/g, ' ').toLowerCase(),
        bureau: b,
        balance: parseMoneyString(balVal),
        creditLimit: parseMoneyString(findVal('High Balance / Credit Limit', b)),
        dateOpened: findVal('Date Opened / Placement Date', b) ?? null,
        dofd: findVal('Date of First Delinquency (DOFD)', b) ?? null,
        status: findVal('Account Status / Rating', b) ?? audit.accountType,
        accountNumber: acctVal ?? audit.accountNumberMasked,
      });
    }
  }

  return rows;
}
