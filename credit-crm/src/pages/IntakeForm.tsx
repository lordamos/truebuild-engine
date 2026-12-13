import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, CheckCircle2, AlertCircle, RefreshCw, Compass } from 'lucide-react';

const API = '/api';

interface Props {
  token: string;
}

export function IntakeForm({ token }: Props) {
  const [reportText, setReportText] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [covenantAgreed, setCovenantAgreed] = useState(true);

  const submit = async () => {
    if (!reportText || reportText.trim().length < 50) {
      setError('Please paste your full credit report text dump to allow parsing.');
      return;
    }
    setSubmitting(true);
    setError('');

    try {
      const res = await fetch(`${API}/clients/intake/${token}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportText, firstName, lastName }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? 'Submission failed');
      setSuccess(true);
    } catch (e: any) {
      setError(e.message ?? 'An error occurred during submission');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'w-full bg-canvas-base border border-white/[0.09] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors';
  const labelCls =
    'block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider';

  if (success) {
    return (
      <div className="min-h-screen bg-canvas-base bg-ledger-grid flex flex-col items-center justify-center p-6 text-center">
        <motion.div
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="rounded-xl p-10 max-w-lg bg-surface-subtle border border-emerald-500/35 shadow-lux-lg space-y-4"
        >
          <div className="w-14 h-14 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h1 className="font-display text-3xl text-lux-primary">Credit File Received</h1>
          <p className="text-lux-secondary text-xs leading-relaxed max-w-sm mx-auto">
            Your report has been ingested cleanly. Your case strategist is reviewing the Metro 2 audit package and will follow up with your trajectory.
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas-base bg-ledger-grid flex flex-col items-center justify-center p-6 py-12">
      <motion.div
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.25 }}
        className="rounded-xl p-7 md:p-9 max-w-2xl w-full bg-surface-subtle border border-white/[0.09] shadow-lux-lg space-y-6"
      >
        <div className="text-center border-b border-white/[0.07] pb-5">
          <div className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-[#D4AF6A] mb-1">
            <span>Sumthin3lse Global Solutions</span>
          </div>
          <h1 className="font-display text-3xl md:text-4xl text-lux-primary">
            Secure Client Intake Portal
          </h1>
          <p className="text-lux-secondary text-xs mt-1">
            Private Tri-Merge Credit Report Submission
          </p>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>First Name</label>
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className={inputCls}
                placeholder="John"
              />
            </div>
            <div>
              <label className={labelCls}>Last Name</label>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className={inputCls}
                placeholder="Smith"
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Credit Report Text Dump *</label>
            <div className="p-3 rounded-lg bg-canvas-base border border-white/[0.08] text-slate-300 text-xs mb-2.5 leading-relaxed">
              <strong className="text-[#E4C484]">Instructions:</strong> Open your report on Credit Karma, AnnualCreditReport, or Experian, press{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-surface-elevated border border-white/[0.1] font-mono text-[10px]">
                Ctrl+A
              </kbd>{' '}
              to copy all text, and paste below.
            </div>
            <textarea
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              className={`${inputCls} font-mono text-[11px] h-60 resize-y`}
              placeholder="Paste entire text dump from credit report here..."
            />
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#D4AF6A]/[0.06] border border-[#D4AF6A]/25 space-y-2">
            <div className="flex items-center gap-2 text-[#E4C484] text-xs font-semibold uppercase tracking-wider">
              <Compass className="w-4 h-4 text-[#D4AF6A]" />
              <span>The Covenant of Transparency</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed italic">
              &ldquo;Truth is established not by what you say, but by the safety of the container you create. We reward truth with the space to solve the problem together.&rdquo;
            </p>
            <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={covenantAgreed}
                onChange={(e) => setCovenantAgreed(e.target.checked)}
                className="mt-0.5 rounded border-white/20 bg-canvas-base text-[#D4AF6A] focus:ring-[#D4AF6A]"
              />
              <span className="text-[11px] text-slate-200 font-medium">
                I commit to complete transparency—answering the intent, not just the literal words, so we can build together.
              </span>
            </label>
          </div>

          <button
            onClick={submit}
            disabled={submitting || reportText.trim().length < 50 || !covenantAgreed}
            className="w-full py-3 bg-[#D4AF6A] hover:bg-[#E4C484] disabled:opacity-45 text-[#08090C] rounded-lg font-semibold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2"
          >
            {submitting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            <span>{submitting ? 'Ingesting Report...' : 'Submit Credit File Securely'}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
