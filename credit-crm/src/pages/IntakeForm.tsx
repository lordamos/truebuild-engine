import React, { useEffect, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Lock,
  RefreshCw,
  FileText,
  Scale,
  MessageSquare,
  FileCheck2,
  DollarSign,
  Calendar,
  BookOpen,
  Send,
  TrendingUp,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { DocumentAutoFillPanel } from '../components/DocumentAutoFillPanel';

const API = '/api';

type PortalTab =
  | 'overview'
  | 'documents'
  | 'disputes'
  | 'messages'
  | 'contracts'
  | 'invoices'
  | 'appointments'
  | 'education';

export function IntakeForm({ token }: { token: string }) {
  const [portal, setPortal] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<PortalTab>('overview');

  // Intake fields (backward-compatible)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [reportText, setReportText] = useState('');

  // Portal interactive states
  const [msgDraft, setMsgDraft] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [apptTitle, setApptTitle] = useState('Credit Progress & Next-Round Strategy Call');
  const [apptDate, setApptDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16));
  const [bookingAppt, setBookingAppt] = useState(false);
  const [portalNotice, setPortalNotice] = useState('');

  const loadPortal = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/clients/intake/${token}/portal`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        // Fallback to minimal intake endpoint if needed
        const r2 = await fetch(`${API}/clients/intake/${token}`);
        const j2 = await r2.json();
        if (!j2.success) {
          setError('Invalid or expired Client Portal link.');
          return;
        }
        setPortal({ client: j2.data });
        setFirstName(j2.data.firstName || '');
        setTab('documents');
        return;
      }
      setPortal(json.data);
      setFirstName(json.data.client.firstName || '');
      setLastName(json.data.client.lastName || '');
      setEmail(json.data.client.email || '');
      setPhone(json.data.client.phone || '');
    } catch {
      setError('Unable to reach TrueBuild Client Portal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPortal();
  }, [token]);

  const submitIntake = async () => {
    if (reportText.trim().length < 50) {
      setError('Please upload or paste your credit report text.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`${API}/clients/intake/${token}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstName, lastName, email, phone, reportText }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Submission failed');
        return;
      }
      setSubmitted(true);
      setPortalNotice('Credit report securely submitted. Running forensic analysis now.');
      void loadPortal();
    } catch {
      setError('Network error during secure submission.');
    } finally {
      setSubmitting(false);
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgDraft.trim()) return;
    setSendingMsg(true);
    setError('');
    try {
      const res = await fetch(`${API}/clients/intake/${token}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: msgDraft.trim() }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setMsgDraft('');
        setPortal((prev: any) =>
          prev ? { ...prev, messages: [...(prev.messages || []), json.data] } : prev
        );
      } else {
        setError(json?.error || 'Could not send message.');
      }
    } finally {
      setSendingMsg(false);
    }
  };

  const requestAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBookingAppt(true);
    setError('');
    try {
      const res = await fetch(`${API}/clients/intake/${token}/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: apptTitle, scheduledAt: new Date(apptDate).toISOString() }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setPortalNotice('Consultation request received by your TrueBuild advisor.');
        setPortal((prev: any) =>
          prev ? { ...prev, appointments: [json.data, ...(prev.appointments || [])] } : prev
        );
      } else {
        setError(json?.error || 'Could not schedule consultation.');
      }
    } finally {
      setBookingAppt(false);
    }
  };

  const inputCls =
    'w-full bg-[#09090B] border border-white/[0.12] rounded-lg px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder-zinc-500 focus:outline-none focus:border-[#D4AF67] transition-colors';

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090B]">
        <div className="w-8 h-8 border-2 border-[#D4AF67]/20 border-t-[#D4AF67] rounded-full animate-spin" />
      </div>
    );
  }

  if (error && !portal) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090B] p-6">
        <div className="max-w-md w-full text-center rounded-2xl bg-[#141418] border border-white/[0.1] p-8 space-y-4">
          <AlertCircle className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="font-display text-2xl text-[#F4F4F5]">Portal Access Unavailable</h2>
          <p className="text-sm text-zinc-400">{error}</p>
        </div>
      </div>
    );
  }

  const c = portal?.client || {};
  const navTabs: Array<{ id: PortalTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Credit Progress', icon: TrendingUp },
    { id: 'documents', label: 'Document Uploads', icon: FileText },
    { id: 'disputes', label: 'Dispute Status', icon: Scale },
    { id: 'messages', label: 'Secure Messaging', icon: MessageSquare },
    { id: 'contracts', label: 'Contracts & Disclosures', icon: FileCheck2 },
    { id: 'invoices', label: 'Invoices', icon: DollarSign },
    { id: 'appointments', label: 'Appointments', icon: Calendar },
    { id: 'education', label: 'Credit Education', icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-[#09090B] text-[#F4F4F5] bg-ledger-grid py-8 px-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-5xl mx-auto space-y-6"
      >
        {/* Portal Header */}
        <div className="rounded-2xl bg-[#141418] border border-[#D4AF67]/30 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-[#D4AF67]">
              <ShieldCheck className="w-4 h-4" />
              <span>TrueBuild 2.0 Client Portal · {portal?.agency?.companyName || 'Sumthin3lse Global'}</span>
            </div>
            <h1 className="font-display text-3xl text-[#F4F4F5] mt-1">
              Welcome, {c.firstName} {c.lastName}
            </h1>
            <p className="text-xs font-mono text-zinc-400 mt-1">
              Entity: {c.companyName || 'Personal Dossier'} · EIN: {c.einMasked || 'Pending'} · Plan {c.plan}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981]">
            <Lock className="w-3.5 h-3.5" />
            <span>AES-256 Encrypted Portal</span>
          </div>
        </div>

        {/* Portal Tab Navigation */}
        <div className="flex flex-wrap gap-2">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#D4AF67] text-[#09090B] border-[#D4AF67] font-semibold'
                    : 'bg-[#141418] text-zinc-300 border-white/[0.08] hover:border-[#D4AF67]/40'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {portalNotice && (
          <div className="p-3.5 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-[#10B981] text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{portalNotice}</span>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* TAB 1: Overview & Credit Progress Charts */}
        {tab === 'overview' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              {[
                { label: 'Equifax', val: c.currentScores?.equifax ?? '—' },
                { label: 'Experian', val: c.currentScores?.experian ?? '—' },
                { label: 'TransUnion', val: c.currentScores?.transunion ?? '—' },
                { label: 'Target Score', val: c.targetScore ?? 750, gold: true },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-[#141418] border border-white/[0.08] p-4">
                  <div className="text-[11px] font-mono uppercase text-zinc-400">{s.label}</div>
                  <div className={`text-3xl font-bold mt-1 tabular-nums ${s.gold ? 'text-[#D4AF67]' : 'text-[#F4F4F5]'}`}>
                    {s.val}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                  Tri-Bureau Credit Progress Trajectory
                </h2>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-zinc-400">
                    Stage: {c.stage}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await fetch(`${API}/clients/intake/${token}/progress-report`);
                      const j = await r.json();
                      if (j?.success && j.data) {
                        const rpt = j.data;
                        const w = window.open('', '_blank', 'width=860,height=640');
                        if (w) {
                          w.document.write(`<html><body style="font-family:sans-serif;background:#09090B;color:#F4F4F5;padding:32px"><h2>${rpt.agency.workspaceName} — ${rpt.agency.brandTitle}</h2><p>${rpt.client.fullName} · ${rpt.client.companyName} · EIN ${rpt.client.einMasked}</p><p>EQ: ${rpt.scores.equifax ?? '—'} | EX: ${rpt.scores.experian ?? '—'} | TU: ${rpt.scores.transunion ?? '—'} (${rpt.scores.deltaAverage >= 0 ? '+' : ''}${rpt.scores.deltaAverage} pts)</p><p>${rpt.croaComplianceNotice}</p></body></html>`);
                          w.document.close();
                          w.print();
                        }
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-[#D4AF67]/15 border border-[#D4AF67]/35 text-[#D4AF67] text-[11px] font-mono hover:bg-[#D4AF67] hover:text-[#09090B] transition-colors"
                  >
                    Print Progress Report
                  </button>
                </div>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={c.scoreHistory || []}>
                    <XAxis dataKey="date" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
                    <YAxis domain={[500, 850]} tick={{ fill: '#A1A1AA', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#09090B',
                        border: '1px solid rgba(212,175,103,0.4)',
                        borderRadius: '8px',
                        color: '#F4F4F5',
                      }}
                    />
                    <Line type="monotone" dataKey="equifax" name="Equifax" stroke="#D4AF67" strokeWidth={2} />
                    <Line type="monotone" dataKey="experian" name="Experian" stroke="#10B981" strokeWidth={2} />
                    <Line type="monotone" dataKey="transunion" name="TransUnion" stroke="#38BDF8" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Document Uploads & Credit File Intake */}
        {tab === 'documents' && (
          <div className="rounded-2xl bg-[#141418] border border-white/[0.08] p-6 space-y-5">
            {portal?.checklist?.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {portal.checklist.map((item: any) => (
                  <div
                    key={item.key}
                    className={`rounded-lg border p-3 text-xs flex items-center justify-between gap-2 ${
                      item.present
                        ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
                        : 'bg-[#09090B] border-white/[0.08] text-zinc-300'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="text-[10px] font-mono uppercase">{item.status}</span>
                  </div>
                ))}
              </div>
            )}

            <DocumentAutoFillPanel
              mode="intake"
              intakeToken={token}
              compact
              onApplyExtraction={(extraction) => {
                if (extraction.identity.firstName && !firstName) setFirstName(extraction.identity.firstName);
                if (extraction.identity.lastName && !lastName) setLastName(extraction.identity.lastName);
                if (extraction.creditProfile.reportText) setReportText(extraction.creditProfile.reportText);
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06]">
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">First Name</label>
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Last Name</label>
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
              </div>
            </div>

            <textarea
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              className={`${inputCls} font-mono text-xs h-44 resize-y`}
              placeholder="Or paste raw credit report disclosure text here..."
            />

            <button
              type="button"
              onClick={submitIntake}
              disabled={submitting || submitted || reportText.trim().length < 50}
              className="w-full py-3 bg-[#D4AF67] hover:bg-[#E5C47C] disabled:opacity-45 text-[#09090B] rounded-lg font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2"
            >
              {submitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              <span>{submitted ? 'Credit File Submitted ✓' : submitting ? 'Ingesting Report...' : 'Submit Credit File Securely'}</span>
            </button>
          </div>
        )}

        {/* TAB 3: Dispute Status */}
        {tab === 'disputes' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Live Dispute Lifecycle Tracker
            </h2>
            {(portal?.disputes || []).length === 0 ? (
              <p className="text-xs text-zinc-400 py-4">No dispute correspondence has been drafted yet.</p>
            ) : (
              <div className="space-y-3">
                {portal.disputes.map((d: any) => (
                  <div key={d.id} className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-[#F4F4F5]">
                        {d.bureau} · Round {d.roundNumber} ({d.type.replace(/_/g, ' ')})
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400 mt-1">
                        Stage: <span className="text-[#D4AF67]">{d.lifecycleStage}</span>
                        {d.trackingNumber ? ` · USPS ${d.trackingNumber}` : ''}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
                      {d.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: Secure Messaging */}
        {tab === 'messages' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Encrypted Advisor Messaging
            </h2>
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {(portal?.messages || []).length === 0 ? (
                <p className="text-xs text-zinc-500">No messages yet. Send a secure note to your TrueBuild advisor below.</p>
              ) : (
                portal.messages.map((m: any) => (
                  <div
                    key={m.id}
                    className={`rounded-lg p-3 border text-xs ${
                      m.senderRole === 'CLIENT'
                        ? 'bg-[#D4AF67]/10 border-[#D4AF67]/30 ml-8'
                        : 'bg-[#09090B] border-white/[0.08] mr-8'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 mb-1">
                      <span className="text-[#D4AF67]">{m.senderName} ({m.senderRole})</span>
                      <span>{new Date(m.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="text-[#F4F4F5]">{m.body}</div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={sendMessage} className="flex gap-2.5 pt-2 border-t border-white/[0.06]">
              <input
                value={msgDraft}
                onChange={(e) => setMsgDraft(e.target.value)}
                placeholder="Write a secure message to your credit advisor..."
                className={inputCls}
              />
              <button
                type="submit"
                disabled={sendingMsg || !msgDraft.trim()}
                className="px-4 py-2 rounded-lg bg-[#D4AF67] text-[#09090B] font-semibold text-xs inline-flex items-center gap-1.5 shrink-0"
              >
                <Send className="w-3.5 h-3.5" /> Send
              </button>
            </form>
          </div>
        )}

        {/* TAB 5: Contracts & Disclosures */}
        {tab === 'contracts' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4 text-xs leading-relaxed text-zinc-300">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Service Agreement, CROA &amp; FCRA Statutory Disclosures
            </h2>
            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 space-y-2">
              <div className="font-semibold text-[#F4F4F5]">
                Program: {portal?.contractsAndDisclosures?.planLabel}
              </div>
              <div className="font-mono text-[#10B981]">
                Agreement Executed: {portal?.contractsAndDisclosures?.signed ? `Yes (${new Date(portal.contractsAndDisclosures.signedAt).toLocaleDateString()})` : 'Pending Execution'}
              </div>
              <p>{portal?.contractsAndDisclosures?.croaNotice}</p>
              <p>{portal?.contractsAndDisclosures?.fcraRightsNotice}</p>
            </div>
          </div>
        )}

        {/* TAB 6: Invoices */}
        {tab === 'invoices' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">Invoices &amp; Billing</h2>
            {portal?.invoice ? (
              <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-[#F4F4F5]">{portal.invoice.lineItem}</div>
                  <div className="text-xs font-mono text-zinc-400 mt-1">
                    Amount: ${Number(portal.invoice.amount || 0).toLocaleString()}
                  </div>
                </div>
                <span className={`text-xs font-mono px-3 py-1 rounded ${portal.invoice.status === 'PAID' ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]'}`}>
                  {portal.invoice.status}
                </span>
              </div>
            ) : (
              <p className="text-xs text-zinc-400">No invoice issued yet.</p>
            )}
          </div>
        )}

        {/* TAB 7: Appointments */}
        {tab === 'appointments' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">Scheduled Consultations</h2>
            <form onSubmit={requestAppointment} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input value={apptTitle} onChange={(e) => setApptTitle(e.target.value)} className={inputCls} />
              <input type="datetime-local" value={apptDate} onChange={(e) => setApptDate(e.target.value)} className={inputCls} />
              <button
                type="submit"
                disabled={bookingAppt}
                className="py-2 rounded-lg bg-[#D4AF67] text-[#09090B] font-semibold text-xs"
              >
                {bookingAppt ? 'Requesting...' : 'Request Consultation'}
              </button>
            </form>
            <div className="space-y-2">
              {(portal?.appointments || []).map((a: any) => (
                <div key={a.id} className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-[#F4F4F5]">{a.title}</div>
                    <div className="text-[11px] font-mono text-zinc-400">{new Date(a.scheduledAt).toLocaleString()}</div>
                  </div>
                  <span className="text-[10px] font-mono text-[#D4AF67]">{a.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 8: Personalized Credit Education */}
        {tab === 'education' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(portal?.education || []).map((tip: any) => (
              <div key={tip.id} className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67]">
                    {tip.impact} IMPACT
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-[#F4F4F5]">{tip.title}</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{tip.summary}</p>
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}
