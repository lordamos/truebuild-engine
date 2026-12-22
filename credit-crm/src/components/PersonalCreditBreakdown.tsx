import React from 'react';
import {
  Activity,
  AlertCircle,
  Bot,
  CreditCard,
  FileSearch,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react';
import type {
  CreditReportPersonalInfo,
  CreditReportSummaryMetrics,
  DebtAccount,
  NegativeItem,
} from '../types/credit';

export interface PersonalCreditBreakdownProps {
  scores?: { equifax?: number; experian?: number; transunion?: number };
  targetScore?: number;
  currentUtilization?: number;
  totalAvailableCredit?: number;
  totalDebt?: number;
  oldestAccountAge?: number;
  numberOfInquiries?: number;
  personalInfoOnReport?: CreditReportPersonalInfo;
  verifiedIdentity?: {
    fullName?: string;
    dateOfBirth?: string;
    address?: string;
    ssnLast4?: string;
    dlVerified?: boolean;
  };
  reportSummary?: CreditReportSummaryMetrics;
  debtAccounts?: DebtAccount[];
  negativeItems?: NegativeItem[];
  hasReportText?: boolean;
  onUploadReport?: () => void;
  onRunAiAnalysis?: () => void;
  aiBusy?: boolean;
  aiStatusText?: string;
}

function formatAgeMonths(months?: number): string {
  if (!months || months <= 0) return '—';
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  if (yrs === 0) return `${rem}m`;
  if (rem === 0) return `${yrs}y`;
  return `${yrs}y ${rem}m`;
}

export function PersonalCreditBreakdown({
  scores,
  targetScore = 750,
  currentUtilization,
  totalAvailableCredit,
  totalDebt,
  oldestAccountAge,
  numberOfInquiries,
  personalInfoOnReport,
  verifiedIdentity,
  reportSummary,
  debtAccounts = [],
  negativeItems = [],
  hasReportText = false,
  onUploadReport,
  onRunAiAnalysis,
  aiBusy = false,
  aiStatusText,
}: PersonalCreditBreakdownProps) {
  const validScores = [scores?.equifax, scores?.experian, scores?.transunion].filter(
    (s): s is number => typeof s === 'number' && s >= 300
  );
  const avgScore =
    validScores.length > 0
      ? Math.round(validScores.reduce((a, b) => a + b, 0) / validScores.length)
      : null;

  const cards = debtAccounts.filter((d) => d.type === 'CREDIT_CARD');
  const cardLimit = totalAvailableCredit ?? cards.reduce((s, c) => s + (c.creditLimit ?? 0), 0);
  const cardBalance = cards.reduce((s, c) => s + (c.balance || 0), 0);
  const computedDebt =
    debtAccounts.reduce((s, d) => s + (d.balance || 0), 0) +
    negativeItems
      .filter((n) => n.type === 'COLLECTION' || n.type === 'CHARGE_OFF')
      .reduce((s, n) => s + (n.balance ?? 0), 0);
  const effDebt = totalDebt !== undefined ? totalDebt : computedDebt;
  const effUtil =
    currentUtilization !== undefined
      ? currentUtilization
      : cardLimit > 0
      ? Math.round((cardBalance / cardLimit) * 100)
      : 0;

  const inquiriesList = negativeItems.filter((n) => n.type === 'INQUIRY');
  const derogItems = negativeItems.filter((n) => n.type !== 'INQUIRY');
  const effInqCount = numberOfInquiries !== undefined ? numberOfInquiries : inquiriesList.length;

  const utilColor =
    effUtil <= 9
      ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
      : effUtil <= 29
      ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
      : 'text-rose-300 border-rose-500/30 bg-rose-500/10';

  const hasPersonalCreditData =
    validScores.length > 0 ||
    debtAccounts.length > 0 ||
    negativeItems.length > 0 ||
    hasReportText ||
    Boolean(personalInfoOnReport);

  return (
    <section
      aria-label="Personal Credit Profile & Extracted Accounts"
      className="rounded-xl bg-surface-subtle border border-[#D4AF6A]/30 p-5 md:p-6 space-y-5"
    >
      {/* Header & Quick AI/Upload Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.16em] text-[#D4AF6A]">
            <CreditCard className="w-3.5 h-3.5" />
            <span>Personal Credit File · Extracted Consumer Bureau Data</span>
          </div>
          <h2 className="text-base md:text-lg font-semibold text-white mt-1">
            Personal Credit Health, Revolving Limits &amp; Account Ledger
          </h2>
          <p className="text-xs text-lux-secondary mt-0.5">
            All personal bureau scores, tradelines, balances, limits, inquiries, and consumer header details auto-filled from uploaded credit reports for AI analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onUploadReport && (
            <button
              type="button"
              onClick={onUploadReport}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.14] bg-canvas-base hover:border-[#D4AF6A]/50 px-3.5 py-2 text-xs font-medium text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-[#D4AF6A]" />
              <span>{hasPersonalCreditData ? 'Upload Updated Report' : 'Upload Credit Report'}</span>
            </button>
          )}
          {onRunAiAnalysis && (
            <button
              type="button"
              disabled={aiBusy}
              onClick={onRunAiAnalysis}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#08090C] transition-colors"
            >
              {aiBusy ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{aiBusy ? 'Analyzing Personal Credit...' : 'Analyze Personal Credit with AI'}</span>
            </button>
          )}
        </div>
      </div>

      {aiStatusText && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200 flex items-center gap-2">
          <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{aiStatusText}</span>
        </div>
      )}

      {/* Personal Credit Key Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-3.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-lux-tertiary">
            Avg Score / Target
          </div>
          <div className="text-xl font-semibold text-white tabular-nums mt-1">
            {avgScore ?? '—'}{' '}
            <span className="text-xs font-mono text-[#D4AF6A]">/ {targetScore}</span>
          </div>
          <div className="text-[10px] text-lux-secondary mt-0.5 tabular-nums">
            {avgScore ? `${targetScore - avgScore > 0 ? `+${targetScore - avgScore} pts needed` : 'Target met'}` : 'No score parsed'}
          </div>
        </div>

        <div className={`rounded-lg border p-3.5 ${utilColor}`}>
          <div className="text-[10px] font-mono uppercase tracking-wider opacity-85">
            Revolving Util
          </div>
          <div className="text-xl font-semibold tabular-nums mt-1">
            {cardLimit > 0 || (currentUtilization ?? 0) > 0 ? `${effUtil}%` : '—'}
          </div>
          <div className="text-[10px] opacity-80 mt-0.5">Target: 1%–6% (AZEO)</div>
        </div>

        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-3.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-lux-tertiary">
            Available Limit
          </div>
          <div className="text-xl font-semibold text-emerald-300 tabular-nums mt-1">
            ${cardLimit.toLocaleString()}
          </div>
          <div className="text-[10px] text-lux-secondary mt-0.5 tabular-nums">
            {cards.length} revolving card{cards.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-3.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-lux-tertiary">
            Total Reported Debt
          </div>
          <div className="text-xl font-semibold text-white tabular-nums mt-1">
            ${effDebt.toLocaleString()}
          </div>
          <div className="text-[10px] text-lux-secondary mt-0.5 tabular-nums">
            {debtAccounts.length} tradeline{debtAccounts.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-3.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-lux-tertiary">
            Oldest Account Age
          </div>
          <div className="text-xl font-semibold text-sky-300 tabular-nums mt-1">
            {formatAgeMonths(oldestAccountAge)}
          </div>
          <div className="text-[10px] text-lux-secondary mt-0.5 tabular-nums">
            {oldestAccountAge ? `${oldestAccountAge} months` : 'Date opened pending'}
          </div>
        </div>

        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-3.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-lux-tertiary">
            Derogatory / Inq
          </div>
          <div className="text-xl font-semibold text-rose-300 tabular-nums mt-1">
            {derogItems.length}{' '}
            <span className="text-sm font-mono text-amber-300">/ {effInqCount} inq</span>
          </div>
          <div className="text-[10px] text-lux-secondary mt-0.5 tabular-nums">
            {reportSummary?.publicRecordsCount ? `${reportSummary.publicRecordsCount} public rec` : 'Flagged for dispute'}
          </div>
        </div>
      </div>

      {/* Personal Identity Details (Driver's License Priority + Credit Report Header) */}
      {(personalInfoOnReport || verifiedIdentity?.fullName || verifiedIdentity?.dateOfBirth || verifiedIdentity?.address) && (
        <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wider text-sky-300">
            <span className="inline-flex items-center gap-2">
              <UserCheck className="w-3.5 h-3.5" />
              <span>Consumer Identity File</span>
            </span>
            {verifiedIdentity?.dlVerified && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px]">
                Driver&apos;s License Verified (Priority) ✓
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-lux-tertiary block text-[10px] font-mono uppercase">Verified Legal Name</span>
              <span className="text-white font-medium">
                {verifiedIdentity?.dlVerified && verifiedIdentity.fullName
                  ? verifiedIdentity.fullName
                  : personalInfoOnReport?.fullName || verifiedIdentity?.fullName || '—'}
              </span>
            </div>
            <div>
              <span className="text-lux-tertiary block text-[10px] font-mono uppercase">DOB / SSN Last 4</span>
              <span className="text-white font-mono">
                {(verifiedIdentity?.dlVerified && verifiedIdentity.dateOfBirth) ||
                  personalInfoOnReport?.dateOfBirth ||
                  verifiedIdentity?.dateOfBirth ||
                  personalInfoOnReport?.yearOfBirth ||
                  '—'}
                {personalInfoOnReport?.ssnLast4 ? ` · ***-**-${personalInfoOnReport.ssnLast4}` : ''}
              </span>
            </div>
            <div>
              <span className="text-lux-tertiary block text-[10px] font-mono uppercase">Verified Residential Address</span>
              <span className="text-white break-words">
                {verifiedIdentity?.dlVerified && verifiedIdentity.address
                  ? verifiedIdentity.address
                  : personalInfoOnReport?.currentAddress || verifiedIdentity?.address || '—'}
              </span>
            </div>
            <div>
              <span className="text-lux-tertiary block text-[10px] font-mono uppercase">Reported Employer(s)</span>
              <span className="text-white break-words">
                {personalInfoOnReport?.employers?.length ? personalInfoOnReport.employers.join(', ') : '—'}
              </span>
            </div>
          </div>
          {personalInfoOnReport?.previousAddresses && personalInfoOnReport.previousAddresses.length > 0 && (
            <div className="text-[11px] text-lux-secondary pt-1 border-t border-white/[0.06]">
              <span className="font-mono uppercase text-[10px] text-lux-tertiary mr-2">Previous / Report Addresses (Scrub Check):</span>
              {personalInfoOnReport.previousAddresses.join(' · ')}
            </div>
          )}
          {(personalInfoOnReport?.identityMismatchWarning ||
            (personalInfoOnReport?.nameVariants && personalInfoOnReport.nameVariants.length > 0)) && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 space-y-1.5 text-[11px]">
              {personalInfoOnReport?.identityMismatchWarning && (
                <div className="text-rose-200 font-medium">
                  Identity Mismatch Flag: {personalInfoOnReport.identityMismatchWarning}
                </div>
              )}
              {personalInfoOnReport?.nameVariants && personalInfoOnReport.nameVariants.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono uppercase text-[10px] text-rose-300">
                    Report Name Variants (Dispute / Scrub):
                  </span>
                  {personalInfoOnReport.nameVariants.map((nv) => (
                    <span
                      key={nv}
                      className="rounded border border-rose-400/35 bg-black/30 px-2 py-0.5 font-mono text-[10px] text-rose-200"
                    >
                      {nv}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {verifiedIdentity?.ssnLast4 && !personalInfoOnReport?.ssnLast4 && (
            <div className="text-[11px] text-lux-secondary font-mono">
              Verified Dossier SSN Last 4: ***-**-{verifiedIdentity.ssnLast4}
            </div>
          )}
        </div>
      )}

      {!hasPersonalCreditData ? (
        <div className="rounded-lg border border-dashed border-white/[0.14] bg-canvas-base/60 p-6 text-center space-y-2">
          <FileSearch className="w-6 h-6 text-[#D4AF6A] mx-auto" />
          <p className="text-xs font-medium text-white">
            No credit report data extracted into this client file yet.
          </p>
          <p className="text-[11px] text-lux-secondary max-w-xl mx-auto">
            Upload a tri-bureau PDF, HTML, TXT, CSV, DOCX, or screenshot in Documents &amp; Auto-Fill to automatically extract all personal scores, tradelines, limits, balances, negative items, and inquiries for AI analysis.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* Open, Positive & Debt Accounts Table */}
          <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-emerald-300 flex items-center gap-2">
                <Activity className="w-4 h-4" />
                <span>Personal Tradelines &amp; Debt Accounts ({debtAccounts.length})</span>
              </h3>
              {reportSummary?.monthlyPaymentsTotal ? (
                <span className="text-[10px] font-mono text-lux-secondary tabular-nums">
                  Min Pmts: ${reportSummary.monthlyPaymentsTotal.toLocaleString()}/mo
                </span>
              ) : null}
            </div>

            {debtAccounts.length === 0 ? (
              <p className="text-xs text-lux-tertiary py-3">
                No revolving cards or installment loans parsed from the uploaded report yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[10px] font-mono uppercase text-lux-tertiary">
                      <th className="py-2 pr-3">Creditor</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3 text-right">Balance</th>
                      <th className="py-2 pr-3 text-right">Limit</th>
                      <th className="py-2 pr-3">APR / Pmt</th>
                      <th className="py-2">Opened / Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] tabular-nums">
                    {debtAccounts.map((acc) => {
                      const utilPct =
                        acc.creditLimit && acc.creditLimit > 0
                          ? Math.round((acc.balance / acc.creditLimit) * 100)
                          : null;
                      return (
                        <tr key={acc.id} className="text-slate-200 hover:bg-white/[0.02]">
                          <td className="py-2 pr-3">
                            <div className="font-semibold text-white">{acc.creditor}</div>
                            <div className="text-[10px] font-mono text-lux-tertiary">
                              {acc.accountNumber || 'Acct —'} {acc.bureau ? `· ${acc.bureau}` : ''}
                            </div>
                          </td>
                          <td className="py-2 pr-3 text-[10px] font-mono uppercase text-sky-300">
                            {acc.type.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-white">
                            ${acc.balance.toLocaleString()}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-emerald-300">
                            {acc.creditLimit ? (
                              <>
                                ${acc.creditLimit.toLocaleString()}
                                {utilPct !== null && (
                                  <span className="block text-[10px] text-lux-secondary">
                                    {utilPct}% util
                                  </span>
                                )}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px] text-lux-secondary">
                            {acc.interestRate ? `${acc.interestRate}%` : '—'}
                            {acc.minimumPayment ? ` · $${acc.minimumPayment}/m` : ''}
                          </td>
                          <td className="py-2 text-[11px]">
                            <div className="text-slate-200">{acc.status || acc.paymentStatus || 'Open'}</div>
                            {acc.dateOpened && (
                              <div className="text-[10px] font-mono text-lux-tertiary">
                                Opened {acc.dateOpened}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All Derogatory Items & Hard Inquiries */}
          <div className="rounded-lg bg-canvas-base border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-rose-300 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                <span>Derogatory Items &amp; Inquiries ({negativeItems.length})</span>
              </h3>
              <span className="text-[10px] font-mono text-lux-tertiary">
                {derogItems.length} negative · {inquiriesList.length} inquiries
              </span>
            </div>

            {negativeItems.length === 0 ? (
              <p className="text-xs text-lux-tertiary py-3">
                No negative items or hard inquiries on file.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto scrollbar-thin pr-1">
                {negativeItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-white/[0.07] bg-surface-subtle p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">{item.creditor}</span>
                        <span
                          className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            item.type === 'INQUIRY'
                              ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                              : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                          }`}
                        >
                          {item.type.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-lux-secondary">
                        {item.bureau}
                        {item.accountNumber ? ` · Acct ${item.accountNumber}` : ''}
                        {item.balance !== undefined ? ` · $${item.balance.toLocaleString()}` : ''}
                        {item.dateOfFirstDelinquency
                          ? ` · DOFD ${item.dateOfFirstDelinquency}`
                          : item.dateOpened
                          ? ` · Date ${item.dateOpened}`
                          : ''}
                      </div>
                      {item.notes && (
                        <div className="text-[10px] text-lux-tertiary truncate max-w-md">
                          {item.notes}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/25">
                        <AlertCircle className="w-2.5 h-2.5" />
                        Impact {item.impactScore}/5
                      </span>
                      <div className="text-[9px] font-mono uppercase text-[#D4AF6A]">
                        {item.disputeStrategy.replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
