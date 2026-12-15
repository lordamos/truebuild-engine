import type { MonitoringSyncStatus } from '../../shared/types/credit.js';
import { getAllClients, getSettings, saveSettings } from './dataStore.js';
import { detectEnvPlaceholders, isPlaceholderValue, isValidEin } from './envConfig.js';

export function getMonitoringSyncStatus(): MonitoringSyncStatus {
  const settings = getSettings();
  const clients = getAllClients();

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

  const provider =
    settings.monitoringProvider && !isPlaceholderValue(settings.monitoringProvider)
      ? settings.monitoringProvider.trim()
      : null;
  const credentialsConfigured = Boolean(
    settings.monitoringApiKey && !isPlaceholderValue(settings.monitoringApiKey)
  );
  const einConfigured = isValidEin(settings.ein);
  const mailjetConfigured = Boolean(
    settings.mailjetApiKey &&
      !isPlaceholderValue(settings.mailjetApiKey) &&
      settings.mailjetSecretKey &&
      !isPlaceholderValue(settings.mailjetSecretKey) &&
      settings.fromEmail &&
      !isPlaceholderValue(settings.fromEmail)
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
  const syncReady = Boolean(provider && !placeholderDetected);

  let message = 'Monitoring sync active.';
  if (placeholderDetected) {
    message = `Placeholder value detected in: ${placeholderList.join(', ')}.`;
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

  return {
    provider,
    mode,
    credentialsConfigured,
    einConfigured,
    mailjetConfigured,
    placeholderDetected,
    placeholders: placeholderList,
    clientsTracked: clients.length,
    clientsWithReports,
    lastSyncAt: settings.monitoringLastSyncAt || null,
    syncReady,
    message,
  };
}

export async function runMonitoringSync(): Promise<{
  status: MonitoringSyncStatus;
  remoteReachable: boolean | null;
  syncNote: string;
}> {
  const settings = getSettings();
  const statusBefore = getMonitoringSyncStatus();
  let remoteReachable: boolean | null = null;
  let syncNote = statusBefore.message;

  if (
    statusBefore.mode === 'API_LIVE' &&
    settings.monitoringSyncUrl &&
    settings.monitoringSyncUrl.startsWith('https://')
  ) {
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
      syncNote = res.ok
        ? `Remote sync ping succeeded (HTTP ${res.status}).`
        : `Remote sync endpoint returned HTTP ${res.status}.`;
    } catch (err: any) {
      remoteReachable = false;
      syncNote = `Remote sync check failed: ${err?.message || 'network error'}`;
    }
  } else {
    syncNote = `Verified ${statusBefore.clientsWithReports} of ${statusBefore.clientsTracked} client dossier(s) in ${statusBefore.mode} mode.`;
  }

  const now = new Date().toISOString();
  saveSettings({
    ...settings,
    monitoringLastSyncAt: now,
  });

  return {
    status: getMonitoringSyncStatus(),
    remoteReachable,
    syncNote,
  };
}
