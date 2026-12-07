import React, { useState } from 'react';
import type {
  BankingCheckSystem,
  BureauSlug,
  Client,
  InstitutionType,
} from '../types/credit';

interface AddBankRelationshipModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  onCreated?: (updatedClient: Client) => void;
}

const PRODUCT_CHOICES = [
  'Checking',
  'Savings',
  'High-Yield Savings',
  'CD / Money Market',
  'Pledge / Secured Loan',
  'Direct Deposit',
  'Overdraft Protection',
];

const BUREAU_CHOICES: BureauSlug[] = ['equifax', 'experian', 'transunion'];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function AddBankRelationshipModal({
  isOpen,
  onClose,
  clientId,
  onCreated,
}: AddBankRelationshipModalProps) {
  const [institutionName, setInstitutionName] = useState('');
  const [institutionType, setInstitutionType] = useState<InstitutionType>('credit_union');
  const [openedDate, setOpenedDate] = useState(todayIso());
  const [initialDeposit, setInitialDeposit] = useState('10000');
  const [statementCloseoutBalance, setStatementCloseoutBalance] = useState('10000');
  const [productsHeld, setProductsHeld] = useState<string[]>(['Checking', 'Savings']);
  const [hasOverdraftOrNegative, setHasOverdraftOrNegative] = useState(false);
  const [personalPullBureaus, setPersonalPullBureaus] = useState<BureauSlug[]>(['transunion']);
  const [bankingCheckSystem, setBankingCheckSystem] = useState<BankingCheckSystem>('early_warning');
  const [pullBehaviorNotes, setPullBehaviorNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  function toggleProduct(product: string) {
    setProductsHeld((prev) =>
      prev.includes(product) ? prev.filter((item) => item !== product) : [...prev, product]
    );
  }

  function toggleBureau(bureau: BureauSlug) {
    setPersonalPullBureaus((prev) =>
      prev.includes(bureau) ? prev.filter((item) => item !== bureau) : [...prev, bureau]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!institutionName.trim()) {
      setError('Institution name is required');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const resp = await fetch(`/api/clients/${encodeURIComponent(clientId)}/bank-relationships`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          institutionName: institutionName.trim(),
          institutionType,
          openedDate,
          initialDeposit: Math.max(0, Number(initialDeposit) || 0),
          statementCloseoutBalance: Math.max(0, Number(statementCloseoutBalance) || 0),
          productsHeld,
          hasOverdraftOrNegative,
          personalPullBureaus,
          bankingCheckSystem,
          pullBehaviorNotes: pullBehaviorNotes.trim(),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      if (onCreated && json.data?.client) {
        onCreated(json.data.client);
      }
      setInstitutionName('');
      setPullBehaviorNotes('');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save bank relationship');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-semibold text-white">
              Add Bank / Credit Union Relationship
            </h3>
            <p className="text-xs text-slate-400">
              Track seasoning age, deposit tier, held products, and bureau/banking pull notes
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <p className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs text-slate-300">
              Institution Name
              <input
                type="text"
                required
                placeholder="e.g., Navy Federal Credit Union"
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </label>

            <label className="text-xs text-slate-300">
              Institution Type
              <select
                value={institutionType}
                onChange={(e) => setInstitutionType(e.target.value as InstitutionType)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="credit_union">Credit Union</option>
                <option value="national_bank">National Bank</option>
                <option value="regional_bank">Regional Bank</option>
                <option value="cdfi">CDFI</option>
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-xs text-slate-300">
              Date Opened
              <input
                type="date"
                required
                value={openedDate}
                onChange={(e) => setOpenedDate(e.target.value)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </label>

            <label className="text-xs text-slate-300">
              Initial Deposit ($)
              <input
                type="number"
                min={0}
                step="1"
                value={initialDeposit}
                onChange={(e) => setInitialDeposit(e.target.value)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white tabular-nums focus:border-emerald-500 focus:outline-none"
              />
            </label>

            <label className="text-xs text-slate-300">
              Statement Closeout Bal. ($)
              <input
                type="number"
                min={0}
                step="1"
                value={statementCloseoutBalance}
                onChange={(e) => setStatementCloseoutBalance(e.target.value)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white tabular-nums focus:border-emerald-500 focus:outline-none"
              />
            </label>
          </div>

          <div>
            <span className="block text-xs text-slate-300">
              Products Held ({productsHeld.length} selected · target 5+ products)
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              {PRODUCT_CHOICES.map((prod) => {
                const active = productsHeld.includes(prod);
                return (
                  <button
                    key={prod}
                    type="button"
                    onClick={() => toggleProduct(prod)}
                    className={`rounded border px-2.5 py-1 text-xs transition ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {prod}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs text-slate-300">Noted Personal Bureau Pulls</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {BUREAU_CHOICES.map((bureau) => {
                  const active = personalPullBureaus.includes(bureau);
                  return (
                    <button
                      key={bureau}
                      type="button"
                      onClick={() => toggleBureau(bureau)}
                      className={`rounded border px-2.5 py-1 text-xs uppercase transition ${
                        active
                          ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                          : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {bureau}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="text-xs text-slate-300">
              Banking Check System
              <select
                value={bankingCheckSystem}
                onChange={(e) => setBankingCheckSystem(e.target.value as BankingCheckSystem)}
                className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="early_warning">Early Warning (EWS)</option>
                <option value="chexsystems">ChexSystems</option>
                <option value="sbfe">SBFE</option>
                <option value="other">Other / Multiple</option>
              </select>
            </label>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={hasOverdraftOrNegative}
              onChange={(e) => setHasOverdraftOrNegative(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-rose-500"
            />
            <span>Flag recent overdraft / negative balance or past internal bank issue</span>
          </label>

          <label className="block text-xs text-slate-300">
            Pull &amp; Underwriting Notes
            <textarea
              rows={2}
              placeholder="e.g., No hard pull for membership/pledge loan; Chase 5/24 & RM notes..."
              value={pullBehaviorNotes}
              onChange={(e) => setPullBehaviorNotes(e.target.value)}
              className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Relationship'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
