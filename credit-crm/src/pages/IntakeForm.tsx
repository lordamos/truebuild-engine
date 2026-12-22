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
  CreditCard,
  Upload,
  Check,
  Sparkles,
  Trash2,
  ArrowRight,
  Landmark,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { DocumentAutoFillPanel } from '../components/DocumentAutoFillPanel';
import { PersonalCreditBreakdown } from '../components/PersonalCreditBreakdown';

const API = '/api';

function encodePortalUploadFile(file: File): Promise<{
  fileName: string;
  mimeType: string;
  contentBase64: string;
  sizeBytes: number;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64: idx >= 0 ? result.slice(idx + 1) : result,
        sizeBytes: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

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
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [ssnLast4, setSsnLast4] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [zip, setZip] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [hasCompany, setHasCompany] = useState(false);
  const [entityType, setEntityType] = useState('LLC');
  const [formationState, setFormationState] = useState('');
  const [einInput, setEinInput] = useState('');
  const [dispatchMode, setDispatchMode] = useState<'PRINT_YOURSELF' | 'CLIENT_SELF' | 'AGENCY_PAID'>('PRINT_YOURSELF');
  const [monitoringProvider, setMonitoringProvider] = useState('');
  const [monitoringApiKey, setMonitoringApiKey] = useState('');
  const [mailjetApiKey, setMailjetApiKey] = useState('');
  const [mailjetSecretKey, setMailjetSecretKey] = useState('');
  const [mailjetFromEmail, setMailjetFromEmail] = useState('');
  const [letterstreamApiKey, setLetterstreamApiKey] = useState('');
  const [letterstreamApiSecret, setLetterstreamApiSecret] = useState('');
  const [stripePostageBusy, setStripePostageBusy] = useState(false);
  const [reportText, setReportText] = useState('');
  const [slotBusy, setSlotBusy] = useState<'CREDIT_REPORT' | 'GOVERNMENT_ID' | 'COMPANY_DOC' | 'ADDRESS_PROOF' | null>(null);
  const [dragSlot, setDragSlot] = useState<'CREDIT_REPORT' | 'GOVERNMENT_ID' | 'COMPANY_DOC' | null>(null);
  const [removingDocId, setRemovingDocId] = useState<string | null>(null);
  const [licensePreviewUrl, setLicensePreviewUrl] = useState<string | null>(null);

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
    setDateOfBirth(cl.dateOfBirth || cl.personalInfoOnReport?.dateOfBirth || '');
    setSsnLast4(cl.ssnLast4 || cl.personalInfoOnReport?.ssnLast4 || '');
    setEmail(cl.email || '');
    setPhone(cl.phone || '');
    setAddress(cl.address || '');
    setCity(cl.city || '');
    setStateCode(cl.state || '');
    setZip(cl.zip || '');
    setCompanyName(cl.companyName || '');
    const inferredHasCompany =
      cl.hasCompany !== undefined
        ? Boolean(cl.hasCompany)
        : Boolean(
            cl.companyName ||
              cl.businessType ||
              cl.businessProfile?.entityType ||
              (cl.einMasked && cl.einMasked !== 'Pending Upload')
          );
    setHasCompany(inferredHasCompany);
    setEntityType(cl.businessProfile?.entityType || cl.businessType || 'LLC');
    setFormationState(cl.businessProfile?.formationState || cl.state || '');
    const sc = cl.serviceConnections || {};
    if (sc.dispatchMode || sc.letterstream?.mode) {
      setDispatchMode(sc.dispatchMode || sc.letterstream?.mode || 'PRINT_YOURSELF');
    }
    setMonitoringProvider(sc.monitoring?.provider || '');
    setMailjetFromEmail(sc.mailjet?.fromEmail || cl.email || '');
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
          if (j2.success && j2.data) {
            setPortal({ client: j2.data });
            syncFormFieldsFromPortal({ client: j2.data });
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
    if (isSelfService) {
      const hash = window.location.hash || '';
      const qIdx = hash.indexOf('?');
      const searchParams = new URLSearchParams(window.location.search || '');
      const hashParams = qIdx >= 0 ? new URLSearchParams(hash.slice(qIdx + 1)) : new URLSearchParams();
      const isPaidReturn =
        hashParams.get('ls_paid') === '1' ||
        hashParams.get('stripe_status') === 'success' ||
        searchParams.get('ls_paid') === '1' ||
        searchParams.get('stripe_status') === 'success';
      const sessionId = hashParams.get('session_id') || searchParams.get('session_id');
      if (isPaidReturn && sessionId) {
        fetch(`${API}/portal/billing/letterstream-verify?session_id=${encodeURIComponent(sessionId)}`)
          .then((r) => r.json())
          .then((j) => {
            if (j?.success && j?.data?.portal) {
              setPortal(j.data.portal);
              syncFormFieldsFromPortal(j.data.portal);
              setPortalNotice('Stripe certified mail postage verified! We can now dispatch your packets directly.');
            }
          })
          .catch(() => {});
      }
    }
  }, [token, authenticatedSession]);

  const submitIntake = async () => {
    const canUseStoredReport = isSelfService && Boolean(portal?.client?.hasReportText);
    if (reportText.trim().length < 50 && !canUseStoredReport) {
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
        body: JSON.stringify({
          firstName,
          lastName,
          dateOfBirth,
          email,
          phone,
          address,
          city,
          state: stateCode,
          zip,
          ...(hasCompany && companyName ? { companyName } : {}),
          reportText,
        }),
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

  const persistProfilePayload = async (override?: Partial<{ hasCompany: boolean }>) => {
    if (!isSelfService) return;
    setSavingProfile(true);
    setError('');
    setPortalNotice('');
    const nextHasCompany = override?.hasCompany !== undefined ? override.hasCompany : hasCompany;
    try {
      const cleanSsn4 = ssnLast4.replace(/\D/g, '').slice(0, 4);
      if (ssnLast4.trim() && cleanSsn4.length !== 4) {
        setError('SSN Last 4 must be exactly 4 numeric digits (or leave blank).');
        setSavingProfile(false);
        return;
      }
      const payload: Record<string, unknown> = {
        firstName,
        lastName,
        dateOfBirth,
        ssnLast4: cleanSsn4,
        phone,
        address,
        city,
        state: stateCode,
        zip,
        hasCompany: nextHasCompany,
        companyName: nextHasCompany ? companyName : '',
        businessType: nextHasCompany ? entityType : '',
        businessProfile: nextHasCompany
          ? {
              entityType,
              ...(formationState.trim() ? { formationState: formationState.trim().toUpperCase().slice(0, 2) } : {}),
            }
          : {},
        serviceConnections: {
          dispatchMode,
          monitoring: {
            provider: monitoringProvider.trim(),
            ...(monitoringApiKey.trim() ? { apiKey: monitoringApiKey.trim() } : {}),
          },
          mailjet: {
            mode: dispatchMode === 'AGENCY_PAID' ? 'AGENCY_MANAGED' : 'CLIENT_SELF',
            fromEmail: mailjetFromEmail.trim() || email.trim(),
            ...(mailjetApiKey.trim() ? { apiKey: mailjetApiKey.trim() } : {}),
            ...(mailjetSecretKey.trim() ? { secretKey: mailjetSecretKey.trim() } : {}),
          },
          letterstream: {
            mode: dispatchMode,
            ...(letterstreamApiKey.trim() ? { apiKey: letterstreamApiKey.trim() } : {}),
            ...(letterstreamApiSecret.trim() ? { apiSecret: letterstreamApiSecret.trim() } : {}),
          },
        },
      };
      if (nextHasCompany && einInput.trim()) payload.ein = einInput.trim();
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
      setPortalNotice(
        nextHasCompany
          ? 'Profile, company entity & EIN saved cleanly.'
          : 'Personal profile saved cleanly (company info marked not applicable).'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistProfilePayload();
  };

  const autoFillPortalDispatch = () => {
    setMailjetFromEmail((prev) => prev || email || '');
    const addr = [address, city, stateCode, zip].filter(Boolean).join(', ');
    setPortalNotice(
      `Pre-filled setup fields from your profile: ${firstName} ${lastName} <${email || 'no email'}>${
        addr ? ` · ${addr}` : ''
      }.`
    );
  };

  const launchPortalStripePostage = async () => {
    setStripePostageBusy(true);
    setError('');
    try {
      const res = await fetch(`${API}/portal/billing/letterstream-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letterCount: Math.max(1, portal?.disputes?.length || 1),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.data?.url) {
        setError(json?.error || 'Stripe checkout is not available right now.');
        return;
      }
      window.location.href = json.data.url;
    } finally {
      setStripePostageBusy(false);
    }
  };

  const handleGuidedSlotUpload = async (
    slot: 'CREDIT_REPORT' | 'GOVERNMENT_ID' | 'COMPANY_DOC' | 'ADDRESS_PROOF',
    fileList: FileList | null,
    bureauHint?: 'Equifax' | 'Experian' | 'TransUnion'
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (files.some((f) => f.size === 0 || f.size > 15 * 1024 * 1024)) {
      setError('Each uploaded file must be non-empty and under 15 MB.');
      return;
    }
    if (slot === 'GOVERNMENT_ID' && files[0]?.type?.startsWith('image/')) {
      setLicensePreviewUrl(URL.createObjectURL(files[0]));
    }
    const categoryHint =
      slot === 'CREDIT_REPORT'
        ? 'CREDIT_REPORT'
        : slot === 'GOVERNMENT_ID'
        ? 'GOVERNMENT_ID'
        : slot === 'ADDRESS_PROOF'
        ? 'UTILITY_OR_ADDRESS'
        : 'BUSINESS_FORMATION';

    setSlotBusy(slot);
    setError('');
    setPortalNotice('');
    try {
      const encoded = await Promise.all(
        files.map(async (f) => ({
          ...(await encodePortalUploadFile(f)),
          categoryHint,
          ...(bureauHint ? { bureauHint } : {}),
        }))
      );

      if (isSelfService) {
        const res = await fetch(`${API}/portal/documents/extract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: encoded, autoApply: true }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError(json?.error || `Failed to upload ${slot.toLowerCase().replace('_', ' ')}.`);
          return;
        }
        if (json.data?.portal) {
          setPortal(json.data.portal);
          syncFormFieldsFromPortal(json.data.portal);
        }
        if (slot === 'COMPANY_DOC') setHasCompany(true);
        const updatedList: string[] = json.data?.updatedFields || [];
        const rejectedList: string[] = json.data?.rejectedFields || [];
        const labelMap = {
          CREDIT_REPORT: 'Credit Report',
          GOVERNMENT_ID: "Driver's License / ID",
          COMPANY_DOC: 'Company Document',
          ADDRESS_PROOF: 'Address Verification Document',
        };
        setPortalNotice(
          `${labelMap[slot]} uploaded & encrypted (${files.map((f) => f.name).join(', ')})${
            updatedList.length > 0 ? ` — auto-filled ${updatedList.length} field(s)` : ''
          }.${rejectedList.length > 0 ? ` Blocked: ${rejectedList.join('; ')}` : ''}`
        );
      } else if (token) {
        const res = await fetch(`${API}/clients/intake/${token}/extract-document`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: encoded }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError(json?.error || 'Could not process document upload.');
          return;
        }
        const d = json.data || {};
        const isGovSlot = slot === 'GOVERNMENT_ID';
        if (d.firstName && (isGovSlot || !firstName)) setFirstName(d.firstName);
        if (d.lastName && (isGovSlot || !lastName)) setLastName(d.lastName);
        if (d.dateOfBirth && (isGovSlot || !dateOfBirth)) setDateOfBirth(d.dateOfBirth);
        if (d.email && !email) setEmail(d.email);
        if (d.phone && !phone) setPhone(d.phone);
        if (d.address && (isGovSlot || !address)) setAddress(d.address);
        if (d.city && (isGovSlot || !city)) setCity(d.city);
        if (d.state && (isGovSlot || !stateCode)) setStateCode(d.state);
        if (d.zip && (isGovSlot || !zip)) setZip(d.zip);
        if (d.companyName && !companyName) {
          setHasCompany(true);
          setCompanyName(d.companyName);
        }
        if (d.entityType) setEntityType(d.entityType);
        if (d.formationState && !formationState) setFormationState(d.formationState);
        if (d.ein && !einInput) setEinInput(d.ein);
        if (d.reportText) setReportText(d.reportText);
        setPortalNotice(`Read ${files.map((f) => f.name).join(', ')} — all detected fields auto-filled into your file.`);
      }
    } catch (err: any) {
      setError(err?.message || 'Document upload failed.');
    } finally {
      setSlotBusy(null);
      setDragSlot(null);
    }
  };

  const handleRemovePortalDoc = async (docId: string) => {
    if (!isSelfService) return;
    setRemovingDocId(docId);
    setError('');
    setPortalNotice('');
    try {
      const res = await fetch(`${API}/portal/documents/${docId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json?.error || 'Unable to remove document.');
        return;
      }
      if (json.data?.portal) {
        setPortal(json.data.portal);
        syncFormFieldsFromPortal(json.data.portal);
      }
      setPortalNotice(`Removed "${json.data?.removedFileName || 'document'}" from your vault.`);
    } finally {
      setRemovingDocId(null);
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
    { id: 'overview', label: 'Personal Credit & Funding', icon: TrendingUp },
    { id: 'documents', label: 'Upload 3 Reports & Docs', icon: FileText },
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

        {/* Client Onboarding & Readiness Bar */}
        {portal?.readiness && (
          <div className="rounded-2xl bg-[#141418] border border-white/[0.08] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                  <span>File Intake Readiness</span>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[#F4F4F5]">
                    {portal.readiness.completedCount}/{portal.readiness.totalCount} Steps Complete ({portal.readiness.percent}%)
                  </span>
                  {portal.readiness.estimatedUpsidePoints > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981]">
                      Up to +{portal.readiness.estimatedUpsidePoints} pts Potential
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  {portal.readiness.percent === 100
                    ? 'All required credit, identity, and entity checks complete — your TrueBuild advisor has live visibility.'
                    : `Next recommended step: ${portal.readiness.nextStep?.label}`}
                </p>
              </div>
              {portal.readiness.nextStep && (
                <button
                  type="button"
                  onClick={() => setTab(portal.readiness.nextStep.targetTab)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D4AF67]/15 hover:bg-[#D4AF67] text-[#D4AF67] hover:text-[#09090B] border border-[#D4AF67]/35 text-xs font-semibold transition-colors"
                >
                  <span>{portal.readiness.nextStep.ctaLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="h-2 w-full rounded-full bg-[#09090B] border border-white/[0.06] overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  portal.readiness.percent >= 100 ? 'bg-[#10B981]' : 'bg-[#D4AF67]'
                }`}
                style={{ width: `${Math.max(6, portal.readiness.percent)}%` }}
              />
            </div>
            {portal.readiness.warnings?.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-0.5">
                {portal.readiness.warnings.slice(0, 3).map((w: string, idx: number) => (
                  <span
                    key={idx}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-200"
                  >
                    {w}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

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

          <PersonalCreditBreakdown
            scores={c.currentScores}
            targetScore={c.targetScore}
            currentUtilization={c.currentUtilization}
            totalAvailableCredit={c.totalAvailableCredit}
            totalDebt={c.totalDebt}
            oldestAccountAge={c.oldestAccountAge}
            numberOfInquiries={c.numberOfInquiries}
            personalInfoOnReport={c.personalInfoOnReport}
            verifiedIdentity={{
              fullName: [c.firstName, c.lastName].filter(Boolean).join(' '),
              dateOfBirth: c.dateOfBirth || c.personalInfoOnReport?.dateOfBirth,
              address: [c.address, [c.city, c.state].filter(Boolean).join(', '), c.zip].filter(Boolean).join(' '),
              dlVerified: ['firstName', 'lastName', 'dateOfBirth', 'address'].some(
                (k) => c.fieldSources?.[k]?.category === 'GOVERNMENT_ID'
              ),
            }}
            reportSummary={c.reportSummary}
            debtAccounts={c.debtAccounts || []}
            negativeItems={c.negativeItems || []}
            hasReportText={c.hasReportText}
            onUploadReport={() => setTab('documents')}
            onRunAiAnalysis={isSelfService ? () => void submitIntake() : undefined}
            aiBusy={submitting}
          />

          {/* Separated Business Entity Track & Combined Funding Readiness */}
          {c.fundability && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-[#141418] border border-amber-500/30 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                    <Building2 className="w-4 h-4" />
                    Business Credit &amp; Entity (Separated)
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                    {c.hasCompany ? 'Entity Active' : 'Personal-Only File'}
                  </span>
                </div>
                <div className="text-sm font-semibold text-white">
                  {c.hasCompany ? c.companyName || 'Company Enabled' : 'No Business Entity Attached'}
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                  <div className="rounded bg-[#09090B] border border-white/[0.08] p-2.5">
                    <div className="text-[10px] text-zinc-500">EIN</div>
                    <div className="text-[#F4F4F5] font-semibold truncate">{c.hasCompany ? c.einMasked || 'Pending' : 'N/A'}</div>
                  </div>
                  <div className="rounded bg-[#09090B] border border-white/[0.08] p-2.5">
                    <div className="text-[10px] text-zinc-500">PAYDEX</div>
                    <div className="text-[#F4F4F5] font-semibold">{tb.profile?.metrics?.paydexScore ?? '—'}</div>
                  </div>
                  <div className="rounded bg-[#09090B] border border-white/[0.08] p-2.5">
                    <div className="text-[10px] text-zinc-500">Entity Score</div>
                    <div className="text-[#D4AF67] font-semibold">{c.fundability.businessTrack?.entityScore ?? c.fundability.entityScore ?? 0}%</div>
                  </div>
                </div>
                {isSelfService && (
                  <button
                    type="button"
                    onClick={() => setTab(c.hasCompany ? 'credit-builder' : 'profile')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF67]/35 bg-[#D4AF67]/10 text-[#D4AF67] text-xs font-semibold hover:bg-[#D4AF67] hover:text-[#09090B] transition-colors"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>{c.hasCompany ? 'Open Business Credit Builder (Net-30)' : 'Enable Business Entity Profile'}</span>
                  </button>
                )}
              </div>

              <div className="rounded-xl bg-[#141418] border border-emerald-500/30 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-emerald-300">
                    <Landmark className="w-4 h-4" />
                    Combined Funding Readiness
                  </span>
                  <span className="text-sm font-mono font-bold text-[#D4AF67]">
                    {c.fundability.fundabilityScore}/100
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div className="rounded bg-[#09090B] border border-white/[0.08] p-2.5">
                    <div className="text-[10px] text-sky-300">Personal Credit Track</div>
                    <div className="text-white font-semibold">{c.fundability.personalTrack?.personalScore ?? c.fundability.fundabilityScore}/100 · {c.fundability.utilizationPct ?? 0}% Util</div>
                  </div>
                  <div className="rounded bg-[#09090B] border border-white/[0.08] p-2.5">
                    <div className="text-[10px] text-[#D4AF67]">Business &amp; Bank Track</div>
                    <div className="text-white font-semibold">{c.fundability.businessTrack?.entityScore ?? c.fundability.entityScore ?? 0}% Entity · {c.fundability.seasonedBankCount ?? 0} Seasoned</div>
                  </div>
                </div>
                {(c.fundability.blockers?.length > 0 || c.fundability.recommendations?.length > 0) && (
                  <p className="text-[11px] text-zinc-400">
                    Next focus: {(c.fundability.blockers?.[0] || c.fundability.recommendations?.[0])}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
        )}

        {/* TAB 2: Guided Credit Report, License & Company Upload + AI Auto-Fill */}
        {tab === 'documents' && (() => {
          const docsList: any[] = portal?.documents || [];
          const creditReportDocs = docsList.filter((d) => String(d.category || '').toUpperCase() === 'CREDIT_REPORT');
          const licenseDocs = docsList.filter((d) => String(d.category || '').toUpperCase() === 'GOVERNMENT_ID');
          const companyDocs = docsList.filter((d) =>
            ['IRS_EIN_LETTER', 'BUSINESS_FORMATION', 'BANK_STATEMENT'].includes(String(d.category || '').toUpperCase())
          );

          return (
          <div className="rounded-2xl bg-[#141418] border border-white/[0.08] p-6 space-y-6">
            {/* Guided 3-Area Client Upload Cards */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                <Sparkles className="w-4 h-4" />
                <span>Step-by-Step Secure Upload Center</span>
              </div>
              <p className="text-xs text-zinc-400">
                Upload your Credit Report and Driver&apos;s License / Photo ID below. If you operate a business or LLC, enable Company Info to add your entity &amp; EIN documents.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Slot 1: Tri-Bureau Credit Report */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragSlot('CREDIT_REPORT');
                }}
                onDragLeave={() => setDragSlot((prev) => (prev === 'CREDIT_REPORT' ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragSlot(null);
                  void handleGuidedSlotUpload('CREDIT_REPORT', e.dataTransfer.files);
                }}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  dragSlot === 'CREDIT_REPORT'
                    ? 'bg-[#D4AF67]/10 border-[#D4AF67]'
                    : creditReportDocs.length > 0
                    ? 'bg-[#10B981]/[0.07] border-[#10B981]/35'
                    : 'bg-[#09090B] border-white/[0.1]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4F4F5]">
                      <CreditCard className="w-4 h-4 text-[#D4AF67]" />
                      1. All 3 Credit Reports
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                        creditReportDocs.length > 0
                          ? 'bg-[#10B981]/15 border-[#10B981]/35 text-[#10B981]'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      }`}
                    >
                      {creditReportDocs.length > 0 ? 'Uploaded ✓' : 'Required'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    <strong className="text-emerald-300">No SmartCredit required:</strong> upload all 3 individual bureau reports (Equifax, Experian, TransUnion from AnnualCreditReport.com) together or one per bureau below.
                  </p>
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    {(['Equifax', 'Experian', 'TransUnion'] as const).map((bName) => {
                      const bKey = bName.toLowerCase() as 'equifax' | 'experian' | 'transunion';
                      const hasDoc = Boolean(
                        c.bureauSources?.[bKey] ||
                          c.currentScores?.[bKey] ||
                          creditReportDocs.some((d) => d.bureauHint === bName)
                      );
                      return (
                        <label
                          key={bName}
                          className={`cursor-pointer rounded-lg border px-2 py-1.5 text-center transition-colors ${
                            hasDoc
                              ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                              : 'bg-[#141418] border-white/[0.1] hover:border-[#D4AF67]/50 text-zinc-300'
                          }`}
                        >
                          <div className="text-[10px] font-mono font-semibold">
                            {bName === 'Equifax' ? 'EQ' : bName === 'Experian' ? 'EX' : 'TU'} {hasDoc ? '✓' : '+'}
                          </div>
                          <div className="text-[9px] text-zinc-400 truncate">
                            {c.currentScores?.[bKey] ? `Score ${c.currentScores[bKey]}` : bName}
                          </div>
                          <input
                            id={`portal-upload-${bKey}`}
                            type="file"
                            className="sr-only"
                            accept=".pdf,.html,.htm,.txt,.csv,.docx,.png,.jpg,.jpeg,.webp"
                            disabled={slotBusy !== null}
                            onChange={(e) => {
                              void handleGuidedSlotUpload('CREDIT_REPORT', e.target.files, bName);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                  {(c.currentScores?.equifax || c.currentScores?.experian || c.currentScores?.transunion || c.negativeItemsCount > 0 || (c.debtAccountsCount ?? 0) > 0) && (
                    <div className="space-y-1.5 pt-1">
                      <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
                        <div className="rounded bg-[#141418] border border-white/[0.08] px-2 py-1 text-center">
                          <div className="text-zinc-500">EQ</div>
                          <div className="text-[#F4F4F5] font-bold">{c.currentScores?.equifax ?? '—'}</div>
                        </div>
                        <div className="rounded bg-[#141418] border border-white/[0.08] px-2 py-1 text-center">
                          <div className="text-zinc-500">EX</div>
                          <div className="text-[#F4F4F5] font-bold">{c.currentScores?.experian ?? '—'}</div>
                        </div>
                        <div className="rounded bg-[#141418] border border-white/[0.08] px-2 py-1 text-center">
                          <div className="text-zinc-500">TU</div>
                          <div className="text-[#F4F4F5] font-bold">{c.currentScores?.transunion ?? '—'}</div>
                        </div>
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 text-center">
                        Util {c.currentUtilization ?? 0}% · {c.debtAccountsCount ?? 0} acct · {c.negativeItemsCount ?? 0} neg · {c.numberOfInquiries ?? 0} inq
                      </div>
                    </div>
                  )}
                  {creditReportDocs.length > 0 && (
                    <div className="space-y-1">
                      {creditReportDocs.map((d: any) => (
                        <div key={d.id} className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#10B981]">
                          <span className="truncate">
                            {d.fileName} ({d.bureauHint || 'Report'} · {new Date(d.uploadedAt).toLocaleDateString()}
                            {d.parsedScore ? ` · ${d.parsedScore}` : ''})
                          </span>
                          {isSelfService && (
                            <button
                              type="button"
                              disabled={removingDocId === d.id}
                              onClick={() => void handleRemovePortalDoc(d.id)}
                              className="text-zinc-400 hover:text-rose-300 shrink-0"
                              title="Remove report"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="w-full cursor-pointer inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs transition-colors">
                    {slotBusy === 'CREDIT_REPORT' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {slotBusy === 'CREDIT_REPORT'
                        ? 'Extracting Report...'
                        : creditReportDocs.length > 0
                        ? 'Upload New Report'
                        : 'Upload Credit Report'}
                    </span>
                    <input
                      id="portal-upload-credit-report"
                      type="file"
                      multiple
                      className="sr-only"
                      accept=".pdf,.html,.htm,.txt,.csv,.docx,.png,.jpg,.jpeg,.webp"
                      disabled={slotBusy !== null}
                      onChange={(e) => {
                        void handleGuidedSlotUpload('CREDIT_REPORT', e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {isSelfService && (c.hasReportText || creditReportDocs.length > 0 || reportText.trim().length >= 50) && (
                    <button
                      id="portal-run-ai-audit"
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitIntake()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981] text-[#10B981] hover:text-[#09090B] border border-[#10B981]/35 font-semibold text-[11px] transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{submitting ? 'Running 8-Agent Audit...' : 'Run Instant AI Credit Audit'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Slot 2: Driver's License / Government ID */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragSlot('GOVERNMENT_ID');
                }}
                onDragLeave={() => setDragSlot((prev) => (prev === 'GOVERNMENT_ID' ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragSlot(null);
                  void handleGuidedSlotUpload('GOVERNMENT_ID', e.dataTransfer.files);
                }}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  dragSlot === 'GOVERNMENT_ID'
                    ? 'bg-[#D4AF67]/10 border-[#D4AF67]'
                    : licenseDocs.length > 0
                    ? 'bg-[#10B981]/[0.07] border-[#10B981]/35'
                    : 'bg-[#09090B] border-white/[0.1]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4F4F5]">
                      <User className="w-4 h-4 text-[#D4AF67]" />
                      2. Driver&apos;s License / ID
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                        licenseDocs.length > 0
                          ? 'bg-[#10B981]/15 border-[#10B981]/35 text-[#10B981]'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      }`}
                    >
                      {licenseDocs.length > 0 ? 'Uploaded ✓' : 'Required'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Drag &amp; drop or select front/back photo (`JPG`, `PNG`, `WEBP`) or PDF of your state Driver&apos;s License or Passport.
                  </p>
                  {licensePreviewUrl && (
                    <img
                      src={licensePreviewUrl}
                      alt="Uploaded license preview"
                      className="h-14 w-auto rounded border border-white/15 object-cover"
                    />
                  )}
                  {licenseDocs.length > 0 && (
                    <div className="text-[11px] font-mono text-[#10B981] truncate">
                      {licenseDocs.map((d) => d.fileName).join(', ')}
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="w-full cursor-pointer inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#D4AF67]/15 hover:bg-[#D4AF67] text-[#D4AF67] hover:text-[#09090B] border border-[#D4AF67]/40 font-semibold text-xs transition-colors">
                    {slotBusy === 'GOVERNMENT_ID' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {slotBusy === 'GOVERNMENT_ID'
                        ? 'Encrypting ID...'
                        : licenseDocs.length > 0
                        ? 'Upload Another ID / Back'
                        : "Upload Driver's License / ID"}
                    </span>
                    <input
                      id="portal-upload-license"
                      type="file"
                      multiple
                      className="sr-only"
                      accept=".png,.jpg,.jpeg,.webp,.pdf"
                      disabled={slotBusy !== null}
                      onChange={(e) => {
                        void handleGuidedSlotUpload('GOVERNMENT_ID', e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <label className="w-full cursor-pointer inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#141418] hover:border-[#D4AF67]/40 text-[11px] text-zinc-300 transition-colors">
                    <Upload className="w-3 h-3 text-zinc-400" />
                    <span>
                      {slotBusy === 'ADDRESS_PROOF' ? 'Uploading Proof...' : '+ Optional Proof of Address (Utility Bill)'}
                    </span>
                    <input
                      id="portal-upload-address-proof"
                      type="file"
                      className="sr-only"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                      disabled={slotBusy !== null}
                      onChange={(e) => {
                        void handleGuidedSlotUpload('ADDRESS_PROOF', e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* Slot 3: Company Info & Docs (If Applicable) */}
              <div
                onDragOver={(e) => {
                  if (!hasCompany) return;
                  e.preventDefault();
                  setDragSlot('COMPANY_DOC');
                }}
                onDragLeave={() => setDragSlot((prev) => (prev === 'COMPANY_DOC' ? null : prev))}
                onDrop={(e) => {
                  if (!hasCompany) return;
                  e.preventDefault();
                  setDragSlot(null);
                  void handleGuidedSlotUpload('COMPANY_DOC', e.dataTransfer.files);
                }}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  dragSlot === 'COMPANY_DOC'
                    ? 'bg-[#D4AF67]/10 border-[#D4AF67]'
                    : hasCompany
                    ? companyDocs.length > 0 || companyName
                      ? 'bg-[#10B981]/[0.07] border-[#10B981]/35'
                      : 'bg-[#09090B] border-[#D4AF67]/35'
                    : 'bg-[#09090B]/70 border-white/[0.08]'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4F4F5]">
                      <Building2 className="w-4 h-4 text-[#D4AF67]" />
                      3. Company Info
                    </span>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-white/[0.12] text-zinc-300">
                      {hasCompany ? (companyDocs.length > 0 || companyName ? 'Active ✓' : 'Applicable') : 'If Applicable'}
                    </span>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none">
                    <input
                      id="portal-has-company-toggle"
                      type="checkbox"
                      checked={hasCompany}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setHasCompany(checked);
                        if (isSelfService) {
                          void persistProfilePayload({ hasCompany: checked });
                        }
                      }}
                      className="rounded border-white/25 bg-[#09090B] accent-[#D4AF67]"
                    />
                    <span>I have a Company / LLC (check if applicable)</span>
                  </label>

                  {hasCompany ? (
                    <div className="space-y-2 pt-1">
                      <input
                        id="portal-quick-company"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Legal Company / LLC Name"
                        className="w-full rounded-lg bg-[#141418] border border-white/[0.12] px-2.5 py-1.5 text-xs text-[#F4F4F5] placeholder-zinc-500 focus:outline-none focus:border-[#D4AF67]"
                      />
                      <div className="grid grid-cols-3 gap-1.5">
                        <select
                          id="portal-quick-entity-type"
                          value={entityType}
                          onChange={(e) => setEntityType(e.target.value)}
                          aria-label="Company Entity Type"
                          className="rounded-lg bg-[#141418] border border-white/[0.12] px-2 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#D4AF67]"
                        >
                          <option value="LLC">LLC</option>
                          <option value="S-Corp">S-Corp</option>
                          <option value="C-Corp">C-Corp</option>
                          <option value="Sole Proprietor">Sole Prop</option>
                          <option value="Partnership">Partnership</option>
                        </select>
                        <input
                          id="portal-quick-state"
                          maxLength={2}
                          value={formationState}
                          onChange={(e) => setFormationState(e.target.value.toUpperCase())}
                          placeholder="State (FL)"
                          aria-label="Formation State"
                          className="rounded-lg bg-[#141418] border border-white/[0.12] px-2 py-1.5 text-xs uppercase text-[#F4F4F5] placeholder-zinc-500 focus:outline-none focus:border-[#D4AF67]"
                        />
                        <input
                          id="portal-quick-ein"
                          value={einInput}
                          onChange={(e) => setEinInput(e.target.value)}
                          placeholder={c.einMasked && c.einMasked !== 'Pending Upload' ? c.einMasked : 'EIN XX-XXXXXXX'}
                          className="rounded-lg bg-[#141418] border border-white/[0.12] px-2 py-1.5 text-xs text-[#F4F4F5] placeholder-zinc-500 focus:outline-none focus:border-[#D4AF67]"
                        />
                      </div>
                      {c.fundability?.score !== undefined && (
                        <div className="text-[10px] font-mono text-[#D4AF67]">
                          Funding Readiness: {c.fundability.score}/100 ({c.fundability.tier || 'Building'})
                        </div>
                      )}
                      {companyDocs.length > 0 && (
                        <div className="text-[11px] font-mono text-[#10B981] truncate">
                          {companyDocs.map((d) => d.fileName).join(', ')}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-zinc-500 leading-relaxed">
                      Personal credit only — skip unless you are building corporate credit or disputing business items.
                    </p>
                  )}
                </div>

                {hasCompany && (
                  <div className="flex flex-wrap gap-2">
                    <label className="flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#D4AF67]/15 hover:bg-[#D4AF67] text-[#D4AF67] hover:text-[#09090B] border border-[#D4AF67]/40 font-semibold text-[11px] transition-colors">
                      {slotBusy === 'COMPANY_DOC' ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      <span>{slotBusy === 'COMPANY_DOC' ? 'Uploading...' : 'Upload EIN / LLC'}</span>
                      <input
                        id="portal-upload-company-doc"
                        type="file"
                        multiple
                        className="sr-only"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt,.html"
                        disabled={slotBusy !== null}
                        onChange={(e) => {
                          void handleGuidedSlotUpload('COMPANY_DOC', e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {isSelfService && (
                      <button
                        id="portal-quick-save-company"
                        type="button"
                        disabled={savingProfile}
                        onClick={() => void persistProfilePayload({ hasCompany: true })}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-[#09090B] font-semibold text-[11px] transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>{savingProfile ? 'Saving...' : 'Save Info'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {isSelfService && docsList.length > 0 && (
              <div id="portal-document-vault" className="rounded-xl bg-[#09090B] border border-white/[0.08] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-zinc-400">
                  <span>Your Encrypted Upload Vault ({docsList.length})</span>
                  <span className="text-[#10B981]">AES-256 Protected</span>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {docsList.map((doc: any) => (
                    <div
                      key={doc.id}
                      data-doc-name={doc.fileName}
                      className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] font-mono text-[10px] text-[#D4AF67] shrink-0">
                          {String(doc.category || 'DOC').replace(/_/g, ' ')}
                        </span>
                        <span className="font-medium text-[#F4F4F5] truncate">{doc.fileName}</span>
                        <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                          {doc.reviewStatus || 'NEEDS_REVIEW'}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={removingDocId === doc.id}
                        onClick={() => void handleRemovePortalDoc(doc.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-white/[0.08] hover:border-rose-500/40 text-[11px] text-zinc-400 hover:text-rose-300 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{removingDocId === doc.id ? 'Removing...' : 'Remove'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {portal?.checklist?.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {portal.checklist.map((item: any) => (
                  <div
                    key={item.key}
                    className={`rounded-lg border p-3 text-xs flex items-center justify-between gap-2 ${
                      item.present
                        ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
                        : !item.required
                        ? 'bg-[#09090B]/60 border-white/[0.06] text-zinc-500'
                        : 'bg-[#09090B] border-white/[0.08] text-zinc-300'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="text-[10px] font-mono uppercase">
                      {item.present ? item.status : item.required ? 'REQUIRED' : 'OPTIONAL'}
                    </span>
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
              existingScores={c.currentScores}
              currentValues={{
                fullName: `${firstName} ${lastName}`.trim(),
                firstName,
                lastName,
                dateOfBirth,
                ssnLast4,
                email,
                phone,
                address,
                city,
                state: stateCode,
                zip,
                companyName: hasCompany ? companyName : '',
                ein: einInput,
                businessType: hasCompany ? entityType : '',
                monitoringProvider,
              }}
              compact
              onRemoveDocument={isSelfService ? handleRemovePortalDoc : undefined}
              onClientUpdated={(updatedPortal) => {
                setPortal(updatedPortal);
                syncFormFieldsFromPortal(updatedPortal);
              }}
              onApplyExtraction={(extraction, _areas, uploaded, selectedFieldKeys) => {
                const allow = (k: string) => !selectedFieldKeys || selectedFieldKeys.includes(k);
                const isGov =
                  extraction.category === 'GOVERNMENT_ID' ||
                  uploaded.some((u) => String(u.category || '').toUpperCase() === 'GOVERNMENT_ID');
                if (extraction.identity.firstName && allow('firstName') && (selectedFieldKeys ? true : isGov || !firstName)) setFirstName(extraction.identity.firstName);
                if (extraction.identity.lastName && allow('lastName') && (selectedFieldKeys ? true : isGov || !lastName)) setLastName(extraction.identity.lastName);
                if (extraction.identity.dateOfBirth && allow('dateOfBirth') && (selectedFieldKeys ? true : isGov || !dateOfBirth)) setDateOfBirth(extraction.identity.dateOfBirth);
                if (extraction.identity.ssnLast4 && allow('ssnLast4') && (selectedFieldKeys ? true : !ssnLast4)) setSsnLast4(extraction.identity.ssnLast4);
                if (extraction.identity.email && allow('email') && (selectedFieldKeys ? true : !email)) setEmail(extraction.identity.email);
                if (extraction.identity.phone && allow('phone') && (selectedFieldKeys ? true : !phone)) setPhone(extraction.identity.phone);
                if (extraction.identity.address && allow('address') && (selectedFieldKeys ? true : isGov || !address)) setAddress(extraction.identity.address);
                if (extraction.identity.city && allow('city') && (selectedFieldKeys ? true : isGov || !city)) setCity(extraction.identity.city);
                if (extraction.identity.state && allow('state') && (selectedFieldKeys ? true : isGov || !stateCode)) setStateCode(extraction.identity.state);
                if (extraction.identity.zip && allow('zip') && (selectedFieldKeys ? true : isGov || !zip)) setZip(extraction.identity.zip);
                if (extraction.business.companyName && allow('companyName') && (selectedFieldKeys ? true : !companyName)) {
                  setHasCompany(true);
                  setCompanyName(extraction.business.companyName);
                }
                if (extraction.business.entityType && allow('businessType')) setEntityType(extraction.business.entityType);
                if (extraction.business.formationState && !formationState) setFormationState(extraction.business.formationState);
                if (extraction.business.ein && allow('ein') && (selectedFieldKeys ? true : !einInput)) setEinInput(extraction.business.ein);
                if (extraction.serviceConnections?.monitoringProvider && allow('monitoringProvider')) {
                  setMonitoringProvider(extraction.serviceConnections.monitoringProvider);
                }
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
          );
        })()}

        {/* TAB 3: Self-Service Identity & Separated Business Entity Profile */}
        {tab === 'profile' && isSelfService && (
          <form onSubmit={saveProfile} className="space-y-5">
            <div className="rounded-2xl bg-[#141418] border border-sky-500/25 p-6 space-y-4">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-sky-300">
                <User className="w-4 h-4" />
                <span>Personal Credit File &amp; Mailing Address</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">First Name</label>
                  <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">Last Name</label>
                  <input value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">Date of Birth (DOB)</label>
                  <input type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">Email (Synced Single Entry)</label>
                  <input value={email} readOnly className={`${inputCls} opacity-75 cursor-not-allowed`} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">Phone</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">SSN Last 4 (Optional)</label>
                  <input
                    name="portal-ssn-last4"
                    autoComplete="off"
                    maxLength={4}
                    inputMode="numeric"
                    placeholder="1234"
                    value={ssnLast4}
                    onChange={(e) => setSsnLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className={inputCls}
                  />
                  <span className="block text-[10px] text-zinc-500 mt-1">
                    Optional; helps credit bureaus match your dispute file.
                  </span>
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
            </div>

            <div className="rounded-2xl bg-[#141418] border border-amber-500/25 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                  <Building2 className="w-4 h-4" />
                  <span>Business Entity &amp; Corporate Credit Details (Separated)</span>
                </div>
                <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hasCompany}
                    onChange={(e) => setHasCompany(e.target.checked)}
                    className="rounded border-white/25 bg-[#09090B] accent-[#D4AF67]"
                  />
                  <span>Company / Business Entity applies to my file</span>
                </label>
              </div>
              {hasCompany ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-mono text-zinc-400 mb-1">Company / LLC Name</label>
                    <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-mono text-zinc-400 mb-1">Entity Type</label>
                    <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className={inputCls}>
                      <option value="LLC">LLC</option>
                      <option value="S-Corp">S-Corp</option>
                      <option value="C-Corp">C-Corp</option>
                      <option value="Sole Proprietor">Sole Proprietor</option>
                      <option value="Partnership">Partnership</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-mono text-zinc-400 mb-1">
                      Federal EIN (Current: {c.einMasked || 'Pending'})
                    </label>
                    <input
                      name="portal-federal-ein"
                      autoComplete="off"
                      value={einInput}
                      onChange={(e) => setEinInput(e.target.value)}
                      placeholder="Enter new 9-digit EIN (XX-XXXXXXX)"
                      className={inputCls}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-zinc-400">
                  Personal-only mode: leave unchecked unless you are building corporate credit or determining business funding readiness.
                </p>
              )}
            </div>

            <div className="rounded-2xl bg-[#141418] border border-white/[0.1] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">
                  Dispute Mailing Options &amp; Optional Monitoring
                </div>
                <button
                  type="button"
                  onClick={autoFillPortalDispatch}
                  className="inline-flex items-center gap-1 rounded border border-[#D4AF67]/45 bg-[#D4AF67]/10 px-2.5 py-1 text-[10px] font-mono text-[#E5C47C] hover:bg-[#D4AF67]/20"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Auto-Fill From Profile</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  { id: 'PRINT_YOURSELF' as const, label: 'Print & Mail Yourself (Free)', hint: 'Print USPS certified dispute packets locally.' },
                  { id: 'CLIENT_SELF' as const, label: 'Use Your Own API Keys', hint: 'Connect your own Mailjet + LetterStream account.' },
                  { id: 'AGENCY_PAID' as const, label: 'Have Us Mail Letters For You', hint: 'Pay USPS certified postage safely via Stripe Checkout.' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDispatchMode(opt.id)}
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      dispatchMode === opt.id
                        ? 'border-[#D4AF67] bg-[#D4AF67]/10 text-white'
                        : 'border-white/[0.1] bg-[#09090B] text-zinc-300'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[10px] text-zinc-400 mt-1">{opt.hint}</div>
                  </button>
                ))}
              </div>
              {dispatchMode === 'AGENCY_PAID' && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-emerald-200">
                    {c.serviceConnections?.letterstream?.stripePaymentStatus === 'PAID'
                      ? `Stripe Postage Verified (${c.serviceConnections.letterstream.paidCredits ?? 0} certified mail credit(s) ready)`
                      : 'Complete one-click Stripe Checkout to cover USPS Certified Mail postage (no raw card stored here).'}
                  </div>
                  <button
                    type="button"
                    disabled={stripePostageBusy}
                    onClick={() => void launchPortalStripePostage()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-[#09090B] font-bold px-3.5 py-2 text-xs"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>{stripePostageBusy ? 'Opening Stripe...' : 'Pay Mailing Postage via Stripe'}</span>
                  </button>
                </div>
              )}
              {dispatchMode === 'CLIENT_SELF' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-3 text-[11px] text-zinc-300">
                    <a href="https://app.mailjet.com/signup" target="_blank" rel="noreferrer" className="text-[#D4AF67] underline">
                      Open Mailjet Signup →
                    </a>
                    <a href="https://www.letterstream.com/" target="_blank" rel="noreferrer" className="text-[#D4AF67] underline">
                      Open LetterStream Portal →
                    </a>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-mono text-zinc-400 mb-1">Mailjet API Key</label>
                      <input type="password" autoComplete="new-password" placeholder="Leave blank if unchanged" value={mailjetApiKey} onChange={(e) => setMailjetApiKey(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-mono text-zinc-400 mb-1">Mailjet Secret Key</label>
                      <input type="password" autoComplete="new-password" placeholder="Leave blank if unchanged" value={mailjetSecretKey} onChange={(e) => setMailjetSecretKey(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-mono text-zinc-400 mb-1">Mailjet From Email</label>
                      <input type="email" autoComplete="off" value={mailjetFromEmail} onChange={(e) => setMailjetFromEmail(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-mono text-zinc-400 mb-1">LetterStream API Key</label>
                      <input type="password" autoComplete="new-password" placeholder="Leave blank if unchanged" value={letterstreamApiKey} onChange={(e) => setLetterstreamApiKey(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-mono text-zinc-400 mb-1">LetterStream API Secret</label>
                      <input type="password" autoComplete="new-password" placeholder="Leave blank if unchanged" value={letterstreamApiSecret} onChange={(e) => setLetterstreamApiSecret(e.target.value)} className={inputCls} />
                    </div>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-mono text-zinc-400 mb-1">Optional Monitoring (SmartCredit / IdentityIQ only)</label>
                  <input autoComplete="off" placeholder="Leave blank unless SmartCredit / IdentityIQ" value={monitoringProvider} onChange={(e) => setMonitoringProvider(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-zinc-400 mb-1">Monitoring API Key (Optional)</label>
                  <input type="password" autoComplete="new-password" placeholder="Leave blank if unused" value={monitoringApiKey} onChange={(e) => setMonitoringApiKey(e.target.value)} className={inputCls} />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2.5 rounded-lg bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-xs uppercase tracking-wider"
              >
                {savingProfile ? 'Saving Profile...' : 'Save Personal, Business & Dispatch Info'}
              </button>
            </div>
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
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#D4AF67]">Invoices &amp; Billing</h2>
            {portal?.invoice ? (
              <div className="space-y-3">
                <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-[#F4F4F5]">{portal.invoice.lineItem}</div>
                    <div className="text-xs font-mono text-zinc-400 mt-1">
                      Total Program Fee: ${Number(portal.invoice.amount || 0).toLocaleString()}
                    </div>
                  </div>
                  <span className={`text-xs font-mono px-3 py-1 rounded ${portal.invoice.status === 'PAID' ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]'}`}>
                    {portal.invoice.status}
                  </span>
                </div>
                {Number(portal.invoice.retainerAmount || 0) > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 flex items-center justify-between">
                      <div>
                        <div className="text-zinc-400 font-mono text-[10px]">Initial Retainer</div>
                        <div className="font-semibold text-[#F4F4F5] mt-0.5">
                          ${Number(portal.invoice.retainerAmount).toLocaleString()}
                        </div>
                      </div>
                      <span className={`font-mono px-2 py-0.5 rounded text-[11px] ${portal.invoice.retainerStatus === 'PAID' ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]'}`}>
                        {portal.invoice.retainerStatus || 'PENDING'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 flex items-center justify-between">
                      <div>
                        <div className="text-zinc-400 font-mono text-[10px]">Upon Approval Fee</div>
                        <div className="font-semibold text-[#F4F4F5] mt-0.5">
                          ${Number(portal.invoice.approvalFeeAmount ?? Math.max(0, Number(portal.invoice.amount || 0) - Number(portal.invoice.retainerAmount || 0))).toLocaleString()}
                        </div>
                      </div>
                      <span className={`font-mono px-2 py-0.5 rounded text-[11px] ${portal.invoice.status === 'PAID' ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]'}`}>
                        {portal.invoice.status}
                      </span>
                    </div>
                  </div>
                )}
                {isSelfService && (
                  <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#F4F4F5]">USPS Certified Mail Postage (Optional Agency Dispatch)</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {c.serviceConnections?.letterstream?.stripePaymentStatus === 'PAID'
                          ? `Paid (${c.serviceConnections.letterstream.paidCredits ?? 0} mail credits active)`
                          : 'Let us handle certified printing & USPS mailing via Stripe Checkout, or print free yourself.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={stripePostageBusy}
                      onClick={() => void launchPortalStripePostage()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-[#09090B] font-bold px-3.5 py-2 text-xs"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>{stripePostageBusy ? 'Opening Stripe...' : 'Pay Mailing Postage via Stripe'}</span>
                    </button>
                  </div>
                )}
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
