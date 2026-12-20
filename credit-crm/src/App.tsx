import React, { useState, useEffect } from 'react';
import { Dashboard } from './pages/Dashboard';
import { ClientDetail } from './pages/ClientDetail';
import { NewClient } from './pages/NewClient';
import { Settings } from './pages/Settings';
import { Analytics } from './pages/Analytics';
import { OperationsHub } from './pages/OperationsHub';
import { IntakeForm } from './pages/IntakeForm';
import { LoginGate } from './components/LoginGate';
import type { WorkspaceRecord } from './types/credit';
import {
  LayoutDashboard,
  UserPlus,
  Settings as SettingsIcon,
  BarChart3,
  MessageSquare,
  Activity,
  WifiOff,
  LogOut,
  RefreshCw,
  Link2,
  Check,
} from 'lucide-react';
import { motion, MotionConfig } from 'framer-motion';

export type Page =
  | { name: 'dashboard' }
  | { name: 'client'; id: string }
  | { name: 'new-client' }
  | { name: 'settings' }
  | { name: 'analytics' }
  | { name: 'hub' }
  | { name: 'intake'; token: string }
  | { name: 'portal-auth' };

export default function App() {
  const [page, setPage] = useState<Page>({ name: 'dashboard' });
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [authChecking, setAuthChecking] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authUser, setAuthUser] = useState<{ email: string; role: string; name?: string; workspaceId?: string } | null>(null);
  const [portalClient, setPortalClient] = useState<{
    id: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    company?: string;
  } | null>(null);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [simulatedDispatchAllowed, setSimulatedDispatchAllowed] = useState(false);
  const [workspaceId, setWorkspaceId] = useState<string>('ALL');
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [copiedPortalUrl, setCopiedPortalUrl] = useState(false);

  // Support both hash routes (#/portal, #/client-login) and direct path routes (/client-login, /portal)
  useEffect(() => {
    const resolvePageFromLocation = (): Page => {
      const hash = window.location.hash;
      const cleanHash = hash.split('?')[0];
      if (cleanHash.startsWith('#/client/')) {
        return { name: 'client', id: cleanHash.replace('#/client/', '') };
      }
      if (cleanHash.startsWith('#/intake/')) {
        return { name: 'intake', token: cleanHash.replace('#/intake/', '') };
      }
      if (cleanHash.startsWith('#/portal/')) {
        return { name: 'intake', token: cleanHash.replace('#/portal/', '') };
      }
      if (cleanHash === '#/portal' || cleanHash === '#/client-login') {
        return { name: 'portal-auth' };
      }
      if (cleanHash === '#/new' || cleanHash === '#/new-client') {
        return { name: 'new-client' };
      }
      if (cleanHash === '#/settings') {
        return { name: 'settings' };
      }
      if (cleanHash === '#/analytics') {
        return { name: 'analytics' };
      }
      if (cleanHash === '#/hub') {
        return { name: 'hub' };
      }

      const cleanPath = window.location.pathname.replace(/\/+$/, '') || '/';
      if (cleanPath === '/portal' || cleanPath === '/client-login') {
        return { name: 'portal-auth' };
      }
      if (cleanPath.startsWith('/portal/')) {
        return { name: 'intake', token: cleanPath.replace('/portal/', '') };
      }
      if (cleanPath.startsWith('/intake/')) {
        return { name: 'intake', token: cleanPath.replace('/intake/', '') };
      }
      return { name: 'dashboard' };
    };

    const onHashOrPop = () => {
      setPage(resolvePageFromLocation());
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    onHashOrPop();
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  // Verify live backend health and auth session status
  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (!cancelled) {
          setApiStatus(data?.status === 'healthy' ? 'online' : 'offline');
        }
      })
      .catch(() => {
        if (!cancelled) setApiStatus('offline');
      });

    Promise.all([
      fetch('/api/auth/status')
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .catch(() => null),
      fetch('/api/portal/status')
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([authJson, portalJson]) => {
        if (cancelled) return;
        const data = authJson?.data;
        if (data) {
          const reqAuth = Boolean(data?.authRequired);
          setAuthRequired(reqAuth);
          setAuthenticated(reqAuth ? Boolean(data?.authenticated) : true);
          setAuthUser(data?.user || null);
          setDemoEnabled(Boolean(data?.demoEnabled));
          setSimulatedDispatchAllowed(Boolean(data?.simulatedDispatchAllowed));
        } else {
          setAuthRequired(false);
          setAuthenticated(true);
        }
        const pData = portalJson?.data;
        if (pData?.authenticated && pData?.client) {
          setPortalClient(pData.client);
        } else {
          setPortalClient(null);
        }
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout transport errors
    }
    setAuthenticated(false);
    setAuthUser(null);
  };

  const handlePortalLogout = async () => {
    try {
      await fetch('/api/portal/logout', { method: 'POST' });
    } catch {
      // ignore logout transport errors
    }
    setPortalClient(null);
    window.location.hash = '#/portal';
  };

  const navigate = (p: Page) => {
    let targetHash = '#/';
    if (p.name === 'client') targetHash = `#/client/${p.id}`;
    else if (p.name === 'new-client') targetHash = '#/new';
    else if (p.name === 'settings') targetHash = '#/settings';
    else if (p.name === 'analytics') targetHash = '#/analytics';
    else if (p.name === 'hub') targetHash = '#/hub';
    setPage(p);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    fetch('/api/workspaces')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.success && Array.isArray(j.data)) setWorkspaces(j.data);
      })
      .catch(() => {});
  }, [authenticated]);

  if (page.name === 'intake') {
    return <IntakeForm token={page.token} />;
  }

  if (authChecking) {
    return (
      <div className="min-h-screen bg-canvas-base bg-ledger-grid flex flex-col items-center justify-center gap-3 text-lux-secondary">
        <RefreshCw className="w-5 h-5 animate-spin text-[#D4AF6A]" />
        <span className="text-xs font-mono uppercase tracking-wider">Verifying session...</span>
      </div>
    );
  }

  if (portalClient && (page.name === 'portal-auth' || (authRequired && !authenticated))) {
    return <IntakeForm authenticatedSession onLogout={handlePortalLogout} />;
  }

  if (page.name === 'portal-auth' || (authRequired && !authenticated)) {
    return (
      <LoginGate
        initialMode={page.name === 'portal-auth' ? 'client' : 'staff'}
        onSuccess={(user) => {
          setAuthUser(user);
          setAuthenticated(true);
          if (window.location.pathname === '/portal' || window.location.pathname === '/client-login') {
            window.history.replaceState(null, '', '/#/');
          }
          if (window.location.hash === '#/portal' || window.location.hash === '#/client-login') {
            window.location.hash = '#/';
          }
        }}
        onClientSuccess={(data) => {
          setPortalClient(data.client);
          window.location.hash = '#/portal';
        }}
      />
    );
  }

  const navItems = [
    { id: 'dashboard', label: 'Operations Dashboard', shortLabel: 'Dashboard', icon: LayoutDashboard },
    { id: 'new-client', label: 'Client Intake', shortLabel: 'Intake', icon: UserPlus },
    { id: 'hub', label: 'AI & Comms Hub', shortLabel: 'Hub', icon: MessageSquare },
    { id: 'analytics', label: 'Agency Analytics', shortLabel: 'Analytics', icon: BarChart3 },
    { id: 'settings', label: 'Engine Config', shortLabel: 'Config', icon: SettingsIcon },
  ];

  return (
    <MotionConfig reducedMotion="user">
    <div className="relative min-h-screen bg-canvas-base text-lux-primary overflow-x-hidden flex flex-col">
      {/* Subtle architectural ledger hairline grid + warm top zenith wash */}
      <div className="pointer-events-none fixed inset-0 z-0 bg-ledger-grid opacity-80" />
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-72 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% -15%, rgba(212, 175, 106, 0.08), transparent 70%)',
        }}
      />

      {/* Sovereign Header Rail */}
      <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-[#08090C]/90 backdrop-blur-lux">
        <div className="max-w-[1600px] mx-auto px-4 md:px-8 min-h-[72px] flex items-center justify-between gap-3">
          {/* Geometric Brass Monogram & Brand */}
          <button
            onClick={() => navigate({ name: 'dashboard' })}
            className="flex items-center gap-3.5 group text-left focus:outline-none shrink-0"
          >
            <div className="w-9 h-9 rounded-lg border border-[#D4AF6A]/45 bg-[#101218] flex items-center justify-center shadow-lux-sm group-hover:border-[#D4AF6A] transition-colors">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
                <span className="font-display text-2xl tracking-tight text-lux-primary leading-none group-hover:text-[#E4C484] transition-colors">
                  TrueBuild
                </span>
                <span className="hidden xl:inline px-2 py-0.5 text-[9px] font-mono font-semibold uppercase tracking-[0.16em] rounded border border-[#D4AF6A]/35 bg-[#D4AF6A]/10 text-[#D4AF6A]">
                  Private Suite
                </span>
              </div>
              <div className="hidden sm:block text-xs text-lux-secondary mt-0.5 tracking-wide">
                Sumthin3lse Global · Underwriting &amp; FCRA Ledger
              </div>
            </div>
          </button>

          {/* Desktop Navigation with Crisp Brass Underline Rule */}
          <nav className="hidden lg:flex items-center gap-1 h-full" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = page.name === item.id || (page.name === "client" && item.id === "dashboard");
              return (
                <button
                  key={item.id}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => navigate({ name: item.id as any })}
                  className={`relative h-full px-3.5 flex items-center gap-2 text-xs font-medium tracking-wide transition-colors ${
                    isActive
                      ? 'text-[#E4C484]'
                      : 'text-slate-400 hover:text-lux-primary'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#D4AF6A]' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                  {isActive && (
                    <motion.div
                      layoutId="activeNavUnderline"
                      className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#D4AF6A]"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Real API Status Indicator, Workspaces, Role & Sign Out */}
          <div className="flex items-center gap-2 shrink-0">
            {workspaces.length > 0 && (
              <select
                aria-label="Active Workspace"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value)}
                className="hidden sm:block px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#141418] text-[11px] font-mono text-[#F4F4F5] focus:outline-none focus:border-[#D4AF67]"
              >
                <option value="ALL">All Workspaces</option>
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            )}
            {authUser?.role && (
              <span
                className={`hidden md:inline-block px-2 py-1 rounded border text-[10px] font-mono uppercase ${
                  authUser.role === 'readonly_auditor'
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#F59E0B]'
                    : 'bg-[#D4AF67]/15 border-[#D4AF67]/30 text-[#D4AF67]'
                }`}
              >
                {authUser.role}
              </span>
            )}
            {apiStatus === 'offline' ? (
              <div
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-[11px] font-mono text-amber-300"
                role="status" aria-label="API Offline" title="Backend API unavailable. Check the deployed service."
              >
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden xl:inline">API Offline</span>
              </div>
            ) : (
              <div role="status" aria-label={apiStatus === "online" ? "Engine Connected" : "Connecting"} className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-surface-subtle text-[11px] font-mono text-slate-300">
                <Activity
                  className={`w-3.5 h-3.5 ${
                    apiStatus === 'online' ? 'text-emerald-400' : 'text-slate-400 animate-pulse'
                  }`}
                />
                <span className="hidden xl:inline">{apiStatus === 'online' ? 'Engine Connected' : 'Connecting…'}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/client-login`;
                navigator.clipboard?.writeText(url).catch(() => {});
                setCopiedPortalUrl(true);
                setTimeout(() => setCopiedPortalUrl(false), 2000);
              }}
              title="Copy direct Client Portal Login & Upload URL (/client-login)"
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[11px] font-mono text-[#10B981] transition-colors"
            >
              {copiedPortalUrl ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>{copiedPortalUrl ? 'Copied /client-login' : 'Client Login Link'}</span>
            </button>
            {authRequired && (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign Out"
                title={authUser?.email ? `Signed in as ${authUser.email}` : 'Sign Out'}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-surface-subtle hover:border-[#D4AF6A]/45 text-[11px] font-mono text-slate-300 hover:text-white transition-colors"
              >
                <LogOut className="w-3.5 h-3.5 text-[#D4AF6A]" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <nav aria-label="Mobile navigation" className="flex lg:hidden items-center gap-1 overflow-x-auto px-4 pb-2.5 pt-1 border-t border-white/[0.05] scrollbar-thin">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = page.name === item.id || (page.name === "client" && item.id === "dashboard");
            return (
              <button
                key={item.id}
                aria-current={isActive ? "page" : undefined}
                onClick={() => navigate({ name: item.id as any })}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5 border transition-colors ${
                  isActive
                    ? 'border-[#D4AF6A]/45 bg-[#D4AF6A]/10 text-[#E4C484]'
                    : 'border-white/[0.06] bg-surface-subtle text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Viewport */}
      <main id="main-content" className="relative z-10 flex-1 min-w-0 overflow-auto">
        <motion.div
          key={page.name + (page.name === 'client' ? page.id : '')}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="w-full h-full"
        >
          {page.name === 'dashboard' && (
            <Dashboard
              navigate={navigate}
              apiStatus={apiStatus}
              demoEnabled={demoEnabled}
              workspaceId={workspaceId}
            />
          )}
          {page.name === 'analytics' && (
            <Analytics
              workspaceId={workspaceId}
              onWorkspaceChange={setWorkspaceId}
              userRole={authUser?.role || 'admin'}
            />
          )}
          {page.name === 'hub' && (
            <OperationsHub
              workspaceId={workspaceId}
              userRole={authUser?.role || 'admin'}
              navigate={navigate}
            />
          )}
          {page.name === 'client' && (
            <ClientDetail
              clientId={page.id}
              navigate={navigate}
              demoEnabled={demoEnabled}
            />
          )}
          {page.name === 'new-client' && <NewClient navigate={navigate} />}
          {page.name === 'settings' && (
            <Settings simulatedDispatchAllowed={simulatedDispatchAllowed} />
          )}
        </motion.div>
      </main>
    </div>
    </MotionConfig>
  );
}
