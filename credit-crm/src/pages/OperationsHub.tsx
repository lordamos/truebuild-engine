import React, { useEffect, useState } from 'react';
import {
  Mail,
  MessageSquare,
  Send,
  Zap,
  Check,
  X,
  RefreshCw,
  ArrowUpRight,
  Bot,
  Filter,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { CommunicationLogItem, WorkflowTask } from '../types/credit';
import type { Page } from '../App';

interface OperationsHubProps {
  workspaceId: string;
  userRole?: string;
  navigate: (p: Page) => void;
}

export function OperationsHub({ workspaceId, userRole = 'admin', navigate }: OperationsHubProps) {
  const isReadOnly = userRole === 'readonly_auditor';
  const [tasks, setTasks] = useState<WorkflowTask[]>([]);
  const [comms, setComms] = useState<CommunicationLogItem[]>([]);
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [sweeping, setSweeping] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadHub = async () => {
    setLoading(true);
    const wsQuery = workspaceId && workspaceId !== 'ALL' ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    try {
      const [wfRes, cmRes] = await Promise.all([
        fetch(`/api/agency/workflows${wsQuery}`),
        fetch(`/api/agency/communications${wsQuery}`),
      ]);
      const [wfJ, cmJ] = await Promise.all([wfRes.json().catch(() => null), cmRes.json().catch(() => null)]);
      if (wfJ?.success) setTasks(wfJ.data?.tasks || []);
      if (cmJ?.success) setComms(cmJ.data?.items || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHub();
  }, [workspaceId]);

  const runSweep = async () => {
    if (isReadOnly) return;
    setSweeping(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/agency/workflows/sweep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setFeedback({
          ok: true,
          text: `Workflow sweep scanned ${json.data.clientsScanned} dossier(s) and queued ${json.data.tasksCreated} new human-approval task(s).`,
        });
        void loadHub();
      } else {
        setFeedback({ ok: false, text: json?.error || 'Workflow sweep failed.' });
      }
    } finally {
      setSweeping(false);
    }
  };

  const resolveTask = async (task: WorkflowTask, decision: 'APPROVE' | 'DISMISS') => {
    if (isReadOnly) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/clients/${encodeURIComponent(task.clientId)}/workflows/${encodeURIComponent(task.id)}/decide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        }
      );
      const json = await res.json();
      if (res.ok && json.success) {
        setFeedback({ ok: true, text: json.data?.note || `Task ${decision.toLowerCase()}d.` });
        void loadHub();
      } else {
        setFeedback({ ok: false, text: json?.error || `HTTP ${res.status}` });
      }
    } finally {
      setBusyTaskId(null);
    }
  };

  const filteredComms = comms.filter((item) => {
    const chOk = channelFilter === 'ALL' || item.channel === channelFilter;
    const sOk =
      !search.trim() ||
      `${item.clientName} ${item.subject} ${item.preview}`.toLowerCase().includes(search.toLowerCase());
    return chOk && sOk;
  });

  const pendingTasks = tasks.filter((t) => t.status === 'PENDING_APPROVAL');

  return (
    <div className="space-y-6 pb-16 text-[#F4F4F5]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-[#D4AF67]">
            <Zap className="w-3.5 h-3.5" />
            <span>TrueBuild AI · Agency Automation &amp; Communication Hub</span>
          </div>
          <h1 className="font-display text-3xl text-[#F4F4F5] mt-1">
            Workflow Automation &amp; Communications
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Centralized task approvals, automated statutory deadline/document triggers, emails, certified letters, and client portal messaging.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {!isReadOnly && (
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void runSweep()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs uppercase tracking-wider disabled:opacity-50"
            >
              <Bot className="w-4 h-4" />
              <span>{sweeping ? 'Scanning Dossiers…' : 'Run Automation Sweep'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadHub()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#141418] border border-white/[0.12] text-xs font-mono text-zinc-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#D4AF67] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
            feedback.ok
              ? 'bg-[#10B981]/10 border-[#10B981]/35 text-[#10B981]'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Split Workspace: Workflow Automation Queue + Unified Communication Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Column 1: Workflow Automation & Approval Queue */}
        <section className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Workflow Automation Queue ({pendingTasks.length} awaiting approval)
            </h2>
            <span className="text-[11px] font-mono text-zinc-400">
              Total logged: {tasks.length}
            </span>
          </div>

          {tasks.length === 0 ? (
            <div className="text-xs text-zinc-500 py-8 text-center">
              No workflow tasks queued yet. Run an Automation Sweep or orchestrate any client dossier to generate tasks.
            </div>
          ) : (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67]">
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
                        <span className="text-xs font-semibold text-[#F4F4F5]">{task.clientName}</span>
                      </div>
                      <div className="text-xs font-medium text-zinc-200">{task.title}</div>
                      <p className="text-[11px] text-zinc-400">{task.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate({ name: 'client', id: task.clientId })}
                      className="text-zinc-400 hover:text-[#D4AF67] p-1"
                      title="Open client dossier"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                  </div>

                  {task.draftPreview && (
                    <div className="text-[11px] font-mono text-zinc-300 bg-[#141418] border border-white/[0.06] rounded p-2">
                      {task.draftPreview}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] font-mono text-zinc-500">
                      {new Date(task.createdAt).toLocaleString()}
                    </span>
                    {task.status === 'PENDING_APPROVAL' ? (
                      !isReadOnly && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void resolveTask(task, 'APPROVE')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#10B981] text-[#09090B] font-semibold text-[11px]"
                          >
                            <Check className="w-3 h-3" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void resolveTask(task, 'DISMISS')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] text-zinc-300 text-[11px]"
                          >
                            <X className="w-3 h-3" /> Dismiss
                          </button>
                        </div>
                      )
                    ) : (
                      <span className="text-[10px] font-mono text-[#10B981]">{task.status}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Column 2: Centralized Communication Hub */}
        <section className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67] flex items-center gap-2">
              <MessageSquare className="w-4 h-4" />
              <span>Central Communication Hub ({filteredComms.length})</span>
            </h2>
            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-zinc-400" />
              <select
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                className="rounded bg-[#09090B] border border-white/[0.12] px-2 py-1 text-[11px] font-mono text-zinc-200"
              >
                <option value="ALL">All Channels</option>
                <option value="EMAIL">Emails</option>
                <option value="CERTIFIED_MAIL">Certified Mail</option>
                <option value="PORTAL_MESSAGE">Portal Messages</option>
                <option value="AI_DRAFT">AI Drafts</option>
              </select>
            </div>
          </div>

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search communications by client, tracking ID, or message…"
            className="w-full rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-2 text-xs text-[#F4F4F5] placeholder:text-zinc-500 outline-none focus:border-[#D4AF67]"
          />

          {filteredComms.length === 0 ? (
            <div className="text-xs text-zinc-500 py-8 text-center">
              No correspondence, portal messages, or AI drafts match the current filter.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
              {filteredComms.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      {item.channel === 'EMAIL' ? (
                        <Mail className="w-3.5 h-3.5 text-[#D4AF67] shrink-0" />
                      ) : item.channel === 'CERTIFIED_MAIL' ? (
                        <Send className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      )}
                      <span className="font-semibold text-[#F4F4F5] truncate">{item.clientName}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                        {item.channel}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-[#D4AF67] shrink-0">{item.status}</span>
                  </div>
                  <div className="text-xs text-zinc-200 font-medium">{item.subject}</div>
                  <p className="text-[11px] text-zinc-400 line-clamp-2">{item.preview}</p>
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500 pt-1">
                    <span>{new Date(item.timestamp).toLocaleString()}</span>
                    <button
                      type="button"
                      onClick={() => navigate({ name: 'client', id: item.clientId })}
                      className="text-[#D4AF67] hover:underline"
                    >
                      View in Dossier →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
