import type {
  DataIntegrityIssue,
  DataIntegrityReport,
  MonitoringSyncStatus,
} from '../../shared/types/credit.js';
import { validateEin } from '../../shared/einGenerator.js';
import {
  getAllClients,
  getAuthUsers,
  getDispatchEvents,
  getRawStore,
  getSeedRuns,
  getSettings,
  getShellRecord,
  saveSettings,
} from './dataStore.js';
import { detectEnvPlaceholders, isPlaceholderValue } from './envConfig.js';

export function runDataIntegrityAudit(): DataIntegrityReport {
  const store = getRawStore();
  const settings = getSettings();
  const shell = getShellRecord();
  const users = getAuthUsers();
  const clients = getAllClients();
  const seedRuns = getSeedRuns();
  const dispatchEvents = getDispatchEvents();
  const issues: DataIntegrityIssue[] = [];

  for (const envKey of detectEnvPlaceholders()) {
    issues.push({
      severity: 'ERROR',
      entity: 'EnvVar',
      entityId: envKey,
      field: envKey,
      message: `Environment variable ${envKey} contains a placeholder value.`,
    });
  }

  if (shell) {
    const einRes = validateEin(shell.ein);
    if (!einRes.valid) {
      issues.push({
        severity: 'ERROR',
        entity: 'ShellEntity',
        entityId: shell.id,
        field: 'ein',
        message: einRes.reason || 'Invalid shell EIN',
      });
    }
  }

  if (settings.ein && settings.ein.trim() !== '') {
    const einRes = validateEin(settings.ein);
    if (!einRes.valid) {
      issues.push({
        severity: 'ERROR',
        entity: 'Settings',
        entityId: 'provider-settings',
        field: 'ein',
        message: einRes.reason || 'Invalid settings EIN',
      });
    }
  }

  const userIds = new Set(users.map((u) => u.id));
  for (const user of users) {
    if (!user.email || !user.passwordHash) {
      issues.push({
        severity: 'ERROR',
        entity: 'AuthUser',
        entityId: user.id || 'unknown',
        field: 'passwordHash',
        message: 'Auth user is missing email or passwordHash.',
      });
    }
    if (shell && user.shellId !== shell.id) {
      issues.push({
        severity: 'ERROR',
        entity: 'AuthUser',
        entityId: user.id,
        field: 'shellId',
        message: `Auth user shellId (${user.shellId}) does not match shell (${shell.id}).`,
      });
    }
  }

  const clientIds = new Set(clients.map((c) => c.id));
  for (const client of clients) {
    if (client.ein && client.ein.trim() !== '') {
      const einRes = validateEin(client.ein);
      if (!einRes.valid) {
        issues.push({
          severity: 'ERROR',
          entity: 'Client',
          entityId: client.id,
          field: 'ein',
          message: einRes.reason || 'Invalid client EIN',
        });
      }
    }
    if (shell && client.shellId && client.shellId !== shell.id) {
      issues.push({
        severity: 'ERROR',
        entity: 'Client',
        entityId: client.id,
        field: 'shellId',
        message: `Client shellId (${client.shellId}) does not match shell (${shell.id}).`,
      });
    }
    if (client.ownerUserId && !userIds.has(client.ownerUserId)) {
      issues.push({
        severity: 'ERROR',
        entity: 'Client',
        entityId: client.id,
        field: 'ownerUserId',
        message: `Client ownerUserId (${client.ownerUserId}) references missing auth user.`,
      });
    }
    if (client.invoice && client.invoice.clientId !== client.id) {
      issues.push({
        severity: 'ERROR',
        entity: 'Invoice',
        entityId: client.invoice.id,
        field: 'clientId',
        message: `Invoice clientId (${client.invoice.clientId}) mismatches client (${client.id}).`,
      });
    }
    for (const letter of client.disputes || []) {
      if (letter.clientId !== client.id) {
        issues.push({
          severity: 'ERROR',
          entity: 'DisputeLetter',
          entityId: letter.id,
          field: 'clientId',
          message: `Dispute letter clientId (${letter.clientId}) mismatches client (${client.id}).`,
        });
      }
    }
  }

  for (const evt of dispatchEvents) {
    if (!evt.correlationId || !evt.timestamp) {
      issues.push({
        severity: 'ERROR',
        entity: 'DispatchEvent',
        entityId: evt.id,
        field: 'correlationId',
        message: 'Dispatch event missing correlationId or timestamp.',
      });
    }
    if (evt.clientId && evt.clientId !== 'SYSTEM' && !clientIds.has(evt.clientId)) {
      issues.push({
        severity: 'WARN',
        entity: 'DispatchEvent',
        entityId: evt.id,
        field: 'clientId',
        message: `Dispatch event references non-present client ${evt.clientId}.`,
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'ERROR');
  return {
    passed: !hasErrors,
    checkedAt: new Date().toISOString(),
    counts: {
      shells: shell ? 1 : 0,
      users: users.length,
      clients: clients.length,
      seedRuns: (store.seedRuns ?? seedRuns).length,
      dispatchEvents: (store.dispatchEvents ?? dispatchEvents).length,
    },
    issues,
  };
}

export function getMonitoringSyncStatus(): MonitoringSyncStatus {
  const settings = getSettings();
  const clients = getAllClients();
  const seedRuns = getSeedRuns();
  const dispatchEvents = getDispatchEvents();
  const integrity = runDataIntegrityAudit();

  const placeholders = new Set<string>(detectEnvPlaceholders());
  if (settings.ein && isPlaceholderValue(settings.ein)) placeholders.add('ein');
  if (settings.monitoringProvider && isPlaceholderValue(settings.monitoringProvider)) {
    placeholders.add('monitoringProvider');
  }
  if (settings.monitoringApiKey && isPlaceholderValue(settings.monitoringApiKey)) {
    placeholders.add('monitoringApiKey');
  }
  if (settings.mailjetApiKey && isPlaceholderValue(settings.mailjetApiKey)) {
    placeholders.add('mailjetApiKey');
  }
  if (settings.letterstreamApiKey && isPlaceholderValue(settings.letterstreamApiKey)) {
    placeholders.add('letterstreamApiKey');
  }

  const provider =
    settings.monitoringProvider && !isPlaceholderValue(settings.monitoringProvider)
      ? settings.monitoringProvider.trim()
      : null;
  const credentialsConfigured = Boolean(
    settings.monitoringApiKey && !isPlaceholderValue(settings.monitoringApiKey)
  );
  const einConfigured = validateEin(settings.ein).valid;
  const mailjetConfigured = Boolean(
    settings.mailjetApiKey &&
      !isPlaceholderValue(settings.mailjetApiKey) &&
      settings.mailjetSecretKey &&
      !isPlaceholderValue(settings.mailjetSecretKey) &&
      settings.fromEmail &&
      !isPlaceholderValue(settings.fromEmail)
  );
  const letterstreamConfigured = Boolean(
    settings.letterstreamApiKey &&
      !isPlaceholderValue(settings.letterstreamApiKey)
  );

  const clientsWithReports = clients.filter(
    (c) =>
      (c.creditProfile?.reportText?.trim().length ?? 0) > 0 ||
      (c.creditProfile?.negativeItems?.length ?? 0) > 0
  ).length;

  let mode: MonitoringSyncStatus['mode'] = 'UNCONFIGURED';
  if (provider && credentialsConfigured) mode = 'API_LIVE';
  else if (provider) mode = 'REPORT_PARSER';

  const placeholderList = Array.from(placeholders);
  const placeholderDetected = placeholderList.length > 0;
  const syncReady = Boolean(provider && !placeholderDetected && integrity.passed);

  const blockers: string[] = [];
  if (!einConfigured) blockers.push('COMPANY_EIN missing or invalid');
  if (!provider) blockers.push('MONITORING_PROVIDER missing');
  if (provider && !credentialsConfigured) blockers.push('MONITORING_API_KEY missing for live API sync');
  if (!mailjetConfigured) blockers.push('Mailjet credentials / MAILJET_FROM_EMAIL missing');
  if (!letterstreamConfigured) blockers.push('LetterStream live API credentials missing');
  if (placeholderDetected) blockers.push(`Placeholder values detected: ${placeholderList.join(', ')}`);
  if (!integrity.passed) blockers.push(`Integrity audit flagged ${integrity.issues.length} issue(s)`);

  const productionReady =
    einConfigured &&
    Boolean(provider) &&
    mailjetConfigured &&
    letterstreamConfigured &&
    !placeholderDetected &&
    integrity.passed;

  let message = 'Monitoring sync active.';
  if (placeholderDetected) {
    message = `Placeholder value detected in: ${placeholderList.join(', ')}.`;
  } else if (!integrity.passed) {
    message = `Data integrity check failed with ${integrity.issues.length} error(s).`;
  } else if (!provider && !einConfigured) {
    message =
      'Configure MONITORING_PROVIDER and COMPANY_EIN in environment or System Settings.';
  } else if (!provider) {
    message = 'Configure MONITORING_PROVIDER in environment or System Settings.';
  } else if (!einConfigured) {
    message = `Monitoring provider (${provider}) active; COMPANY_EIN still needs a valid 9-digit EIN.`;
  } else if (mode === 'REPORT_PARSER') {
    message = `Provider ${provider} active in tri-merge report ingestion mode (add MONITORING_API_KEY for automated API pull).`;
  } else {
    message = `Provider ${provider} configured with live API credentials and valid EIN.`;
  }

  const latestSeed = seedRuns[0] || null;
  const terminalEvents = dispatchEvents.filter((e) => e.eventType !== 'DISPATCH_QUEUED');

  return {
    provider,
    mode,
    credentialsConfigured,
    einConfigured,
    mailjetConfigured,
    letterstreamConfigured,
    placeholderDetected,
    placeholders: placeholderList,
    clientsTracked: clients.length,
    clientsWithReports,
    lastSyncAt: settings.monitoringLastSyncAt || null,
    syncReady,
    productionReady,
    blockers,
    seedSummary: {
      totalRuns: seedRuns.length,
      lastRunAt: latestSeed?.completedAt || null,
      lastStatus: latestSeed?.status || null,
      lastIntegrityPassed: latestSeed ? latestSeed.integrityPassed : null,
    },
    dispatchSummary: {
      totalEvents: terminalEvents.length,
      liveSent: terminalEvents.filter((e) => e.eventType === 'DISPATCH_SENT').length,
      simulated: terminalEvents.filter((e) => e.eventType === 'DISPATCH_SIMULATED').length,
      failed: terminalEvents.filter((e) => e.eventType === 'DISPATCH_FAILED').length,
      lastEventAt: dispatchEvents[0]?.timestamp || null,
    },
    integrity,
    message,
  };
}

export async function runMonitoringSync(): Promise<{
  ok: boolean;
  httpStatus: number;
  status: MonitoringSyncStatus;
  remoteReachable: boolean | null;
  syncNote: string;
}> {
  const settings = getSettings();
  const statusBefore = getMonitoringSyncStatus();

  if (statusBefore.placeholderDetected) {
    return {
      ok: false,
      httpStatus: 422,
      status: statusBefore,
      remoteReachable: null,
      syncNote: statusBefore.message,
    };
  }
  if (!statusBefore.integrity.passed) {
    return {
      ok: false,
      httpStatus: 422,
      status: statusBefore,
      remoteReachable: null,
      syncNote: statusBefore.message,
    };
  }
  if (statusBefore.mode === 'UNCONFIGURED') {
    return {
      ok: false,
      httpStatus: 422,
      status: statusBefore,
      remoteReachable: null,
      syncNote: 'Monitoring provider is unconfigured. Set MONITORING_PROVIDER before syncing.',
    };
  }

  let remoteReachable: boolean | null = null;
  let syncNote = statusBefore.message;

  if (statusBefore.mode === 'API_LIVE') {
    if (!settings.monitoringSyncUrl || !settings.monitoringSyncUrl.startsWith('https://')) {
      return {
        ok: false,
        httpStatus: 422,
        status: statusBefore,
        remoteReachable: false,
        syncNote: 'MONITORING_SYNC_URL (https://...) is required for live API monitoring sync.',
      };
    }

    try {
      const res = await fetch(settings.monitoringSyncUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${settings.monitoringApiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      remoteReachable = res.ok;
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: 502,
          status: statusBefore,
          remoteReachable: false,
          syncNote: `Remote monitoring sync endpoint returned HTTP ${res.status}.`,
        };
      }
      syncNote = `Remote monitoring sync succeeded (HTTP ${res.status}).`;
    } catch (err: any) {
      return {
        ok: false,
        httpStatus: 502,
        status: statusBefore,
        remoteReachable: false,
        syncNote: `Remote monitoring sync failed: ${err?.message || 'network error'}`,
      };
    }
  } else {
    syncNote = `Verified ${statusBefore.clientsWithReports} of ${statusBefore.clientsTracked} client dossier(s) under ${statusBefore.provider} (${statusBefore.mode}).`;
  }

  const now = new Date().toISOString();
  saveSettings({
    ...settings,
    monitoringLastSyncAt: now,
  });

  return {
    ok: true,
    httpStatus: 200,
    status: getMonitoringSyncStatus(),
    remoteReachable,
    syncNote,
  };
}
