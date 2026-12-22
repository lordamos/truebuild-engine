import React, { useEffect, useState } from 'react';
import type { Client, CommandCenterMetrics, MonitoringSyncStatus, PipelineStage } from '../types/credit';
import { PIPELINE_STAGES } from '../types/credit';
import type { Page } from '../App';
import { motion } from 'framer-motion';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  Users,
  CheckCircle2,
  DollarSign,
  Clock,
  UserPlus,
  Search,
  RefreshCw,
  AlertTriangle,
  ChevronRight,
  Filter,
  ArrowUpRight,
  X,
  FileSpreadsheet,
  Award,
  Columns3,
  List,
  Activity,
  ShieldCheck,
  Archive,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import { getClientPlanFeeSummary } from '../../shared/clientReadiness';

const API = '/api';

const STAGE_ORDER: PipelineStage[] = [
  'NEW',
  'DOCS_VERIFIED',
  'SUBMITTED',
  'APPROVED',
  'INVOICE_SENT',
  'PAID',
  'DISPUTE_ACTIVE',
  'POST_CARE',
];

const STAGE_ACCENT: Record<string, string> = {
  blue: 'bg-sky-400',
  indigo: 'bg-[#D4AF6A]',
  purple: 'bg-amber-300',
  emerald: 'bg-emerald-400',
  yellow: 'bg-amber-400',
  green: 'bg-emerald-400',
  orange: 'bg-orange-400',
  teal: 'bg-teal-400',
  gray: 'bg-slate-400',
};

const STAGE_BADGE: Record<string, string> = {
  blue: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  indigo: 'bg-[#D4AF6A]/10 text-[#E4C484] border-[#D4AF6A]/30',
  purple: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  emerald: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  yellow: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  green: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  orange: 'bg-orange-500/10 text-orange-300 border-orange-500/25',
  teal: 'bg-teal-500/10 text-teal-300 border-teal-500/25',
  gray: 'bg-white/[0.04] text-slate-300 border-white/[0.1]',
};

interface Props {
  navigate: (p: Page) => void;
  apiStatus?: 'checking' | 'online' | 'offline';
  demoEnabled?: boolean;
  workspaceId?: string;
}

