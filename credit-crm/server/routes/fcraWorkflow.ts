import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getClientById, saveClient } from '../core/dataStore.js';
import { initializeFcraSession } from '../core/fcraEngine.js';
import { scheduleDisputeTimers } from '../../shared/disputeTimers.js';
import {
  auditBaselineAndReinsertions,
  normalizeItemKey,
  toBaselineSnapshot,
} from '../../shared/disputeEngine.js';
import {
  DISPUTE_ANGLE_META,
  type BureauInvestigationDeadline,
  type DeletedItemSnapshot,
  type DisputeChannel,
  type DisputeRoundOutcome,
  type DisputeRoundRecord,
  type DisputeType,
  type NegativeItem,
} from '../../shared/types/credit.js';

export const fcraWorkflowRouter = express.Router();

const ALLOWED_BUREAUS = new Set<'Equifax' | 'Experian' | 'TransUnion'>([
  'Equifax',
  'Experian',
  'TransUnion',
]);
const ALLOWED_CHANNELS = new Set<DisputeChannel>([
  'USPS_CERTIFIED',
  'USPS_MAIL',
  'DIRECT_FURNISHER',
  'BUREAU_PORTAL',
  'REGULATOR_COMPLAINT',
  'SECONDARY_AGENCY',
]);
const ALLOWED_OUTCOMES = new Set<DisputeRoundOutcome>([
  'PENDING',
  'DELETED',
  'VERIFIED_UNCHANGED',
  'PARTIALLY_MODIFIED',
  'REINSERTED',
  'NO_RESPONSE',
]);

function mapRoundOutcomeToDeadlineStatus(
  outcome: DisputeRoundOutcome
): BureauInvestigationDeadline['status'] {
  switch (outcome) {
    case 'DELETED':
      return 'DELETED';
    case 'PARTIALLY_MODIFIED':
      return 'PARTIALLY_MODIFIED';
    case 'REINSERTED':
      return 'REINSERTED';
    case 'VERIFIED_UNCHANGED':
      return 'VERIFIED_WITHOUT_METHOD';
    case 'NO_RESPONSE':
      return '30_DAYS_EXPIRED';
    default:
      return 'UNDER_INVESTIGATION';
  }
}

function syncBureauDeadlineFromRound(
  deadlines: BureauInvestigationDeadline[],
  round: DisputeRoundRecord
): void {
  const idx = deadlines.findIndex((d) => d.bureau === round.bureau);
  const nextEntry: BureauInvestigationDeadline = {
    bureau: round.bureau,
    trackingNumber: round.trackingNumber || (idx >= 0 ? deadlines[idx].trackingNumber : undefined),
    deliveredDate: round.deliveredDate || (idx >= 0 ? deadlines[idx].deliveredDate : undefined),
    day30Deadline:
      round.investigationDueDate || (idx >= 0 ? deadlines[idx].day30Deadline : undefined),
    investigationWindowDays: round.investigationWindowDays,
    trackingArchiveDueDate:
      round.trackingArchiveDueDate ||
      (idx >= 0 ? deadlines[idx].trackingArchiveDueDate : undefined),
    responseReceivedDate:
      round.responseReceivedDate || (idx >= 0 ? deadlines[idx].responseReceivedDate : undefined),
    followUpWindowDays:
      round.followUpWindowDays || (idx >= 0 ? deadlines[idx].followUpWindowDays : undefined),
    followUpTargetDate:
      round.followUpTargetDate || (idx >= 0 ? deadlines[idx].followUpTargetDate : undefined),
    angleType: round.angleType,
    channel: round.channel,
    reinsertionDetected: round.outcome === 'REINSERTED',
    status:
      round.deliveredDate || round.outcome !== 'PENDING'
        ? mapRoundOutcomeToDeadlineStatus(round.outcome)
        : 'PENDING_DELIVERY',
    outcomeNotes:
      round.nextAction ||
      `Round #${round.roundNumber} (${DISPUTE_ANGLE_META[round.angleType]?.label || round.angleType})`,
  };
  if (idx >= 0) {
    deadlines[idx] = nextEntry;
  } else {
    deadlines.push(nextEntry);
  }
}

// PUT /api/clients/:id/fcra-session/tactics
fcraWorkflowRouter.put('/:id/fcra-session/tactics', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const incoming = req.body?.checkedTacticSteps;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return res
      .status(400)
      .json({ success: false, error: 'checkedTacticSteps object is required' });
  }

  const sanitized: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(incoming)) {
    if (typeof key === 'string' && key.length <= 300) {
      sanitized[key] = Boolean(val);
    }
  }

  client.fcraSession.checkedTacticSteps = sanitized;
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      checkedTacticSteps: client.fcraSession.checkedTacticSteps,
      session: client.fcraSession,
      client,
    },
  });
});

