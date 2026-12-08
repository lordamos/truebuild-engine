import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FastForward,
  History,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  DISPUTE_ANGLE_META,
  type Client,
  type DisputeChannel,
  type DisputeRoundOutcome,
  type DisputeRoundRecord,
  type DisputeType,
  type FcraWalkthroughSession,
} from '../../shared/types/credit.js';
import { DISPUTE_CHANNEL_LABELS } from '../../shared/disputeTimers.js';
import {
  suggestNextRoundAngle,
  type BaselineAuditSummary,
} from '../../shared/disputeEngine.js';
import { TacticPlaybookChecklist } from './TacticPlaybookChecklist';

interface DisputeRoundQueuePanelProps {
  client: Client;
  session: FcraWalkthroughSession | null;
  defaultBureau: 'Equifax' | 'Experian' | 'TransUnion';
  defaultAngle: DisputeType;
  defaultChannel: DisputeChannel;
  checkedTacticSteps: Record<string, boolean>;
  onToggleTacticStep: (angle: DisputeType, stepText: string) => void;
  onSessionUpdate: (session: FcraWalkthroughSession, updatedClient?: Client) => void;
  onPrepareNextRound?: (
    bureau: 'Equifax' | 'Experian' | 'TransUnion',
    suggestedAngle: DisputeType,
    roundNumber: number
  ) => void;
}

const OUTCOME_LABELS: Record<DisputeRoundOutcome, string> = {
  PENDING: 'Pending',
  DELETED: 'Deleted ✓',
  VERIFIED_UNCHANGED: 'Verified Unchanged',
  PARTIALLY_MODIFIED: 'Partially Modified',
  REINSERTED: 'Reinserted ⚠',
  NO_RESPONSE: 'No Response (Expired)',
};

