import React, { useEffect, useState } from 'react';
import type { Client, EntityReadinessSettings } from '../types/credit';

interface EntityReadinessEditorProps {
  clientId: string;
  initialValues: EntityReadinessSettings;
  onSaved?: (updatedClient: Client) => void;
}

export function EntityReadinessEditor({
  clientId,
  initialValues,
  onSaved,
}: EntityReadinessEditorProps) {
  const [form, setForm] = useState<EntityReadinessSettings>(initialValues);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    setForm(initialValues);
  }, [initialValues]);

  function toggleField(
    field:
      | 'neutralManagementName'
      | 'commercialOrAgentAddress'
      | 'domainEmail'
      | 'dedicatedBusinessChecking'
  ) {
    setForm((prev) => ({ ...prev, [field]: !prev[field] }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setIsError(false);

    try {
      const resp = await fetch(`/api/clients/${encodeURIComponent(clientId)}/funding-readiness/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inquiries90d: Math.max(0, Number(form.inquiries90d) || 0),
          naicsCode: (form.naicsCode || '541611').trim() || '541611',
          neutralManagementName: form.neutralManagementName,
          commercialOrAgentAddress: form.commercialOrAgentAddress,
          domainEmail: form.domainEmail,
          dedicatedBusinessChecking: form.dedicatedBusinessChecking,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.success) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      setStatusMsg('Saved entity & inquiry settings.');
      if (onSaved && json.data?.client) {
        onSaved(json.data.client);
      }
    } catch (err: any) {
      setIsError(true);
      setStatusMsg(`Save failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Entity Footprint &amp; 90-Day Inquiry Controls
          </h3>
          <p className="text-xs text-slate-400">
            Update entity structure checks and recent hard inquiry counts
          </p>
        </div>
        {statusMsg && (
          <span className={`text-xs font-medium ${isError ? 'text-rose-400' : 'text-emerald-300'}`}>
            {statusMsg}
          </span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-xs text-slate-300">
          Hard Inquiries (Last 90 Days)
          <input
            type="number"
            min={0}
            value={form.inquiries90d}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                inquiries90d: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
              }))
            }
            className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white tabular-nums focus:border-emerald-500 focus:outline-none"
          />
        </label>

        <label className="text-xs text-slate-300">
          NAICS Code
          <input
            type="text"
            value={form.naicsCode}
            onChange={(e) => setForm((prev) => ({ ...prev, naicsCode: e.target.value }))}
            placeholder="541611"
            className="mt-1 block w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {(
          [
            ['neutralManagementName', 'Neutral / Management Entity Name'],
            ['commercialOrAgentAddress', 'Commercial / Registered-Agent Address'],
            ['domainEmail', 'Domain-Matched Business Email'],
            ['dedicatedBusinessChecking', 'Separated Business Checking Account'],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            className="flex cursor-pointer items-center gap-2 rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 hover:border-slate-700"
          >
            <input
              type="checkbox"
              checked={Boolean(form[key])}
              onChange={() => toggleField(key)}
              className="rounded border-slate-600 bg-slate-900 text-emerald-500"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Readiness Settings'}
        </button>
      </div>
    </form>
  );
}
