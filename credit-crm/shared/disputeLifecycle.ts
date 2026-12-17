import type {
  DisputeApprovalStatus,
  DisputeLetter,
  DisputeLifecycleEvent,
  DisputeLifecycleStage,
} from './types/credit.js';

export interface LifecycleStageMeta {
  stage: DisputeLifecycleStage;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
}

export const DISPUTE_LIFECYCLE_STAGES: readonly LifecycleStageMeta[] = [
  {
    stage: 'REPORT_RECEIVED',
    order: 1,
    label: 'Report Received',
    shortLabel: 'Report',
    description: 'Tri-bureau credit disclosure ingested into dossier.',
  },
  {
    stage: 'INACCURACIES_IDENTIFIED',
    order: 2,
    label: 'Potential Inaccuracies Identified',
    shortLabel: 'Identified',
    description: 'Cross-bureau contradictions or derogatory tradelines flagged.',
  },
  {
    stage: 'EVIDENCE_COLLECTED',
    order: 3,
    label: 'Supporting Evidence Collected',
    shortLabel: 'Evidence',
    description: 'Corroborating documents and ID exhibits linked to dispute.',
  },
  {
    stage: 'DISPUTE_DRAFTED',
    order: 4,
    label: 'Dispute Drafted',
    shortLabel: 'Drafted',
    description: 'Consumer-voice FCRA/FDCPA dispute package drafted.',
  },
  {
    stage: 'ADMIN_APPROVED',
    order: 5,
    label: 'Administrator Approves',
    shortLabel: 'Approved',
    description: 'Human administrator reviewed and authorized correspondence.',
  },
  {
    stage: 'CORRESPONDENCE_DISPATCHED',
    order: 6,
    label: 'Correspondence Dispatched',
    shortLabel: 'Dispatched',
    description: 'Certified mail or tracked correspondence dispatched with proof.',
  },
  {
    stage: 'RESPONSE_RECEIVED',
    order: 7,
    label: 'Response Received',
    shortLabel: 'Response',
    description: 'Bureau or furnisher reinvestigation response logged.',
  },
  {
    stage: 'OUTCOME_VERIFIED',
    order: 8,
    label: 'Outcome Verified',
    shortLabel: 'Verified',
    description: 'Updated tradeline deletion, correction, or non-compliance verified.',
  },
  {
    stage: 'NEXT_ACTION_SCHEDULED',
    order: 9,
    label: 'Next Action Scheduled',
    shortLabel: 'Next Action',
    description: 'Follow-up escalation, Round N+1, or CFPB/MOV action scheduled.',
  },
] as const;

export const LIFECYCLE_STAGE_MAP: Record<DisputeLifecycleStage, LifecycleStageMeta> = Object.fromEntries(
  DISPUTE_LIFECYCLE_STAGES.map((m) => [m.stage, m])
) as Record<DisputeLifecycleStage, LifecycleStageMeta>;

export function inferLifecycleStage(letter: DisputeLetter): DisputeLifecycleStage {
  if (letter.lifecycleStage && LIFECYCLE_STAGE_MAP[letter.lifecycleStage]) {
    return letter.lifecycleStage;
  }
  if (letter.status === 'RESPONDED') return 'RESPONSE_RECEIVED';
  if (letter.status === 'SENT') return 'CORRESPONDENCE_DISPATCHED';
  if (letter.approvalStatus === 'APPROVED') return 'ADMIN_APPROVED';
  return 'DISPUTE_DRAFTED';
}

export function inferApprovalStatus(letter: DisputeLetter): DisputeApprovalStatus {
  if (letter.approvalStatus) return letter.approvalStatus;
  // Already-sent legacy records from before approval gate existed stay readable as approved
  if (letter.status === 'SENT' || letter.status === 'RESPONDED') return 'APPROVED';
  return 'PENDING_APPROVAL';
}

export function createLifecycleEvent(
  stage: DisputeLifecycleStage,
  actorEmail: string,
  note?: string,
  timestamp?: string
): DisputeLifecycleEvent {
  const ts = timestamp || new Date().toISOString();
  const meta = LIFECYCLE_STAGE_MAP[stage];
  return {
    id: `evt-${stage.toLowerCase()}-${ts}-${Math.random().toString(36).slice(2, 6)}`,
    stage,
    label: meta.label,
    actorEmail: actorEmail || 'system',
    timestamp: ts,
    note,
  };
}

export function appendLifecycleTransition(
  letter: DisputeLetter,
  stage: DisputeLifecycleStage,
  actorEmail: string,
  note?: string
): DisputeLetter {
  const history = Array.isArray(letter.lifecycleHistory) ? [...letter.lifecycleHistory] : [];
  const last = history[history.length - 1];
  if (!last || last.stage !== stage || (note && note !== last.note)) {
    history.push(createLifecycleEvent(stage, actorEmail, note));
  }
  return {
    ...letter,
    lifecycleStage: stage,
    lifecycleHistory: history,
  };
}

export function canDispatchLetter(letter: DisputeLetter): { ok: boolean; reason?: string } {
  const approval = inferApprovalStatus(letter);
  if (approval !== 'APPROVED') {
    return {
      ok: false,
      reason: `Human administrator approval required before dispatch (letter ${letter.id} is ${approval}).`,
    };
  }
  return { ok: true };
}
