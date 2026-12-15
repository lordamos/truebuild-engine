import React, { useState } from 'react';
import { Lock, ArrowRight, RefreshCw, ShieldCheck, AlertCircle } from 'lucide-react';

interface Props {
  onSuccess: (user: { email: string; role: string }) => void;
}

export function LoginGate({ onSuccess }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <div className="relative min-h-screen bg-canvas-base bg-ledger-grid text-lux-primary flex items-center justify-center p-4">
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-80 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% -15%, rgba(212, 175, 106, 0.10), transparent 70%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl bg-surface-subtle border border-white/[0.1] p-7 md:p-8 shadow-lux-lg space-y-6">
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
            <div className="text-[11px] text-lux-secondary mt-0.5">
              Sumthin3lse Global · Overseer Ledger Access
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-[#D4AF6A]">
            <Lock className="w-3 h-3" />
            <span>Authenticated Console</span>
          </div>
          <h1 className="font-display text-2xl text-lux-primary">Sign In to Credit CRM</h1>
          <p className="text-xs text-lux-secondary">
            Enter administrator credentials configured for this deployment.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="crm-login-email"
              className="block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider"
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
              placeholder="admin@sumthin3lse.com"
              className="w-full bg-canvas-base border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="crm-login-password"
              className="block text-[10px] font-mono font-medium text-lux-secondary mb-1.5 uppercase tracking-wider"
            >
              Password
            </label>
            <input
              id="crm-login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full bg-canvas-base border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF6A]/65 transition-colors"
            />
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
            className="w-full py-2.5 rounded-lg bg-[#D4AF6A] hover:bg-[#E4C484] text-[#08090C] font-semibold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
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
          <span>Encrypted HTTP-only session cookie · FCRA &amp; PII protected</span>
        </div>
      </div>
    </div>
  );
}
