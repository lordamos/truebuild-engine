import React, { useState } from 'react';
import { Lock, Mail, RefreshCw, ShieldCheck, AlertCircle, Eye, EyeOff, FileText, Activity, KeyRound, UserPlus, User } from 'lucide-react';

interface Props {
  onSuccess: (user: { email: string; role: string; name?: string; workspaceId?: string }) => void;
  onClientSuccess?: (clientAuth: { token: string; intakeToken: string; client: any }) => void;
  initialMode?: 'staff' | 'client';
}

export function LoginGate({ onSuccess, onClientSuccess, initialMode = 'staff' }: Props) {
  const [portalMode, setPortalMode] = useState<'staff' | 'client'>(initialMode);
  const [clientTab, setClientTab] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Client self-service state
  const [cFirstName, setCFirstName] = useState('');
  const [cLastName, setCLastName] = useState('');
  const [cCompanyName, setCCompanyName] = useState('');
  const [cPlan, setCPlan] = useState<'A' | 'B'>('B');
  const [cEmail, setCEmail] = useState('');
  const [cPassword, setCPassword] = useState('');
  const [cShowPassword, setCShowPassword] = useState(false);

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

  const submitClientAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const endpoint = clientTab === 'register' ? '/api/portal/register' : '/api/portal/login';
      const payload =
        clientTab === 'register'
          ? {
              firstName: cFirstName,
              lastName: cLastName,
              email: cEmail,
              password: cPassword,
              companyName: cCompanyName,
              plan: cPlan,
            }
          : { email: cEmail, password: cPassword };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json?.error || 'Unable to access Client Portal.');
        return;
      }
      if (onClientSuccess) {
        onClientSuccess(json.data);
      } else if (json.data?.intakeToken) {
        window.location.hash = `#/intake/${json.data.intakeToken}`;
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to reach Client Portal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="truebuild-login relative min-h-screen bg-[#09090B] text-[#F4F4F5] flex items-center justify-center p-5 md:p-10">
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-80 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% -15%, rgba(212, 175, 103, 0.12), transparent 70%)',
        }}
      />

      <div className="relative z-10 w-full max-w-6xl grid lg:grid-cols-2 rounded-3xl overflow-hidden border border-white/[0.12] bg-[#141418] shadow-lux-lg">
        <section className="hidden lg:flex flex-col justify-between p-10 xl:p-14 border-r border-white/[0.08] login-brand-panel">
          <div>
            <div className="text-sm tracking-wide text-[#E5C47C] font-semibold">Sumthin3lse Global Solutions</div>
            {portalMode === 'client' ? (
              <>
                <h2 className="font-display text-5xl xl:text-6xl leading-[0.98] mt-12 max-w-md text-[#F4F4F5]">Your credit file.<br />Accelerated.</h2>
                <p className="text-base text-zinc-300 mt-5 max-w-sm leading-relaxed">Sign in or register to upload your Credit Report, Driver&apos;s License, and optional Company Info inside one encrypted client vault.</p>
              </>
            ) : (
              <>
                <h2 className="font-display text-6xl leading-[0.98] mt-12 max-w-md text-[#F4F4F5]">Credit operations.<br />In focus.</h2>
                <p className="text-base text-zinc-300 mt-5 max-w-sm leading-relaxed">A private TrueBuild 2.0 workspace for client records, document intelligence, AI copilot forensics, and dispute management.</p>
              </>
            )}
          </div>
          <div className="space-y-4 mt-10">
            {(portalMode === 'client'
              ? [
                  { icon: FileText, label: '1. Upload Credit Report', detail: 'Auto-extract Equifax, Experian & TransUnion scores & items' },
                  { icon: UserPlus, label: "2. Driver's License & ID", detail: 'AES-256 encrypted identity verification for bureau disputes' },
                  { icon: Activity, label: '3. Company Info (If Applicable)', detail: 'Optional LLC / EIN setup & Net-30 corporate credit builder' },
                ]
              : [
                  { icon: FileText, label: 'Client documents', detail: 'Encrypted intake, OCR extraction & conflict alerts' },
                  { icon: Activity, label: 'Credit operations', detail: 'Central command center & 9-stage dispute tracking' },
                  { icon: ShieldCheck, label: 'Restricted access', detail: 'RBAC staff permissions & TOTP MFA protection' },
                ]
            ).map(({ icon: Icon, label, detail }) => (
              <div key={label} className="flex items-center gap-4 border-t border-white/[0.09] pt-4">
                <Icon className="w-5 h-5 text-[#D4AF67]" />
                <div><div className="text-sm font-semibold text-[#F4F4F5]">{label}</div><div className="text-sm text-zinc-400">{detail}</div></div>
              </div>
            ))}
          </div>
        </section>

        <div className="w-full max-w-xl mx-auto p-6 sm:p-9 lg:p-11 space-y-5">
          <div className="flex items-center gap-3.5 pb-5 border-b border-white/[0.08]">
            <div className="w-10 h-10 rounded-lg border border-[#D4AF67]/45 bg-[#09090B] flex items-center justify-center shadow-lux-sm shrink-0">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M4 5.5H20M12 5.5V19M7.5 19H16.5"
                  stroke="#D4AF67"
                  strokeWidth="2"
                  strokeLinecap="square"
                />
                <circle cx="19" cy="18.5" r="1.5" fill="#10B981" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display text-2xl tracking-tight text-[#F4F4F5] leading-none">
                  TrueBuild 2.0
                </span>
                <span className="px-2 py-0.5 text-[9px] font-mono font-semibold uppercase tracking-[0.16em] rounded border border-[#D4AF67]/35 bg-[#D4AF67]/10 text-[#D4AF67]">
                  Private Suite
                </span>
              </div>
              <div className="text-xs text-zinc-400 mt-1">
                Sumthin3lse Global · Overseer Ledger Access
              </div>
            </div>
          </div>

          {/* Access Mode Switcher: Staff/Admin vs Self-Service Client Portal */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#09090B] border border-white/[0.1]">
            <button
              id="tab-staff-login"
              type="button"
              onClick={() => {
                setPortalMode('staff');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                portalMode === 'staff'
                  ? 'bg-[#D4AF67] text-[#09090B]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Staff / Admin</span>
            </button>
            <button
              id="tab-client-portal"
              type="button"
              onClick={() => {
                setPortalMode('client');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                portalMode === 'client'
                  ? 'bg-[#D4AF67] text-[#09090B]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Client Portal</span>
            </button>
          </div>

          {portalMode === 'staff' ? (
          <>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-[#D4AF67]">
              <Lock className="w-3 h-3" />
              <span>Administrator access</span>
            </div>
            <h1 className="font-display text-4xl text-[#F4F4F5]">Sign In to Credit CRM</h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Sign in to manage your encrypted workspace.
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
              className="block text-sm font-medium text-[#F4F4F5] mb-2"
            >
              Work Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#D4AF67]/80 absolute left-3.5 top-4" />
              <input
                id="crm-login-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@sumthin3lse.com"
                className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] pl-10 pr-4 py-3.5 text-base text-[#F4F4F5] placeholder:text-zinc-500 outline-none transition-colors"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="crm-login-password"
              className="block text-sm font-medium text-[#F4F4F5] mb-2"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#D4AF67]/80 absolute left-3.5 top-4" />
              <input
                id="crm-login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] pl-10 pr-14 py-3.5 text-base text-[#F4F4F5] placeholder:text-zinc-500 outline-none transition-colors"
              />
              <button
                id="crm-login-toggle-password"
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-3 text-zinc-400 hover:text-[#D4AF67] rounded-lg transition-colors"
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
            className="w-full py-3.5 rounded-xl bg-[#D4AF67] hover:bg-[#E5C47C] text-[#09090B] font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-glow-gold"
          >
            {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{submitting ? 'Verifying Session...' : mfaChallengeToken ? 'Verify MFA & Sign In' : 'Sign In'}</span>
          </button>
        </form>
        </>
        ) : (
        <>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-[#10B981]">
              <UserPlus className="w-3 h-3" />
              <span>Client Credit-Building Portal</span>
            </div>
            <h1 className="font-display text-3xl text-[#F4F4F5]">
              {clientTab === 'register' ? 'Create Your Credit Account' : 'Client Portal Sign In'}
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Sign in or create an account to upload your Credit Report, Driver&apos;s License / ID, and Company Info (if applicable).
            </p>
          </div>

          <div className="flex gap-2 text-xs">
            <button
              id="client-tab-signin"
              type="button"
              onClick={() => { setClientTab('signin'); setError(null); }}
              className={`flex-1 py-2 rounded-lg border font-medium ${
                clientTab === 'signin'
                  ? 'border-[#D4AF67] bg-[#D4AF67]/15 text-[#D4AF67]'
                  : 'border-white/[0.1] bg-[#09090B] text-zinc-400'
              }`}
            >
              Existing Client Sign In
            </button>
            <button
              id="client-tab-register"
              type="button"
              onClick={() => { setClientTab('register'); setError(null); }}
              className={`flex-1 py-2 rounded-lg border font-medium ${
                clientTab === 'register'
                  ? 'border-[#D4AF67] bg-[#D4AF67]/15 text-[#D4AF67]'
                  : 'border-white/[0.1] bg-[#09090B] text-zinc-400'
              }`}
            >
              New Client Sign Up
            </button>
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

          <form onSubmit={submitClientAuth} className="space-y-4">
            {clientTab === 'register' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="client-reg-first" className="block text-xs font-medium text-zinc-300 mb-1.5">First Name</label>
                    <input
                      id="client-reg-first"
                      type="text"
                      required
                      value={cFirstName}
                      onChange={(e) => setCFirstName(e.target.value)}
                      placeholder="Jordan"
                      className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3.5 py-2.5 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="client-reg-last" className="block text-xs font-medium text-zinc-300 mb-1.5">Last Name</label>
                    <input
                      id="client-reg-last"
                      type="text"
                      required
                      value={cLastName}
                      onChange={(e) => setCLastName(e.target.value)}
                      placeholder="Taylor"
                      className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3.5 py-2.5 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="client-reg-company" className="block text-xs font-medium text-zinc-300 mb-1.5">Company / LLC Name (If Applicable)</label>
                    <input
                      id="client-reg-company"
                      type="text"
                      value={cCompanyName}
                      onChange={(e) => setCCompanyName(e.target.value)}
                      placeholder="Optional — leave blank if personal"
                      className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3.5 py-2.5 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="client-reg-plan" className="block text-xs font-medium text-zinc-300 mb-1.5">Program Track</label>
                    <select
                      id="client-reg-plan"
                      value={cPlan}
                      onChange={(e) => setCPlan(e.target.value as 'A' | 'B')}
                      className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3 py-2.5 text-sm text-[#F4F4F5] outline-none"
                    >
                      <option value="B">Funding + Credit ($1,500)</option>
                      <option value="A">Credit Repair ($1,000)</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="client-portal-email" className="block text-xs font-medium text-zinc-300 mb-1.5">Email Address</label>
              <input
                id="client-portal-email"
                type="email"
                required
                value={cEmail}
                onChange={(e) => setCEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3.5 py-3 text-sm text-[#F4F4F5] outline-none"
              />
            </div>

            <div>
              <label htmlFor="client-portal-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
                {clientTab === 'register' ? 'Create Password (8+ chars)' : 'Password (or Invite Token)'}
              </label>
              <div className="relative">
                <input
                  id="client-portal-password"
                  type={cShowPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                  placeholder={clientTab === 'register' ? 'Choose a strong password' : 'Enter portal password'}
                  className="w-full rounded-xl bg-[#09090B] border border-white/[0.16] focus:border-[#D4AF67] px-3.5 pr-12 py-3 text-sm text-[#F4F4F5] outline-none"
                />
                <button
                  type="button"
                  aria-label={cShowPassword ? 'Hide portal password' : 'Show portal password'}
                  onClick={() => setCShowPassword((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 text-zinc-400 hover:text-[#D4AF67]"
                >
                  {cShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {clientTab === 'register' && cPassword.length > 0 && (() => {
                const strong = cPassword.length >= 10 && /[A-Z]/.test(cPassword) && /\d/.test(cPassword);
                const fair = cPassword.length >= 8;
                return (
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono">
                    <div className="flex gap-1 flex-1 max-w-[140px]">
                      <span className={`h-1 flex-1 rounded ${cPassword.length >= 4 ? 'bg-[#D4AF67]' : 'bg-white/10'}`} />
                      <span className={`h-1 flex-1 rounded ${fair ? 'bg-[#D4AF67]' : 'bg-white/10'}`} />
                      <span className={`h-1 flex-1 rounded ${strong ? 'bg-[#10B981]' : 'bg-white/10'}`} />
                    </div>
                    <span className={strong ? 'text-[#10B981]' : fair ? 'text-[#D4AF67]' : 'text-amber-300'}>
                      {strong ? 'Strong password' : fair ? 'Good — add caps/number' : 'Min 8 characters required'}
                    </span>
                  </div>
                );
              })()}
            </div>

            <button
              id="client-portal-submit"
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 rounded-xl bg-[#10B981] hover:bg-emerald-400 text-[#09090B] font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {submitting
                  ? 'Accessing Portal...'
                  : clientTab === 'register'
                  ? 'Create Account & Upload Documents'
                  : 'Sign In to Client Portal'}
              </span>
            </button>
          </form>
        </>
        )}

        <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
            <span>{portalMode === 'staff' ? 'Restricted workspace. Authorized personnel only.' : 'AES-256 encrypted consumer credit portal.'}</span>
          </div>
          <span className="font-mono text-[#10B981]">RBAC + TOTP MFA Ready</span>
        </div>
        </div>
      </div>
    </div>
  );
}