export function DisputeRoundQueuePanel({
  client,
  session,
  defaultBureau,
  defaultAngle,
  defaultChannel,
  checkedTacticSteps,
  onToggleTacticStep,
  onSessionUpdate,
  onPrepareNextRound,
}: DisputeRoundQueuePanelProps) {
  const [showNewRoundForm, setShowNewRoundForm] = useState(false);
  const [formBureau, setFormBureau] = useState<'Equifax' | 'Experian' | 'TransUnion'>(defaultBureau);
  const [formAngle, setFormAngle] = useState<DisputeType>(defaultAngle);
  const [formChannel, setFormChannel] = useState<DisputeChannel>(defaultChannel);
  const [formRoundNum, setFormRoundNum] = useState<number>(1);
  const [formTracking, setFormTracking] = useState('');
  const [formDelivered, setFormDelivered] = useState('');
  const [formResponseDate, setFormResponseDate] = useState('');
  const [formExtended45, setFormExtended45] = useState(false);
  const [formNextAction, setFormNextAction] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<BaselineAuditSummary | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rounds = session?.disputeRounds ?? [];
  const baselineCount = session?.baselineSnapshot?.length ?? 0;

  async function handleCreateRound(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('create');
    setError(null);
    try {
      const resp = await fetch(`/api/clients/${encodeURIComponent(client.id)}/fcra-session/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bureau: formBureau,
          angleType: formAngle,
          channel: formChannel,
          roundNumber: formRoundNum,
          trackingNumber: formTracking.trim() || undefined,
          deliveredDate: formDelivered || undefined,
          responseReceivedDate: formResponseDate || undefined,
          extended45DayWindow: formExtended45,
          nextAction: formNextAction.trim() || undefined,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      onSessionUpdate(json.data.session, json.data.client);
      setShowNewRoundForm(false);
      setFormTracking('');
      setFormNextAction('');
    } catch (err: any) {
      setError(err?.message || 'Failed to create dispute round');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePatchRound(
    roundId: string,
    patch: Partial<{ outcome: DisputeRoundOutcome; humanReviewed: boolean }>
  ) {
    setBusyId(roundId);
    setError(null);
    try {
      const resp = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/fcra-session/rounds/${encodeURIComponent(roundId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      onSessionUpdate(json.data.session, json.data.client);
    } catch (err: any) {
      setError(err?.message || 'Failed to update dispute round');
    } finally {
      setBusyId(null);
    }
  }

  function openNextRoundFrom(round: DisputeRoundRecord) {
    const nextAngle = suggestNextRoundAngle(round.outcome, round.angleType);
    const nextNum = round.roundNumber + 1;
    setFormBureau(round.bureau);
    setFormAngle(nextAngle);
    setFormChannel(DISPUTE_ANGLE_META[nextAngle].defaultChannel);
    setFormRoundNum(nextNum);
    setFormNextAction(
      `Round #${nextNum} escalation from Round #${round.roundNumber} (${OUTCOME_LABELS[round.outcome]})`
    );
    setShowNewRoundForm(true);
    if (onPrepareNextRound) {
      onPrepareNextRound(round.bureau, nextAngle, nextNum);
    }
  }

  async function handleBaselineAudit(action: 'capture' | 'audit') {
    setAuditBusy(true);
    setError(null);
    try {
      const resp = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/fcra-session/baseline-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      setAuditResult(json.data.audit);
      onSessionUpdate(json.data.session, json.data.client);
    } catch (err: any) {
      setError(err?.message || 'Failed to run baseline audit');
    } finally {
      setAuditBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Round-by-Round Queue & Next-Round Builder */}
      <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 shadow-lux-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-4 h-4 text-lux-gold" />
            <div>
              <h4 className="text-sm font-bold text-white">
                Dispute Round Queue &amp; Next-Round Builder ({rounds.length})
              </h4>
              <p className="text-xs text-slate-400">
                Track round outcomes, human sign-off, USPS archival dates, and escalate directly to Round #N+1
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const nextNum =
                rounds
                  .filter((r) => r.bureau === defaultBureau)
                  .reduce((max, r) => Math.max(max, r.roundNumber), 0) + 1;
              setFormBureau(defaultBureau);
              setFormAngle(defaultAngle);
              setFormChannel(defaultChannel);
              setFormRoundNum(nextNum);
              setShowNewRoundForm((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border-gold bg-lux-gold/10 px-3.5 py-2 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {showNewRoundForm ? 'Close Round Form' : 'Log / Build Round'}
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {showNewRoundForm && (
          <form
            onSubmit={handleCreateRound}
            className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <label className="text-[11px] text-slate-300">
                Bureau
                <select
                  value={formBureau}
                  onChange={(e) => setFormBureau(e.target.value as any)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="Equifax">Equifax</option>
                  <option value="Experian">Experian</option>
                  <option value="TransUnion">TransUnion</option>
                </select>
              </label>

              <label className="text-[11px] text-slate-300">
                Round #
                <input
                  type="number"
                  min={1}
                  value={formRoundNum}
                  onChange={(e) => setFormRoundNum(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white tabular-nums"
                />
              </label>

              <label className="text-[11px] text-slate-300 sm:col-span-2">
                Escalation Angle
                <select
                  value={formAngle}
                  onChange={(e) => {
                    const next = e.target.value as DisputeType;
                    setFormAngle(next);
                    setFormChannel(DISPUTE_ANGLE_META[next].defaultChannel);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  {(Object.keys(DISPUTE_ANGLE_META) as DisputeType[]).map((key) => (
                    <option key={key} value={key}>
                      {DISPUTE_ANGLE_META[key].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <label className="text-[11px] text-slate-300">
                Channel
                <select
                  value={formChannel}
                  onChange={(e) => setFormChannel(e.target.value as DisputeChannel)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  {(Object.keys(DISPUTE_CHANNEL_LABELS) as DisputeChannel[]).map((ch) => (
                    <option key={ch} value={ch}>
                      {DISPUTE_CHANNEL_LABELS[ch]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[11px] text-slate-300">
                USPS Tracking #
                <input
                  type="text"
                  value={formTracking}
                  onChange={(e) => setFormTracking(e.target.value)}
                  placeholder="Optional tracking #"
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </label>

              <label className="text-[11px] text-slate-300">
                Delivered Date
                <input
                  type="date"
                  value={formDelivered}
                  onChange={(e) => setFormDelivered(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </label>

              <label className="text-[11px] text-slate-300">
                Response Date
                <input
                  type="date"
                  value={formResponseDate}
                  onChange={(e) => setFormResponseDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={formNextAction}
                onChange={(e) => setFormNextAction(e.target.value)}
                placeholder="Next action / notes for this round..."
                className="flex-1 min-w-[220px] rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-white"
              />
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={formExtended45}
                  onChange={(e) => setFormExtended45(e.target.checked)}
                />
                45d Window
              </label>
              <button
                type="submit"
                disabled={busyId === 'create'}
                className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {busyId === 'create' ? 'Saving...' : `Save Round #${formRoundNum}`}
              </button>
            </div>

            <TacticPlaybookChecklist
              angle={formAngle}
              checkedSteps={checkedTacticSteps}
              onToggleStep={onToggleTacticStep}
              className="mt-1"
            />
          </form>
        )}

        {rounds.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-4 text-center text-xs text-slate-400">
            No dispute rounds logged yet. Click &ldquo;Log / Build Round&rdquo; to track round outcomes and build Round #2+ escalations.
          </p>
        ) : (
          <div className="space-y-2.5">
            {rounds.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-lux-gold/15 border border-border-gold px-2 py-0.5 text-[11px] font-bold text-lux-gold">
                      Round #{r.roundNumber} · {r.bureau}
                    </span>
                    <span className="text-xs font-semibold text-white">
                      {DISPUTE_ANGLE_META[r.angleType]?.label || r.angleType}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                      {DISPUTE_CHANNEL_LABELS[r.channel] || r.channel}
                    </span>
                    {r.humanReviewed && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" /> Reviewed
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span>Window: {r.investigationWindowDays}d</span>
                    {r.investigationDueDate && <span>Due: {r.investigationDueDate}</span>}
                    {r.trackingArchiveDueDate && (
                      <span className="text-amber-300">Archive By: {r.trackingArchiveDueDate}</span>
                    )}
                    {r.followUpTargetDate && (
                      <span className="text-sky-300">Follow-Up: {r.followUpTargetDate}</span>
                    )}
                    {r.nextAction && <span className="text-slate-300">· {r.nextAction}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    value={r.outcome}
                    disabled={busyId === r.id}
                    onChange={(e) =>
                      handlePatchRound(r.id, { outcome: e.target.value as DisputeRoundOutcome })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                  >
                    {(Object.keys(OUTCOME_LABELS) as DisputeRoundOutcome[]).map((oKey) => (
                      <option key={oKey} value={oKey}>
                        {OUTCOME_LABELS[oKey]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={busyId === r.id}
                    onClick={() => handlePatchRound(r.id, { humanReviewed: !r.humanReviewed })}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-emerald-500/50"
                  >
                    {r.humanReviewed ? 'Unmark Review' : 'Mark Reviewed'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openNextRoundFrom(r)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/30"
                  >
                    <FastForward className="w-3 h-3" />
                    Next Round (#{r.roundNumber + 1})
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Baseline ("Steel Shot") Diff & Reinsertion Guard */}
      <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 shadow-lux-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-white">
              Baseline Snapshot Diff &amp; 5-Day Reinsertion Guard
            </h4>
            <p className="text-xs text-slate-400">
              Capture a baseline (&ldquo;steel shot&rdquo;) snapshot ({baselineCount} items saved) to detect partial field modifications and deleted-item reinsertions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={auditBusy}
              onClick={() => handleBaselineAudit('capture')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-lux-gold disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              Capture Baseline
            </button>
            <button
              type="button"
              disabled={auditBusy}
              onClick={() => handleBaselineAudit('audit')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-gold bg-lux-gold/10 px-3 py-1.5 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditBusy ? 'animate-spin' : ''}`} />
              Run Diff &amp; Reinsertion Audit
            </button>
          </div>
        </div>

        {auditResult && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-3">
              <span className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-300">
                Items Audited: <strong>{auditResult.diffs.length}</strong>
              </span>
              <span className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-sky-300">
                Partially Modified: <strong>{auditResult.partiallyModifiedCount}</strong>
              </span>
              <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-rose-300">
                Reinsertions Flagged: <strong>{auditResult.reinsertions.length}</strong>
              </span>
            </div>

            {auditResult.reinsertions.map((hit) => (
              <div
                key={hit.itemKey}
                className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-start gap-2 text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Reinsertion Detected: {hit.creditor} ({hit.bureau})
                    </p>
                    <p className="text-[11px] text-rose-300">
                      Deleted on {hit.deletedOn} · Detected {hit.detectedDate} · 5-Business-Day Notice Target: {hit.fiveBusinessDayNoticeTarget}
                      {hit.potentialNoticeIssue ? ' (Missing § 1681i(a)(5)(B) notice flagged)' : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const b = (['Equifax', 'Experian', 'TransUnion'] as const).find((x) =>
                      hit.bureau.includes(x)
                    ) || 'Experian';
                    setFormBureau(b);
                    setFormAngle('REINSERTION_CHALLENGE');
                    setFormChannel('USPS_CERTIFIED');
                    setFormNextAction(`Reinsertion challenge for ${hit.creditor} (deleted ${hit.deletedOn})`);
                    setShowNewRoundForm(true);
                  }}
                  className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  Build Reinsertion Round
                </button>
              </div>
            ))}

            {auditResult.diffs
              .filter((d) => d.isPartiallyModified)
              .map((diff) => (
                <div
                  key={diff.itemKey}
                  className="rounded-xl border border-sky-500/30 bg-sky-950/20 p-3 space-y-1"
                >
                  <p className="font-semibold text-sky-200">
                    Partially Modified: {diff.creditor} ({diff.bureau})
                  </p>
                  <ul className="list-disc pl-4 text-[11px] text-slate-300 space-y-0.5">
                    {Object.entries(diff.changedFields).map(([field, vals]) => (
                      <li key={field}>
                        <code>{field}</code>: {String(vals.old ?? '—')} → {String(vals.new ?? '—')}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