// POST /api/clients/:id/fcra-session/rounds
fcraWorkflowRouter.post('/:id/fcra-session/rounds', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const {
    bureau = 'Experian',
    angleType = 'FCRA_FORMAL_DISPUTE',
    channel,
    roundNumber,
    trackingNumber,
    deliveredDate,
    responseReceivedDate,
    extended45DayWindow = false,
    followUpDays = 10,
    outcome = 'PENDING',
    nextAction = '',
  } = req.body || {};

  if (!ALLOWED_BUREAUS.has(bureau)) {
    return res.status(400).json({ success: false, error: 'Invalid bureau' });
  }
  if (!DISPUTE_ANGLE_META[angleType as DisputeType]) {
    return res.status(400).json({ success: false, error: 'Invalid angleType' });
  }
  const resolvedChannel: DisputeChannel =
    channel && ALLOWED_CHANNELS.has(channel)
      ? channel
      : DISPUTE_ANGLE_META[angleType as DisputeType].defaultChannel;
  const resolvedOutcome: DisputeRoundOutcome = ALLOWED_OUTCOMES.has(outcome)
    ? outcome
    : 'PENDING';

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }
  const existingRounds = client.fcraSession.disputeRounds ?? [];
  const nextRoundNum =
    Number.isFinite(Number(roundNumber)) && Number(roundNumber) >= 1
      ? Math.floor(Number(roundNumber))
      : existingRounds
          .filter((r) => r.bureau === bureau)
          .reduce((max, r) => Math.max(max, r.roundNumber), 0) + 1;

  const timers = scheduleDisputeTimers({
    deliveredDate: deliveredDate || null,
    extended45DayWindow: Boolean(extended45DayWindow),
    responseReceivedDate: responseReceivedDate || null,
    followUpDays,
  });

  const round: DisputeRoundRecord = {
    id: uuidv4(),
    roundNumber: nextRoundNum,
    bureau,
    angleType,
    channel: resolvedChannel,
    trackingNumber: trackingNumber ? String(trackingNumber).trim() : undefined,
    deliveredDate: deliveredDate ? String(deliveredDate).slice(0, 10) : undefined,
    investigationWindowDays: timers.investigationWindowDays,
    investigationDueDate: timers.investigationDueDate || undefined,
    trackingArchiveDueDate: timers.uspsArchiveByDate || undefined,
    responseReceivedDate: responseReceivedDate
      ? String(responseReceivedDate).slice(0, 10)
      : undefined,
    followUpWindowDays: responseReceivedDate ? timers.followUpWindowDays : undefined,
    followUpTargetDate: timers.followUpTargetDate || undefined,
    outcome: resolvedOutcome,
    nextAction: String(nextAction || '').trim().slice(0, 500) || undefined,
    humanReviewed: false,
    createdAt: new Date().toISOString(),
  };

  client.fcraSession.disputeRounds = [round, ...existingRounds];
  syncBureauDeadlineFromRound(client.fcraSession.investigationDeadlines, round);
  if (!client.fcraSession.completedSteps.includes(3)) {
    client.fcraSession.completedSteps.push(3);
  }
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.status(201).json({
    success: true,
    data: {
      round,
      session: client.fcraSession,
      client,
    },
  });
});

