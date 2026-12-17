import React, { useState } from 'react';
import { Lock, Mail, AlertCircle, ShieldCheck, Eye, EyeOff, KeyRound } from 'lucide-react';

interface Props {
  onSuccess: (user: { email: string; role: string; name?: string; workspaceId?: string }) => void;
}

export function LoginGate({ onSuccess }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload: Record<string, string> = mfaChallengeToken
        ? { email, password, totpCode, mfaChallengeToken }
        : { email, password, ...(totpCode ? { totpCode } : {}) };

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (json.mfaRequired && json.mfaChallengeToken) {
        setMfaChallengeToken(json.mfaChallengeToken);
        setError(json.error || 'Enter your 6-digit MFA authenticator code.');
        return;
      }
      if (!res.ok || !json.success) {
        setError(json?.error || 'Invalid credentials');
        return;
      }
      onSuccess({
        email: json.data?.email || email,
        role: json.data?.role || 'admin',
        name: json.data?.name,
        workspaceId: json.data?.workspaceId,
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-[#F4F4F5] flex items-center justify-center p-6 bg-ledger-grid relative">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,175,103,0.12),transparent_60%)]" />
      <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/[0.12] p-8 sm:p-9 shadow-lux-lg space-y-6 relative z-10">
        <div className="space-y-2.5 text-center">
          <div className="w-13 h-13 mx-auto rounded-xl bg-[#D4AF67]/15 border border-[#D4AF67]/45 flex items-center justify-center p-3">
            <ShieldCheck className="w-7 h-7 text-[#D4AF67]" />
          </div>
          <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#D4AF67]">
            TrueBuild 2.0 · Sovereign Credit OS
          </div>
          <h1 className="font-display text-3xl text-[#F4F4F5] tracking-tight">
            Sign In to Credit CRM
          </h1>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Encrypted multi-bureau dispute operations &amp; funding workstation.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-sm flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={submit} className="space-y-5">
          <div>
            <label
              htmlFor="crm-login-email"
              className="block text-xs font-mono uppercase tracking-wider text-zinc-300 mb-2"
            >
              Work Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#D4AF67]/80 absolute left-3.5 top-3.5" />
              <input
                id="crm-login-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@sumthin3lse.com"
                className="w-full rounded-lg bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] pl-10 pr-4 py-3 text-base text-[#F4F4F5] placeholder:text-zinc-500 outline-none transition-colors"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="crm-login-password"
              className="block text-xs font-mono uppercase tracking-wider text-zinc-300 mb-2"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#D4AF67]/80 absolute left-3.5 top-3.5" />
              <input
                id="crm-login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter staff password"
                className="w-full rounded-lg bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] pl-10 pr-12 py-3 text-base text-[#F4F4F5] placeholder:text-zinc-500 outline-none transition-colors"
              />
              <button
                id="crm-login-toggle-password"
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-2.5 p-1.5 rounded-md text-zinc-400 hover:text-[#D4AF67] transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mfaChallengeToken && (
            <div>
              <label
                htmlFor="crm-login-mfa"
                className="block text-xs font-mono uppercase tracking-wider text-[#D4AF67] mb-2"
              >
                Authenticator Code (MFA)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#D4AF67] absolute left-3.5 top-3.5" />
                <input
                  id="crm-login-mfa"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit code"
                  className="w-full rounded-lg bg-[#09090B] border border-[#D4AF67]/50 focus:border-[#D4AF67] pl-10 pr-4 py-3 text-base font-mono tracking-[0.25em] text-[#F4F4F5] outline-none"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 bg-[#D4AF67] hover:bg-[#E5C47C] disabled:opacity-50 text-[#09090B] rounded-lg font-bold text-sm uppercase tracking-wider transition-colors shadow-glow-gold"
          >
            <span>{submitting ? 'Verifying Session...' : mfaChallengeToken ? 'Verify MFA & Sign In' : 'Sign In'}</span>
          </button>
        </form>

        <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono text-zinc-400">
          <span>AES-256 Encrypted Vault</span>
          <span className="text-[#10B981]">RBAC + TOTP MFA Ready</span>
        </div>
      </div>
    </div>
  );
}
