import React, { useMemo, useState } from 'react';
import { Landmark, Plus, Trash2, CreditCard, AlertTriangle, CheckCircle2, User, Building2 } from 'lucide-react';
import type { Client, TrackedCreditAccount } from '../types/credit';
import {
  computeApplicationVelocity,
  computeUtilizationAndAbo,
  enrichBankRelationships,
  evaluateClientFundability,
  getOrInitFundingReadiness,
} from '../../shared/fundingReadiness';
import { EntityReadinessEditor } from './EntityReadinessEditor';
import { AddBankRelationshipModal } from './AddBankRelationshipModal';
import { BankStackingPlanner } from './BankStackingPlanner';

interface FundingReadinessPanelProps {
  client: Client;
  onUpdate: (updatedClient: Client) => void;
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function FundingReadinessPanel({ client, onUpdate }: FundingReadinessPanelProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [showEntityEditor, setShowEntityEditor] = useState(true);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [acctName, setAcctName] = useState('');
  const [acctType, setAcctType] = useState<TrackedCreditAccount['accountType']>('revolving');
  const [acctOpened, setAcctOpened] = useState(new Date().toISOString().slice(0, 10));
  const [acctBalance, setAcctBalance] = useState('0');
  const [acctLimit, setAcctLimit] = useState('5000');
  const [acctBusiness, setAcctBusiness] = useState(false);
  const [acctAu, setAcctAu] = useState(false);
  const [savingAcct, setSavingAcct] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const profile = useMemo(() => getOrInitFundingReadiness(client), [client]);
  const { bankRelationships, trackedAccounts, entitySettings } = profile;

  const velocity = useMemo(
    () => computeApplicationVelocity(trackedAccounts, bankRelationships),
    [trackedAccounts, bankRelationships]
  );
  const util = useMemo(() => computeUtilizationAndAbo(trackedAccounts), [trackedAccounts]);
  const enrichedBanks = useMemo(
    () => enrichBankRelationships(bankRelationships),
    [bankRelationships]
  );
  const evaluation = useMemo(() => evaluateClientFundability(client), [client]);

  const entityChecks = [
    { label: 'Neutral / Management Entity Name', ok: entitySettings.neutralManagementName },
    { label: `Low-Risk NAICS (${entitySettings.naicsCode || '541611'})`, ok: Boolean(entitySettings.naicsCode) },
    { label: 'Commercial / Registered-Agent Address', ok: entitySettings.commercialOrAgentAddress },
    { label: 'Professional Domain Email', ok: entitySettings.domainEmail },
    { label: 'Separated Business Checking', ok: entitySettings.dedicatedBusinessChecking },
  ];
  const entityReadyCount = entityChecks.filter((c) => c.ok).length;

  async function handleDeleteBank(relId: string) {
    setActionError(null);
    try {
      const resp = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/bank-relationships/${encodeURIComponent(relId)}`,
        { method: 'DELETE' }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      if (json.data?.client) {
        onUpdate(json.data.client);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete bank relationship');
    }
  }

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!acctName.trim()) return;
    setSavingAcct(true);
    setActionError(null);
    try {
      const resp = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/funding-readiness/accounts`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountName: acctName.trim(),
            accountType: acctType,
            openedDate: acctOpened,
            balance: Math.max(0, Number(acctBalance) || 0),
            creditLimit: Math.max(0, Number(acctLimit) || 0),
            isBusinessAccount: acctBusiness,
            isAuthorizedUser: acctAu,
            status: 'open',
          }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      if (json.data?.client) {
        onUpdate(json.data.client);
      }
      setAcctName('');
      setShowAddAccount(false);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to add tracked account');
    } finally {
      setSavingAcct(false);
    }
  }