export function Dashboard({ navigate, apiStatus = 'checking', demoEnabled = false, workspaceId }: Props) {
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<PipelineStage | 'ALL'>('ALL');
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [monitoringStatus, setMonitoringStatus] = useState<MonitoringSyncStatus | null>(null);
  const [commandCenter, setCommandCenter] = useState<CommandCenterMetrics | null>(null);
  const [commandFilter, setCommandFilter] = useState<{ label: string; clientIds: string[]; targetTab?: string } | null>(null);
  const [syncingMonitoring, setSyncingMonitoring] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const loadMonitoringStatus = async () => {
    try {
      const res = await fetch(`${API}/monitoring/status`);
      if (!res.ok) return;
      const json = await res.json();
      if (json?.success && json?.data) {
        setMonitoringStatus(json.data);
      }
    } catch {
      // ignore non-fatal monitoring status fetch failure
    }
  };

  const triggerMonitoringSync = async () => {
    setSyncingMonitoring(true);
    setSyncFeedback(null);
    try {
      const res = await fetch(`${API}/monitoring/sync`, { method: 'POST' });
      const json = await res.json();
      if (json?.data) {
        setMonitoringStatus(json.data);
      }
      setSyncFeedback({
        ok: Boolean(res.ok && json?.success),
        text: json?.message || json?.error || `Sync returned HTTP ${res.status}`,
      });
    } catch (err: any) {
      setSyncFeedback({
        ok: false,
        text: err?.message || 'Monitoring sync request failed',
      });
    } finally {
      setSyncingMonitoring(false);
    }
  };

  const load = async () => {
    setLoading(true);
    setApiError(null);
    const params = new URLSearchParams();
    if (workspaceId && workspaceId !== 'ALL') params.set('workspaceId', workspaceId);
    if (showArchived) params.set('includeArchived', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const wsQuery = workspaceId && workspaceId !== 'ALL' ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    try {
      const [res, cmdRes] = await Promise.all([
        fetch(`${API}/clients${qs}`),
        fetch(`${API}/monitoring/command-center${wsQuery}`).catch(() => null),
      ]);
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(
          res.status === 404
            ? 'API endpoints returned 404. Check the deployed service configuration.'
            : `Server returned non-JSON response (HTTP ${res.status}).`
        );
      }
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setClients(json.data ?? []);
      if (cmdRes && cmdRes.ok) {
        const cmdJson = await cmdRes.json().catch(() => null);
        if (cmdJson?.success) setCommandCenter(cmdJson.data);
      }
    } catch (err: any) {
      setApiError(err?.message || 'Failed to load client dossiers');
      setClients([]);
    } finally {
      setLoading(false);
    }
    void loadMonitoringStatus();
  };

  useEffect(() => {
    load();
  }, [workspaceId, showArchived]);

  const handleArchiveToggle = async (e: React.MouseEvent, c: Client) => {
    e.stopPropagation();
    const nextArchived = !c.archived;
    const promptText = nextArchived
      ? `Archive ${c.firstName} ${c.lastName}? You can restore anytime using "Show Archived".`
      : `Restore ${c.firstName} ${c.lastName} back to the active board?`;
    if (!window.confirm(promptText)) return;
    setRowBusyId(c.id);
    try {
      const res = await fetch(`${API}/clients/${c.id}/archive`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: nextArchived }),
      });
      if (res.ok) await load();
    } finally {
      setRowBusyId(null);
    }
  };

  const handleDeleteClient = async (e: React.MouseEvent, c: Client) => {
    e.stopPropagation();
    if (
      !window.confirm(
        `Permanently delete ${c.firstName} ${c.lastName}${
          c.companyName ? ` (${c.companyName})` : ''
        }? This cannot be undone.`
      )
    ) {
      return;
    }
    setRowBusyId(c.id);
    try {
      const res = await fetch(`${API}/clients/${c.id}`, { method: 'DELETE' });
      if (res.ok) await load();
    } finally {
      setRowBusyId(null);
    }
  };

  const handleCommandMetricClick = (
    label: string,
    clientIds: string[],
    options?: { targetTab?: string; fallbackRoute?: 'settings' | 'analytics' }
  ) => {
    if (options?.fallbackRoute && clientIds.length === 0) {
      navigate({ name: options.fallbackRoute } as Page);
      return;
    }
    if (clientIds.length === 1 && options?.targetTab) {
      window.location.hash = `#/client/${clientIds[0]}?tab=${options.targetTab}`;
      return;
    }
    setCommandFilter({ label, clientIds, targetTab: options?.targetTab });
    setViewMode('list');
    document.getElementById('client-worklist')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filtered = clients.filter((c) => {
    const matchSearch =
      search === '' ||
      `${c.firstName} ${c.lastName} ${c.companyName} ${c.email}`
        .toLowerCase()
        .includes(search.toLowerCase());
    const matchStage = stageFilter === 'ALL' || c.stage === stageFilter;
    const matchCommand = !commandFilter || commandFilter.clientIds.includes(c.id);
    return matchSearch && matchStage && matchCommand && (!overdueOnly || c.invoice?.status === 'OVERDUE');
  });

  // KPIs
  const totalRevenue = clients
    .filter((c) => c.invoice?.status === 'PAID')
    .reduce((s, c) => s + (c.invoice?.amount ?? 0), 0);
  const pendingRevenue = clients
    .filter((c) => c.invoice?.status === 'PENDING')
    .reduce((s, c) => s + (c.invoice?.amount ?? 0), 0);
  const approved = clients.filter((c) =>
    ['APPROVED', 'INVOICE_SENT', 'PAID', 'POST_CARE'].includes(c.stage)
  ).length;
  const overdue = clients.filter((c) => c.invoice?.status === 'OVERDUE').length;

  // Group by stage for Kanban
  const grouped = STAGE_ORDER.reduce((acc, stage) => {
    acc[stage] = filtered.filter((c) => c.stage === stage);
    return acc;
  }, {} as Record<PipelineStage, Client[]>);

  const pipelineData = STAGE_ORDER.map((stage) => ({
    name: PIPELINE_STAGES[stage].label,
    count: clients.filter((c) => c.stage === stage).length,
  }));

  const planData = [
    { name: 'Plan A ($1,250)', value: clients.filter((c) => c.plan === 'A').length },
    { name: 'Plan B ($1,500)', value: clients.filter((c) => c.plan === 'B').length },
  ];

  const exportLedgerCSV = () => {
    const approvedClients = clients.filter((c) =>
      ['APPROVED', 'INVOICE_SENT', 'PAID', 'POST_CARE'].includes(c.stage)
    );
    const headers = [
      'Client Name',
      'Company',
      'Plan',
      'Stage',
      'Invoice Amount',
      'Invoice Status',
      'Email',
      'Phone',
    ];
    const rows = approvedClients.map((c) => [
      `"${c.firstName} ${c.lastName}"`,
      `"${c.companyName || ''}"`,
      `"Tier ${c.plan}"`,
      `"${c.stage}"`,
      c.invoice?.amount || 0,
      `"${c.invoice?.status || 'PENDING'}"`,
      `"${c.email}"`,
      `"${c.phone}"`,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `TrueBuild_Executive_Ledger_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { staggerChildren: 0.05 } },
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 12 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const } },
  };

  const effectiveView = stageFilter !== 'ALL' || overdueOnly ? 'list' : viewMode;
  const queueItems = [
    { label: 'New intake', count: clients.filter(c => c.stage === 'NEW').length, stage: 'NEW' as const, description: 'Review new client files' },
    { label: 'Active disputes', count: clients.filter(c => c.stage === 'DISPUTE_ACTIVE').length, stage: 'DISPUTE_ACTIVE' as const, description: 'Open dispute cases' },
    { label: 'Overdue invoices', count: overdue, stage: 'ALL' as const, description: 'Review unpaid overdue invoices' },
  ];
  useEffect(() => {
    if (!showLedger) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowLedger(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [showLedger]);

  const openQueue = (stage: PipelineStage | 'ALL', isOverdue = false) => {
    setSearch('');
    setStageFilter(stage);
    setOverdueOnly(isOverdue);
    setViewMode('list');
    requestAnimationFrame(() => document.getElementById('client-worklist')?.scrollIntoView({ block: 'start' }));
  };

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={containerVariants}
      className="px-4 py-6 md:px-8 md:py-9 space-y-6 max-w-[1600px] mx-auto"
    >
      {/* Command Header */}
      <motion.div
        variants={itemVariants}
        className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-white/[0.08]"
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 text-[11px] font-mono uppercase tracking-[0.18em] text-[#D4AF6A]">
            <span className="inline-block w-4 h-[1px] bg-[#D4AF6A]" />
            <span>Operations dashboard</span>
          </div>
          <h1 className="font-display text-4xl md:text-[42px] leading-none tracking-tight text-lux-primary">
            Overseer Operations
          </h1>
          <p className="text-sm text-lux-secondary max-w-2xl">
            Manage client files, credit investigations, monitoring and invoices from one workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={load}
            className="p-2.5 rounded-lg bg-surface-subtle hover:bg-surface-elevated text-slate-300 hover:text-white border border-white/[0.08] transition-colors"
            aria-label="Refresh Pipeline"
            title="Refresh Pipeline"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#D4AF6A]' : ''}`} />
          </button>

          <button
            onClick={() => setShowLedger(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-surface-subtle hover:border-[#D4AF6A]/45 px-3.5 py-2.5 text-xs font-medium text-lux-primary transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#D4AF6A]" />
            <span>Open Executive Ledger</span>
          </button>

          <button
            onClick={() => navigate({ name: 'new-client' })}
            className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C] font-semibold px-4 py-2.5 text-xs shadow-lux-sm transition-colors"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Onboard New Client</span>
          </button>
        </div>
      </motion.div>

      {/* API Reachability Notice if static-only */}
      {(apiError || apiStatus === 'offline') && (
        <motion.div
          variants={itemVariants}
          className="rounded-xl border border-amber-500/35 bg-amber-500/[0.07] px-4 py-3.5 flex items-start gap-3 text-xs text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold text-amber-100">Backend API Connection Notice</div>
            <p className="text-amber-200/80">
              {apiError ||
                'Health check returned offline. Check the deployed API service and refresh.'}
            </p>
          </div>
        </motion.div>
      )}

      {/* Monitoring & Compliance Sync Status Strip */}
      {monitoringStatus && (
        <motion.div
          variants={itemVariants}
          className="rounded-xl border border-white/[0.08] bg-surface-subtle px-4 py-3 space-y-2"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-[#D4AF6A]">
                <Activity className="w-3.5 h-3.5" />
                <span>Monitoring &amp; Integrity</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                  monitoringStatus.syncReady && !monitoringStatus.placeholderDetected
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                }`}
              >
                {monitoringStatus.clientsWithMonitoring}/{monitoringStatus.clientsTracked} monitoring connected · {monitoringStatus.mode}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border ${
                  monitoringStatus.clientsWithEin > 0
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>Client EINs: {monitoringStatus.clientsWithEin}/{monitoringStatus.clientsTracked}</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                  monitoringStatus.integrity.passed
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                }`}
              >
                Integrity: {monitoringStatus.integrity.passed ? 'Passed' : `${monitoringStatus.integrity.issues.length} Issue(s)`}
              </span>
              <span className="px-2 py-0.5 rounded font-mono text-[10px] border border-white/[0.08] bg-canvas-base text-slate-300">
                Dispatch: {monitoringStatus.dispatchSummary.liveSent} live · {monitoringStatus.dispatchSummary.simulated} sim · {monitoringStatus.dispatchSummary.failed} fail
              </span>
              <span className="px-2 py-0.5 rounded font-mono text-[10px] border border-white/[0.08] bg-canvas-base text-slate-300">
                Seeds: {monitoringStatus.seedSummary.totalRuns}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!monitoringStatus.productionReady && (
                <button
                  type="button"
                  onClick={() => navigate({ name: 'settings' })}
                  className="px-3 py-1.5 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-[#E4C484] hover:bg-[#D4AF6A] hover:text-[#08090C] text-[11px] font-semibold transition-colors"
                >
                  Configure
                </button>
              )}
              <button
                type="button"
                onClick={triggerMonitoringSync}
                disabled={syncingMonitoring}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-canvas-base hover:border-[#D4AF6A]/45 text-slate-200 text-[11px] font-medium transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 text-[#D4AF6A] ${syncingMonitoring ? 'animate-spin' : ''}`} />
                <span>{syncingMonitoring ? 'Syncing...' : 'Sync Status'}</span>
              </button>
            </div>
          </div>

          <div className="text-[11px] text-lux-secondary flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{syncFeedback ? syncFeedback.text : monitoringStatus.message}</span>
            {monitoringStatus.lastSyncAt && (
              <span className="font-mono text-lux-tertiary">
                · Last sync {new Date(monitoringStatus.lastSyncAt).toLocaleString()}
              </span>
            )}
            {!monitoringStatus.productionReady && monitoringStatus.blockers.length > 0 && (
              <span className="font-mono text-amber-300">
                · Blockers: {monitoringStatus.blockers.join(' · ')}
              </span>
            )}
          </div>
        </motion.div>
      )}

      {/* Overdue Alert Banner */}
      {overdue > 0 && (
        <motion.div
          variants={itemVariants}
          className="rounded-xl border border-rose-500/35 bg-rose-500/[0.08] px-4 py-3.5 flex items-center gap-3 text-rose-200"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <div className="text-xs">
            <strong className="text-white">{overdue} client(s) with overdue success fees.</strong>{' '}
            <span className="text-rose-200/80">Review invoice status before contacting the client.</span>
          </div>
        </motion.div>
      )}

      {/* Central Command Center Actionable Metrics */}
      {commandCenter && (
        <motion.div variants={itemVariants} className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#D4AF67]">
              Central Command Center · Click Any Metric to Drill Down
            </span>
            {commandFilter && (
              <button
                type="button"
                onClick={() => setCommandFilter(null)}
                className="text-[11px] font-mono text-[#D4AF67] hover:text-[#E5C47C] inline-flex items-center gap-1"
              >
                <X className="w-3 h-3" /> Clear &quot;{commandFilter.label}&quot; filter
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              {
                label: 'Active clients',
                purpose: 'Current workload',
                value: commandCenter.activeClients,
                accent: 'text-[#F4F4F5]',
                onClick: () => handleCommandMetricClick('Active clients', commandCenter.filterClientIds.activeClients),
              },
              {
                label: 'Disputes awaiting approval',
                purpose: 'Required action',
                value: commandCenter.disputesAwaitingApproval,
                accent: commandCenter.disputesAwaitingApproval > 0 ? 'text-[#F59E0B]' : 'text-[#10B981]',
                onClick: () =>
                  handleCommandMetricClick('Disputes awaiting approval', commandCenter.filterClientIds.disputesAwaitingApproval, {
                    targetTab: 'fcra-strategy',
                  }),
              },
              {
                label: 'Responses overdue',
                purpose: 'Deadline management',
                value: commandCenter.responsesOverdue,
                accent: commandCenter.responsesOverdue > 0 ? 'text-rose-400' : 'text-[#10B981]',
                onClick: () =>
                  handleCommandMetricClick('Responses overdue', commandCenter.filterClientIds.responsesOverdue, {
                    targetTab: 'fcra-strategy',
                  }),
              },
              {
                label: 'Documents awaiting review',
                purpose: 'Intake management',
                value: commandCenter.documentsAwaitingReview,
                accent: commandCenter.documentsAwaitingReview > 0 ? 'text-[#F59E0B]' : 'text-[#10B981]',
                onClick: () =>
                  handleCommandMetricClick('Documents awaiting review', commandCenter.filterClientIds.documentsAwaitingReview, {
                    targetTab: 'documents',
                  }),
              },
              {
                label: 'Credit score changes',
                purpose: 'Client progress',
                value: `${commandCenter.avgScoreDelta >= 0 ? '+' : ''}${commandCenter.avgScoreDelta} pts`,
                accent: 'text-[#10B981]',
                onClick: () => handleCommandMetricClick('Credit score changes', commandCenter.filterClientIds.scoreChanges),
              },
              {
                label: 'Connected services',
                purpose: 'Integration health',
                value: commandCenter.connectedServicesCount,
                accent: 'text-[#D4AF67]',
                onClick: () =>
                  handleCommandMetricClick('Connected services', commandCenter.filterClientIds.connectedServices, {
                    fallbackRoute: 'settings',
                  }),
              },
              {
                label: 'Outstanding invoices',
                purpose: 'Revenue tracking',
                value: `$${commandCenter.outstandingInvoicesAmount.toLocaleString()}`,
                accent: commandCenter.outstandingInvoicesCount > 0 ? 'text-[#F59E0B]' : 'text-zinc-300',
                onClick: () => handleCommandMetricClick('Outstanding invoices', commandCenter.filterClientIds.outstandingInvoices),
              },
            ].map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className="text-left rounded-xl bg-[#141418] hover:bg-[#1C1C22] border border-white/[0.08] hover:border-[#D4AF67]/45 p-3.5 transition-all group"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-zinc-300 group-hover:text-white leading-tight">
                    {card.label}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-[#D4AF67] shrink-0" />
                </div>
                <div className={`text-xl font-bold mt-2 tabular-nums ${card.accent}`}>{card.value}</div>
                <div className="text-[10px] font-mono text-zinc-500 mt-1">{card.purpose}</div>
              </button>
            ))}
          </div>
        </motion.div>
      )}

      {/* 4-Column Precision KPI Strip */}
      <motion.div variants={itemVariants} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Client dossiers',
            value: loading || apiError ? '—' : clients.length,
            note: 'Client & guarantor files',
            icon: Users,
            accent: 'bg-[#D4AF6A]',
            valClass: 'text-lux-primary',
          },
          {
            label: 'Approved Facilities',
            value: loading || apiError ? '—' : approved,
            note: 'In reserve or post-care',
            icon: CheckCircle2,
            accent: 'bg-emerald-400',
            valClass: 'text-emerald-400',
          },
          {
            label: 'Collected Fees',
            value: loading || apiError ? '—' : `${totalRevenue.toLocaleString()}`,
            note: 'Settled success invoices',
            icon: DollarSign,
            accent: 'bg-[#D4AF6A]',
            valClass: 'text-[#E4C484]',
          },
          {
            label: 'Pending Accrual',
            value: loading || apiError ? '—' : `${pendingRevenue.toLocaleString()}`,
            note: 'Awaiting settlement',
            icon: Clock,
            accent: 'bg-slate-400',
            valClass: 'text-slate-200',
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="relative overflow-hidden rounded-2xl bg-surface-subtle border border-white/[0.1] p-4 sm:p-6 shadow-lux-sm hover:border-white/[0.14] transition-colors"
            >
              <div className={`absolute top-0 left-0 right-0 h-[2px] ${kpi.accent} opacity-75`} />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-lux-secondary">
                  {kpi.label}
                </span>
                <Icon className="w-4 h-4 text-slate-500" />
              </div>
              <div className={`mt-3 font-sans font-semibold text-2xl sm:text-4xl leading-none tracking-tight tabular-nums ${kpi.valClass}`}>
                {kpi.value}
              </div>
              <div className="mt-2.5 text-[11px] text-lux-tertiary">{kpi.note}</div>
            </div>
          );
        })}
      </motion.div>

      {!loading && !apiError && (
        <motion.section variants={itemVariants} aria-labelledby="work-queue-heading" className="rounded-2xl border border-white/[0.1] bg-surface-subtle p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 id="work-queue-heading" className="text-lg font-semibold text-lux-primary">Work queue</h2>
            <span className="text-xs text-lux-secondary">Live client records</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {queueItems.map(({ label, count, stage, description }) => (
              <button key={label} type="button" onClick={() => openQueue(stage, label === 'Overdue invoices')} className="group flex items-center justify-between gap-3 text-left p-4 rounded-xl border border-white/[0.1] bg-canvas-base hover:border-[#D4AF6A]/50 hover:bg-surface-elevated transition-colors">
                <div><div className="text-sm font-semibold text-lux-primary">{label}</div><div className="text-xs text-lux-secondary mt-1">{description}</div></div>
                <div className="flex items-center gap-3"><span className={`text-2xl font-semibold tabular-nums ${label === 'Overdue invoices' && count ? 'text-rose-300' : 'text-[#E4C484]'}`}>{count}</span><ChevronRight className="w-4 h-4 text-lux-secondary group-hover:text-[#D4AF6A]" /></div>
              </button>
            ))}
          </div>
        </motion.section>
      )}

      {/* First-Run Onboarding Deck when empty OR Analytics Row when populated */}
      {loading || apiError ? (
        <div role="status" className="rounded-xl border border-white/[0.1] bg-surface-subtle p-6 text-sm text-lux-secondary">
          {loading ? 'Loading client records…' : 'Client records could not be loaded. Use Refresh Pipeline to retry.'}
        </div>
      ) : clients.length === 0 ? (
        <motion.div
          variants={itemVariants}
          className="rounded-xl bg-surface-subtle border border-white/[0.08] p-6 md:p-7 flex flex-col md:flex-row md:items-center justify-between gap-6"
        >
          <div className="space-y-2">
            <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
              Workspace Ready
            </div>
            <h2 className="font-display text-2xl md:text-3xl text-lux-primary">
              Create your first client file
            </h2>
            <p className="text-xs md:text-sm text-lux-secondary max-w-2xl leading-relaxed">
              Start with a client record or import documents during intake. Then review the credit profile and track the case.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={() => navigate({ name: 'new-client' })}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C] font-semibold px-4 py-2.5 text-xs transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Live Client File</span>
            </button>
            <button
              onClick={() => navigate({ name: 'settings' })}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-surface-elevated hover:border-[#D4AF6A]/40 px-4 py-2.5 text-xs font-medium text-white transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF6A]" />
              <span>System &amp; Env Readiness</span>
            </button>
          </div>
        </motion.div>
      ) : (
        <motion.div variants={itemVariants} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 rounded-xl bg-surface-subtle border border-white/[0.08] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
                  Pipeline Distribution
                </span>
                <h3 className="text-sm font-semibold text-white mt-0.5">
                  Client Dossiers Across Lifecycle Stages
                </h3>
              </div>
              <button
                onClick={() =>
                  { setOverdueOnly(false); setStageFilter(stageFilter === 'ALL' ? 'APPROVED' : 'ALL'); }
                }
                className="rounded-lg border border-white/[0.1] bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:border-[#D4AF6A]/40 transition-colors"
              >
                {stageFilter === 'APPROVED' ? 'Reset Filter' : 'Filter approved'}
              </button>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pipelineData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#9CA3AF', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#9CA3AF', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(212, 175, 106, 0.06)' }}
                    contentStyle={{
                      backgroundColor: '#0F1117',
                      border: '1px solid rgba(212, 175, 106, 0.35)',
                      borderRadius: '10px',
                      color: '#F3F1EC',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#D4AF6A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-xl bg-surface-subtle border border-white/[0.08] p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
                  Fee Schedule Mix
                </span>
                <span className="text-[11px] font-mono text-lux-tertiary">Plan A / B</span>
              </div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={planData}
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={68}
                      paddingAngle={4}
                      dataKey="value"
                      stroke="none"
                    >
                      {planData.map((_entry, index) => (
                        <Cell key={`cell-${index}`} fill={index === 0 ? '#D4AF6A' : '#34D399'} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F1117',
                        border: '1px solid rgba(212, 175, 106, 0.35)',
                        borderRadius: '10px',
                        color: '#F3F1EC',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-white/[0.07]">
              <div className="rounded-lg bg-surface-elevated border border-white/[0.06] px-3 py-2">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-lux-secondary">
                  <span className="w-2 h-2 rounded-full bg-[#D4AF6A]" />
                  <span>Plan A</span>
                </div>
                <div className="text-sm font-semibold text-white mt-0.5 tabular-nums">$1,250</div>
              </div>
              <div className="rounded-lg bg-surface-elevated border border-white/[0.06] px-3 py-2">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-lux-secondary">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>Plan B</span>
                </div>
                <div className="text-sm font-semibold text-emerald-300 mt-0.5 tabular-nums">$1,500</div>
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* Search, Stage Filter & View Switcher */}
      <motion.div
        id="client-worklist"
        variants={itemVariants}
        className="scroll-mt-24 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-xl bg-surface-subtle border border-white/[0.08] p-3"
      >
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search client dossiers"
            placeholder="Search clients, companies or email..."
            className="w-full bg-canvas-base border border-white/[0.08] rounded-lg pl-10 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/60 transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-canvas-base border border-white/[0.08] rounded-lg px-3 py-2">
            <Filter className="w-3.5 h-3.5 text-[#D4AF6A]" />
            <select
              aria-label="Filter by pipeline stage"
              value={stageFilter}
              onChange={(e) => { setOverdueOnly(false); setStageFilter(e.target.value as PipelineStage | "ALL"); }}
              className="bg-transparent text-xs text-white focus:outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-[#0F1117]">
                All Pipeline Stages ({clients.length})
              </option>
              {STAGE_ORDER.map((s) => (
                <option key={s} value={s} className="bg-[#0F1117]">
                  {PIPELINE_STAGES[s].label} ({clients.filter((c) => c.stage === s).length})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
              showArchived
                ? 'border-[#D4AF6A]/60 bg-[#D4AF6A]/15 text-[#E4C484]'
                : 'border-white/[0.08] bg-canvas-base text-slate-300 hover:border-white/[0.2]'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>{showArchived ? 'Showing Archived' : 'Show Archived'}</span>
          </button>

          <div className="inline-flex rounded-lg border border-white/[0.08] bg-canvas-base p-0.5">
            <button
              type="button"
              onClick={() => {
                setStageFilter('ALL');
                setOverdueOnly(false);
                setViewMode('kanban');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                effectiveView === 'kanban'
                  ? 'bg-surface-elevated text-[#E4C484]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                effectiveView === 'list'
                  ? 'bg-surface-elevated text-[#E4C484]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Ledger</span>
            </button>
          </div>
        </div>
      </motion.div>

      <div className="flex items-center justify-between gap-3 text-sm text-lux-secondary">
        <span role="status">{loading || apiError ? 'Client count unavailable' : `${filtered.length} of ${clients.length} clients`}{overdueOnly && ' · Overdue invoices'}</span>
        {(overdueOnly || stageFilter !== 'ALL' || search || commandFilter) && <button type="button" className="text-[#E4C484] hover:text-white text-sm font-medium" onClick={() => { setSearch(''); setStageFilter('ALL'); setOverdueOnly(false); setCommandFilter(null); }}>Clear filters</button>}
      </div>

      {/* Pipeline Kanban / List */}
      {effectiveView === 'kanban' ? (
        <motion.div variants={itemVariants} className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
              Underwriting Lifecycle Board
            </span>
            <span className="text-lux-tertiary">Scroll horizontally across stages</span>
          </div>

          <div className="overflow-x-auto pb-4 scrollbar-thin">
            <div className="flex gap-3.5 min-w-max">
              {STAGE_ORDER.map((stage) => {
                const meta = PIPELINE_STAGES[stage];
                const stageClients = grouped[stage] || [];
                return (
                  <div
                    key={stage}
                    className="w-64 rounded-xl border border-white/[0.07] bg-surface-subtle p-3 flex flex-col"
                  >
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-white/[0.06]">
                      <div className="flex items-center gap-2">
                        <span className={`w-1.5 h-1.5 rounded-full ${STAGE_ACCENT[meta.color] || 'bg-slate-400'}`} />
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                          {meta.label}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-lux-secondary tabular-nums">
                        {stageClients.length}
                      </span>
                    </div>

                    <div className="space-y-2.5 flex-1 min-h-[140px]">
                      {stageClients.length === 0 && (
                        <div className="h-full min-h-[120px] flex flex-col items-center justify-center p-4 border border-dashed border-white/[0.06] rounded-lg text-center">
                          <p className="text-slate-500 text-[11px]">No dossiers</p>
                        </div>
                      )}
                      {stageClients.map((c) => {
                        const feeSummary = getClientPlanFeeSummary(c);
                        return (
                        <div
                          key={c.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => navigate({ name: 'client', id: c.id })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') navigate({ name: 'client', id: c.id });
                          }}
                          className={`cursor-pointer w-full text-left rounded-lg p-3.5 bg-surface-elevated/80 hover:bg-surface-overlay border transition-all group ${
                            c.archived
                              ? 'border-amber-500/35 opacity-75'
                              : 'border-white/[0.07] hover:border-[#D4AF6A]/45'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-semibold text-xs text-white group-hover:text-[#E4C484] transition-colors truncate">
                              {c.firstName} {c.lastName}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={rowBusyId === c.id}
                                onClick={(e) => void handleArchiveToggle(e, c)}
                                title={c.archived ? 'Restore archived client' : 'Archive client'}
                                className="rounded p-1 text-slate-400 hover:text-amber-300 hover:bg-amber-500/15"
                              >
                                {c.archived ? <RotateCcw className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                              </button>
                              <button
                                type="button"
                                disabled={rowBusyId === c.id}
                                onClick={(e) => void handleDeleteClient(e, c)}
                                title="Delete client dossier"
                                className="rounded p-1 text-slate-400 hover:text-rose-300 hover:bg-rose-500/15"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                              <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#D4AF6A]" />
                            </div>
                          </div>
                          <div className="text-[11px] text-lux-secondary truncate mt-0.5 flex items-center gap-1.5">
                            <span className="truncate">{c.companyName || 'Private Asset'}</span>
                            {c.archived && (
                              <span className="text-[9px] font-mono px-1 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                ARCHIVED
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                            {(c.creditProfile?.currentScores?.equifax || c.creditProfile?.currentScores?.experian || c.creditProfile?.currentScores?.transunion) && (
                              <span className="text-[9px] font-mono font-semibold text-white bg-white/[0.06] px-1.5 py-0.5 rounded border border-white/[0.12] tabular-nums">
                                EQ {c.creditProfile.currentScores.equifax ?? '—'} · EX {c.creditProfile.currentScores.experian ?? '—'} · TU {c.creditProfile.currentScores.transunion ?? '—'}
                              </span>
                            )}
                            {c.creditProfile?.currentUtilization !== undefined && (c.creditProfile?.totalAvailableCredit || c.creditProfile.currentUtilization > 0) && (
                              <span className="text-[9px] font-mono font-semibold text-sky-300 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-500/25 tabular-nums">
                                Util {c.creditProfile.currentUtilization}%
                              </span>
                            )}
                            {c.selfRegistered && (
                              <span className="text-[9px] font-mono font-semibold text-sky-300 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-500/25">
                                PORTAL
                              </span>
                            )}
                            {(c.documents?.length ?? 0) > 0 && (
                              <span className="text-[9px] font-mono font-semibold text-zinc-300 bg-white/[0.06] px-1.5 py-0.5 rounded border border-white/[0.1]">
                                {c.documents!.length} doc{c.documents!.length === 1 ? '' : 's'}
                              </span>
                            )}
                            {c.agentOutputs?.['BIZ_FUNDING_READINESS']?.verdict === 'READY' && (
                              <span className="text-[9px] font-mono font-semibold text-emerald-300 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/25">
                                5P: READY
                              </span>
                            )}
                            {c.agentOutputs?.['BIZ_FUNDING_READINESS']?.verdict ===
                              'NEEDS_ATTENTION' && (
                              <span className="text-[9px] font-mono font-semibold text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/25">
                                5P: ATTN
                              </span>
                            )}
                            {c.agentOutputs?.['BIZ_FUNDING_READINESS']?.verdict ===
                              'FIX_BEFORE_APPLYING' && (
                              <span className="text-[9px] font-mono font-semibold text-rose-300 bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-500/25">
                                5P: FIX FIRST
                              </span>
                            )}
                            {c.truebuildProfile?.metrics?.paydexScore ? (
                              <span className="text-[9px] font-mono font-semibold text-[#E4C484] bg-[#D4AF6A]/10 px-1.5 py-0.5 rounded border border-[#D4AF6A]/25">
                                Paydex {c.truebuildProfile.metrics.paydexScore}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center justify-between mt-3 pt-2 border-t border-white/[0.06]">
                            <span className="font-mono text-[10px] text-[#D4AF6A]">
                              Plan {c.plan}{c.plan === 'A' ? ' ($250+$1k)' : ''}
                            </span>
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                c.invoice?.status === 'PAID'
                                  ? 'text-emerald-400'
                                  : c.invoice?.status === 'OVERDUE'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              ${feeSummary.totalAgreementAmount.toLocaleString()}
                            </span>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </motion.div>
      ) : (
        <motion.div variants={itemVariants} className="space-y-2.5">
          {loading && (
            <p className="text-slate-400 text-xs py-6 text-center">Loading client profiles...</p>
          )}
          {!loading && filtered.length === 0 && (
            <div className="rounded-xl p-8 text-center text-slate-400 text-xs bg-surface-subtle border border-white/[0.07]">
              <p>No matching client dossiers found.</p>
              <button
                onClick={() => navigate({ name: 'new-client' })}
                className="mt-3 px-4 py-2 rounded-lg border border-[#D4AF6A]/35 bg-[#D4AF6A]/10 text-[#E4C484] text-xs font-semibold"
              >
                + Onboard New Client File
              </button>
            </div>
          )}
          {filtered.map((c) => {
            const meta = PIPELINE_STAGES[c.stage];
            const feeSummary = getClientPlanFeeSummary(c);
            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate({ name: 'client', id: c.id })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') navigate({ name: 'client', id: c.id });
                }}
                className={`cursor-pointer w-full text-left rounded-xl p-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 group bg-surface-subtle hover:bg-surface-elevated border ${
                  c.archived
                    ? 'border-amber-500/35 opacity-75'
                    : 'border-white/[0.07] hover:border-[#D4AF6A]/45'
                }`}
              >
                <div className="flex-1 min-w-0 w-full break-words">
                  <div className="font-semibold text-sm text-white group-hover:text-[#E4C484] transition-colors flex flex-wrap items-center gap-2">
                    <span>{c.firstName} {c.lastName}</span>
                    <span className="text-lux-secondary font-normal text-xs">
                      · {c.companyName || 'Private Asset'}
                    </span>
                    {c.archived && (
                      <span className="text-[9px] font-mono font-semibold text-amber-300 bg-amber-500/15 px-1.5 py-0.5 rounded border border-amber-500/35">
                        ARCHIVED
                      </span>
                    )}
                    {c.selfRegistered && (
                      <span className="text-[9px] font-mono font-semibold text-sky-300 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-500/25">
                        CLIENT PORTAL
                      </span>
                    )}
                    {(c.documents?.length ?? 0) > 0 && (
                      <span className="text-[9px] font-mono text-zinc-300 bg-white/[0.06] px-1.5 py-0.5 rounded border border-white/[0.1]">
                        {c.documents!.length} doc{c.documents!.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-lux-tertiary mt-0.5 font-mono">
                    {c.email || 'No email'} · {c.phone || 'No phone'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {(c.creditProfile?.currentScores?.equifax || c.creditProfile?.currentScores?.experian || c.creditProfile?.currentScores?.transunion) && (
                    <span className="text-[10px] font-mono font-semibold text-white bg-white/[0.06] px-2.5 py-1 rounded-lg border border-white/[0.12] tabular-nums">
                      EQ {c.creditProfile.currentScores.equifax ?? '—'} · EX {c.creditProfile.currentScores.experian ?? '—'} · TU {c.creditProfile.currentScores.transunion ?? '—'}
                      {c.creditProfile.currentUtilization !== undefined && (c.creditProfile.totalAvailableCredit || c.creditProfile.currentUtilization > 0)
                        ? ` · ${c.creditProfile.currentUtilization}% util`
                        : ''}
                    </span>
                  )}
                  <span
                    className={`text-[10px] px-2.5 py-1 rounded-full font-semibold border ${STAGE_BADGE[meta.color]}`}
                  >
                    {meta.label}
                  </span>
                  <span
                    title={feeSummary.summaryLabel}
                    className="font-mono text-xs font-semibold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20 tabular-nums"
                  >
                    ${feeSummary.totalAgreementAmount.toLocaleString()}
                    {c.plan === 'A' ? ` (${feeSummary.retainerStatus})` : ''}
                  </span>
                  <button
                    type="button"
                    disabled={rowBusyId === c.id}
                    onClick={(e) => void handleArchiveToggle(e, c)}
                    title={c.archived ? 'Restore client' : 'Archive client'}
                    className="rounded-md border border-white/[0.08] bg-canvas-base p-1.5 text-slate-400 hover:text-amber-300 hover:border-amber-500/40"
                  >
                    {c.archived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    disabled={rowBusyId === c.id}
                    onClick={(e) => void handleDeleteClient(e, c)}
                    title="Delete client dossier"
                    className="rounded-md border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-[#D4AF6A] transition-colors" />
                </div>
              </div>
            );
          })}
        </motion.div>
      )}

      {/* EXECUTIVE LEDGER MODAL DRAWER */}
      {showLedger && (
        <div role="dialog" aria-modal="true" aria-labelledby="executive-ledger-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-xl bg-surface-elevated border border-[#D4AF6A]/35 shadow-2xl overflow-hidden"
          >
            <div className="p-5 border-b border-white/[0.08] flex items-center justify-between bg-surface-subtle">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-[#D4AF6A]/10 border border-[#D4AF6A]/30 text-[#D4AF6A]">
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
                    Executive Reserve
                  </span>
                  <h2 id="executive-ledger-title" className="font-display text-2xl text-lux-primary leading-tight">
                    Private Client Reserve Ledger
                  </h2>
                </div>
              </div>
              <button
                onClick={() => setShowLedger(false)}
                aria-label="Close executive ledger"
                className="w-8 h-8 rounded-lg bg-canvas-base border border-white/[0.08] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-5 bg-canvas-base/60 border-b border-white/[0.08]">
              <div className="p-4 rounded-lg bg-surface-subtle border border-white/[0.07]">
                <div className="text-[10px] font-mono text-lux-secondary uppercase tracking-wider">
                  Illustrative exposure ($50k × approved)
                </div>
                <div className="font-display text-3xl text-[#E4C484] mt-1 tabular-nums">
                  ${(approved * 50000).toLocaleString()}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-surface-subtle border border-white/[0.07]">
                <div className="text-[10px] font-mono text-lux-secondary uppercase tracking-wider">
                  Success Fee Yield
                </div>
                <div className="font-display text-3xl text-emerald-400 mt-1 tabular-nums">
                  ${(totalRevenue + pendingRevenue).toLocaleString()}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-surface-subtle border border-white/[0.07]">
                <div className="text-[10px] font-mono text-lux-secondary uppercase tracking-wider">
                  Approved Dossiers
                </div>
                <div className="font-display text-3xl text-lux-primary mt-1 tabular-nums">
                  {approved}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-b border-white/[0.08] bg-surface-subtle flex items-center justify-between gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
                <input
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Filter ledger by name, entity, or stage..."
                  className="w-full bg-canvas-base border border-white/[0.08] rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/60"
                />
              </div>
              <button
                onClick={exportLedgerCSV}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-[#E4C484] hover:bg-[#D4AF6A] hover:text-[#08090C] text-xs font-semibold transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>

            <div className="flex-1 overflow-auto p-5 scrollbar-thin">
              <table className="w-full min-w-[660px] text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-lux-secondary uppercase tracking-wider text-[10px] font-mono">
                    <th className="pb-3 font-medium">Guarantor</th>
                    <th className="pb-3 font-medium">Commercial Entity</th>
                    <th className="pb-3 font-medium">Plan</th>
                    <th className="pb-3 font-medium">Stage</th>
                    <th className="pb-3 font-medium">Success Fee</th>
                    <th className="pb-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {clients
                    .filter((c) =>
                      ['APPROVED', 'INVOICE_SENT', 'PAID', 'POST_CARE'].includes(c.stage)
                    )
                    .filter(
                      (c) =>
                        ledgerSearch === '' ||
                        `${c.firstName} ${c.lastName} ${c.companyName} ${c.stage}`
                          .toLowerCase()
                          .includes(ledgerSearch.toLowerCase())
                    )
                    .map((c) => (
                      <tr key={c.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 font-semibold text-white">
                          {c.firstName} {c.lastName}
                        </td>
                        <td className="py-3 text-lux-secondary">
                          {c.companyName || 'Private Asset'}
                        </td>
                        <td className="py-3 font-mono text-[#D4AF6A]">Tier {c.plan}</td>
                        <td className="py-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                            {c.stage}
                          </span>
                        </td>
                        <td className="py-3 font-mono font-semibold text-emerald-400 tabular-nums">
                          ${(c.invoice?.amount ?? 0).toLocaleString()}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={rowBusyId === c.id}
                              onClick={(e) => void handleArchiveToggle(e, c)}
                              title={c.archived ? 'Restore client' : 'Archive client'}
                              className="rounded-md border border-white/[0.1] bg-canvas-base p-1.5 text-slate-400 hover:text-amber-300"
                            >
                              {c.archived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              disabled={rowBusyId === c.id}
                              onClick={(e) => void handleDeleteClient(e, c)}
                              title="Delete client dossier"
                              className="rounded-md border border-rose-500/25 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                setShowLedger(false);
                                navigate({ name: 'client', id: c.id });
                              }}
                              className="px-3 py-1 rounded-md border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-[#E4C484] hover:bg-[#D4AF6A] hover:text-[#08090C] text-[11px] font-semibold transition-colors"
                            >
                              Inspect Docket
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  {approved === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-lux-tertiary">
                        No approved facilities yet. Advance a client pipeline to inspect.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="p-4 bg-surface-subtle border-t border-white/[0.08] flex items-center justify-between">
              <span className="text-[11px] text-lux-tertiary font-mono">
                FCRA / Underwriting Docket Summary
              </span>
              <button
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg bg-canvas-base border border-white/[0.12] text-lux-primary hover:border-[#D4AF6A]/40 text-xs font-medium transition-colors"
              >
                Print Ledger Summary
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
}
