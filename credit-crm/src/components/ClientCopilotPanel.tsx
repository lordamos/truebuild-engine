import React, { useState } from 'react';
import {
  Bot,
  Sparkles,
  Send,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  ArrowRight,
  Lock,
} from 'lucide-react';
import type { Client, CopilotAnswer, CopilotRecommendation } from '../types/credit';

const PRESET_QUESTIONS = [
  'Analyze personal credit utilization & accounts',
  'What inaccurate items need investigation?',
  'Which documents are missing?',
  'What changed since the previous credit report?',
  'Which disputes are awaiting responses?',
  'What evidence supports each dispute?',
  'What is the next recommended action?',
] as const;

interface ClientCopilotPanelProps {
  client: Client;
  readonlyMode?: boolean;
  onClientUpdated?: (updatedClient: Client) => void;
}

export function ClientCopilotPanel({
  client,
  readonlyMode = false,
  onClientUpdated,
}: ClientCopilotPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [stagingId, setStagingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeAnswer, setActiveAnswer] = useState<CopilotAnswer | null>(
    client.copilotHistory?.[0] || null
  );

  const askCopilot = async (q: string) => {
    const promptText = q.trim();
    if (!promptText) return;
    setAsking(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.id)}/copilot/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: promptText }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Copilot request failed (HTTP ${res.status})`);
      }
      setActiveAnswer(json.data);
      setQuestion('');
    } catch (e: any) {
      setError(e?.message || 'Unable to query AI Client Copilot.');
    } finally {
      setAsking(false);
    }
  };

  const approveRecommendation = async (rec: CopilotRecommendation) => {
    if (readonlyMode) return;
    setStagingId(rec.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.id)}/copilot/stage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionType: rec.actionType,
          ...(rec.payload || {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Failed to stage recommendation (HTTP ${res.status})`);
      }
      if (json.data?.client) {
        onClientUpdated?.(json.data.client);
      }
      setNotice(`Human-approved action executed: ${rec.title}`);
    } catch (e: any) {
      setError(e?.message || 'Could not execute recommendation.');
    } finally {
      setStagingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-[#141418] border border-[#D4AF67]/30 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#D4AF67]/15 border border-[#D4AF67]/35 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-[#D4AF67]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#F4F4F5]">
                  TrueBuild AI Client Copilot
                </h3>
                <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
                  Human Approval Required
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Forensic dossier assistant grounded in uploaded documents, 3-bureau contradictions, and 30-day statutory clocks. PII is automatically redacted before external synthesis.
              </p>
            </div>
          </div>
          {readonlyMode && (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1 rounded bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30 shrink-0">
              <Lock className="w-3 h-3" /> Read-Only Audit Mode
            </span>
          )}
        </div>

        {/* Canonical Preset Questions */}
        <div className="space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Quick Dossier Intelligence Prompts
          </div>
          <div className="flex flex-wrap gap-2">
            {PRESET_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={asking}
                onClick={() => void askCopilot(q)}
                className="text-xs px-3 py-1.5 rounded-lg bg-[#09090B] hover:bg-[#D4AF67]/15 border border-white/[0.1] hover:border-[#D4AF67]/40 text-[#F4F4F5] transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3 text-[#D4AF67] shrink-0" />
                <span>{q}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Free-form Question Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askCopilot(question);
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={`Ask about ${client.firstName} ${client.lastName}'s inaccuracies, missing docs, score deltas, or next action…`}
            className="flex-1 rounded-lg bg-[#09090B] border border-white/[0.12] focus:border-[#D4AF67] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder:text-slate-500 outline-none"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#D4AF67] hover:bg-[#E4C484] disabled:opacity-50 text-[#09090B] font-semibold text-xs uppercase tracking-wider shrink-0 transition-colors"
          >
            {asking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>{asking ? 'Analyzing…' : 'Ask Copilot'}</span>
          </button>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="p-3 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[#10B981] text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Copilot Answer & Human-Approved Action Recommendations */}
      {activeAnswer && (
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#D4AF67]">
                Query: {activeAnswer.question}
              </div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                Engine: {activeAnswer.model} · Generated {new Date(activeAnswer.generatedAt).toLocaleString()}
              </div>
            </div>
            {activeAnswer.redactedForExternalLlm && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/25 shrink-0">
                <ShieldCheck className="w-3 h-3" /> PII Redacted Context
              </span>
            )}
          </div>

          <div className="rounded-lg bg-[#09090B] border border-white/[0.07] p-4 text-xs sm:text-sm text-[#F4F4F5] whitespace-pre-wrap leading-relaxed">
            {activeAnswer.answer}
          </div>

          {activeAnswer.citations.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Dossier Citations ({activeAnswer.citations.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeAnswer.citations.map((c, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.08] text-[11px] font-mono text-slate-300"
                  >
                    <FileText className="w-3 h-3 text-[#D4AF67]" />
                    <span className="text-[#D4AF67]">{c.type}:</span>
                    <span>{c.label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {activeAnswer.recommendations.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#F59E0B]">
                Prepared Drafts & Next Actions (Awaiting Human Approval)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {activeAnswer.recommendations.map((rec) => {
                  const supportedExec = rec.actionType === 'STAGE_DISPUTES' || rec.actionType === 'REQUEST_DOCUMENT';
                  return (
                    <div
                      key={rec.id}
                      className="rounded-lg bg-[#09090B] border border-[#D4AF67]/25 p-3.5 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#F4F4F5]">{rec.title}</div>
                        <p className="text-[11px] text-slate-400 mt-1">{rec.description}</p>
                      </div>
                      {supportedExec && !readonlyMode && (
                        <button
                          type="button"
                          disabled={stagingId === rec.id}
                          onClick={() => void approveRecommendation(rec)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D4AF67]/15 hover:bg-[#D4AF67] text-[#D4AF67] hover:text-[#09090B] border border-[#D4AF67]/35 text-[11px] font-semibold transition-colors"
                        >
                          {stagingId === rec.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ArrowRight className="w-3 h-3" />
                          )}
                          <span>Approve & Stage Action</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
