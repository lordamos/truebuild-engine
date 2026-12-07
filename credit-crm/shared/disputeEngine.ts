import type {
  BaselineItemSnapshot,
  DeletedItemSnapshot,
  DisputeRoundOutcome,
  DisputeType,
  NegativeItem,
} from './types/credit.js';

export interface DiffFieldChange {
  old: unknown;
  new: unknown;
}

export interface PartialModificationResult {
  itemKey: string;
  creditor: string;
  bureau: string;
  diffStatus: 'new_item' | 'unchanged' | 'partially_modified';
  isPartiallyModified: boolean;
  changedFields: Record<string, DiffFieldChange>;
}

export interface ReinsertionHit {
  itemKey: string;
  creditor: string;
  bureau: string;
  priorDeletedSnapshotId: string;
  deletedOn: string;
  detectedDate: string;
  potentialNoticeIssue: boolean;
  fiveBusinessDayNoticeTarget: string | null;
}

export interface BaselineAuditSummary {
  diffs: PartialModificationResult[];
  partiallyModifiedCount: number;
  newItemsCount: number;
  reinsertions: ReinsertionHit[];
}

export function normalizeItemKey(item: {
  bureau?: string;
  itemType?: string;
  type?: string;
  creditor?: string;
  accountNumberMasked?: string;
  accountNumber?: string;
}): string {
  const bureau = String(item.bureau || '').trim().toLowerCase();
  const category = String(item.itemType || item.type || '').trim().toLowerCase();
  const creditor = String(item.creditor || '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
  const acctRaw = String(item.accountNumberMasked || item.accountNumber || '').replace(/\D/g, '');
  const last4 = acctRaw.slice(-4);
  return `${bureau}::${category}::${creditor}::${last4}`;
}

export function toBaselineSnapshot(
  item: NegativeItem,
  capturedAt: string = new Date().toISOString()
): BaselineItemSnapshot {
  return {
    itemKey: normalizeItemKey(item),
    bureau: item.bureau,
    creditor: item.creditor,
    itemType: item.type,
    accountNumberMasked: item.accountNumber,
    balance: item.balance,
    dateOpened: item.dateOpened,
    dateOfFirstDelinquency: item.dateOfFirstDelinquency,
    capturedAt,
  };
}

export function addBusinessDaysIso(
  isoDateStr: string | undefined | null,
  businessDays: number
): string | null {
  if (!isoDateStr) return null;
  const parsed = new Date(`${isoDateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;

  let remaining = Math.max(0, Math.round(businessDays));
  while (remaining > 0) {
    parsed.setUTCDate(parsed.getUTCDate() + 1);
    const day = parsed.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return parsed.toISOString().slice(0, 10);
}

const TRACKED_DIFF_FIELDS = [
  'balance',
  'dateOpened',
  'dateOfFirstDelinquency',
  'itemType',
  'accountNumberMasked',
] as const;

export function computePartialModification(
  prev: BaselineItemSnapshot | null | undefined,
  curr: {
    itemKey?: string;
    bureau: string;
    creditor: string;
    itemType?: NegativeItem['type'];
    type?: NegativeItem['type'];
    accountNumberMasked?: string;
    accountNumber?: string;
    balance?: number;
    dateOpened?: string;
    dateOfFirstDelinquency?: string;
  }
): PartialModificationResult {
  const normalizedCurr = {
    itemKey: curr.itemKey || normalizeItemKey(curr),
    bureau: curr.bureau,
    creditor: curr.creditor,
    itemType: curr.itemType || curr.type,
    accountNumberMasked: curr.accountNumberMasked ?? curr.accountNumber,
    balance: curr.balance,
    dateOpened: curr.dateOpened,
    dateOfFirstDelinquency: curr.dateOfFirstDelinquency,
  };

  if (!prev) {
    return {
      itemKey: normalizedCurr.itemKey,
      creditor: normalizedCurr.creditor,
      bureau: normalizedCurr.bureau,
      diffStatus: 'new_item',
      isPartiallyModified: false,
      changedFields: {},
    };
  }

  const changedFields: Record<string, DiffFieldChange> = {};
  for (const field of TRACKED_DIFF_FIELDS) {
    const oldVal = prev[field] ?? null;
    const newVal = normalizedCurr[field] ?? null;
    if (oldVal !== newVal) {
      changedFields[field] = { old: oldVal, new: newVal };
    }
  }

  const isPartiallyModified = Object.keys(changedFields).length > 0;
  return {
    itemKey: normalizedCurr.itemKey,
    creditor: normalizedCurr.creditor,
    bureau: normalizedCurr.bureau,
    diffStatus: isPartiallyModified ? 'partially_modified' : 'unchanged',
    isPartiallyModified,
    changedFields,
  };
}

export function detectReinsertion(
  currentItems: NegativeItem[] = [],
  deletedHistory: DeletedItemSnapshot[] = [],
  options: { noticeReceived?: boolean; detectedDate?: string } = {}
): ReinsertionHit[] {
  const detectedDate = options.detectedDate || new Date().toISOString().slice(0, 10);
  const deletedByKey = new Map<string, DeletedItemSnapshot>();
  for (const snap of deletedHistory) {
    const key = snap.itemKey || normalizeItemKey(snap);
    deletedByKey.set(key, snap);
  }

  const hits: ReinsertionHit[] = [];
  for (const item of currentItems) {
    const key = normalizeItemKey(item);
    const prior = deletedByKey.get(key);
    if (!prior) continue;

    const noticeGiven = options.noticeReceived ?? Boolean(prior.noticeReceived);
    hits.push({
      itemKey: key,
      creditor: item.creditor,
      bureau: item.bureau,
      priorDeletedSnapshotId: prior.id,
      deletedOn: prior.deletedOn,
      detectedDate,
      potentialNoticeIssue: !noticeGiven,
      fiveBusinessDayNoticeTarget: addBusinessDaysIso(detectedDate, 5),
    });
  }
  return hits;
}

export function auditBaselineAndReinsertions(
  currentItems: NegativeItem[] = [],
  baselineSnapshot: BaselineItemSnapshot[] = [],
  deletedHistory: DeletedItemSnapshot[] = [],
  options: { noticeReceived?: boolean; detectedDate?: string } = {}
): BaselineAuditSummary {
  const baselineMap = new Map<string, BaselineItemSnapshot>();
  for (const snap of baselineSnapshot) {
    baselineMap.set(snap.itemKey || normalizeItemKey(snap), snap);
  }

  const diffs = currentItems.map((item) => {
    const key = normalizeItemKey(item);
    return computePartialModification(baselineMap.get(key), item);
  });

  const reinsertions = detectReinsertion(currentItems, deletedHistory, options);

  return {
    diffs,
    partiallyModifiedCount: diffs.filter((d) => d.isPartiallyModified).length,
    newItemsCount: diffs.filter((d) => d.diffStatus === 'new_item').length,
    reinsertions,
  };
}

export function suggestNextRoundAngle(
  outcome: DisputeRoundOutcome,
  priorAngle?: DisputeType
): DisputeType {
  if (outcome === 'REINSERTED') return 'REINSERTION_CHALLENGE';
  if (outcome === 'PARTIALLY_MODIFIED') return 'PARTIAL_MOD_AUDIT';
  if (outcome === 'NO_RESPONSE') return 'CFPB_COMPLAINT';
  if (outcome === 'VERIFIED_UNCHANGED') {
    if (priorAngle === 'METHOD_OF_VERIFICATION') return 'CFPB_COMPLAINT';
    if (priorAngle === 'CFPB_COMPLAINT') return 'LEGAL_THREAT';
    return 'METHOD_OF_VERIFICATION';
  }
  return priorAngle || 'FCRA_FORMAL_DISPUTE';
}
