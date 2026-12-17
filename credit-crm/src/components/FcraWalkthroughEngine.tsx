import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Scale,
  ShieldAlert,
  FileText,
  Clock,
  Archive,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  Mail,
  Building,
  Gavel,
  RefreshCw,
  Plus,
  Send,
  Calendar,
  Check,
  Info,
  Sparkles,
  Truck,
  Barcode,
  Sliders,
  ShieldCheck
} from 'lucide-react';
import {
  DISPUTE_ANGLE_META,
  type Client,
  type DisputeChannel,
  type DisputeType,
  type FcraWalkthroughSession,
  type CrossBureauAccountAudit,
  type FcraEvidenceFile,
  type BureauInvestigationDeadline
} from '../../shared/types/credit.js';
import { DISPUTE_CHANNEL_LABELS } from '../../shared/disputeTimers.js';
import { TacticPlaybookChecklist } from './TacticPlaybookChecklist';
import { DisputeRoundQueuePanel } from './DisputeRoundQueuePanel';
import { DisputeLifecycleTimeline } from './DisputeLifecycleTimeline';
import { ThreeBureauComparator } from './ThreeBureauComparator';
import { negativeItemsToBureauRows } from '../../shared/threeBureauComparator.js';
import { inferApprovalStatus } from '../../shared/disputeLifecycle.js';

const API = '/api';

interface Props {
  client: Client;
  onUpdate: (updatedClient: Client) => void;
}

