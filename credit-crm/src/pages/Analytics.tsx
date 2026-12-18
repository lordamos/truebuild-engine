import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  BarChart3,
  Building2,
  ShieldCheck,
  KeyRound,
  Download,
  RefreshCw,
  UserPlus,
  History,
  CheckCircle2,
  AlertCircle,
  Lock,
  Layers,
} from 'lucide-react';
import {
  PIPELINE_STAGES,
  type AuditLogEntry,
  type Client,
  type CommandCenterMetrics,
  type StaffRole,
  type WorkspaceRecord,
} from '../types/credit';
import { inferApprovalStatus } from '../../shared/disputeLifecycle.js';

interface AnalyticsProps {
  workspaceId: string;
  onWorkspaceChange: (wsId: string) => void;
  userRole?: string;
}

export function Analytics({ workspaceId, onWorkspaceChange, userRole = 'admin' }: AnalyticsProps) {
  const isReadOnly = userRole === 'readonly_auditor';
  const isAdmin = userRole === 'admin';

  const [clients, setClients] = useState<Client[]>([]);
  const [command, setCommand] = useState<CommandCenterMetrics | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // New Workspace form
  const [newWsName, setNewWsName] = useState('');

  // New Staff form
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRole>('operator');
  const [staffPassword, setStaffPassword] = useState('');

  // MFA enrollment
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Retention / Backup
  const [retentionDays, setRetentionDays] = useState(2555);
  const [lastBackupVerified, setLastBackupVerified] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    const wsQuery = workspaceId && workspaceId !== 'ALL' ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    try {
      const [cRes, cmdRes, wsRes, stRes, audRes] = await Promise.all([
        fetch(`/api/clients${wsQuery}`),
        fetch(`/api/monitoring/command-center${wsQuery}`),
        fetch('/api/workspaces'),
        fetch('/api/security/staff'),
        fetch(`/api/security/audit-logs?limit=50${workspaceId && workspaceId !== 'ALL' ? `&workspaceId=${encodeURIComponent(workspaceId)}` : ''}`),
      ]);
      const [cJ, cmdJ, wsJ, stJ, audJ] = await Promise.all([
        cRes.json().catch(() => null),
        cmdRes.json().catch(() => null),
        wsRes.json().catch(() => null),
        stRes.json().catch(() => null),
        audRes.json().catch(() => null),
      ]);
      if (cJ?.success) setClients(cJ.data || []);
      if (cmdJ?.success) setCommand(cmdJ.data);
      if (wsJ?.success) setWorkspaces(wsJ.data || []);
      if (stJ?.success) setStaff(stJ.data?.users || []);
      if (audJ?.success) setAuditLogs(audJ.data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [workspaceId]);

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim() || !isAdmin) return;
    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newWsName.trim(), retentionDays }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      setNewWsName('');
      setFeedback({ ok: true, text: `Created isolated workspace "${json.data.name}".` });
      void loadAll();
    } else {
      setFeedback({ ok: false, text: json?.error || 'Could not create workspace.' });
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const res = await fetch('/api/security/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: staffEmail,
        name: staffName,
        role: staffRole,
        password: staffPassword,
        workspaceId: workspaceId === 'ALL' ? 'ws-default' : workspaceId,
      }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      setStaffEmail('');
      setStaffName('');
      setStaffPassword('');
      setFeedback({ ok: true, text: `Staff user ${json.data.email} (${json.data.role}) created.` });
      void loadAll();
    } else {
      setFeedback({ ok: false, text: json?.error || 'Staff creation failed.' });
    }
  };

  const startMfaSetup = async () => {
    const res = await fetch('/api/auth/mfa/setup', { method: 'POST' });
    const json = await res.json();
    if (res.ok && json.success) {
      setMfaSetup({ secret: json.data.secret, otpauthUrl: json.data.otpauthUrl });
    } else {
      setFeedback({ ok: false, text: json?.error || 'MFA setup unavailable.' });
    }
  };

  const confirmMfaEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaSetup) return;
    const res = await fetch('/api/auth/mfa/enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: mfaSetup.secret, totpCode: mfaCode }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      setMfaSetup(null);
      setMfaCode('');
      setFeedback({ ok: true, text: 'TOTP Multifactor Authentication enabled on your account.' });
      void loadAll();
    } else {
      setFeedback({ ok: false, text: json?.error || 'Invalid authenticator verification code.' });
    }
  };

  const runRetentionSweep = async () => {
    const res = await fetch('/api/security/retention/sweep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retentionDays }),
    });
    const json = await res.json();
    if (res.ok && json.success) {
      setFeedback({
        ok: true,
        text: `Retention sweep (${retentionDays}d): ${json.data.scannedDocs} scanned, ${json.data.archivedExpiredCount} archived.`,
      });
    } else {
      setFeedback({ ok: false, text: json?.error || 'Retention sweep failed.' });
    }
  };

  const exportAndVerifyEncryptedBackup = async () => {
    const expRes = await fetch('/api/security/backup/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const expJson = await expRes.json();
    if (!expRes.ok || !expJson.success) {
      setFeedback({ ok: false, text: expJson?.error || 'Backup export failed.' });
      return;
    }
    const verRes = await fetch('/api/security/backup/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope: expJson.data }),
    });
    const verJson = await verRes.json();
    if (verRes.ok && verJson.success) {
      setLastBackupVerified(
        `Verified AES-256-GCM snapshot (${expJson.data.clientCount} clients, SHA-256 ${expJson.data.payload.sha256.slice(0, 12)}…)`
      );
      const blob = new Blob([JSON.stringify(expJson.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `truebuild-encrypted-backup-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      void loadAll();
    }
  };

  // Analytics aggregations
  const allDisputes = clients.flatMap((c) => c.disputes || []);
  const pendingApprovalCount = allDisputes.filter((d) => d.status === 'DRAFT' && inferApprovalStatus(d) === 'PENDING_APPROVAL').length;
  const approvedCount = allDisputes.filter((d) => inferApprovalStatus(d) === 'APPROVED').length;
  const dispatchedCount = allDisputes.filter((d) => d.status === 'SENT' || d.status === 'RESPONDED').length;
  const deletedOutcomes = allDisputes.filter((d) => d.outcomeStatus === 'DELETED').length;
  const paidRevenue = clients.filter((c) => c.invoice?.status === 'PAID').reduce((s, c) => s + (c.invoice?.amount || 0), 0);

  const stageChart = (Object.keys(PIPELINE_STAGES) as Array<keyof typeof PIPELINE_STAGES>).map((st) => ({
    stage: PIPELINE_STAGES[st].label,
    count: clients.filter((c) => c.stage === st).length,
  }));

  return (
    <div className="space-y-6 pb-16 text-[#F4F4F5]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-[#D4AF67]">
            <BarChart3 className="w-3.5 h-3.5" />
            <span>TrueBuild 2.0 Agency Intelligence &amp; Governance</span>
          </div>
          <h1 className="font-display text-3xl text-[#F4F4F5] mt-1">
            Agency Analytics, Workspaces &amp; Security
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Multi-agency workspace isolation, conversion metrics, RBAC staff governance, TOTP MFA, encrypted backups &amp; redacted audit logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#141418] border border-white/[0.12] hover:border-[#D4AF67]/45 text-xs font-mono text-zinc-200 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#D4AF67] ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Telemetry</span>
        </button>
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

      {/* Top Agency Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Workspace Clients', val: clients.length, sub: `Scope: ${workspaceId}` },
          { label: 'Pending Approval', val: pendingApprovalCount, sub: `${approvedCount} human-approved` },
          { label: 'Mail Dispatched', val: dispatchedCount, sub: `${deletedOutcomes} verified deletions` },
          { label: 'Avg Score Delta', val: `${(command?.avgScoreDelta ?? 0) >= 0 ? '+' : ''}${command?.avgScoreDelta ?? 0} pts`, sub: `${command?.scoreChangesPositive ?? 0} improvers` },
          { label: 'Collected Revenue', val: `$${paidRevenue.toLocaleString()}`, sub: `$${(command?.outstandingInvoicesAmount ?? 0).toLocaleString()} outstanding` },
        ].map((k) => (
          <div key={k.label} className="rounded-xl bg-[#141418] border border-white/[0.08] p-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">{k.label}</div>
            <div className="text-2xl font-bold text-[#F4F4F5] mt-1.5 tabular-nums">{k.val}</div>
            <div className="text-[11px] font-mono text-[#D4AF67] mt-1">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Pipeline Funnel Chart + Multi-Agency Workspace Isolation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Pipeline Stage Distribution
            </h2>
            <span className="text-[11px] font-mono text-zinc-400">Live Dossier Funnel</span>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stageChart}>
                <XAxis dataKey="stage" tick={{ fill: '#A1A1AA', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#A1A1AA', fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#09090B',
                    border: '1px solid rgba(212,175,103,0.4)',
                    borderRadius: '8px',
                    color: '#F4F4F5',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" fill="#D4AF67" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#D4AF67]" />
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Multi-Agency Workspaces ({workspaces.length})
            </h2>
          </div>
          <div className="space-y-2 max-h-36 overflow-y-auto">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                type="button"
                onClick={() => onWorkspaceChange(ws.id)}
                className={`w-full text-left rounded-lg p-2.5 border text-xs flex items-center justify-between transition-colors ${
                  workspaceId === ws.id
                    ? 'bg-[#D4AF67]/15 border-[#D4AF67]/50 text-[#F4F4F5]'
                    : 'bg-[#09090B] border-white/[0.08] text-zinc-300 hover:border-white/20'
                }`}
              >
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <span>{ws.name}</span>
                    <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67] border border-[#D4AF67]/25">
                      {ws.saasTier || 'ENTERPRISE_OS'}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-zinc-500">
                    {ws.id} · {ws.retentionDays}d retention · {ws.billingStatus || 'ACTIVE'}
                  </div>
                </div>
                {workspaceId === ws.id && (
                  <span className="text-[10px] font-mono text-[#10B981]">ACTIVE</span>
                )}
              </button>
            ))}
          </div>

          {isAdmin && !isReadOnly && (
            <form onSubmit={handleCreateWorkspace} className="pt-2 border-t border-white/[0.06] flex gap-2">
              <input
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="New partner agency name..."
                className="flex-1 rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-1.5 text-xs text-[#F4F4F5]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#D4AF67] text-[#09090B] font-semibold text-xs shrink-0"
              >
                Add Tenant
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Security & Compliance: Staff RBAC + MFA + Retention & Encrypted Backups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Staff RBAC Management */}
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#D4AF67]" />
              <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                Staff Accounts &amp; RBAC ({staff.length})
              </h2>
            </div>
            <span className="text-[10px] font-mono text-zinc-400">
              Admin · Operator · Read-Only Auditor
            </span>
          </div>

          <div className="space-y-2 max-h-44 overflow-y-auto">
            {staff.map((u) => (
              <div
                key={u.id}
                className="rounded-lg bg-[#09090B] border border-white/[0.08] p-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-semibold text-[#F4F4F5]">{u.name}</div>
                  <div className="text-[11px] font-mono text-zinc-400">{u.email}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67] border border-[#D4AF67]/30">
                    {u.role}
                  </span>
                  {u.mfaEnabled && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#10B981]/15 text-[#10B981]">
                      MFA
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {isAdmin && !isReadOnly && (
            <form onSubmit={handleCreateStaff} className="pt-3 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="staff@agency.com"
                className="rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-2 text-xs text-[#F4F4F5]"
              />
              <input
                type="text"
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Full Name"
                className="rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-2 text-xs text-[#F4F4F5]"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as StaffRole)}
                className="rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-2 text-xs text-[#F4F4F5]"
              >
                <option value="operator">Operator (Edit, No Dispatch)</option>
                <option value="readonly_auditor">Read-Only Auditor (Inspect Only)</option>
                <option value="admin">Administrator (Full Approval &amp; Dispatch)</option>
              </select>
              <input
                type="password"
                required
                minLength={8}
                value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)}
                placeholder="Initial password (8+ chars)"
                className="rounded-lg bg-[#09090B] border border-white/[0.12] px-3 py-2 text-xs text-[#F4F4F5]"
              />
              <button
                type="submit"
                className="sm:col-span-2 py-2 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs uppercase tracking-wider"
              >
                Provision Staff Account
              </button>
            </form>
          )}
        </div>

        {/* TOTP MFA + Retention & Encrypted Backups */}
        <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#D4AF67]" />
                <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                  Multifactor Authentication (RFC 6238 TOTP)
                </h2>
              </div>
              {!isReadOnly && !mfaSetup && (
                <button
                  type="button"
                  onClick={() => void startMfaSetup()}
                  className="px-3 py-1 rounded-lg bg-[#D4AF67]/15 border border-[#D4AF67]/35 text-[#D4AF67] text-xs font-semibold hover:bg-[#D4AF67] hover:text-[#09090B] transition-colors"
                >
                  Configure MFA
                </button>
              )}
            </div>

            {mfaSetup && (
              <form onSubmit={confirmMfaEnable} className="rounded-lg bg-[#09090B] border border-[#D4AF67]/40 p-3.5 space-y-2.5 text-xs">
                <div className="font-mono text-[11px] text-zinc-300">
                  Add this key in 1Password / Google Authenticator / Authy:
                </div>
                <div className="font-mono text-sm text-[#D4AF67] select-all break-all">
                  {mfaSetup.secret}
                </div>
                <div className="flex gap-2">
                  <input
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit code"
                    className="flex-1 rounded-lg bg-[#141418] border border-white/[0.14] px-3 py-1.5 font-mono text-xs text-[#F4F4F5]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-[#10B981] text-[#09090B] font-semibold text-xs"
                  >
                    Activate MFA
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="pt-4 border-t border-white/[0.06] space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#10B981]" />
              <h2 className="text-xs font-mono uppercase tracking-wider text-[#10B981]">
                Document Retention &amp; Encrypted Backups
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs text-zinc-300">Retention (days):</label>
              <input
                type="number"
                min={30}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value) || 2555)}
                className="w-24 rounded-lg bg-[#09090B] border border-white/[0.14] px-2.5 py-1.5 text-xs font-mono text-[#F4F4F5]"
              />
              {isAdmin && !isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => void runRetentionSweep()}
                    className="px-3 py-1.5 rounded-lg bg-[#09090B] hover:border-[#D4AF67]/50 border border-white/[0.14] text-xs font-mono text-zinc-200"
                  >
                    Apply Retention Sweep
                  </button>
                  <button
                    type="button"
                    onClick={() => void exportAndVerifyEncryptedBackup()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 text-[#10B981] hover:bg-[#10B981]/25 text-xs font-mono"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Encrypted Backup</span>
                  </button>
                </>
              )}
            </div>

            {lastBackupVerified && (
              <div className="text-[11px] font-mono text-[#10B981] bg-[#10B981]/10 border border-[#10B981]/25 rounded-lg p-2.5">
                {lastBackupVerified}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Secure Redacted Audit Trail */}
      <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#D4AF67]" />
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Secure Redacted Audit Log ({auditLogs.length})
            </h2>
          </div>
          <span className="text-[10px] font-mono text-[#10B981] flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> Sensitive Secrets &amp; SSNs Automatically Masked
          </span>
        </div>

        <div className="overflow-x-auto max-h-64 overflow-y-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-[10px] font-mono uppercase text-zinc-400">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 pr-3">Actor / Role</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4 text-zinc-500 text-center">
                    No security audit events recorded yet.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-zinc-200 whitespace-nowrap">
                      {log.actorEmail} <span className="text-[#D4AF67]">({log.actorRole})</span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-[#10B981] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2 text-zinc-300">{log.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
