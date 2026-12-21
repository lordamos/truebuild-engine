import React, { useState } from 'react';
import type { Page } from '../App';
import {
  ArrowLeft,
  Check,
  User,
  Building2,
  CreditCard,
  FileCheck,
  Sparkles,
  ShieldAlert,
  Loader2,
  ChevronRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { DocumentAutoFillPanel } from '../components/DocumentAutoFillPanel';
import type {
  AutoFillArea,
  BusinessProfile,
  ClientDocumentRecord,
  CreditProfile,
  CreditReportPersonalInfo,
  CreditReportSummaryMetrics,
  DebtAccount,
  DocumentAutoFillPayload,
  FieldSourceAttribution,
  NegativeItem,
} from '../types/credit';

const API = '/api';

interface Props {
  navigate: (p: Page) => void;
}

const STEPS = [
  { label: 'Personal Identity', icon: User },
  { label: 'Business Entity (Optional)', icon: Building2 },
  { label: 'Personal Credit Reports', icon: CreditCard },
  { label: 'Finalize & Onboard', icon: FileCheck },
];

export function NewClient({ navigate }: Props) {
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasCompany, setHasCompany] = useState(false);
  const [extractedNegativeItems, setExtractedNegativeItems] = useState<NegativeItem[]>([]);
  const [extractedDebtAccounts, setExtractedDebtAccounts] = useState<DebtAccount[]>([]);
  const [extractedBureauSources, setExtractedBureauSources] = useState<CreditProfile['bureauSources']>(undefined);
  const [extractedPersonalInfo, setExtractedPersonalInfo] = useState<CreditReportPersonalInfo | undefined>(undefined);
  const [extractedSummary, setExtractedSummary] = useState<CreditReportSummaryMetrics | undefined>(undefined);
  const [extractedBusinessProfile, setExtractedBusinessProfile] = useState<BusinessProfile | undefined>(undefined);
  const [extractedFieldSources, setExtractedFieldSources] = useState<Record<string, FieldSourceAttribution>>({});
  const [uploadedDocuments, setUploadedDocuments] = useState<ClientDocumentRecord[]>([]);

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    zip: '',
    companyName: '',
    ein: '',
    monitoringProvider: '',
    monitoringApiKey: '',
    mailjetApiKey: '',
    mailjetSecretKey: '',
    mailjetFromEmail: '',
    letterstreamApiKey: '',
    letterstreamApiSecret: '',
    businessType: '',
    plan: 'A' as 'A' | 'B',
    equifax: '',
    experian: '',
    transunion: '',
    targetScore: '750',
    reportText: '',
    notes: '',
  });

  const set =
    (k: string) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleDocumentAutoFill = (
    extraction: DocumentAutoFillPayload,
    selectedAreas: AutoFillArea[],
    files: ClientDocumentRecord[]
  ) => {
    const areaSet = new Set(selectedAreas);
    const hasGovId =
      files.some((f) => String(f.category || '').toUpperCase() === 'GOVERNMENT_ID') ||
      extraction.category === 'GOVERNMENT_ID';
    const dlDoc = files.find((f) => String(f.category || '').toUpperCase() === 'GOVERNMENT_ID');
    const dlPriorityKeys = ['firstName', 'lastName', 'dateOfBirth', 'address', 'city', 'state', 'zip'] as const;

    setForm((prev) => {
      const next = { ...prev };
      if (areaSet.has('identity')) {
        for (const key of dlPriorityKeys) {
          const val = (extraction.identity as any)[key];
          if (!val) continue;
          const lockedByDl = extractedFieldSources[key]?.category === 'GOVERNMENT_ID';
          if (hasGovId || (!lockedByDl && !(next as any)[key]) || !lockedByDl) {
            (next as any)[key] = val;
          }
        }
        if (extraction.identity.email) next.email = extraction.identity.email;
        if (extraction.identity.phone) next.phone = extraction.identity.phone;
      }
      if (areaSet.has('business')) {
        if (extraction.business.companyName) next.companyName = extraction.business.companyName;
        if (extraction.business.ein) next.ein = extraction.business.ein;
        if (extraction.business.businessType) next.businessType = extraction.business.businessType;
      }
      if (areaSet.has('creditProfile')) {
        const s = extraction.creditProfile.scores;
        if (s?.equifax) next.equifax = String(s.equifax);
        if (s?.experian) next.experian = String(s.experian);
        if (s?.transunion) next.transunion = String(s.transunion);
        if (extraction.creditProfile.reportText) {
          next.reportText = extraction.creditProfile.reportText;
        }
      }
      if (areaSet.has('serviceConnections') && extraction.serviceConnections.monitoringProvider) {
        next.monitoringProvider = extraction.serviceConnections.monitoringProvider;
      }
      return next;
    });

    if (areaSet.has('identity') && hasGovId && dlDoc) {
      const nowIso = new Date().toISOString();
      setExtractedFieldSources((prev) => {
        const nextSources = { ...prev };
        for (const key of dlPriorityKeys) {
          if ((extraction.identity as any)[key]) {
            nextSources[key] = {
              documentId: dlDoc.id,
              fileName: dlDoc.fileName,
              category: 'GOVERNMENT_ID',
              confidence: 98,
              extractedAt: nowIso,
            };
          }
        }
        return nextSources;
      });
    }

    if (areaSet.has('business')) {
      const bp: BusinessProfile = { ...(extractedBusinessProfile || {}) };
      if (extraction.business.formationState) bp.formationState = extraction.business.formationState;
      if (extraction.business.formationYear) bp.formationYear = extraction.business.formationYear;
      if (extraction.business.entityType) bp.entityType = extraction.business.entityType;
      if (extraction.business.einLetterStatus) bp.einLetterStatus = extraction.business.einLetterStatus;
      if (extraction.business.currentNaicsCode) bp.currentNaicsCode = extraction.business.currentNaicsCode;
      if (extraction.business.websiteUrl) bp.websiteUrl = extraction.business.websiteUrl;
      if (extraction.business.businessBankName) bp.businessBankName = extraction.business.businessBankName;
      if (extraction.business.hasDedicatedBusinessBank !== undefined) {
        bp.hasDedicatedBusinessBank = extraction.business.hasDedicatedBusinessBank;
      }
      if (extraction.business.averageMonthlyRevenue) {
        bp.averageMonthlyRevenue = extraction.business.averageMonthlyRevenue;
      }
      if (extraction.business.monthsInBusiness) bp.monthsInBusiness = extraction.business.monthsInBusiness;
      setExtractedBusinessProfile(bp);
      if (extraction.business.companyName || extraction.business.ein || extraction.business.entityType) {
        setHasCompany(true);
      }
    }
    if (areaSet.has('creditProfile')) {
      if (extraction.creditProfile.negativeItems?.length) {
        setExtractedNegativeItems(extraction.creditProfile.negativeItems);
      }
      if (extraction.creditProfile.debtAccounts?.length) {
        setExtractedDebtAccounts(extraction.creditProfile.debtAccounts);
      }
      if (extraction.creditProfile.bureauSources) {
        setExtractedBureauSources((prev) => ({ ...(prev || {}), ...extraction.creditProfile.bureauSources }));
      }
      if (extraction.creditProfile.personalInfoOnReport) {
        setExtractedPersonalInfo(extraction.creditProfile.personalInfoOnReport);
      }
      if (extraction.creditProfile.reportSummary) {
        setExtractedSummary(extraction.creditProfile.reportSummary);
      }
    }
    if (files.length > 0) {
      setUploadedDocuments(files.map((f) => ({ ...f, appliedAreas: selectedAreas })));
    }
  };

  const canNext = () => {
    if (step === 0) return Boolean(form.firstName.trim() && form.lastName.trim() && (form.email.trim() || form.phone.trim()));
    if (step === 1) return (!hasCompany || Boolean(form.companyName.trim())) && Boolean(form.plan);
    return true;
  };

  const submit = async () => {
    setLoading(true);
    setError('');
    try {
      if (hasCompany && form.ein && form.ein.trim() !== '') {
        const cleaned = form.ein.trim().replace(/-/g, '');
        if (!/^\d{9}$/.test(cleaned) || form.ein.toLowerCase().includes('xx')) {
          throw new Error('Federal EIN must be a valid 9-digit EIN (XX-XXXXXXX).');
        }
      }
      const { monitoringProvider, monitoringApiKey, mailjetApiKey, mailjetSecretKey, mailjetFromEmail, letterstreamApiKey, letterstreamApiSecret, ...rest } = form;
      const payload = {
        ...rest,
        hasCompany,
        companyName: hasCompany ? form.companyName : '',
        ein: hasCompany ? form.ein : '',
        businessType: hasCompany ? form.businessType : '',
        businessProfile: hasCompany
          ? {
              ...(extractedBusinessProfile || {}),
              ...(form.state && !extractedBusinessProfile?.formationState ? { formationState: form.state } : {}),
              ...(form.businessType && !extractedBusinessProfile?.entityType ? { entityType: form.businessType as BusinessProfile['entityType'] } : {}),
            }
          : undefined,
        documents: uploadedDocuments,
        ...(Object.keys(extractedFieldSources).length > 0 ? { fieldSources: extractedFieldSources } : {}),
        serviceConnections: {
          monitoring: { provider: monitoringProvider, apiKey: monitoringApiKey },
          mailjet: { apiKey: mailjetApiKey, secretKey: mailjetSecretKey, fromEmail: mailjetFromEmail },
          letterstream: { apiKey: letterstreamApiKey, apiSecret: letterstreamApiSecret },
        },
        creditProfile: {
          currentScores: {
            equifax: form.equifax ? parseInt(form.equifax) : undefined,
            experian: form.experian ? parseInt(form.experian) : undefined,
            transunion: form.transunion ? parseInt(form.transunion) : undefined,
          },
          targetScore: parseInt(form.targetScore) || 750,
          reportText: form.reportText,
          negativeItems: extractedNegativeItems,
          debtAccounts: extractedDebtAccounts,
          ...(extractedBureauSources ? { bureauSources: extractedBureauSources } : {}),
          ...(extractedPersonalInfo || form.dateOfBirth
            ? {
                personalInfoOnReport: {
                  ...(extractedPersonalInfo || {}),
                  ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}),
                },
              }
            : {}),
          ...(extractedSummary ? { reportSummary: extractedSummary } : {}),
        },
      };
      const res = await fetch(`${API}/clients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      navigate({ name: 'client', id: json.data.id });
    } catch (e: any) {
      setError(e.message ?? 'Failed to create client');
    } finally {
      setLoading(false);
    }
  };

  const inputCls =
    'w-full bg-canvas-base border border-white/[0.09] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors';
  const labelCls =
    'block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider';

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 md:px-8 md:py-8">
      <div className="mb-7 pb-5 border-b border-white/[0.08]">
        <button
          onClick={() => navigate({ name: 'dashboard' })}
          className="inline-flex items-center gap-1.5 text-lux-secondary hover:text-white text-xs font-medium mb-4 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#D4AF6A]" />
          <span>Back to Operations Dashboard</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono uppercase tracking-[0.16em] text-[#D4AF6A]">
          <span>Intake Protocol</span>
          <span className="text-slate-600">/</span>
          <span className="text-slate-300">FCRA § 609 Docket</span>
        </div>
        <h1 className="font-display text-3xl md:text-4xl text-lux-primary mt-1">
          Guarantor Intake Engine
        </h1>
        <p className="text-lux-secondary text-xs mt-1">
          Register a new commercial guarantor profile into the tri-merge audit and dispute pipeline.
        </p>
      </div>

      {/* Document Upload & Auto-Fill Engine */}
      <div className="mb-6">
        <DocumentAutoFillPanel
          mode="onboarding"
          onApplyExtraction={handleDocumentAutoFill}
        />
      </div>

      {/* Architectural Stepper */}
      <div className="p-4 rounded-xl mb-6 bg-surface-subtle border border-white/[0.08]">
        <div className="flex items-center justify-between">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const isCompleted = i < step;
            const isCurrent = i === step;
            return (
              <React.Fragment key={s.label}>
                <div className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-[#D4AF6A] text-[#08090C]'
                        : isCompleted
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/35'
                        : 'bg-canvas-base border border-white/[0.08] text-slate-500'
                    }`}
                  >
                    {isCompleted ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                  </div>
                  <div className="hidden sm:block text-left">
                    <div className="text-[9px] font-mono uppercase tracking-wider text-lux-tertiary">
                      Stage 0{i + 1}
                    </div>
                    <div
                      className={`text-xs font-semibold ${
                        isCurrent ? 'text-[#E4C484]' : 'text-slate-400'
                      }`}
                    >
                      {s.label}
                    </div>
                  </div>
                </div>
                {i < STEPS.length - 1 && (
                  <div
                    className={`flex-1 h-[1px] mx-3 ${
                      i < step ? 'bg-[#D4AF6A]/60' : 'bg-white/[0.08]'
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Step Container */}
      <div className="rounded-xl p-6 md:p-8 space-y-6 bg-surface-subtle border border-white/[0.08] shadow-lux-md">
        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.18 }}
            className="space-y-5"
          >
            {step === 0 && (
              <>
                <div className="border-b border-white/[0.07] pb-3.5">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                    Stage 01
                  </span>
                  <h2 className="text-base font-semibold text-white mt-0.5">
                    Personal Identity &amp; Guarantor Record
                  </h2>
                  <p className="text-lux-secondary text-xs mt-0.5">
                    Mandatory identity fields for FCRA § 609 certified dispute dispatch.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className={labelCls}>Legal First Name *</label>
                    <input
                      className={inputCls}
                      placeholder="John"
                      value={form.firstName}
                      onChange={set('firstName')}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Legal Last Name *</label>
                    <input
                      className={inputCls}
                      placeholder="Smith"
                      value={form.lastName}
                      onChange={set('lastName')}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Date of Birth (from ID)</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={form.dateOfBirth}
                      onChange={set('dateOfBirth')}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Direct Email Address *</label>
                    <input
                      type="email"
                      className={inputCls}
                      placeholder="john@domain.com"
                      value={form.email}
                      onChange={set('email')}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Guarantor Phone *</label>
                    <input
                      className={inputCls}
                      placeholder="(321) 555-0100"
                      value={form.phone}
                      onChange={set('phone')}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Residential Street Address</label>
                  <input
                    className={inputCls}
                    placeholder="123 Ocean Palm Drive"
                    value={form.address}
                    onChange={set('address')}
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>City</label>
                    <input
                      className={inputCls}
                      placeholder="Palm Bay"
                      value={form.city}
                      onChange={set('city')}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>State</label>
                    <input
                      className={inputCls}
                      placeholder="FL"
                      value={form.state}
                      onChange={set('state')}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>ZIP Code</label>
                    <input
                      className={inputCls}
                      placeholder="32905"
                      value={form.zip}
                      onChange={set('zip')}
                    />
                  </div>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <div className="border-b border-white/[0.07] pb-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                      Stage 02 · Separated from Personal Credit
                    </span>
                    <h2 className="text-base font-semibold text-white mt-0.5">
                      Business Entity &amp; Plan (Optional for Personal-Only Files)
                    </h2>
                    <p className="text-lux-secondary text-xs mt-0.5">
                      Keep business entity details cleanly separated from personal credit. Skip company fields if onboarding a personal credit client only.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-white bg-canvas-base border border-white/[0.12] rounded-lg px-3 py-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hasCompany}
                      onChange={(e) => setHasCompany(e.target.checked)}
                      className="rounded border-white/25 bg-surface-elevated accent-[#D4AF6A]"
                    />
                    <span>Include Business Entity / LLC</span>
                  </label>
                </div>

                {hasCompany ? (
                  <>
                    <div>
                      <label className={labelCls}>Commercial Entity Name *</label>
                      <input
                        className={inputCls}
                        placeholder="Apex Ventures LLC"
                        value={form.companyName}
                        onChange={set('companyName')}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Client Federal EIN (entered by client)</label>
                        <input
                          className={inputCls}
                          placeholder="XX-XXXXXXX"
                          value={form.ein}
                          onChange={set('ein')}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Entity Structure</label>
                        <select
                          className={inputCls}
                          value={form.businessType}
                          onChange={set('businessType')}
                        >
                          <option value="">Select Structure</option>
                          <option value="LLC">Limited Liability Company (LLC)</option>
                          <option value="C-Corp">C-Corporation</option>
                          <option value="S-Corp">S-Corporation</option>
                          <option value="Sole Proprietor">Sole Proprietorship</option>
                        </select>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl p-4 border border-sky-500/25 bg-sky-500/5 text-xs text-sky-200">
                    Personal Credit Mode active — Business Entity &amp; Corporate Credit fields are kept separate and optional. Toggle &ldquo;Include Business Entity / LLC&rdquo; above anytime to track business funding readiness.
                  </div>
                )}

                <div className="rounded-xl p-4 space-y-3 border border-white/[0.08] bg-canvas-base">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Optional Report Monitoring &amp; Dispatch Connections</h3>
                  <p className="text-xs text-lux-secondary">
                    <strong className="text-emerald-300">No SmartCredit required:</strong> upload all 3 individual bureau credit reports (Equifax, Experian, TransUnion) directly via the upload box above. If the client prefers automated monitoring or mail dispatch, connect their own accounts below:
                  </p>
                  <p className="text-xs text-lux-secondary">
                    Optional monitoring signup:{' '}
                    <a className="text-[#D4AF6A] underline" href="https://www.smartcredit.com/join/?pid=81764" target="_blank" rel="noreferrer">SmartCredit</a>
                    {' '}or IdentityIQ directly.
                  </p>
                  <p className="text-[11px] text-lux-tertiary">
                    Affiliate disclosure: the SmartCredit link above is an affiliate link; no paid monitoring subscription is required when uploading your 3 bureau reports directly.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div><label className={labelCls}>Monitoring Provider (client account)</label>
                      <input className={inputCls} placeholder="SmartCredit / IdentityIQ" value={form.monitoringProvider} onChange={set('monitoringProvider')} /></div>
                    <div><label className={labelCls}>Monitoring API Key (optional)</label>
                      <input type="password" className={inputCls} value={form.monitoringApiKey} onChange={set('monitoringApiKey')} /></div>
                    <div><label className={labelCls}>Client Mailjet API Key</label>
                      <input type="password" className={inputCls} value={form.mailjetApiKey} onChange={set('mailjetApiKey')} /></div>
                    <div><label className={labelCls}>Client Mailjet Secret Key</label>
                      <input type="password" className={inputCls} value={form.mailjetSecretKey} onChange={set('mailjetSecretKey')} /></div>
                    <div><label className={labelCls}>Client Mailjet From Email</label>
                      <input type="email" className={inputCls} value={form.mailjetFromEmail} onChange={set('mailjetFromEmail')} /></div>
                    <div><label className={labelCls}>Client LetterStream API Key</label>
                      <input type="password" className={inputCls} value={form.letterstreamApiKey} onChange={set('letterstreamApiKey')} /></div>
                    <div><label className={labelCls}>Client LetterStream API Secret</label>
                      <input type="password" className={inputCls} value={form.letterstreamApiSecret} onChange={set('letterstreamApiSecret')} /></div>
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Engagement Plan Tier *</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, plan: 'A' }))}
                      className={`p-5 rounded-xl text-left border transition-colors ${
                        form.plan === 'A'
                          ? 'border-[#D4AF6A] bg-[#D4AF6A]/10'
                          : 'border-white/[0.08] bg-canvas-base hover:border-white/[0.2]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-sm text-white">
                          Tier A: Standard Retainer
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#D4AF6A]/15 text-[#E4C484] border border-[#D4AF6A]/35">
                          $1,250 Total
                        </span>
                      </div>
                      <div className="text-xs text-slate-300 mt-2">
                        $250 Initial Retainer + $1,000 on First Facility Approval
                      </div>
                      <div className="text-[11px] text-lux-tertiary mt-1">
                        Recommended for expedited 30-day bureaus
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, plan: 'B' }))}
                      className={`p-5 rounded-xl text-left border transition-colors ${
                        form.plan === 'B'
                          ? 'border-emerald-400 bg-emerald-500/10'
                          : 'border-white/[0.08] bg-canvas-base hover:border-white/[0.2]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-sm text-white">
                          Tier B: Deferred Success
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                          $1,500 Total
                        </span>
                      </div>
                      <div className="text-xs text-slate-300 mt-2">
                        $0 Upfront Retainer + $1,500 100% Deferred on Approval
                      </div>
                      <div className="text-[11px] text-lux-tertiary mt-1">
                        Performance-contingent acceleration
                      </div>
                    </button>
                  </div>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="border-b border-white/[0.07] pb-3.5">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                    Stage 03
                  </span>
                  <h2 className="text-base font-semibold text-white mt-0.5">
                    Tri-Merge Bureau Audit Input
                  </h2>
                  <p className="text-lux-secondary text-xs mt-0.5">
                    Input starting bureau scores and raw report dump for automated parsing.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-canvas-base border border-white/[0.07]">
                    <label className={labelCls}>Equifax (EFX)</label>
                    <input
                      type="number"
                      className={inputCls}
                      placeholder="640"
                      value={form.equifax}
                      onChange={set('equifax')}
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-canvas-base border border-white/[0.07]">
                    <label className={labelCls}>Experian (EXP)</label>
                    <input
                      type="number"
                      className={inputCls}
                      placeholder="655"
                      value={form.experian}
                      onChange={set('experian')}
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-canvas-base border border-white/[0.07]">
                    <label className={labelCls}>TransUnion (TU)</label>
                    <input
                      type="number"
                      className={inputCls}
                      placeholder="635"
                      value={form.transunion}
                      onChange={set('transunion')}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>
                    Raw Tri-Merge Report Text (IdentityIQ / SmartCredit / Experian dump)
                  </label>
                  <textarea
                    rows={5}
                    className={`${inputCls} font-mono text-[11px]`}
                    placeholder="Paste entire text dump from credit monitoring report here. Automated parser extracts collections, charge-offs, late marks, and inquiries."
                    value={form.reportText}
                    onChange={set('reportText')}
                  />
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="border-b border-white/[0.07] pb-3.5">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-[#D4AF6A]">
                    Stage 04
                  </span>
                  <h2 className="text-base font-semibold text-white mt-0.5">
                    Executive Underwriting Brief
                  </h2>
                  <p className="text-lux-secondary text-xs mt-0.5">
                    Verify guarantor identity parameters prior to creating the client dossier.
                  </p>
                </div>

                <div className="p-5 rounded-xl bg-canvas-base border border-[#D4AF6A]/35 space-y-3 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-lux-secondary">Guarantor Principal:</span>
                    <span className="font-semibold text-white">
                      {form.firstName} {form.lastName}
                      {form.dateOfBirth ? ` · DOB ${form.dateOfBirth}` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-lux-secondary">Corporate Entity:</span>
                    <span className="font-semibold text-[#E4C484]">
                      {form.companyName || 'Private Asset File'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-lux-secondary">Verified Email:</span>
                    <span className="font-mono text-white">{form.email}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-lux-secondary">Underwriting Agreement:</span>
                    <span className="font-semibold text-[#E4C484]">
                      Tier {form.plan} (
                      {form.plan === 'A'
                        ? '$1,250 Retainer Accord'
                        : '$1,500 Performance Accord'}
                      )
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-lux-secondary">Bureau Baseline:</span>
                    <span className="font-mono text-emerald-400 tabular-nums">
                      EQ: {form.equifax || 'Pending'} · EX: {form.experian || 'Pending'} · TU:{' '}
                      {form.transunion || 'Pending'}
                    </span>
                  </div>
                </div>
              </>
            )}
          </motion.div>
        </AnimatePresence>

        {error && (
          <div className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => setStep((s) => s - 1)}
              className="px-4 py-2 rounded-lg bg-canvas-base border border-white/[0.1] text-slate-300 hover:text-white text-xs font-medium transition-colors"
            >
              Previous Stage
            </button>
          ) : (
            <div />
          )}

          {step < STEPS.length - 1 ? (
            <button
              type="button"
              disabled={!canNext()}
              onClick={() => setStep((s) => s + 1)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C] text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <span>Continue Stage</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={loading}
              onClick={submit}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#08090C] text-xs font-bold transition-colors disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>Commit &amp; Launch File</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