export function FcraWalkthroughEngine({ client, onUpdate }: Props) {
  const [session, setSession] = useState<FcraWalkthroughSession | null>(client.fcraSession || null);
  const [loading, setLoading] = useState(false);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3 | 4 | 5>(session?.currentStep || 1);
  const [selectedBureau, setSelectedBureau] = useState<'Equifax' | 'Experian' | 'TransUnion'>('Experian');
  const [selectedAccountIdx, setSelectedAccountIdx] = useState<number>(0);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Step 2 Customizer & LetterStream state
  const [customTone, setCustomTone] = useState<
    'FORENSIC_AUDITOR' | 'ASSERTIVE_CONSUMER' | 'PROCEDURAL_COMPLIANCE' | 'COMMERCIAL_IMPAIRMENT'
  >('FORENSIC_AUDITOR');
  const [personalContext, setPersonalContext] = useState<string>('');
  const [selectedAngle, setSelectedAngle] = useState<DisputeType>('FCRA_FORMAL_DISPUTE');
  const [selectedChannel, setSelectedChannel] = useState<DisputeChannel>('USPS_CERTIFIED');
  const [checkedTacticSteps, setCheckedTacticSteps] = useState<Record<string, boolean>>(
    client.fcraSession?.checkedTacticSteps || {}
  );
  const toggleTacticStep = async (angle: DisputeType, stepText: string) => {
    const key = `${angle}::${stepText}`;
    const nextState = { ...checkedTacticSteps, [key]: !checkedTacticSteps[key] };
    setCheckedTacticSteps(nextState);
    try {
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/tactics`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkedTacticSteps: nextState }),
      });
      const json = await res.json();
      if (json.success && json.data?.session) {
        setSession(json.data.session);
        if (json.data.client) onUpdate(json.data.client);
      }
    } catch (e) {
      console.error('Failed to persist tactic checklist', e);
    }
  };
  const [regeneratingLetters, setRegeneratingLetters] = useState(false);
  const [dispatchingLetterStream, setDispatchingLetterStream] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<{
    success: boolean;
    message: string;
    trackingNumbers?: string[];
  } | null>(null);

  // Step 3 Delivery Date state
  const [inputDeliveryDate, setInputDeliveryDate] = useState<string>('');
  const [inputTrackingNum, setInputTrackingNum] = useState<string>('');
  const [extended45DayWindow, setExtended45DayWindow] = useState<boolean>(false);
  const [inputResponseDate, setInputResponseDate] = useState<string>('');
  const [savingDeadline, setSavingDeadline] = useState(false);

  // Step 4 Evidence Form state
  const [showAddEvidence, setShowAddEvidence] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState<FcraEvidenceFile['type']>('CERTIFIED_MAIL_RECEIPT');
  const [evTracking, setEvTracking] = useState('');
  const [evNotes, setEvNotes] = useState('');

  // Step 5 Drafts state
  const [generatingCfpb, setGeneratingCfpb] = useState(false);
  const [generatingSuit, setGeneratingSuit] = useState(false);
  const [cfpbDraft, setCfpbDraft] = useState<string>(session?.cfpbComplaintDraft || '');
  const [intentToSueDraft, setIntentToSueDraft] = useState<string>(session?.intentToSueDraft || '');
  const [escalationTab, setEscalationTab] = useState<'CFPB' | 'INTENT_TO_SUE' | 'SMALL_CLAIMS'>('CFPB');

  // Load session from backend
  const fetchSession = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/clients/${client.id}/fcra-session`);
      const json = await res.json();
      if (json.success && json.data.session) {
        setSession(json.data.session);
        setActiveStep(json.data.session.currentStep);
        if (json.data.session.cfpbComplaintDraft) setCfpbDraft(json.data.session.cfpbComplaintDraft);
        if (json.data.session.intentToSueDraft) setIntentToSueDraft(json.data.session.intentToSueDraft);
        if (json.data.session.checkedTacticSteps) setCheckedTacticSteps(json.data.session.checkedTacticSteps);
      }
    } catch (e) {
      console.error('Failed to load FCRA session', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!session) {
      fetchSession();
    }
  }, [client.id]);

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 2500);
  };

  const handleRegenerateLetters = async () => {
    setRegeneratingLetters(true);
    setDispatchResult(null);
    try {
      const res = await fetch(`${API}/clients/${client.id}/generate-custom-disputes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tone: customTone,
          personalContext: personalContext.trim() || undefined,
          targetBureaus: ['Equifax', 'Experian', 'TransUnion'],
          angleType: selectedAngle,
          channel: selectedChannel
        })
      });
      const json = await res.json();
      if (json.success && json.data.client) {
        onUpdate(json.data.client);
        if (json.data.client.fcraSession) {
          setSession(json.data.client.fcraSession);
        }
        setDispatchResult({
          success: true,
          message: `Generated ${json.data.generatedCount} 100% customized dispute letters under the ${customTone.replace(/_/g, ' ')} persona with unique e-OSCAR OCR evasion hashes.`
        });
      } else {
        setDispatchResult({
          success: false,
          message: json.error || 'Failed to generate customized letters.'
        });
      }
    } catch (e: any) {
      console.error(e);
      setDispatchResult({
        success: false,
        message: e.message || 'Network error while generating customized letters.'
      });
    } finally {
      setRegeneratingLetters(false);
    }
  };

  const handleApproveAllDisputes = async () => {
    setDispatchingLetterStream(true);
    setDispatchResult(null);
    try {
      const res = await fetch(`${API}/clients/${client.id}/disputes/approve-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (json.success && json.data?.client) {
        onUpdate(json.data.client);
        setDispatchResult({
          success: true,
          message: `Administrator approved ${json.data.approvedCount} pending dispute letter(s) for dispatch.`,
        });
      } else {
        setDispatchResult({
          success: false,
          message: json.error || 'Administrator approval failed.',
        });
      }
    } catch (e: any) {
      setDispatchResult({
        success: false,
        message: e?.message || 'Unable to approve dispute drafts.',
      });
    } finally {
      setDispatchingLetterStream(false);
    }
  };

  const handleDispatchLetterStream = async (targetLetterId: string | 'ALL') => {
    setDispatchingLetterStream(true);
    setDispatchResult(null);
    try {
      const res = await fetch(`${API}/clients/${client.id}/letterstream/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letterId: targetLetterId,
          deliveryType: 'CERTIFIED_ERR'
        })
      });
      const json = await res.json();
      if (json.success && json.data.client) {
        onUpdate(json.data.client);
        if (json.data.client.fcraSession) {
          setSession(json.data.client.fcraSession);
        }
        const trackings = json.data.results
          ?.filter((r: any) => r.trackingNumber)
          .map((r: any) => `${r.bureau}: ${r.trackingNumber}`);

        setDispatchResult({
          success: true,
          message: `Dispatched ${json.data.dispatched} letter(s) via LetterStream USPS Certified Mail (ERR). Registered in Step 4 Evidence Vault & activated Step 3 30-day statutory clock!`,
          trackingNumbers: trackings
        });
      } else {
        setDispatchResult({
          success: false,
          message: json.error || 'LetterStream dispatch encountered an error.'
        });
      }
    } catch (e: any) {
      console.error(e);
      setDispatchResult({
        success: false,
        message: e.message || 'Network communication error with LetterStream API.'
      });
    } finally {
      setDispatchingLetterStream(false);
    }
  };

  const handleStepChange = async (step: 1 | 2 | 3 | 4 | 5) => {
    setActiveStep(step);
    try {
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/step`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step })
      });
      const json = await res.json();
      if (json.success) {
        setSession(json.data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSaveDeadline = async (bureau: 'Equifax' | 'Experian' | 'TransUnion') => {
    setSavingDeadline(true);
    try {
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/deadline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bureau,
          deliveredDate: inputDeliveryDate || undefined,
          trackingNumber: inputTrackingNum || undefined,
          extended45DayWindow,
          responseReceivedDate: inputResponseDate || undefined,
          angleType: selectedAngle,
          channel: selectedChannel,
          status: 'UNDER_INVESTIGATION',
          outcomeNotes: `USPS Delivery Recorded on ${inputDeliveryDate || new Date().toISOString().split('T')[0]} (${extended45DayWindow ? '45d extended' : '30d standard'})`
        })
      });
      const json = await res.json();
      if (json.success) {
        setSession(json.data);
        setInputDeliveryDate('');
        setInputTrackingNum('');
        setInputResponseDate('');
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleUpdateStatus = async (
    bureau: 'Equifax' | 'Experian' | 'TransUnion',
    status: BureauInvestigationDeadline['status'],
    notes?: string
  ) => {
    try {
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/deadline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bureau, status, outcomeNotes: notes })
      });
      const json = await res.json();
      if (json.success) setSession(json.data);
    } catch (e) {
      console.error(e);
    }
  };

  const handleAddEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle) return;
    try {
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: evTitle,
          type: evType,
          bureau: selectedBureau,
          trackingNumber: evTracking || undefined,
          fileNotes: evNotes || undefined,
          verified: true
        })
      });
      const json = await res.json();
      if (json.success) {
        setSession(json.data);
        setShowAddEvidence(false);
        setEvTitle('');
        setEvTracking('');
        setEvNotes('');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleGenerateCfpb = async () => {
    setGeneratingCfpb(true);
    try {
      const deadline = session?.investigationDeadlines.find(d => d.bureau === selectedBureau);
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/generate-cfpb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bureau: selectedBureau,
          trackingNumber: deadline?.trackingNumber || 'USPS-TRACKING-REQUIRED',
          deliveryDate: deadline?.deliveredDate || 'Confirmed 30+ Days Ago'
        })
      });
      const json = await res.json();
      if (json.success) {
        setCfpbDraft(json.data.draft);
        setSession(json.data.session);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setGeneratingCfpb(false);
    }
  };

  const handleGenerateIntentToSue = async () => {
    setGeneratingSuit(true);
    try {
      const deadline = session?.investigationDeadlines.find(d => d.bureau === selectedBureau);
      const res = await fetch(`${API}/clients/${client.id}/fcra-session/generate-intent-to-sue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bureau: selectedBureau,
          trackingNumber: deadline?.trackingNumber || 'USPS-TRACKING-CONFIRMED',
          deliveryDate: deadline?.deliveredDate || '30+ Days Expired'
        })
      });
      const json = await res.json();
      if (json.success) {
        setIntentToSueDraft(json.data.draft);
        setSession(json.data.session);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setGeneratingSuit(false);
    }
  };

  const discrepancies = session?.discrepanciesAudited || [];
  const currentAudit = discrepancies[selectedAccountIdx] || null;

  // Compute days left on 30-day clock for a bureau
  const getDaysRemaining = (deadlineDateStr?: string) => {
    if (!deadlineDateStr) return null;
    const target = new Date(deadlineDateStr).getTime();
    const now = Date.now();
    const diff = Math.ceil((target - now) / (1000 * 60 * 60 * 24));
    return diff;
  };

  return (
    <div className="space-y-8">
      {/* ── Top Executive Hero Banner ─────────────────────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-2xl bg-surface-subtle/80 backdrop-blur-lux border border-border-hairline p-6 md:p-8 shadow-lux-md"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/[0.04] to-transparent" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-semibold uppercase tracking-widest text-lux-gold">
                Federal Statutory Framework
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-lux-gold/10 text-lux-gold border border-border-gold">
                15 U.S.C. § 1681 Jurisprudence
              </span>
            </div>
            <h2 className="mt-2 text-2xl font-bold text-lux-primary tracking-tight">
              FCRA 5-Step Deletion & Compensation Engine
            </h2>
            <p className="mt-1 text-sm text-lux-secondary max-w-3xl">
              Leverage federal reinvestigation mandates, the Maximum Possible Accuracy standard, and strict evidentiary burdens to eliminate unverified derogatory accounts.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={fetchSession}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-700 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync Session
            </button>
          </div>
        </div>

        {/* ── Foundational Doctrine Cards ─────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6 pt-6 border-t border-border-hairline">
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-4">
            <div className="flex items-center gap-2 text-lux-gold text-xs font-bold uppercase tracking-wider">
              <Building className="w-4 h-4" />
              Private For-Profit Entities, Not Government Bodies
            </div>
            <p className="text-xs text-slate-300 mt-2 leading-relaxed">
              Equifax, Experian, and TransUnion are publicly traded, for-profit data corporations subject to strict federal oversight. They hold zero judicial or law enforcement authority. They are strictly regulated by the FTC, CFPB, and federal courts.
            </p>
          </div>

          <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
            <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider">
              <Scale className="w-4 h-4" />
              Debt Placement vs. Debt Ownership Doctrine
            </div>
            <p className="text-xs text-amber-200/90 mt-2 leading-relaxed">
              Disputes do <strong>not</strong> depend on whether you originally owed the debt. Bureaus and furnishers must prove strict procedural accuracy, chain-of-title, and timeliness (7-year limit). If unverified or contradictory, federal law commands mandatory deletion.
            </p>
          </div>
        </div>

        {/* ── 5-Step Progress Stepper ──────────────────────────────────── */}
        <div className="mt-8 pt-6 border-t border-border-hairline">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-3 font-semibold uppercase tracking-wider">
            <span>5-Step Procedural Roadmap</span>
            <span className="text-lux-gold">
              Step {activeStep} of 5 · {session?.completedSteps.length || 1} Completed
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            {[
              { num: 1, label: '1. Identify Errors', desc: '15-Field Tri-Bureau Matrix' },
              { num: 2, label: '2. Document Dispute', desc: 'Anti-Template & Statutes' },
              { num: 3, label: '3. 30-Day Clock', desc: 'Reinvestigation Window' },
              { num: 4, label: '4. Evidence File', desc: '4-Pillar Paper Trail' },
              { num: 5, label: '5. Escalate Claims', desc: 'CFPB & Intent to Sue' }
            ].map(step => {
              const isCurrent = activeStep === step.num;
              const isComplete = session?.completedSteps.includes(step.num);
              return (
                <button
                  key={step.num}
                  onClick={() => handleStepChange(step.num as any)}
                  className={`text-left p-3 rounded-xl border transition-all duration-200 ${
                    isCurrent
                      ? 'border-border-gold bg-lux-gold/10 shadow-glow-gold'
                      : isComplete
                      ? 'border-emerald-500/30 bg-emerald-950/20 hover:border-emerald-500/50'
                      : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-bold ${
                        isCurrent ? 'text-lux-gold' : isComplete ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {step.label}
                    </span>
                    {isComplete ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1 truncate">{step.desc}</p>
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>

      {/* ── Key Statutory Authority Bar ─────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            statute: '15 U.S.C. § 1681i',
            section: 'FCRA § 611',
            title: 'Reinvestigation Mandate',
            summary: 'Mandatory 30-day investigation. CFPB prohibits superficial automated e-OSCAR dismissals.'
          },
          {
            statute: '15 U.S.C. § 1681e(b)',
            section: 'FCRA § 607(b)',
            title: 'Maximum Possible Accuracy',
            summary: 'Cross-bureau discrepancies prove reasonable procedures were not maintained.'
          },
          {
            statute: '15 U.S.C. § 1681n',
            section: 'FCRA § 616',
            title: 'Willful Non-Compliance',
            summary: 'Statutory damages of $100 to $1,000 per violation, plus punitive damages & attorney fees.'
          },
          {
            statute: '15 U.S.C. § 1681o',
            section: 'FCRA § 617',
            title: 'Negligent Non-Compliance',
            summary: 'Civil recovery for actual damages incurred (higher interest rates, loan denials).'
          }
        ].map((s, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-slate-800 bg-surface-subtle/60 p-4 hover:border-slate-700 transition-colors"
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-lux-gold">
              <span>{s.statute}</span>
              <span className="text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded">{s.section}</span>
            </div>
            <h4 className="text-xs font-semibold text-white mt-1.5">{s.title}</h4>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{s.summary}</p>
          </div>
        ))}
      </div>

      {/* ── STEP 1: Identify Report Errors (15-Field Matrix) ────────── */}
      {activeStep === 1 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-surface-subtle/80 border border-border-hairline">
            <div>
              <span className="text-xs font-bold text-lux-gold uppercase tracking-wider">
                Step 1 · Line-by-Line Cross-Bureau Comparison
              </span>
              <h3 className="text-lg font-bold text-white mt-1">
                Cross-Bureau Discrepancy Matrix (15 Metro 2 Fields)
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                When reporting details disagree across Equifax, Experian, or TransUnion, the information directly violates <strong>15 U.S.C. § 1681e(b)</strong>.
              </p>
            </div>

            {/* Account Selector */}
            {discrepancies.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Tradeline:</span>
                <select
                  value={selectedAccountIdx}
                  onChange={e => setSelectedAccountIdx(Number(e.target.value))}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none focus:border-lux-gold"
                >
                  {discrepancies.map((d, i) => (
                    <option key={d.id} value={i}>
                      {d.creditor} ({d.accountNumberMasked}) {d.hasDiscrepancy ? '⚠️ [CONFLICT]' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {currentAudit ? (
            <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 overflow-hidden shadow-lux-md">
              <div className="p-4 bg-slate-950/70 border-b border-border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <span>{currentAudit.creditor}</span>
                    <span className="text-xs font-mono text-lux-gold">({currentAudit.accountNumberMasked})</span>
                    <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded">
                      {currentAudit.accountType}
                    </span>
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Evaluated across all nationwide consumer reporting agencies for metric synchronicity.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {currentAudit.hasDiscrepancy ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Section 607(b) Accuracy Violation Proven
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Metrics Match
                    </span>
                  )}
                </div>
              </div>

              {/* 15-Field Comparison Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/90 text-slate-400 uppercase text-[10px] tracking-wider border-b border-border-hairline">
                    <tr>
                      <th className="py-3 px-4">Reporting Field</th>
                      <th className="py-3 px-4">Equifax</th>
                      <th className="py-3 px-4">Experian</th>
                      <th className="py-3 px-4">TransUnion</th>
                      <th className="py-3 px-4">Statutory Discrepancy Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-hairline text-slate-300">
                    {currentAudit.fields.map((f, idx) => (
                      <tr
                        key={idx}
                        className={`hover:bg-slate-800/30 transition-colors ${
                          f.isDiscrepancy ? 'bg-amber-500/[0.03]' : ''
                        }`}
                      >
                        <td className="py-3 px-4 font-medium text-white flex items-center gap-2">
                          {f.isDiscrepancy && (
                            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                          )}
                          {f.fieldName}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300">{f.equifaxValue || '-'}</td>
                        <td className="py-3 px-4 font-mono text-slate-300">{f.experianValue || '-'}</td>
                        <td className="py-3 px-4 font-mono text-slate-300">{f.transunionValue || '-'}</td>
                        <td className="py-3 px-4">
                          {f.isDiscrepancy ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                                ⚠️ Fatal Contradiction (§ 1681e(b))
                              </span>
                              {f.legalViolationNote && (
                                <p className="text-[10px] text-slate-400 italic">{f.legalViolationNote}</p>
                              )}
                            </div>
                          ) : (
                            <span className="text-[10px] text-emerald-400 font-medium">Consistent</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-4 bg-slate-950/80 border-t border-border-hairline flex items-center justify-between">
                <span className="text-xs text-slate-400">
                  {currentAudit.fields.filter(f => f.isDiscrepancy).length} cross-bureau discrepancies identified on this tradeline.
                </span>
                <button
                  onClick={() => handleStepChange(2)}
                  className="inline-flex items-center gap-2 rounded-xl border border-border-gold bg-lux-gold/10 px-4 py-2 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base transition-colors"
                >
                  Proceed to Step 2: Draft Documented Dispute
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center rounded-2xl border border-dashed border-slate-800 bg-slate-950/40">
              <p className="text-sm text-slate-400">
                No negative items found on this client profile. Import or paste a credit report to run the 15-field comparison.
              </p>
            </div>
          )}

          <ThreeBureauComparator
            tradelines={negativeItemsToBureauRows(
              client.creditProfile?.negativeItems ?? [],
              discrepancies
            )}
            documents={client.documents || []}
            onSelectDiscrepancy={({ furnisherName, discrepancy }) => {
              const summary = discrepancy.values
                .map((v) => `${v.bureau.toUpperCase()}=${v.formatted}`)
                .join(' vs. ');
              setSelectedAngle('FCRA_FORMAL_DISPUTE');
              setSelectedChannel('USPS_CERTIFIED');
              setPersonalContext(
                `Cross-bureau discrepancy on ${furnisherName} (${discrepancy.label}: ${summary}) violating 15 U.S.C. § 1681e(b).`
              );
              handleStepChange(2);
            }}
          />
        </motion.div>
      )}

      {/* ── STEP 2: Submit a Documented Dispute (Anti-Template & Statutes) */}
      {activeStep === 2 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Warning banner: e-OSCAR OCR Defense */}
          <div className="rounded-2xl border border-red-500/30 bg-red-950/20 p-5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0 text-red-400">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-red-300">
                  CRITICAL: Avoid Templates and AI Generators (e-OSCAR OCR Defense)
                </h4>
                <p className="text-xs text-red-200/80 mt-1 leading-relaxed">
                  Credit reporting agencies use automated optical character recognition (OCR) and computer scanners to detect form templates, standardized internet dispute letters, and raw ChatGPT outputs. When detected, they trigger automated "frivolous" dismissals under 15 U.S.C. § 1681i(a)(3).
                  <br />
                  <strong>Our Engine:</strong> Generates 100% personalized, consumer-voice disputes citing specific cross-bureau metric contradictions that mandate human verification.
                </p>
              </div>
            </div>
          </div>

          {/* Linguistic Customization & Tone Synthesizer Card */}
          <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 shadow-lux-md space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-lux-gold animate-pulse" />
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-lux-gold" />
                    Linguistic Customization & Anti-OCR Voice Synthesizer
                  </h4>
                </div>
                <p className="text-xs text-slate-400">
                  Select an authentic legal persona and inject client-specific financial impairment details to permanently bypass e-OSCAR keyword matching.
                </p>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1.5 w-fit">
                <ShieldCheck className="w-3 h-3" />
                Anti-e-OSCAR Active
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              {/* Persona Tone Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-300">
                  Dispute Persona & Drafting Voice
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { id: 'FORENSIC_AUDITOR', name: 'Forensic Auditor', desc: 'Strict statutory cross-exam & CFR analysis' },
                    { id: 'ASSERTIVE_CONSUMER', name: 'Assertive Consumer', desc: 'Direct consumer narrative & mandate' },
                    { id: 'PROCEDURAL_COMPLIANCE', name: 'Procedural Compliance', desc: '15-field metric contradiction focus' },
                    { id: 'COMMERCIAL_IMPAIRMENT', name: 'Commercial Impairment', desc: 'Business loan denial & damages clause' }
                  ].map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCustomTone(t.id as any)}
                      className={`text-left p-3 rounded-xl border text-xs transition-all ${
                        customTone === t.id
                          ? 'border-lux-gold bg-lux-gold/10 text-white shadow-lux-sm'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <div className="font-semibold text-slate-200 flex items-center justify-between">
                        {t.name}
                        {customTone === t.id && <Check className="w-3.5 h-3.5 text-lux-gold" />}
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1 leading-snug">{t.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Strategy Angle & Channel Selectors */}
              <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Dispute / Escalation Angle
                  </label>
                  <select
                    value={selectedAngle}
                    onChange={(e) => {
                      const next = e.target.value as DisputeType;
                      setSelectedAngle(next);
                      setSelectedChannel(DISPUTE_ANGLE_META[next].defaultChannel);
                    }}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-lux-gold focus:outline-none"
                  >
                    {(Object.keys(DISPUTE_ANGLE_META) as DisputeType[]).map((angleKey) => (
                      <option key={angleKey} value={angleKey}>
                        {DISPUTE_ANGLE_META[angleKey].label} ({DISPUTE_ANGLE_META[angleKey].statutoryBasis})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Dispatch / Escalation Channel
                  </label>
                  <select
                    value={selectedChannel}
                    onChange={(e) => setSelectedChannel(e.target.value as DisputeChannel)}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-lux-gold focus:outline-none"
                  >
                    {(Object.keys(DISPUTE_CHANNEL_LABELS) as DisputeChannel[]).map((chKey) => (
                      <option key={chKey} value={chKey}>
                        {DISPUTE_CHANNEL_LABELS[chKey]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <TacticPlaybookChecklist
                angle={selectedAngle}
                checkedSteps={checkedTacticSteps}
                onToggleStep={toggleTacticStep}
                className="lg:col-span-2"
              />

              {/* Personal Impact Context */}
              <div className="space-y-2 flex flex-col justify-between">
                <div>
                  <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                    <span>Personal Financial Impairment Context</span>
                    <span className="text-[10px] text-slate-500 font-normal">Optional § 1681n damages evidence</span>
                  </label>
                  <textarea
                    value={personalContext}
                    onChange={e => setPersonalContext(e.target.value)}
                    rows={3}
                    placeholder="e.g., Denied $120,000 commercial equipment line of credit due to cross-bureau discrepancies; received adverse action notice with 14.8% rate penalty..."
                    className="w-full mt-1.5 rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs text-white placeholder-slate-600 focus:border-lux-gold focus:outline-none resize-none"
                  />
                </div>
                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={handleRegenerateLetters}
                    disabled={regeneratingLetters}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-border-gold bg-lux-gold text-canvas-base text-xs font-bold shadow-lux-sm hover:brightness-110 disabled:opacity-50 transition-all"
                  >
                    {regeneratingLetters ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {regeneratingLetters ? 'Synthesizing Letters...' : 'Regenerate 100% Customized Letters'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* LetterStream Dispatch & Automation Bar */}
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/10 p-6 shadow-lux-md space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-emerald-400" />
                  <h4 className="text-sm font-bold text-white">
                    LetterStream USPS Certified Mail Dispatch Automation
                  </h4>
                </div>
                <p className="text-xs text-slate-400">
                  Physical CASS-certified printing, barcode generation, and USPS Certified Mail with Electronic Return Receipt (ERR).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {client.disputes.some((l) => l.status === 'DRAFT' && inferApprovalStatus(l) !== 'APPROVED') && (
                  <button
                    type="button"
                    onClick={handleApproveAllDisputes}
                    disabled={dispatchingLetterStream}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[#D4AF67]/50 bg-[#D4AF67]/15 text-[#D4AF67] hover:bg-[#D4AF67] hover:text-[#09090B] text-xs font-bold transition-all disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve All Pending Drafts
                  </button>
                )}

                {/* Batch send all 3 */}
                <button
                  type="button"
                  onClick={() => handleDispatchLetterStream('ALL')}
                  disabled={dispatchingLetterStream}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-500/50 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-xs font-bold transition-all disabled:opacity-50"
                >
                  {dispatchingLetterStream ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Register & Dispatch All 3 via LetterStream
                </button>
              </div>
            </div>

            {/* Current Selected Bureau Dispatch Status */}
            {(() => {
              const currentLetter = client.disputes.find(l => l.bureau === selectedBureau);
              const isSent = currentLetter?.status === 'SENT';
              const isApproved = currentLetter ? inferApprovalStatus(currentLetter) === 'APPROVED' : false;

              return (
                <div className="space-y-3">
                <div className="p-4 rounded-xl border border-slate-800 bg-slate-950/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isSent ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/10 text-amber-400'
                    }`}>
                      {isSent ? <CheckCircle2 className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {selectedBureau} Dispute Letter
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          isSent
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : isApproved
                            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                            : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                        }`}>
                          {isSent
                            ? 'DISPATCHED VIA LETTERSTREAM'
                            : isApproved
                            ? 'APPROVED · READY FOR CERTIFIED MAILING'
                            : 'PENDING HUMAN ADMIN APPROVAL'}
                        </span>
                      </div>
                      {isSent ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-400">
                          <span className="font-mono text-emerald-300 flex items-center gap-1">
                            <Barcode className="w-3 h-3 text-emerald-400" />
                            USPS Tracking: {currentLetter?.trackingNumber}
                          </span>
                          <span>•</span>
                          <span>Job ID: {currentLetter?.letterstreamJobId}</span>
                          <span>•</span>
                          <span>Cost: ${currentLetter?.mailingCost?.toFixed(2) || '7.85'}</span>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {isApproved
                            ? 'Administrator signed off. Ready for 24lb bond printing and USPS Certified Mail (ERR).'
                            : 'Human administrator approval is enforced before USPS Certified Mail dispatch.'}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {currentLetter && (
                      <button
                        type="button"
                        onClick={() => handleDispatchLetterStream(currentLetter.id)}
                        disabled={dispatchingLetterStream || !isApproved}
                        title={isApproved ? 'Dispatch via LetterStream' : 'Administrator approval required before dispatch'}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-all disabled:opacity-50 ${
                          isSent
                            ? 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:border-slate-600'
                            : 'border-border-gold bg-lux-gold/15 text-lux-gold hover:bg-lux-gold hover:text-canvas-base'
                        }`}
                      >
                        {dispatchingLetterStream ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Send className="w-3 h-3" />
                        )}
                        {isSent ? 'Re-Dispatch via LetterStream' : `Send to ${selectedBureau} via LetterStream`}
                      </button>
                    )}
                  </div>
                </div>
                {currentLetter && (
                  <DisputeLifecycleTimeline
                    clientId={client.id}
                    letter={currentLetter}
                    onClientUpdated={onUpdate}
                  />
                )}
                </div>
              );
            })()}
          </div>

          {/* Dispatch Result Notification */}
          {dispatchResult && (
            <div className={`p-4 rounded-xl border ${
              dispatchResult.success
                ? 'border-emerald-500/30 bg-emerald-950/20 text-emerald-200'
                : 'border-red-500/30 bg-red-950/20 text-red-200'
            }`}>
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold">{dispatchResult.message}</p>
                  {dispatchResult.trackingNumbers && dispatchResult.trackingNumbers.length > 0 && (
                    <div className="space-y-0.5 pt-1">
                      {dispatchResult.trackingNumbers.map((t, idx) => (
                        <div key={idx} className="font-mono text-[11px] text-emerald-300 flex items-center gap-2">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                          {t}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDispatchResult(null)}
                  className="text-xs opacity-60 hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Bureau Picker & Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-surface-subtle/80 border border-border-hairline">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-400">Target Bureau:</span>
              <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                {(['Equifax', 'Experian', 'TransUnion'] as const).map(b => (
                  <button
                    key={b}
                    onClick={() => setSelectedBureau(b)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selectedBureau === b
                        ? 'bg-lux-gold text-canvas-base'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const letter = client.disputes.find(l => l.bureau === selectedBureau);
                  if (letter) copyToClipboard(letter.content, 'letter');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-900 text-xs font-medium text-slate-300 hover:text-white hover:border-lux-gold transition-colors"
              >
                {copiedText === 'letter' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedText === 'letter' ? 'Copied!' : 'Copy Letter'}
              </button>
              <button
                type="button"
                onClick={() => handleStepChange(3)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-border-gold bg-lux-gold/10 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base transition-colors"
              >
                Proceed to Step 3: Track 30-Day Clock
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Dispute Letter Viewer */}
          {(() => {
            const letter = client.disputes.find(l => l.bureau === selectedBureau);
            if (!letter) {
              return (
                <div className="p-8 text-center rounded-2xl border border-dashed border-slate-800 bg-slate-950/40">
                  <p className="text-xs text-slate-400">
                    No generated dispute letter found for {selectedBureau}. Click "Regenerate 100% Customized Letters" above to synthesize customized letters.
                  </p>
                </div>
              );
            }
            return (
              <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 shadow-lux-md space-y-4">
                <div className="flex items-center justify-between border-b border-border-hairline pb-4">
                  <div>
                    <h4 className="text-sm font-bold text-white">
                      Documented Consumer-Voice Dispute · {selectedBureau}
                    </h4>
                    <p className="text-xs text-slate-400">
                      Includes 15 U.S.C. § 1681i, § 1681e(b), § 1681n, § 1681o, and Debt Placement vs. Ownership Notice.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {letter.trackingNumber && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                        USPS {letter.trackingNumber}
                      </span>
                    )}
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-lux-gold/10 text-lux-gold border border-border-gold">
                      Certified Mail Format
                    </span>
                  </div>
                </div>

                <pre className="font-mono text-xs text-slate-300 whitespace-pre-wrap bg-slate-950/80 p-6 rounded-xl border border-slate-800 max-h-[500px] overflow-y-auto leading-relaxed">
                  {letter.content}
                </pre>
              </div>
            );
          })()}
        </motion.div>
      )}

      {/* ── STEP 3: Review Investigation Results (30-Day Clock) ───────── */}
      {activeStep === 3 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="p-5 rounded-2xl bg-surface-subtle/80 border border-border-hairline">
            <span className="text-xs font-bold text-lux-gold uppercase tracking-wider">
              Step 3 · Statutory Investigation Monitoring
            </span>
            <h3 className="text-lg font-bold text-white mt-1">
              30-Day Statutory Reinvestigation Countdown (15 U.S.C. § 1681i)
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Under FCRA Section 611, the credit bureau has exactly <strong>30 calendar days</strong> from confirmed USPS postal delivery to investigate. If they fail to provide the Method of Verification or respond in time, <strong>they are legally commanded to delete the item permanently</strong> under 15 U.S.C. § 1681i(a)(5)(A).
            </p>
          </div>

          {/* Clock Cards per Bureau */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(['Equifax', 'Experian', 'TransUnion'] as const).map(bureau => {
              const deadline = session?.investigationDeadlines.find(d => d.bureau === bureau);
              const daysLeft = getDaysRemaining(deadline?.day30Deadline);
              const isExpired = daysLeft !== null && daysLeft <= 0;

              return (
                <div
                  key={bureau}
                  className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-5 shadow-lux-md flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-white">{bureau}</h4>
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                          deadline?.status === 'DELETED'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : deadline?.status === '30_DAYS_EXPIRED'
                            ? 'bg-red-500/10 text-red-400 border-red-500/30'
                            : deadline?.status === 'UNDER_INVESTIGATION'
                            ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {deadline?.status?.replace(/_/g, ' ') || 'PENDING DELIVERY'}
                      </span>
                    </div>

                    {/* Clock Display */}
                    <div className="my-5 text-center p-4 rounded-xl bg-slate-950/70 border border-slate-800/80">
                      {daysLeft !== null ? (
                        <div>
                          <div
                            className={`text-3xl font-extrabold font-mono ${
                              isExpired ? 'text-red-400' : 'text-lux-gold'
                            }`}
                          >
                            {isExpired ? '0 DAYS' : `${daysLeft}d LEFT`}
                          </div>
                          <p className="text-[10px] text-slate-400 mt-1">
                            {isExpired
                              ? '🚨 Statutory 30-Day Window Has Lapsed!'
                              : `30-Day Deadline: ${deadline?.day30Deadline}`}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <Clock className="w-7 h-7 mx-auto text-slate-600 mb-1" />
                          <p className="text-xs text-slate-400">Delivery date not logged yet</p>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1 text-xs text-slate-400">
                      <p>
                        <strong>Tracking #:</strong> {deadline?.trackingNumber || 'Unrecorded'}
                      </p>
                      <p>
                        <strong>Delivered:</strong> {deadline?.deliveredDate || 'Pending'} ({deadline?.investigationWindowDays || 30}d)
                      </p>
                      {deadline?.trackingArchiveDueDate && (
                        <p className="text-[11px] text-amber-300">
                          <strong>USPS Archive By:</strong> {deadline.trackingArchiveDueDate}
                        </p>
                      )}
                      {deadline?.followUpTargetDate && (
                        <p className="text-[11px] text-sky-300">
                          <strong>Follow-Up ({deadline.followUpWindowDays || 10}d):</strong> {deadline.followUpTargetDate}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions & Status Updater */}
                  <div className="mt-5 pt-4 border-t border-border-hairline space-y-2">
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={() => handleUpdateStatus(bureau, 'DELETED', 'Verified deletion from consumer file')}
                        className="px-2 py-1 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500 hover:text-white transition-colors"
                      >
                        Mark Deleted
                      </button>
                      <button
                        onClick={() =>
                          handleUpdateStatus(
                            bureau,
                            'VERIFIED_WITHOUT_METHOD',
                            'Bureau verified without sending Method of Verification'
                          )
                        }
                        className="px-2 py-1 rounded text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500 hover:text-white transition-colors"
                      >
                        Verified w/o Method
                      </button>
                      <button
                        onClick={() =>
                          handleUpdateStatus(
                            bureau,
                            '30_DAYS_EXPIRED',
                            '30 days elapsed without response. Mandatory deletion required.'
                          )
                        }
                        className="px-2 py-1 rounded text-[10px] font-bold bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500 hover:text-white transition-colors"
                      >
                        Expired & Unresolved
                      </button>
                      <button
                        onClick={() =>
                          handleUpdateStatus(
                            bureau,
                            'PARTIALLY_MODIFIED',
                            'Tradeline partially modified; prepare next-round factual/MOV follow-up.'
                          )
                        }
                        className="px-2 py-1 rounded text-[10px] font-bold bg-sky-500/10 text-sky-300 border border-sky-500/20 hover:bg-sky-500 hover:text-white transition-colors"
                      >
                        Partially Modified
                      </button>
                      <button
                        onClick={() =>
                          handleUpdateStatus(
                            bureau,
                            'REINSERTED',
                            'Previously deleted item reappeared; check 5-business-day § 1681i(a)(5)(B) notice.'
                          )
                        }
                        className="px-2 py-1 rounded text-[10px] font-bold bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500 hover:text-white transition-colors"
                      >
                        Reinserted (5d Notice)
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Delivery Logger Form */}
          <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 shadow-lux-md">
            <h4 className="text-sm font-bold text-white mb-3">
              Record USPS Certified Mail Delivery Date
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Bureau</label>
                <select
                  value={selectedBureau}
                  onChange={e => setSelectedBureau(e.target.value as any)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  <option value="Equifax">Equifax</option>
                  <option value="Experian">Experian</option>
                  <option value="TransUnion">TransUnion</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">USPS Tracking #</label>
                <input
                  type="text"
                  placeholder="7021 0950 0001 ..."
                  value={inputTrackingNum}
                  onChange={e => setInputTrackingNum(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">USPS Confirmed Delivered Date</label>
                <input
                  type="date"
                  value={inputDeliveryDate}
                  onChange={e => setInputDeliveryDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Response Received (Optional)</label>
                <input
                  type="date"
                  value={inputResponseDate}
                  onChange={e => setInputResponseDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={extended45DayWindow}
                    onChange={e => setExtended45DayWindow(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900"
                  />
                  <span>45-day extended window (free annual report / additional consumer info)</span>
                </label>
                <button
                  onClick={() => handleSaveDeadline(selectedBureau)}
                  disabled={savingDeadline || !inputDeliveryDate}
                  className="rounded-xl border border-border-gold bg-lux-gold/10 px-5 py-2 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base transition-colors disabled:opacity-50"
                >
                  {savingDeadline ? 'Saving...' : `Start ${extended45DayWindow ? '45-Day' : '30-Day'} Clock`}
                </button>
              </div>
            </div>
          </div>
          <DisputeRoundQueuePanel
            client={client}
            session={session}
            defaultBureau={selectedBureau}
            defaultAngle={selectedAngle}
            defaultChannel={selectedChannel}
            checkedTacticSteps={checkedTacticSteps}
            onToggleTacticStep={toggleTacticStep}
            onSessionUpdate={(updatedSession, updatedClient) => {
              setSession(updatedSession);
              if (updatedClient) onUpdate(updatedClient);
            }}
            onPrepareNextRound={(bureau, suggestedAngle) => {
              setSelectedBureau(bureau);
              setSelectedAngle(suggestedAngle);
              setSelectedChannel(DISPUTE_ANGLE_META[suggestedAngle].defaultChannel);
            }}
          />
        </motion.div>
      )}

      {/* ── STEP 4: Build an Evidence File (4-Pillar Paper Trail) ─────── */}
      {activeStep === 4 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-surface-subtle/80 border border-border-hairline">
            <div>
              <span className="text-xs font-bold text-lux-gold uppercase tracking-wider">
                Step 4 · Certified Evidentiary Preservation
              </span>
              <h3 className="text-lg font-bold text-white mt-1">
                4-Pillar Evidence File (Paper Trail Vault)
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Maintain airtight legal documentation required for CFPB enforcement and civil damages under 15 U.S.C. § 1681n.
              </p>
            </div>

            <button
              onClick={() => setShowAddEvidence(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-border-gold bg-lux-gold/10 px-4 py-2 text-xs font-semibold text-lux-gold hover:bg-lux-gold hover:text-canvas-base transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Evidence Item
            </button>
          </div>

          {/* 4 Pillars Checklist Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                title: '1. Initial Reports',
                desc: 'Copies of initial reports proving the baseline cross-bureau discrepancies.',
                icon: FileText
              },
              {
                title: '2. Signed Disputes',
                desc: 'Copies of physical letters signed by consumer with IDs attached.',
                icon: Mail
              },
              {
                title: '3. USPS Certified Mail',
                desc: 'Postal receipts & electronic delivery confirmations showing delivery date.',
                icon: Archive
              },
              {
                title: '4. Bureau Responses',
                desc: 'Response letters, envelopes, or proof of 30-day non-response.',
                icon: Gavel
              }
            ].map((p, i) => (
              <div key={i} className="p-4 rounded-xl border border-slate-800 bg-slate-950/50">
                <div className="w-8 h-8 rounded-lg bg-lux-gold/10 flex items-center justify-center text-lux-gold mb-2">
                  <p.icon className="w-4 h-4" />
                </div>
                <h5 className="text-xs font-bold text-white">{p.title}</h5>
                <p className="text-[11px] text-slate-400 mt-1">{p.desc}</p>
              </div>
            ))}
          </div>

          {/* Evidence Ledger */}
          <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 overflow-hidden shadow-lux-md">
            <div className="p-4 bg-slate-950/70 border-b border-border-hairline flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Logged Evidence Records ({session?.evidenceFiles.length || 0})
              </span>
            </div>

            <div className="divide-y divide-border-hairline">
              {session?.evidenceFiles.map(ev => (
                <div key={ev.id} className="p-4 flex items-center justify-between hover:bg-slate-800/30 transition-colors">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div>
                      <h5 className="text-xs font-bold text-white flex items-center gap-2">
                        {ev.title}
                        {ev.bureau && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                            {ev.bureau}
                          </span>
                        )}
                      </h5>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Type: {ev.type.replace(/_/g, ' ')}
                        {ev.trackingNumber ? ` · USPS Tracking: ${ev.trackingNumber}` : ''}
                        {ev.fileNotes ? ` · ${ev.fileNotes}` : ''}
                      </p>
                    </div>
                  </div>

                  <span className="text-[10px] text-slate-400">
                    {new Date(ev.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Add Evidence Modal */}
          {showAddEvidence && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div className="w-full max-w-md rounded-2xl bg-canvas-base border border-border-gold p-6 shadow-2xl">
                <h4 className="text-sm font-bold text-white mb-4">Add Document to Evidence Vault</h4>
                <form onSubmit={handleAddEvidence} className="space-y-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Document Title</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. USPS Certified Mail Receipt - Experian"
                      value={evTitle}
                      onChange={e => setEvTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Evidence Category</label>
                    <select
                      value={evType}
                      onChange={e => setEvType(e.target.value as any)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                    >
                      <option value="INITIAL_REPORT">Initial Tri-Merge Report</option>
                      <option value="SIGNED_DISPUTE">Signed Dispute Copy</option>
                      <option value="CERTIFIED_MAIL_RECEIPT">Certified Mail Green Card / Receipt</option>
                      <option value="USPS_DELIVERY_CONFIRMATION">USPS Delivery Confirmation</option>
                      <option value="BUREAU_RESPONSE">Bureau Response Letter / Notice</option>
                      <option value="CFPB_CONFIRMATION">CFPB Complaint Confirmation</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">USPS Tracking Number (Optional)</label>
                    <input
                      type="text"
                      placeholder="7021 0000 0000 0000"
                      value={evTracking}
                      onChange={e => setEvTracking(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Notes / Evidence Description</label>
                    <textarea
                      rows={2}
                      placeholder="e.g. Delivered to Allen TX, signed by agent."
                      value={evNotes}
                      onChange={e => setEvNotes(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddEvidence(false)}
                      className="px-4 py-2 rounded-xl text-xs text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl border border-border-gold bg-lux-gold text-canvas-base text-xs font-bold hover:bg-lux-gold-light"
                    >
                      Save Evidence
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* ── STEP 5: Escalate Valid Claims (CFPB & Willful Notice) ─────── */}
      {activeStep === 5 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="p-5 rounded-2xl bg-surface-subtle/80 border border-border-hairline">
            <span className="text-xs font-bold text-lux-gold uppercase tracking-wider">
              Step 5 · Regulatory & Legal Escalation
            </span>
            <h3 className="text-lg font-bold text-white mt-1">
              Escalate Valid Claims (CFPB & Willful Non-Compliance)
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              If the credit bureau failed to complete a substantive reinvestigation within 30 days, verified without providing the Method of Verification, or dismissed the dispute as frivolous, you now possess actionable legal leverage under <strong>15 U.S.C. § 1681n</strong> ($100–$1,000 statutory damages per violation).
            </p>
          </div>

          {/* Escalation Pathways Tabs */}
          <div className="flex items-center gap-2 border-b border-border-hairline pb-2">
            {[
              { id: 'CFPB', label: 'CFPB Regulatory Complaint', icon: AlertTriangle },
              { id: 'INTENT_TO_SUE', label: 'Notice of Intent to Sue (15-Day Cure)', icon: Gavel },
              { id: 'SMALL_CLAIMS', label: 'Small Claims & Arbitration Playbook', icon: Scale }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setEscalationTab(tab.id as any)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  escalationTab === tab.id
                    ? 'border border-border-gold bg-lux-gold/10 text-lux-gold shadow-glow-gold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <tab.icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 1: CFPB Complaint Generator */}
          {escalationTab === 'CFPB' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-border-hairline bg-slate-950/60 flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white">
                    Submit Formal Complaint at consumerfinance.gov
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Target Bureau: <strong className="text-lux-gold">{selectedBureau}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleGenerateCfpb}
                    disabled={generatingCfpb}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-900 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generatingCfpb ? 'animate-spin' : ''}`} />
                    Regenerate Narrative
                  </button>
                  <a
                    href="https://www.consumerfinance.gov/complaint/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-border-gold bg-lux-gold text-canvas-base text-xs font-bold hover:bg-lux-gold-light transition-colors"
                  >
                    Open CFPB Portal
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              <div className="relative rounded-2xl border border-border-hairline bg-surface-subtle/80 p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Official CFPB Complaint Narrative (Ready to Paste)
                  </span>
                  <button
                    onClick={() => copyToClipboard(cfpbDraft, 'cfpb')}
                    className="inline-flex items-center gap-1.5 text-xs text-lux-gold hover:underline"
                  >
                    {copiedText === 'cfpb' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedText === 'cfpb' ? 'Copied to Clipboard!' : 'Copy Narrative'}
                  </button>
                </div>
                <pre className="font-mono text-xs text-slate-300 whitespace-pre-wrap bg-slate-950/80 p-5 rounded-xl border border-slate-800 max-h-[420px] overflow-y-auto leading-relaxed">
                  {cfpbDraft || 'Click Regenerate to build the tailored CFPB complaint narrative.'}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 2: Intent to Sue Demand */}
          {escalationTab === 'INTENT_TO_SUE' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-border-hairline bg-slate-950/60 flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white">
                    Formal Notice of Willful Non-Compliance & 15-Day Demand to Cure
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Cites 15 U.S.C. § 1681n ($1,000 statutory damages per violation) + § 1681o
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleGenerateIntentToSue}
                    disabled={generatingSuit}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-900 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generatingSuit ? 'animate-spin' : ''}`} />
                    Regenerate Demand
                  </button>
                  <button
                    onClick={() => copyToClipboard(intentToSueDraft, 'suit')}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-border-gold bg-lux-gold text-canvas-base text-xs font-bold hover:bg-lux-gold-light transition-colors"
                  >
                    {copiedText === 'suit' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedText === 'suit' ? 'Copied!' : 'Copy Notice'}
                  </button>
                </div>
              </div>

              <div className="relative rounded-2xl border border-border-hairline bg-surface-subtle/80 p-5">
                <pre className="font-mono text-xs text-slate-300 whitespace-pre-wrap bg-slate-950/80 p-5 rounded-xl border border-slate-800 max-h-[460px] overflow-y-auto leading-relaxed">
                  {intentToSueDraft || 'Click Regenerate to build the formal Pre-Litigation Intent to Sue demand.'}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 3: Small Claims Action Guide */}
          {escalationTab === 'SMALL_CLAIMS' && (
            <div className="rounded-2xl border border-border-hairline bg-surface-subtle/80 p-6 space-y-4">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Scale className="w-4 h-4 text-lux-gold" />
                Small Claims & Arbitration Action Roadmap
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                If the bureau does not cure within 15 days, you have the right to file an action in your local municipal/county Small Claims Court or submit an arbitration demand.
              </p>

              <div className="space-y-3 pt-2 text-xs text-slate-300">
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <strong className="text-lux-gold block mb-1">1. Identify the Registered Agent</strong>
                  Each bureau maintains a registered corporate agent in your state (e.g., CT Corporation System or Corporation Trust Company). Check your Secretary of State business registry for service of process.
                </div>
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <strong className="text-lux-gold block mb-1">2. Calculate Statutory & Actual Damages</strong>
                  Claim $100 to $1,000 per willful violation under 15 U.S.C. § 1681n(a)(1)(A). For example, 3 uninvestigated tradelines across 2 bureaus can represent $6,000+ in statutory damages, plus filing fees.
                </div>
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <strong className="text-lux-gold block mb-1">3. Present the 4-Pillar Evidence File</strong>
                  Judges examine physical documentation: (1) Baseline report; (2) Certified dispute; (3) Postal tracking showing 30+ days expired; (4) Lack of substantive reinvestigation.
                </div>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </div>
  );
}