// PATCH /api/clients/:id/fcra-session/rounds/:roundId
fcraWorkflowRouter.patch('/:id/fcra-session/rounds/:roundId', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const rounds = client.fcraSession.disputeRounds ?? [];
  const idx = rounds.findIndex((r) => r.id === req.params.roundId);
  if (idx < 0) {
    return res.status(404).json({ success: false, error: 'Dispute round not found' });
  }

  const existing = rounds[idx];
  const {
    outcome,
    humanReviewed,
    deliveredDate,
    responseReceivedDate,
    trackingNumber,
    extended45DayWindow,
    followUpDays = 10,
    nextAction,
  } = req.body || {};

  if (outcome !== undefined && !ALLOWED_OUTCOMES.has(outcome)) {
    return res.status(400).json({ success: false, error: 'Invalid outcome' });
  }

  const effectiveDelivered =
    deliveredDate !== undefined ? deliveredDate || undefined : existing.deliveredDate;
  const effectiveResponse =
    responseReceivedDate !== undefined
      ? responseReceivedDate || undefined
      : existing.responseReceivedDate;
  const effectiveExtended =
    extended45DayWindow !== undefined
      ? Boolean(extended45DayWindow)
      : existing.investigationWindowDays === 45;

  const timers = scheduleDisputeTimers({
    deliveredDate: effectiveDelivered || null,
    extended45DayWindow: effectiveExtended,
    responseReceivedDate: effectiveResponse || null,
    followUpDays,
  });

  const updated: DisputeRoundRecord = {
    ...existing,
    outcome: outcome ?? existing.outcome,
    humanReviewed:
      humanReviewed !== undefined ? Boolean(humanReviewed) : existing.humanReviewed,
    trackingNumber:
      trackingNumber !== undefined
        ? trackingNumber
          ? String(trackingNumber).trim()
          : undefined
        : existing.trackingNumber,
    deliveredDate: effectiveDelivered,
    responseReceivedDate: effectiveResponse,
    investigationWindowDays: timers.investigationWindowDays,
    investigationDueDate: timers.investigationDueDate || existing.investigationDueDate,
    trackingArchiveDueDate: timers.uspsArchiveByDate || existing.trackingArchiveDueDate,
    followUpWindowDays: effectiveResponse ? timers.followUpWindowDays : existing.followUpWindowDays,
    followUpTargetDate: timers.followUpTargetDate || existing.followUpTargetDate,
    nextAction:
      nextAction !== undefined
        ? String(nextAction || '').trim().slice(0, 500) || undefined
        : existing.nextAction,
  };

  rounds[idx] = updated;
  client.fcraSession.disputeRounds = rounds;
  syncBureauDeadlineFromRound(client.fcraSession.investigationDeadlines, updated);
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.json({
    success: true,
    data: {
      round: updated,
      session: client.fcraSession,
      client,
    },
  });
});

// POST /api/clients/:id/fcra-session/deleted-history
fcraWorkflowRouter.post('/:id/fcra-session/deleted-history', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const {
    creditor,
    bureau = 'Experian',
    itemType = 'COLLECTION',
    accountNumberMasked,
    deletedOn,
    roundNumber = 1,
    noticeReceived = false,
  } = req.body || {};

  if (!creditor || typeof creditor !== 'string' || !creditor.trim()) {
    return res.status(400).json({ success: false, error: 'creditor is required' });
  }

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const snapshot: DeletedItemSnapshot = {
    id: uuidv4(),
    itemKey: normalizeItemKey({
      bureau,
      itemType,
      creditor,
      accountNumberMasked,
    }),
    bureau,
    creditor: creditor.trim(),
    itemType: itemType as NegativeItem['type'],
    accountNumberMasked: accountNumberMasked ? String(accountNumberMasked).trim() : undefined,
    deletedOn: deletedOn ? String(deletedOn).slice(0, 10) : new Date().toISOString().slice(0, 10),
    roundNumber: Math.max(1, Number(roundNumber) || 1),
    noticeReceived: Boolean(noticeReceived),
  };

  client.fcraSession.deletedHistory = [snapshot, ...(client.fcraSession.deletedHistory ?? [])];
  client.fcraSession.updatedAt = new Date().toISOString();
  saveClient(client);

  res.status(201).json({
    success: true,
    data: {
      snapshot,
      session: client.fcraSession,
      client,
    },
  });
});

// POST /api/clients/:id/fcra-session/baseline-audit
fcraWorkflowRouter.post('/:id/fcra-session/baseline-audit', (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  if (!client.fcraSession) {
    client.fcraSession = initializeFcraSession(client);
  }

  const { action = 'audit', noticeReceived } = req.body || {};
  const currentItems = client.creditProfile?.negativeItems ?? [];

  if (action === 'capture') {
    const capturedAt = new Date().toISOString();
    client.fcraSession.baselineSnapshot = currentItems.map((item) =>
      toBaselineSnapshot(item, capturedAt)
    );
    client.fcraSession.updatedAt = capturedAt;
    saveClient(client);
  }

  const baseline = client.fcraSession.baselineSnapshot ?? [];
  const deletedHistory = client.fcraSession.deletedHistory ?? [];
  const audit = auditBaselineAndReinsertions(currentItems, baseline, deletedHistory, {
    noticeReceived,
  });

  res.json({
    success: true,
    data: {
      audit,
      baselineSnapshot: baseline,
      deletedHistory,
      session: client.fcraSession,
      client,
    },
  });
});
