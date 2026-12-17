import React, { useMemo, useState } from 'react';
import type { ClientDocumentRecord } from '../types/credit';
import {
  formatMoneyOrDash,
  groupTradelinesByBureau,
  type DiscrepancyFieldHit,
  type TradelineBureauRow,
} from '../../shared/threeBureauComparator.js';

export interface SelectedDiscrepancyPayload {
  furnisherName: string;
  itemCategory: string;
  discrepancy: DiscrepancyFieldHit;
}

interface ThreeBureauComparatorProps {
  tradelines: TradelineBureauRow[];
  documents?: ClientDocumentRecord[];
  onSelectDiscrepancy?: (payload: SelectedDiscrepancyPayload) => void;
}

export function ThreeBureauComparator({
  tradelines = [],
  documents = [],
  onSelectDiscrepancy,
}: ThreeBureauComparatorProps) {
  const [onlyDiscrepant, setOnlyDiscrepant] = useState(true);

  const grouped = useMemo(
    () => groupTradelinesByBureau(tradelines, onlyDiscrepant),
    [tradelines, onlyDiscrepant]
  );

  return (
    <section className="space-y-4 rounded-xl border border-white/[0.08] bg-surface-subtle p-5 text-lux-primary">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
            Tri-Merge Audit Matrix
          </span>
          <h2 className="text-base font-semibold text-white mt-0.5">
            3-Bureau Tradeline Discrepancy Comparator
          </h2>
          <p className="text-xs text-lux-secondary">
            Side-by-side comparison across Equifax, Experian, and TransUnion for balances, limits, dates, DOFD, and statuses
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/[0.09] bg-canvas-base px-3 py-1.5 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={onlyDiscrepant}
            onChange={(e) => setOnlyDiscrepant(e.target.checked)}
            className="rounded border-white/20 bg-surface-subtle text-[#D4AF6A]"
          />
          <span>Show only accounts with mismatches ({grouped.length})</span>
        </label>
      </div>

      {grouped.length === 0 && (
        <p className="rounded-lg border border-white/[0.07] bg-canvas-base p-4 text-xs text-lux-secondary">
          No 3-bureau tradeline mismatches found for the current filter.
        </p>
      )}

      <div className="space-y-4">
        {grouped.map((acct) => {
          const furnLow = acct.furnisherName.toLowerCase();
          const linkedDocs = documents.filter((doc) => {
            if (doc.archived) return false;
            const hay = `${doc.fileName} ${doc.summary || ''} ${doc.redactedTextPreview || ''}`.toLowerCase();
            return hay.includes(furnLow) || String(doc.category) === 'CREDIT_REPORT' || String(doc.category) === 'BUREAU_RESPONSE';
          });
          const reviewRequired = acct.discrepancies.length > 0 || linkedDocs.length === 0;
          return (
          <div
            key={acct.groupKey}
            className="rounded-lg border border-white/[0.08] bg-canvas-base p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
              <div>
                <span className="text-sm font-semibold text-white">{acct.furnisherName}</span>
                <span className="ml-2 rounded bg-surface-elevated border border-white/[0.07] px-2 py-0.5 text-[10px] font-mono uppercase text-lux-secondary">
                  {acct.itemCategory}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-mono uppercase ${
                    reviewRequired
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#F59E0B]'
                      : 'bg-[#10B981]/15 border-[#10B981]/35 text-[#10B981]'
                  }`}
                >
                  Review required: {reviewRequired ? 'Yes' : 'No'}
                </span>
                <span className="rounded bg-[#D4AF6A]/15 border border-[#D4AF6A]/35 px-2.5 py-0.5 text-xs font-mono font-semibold text-[#E4C484] tabular-nums">
                  {acct.discrepancies.length} mismatch
                  {acct.discrepancies.length === 1 ? '' : 'es'}
                </span>
              </div>
            </div>

            {linkedDocs.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                <span className="text-slate-400">Supporting Docs:</span>
                {linkedDocs.slice(0, 4).map((d) => (
                  <span
                    key={d.id}
                    className="rounded bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 text-[#D4AF67]"
                  >
                    {d.fileName} ({d.category})
                  </span>
                ))}
              </div>
            )}

            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 font-medium">Bureau</th>
                    <th className="py-2 pr-4 font-medium">Balance</th>
                    <th className="py-2 pr-4 font-medium">Limit</th>
                    <th className="py-2 pr-4 font-medium">Opened</th>
                    <th className="py-2 pr-4 font-medium">DOFD</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 pr-4 font-medium">Acct #</th>
                    <th className="py-2 font-medium">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 tabular-nums">
                  {(['equifax', 'experian', 'transunion'] as const).map((b) => {
                    const row = acct.byBureau[b];
                    const rowNeedsReview = Boolean(row) && reviewRequired;
                    return (
                      <tr key={b} className="text-slate-200">
                        <td className="py-2 pr-4 font-semibold uppercase text-slate-300">{b}</td>
                        <td className="py-2 pr-4">
                          {row ? formatMoneyOrDash(row.balance) : '—'}
                        </td>
                        <td className="py-2 pr-4">
                          {row ? formatMoneyOrDash(row.creditLimit) : '—'}
                        </td>
                        <td className="py-2 pr-4">{row?.dateOpened || '—'}</td>
                        <td className="py-2 pr-4">{row?.dofd || '—'}</td>
                        <td className="py-2 pr-4">{row?.status || '—'}</td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-slate-400">
                          {row?.accountNumber || '—'}
                        </td>
                        <td className="py-2 text-[11px] font-mono">
                          <span className={rowNeedsReview ? 'text-[#F59E0B]' : 'text-[#10B981]'}>
                            {row ? (rowNeedsReview ? 'Yes' : 'Verified') : '—'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {acct.discrepancies.length > 0 && (
              <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
                {acct.discrepancies.map((d) => (
                  <div
                    key={d.field}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-amber-300">{d.label}: </span>
                      <span className="text-slate-300">
                        {d.values
                          .map((v) => `${v.bureau.toUpperCase()}=${v.formatted}`)
                          .join(' vs. ')}
                      </span>
                    </div>
                    {onSelectDiscrepancy && (
                      <button
                        type="button"
                        onClick={() =>
                          onSelectDiscrepancy({
                            furnisherName: acct.furnisherName,
                            itemCategory: acct.itemCategory,
                            discrepancy: d,
                          })
                        }
                        className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                      >
                        Stage Factual Dispute
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          );
        })}
      </div>
    </section>
  );
}
