import React, { useEffect, useState } from 'react';
import type { MonitoringSyncStatus, ProviderSettings } from '../types/credit';
import {
  Mail,
  Building2,
  Save,
  Check,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
  Eye,
  EyeOff,
  Send,
  Activity,
  AlertTriangle,
} from 'lucide-react';

const API = '/api';

export function Settings({ simulatedDispatchAllowed = false }: { simulatedDispatchAllowed?: boolean }) {
  const [settings, setSettings] = useState<ProviderSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [testingPing, setTestingPing] = useState(false);
  const [mailjetCheck, setMailjetCheck] = useState<{ ok: boolean; msg: string } | null>(null);
  const [letterstreamCheck, setLetterstreamCheck] = useState<{ ok: boolean; msg: string } | null>(null);
  const [monitoringStatus, setMonitoringStatus] = useState<MonitoringSyncStatus | null>(null);
  const [syncingMonitoring, setSyncingMonitoring] = useState(false);
  const [monitoringSyncNotice, setMonitoringSyncNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const fetchMonitoringStatus = () => {
    fetch(`${API}/monitoring/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.success && j?.data) setMonitoringStatus(j.data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetch(`${API}/settings`)
      .then((r) => r.json())
      .then((j) => setSettings(j.data))
      .catch(() => {});
    fetchMonitoringStatus();
  }, []);

  const set = (k: keyof ProviderSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setSettings((s) => (s ? { ...s, [k]: e.target.value } : s));

  const testConnection = async () => {
    setTestingPing(true);
    setMailjetCheck(null);
    try {
      const res = await fetch(`${API}/settings/test-mailjet`, { method: 'POST' });
      const json = await res.json();
      setMailjetCheck({
        ok: Boolean(res.ok && json?.success),
        msg: json?.message || `Mailjet test returned HTTP ${res.status}`,
      });
    } catch (e: any) {
      setMailjetCheck({
        ok: false,
        msg: `Mailjet test failed: ${e?.message || 'network error'}`,
      });
    } finally {
      setTestingPing(false);
    }
  };

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`${API}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `Save failed (HTTP ${res.status})`);
      }
      setSettings(json.data);
      setSaved(true);
      fetchMonitoringStatus();
      setTimeout(() => setSaved(false), 3000);
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to persist configuration');
    } finally {
      setSaving(false);
    }
  };

  const syncMonitoring = async () => {
    setSyncingMonitoring(true);
    setMonitoringSyncNotice(null);
    try {
      const res = await fetch(`${API}/monitoring/sync`, { method: 'POST' });
      const json = await res.json();
      if (json?.data) {
        setMonitoringStatus(json.data);
      }
      setMonitoringSyncNotice({
        ok: Boolean(res.ok && json?.success),
        msg: json?.message || json?.error || `Sync returned HTTP ${res.status}`,
      });
    } catch (e: any) {
      setMonitoringSyncNotice({
        ok: false,
        msg: e?.message || 'Monitoring sync failed',
      });
    } finally {
      setSyncingMonitoring(false);
    }
  };

  const inputCls =
    'w-full bg-canvas-base border border-white/[0.09] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors';
  const labelCls =
    'block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider';

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 md:px-8 md:py-8 space-y-6">
      <div className="pb-5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.16em] text-[#D4AF6A]">
          <span>Master Configuration</span>
          <span className="text-slate-600">/</span>
          <span className="text-emerald-400">Dispatch &amp; Mail Gateways</span>
        </div>
        <h1 className="font-display text-3xl md:text-4xl text-lux-primary mt-1">
          System &amp; Dispatch Engine
        </h1>
        <p className="text-lux-secondary text-xs mt-1">
          Manage Mailjet transactional credentials, LetterStream certified mailing, and agency guarantor parameters.
        </p>
      </div>

      {settings && (
        <div className="space-y-5">
          {/* Agency Identity */}
          <div className="rounded-xl p-6 space-y-4 bg-surface-subtle border border-white/[0.08]">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#D4AF6A]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  Agency &amp; Guarantor Identity
                </h2>
              </div>
              <span className="text-[10px] text-lux-tertiary font-mono">Brevard County, FL</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Managing Consultant Name</label>
                <input
                  className={inputCls}
                  value={settings.name}
                  onChange={set('name')}
                  placeholder="Jane Doe"
                />
              </div>
              <div>
                <label className={labelCls}>Corporate Agency Entity</label>
                <input
                  className={inputCls}
                  value={settings.companyName}
                  onChange={set('companyName')}
                  placeholder="Credit Acceleration Services LLC"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Direct Consultant Email</label>
                <input
                  type="email"
                  className={inputCls}
                  value={settings.email}
                  onChange={set('email')}
                  placeholder="admin@sumthin3lseglobal.com"
                />
              </div>
              <div>
                <label className={labelCls}>Direct Phone Contact</label>
                <input
                  className={inputCls}
                  value={settings.phone}
                  onChange={set('phone')}
                  placeholder="(321) 555-0100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Agency Federal EIN (9 Digits)</label>
                <input
                  className={inputCls}
                  value={settings.ein || ''}
                  onChange={set('ein')}
                  placeholder="9-digit EIN (from COMPANY_EIN env or enter here)"
                />
              </div>
              <div className="flex items-end">
                <div className="w-full rounded-lg border border-white/[0.08] bg-canvas-base px-3.5 py-2.5 text-[11px] font-mono flex items-center justify-between">
                  <span className="text-lux-secondary">EIN Verification</span>
                  <span
                    className={
                      monitoringStatus?.einConfigured ? 'text-emerald-400' : 'text-amber-300'
                    }
                  >
                    {monitoringStatus?.einConfigured ? 'CONFIGURED' : 'REQUIRED'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Credit Monitoring & Sync Provider */}
          <div className="rounded-xl p-6 space-y-4 bg-surface-subtle border border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#D4AF6A]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  Credit Monitoring Provider &amp; Sync Engine
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {monitoringStatus && (
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      monitoringStatus.syncReady && !monitoringStatus.placeholderDetected
                        ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                        : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                    }`}
                  >
                    {monitoringStatus.mode}
                  </span>
                )}
                <button
                  type="button"
                  onClick={syncMonitoring}
                  disabled={syncingMonitoring}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-[#E4C484] text-[11px] font-semibold hover:bg-[#D4AF6A] hover:text-[#08090C] transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingMonitoring ? 'animate-spin' : ''}`} />
                  <span>{syncingMonitoring ? 'Syncing...' : 'Sync Monitoring Status'}</span>
                </button>
              </div>
            </div>

            {monitoringStatus && (
              <div className="p-3.5 rounded-lg bg-canvas-base border border-white/[0.08] text-xs text-slate-300 flex items-start gap-2.5">
                {monitoringStatus.placeholderDetected || !monitoringStatus.integrity.passed ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-[#D4AF6A] shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 flex-1">
                  <div>{monitoringSyncNotice ? monitoringSyncNotice.msg : monitoringStatus.message}</div>
                  <div className="text-[11px] font-mono text-lux-tertiary">
                    Tracked Dossiers: {monitoringStatus.clientsTracked} · With Reports:{' '}
                    {monitoringStatus.clientsWithReports} · Seed Runs: {monitoringStatus.seedSummary.totalRuns} · Dispatch:{' '}
                    {monitoringStatus.dispatchSummary.liveSent} live / {monitoringStatus.dispatchSummary.simulated} sim /{' '}
                    {monitoringStatus.dispatchSummary.failed} fail · Integrity:{' '}
                    {monitoringStatus.integrity.passed ? 'PASSED' : 'FAILED'}
                    {monitoringStatus.lastSyncAt
                      ? ` · Last Sync: ${new Date(monitoringStatus.lastSyncAt).toLocaleString()}`
                      : ''}
                  </div>
                  {monitoringStatus.blockers.length > 0 && (
                    <div className="text-[11px] font-mono text-amber-300">
                      Production Blockers: {monitoringStatus.blockers.join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Monitoring Provider (MONITORING_PROVIDER)</label>
                <input
                  className={inputCls}
                  value={settings.monitoringProvider || ''}
                  onChange={set('monitoringProvider')}
                  placeholder="IdentityIQ / SmartCredit / MyScoreIQ"
                />
              </div>
              <div>
                <label className={labelCls}>Monitoring API Key (MONITORING_API_KEY)</label>
                <input
                  type="password"
                  className={inputCls}
                  value={settings.monitoringApiKey || ''}
                  onChange={set('monitoringApiKey')}
                  placeholder="***masked***"
                />
              </div>
            </div>
          </div>

          {/* Mailjet Config */}
          <div className="rounded-xl p-6 space-y-4 bg-surface-subtle border border-white/[0.08]">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#D4AF6A]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  Mailjet Automated Dispatch Gateway
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {mailjetCheck && (
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      mailjetCheck.ok
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                        : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                    }`}
                  >
                    {mailjetCheck.ok ? 'Gateway Verified' : 'Not Configured / Error'}
                  </span>
                )}
                <button
                  onClick={testConnection}
                  disabled={testingPing}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-[#E4C484] text-[11px] font-semibold hover:bg-[#D4AF6A] hover:text-[#08090C] transition-colors"
                >
                  {testingPing ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>Test Mailjet Connection</span>
                </button>
              </div>
            </div>

            {mailjetCheck && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  mailjetCheck.ok
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                }`}
              >
                {mailjetCheck.msg}
              </div>
            )}

            <div className="p-3.5 rounded-lg bg-[#D4AF6A]/[0.06] border border-[#D4AF6A]/25 text-slate-200 text-xs flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-[#D4AF6A] shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                Verify your <strong>Sender Address</strong> inside your Mailjet console before dispatching automated client status updates.
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Verified Dispatch From Email *</label>
                <input
                  type="email"
                  className={inputCls}
                  value={settings.fromEmail}
                  onChange={set('fromEmail')}
                  placeholder="support@domain.com"
                />
              </div>
              <div>
                <label className={labelCls}>Verified Sender Display Name</label>
                <input
                  className={inputCls}
                  value={settings.fromName}
                  onChange={set('fromName')}
                  placeholder="Credit Acceleration Team"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Mailjet API Key</label>
                <input
                  className={inputCls}
                  value={settings.mailjetApiKey}
                  onChange={set('mailjetApiKey')}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[10px] font-mono font-medium text-lux-secondary uppercase tracking-wider">
                    Mailjet Secret Key
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowSecret(!showSecret)}
                    className="text-[10px] text-[#D4AF6A] hover:underline flex items-center gap-1"
                  >
                    {showSecret ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{showSecret ? 'Hide' : 'Reveal'}</span>
                  </button>
                </div>
                <input
                  type={showSecret ? 'text' : 'password'}
                  className={inputCls}
                  value={settings.mailjetSecretKey}
                  onChange={set('mailjetSecretKey')}
                  placeholder="***masked***"
                />
              </div>
            </div>

            <div>
              <a
                href="https://app.mailjet.com/account/sender"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-[#D4AF6A] hover:text-[#E4C484] font-medium transition-colors"
              >
                <span>Verify Mailjet Sender Domain</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* LetterStream API Card */}
          <div className="rounded-xl p-6 space-y-4 bg-surface-subtle border border-white/[0.08]">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-[#D4AF6A]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  LetterStream Certified Mailing API
                </h2>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#D4AF6A]/10 text-[#E4C484] border border-[#D4AF6A]/30">
                USPS Certified Mail + ERR
              </span>
            </div>

            <p className="text-xs text-lux-secondary leading-relaxed">
              Automate physical printing, stuffing, and certified mailing of custom dispute letters directly to Equifax, Experian, and TransUnion with Electronic Return Receipt tracking.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>LetterStream API Key</label>
                <input
                  className={inputCls}
                  value={settings.letterstreamApiKey || ''}
                  onChange={set('letterstreamApiKey')}
                  placeholder="e.g. ls_live_key_..."
                />
              </div>
              <div>
                <label className={labelCls}>LetterStream API Secret</label>
                <input
                  type="password"
                  className={inputCls}
                  value={settings.letterstreamApiSecret || ''}
                  onChange={set('letterstreamApiSecret')}
                  placeholder="***masked***"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <span className="text-xs text-slate-300">
                {simulatedDispatchAllowed
                  ? 'Pipeline simulation enabled for non-production validation (ALLOW_SIMULATED_DISPATCH=true); live dispatch remains default.'
                  : 'Live dispatch only. Missing or invalid LetterStream credentials fail with an error. No simulated mail is ever sent.'}
              </span>

              <button
                type="button"
                onClick={async () => {
                  setTestingPing(true);
                  setLetterstreamCheck(null);
                  try {
                    const res = await fetch(`${API}/settings/test-letterstream`, { method: 'POST' });
                    const j = await res.json();
                    setLetterstreamCheck({
                      ok: Boolean(res.ok && j?.success),
                      msg: j?.message || `LetterStream returned HTTP ${res.status}`,
                    });
                  } catch (e: any) {
                    setLetterstreamCheck({
                      ok: false,
                      msg: 'LetterStream connection test failed: ' + e.message,
                    });
                  } finally {
                    setTestingPing(false);
                  }
                }}
                disabled={testingPing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/10 text-xs font-semibold text-[#E4C484] hover:bg-[#D4AF6A] hover:text-[#08090C] transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingPing ? 'animate-spin' : ''}`} />
                <span>Test LetterStream Connection</span>
              </button>
            </div>

            {letterstreamCheck && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  letterstreamCheck.ok
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                }`}
              >
                {letterstreamCheck.msg}
              </div>
            )}
          </div>

          {saveError && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {saveError}
            </div>
          )}

          <button
            onClick={save}
            disabled={saving}
            className={`w-full py-3 rounded-lg font-semibold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 ${
              saved
                ? 'bg-emerald-500 text-[#08090C]'
                : 'bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C]'
            } disabled:opacity-50`}
          >
            {saving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : saved ? (
              <Check className="w-4 h-4" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>
              {saving ? 'Persisting Configuration...' : saved ? 'Configuration Saved' : 'Save System Settings'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
