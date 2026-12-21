import React, { useState } from 'react';
import {
  Bot,
  Play,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  FileBarChart2,
  Printer,
  Check,
  X,
  Loader2,
  Lock,
  Sparkles,
} from 'lucide-react';
import type {
  Client,
  ClientProgressReport,
  OrchestrationRunRecord,
  WorkflowTask,
} from '../types/credit';

interface TrueBuildOrchestratorPanelProps {
  client: Client;
  readonlyMode?: boolean;
  onClientUpdated: (updated: Client) => void;
}

const STATUS_STYLES: Record<string, string> = {
  PASS: 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30',
  ACTION_NEEDED: 'bg-[#D4AF67]/15 text-[#D4AF67] border-[#D4AF67]/35',
  WARNING: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35',
  BLOCKED: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
};

export function TrueBuildOrchestratorPanel({
  client,
  readonlyMode = false,
  onClientUpdated,
}: TrueBuildOrchestratorPanelProps) {
  const [running, setRunning] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [v3Busy, setV3Busy] = useState(false);
  const [report, setReport] = useState<ClientProgressReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const latestRun: OrchestrationRunRecord | undefined = client.orchestrationRuns?.[0];
  const tasks: WorkflowTask[] = client.workflowTasks || [];
  const pendingTasks = tasks.filter((t) => t.status === 'PENDING_APPROVAL');

  const runOrchestrator = async () => {
    if (readonlyMode) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.id)}/orchestrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Orchestration failed (HTTP ${res.status})`);
      }
      if (json.data?.client) {
        onClientUpdated(json.data.client);
      }
      setNotice(
        `Overseer Agent coordinated all 8 specialized agents (Readiness ${json.data?.run?.readinessScore}/100 · ${json.data?.newTasks?.length || 0} new task(s) queued).`
      );
    } catch (e: any) {
      setError(e?.message || 'Unable to run TrueBuild AI Orchestrator.');
    } finally {
      setRunning(false);
    }
  };

  const decideTask = async (taskId: string, decision: 'APPROVE' | 'DISMISS') => {
    if (readonlyMode) return;
    setBusyTaskId(taskId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/workflows/${encodeURIComponent(taskId)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Task action failed (HTTP ${res.status})`);
      }
      if (json.data?.client) {
        onClientUpdated(json.data.client);
      }
      setNotice(json.data?.note || `Task ${decision.toLowerCase()}d.`);
    } catch (e: any) {
      setError(e?.message || 'Could not resolve workflow task.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const generateReport = async () => {
    setReportBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.id)}/progress-report`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Could not generate progress report.');
      }
      setReport(json.data);
    } catch (e: any) {
      setError(e?.message || 'Report generator error.');
    } finally {
      setReportBusy(false);
    }
  };

  const runV3Parallel = async () => {
    if (readonlyMode) return;
    setV3Busy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.id)}/v3-resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeEscalations: true, includeSecondaryFreezes: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Engine 3.0 failed (HTTP ${res.status})`);
      }
      if (json.data?.client) {
        onClientUpdated(json.data.client);
      }
      setNotice(json.data?.resolution?.summary || 'Engine 3.0 Unrestricted Parallel Resolution complete.');
    } catch (e: any) {
      setError(e?.message || 'Unable to run Engine 3.0 Parallel Resolution.');
    } finally {
      setV3Busy(false);
    }
  };

  const printBrandedReport = () => {
    if (!report) return;
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`<!doctype html><html><head><title>${report.agency.brandTitle} - ${report.client.fullName}</title>
      <style>body{font-family:system-ui,sans-serif;background:#09090B;color:#F4F4F5;padding:36px;line-height:1.5}.card{background:#141418;border:1px solid #2b2b34;border-radius:12px;padding:20px;margin-bottom:16px}.gold{color:#D4AF67}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}table{width:100%;border-collapse:collapse;font-size:13px}td,th{border-bottom:1px solid #27272a;padding:8px;text-align:left}</style></head>
      <body>
        <div class="card"><div class="gold" style="font-size:11px;letter-spacing:.15em;text-transform:uppercase">${report.agency.workspaceName}</div>
        <h1 style="margin:6px 0 4px">${report.agency.brandTitle}</h1>
        <div style="color:#a1a1aa;font-size:13px">${report.client.fullName} · ${report.client.companyName} · EIN ${report.client.einMasked} · Report ${report.reportId}</div></div>
        <div class="grid card">
          <div><div style="font-size:11px;color:#a1a1aa">Equifax</div><strong style="font-size:24px">${report.scores.equifax ?? '—'}</strong></div>
          <div><div style="font-size:11px;color:#a1a1aa">Experian</div><strong style="font-size:24px">${report.scores.experian ?? '—'}</strong></div>
          <div><div style="font-size:11px;color:#a1a1aa">TransUnion</div><strong style="font-size:24px">${report.scores.transunion ?? '—'}</strong></div>
          <div><div style="font-size:11px;color:#a1a1aa">Avg Score Delta</div><strong class="gold" style="font-size:24px">${report.scores.deltaAverage >= 0 ? '+' : ''}${report.scores.deltaAverage} pts</strong></div>
        </div>
        <div class="card"><h3 class="gold">Dispute &amp; Milestone Summary</h3>
        <p>Drafted/Active: ${report.disputes.totalDraftedOrSent} · Dispatched: ${report.disputes.dispatched} · Verified Deletions: ${report.disputes.verifiedDeletions}</p>
        <ul>${report.nextMilestones.map((m) => `<li>${m}</li>`).join('')}</ul></div>
        <p style="font-size:11px;color:#71717a">${report.croaComplianceNotice}</p>
      </body></html>`);
    win.document.close();
    win.print();
  };

  return (
    <div className="space-y-6">
      {/* Header Control Bar */}
      <div className="rounded-xl bg-[#141418] border border-[#D4AF67]/35 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#D4AF67]/15 border border-[#D4AF67]/40 flex items-center justify-center shrink-0">
            <Bot className="w-6 h-6 text-[#D4AF67]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-[#F4F4F5]">
                TrueBuild AI · 8-Agent Autonomous Orchestrator
              </h3>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
                Human Approval Gate Active
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Coordinates Intake, Document, Credit Analyst, Dispute, Compliance, Monitoring, Client Relations &amp; Overseer agents across this dossier.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={reportBusy}
            onClick={() => void generateReport()}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#09090B] hover:border-[#D4AF67]/55 border border-white/[0.12] text-xs font-medium text-[#F4F4F5]"
          >
            {reportBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileBarChart2 className="w-3.5 h-3.5 text-[#D4AF67]" />}
            <span>Generate Progress Report</span>
          </button>

          {!readonlyMode ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={running}
                onClick={() => void runOrchestrator()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] disabled:opacity-50 text-[#09090B] font-semibold text-xs uppercase tracking-wider shadow-glow-gold"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>{running ? 'Coordinating 8 Agents…' : 'Run TrueBuild AI Scan'}</span>
              </button>
              <button
                type="button"
                disabled={v3Busy}
                onClick={() => void runV3Parallel()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 disabled:opacity-50 text-[#09090B] font-semibold text-xs uppercase tracking-wider"
              >
                {v3Busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>{v3Busy ? 'Resolving 3.0…' : 'Run Engine 3.0 Parallel Resolution'}</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-3 py-1.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
              <Lock className="w-3 h-3" /> Read-Only Audit
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-300 text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[#10B981] text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Engine 3.0 Unrestricted Parallel Resolution Summary */}
      {client.v3Resolution && (
        <div className="rounded-xl bg-[#141418] border border-[#10B981]/35 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#10B981] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Engine 3.0 Unrestricted Parallel Resolution · {new Date(client.v3Resolution.ranAt).toLocaleString()}</span>
              </div>
              <p className="text-xs text-zinc-200 mt-1">{client.v3Resolution.summary}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono shrink-0">
              <span className="px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.1] text-white">
                Credit: {client.v3Resolution.creditItemsCount}
              </span>
              <span className="px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.1] text-sky-300">
                Banking (Chex/EWS): {client.v3Resolution.bankingItemsCount}
              </span>
              <span className="px-2.5 py-1 rounded bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981]">
                Drafts Created: {client.v3Resolution.draftsGenerated}
              </span>
            </div>
          </div>

          {client.v3Resolution.opportunities.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {client.v3Resolution.opportunities.slice(0, 6).map((opp) => (
                <div key={opp.rowId} className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{opp.furnisher}</span>
                    <span className="text-[10px] font-mono uppercase text-[#D4AF67]">
                      {opp.agency} · {opp.type.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {opp.checks.slice(0, 2).map((chk, idx) => (
                      <div key={idx} className="text-[11px] text-zinc-300">
                        <span className="font-mono text-[#10B981] mr-1.5">[{chk.route}]</span>
                        {chk.detail}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {client.v3Resolution.secondaryFreezeTargets.length > 0 && (
            <div className="text-[11px] font-mono text-zinc-400">
              Secondary Freeze Pack Ready: {client.v3Resolution.secondaryFreezeTargets.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* 8-Agent Coordination Findings Grid */}
      {latestRun && (
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#D4AF67] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Latest Overseer Run · {new Date(latestRun.triggeredAt).toLocaleString()}</span>
              </div>
              <p className="text-xs text-zinc-200 mt-1">{latestRun.overseerSummary}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-mono px-3 py-1 rounded-lg bg-[#09090B] border border-white/[0.1] text-[#D4AF67]">
                Readiness: {latestRun.readinessScore}/100
              </span>
              <span
                className={`text-xs font-mono px-3 py-1 rounded-lg border ${
                  latestRun.compliancePassed
                    ? 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                }`}
              >
                Compliance: {latestRun.compliancePassed ? 'PASSED' : 'BLOCKED'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {latestRun.findings.map((f) => (
              <div
                key={f.agentRole}
                className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 space-y-2 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F4F4F5]">{f.agentTitle}</span>
                    <span
                      className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                        STATUS_STYLES[f.status] || STATUS_STYLES.ACTION_NEEDED
                      }`}
                    >
                      {f.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300 leading-relaxed">{f.summary}</p>
                </div>
                {f.evidence.length > 0 && (
                  <div className="pt-2 border-t border-white/[0.06] space-y-0.5 text-[10px] font-mono text-zinc-400">
                    {f.evidence.slice(0, 2).map((ev, i) => (
                      <div key={i} className="truncate" title={ev}>
                        • {ev}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Human Approval Workflow Task Queue */}
      <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />
            <span>Human Approval Task Queue ({pendingTasks.length} pending)</span>
          </h3>
        </div>

        {tasks.length === 0 ? (
          <p className="text-xs text-zinc-500 py-3">
            Click &quot;Run TrueBuild AI Scan&quot; above to let the 8 specialized agents audit this file and prepare recommended actions for your approval.
          </p>
        ) : (
          <div className="space-y-2.5">
            {tasks.map((task) => (
              <div
                key={task.id}
                className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67] border border-[#D4AF67]/30">
                      {task.agentRole}
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        task.priority === 'CRITICAL'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-[#F59E0B]/15 text-[#F59E0B]'
                      }`}
                    >
                      {task.priority}
                    </span>
                    <span className="text-xs font-semibold text-[#F4F4F5]">{task.title}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{task.description}</p>
                  {task.draftPreview && (
                    <div className="text-[11px] font-mono text-zinc-300 bg-[#141418] border border-white/[0.06] rounded p-2 mt-1">
                      Draft: {task.draftPreview}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {task.status === 'PENDING_APPROVAL' ? (
                    !readonlyMode && (
                      <>
                        <button
                          type="button"
                          disabled={busyTaskId === task.id}
                          onClick={() => void decideTask(task.id, 'APPROVE')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 disabled:opacity-50 text-[#09090B] font-semibold text-[11px]"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve &amp; Execute
                        </button>
                        <button
                          type="button"
                          disabled={busyTaskId === task.id}
                          onClick={() => void decideTask(task.id, 'DISMISS')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 text-[11px]"
                        >
                          <X className="w-3.5 h-3.5" /> Dismiss
                        </button>
                      </>
                    )
                  ) : (
                    <span
                      className={`text-[10px] font-mono px-2 py-1 rounded ${
                        task.status === 'APPROVED_EXECUTED'
                          ? 'bg-[#10B981]/15 text-[#10B981]'
                          : 'bg-white/[0.05] text-zinc-500'
                      }`}
                    >
                      {task.status}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Branded Client Progress Report Card */}
      {report && (
        <div className="rounded-xl bg-[#141418] border border-[#D4AF67]/40 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#D4AF67]">
                {report.agency.workspaceName} · {report.reportId}
              </div>
              <h3 className="font-display text-2xl text-[#F4F4F5] mt-0.5">
                {report.agency.brandTitle} — {report.client.fullName}
              </h3>
              <p className="text-xs font-mono text-zinc-400">
                {report.client.companyName} · EIN {report.client.einMasked} · Stage: {report.client.stageLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={printBrandedReport}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs shrink-0"
            >
              <Printer className="w-4 h-4" /> Print / Save Branded PDF
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Equifax', val: report.scores.equifax ?? '—' },
              { label: 'Experian', val: report.scores.experian ?? '—' },
              { label: 'TransUnion', val: report.scores.transunion ?? '—' },
              {
                label: 'Score Change',
                val: `${report.scores.deltaAverage >= 0 ? '+' : ''}${report.scores.deltaAverage} pts`,
                highlight: true,
              },
            ].map((s) => (
              <div key={s.label} className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3">
                <div className="text-[10px] font-mono uppercase text-zinc-400">{s.label}</div>
                <div className={`text-xl font-bold mt-1 ${s.highlight ? 'text-[#10B981]' : 'text-[#F4F4F5]'}`}>
                  {s.val}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 space-y-1.5">
              <div className="font-mono text-[10px] uppercase text-[#D4AF67]">Dispute &amp; Evidence Telemetry</div>
              <div className="text-zinc-300">
                Active Disputes: <strong>{report.disputes.totalDraftedOrSent}</strong> · Dispatched:{' '}
                <strong>{report.disputes.dispatched}</strong> · Deletions:{' '}
                <strong className="text-[#10B981]">{report.disputes.verifiedDeletions}</strong>
              </div>
              <div className="text-zinc-400">
                Cross-Bureau Contradictions: {report.discrepanciesCount} · Docs Collected: {report.documentsCollected}
              </div>
            </div>
            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 space-y-1.5">
              <div className="font-mono text-[10px] uppercase text-[#D4AF67]">Next Strategic Milestones</div>
              <ul className="space-y-1 text-zinc-300 list-disc list-inside">
                {report.nextMilestones.map((m, idx) => (
                  <li key={idx}>{m}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="text-[10px] font-mono text-zinc-500 border-t border-white/[0.06] pt-2">
            {report.croaComplianceNotice}
          </div>
        </div>
      )}
    </div>
  );
}
