import React, { useEffect, useState } from 'react';
import type { MonitoringSyncStatus, ProviderSettings } from '../types/credit';
import { Building2, Save, Check, ShieldCheck } from 'lucide-react';

const API = '/api';

export function Settings({ simulatedDispatchAllowed = false }: { simulatedDispatchAllowed?: boolean }) {
  const [settings, setSettings] = useState<ProviderSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [monitoringStatus, setMonitoringStatus] = useState<MonitoringSyncStatus | null>(null);

  useEffect(() => {
    fetch(`${API}/settings`).then((r) => r.json()).then((j) => setSettings(j.data)).catch(() => {});
    fetch(`${API}/monitoring/status`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.success && j?.data) setMonitoringStatus(j.data);
    }).catch(() => {});
  }, []);

  const set = (k: keyof ProviderSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setSettings((s) => (s ? { ...s, [k]: e.target.value } : s));

  const save = async () => {
    if (!settings) return;
    setSaving(true); setSaveError(null);
    try {
      const res = await fetch(`${API}/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `Save failed (HTTP ${res.status})`);
      setSettings(json.data); setSaved(true); setTimeout(() => setSaved(false), 2500);
    } catch (e: any) { setSaveError(e?.message || 'Save failed'); }
    finally { setSaving(false); }
  };

  const inputCls = 'w-full bg-canvas-base border border-white/[0.09] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors';
  const labelCls = 'block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider';

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 md:px-8 md:py-8 space-y-6">
      <div className="pb-5 border-b border-white/[0.08]">
        <h1 className="font-display text-3xl md:text-4xl text-lux-primary mt-1">Agency Profile</h1>
        <p className="text-lux-secondary text-xs mt-1">
          Agency identity only. EIN, credit monitoring, Mailjet, and LetterStream are not global
          settings: each client signs up for those services themselves and connects their own
          accounts on their client record.
        </p>
      </div>

      <div className="rounded-xl p-5 bg-surface-subtle border border-white/[0.08] space-y-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#D4AF6A]" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Per-Client Services</h2>
        </div>
        <p className="text-xs text-lux-secondary">
          Clients enter their own business EIN and connect their own credit monitoring
          (SmartCredit, IdentityIQ, etc.), Mailjet, and LetterStream accounts. Actions that need
          a missing service stop with a per-client message until that client connects it.
          {simulatedDispatchAllowed ? ' Simulated dispatch is currently allowed in this environment.' : ''}
        </p>
        {monitoringStatus && (
          <p className="text-xs text-lux-secondary">
            Clients tracked: {monitoringStatus.clientsTracked} · EIN entered: {monitoringStatus.clientsWithEin} ·
            Monitoring connected: {monitoringStatus.clientsWithMonitoring} · Mailjet connected:{' '}
            {monitoringStatus.clientsWithMailjet} · LetterStream connected: {monitoringStatus.clientsWithLetterstream} ·
            Integrity: {monitoringStatus.integrity.passed ? 'PASSED' : 'FAILED'}
            {monitoringStatus.blockers.length > 0 && <> · Blockers: {monitoringStatus.blockers.join(' · ')}</>}
          </p>
        )}
      </div>

      {settings && (
        <div className="rounded-xl p-6 space-y-4 bg-surface-subtle border border-white/[0.08]">
          <div className="flex items-center gap-2 border-b border-white/[0.07] pb-3">
            <Building2 className="w-4 h-4 text-[#D4AF6A]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Agency Identity</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className={labelCls}>Managing Consultant Name</label>
              <input className={inputCls} value={settings.name} onChange={set('name')} /></div>
            <div><label className={labelCls}>Corporate Agency Entity</label>
              <input className={inputCls} value={settings.companyName} onChange={set('companyName')} /></div>
            <div><label className={labelCls}>Direct Consultant Email</label>
              <input type="email" className={inputCls} value={settings.email} onChange={set('email')} /></div>
            <div><label className={labelCls}>Direct Phone Contact</label>
              <input className={inputCls} value={settings.phone} onChange={set('phone')} /></div>
            <div><label className={labelCls}>Address</label>
              <input className={inputCls} value={settings.address} onChange={set('address')} /></div>
            <div><label className={labelCls}>City</label>
              <input className={inputCls} value={settings.city} onChange={set('city')} /></div>
            <div><label className={labelCls}>State</label>
              <input className={inputCls} value={settings.state} onChange={set('state')} /></div>
            <div><label className={labelCls}>ZIP</label>
              <input className={inputCls} value={settings.zip} onChange={set('zip')} /></div>
          </div>
          {saveError && <p className="text-xs text-red-400">{saveError}</p>}
          <button onClick={save} disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF6A] text-black text-xs font-semibold disabled:opacity-50">
            {saved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {saving ? 'Saving...' : saved ? 'Saved' : 'Save Agency Profile'}
          </button>
        </div>
      )}
    </div>
  );
}
