import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  XCircle,
  Loader2,
  CalendarClock,
  FileCheck2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { Client, DisputeLetter, DisputeLifecycleStage } from '../types/credit';
import {
  DISPUTE_LIFECYCLE_STAGES,
  inferApprovalStatus,
  inferLifecycleStage,
} from '../../shared/disputeLifecycle.js';

interface DisputeLifecycleTimelineProps {
  clientId: string;
  letter: DisputeLetter;
  readonlyMode?: boolean;
  onClientUpdated: (client: Client) => void;
}

export function DisputeLifecycleTimeline({
  clientId,
  letter,
  readonlyMode = false,
  onClientUpdated,
}: DisputeLifecycleTimelineProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const approval = inferApprovalStatus(letter);
  const currentStage = inferLifecycleStage(letter);
  const currentOrder = DISPUTE_LIFECYCLE_STAGES.find((s) => s.stage === currentStage)?.order || 4;
  const history = letter.lifecycleHistory || [];

  const handleApproval = async (decision: 'APPROVED' | 'REJECTED') => {
    setBusyAction(decision);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${clientId}/disputes/${letter.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Approval update failed (HTTP ${res.status})`);
      }
      if (json.data?.client) onClientUpdated(json.data.client);
    } catch (e: any) {
      setError(e?.message || 'Unable to update approval status.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLifecycleStage = async (
    stage: DisputeLifecycleStage,
    note: string,
    outcomeStatus?: DisputeLetter['outcomeStatus']
  ) => {
    setBusyAction(stage);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${clientId}/disputes/${letter.id}/lifecycle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stage,
          note,
          outcomeStatus,
          nextActionAt:
            stage === 'NEXT_ACTION_SCHEDULED'
              ? new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]
              : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Stage update failed (HTTP ${res.status})`);
      }
      if (json.data?.client) onClientUpdated(json.data.client);
    } catch (e: any) {
      setError(e?.message || 'Unable to advance lifecycle stage.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-4 space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#D4AF67]">
            9-Stage Dispute Lifecycle ({letter.bureau})
          </span>
          <span
            className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
              approval === 'APPROVED'
                ? 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30'
                : approval === 'REJECTED'
                ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                : 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30'
            }`}
          >
            {approval === 'APPROVED'
              ? `ADMIN APPROVED${letter.approvedBy ? ` · ${letter.approvedBy}` : ''}`
              : approval === 'REJECTED'
              ? 'REJECTED'
              : 'AWAITING ADMIN APPROVAL'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!readonlyMode && approval !== 'APPROVED' && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleApproval('APPROVED')}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#10B981] hover:bg-emerald-400 disabled:opacity-50 text-[#09090B] font-semibold text-[11px] transition-colors"
              >
                {busyAction === 'APPROVED' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3 h-3" />
                )}
                <span>Approve Dispute</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleApproval('REJECTED')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-medium"
              >
                <XCircle className="w-3 h-3" />
                <span>Reject</span>
              </button>
            </>
          )}

          {!readonlyMode && letter.status === 'SENT' && currentOrder < 7 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleLifecycleStage(
                  'RESPONSE_RECEIVED',
                  'Bureau investigation response received & logged'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#D4AF67]/15 hover:bg-[#D4AF67]/25 text-[#D4AF67] border border-[#D4AF67]/30 text-[11px] font-mono"
            >
              <Clock className="w-3 h-3" />
              <span>Log Response Received</span>
            </button>
          )}

          {!readonlyMode && currentOrder >= 7 && currentOrder < 8 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleLifecycleStage(
                  'OUTCOME_VERIFIED',
                  'Bureau deletion/update verified against follow-up credit disclosure',
                  'DELETED'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 text-[#10B981] border border-[#10B981]/30 text-[11px] font-mono"
            >
              <FileCheck2 className="w-3 h-3" />
              <span>Verify Outcome</span>
            </button>
          )}

          {!readonlyMode && currentOrder >= 8 && currentOrder < 9 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleLifecycleStage(
                  'NEXT_ACTION_SCHEDULED',
                  'Round escalation or score re-pull scheduled (+14 days)'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#F4F4F5] border border-white/[0.1] text-[11px] font-mono"
            >
              <CalendarClock className="w-3 h-3 text-[#D4AF67]" />
              <span>Schedule Next Action</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="text-[10px] font-mono text-slate-400 hover:text-[#F4F4F5] inline-flex items-center gap-1 px-2 py-1 rounded bg-[#09090B] border border-white/[0.08]"
          >
            <span>History ({history.length})</span>
            {showHistory ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* 9-Stage Progress Track */}
      <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5">
        {DISPUTE_LIFECYCLE_STAGES.map((s) => {
          const completed = s.order <= currentOrder;
          const active = s.stage === currentStage;
          return (
            <div
              key={s.stage}
              title={`${s.order}. ${s.label}: ${s.description}`}
              className={`rounded-md px-2 py-1.5 border text-center transition-colors ${
                active
                  ? 'bg-[#D4AF67]/20 border-[#D4AF67]/60 text-[#F4F4F5]'
                  : completed
                  ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
                  : 'bg-[#09090B] border-white/[0.06] text-slate-500'
              }`}
            >
              <div className="flex items-center justify-center gap-1 text-[9px] font-mono font-semibold">
                {completed && !active ? (
                  <CheckCircle2 className="w-2.5 h-2.5 text-[#10B981] shrink-0" />
                ) : (
                  <span>{s.order}.</span>
                )}
                <span className="truncate">{s.shortLabel}</span>
              </div>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {showHistory && (
        <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-1.5">
          {history.length === 0 ? (
            <div className="text-[11px] text-slate-500">
              Draft created {new Date(letter.createdAt).toLocaleString()} — lifecycle events append automatically on approval, dispatch, and response updates.
            </div>
          ) : (
            history.map((evt) => (
              <div
                key={evt.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] border-b border-white/[0.04] pb-1 last:border-b-0"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[#D4AF67]">{evt.label}</span>
                  {evt.note && <span className="text-slate-300">— {evt.note}</span>}
                </div>
                <span className="font-mono text-[10px] text-slate-500 shrink-0">
                  {evt.actorEmail} · {new Date(evt.timestamp).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
