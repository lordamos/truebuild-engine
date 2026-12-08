import React, { useMemo, useState } from 'react';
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
  onSelectDiscrepancy?: (payload: SelectedDiscrepancyPayload) => void;
}

export function ThreeBureauComparator({
  tradelines = [],
  onSelectDiscrepancy,
}: ThreeBureauComparatorProps) {
  const [onlyDiscrepant, setOnlyDiscrepant] = useState(true);

  const grouped = useMemo(
    () => groupTradelinesByBureau(tradelines, onlyDiscrepant),
    [tradelines, onlyDiscrepant]
  );

  return (
    <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950 p-5 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            3-Bureau Tradeline Discrepancy Comparator
          </h2>
          <p className="text-xs text-slate-400">
            Side-by-side comparison across Equifax, Experian, and TransUnion for balances, limits, dates, DOFD, and statuses
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={onlyDiscrepant}
            onChange={(e) => setOnlyDiscrepant(e.target.checked)}
            className="rounded border-slate-600 bg-slate-950 text-emerald-500"
          />
          <span>Show only accounts with mismatches ({grouped.length})</span>
        </label>
      </div>

      {grouped.length === 0 && (
        <p className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
          No 3-bureau tradeline mismatches found for the current filter.
        </p>
      )}

      <div className="space-y-4">
        {grouped.map((acct) => (
          <div
            key={acct.groupKey}
            className="rounded-lg border border-slate-800 bg-slate-900/70 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <span className="text-sm font-semibold text-white">{acct.furnisherName}</span>
                <span className="ml-2 rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase text-slate-300">
                  {acct.itemCategory}
                </span>
              </div>
              <span className="rounded bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300 tabular-nums">
                {acct.discrepancies.length} mismatch
                {acct.discrepancies.length === 1 ? '' : 'es'}
              </span>
            </div>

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
                    <th className="py-2 font-medium">Acct #</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 tabular-nums">
                  {(['equifax', 'experian', 'transunion'] as const).map((b) => {
                    const row = acct.byBureau[b];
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
                        <td className="py-2 font-mono text-[11px] text-slate-400">
                          {row?.accountNumber || '—'}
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
        ))}
      </div>
    </section>
  );
}
