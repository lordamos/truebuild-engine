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
  User,
  Building2,
  Award,
  LogOut,
  Plus,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { DocumentAutoFillPanel } from '../components/DocumentAutoFillPanel';

const API = '/api';

type PortalTab =
  | 'overview'
  | 'documents'
  | 'profile'
  | 'credit-builder'
  | 'disputes'
  | 'messages'
  | 'contracts'
  | 'invoices'
  | 'appointments'
  | 'education';

interface IntakeFormProps {
  token?: string;
  authenticatedSession?: boolean;
  onLogout?: () => void;
}

export function IntakeForm({ token, authenticatedSession = false, onLogout }: IntakeFormProps) {
  const isSelfService = authenticatedSession || !token;
  const [portal, setPortal] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [tradelineBusy, setTradelineBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<PortalTab>(authenticatedSession ? 'documents' : 'overview');

  // Profile & intake fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [zip, setZip] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [einInput, setEinInput] = useState('');
  const [reportText, setReportText] = useState('');

  // Portal interactive states
  const [msgDraft, setMsgDraft] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [apptTitle, setApptTitle] = useState('Credit Progress & Next-Round Strategy Call');
  const [apptDate, setApptDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16));
  const [bookingAppt, setBookingAppt] = useState(false);
  const [portalNotice, setPortalNotice] = useState('');

  const syncFormFieldsFromPortal = (data: any) => {
    const cl = data?.client || {};
    setFirstName(cl.firstName || '');
    setLastName(cl.lastName || '');
    setEmail(cl.email || '');
    setPhone(cl.phone || '');
    setAddress(cl.address || '');
    setCity(cl.city || '');
    setStateCode(cl.state || '');
    setZip(cl.zip || '');
    setCompanyName(cl.companyName || '');
  };

  const loadPortal = async () => {
    setLoading(true);
    setError('');
    try {
      const endpoint = isSelfService
        ? `${API}/portal/me`
        : `${API}/clients/intake/${token}/portal`;
      const res = await fetch(endpoint);
      const json = await res.json();
      if (!res.ok || !json.success) {
        if (!isSelfService && token) {
          const r2 = await fetch(`${API}/clients/intake/${token}`);
          const j2 = await r2.json();
          if (j2.success) {
            setPortal({ client: j2.data });
            setFirstName(j2.data.firstName || '');
            setTab('documents');
            return;
          }
        }
        setError(json?.error || 'Invalid or expired Client Portal session.');
        return;
      }
      setPortal(json.data);
      syncFormFieldsFromPortal(json.data);
    } catch {
      setError('Unable to reach TrueBuild Client Portal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPortal();
  }, [token, authenticatedSession]);

  const submitIntake = async () => {
    if (reportText.trim().length < 50) {
      setError('Please upload a credit report document or paste at least 50 characters of report text.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const endpoint = isSelfService
        ? `${API}/portal/submit-report`
        : `${API}/clients/intake/${token}/submit`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstName, lastName, email, phone, reportText }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Submission failed');
        return;
      }
      setSubmitted(true);
      setPortalNotice(
        json.data?.message || 'Credit report securely ingested and analyzed. Check Credit Progress & Disputes for updates.'
      );
      if (json.data?.portal) {
        setPortal(json.data.portal);
        syncFormFieldsFromPortal(json.data.portal);
      } else {
        void loadPortal();
      }
    } catch {
      setError('Network error during secure submission.');
    } finally {
      setSubmitting(false);
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSelfService) return;
    setSavingProfile(true);
    setError('');
    setPortalNotice('');
    try {
      const payload: Record<string, unknown> = {
        firstName,
        lastName,
        phone,
        address,
        city,
        state: stateCode,
        zip,
        companyName,
      };
      if (einInput.trim()) payload.ein = einInput.trim();
      const res = await fetch(`${API}/portal/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json?.error || 'Could not update profile.');
        return;
      }
      setPortal(json.data);
      syncFormFieldsFromPortal(json.data);
      setEinInput('');
      setPortalNotice('Profile, business entity & EIN saved cleanly.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleVendorTradeline = async (vendorId: string, action: 'APPLY' | 'LOG_PAYMENT') => {
    if (!isSelfService) return;
    setTradelineBusy(vendorId);
    setError('');
    setPortalNotice('');
    try {
      const res = await fetch(`${API}/portal/truebuild/tradelines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorId,
          action,
          ...(action === 'LOG_PAYMENT' ? { daysRelativeToDue: -15, amountPaid: 250 } : { amount: 250 }),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json?.error || 'Could not update tradeline.');
        return;
      }
      setPortal(json.data);
      setPortalNotice(
        action === 'LOG_PAYMENT'
          ? 'Early payment recorded! Commercial PAYDEX score updated.'
          : 'Vendor tradeline added to your corporate credit-building tracker.'
      );
    } finally {
      setTradelineBusy(null);
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgDraft.trim()) return;
    setSendingMsg(true);
    setError('');
    try {
      const endpoint = isSelfService
        ? `${API}/portal/messages`
        : `${API}/clients/intake/${token}/messages`;
      const res = await fetch(endpoint, {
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
      const endpoint = isSelfService
        ? `${API}/portal/appointments`
        : `${API}/clients/intake/${token}/appointments`;
      const res = await fetch(endpoint, {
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
  const tb = portal?.truebuild || { profile: { metrics: { unlockedTier: 1 } }, vendors: [] };
  const navTabs: Array<{ id: PortalTab; label: string; icon: any; selfOnly?: boolean }> = [
    { id: 'overview', label: 'Credit Progress', icon: TrendingUp },
    { id: 'documents', label: 'Upload Docs & Auto-Fill', icon: FileText },
    ...(isSelfService ? [{ id: 'profile' as PortalTab, label: 'My Profile & EIN', icon: User }] : []),
    ...(isSelfService ? [{ id: 'credit-builder' as PortalTab, label: 'Credit Builder (Net-30)', icon: Award }] : []),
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
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 text-xs font-mono px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-[#10B981]">
              <Lock className="w-3.5 h-3.5" />
              <span>AES-256 Encrypted Portal</span>
            </div>
            {authenticatedSession && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.12] hover:border-[#D4AF67]/50 text-xs font-mono text-zinc-300 hover:text-white"
              >
                <LogOut className="w-3.5 h-3.5 text-[#D4AF67]" />
                <span>Sign Out</span>
              </button>
            )}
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
                      const r = await fetch(
                        isSelfService ? `${API}/portal/progress-report` : `${API}/clients/intake/${token}/progress-report`
                      );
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
              mode={isSelfService ? 'portal' : 'intake'}
              intakeToken={token}
              existingDocuments={portal?.documents || []}
              fieldSources={c.fieldSources || {}}
              missingChecklist={portal?.checklist || []}
              compact
              onClientUpdated={(updatedPortal) => {
                setPortal(updatedPortal);
                syncFormFieldsFromPortal(updatedPortal);
              }}
              onApplyExtraction={(extraction) => {
                if (extraction.identity.firstName && !firstName) setFirstName(extraction.identity.firstName);
                if (extraction.identity.lastName && !lastName) setLastName(extraction.identity.lastName);
                if (extraction.creditProfile.reportText) setReportText(extraction.creditProfile.reportText);
              }}
            />

            <div className="space-y-3 pt-4 border-t border-white/[0.06]">
              <div className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                Or Paste Credit Report Text for Immediate AI Audit &amp; Score Analysis
              </div>
              <textarea
                value={reportText}
                onChange={(e) => setReportText(e.target.value)}
                className={`${inputCls} font-mono text-xs h-36 resize-y`}
                placeholder="Paste raw tri-bureau credit report text here (or upload PDF/HTML above)..."
              />

              <button
                type="button"
                onClick={submitIntake}
                disabled={submitting || reportText.trim().length < 50}
                className="w-full py-3 bg-[#D4AF67] hover:bg-[#E5C47C] disabled:opacity-45 text-[#09090B] rounded-lg font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2"
              >
                {submitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                <span>{submitted ? 'Credit File Analyzed ✓' : submitting ? 'Analyzing Report...' : 'Submit Credit File Securely'}</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Self-Service Identity, Business Entity & EIN Profile */}
        {tab === 'profile' && isSelfService && (
          <form onSubmit={saveProfile} className="rounded-2xl bg-[#141418] border border-white/[0.08] p-6 space-y-5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              <Building2 className="w-4 h-4" />
              <span>Personal Identity &amp; Corporate Entity Details</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">First Name</label>
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Last Name</label>
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Company / LLC Name</label>
                <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">
                  Federal EIN (Current: {c.einMasked || 'Pending'})
                </label>
                <input
                  value={einInput}
                  onChange={(e) => setEinInput(e.target.value)}
                  placeholder="Enter new 9-digit EIN (XX-XXXXXXX)"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Street Address</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">City</label>
                <input value={city} onChange={(e) => setCity(e.target.value)} className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">State</label>
                  <input maxLength={2} value={stateCode} onChange={(e) => setStateCode(e.target.value.toUpperCase())} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">ZIP</label>
                  <input value={zip} onChange={(e) => setZip(e.target.value)} className={inputCls} />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="px-5 py-2.5 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs uppercase tracking-wider"
            >
              {savingProfile ? 'Saving Profile...' : 'Save Profile & Entity Info'}
            </button>
          </form>
        )}

        {/* TAB 4: Corporate Credit Builder (Net-30 & Tradelines) */}
        {tab === 'credit-builder' && isSelfService && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: 'D&B PAYDEX', val: tb.profile?.metrics?.paydexScore ?? '—' },
                { label: 'Experian Business', val: tb.profile?.metrics?.experianIntelliscore ?? '—' },
                { label: 'Unlocked Vendor Tier', val: `Tier ${tb.profile?.metrics?.unlockedTier || 1}`, gold: true },
                { label: 'Approved Trade Limit', val: `$${(tb.profile?.metrics?.totalCreditLimit || 0).toLocaleString()}` },
              ].map((m) => (
                <div key={m.label} className="rounded-xl bg-[#141418] border border-white/[0.08] p-4">
                  <div className="text-[11px] font-mono uppercase text-zinc-400">{m.label}</div>
                  <div className={`text-2xl font-bold mt-1 ${m.gold ? 'text-[#D4AF67]' : 'text-[#F4F4F5]'}`}>{m.val}</div>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
              <div className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                Business Credit Tier Builder (Net-30 → Fleet → Revolving Bank Cards)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(tb.vendors || []).slice(0, 12).map((v: any) => (
                  <div
                    key={v.id}
                    className={`rounded-lg border p-3.5 flex flex-col justify-between gap-2.5 ${
                      v.locked ? 'bg-[#09090B]/50 border-white/[0.05] opacity-60' : 'bg-[#09090B] border-white/[0.1]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F4F4F5]">{v.name}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#D4AF67]/15 text-[#D4AF67]">
                          Tier {v.tier} · {v.reportsTo}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-1">
                        {v.category} · Typical Limit ${Number(v.typicalLimit || 0).toLocaleString()}
                      </div>
                    </div>
                    {!v.locked ? (
                      <div className="flex items-center gap-2">
                        {!v.applied ? (
                          <button
                            type="button"
                            disabled={tradelineBusy === v.id}
                            onClick={() => void handleVendorTradeline(v.id, 'APPLY')}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#D4AF67]/15 hover:bg-[#D4AF67] text-[#D4AF67] hover:text-[#09090B] border border-[#D4AF67]/35 text-[11px] font-semibold"
                          >
                            <Plus className="w-3 h-3" /> Add Tradeline
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={tradelineBusy === v.id}
                            onClick={() => void handleVendorTradeline(v.id, 'LOG_PAYMENT')}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#10B981]/15 hover:bg-[#10B981] text-[#10B981] hover:text-[#09090B] border border-[#10B981]/35 text-[11px] font-semibold"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Record Early Pay (-15d)
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-[10px] font-mono text-zinc-500 flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Unlocks at PAYDEX ≥ 80 with prior Tier accounts
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: Dispute Status */}
        {tab === 'disputes' && (
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-3">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
              Live Dispute Lifecycle Tracker
            </h2>
            {(portal?.disputes || []).length === 0 ? (
              <p className="text-xs text-zinc-400 py-4">No dispute correspondence has been drafted yet. Upload your credit report in the Documents tab first.</p>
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

        {/* TAB 6: Secure Messaging */}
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

        {/* TAB 7: Contracts & Disclosures */}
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

        {/* TAB 8: Invoices */}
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

        {/* TAB 9: Appointments */}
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

        {/* TAB 10: Personalized Credit Education */}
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
