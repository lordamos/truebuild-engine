import React, { useState } from 'react';
import { Lock, ArrowRight, RefreshCw, ShieldCheck, AlertCircle, Eye, EyeOff, FileText, Activity } from 'lucide-react';

interface Props {
  onSuccess: (user: { email: string; role: string }) => void;
}

export function LoginGate({ onSuccess }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `Authentication failed (HTTP ${res.status})`);
      }
      onSuccess({ email: json.data?.email || email, role: json.data?.role || 'admin' });
    } catch (err: any) {
      setError(err?.message || 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="truebuild-login relative min-h-screen bg-canvas-base text-lux-primary flex items-center justify-center p-5 md:p-10">
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-80 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% -15%, rgba(212, 175, 106, 0.10), transparent 70%)',
        }}
      />

      <div className="relative z-10 w-full max-w-6xl grid lg:grid-cols-2 rounded-3xl overflow-hidden border border-white/[0.12] bg-surface-subtle shadow-lux-lg">
        <section className="hidden lg:flex flex-col justify-between p-12 xl:p-16 border-r border-white/[0.08] login-brand-panel">
          <div>
            <div className="text-sm tracking-wide text-[#E4C484] font-semibold">Sumthin3lse Global Solutions</div>
            <h2 className="font-display text-6xl leading-[0.98] mt-16 max-w-md">Credit operations.<br />In focus.</h2>
            <p className="text-base text-lux-secondary mt-6 max-w-sm leading-relaxed">A private workspace for client records, document intelligence and dispute management.</p>
          </div>
          <div className="space-y-4 mt-12">
            {[
              { icon: FileText, label: 'Client documents', detail: 'Intake, extraction and verification' },
              { icon: Activity, label: 'Credit operations', detail: 'Monitoring and case management' },
              { icon: ShieldCheck, label: 'Restricted access', detail: 'Administrator authentication' },
            ].map(({ icon: Icon, label, detail }) => (
              <div key={label} className="flex items-center gap-4 border-t border-white/[0.09] pt-4">
                <Icon className="w-5 h-5 text-[#D4AF6A]" />
                <div><div className="text-sm font-semibold text-lux-primary">{label}</div><div className="text-sm text-lux-secondary">{detail}</div></div>
              </div>
            ))}
          </div>
        </section>
        <div className="w-full max-w-xl mx-auto p-7 sm:p-10 lg:p-14 space-y-8">
        <div className="flex items-center gap-3.5 pb-5 border-b border-white/[0.08]">
          <div className="w-10 h-10 rounded-lg border border-[#D4AF6A]/45 bg-[#101218] flex items-center justify-center shadow-lux-sm shrink-0">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4 5.5H20M12 5.5V19M7.5 19H16.5"
                stroke="#D4AF6A"
                strokeWidth="2"
                strokeLinecap="square"
              />
              <circle cx="19" cy="18.5" r="1.5" fill="#34D399" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-2xl tracking-tight text-lux-primary leading-none">
                TrueBuild
              </span>
              <span className="px-2 py-0.5 text-[9px] font-mono font-semibold uppercase tracking-[0.16em] rounded border border-[#D4AF6A]/35 bg-[#D4AF6A]/10 text-[#D4AF6A]">
                Private Suite
              </span>
            </div>
            <div className="text-xs text-lux-secondary mt-1">
              Sumthin3lse Global · Overseer Ledger Access
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-[#D4AF6A]">
            <Lock className="w-3 h-3" />
            <span>Administrator access</span>
          </div>
          <h1 className="font-display text-4xl text-lux-primary">Sign In to Credit CRM</h1>
          <p className="text-sm text-lux-secondary leading-relaxed">
            Sign in to manage your private workspace.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="crm-login-email"
              className="block text-sm font-medium text-lux-primary mb-2"
            >
              Admin Email
            </label>
            <input
              id="crm-login-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full bg-canvas-base border border-white/[0.1] rounded-xl px-4 py-3.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="crm-login-password"
              className="block text-sm font-medium text-lux-primary mb-2"
            >
              Password
            </label>
            <div className="relative">
            <input
              id="crm-login-password"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full bg-canvas-base border border-white/[0.1] rounded-xl pl-4 pr-14 py-3.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors"
            />
            <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)} className="absolute right-2 top-1/2 -translate-y-1/2 p-3 text-lux-secondary hover:text-white rounded-lg">{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 rounded-xl bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C] font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {submitting ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRight className="w-3.5 h-3.5" />
            )}
            <span>{submitting ? 'Verifying Session...' : 'Sign In'}</span>
          </button>
        </form>

        <div className="pt-3 border-t border-white/[0.06] flex items-center gap-2 text-[11px] text-lux-tertiary">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Restricted workspace. Authorized personnel only.</span>
        </div>
        </div>
      </div>
    </div>
  );
}