  async function handleDeleteAccount(accountId: string) {
    setActionError(null);
    try {
      const resp = await fetch(
        `/api/clients/${encodeURIComponent(client.id)}/funding-readiness/accounts/${encodeURIComponent(accountId)}`,
        { method: 'DELETE' }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      if (json.data?.client) {
        onUpdate(json.data.client);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete tracked account');
    }
  }

  return (
    <section className="space-y-6 rounded-xl border border-white/[0.08] bg-surface-subtle p-6 text-lux-primary">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#D4AF6A]/35 bg-[#D4AF6A]/10">
            <Landmark className="h-5 w-5 text-[#D4AF6A]" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">
              Funding Readiness &amp; Bank Stacking — {client.firstName} {client.lastName}
            </h2>
            <p className="text-xs text-lux-secondary">
              Tracks utilization / All-But-One (ABO), Chase 5/24 velocity, bank seasoning, and bureau pull notes
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg border border-[#D4AF6A]/35 bg-canvas-base px-3 py-1.5 text-xs font-mono font-semibold text-[#E4C484] tabular-nums">
            Fundability Score: {evaluation.fundabilityScore} / 100
          </span>
          <span
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              evaluation.benchmarkMet
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {evaluation.benchmarkMet ? 'Stacking Ready' : 'Optimization In Progress'}
          </span>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF6A] px-3.5 py-1.5 text-xs font-semibold text-[#08090C] transition hover:bg-[#E4C484]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Bank / CU
          </button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {/* Clean Personal vs Business Separation Feeding Combined Funding Readiness */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
              <User className="h-4 w-4" />
              <span>Track 1 · Personal Credit Readiness</span>
            </div>
            <span className="rounded-md border border-sky-500/35 bg-canvas-base px-2.5 py-0.5 text-xs font-mono font-bold text-sky-200 tabular-nums">
              {evaluation.personalTrack.personalScore}/100
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">Personal Scores</div>
              <div className="font-mono font-semibold text-white mt-0.5">
                {client.creditProfile.currentScores.equifax ?? '—'} / {client.creditProfile.currentScores.experian ?? '—'} / {client.creditProfile.currentScores.transunion ?? '—'}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">Personal Util / ABO</div>
              <div className="font-semibold text-white mt-0.5">
                {evaluation.personalTrack.utilizationPct}% · {evaluation.personalTrack.allButOneZero ? 'ABO Met' : 'Pay Down'}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">5/24 &amp; 90d Inq</div>
              <div className="font-semibold text-white mt-0.5">
                {evaluation.personalTrack.count524}/5 · {evaluation.personalTrack.inquiries90d} inq
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E4C484]">
              <Building2 className="h-4 w-4" />
              <span>Track 2 · Business Entity &amp; Banking Readiness</span>
            </div>
            <span className="rounded-md border border-[#D4AF6A]/35 bg-canvas-base px-2.5 py-0.5 text-xs font-mono font-bold text-[#E4C484] tabular-nums">
              Entity {evaluation.businessTrack.entityScore}%
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">Business Entity</div>
              <div className="font-semibold text-white mt-0.5 truncate">
                {client.companyName || 'Personal-Only File'}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">Corporate Scores</div>
              <div className="font-semibold text-white mt-0.5">
                PAYDEX {client.truebuildProfile?.metrics?.paydexScore ?? '—'} · T{client.truebuildProfile?.metrics?.unlockedTier ?? 1}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-canvas-base p-2.5">
              <div className="text-[10px] font-mono text-slate-400">Seasoned Banks</div>
              <div className="font-semibold text-white mt-0.5">
                {evaluation.businessTrack.seasonedBankCount} / {evaluation.businessTrack.totalBanksLogged} logged
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Fundability Blockers & Playbook Recommendations */}
      {(evaluation.blockers.length > 0 || evaluation.recommendations.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
              <span>Underwriting Blockers</span>
              <span className="tabular-nums text-slate-300">
                Max Primary Limit: {formatCurrency(evaluation.maxPrimaryLimit)}
              </span>
            </div>
            {evaluation.blockers.length === 0 ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                No hard underwriting blockers detected.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-xs text-rose-300">
                {evaluation.blockers.map((blocker) => (
                  <li key={blocker} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <span>{blocker}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
              <span>Capital-Stacking Recommendations</span>
              <span className="tabular-nums text-slate-300">
                Entity Score: {evaluation.entityScore}%
              </span>
            </div>
            {evaluation.recommendations.length === 0 ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                All playbook stacking benchmarks satisfied.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-xs text-amber-200">
                {evaluation.recommendations.map((rec) => (
                  <li key={rec} className="flex items-start gap-1.5">
                    <span className="mt-0.5 text-amber-400">•</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* 1. Utilization */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Revolving Utilization</span>
            <span
              className={`font-semibold ${
                util.utilizationPct < 11
                  ? 'text-emerald-400'
                  : util.utilizationPct < 29
                  ? 'text-amber-400'
                  : 'text-rose-400'
              }`}
            >
              {util.utilizationPct < 11
                ? 'Optimal (<11%)'
                : util.utilizationPct < 29
                ? 'Baseline (<29%)'
                : 'High (>29%)'}
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {util.utilizationPct.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            {formatCurrency(util.totalBalance)} / {formatCurrency(util.totalLimit)} limit
          </p>
        </div>

        {/* 2. All-But-One (ABO) Status */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>All-But-One (ABO)</span>
            <span className={`font-semibold ${util.allButOneMet ? 'text-emerald-400' : 'text-amber-400'}`}>
              {util.allButOneMet ? 'ABO Met ✓' : util.cardCount === 0 ? 'Add Cards' : 'Pay Down Stray Cards'}
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {util.cardsWithBalanceCount} / {util.cardCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">Cards reporting balance &gt; $0 (target: ≤ 1)</p>
        </div>

        {/* 3. Chase 5/24 Velocity */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Chase 5/24 Velocity</span>
            <span className={`font-semibold ${velocity.underChase524 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {velocity.underChase524 ? 'Eligible (<5/24)' : 'At/Over 5/24'}
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {velocity.revolving24mCount} / 5
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            90d Inquiries: {entitySettings.inquiries90d} (target: 0)
          </p>
        </div>

        {/* 4. Entity & Bank Opening Velocity */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Entity &amp; Bank Pace</span>
            <span
              className={`font-semibold ${velocity.bankVelocitySafe ? 'text-emerald-400' : 'text-rose-400'}`}
            >
              {velocity.bankVelocitySafe ? 'Pace Safe' : 'Slow Bank Openings'}
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {entityReadyCount} / {entityChecks.length}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            Banks opened (90d): {velocity.banks90dCount} (max 1–3)
          </p>
        </div>
      </div>

      {/* Entity Readiness Checklist + Inline Editor Toggle */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Bankable Entity Footprint
          </h3>
          <button
            type="button"
            onClick={() => setShowEntityEditor((prev) => !prev)}
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            {showEntityEditor ? 'Hide Settings Form' : 'Edit Entity & Inquiries'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {entityChecks.map((chk) => (
            <span
              key={chk.label}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                chk.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              {chk.ok ? '✓ ' : '○ '}
              {chk.label}
            </span>
          ))}
        </div>
        {showEntityEditor && (
          <div className="pt-2">
            <EntityReadinessEditor
              clientId={client.id}
              initialValues={entitySettings}
              onSaved={onUpdate}
            />
          </div>
        )}
      </div>

      {/* Bank & Credit Union Seasoning + Bureau Pull Notes */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">
            Bank &amp; Credit Union Relationships ({enrichedBanks.length})
          </h3>
          <span className="text-xs text-slate-400">
            Benchmarks: 3–6+ mos seasoning · 5+ products · $0 overdrafts
          </span>
        </div>

        {enrichedBanks.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-400">
            No bank or credit union relationships logged yet. Click &ldquo;Add Bank / CU&rdquo; to
            start tracking seasoning, deposit tiers, and bureau pulls.
          </div>
        )}

        {enrichedBanks.map((bank) => (
          <div
            key={bank.id}
            className="rounded-lg border border-slate-800 bg-slate-900/70 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">{bank.institutionName}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase text-slate-300">
                    {bank.institutionType.replace('_', ' ')}
                  </span>
                  {bank.hasOverdraftOrNegative ? (
                    <span className="rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                      Overdraft / Negative Flag (Wait 6–12m)
                    </span>
                  ) : (
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      Clean Standing
                    </span>
                  )}
                  {bank.low5RatingTier && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                      Low-5 Deposit Tier ($10k–$39k)
                    </span>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {bank.personalPullBureaus.length > 0 && (
                    <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-indigo-300">
                      Pulls: {bank.personalPullBureaus.join(', ').toUpperCase()}
                    </span>
                  )}
                  {bank.bankingCheckSystem && (
                    <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-300">
                      Bank Check: {bank.bankingCheckSystem.toUpperCase()}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-4 text-xs tabular-nums">
                <div>
                  <span className="block text-slate-500">Seasoning</span>
                  <span
                    className={`font-semibold ${
                      bank.meetsSeasoning3m ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {bank.seasoningMonths} mos
                  </span>
                </div>
                <div>
                  <span className="block text-slate-500">Products</span>
                  <span
                    className={`font-semibold ${
                      bank.meets5Products ? 'text-emerald-300' : 'text-slate-200'
                    }`}
                  >
                    {bank.productsCount} / 5+
                  </span>
                </div>
                <div>
                  <span className="block text-slate-500">Closeout Bal.</span>
                  <span className="font-semibold text-white">
                    {formatCurrency(bank.statementCloseoutBalance)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteBank(bank.id)}
                  title="Remove bank relationship"
                  className="rounded border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {bank.productsHeld.length > 0 && (
              <p className="mt-2.5 text-xs text-slate-400">
                <span className="text-slate-500">Products Held: </span>
                {bank.productsHeld.join(' · ')}
              </p>
            )}

            {bank.pullBehaviorNotes && (
              <p className="mt-2 rounded border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs text-slate-300">
                <span className="font-medium text-slate-400">Pull &amp; Underwriting Notes: </span>
                {bank.pullBehaviorNotes}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Tracked Revolving / Credit Accounts for 5/24 & ABO */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">
              Tracked Revolving &amp; Credit Accounts ({trackedAccounts.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowAddAccount((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddAccount ? 'Cancel' : 'Add Account'}
          </button>
        </div>

        {showAddAccount && (
          <form
            onSubmit={handleAddAccount}
            className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 sm:grid-cols-3"
          >
            <input
              type="text"
              required
              placeholder="Card / Lender name"
              value={acctName}
              onChange={(e) => setAcctName(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            />
            <select
              value={acctType}
              onChange={(e) =>
                setAcctType(e.target.value as TrackedCreditAccount['accountType'])
              }
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="revolving">Revolving</option>
              <option value="installment">Installment</option>
              <option value="au_tradeline">AU Tradeline</option>
            </select>
            <input
              type="date"
              required
              value={acctOpened}
              onChange={(e) => setAcctOpened(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="number"
              min={0}
              placeholder="Balance ($)"
              value={acctBalance}
              onChange={(e) => setAcctBalance(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white tabular-nums"
            />
            <input
              type="number"
              min={0}
              placeholder="Limit ($)"
              value={acctLimit}
              onChange={(e) => setAcctLimit(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white tabular-nums"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={acctBusiness}
                  onChange={(e) => setAcctBusiness(e.target.checked)}
                />
                Biz
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={acctAu}
                  onChange={(e) => setAcctAu(e.target.checked)}
                />
                AU
              </label>
              <button
                type="submit"
                disabled={savingAcct}
                className="rounded bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {savingAcct ? 'Adding...' : 'Save'}
              </button>
            </div>
          </form>
        )}

        {trackedAccounts.length === 0 ? (
          <p className="text-xs text-slate-400">
            No revolving or installment accounts tracked yet for 5/24 and ABO utilization calculations.
          </p>
        ) : (
          <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
            {trackedAccounts.map((acc) => (
              <div
                key={acc.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-white">{acc.accountName}</span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                    {acc.accountType}
                  </span>
                  {acc.isBusinessAccount && (
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                      Business
                    </span>
                  )}
                  {acc.isAuthorizedUser && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                      AU
                    </span>
                  )}
                  <span className="text-slate-400">Opened {acc.openedDate}</span>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="text-slate-300">
                    {formatCurrency(acc.balance)} / {formatCurrency(acc.creditLimit)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteAccount(acc.id)}
                    title="Remove tracked account"
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <BankStackingPlanner
        accounts={trackedAccounts}
        bankRelationships={enrichedBanks}
        inquiries90d={entitySettings.inquiries90d}
        onOpenAddBank={() => setModalOpen(true)}
      />

      <AddBankRelationshipModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        clientId={client.id}
        onCreated={onUpdate}
      />
    </section>
  );
}
