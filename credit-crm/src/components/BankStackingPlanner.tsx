import React, { useMemo } from 'react';
import type { BankRelationship, TrackedCreditAccount } from '../types/credit';
import {
  computeApplicationVelocity,
  enrichBankRelationships,
} from '../../shared/fundingReadiness';

interface BankStackingPlannerProps {
  accounts: TrackedCreditAccount[];
  bankRelationships: BankRelationship[];
  inquiries90d?: number;
  onOpenAddBank?: () => void;
}

const SEQUENCE_STEPS = [
  {
    step: 1,
    title: 'Baseline, Personal Info & Secondary/Banking Bureaus',
    detail:
      'Pull official 3-bureau reports, align personal/employment info, check ChexSystems / Early Warning / LexisNexis / Innovis / specialty reports, and resolve bank or inquiry red flags.',
  },
  {
    step: 2,
    title: 'Pledge Loan, Primary Credit & Utilization Optimization',
    detail:
      'Build permanent primary credit (savings-secured pledge loans held open/seasoned and graduating secured cards), lower card utilization (<29%, targeting <11% or All-But-One near-zero), and treat AU tradelines as temporary boosts.',
  },
  {
    step: 3,
    title: 'Seed & Season 1–3 Banks / Credit Unions (3–6+ Months)',
    detail:
      'Limit new bank openings to 1–3 at a time (ideally 2), aim for strong initial/closeout balances where feasible, build toward 5+ banking products, and maintain zero overdrafts.',
  },
  {
    step: 4,
    title: 'Sequence Velocity-Sensitive Lenders (e.g., Chase 5/24) & Stack',
    detail:
      'If near 5/24, sequence Chase early (with relationship-manager awareness where appropriate) and stack across compatible banks and credit unions rather than relying on one institution alone.',
  },
];

export function BankStackingPlanner({
  accounts = [],
  bankRelationships = [],
  inquiries90d = 0,
  onOpenAddBank,
}: BankStackingPlannerProps) {
  const metrics = useMemo(() => {
    const velocity = computeApplicationVelocity(accounts, bankRelationships);
    const enriched = enrichBankRelationships(bankRelationships);
    const seasonedCount = enriched.filter(
      (b) => b.meetsSeasoning3m && b.meets5Products && !b.hasOverdraftOrNegative
    ).length;

    return {
      revolving24m: velocity.revolving24mCount,
      chase524Clear: velocity.underChase524,
      seasonedCount,
      totalBanks: bankRelationships.length,
    };
  }, [accounts, bankRelationships]);

  return (
    <section className="space-y-4 rounded-xl border border-white/[0.08] bg-surface-subtle p-5 text-lux-primary">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF6A]">
            Capital Allocation Sequence
          </span>
          <h3 className="text-base font-semibold text-white mt-0.5">
            Multi-Bank Stacking Sequence Planner
          </h3>
          <p className="text-xs text-lux-secondary">
            Order of operations for 5/24 velocity, bank seasoning (3–6+ mos / 5+ products), and multi-lender stacking
          </p>
        </div>

        {onOpenAddBank && (
          <button
            type="button"
            onClick={onOpenAddBank}
            className="rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 px-3 py-1.5 text-xs font-semibold text-[#E4C484] transition hover:bg-[#D4AF6A] hover:text-[#08090C]"
          >
            + Log Bank Relationship
          </button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-white/[0.07] bg-canvas-base p-3.5">
          <span className="text-[11px] text-slate-400">24-Month Revolving Count (5/24)</span>
          <p className="mt-1 text-xl font-bold text-white tabular-nums">
            {metrics.revolving24m} / 5{' '}
            <span
              className={`ml-1 text-xs font-semibold ${
                metrics.chase524Clear ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {metrics.chase524Clear ? 'Clear' : 'At/Over Limit'}
            </span>
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
          <span className="text-[11px] text-slate-400">Seasoned Banks (≥3m &amp; ≥5 Prods)</span>
          <p className="mt-1 text-xl font-bold text-white tabular-nums">
            {metrics.seasonedCount} / {metrics.totalBanks}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
          <span className="text-[11px] text-slate-400">Trailing 90d Inquiries</span>
          <p className="mt-1 text-xl font-bold text-white tabular-nums">{inquiries90d}</p>
        </div>
      </div>

      <div className="space-y-2.5">
        {SEQUENCE_STEPS.map((s) => (
          <div
            key={s.step}
            className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
          >
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300">
                {s.step}
              </span>
              <h4 className="text-xs font-semibold text-white">{s.title}</h4>
            </div>
            <p className="mt-1.5 pl-8 text-xs text-slate-400">{s.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
