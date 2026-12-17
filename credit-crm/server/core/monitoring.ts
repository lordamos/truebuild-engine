import type {
  Client,
  CommandCenterMetrics,
  DataIntegrityIssue,
  DataIntegrityReport,
  MonitoringSyncStatus,
} from '../../shared/types/credit.js';
import { isGeneratedSeedEin, validateEin, validateProductionEin } from '../../shared/einGenerator.js';
import { inferApprovalStatus } from '../../shared/disputeLifecycle.js';
import {
  getAllClients,
  getAuthUsers,
  getDispatchEvents,
  getRawStore,
  getSeedRuns,
  getShellRecord,
  saveClient,
} from './dataStore.js';
import { detectEnvPlaceholders, isPlaceholderValue } from './envConfig.js';
import { getClientReadiness, missingServiceMessage } from '../../shared/clientReadiness.js';
import { filterClientsByWorkspace, resolveClientWorkspaceId } from './security.js';

export function computeCommandCenterMetrics(
  clientsInput?: Client[],
  workspaceId?: string
): CommandCenterMetrics {
  const allClients = clientsInput ?? getAllClients();
  const scoped = filterClientsByWorkspace(allClients, workspaceId);
  const nowMs = Date.now();
  const todayIso = new Date(nowMs).toISOString().split('T')[0];

  const activeClientIds: string[] = [];
  const approvalClientIds = new Set<string>();
  const overdueClientIds = new Set<string>();
  const docReviewClientIds = new Set<string>();
  const scoreChangeClientIds = new Set<string>();
  const connectedClientIds = new Set<string>();
  const invoiceClientIds = new Set<string>();

  let disputesAwaitingApproval = 0;
  let responsesOverdue = 0;
  let documentsAwaitingReview = 0;
  let scoreChangesPositive = 0;
  let totalScoreDelta = 0;
  let scoreDeltaSamples = 0;
  let connectedServicesCount = 0;
  let outstandingInvoicesCount = 0;
  let outstandingInvoicesAmount = 0;

  for (const c of scoped) {
    if (c.stage !== 'CLOSED') {
      activeClientIds.push(c.id);
    }

    for (const d of c.disputes || []) {
      if (d.status === 'DELETED') continue;
      if (d.status === 'DRAFT' && inferApprovalStatus(d) === 'PENDING_APPROVAL') {
        disputesAwaitingApproval++;
        approvalClientIds.add(c.id);
      }
      if (d.status === 'SENT' && d.sentAt) {
        const sentDays = Math.floor((nowMs - new Date(d.sentAt).getTime()) / 86400000);
        if (sentDays > 30) {
          responsesOverdue++;
          overdueClientIds.add(c.id);
        }
      }
    }

    for (const dl of c.fcraSession?.investigationDeadlines || []) {
      if (
        (dl.status === 'UNDER_INVESTIGATION' || dl.status === '30_DAYS_EXPIRED') &&
        dl.day30Deadline &&
        dl.day30Deadline < todayIso
      ) {
        responsesOverdue++;
        overdueClientIds.add(c.id);
      }
    }

    const docs = (c.documents || []).filter((doc) => !doc.archived);
    for (const doc of docs) {
      if (doc.reviewStatus !== 'VERIFIED' || (doc.conflicts && doc.conflicts.some((cf) => !cf.resolved))) {
        documentsAwaitingReview++;
        docReviewClientIds.add(c.id);
      }
    }

    const history = c.creditProfile?.scoreHistory || [];
    if (history.length >= 2) {
      const first = history[0];
      const last = history[history.length - 1];
      const avg = (pt: typeof first) => {
        const vals = [pt.equifax, pt.experian, pt.transunion].filter((v): v is number => typeof v === 'number' && v > 0);
        return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      };
      const a0 = avg(first);
      const a1 = avg(last);
      if (a0 !== null && a1 !== null) {
        const delta = Math.round(a1 - a0);
        totalScoreDelta += delta;
        scoreDeltaSamples++;
        if (delta > 0) scoreChangesPositive++;
        if (delta !== 0) scoreChangeClientIds.add(c.id);
      }
    }

    const readiness = getClientReadiness(c);
    const connSum = [readiness.ein, readiness.monitoring, readiness.mailjet, readiness.letterstream].filter(Boolean).length;
    if (connSum > 0) {
      connectedServicesCount += connSum;
      connectedClientIds.add(c.id);
    }

    if (c.invoice && (c.invoice.status === 'PENDING' || c.invoice.status === 'OVERDUE')) {
      outstandingInvoicesCount++;
      outstandingInvoicesAmount += Number(c.invoice.amount || 0);
      invoiceClientIds.add(c.id);
    }
  }

  return {
    workspaceId: workspaceId || 'ALL',
    activeClients: activeClientIds.length,
    disputesAwaitingApproval,
    responsesOverdue,
    documentsAwaitingReview,
    scoreChangesPositive,
    avgScoreDelta: scoreDeltaSamples > 0 ? Math.round(totalScoreDelta / scoreDeltaSamples) : 0,
    connectedServicesCount,
    connectedClientsCount: connectedClientIds.size,
    outstandingInvoicesCount,
    outstandingInvoicesAmount,
    filterClientIds: {
      activeClients: activeClientIds,
      disputesAwaitingApproval: Array.from(approvalClientIds),
      responsesOverdue: Array.from(overdueClientIds),
      documentsAwaitingReview: Array.from(docReviewClientIds),
      scoreChanges: Array.from(scoreChangeClientIds),
      connectedServices: Array.from(connectedClientIds),
      outstandingInvoices: Array.from(invoiceClientIds),
    },
  };
}

export function runDataIntegrityAudit(): DataIntegrityReport {
  const store = getRawStore();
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

  if (shell && shell.ein && shell.ein.trim() !== '') {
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

  const seedEinList = [
    ...(store.seedEinRegistry || []),
    ...clients.filter((c) => c.seeded && c.ein).map((c) => c.ein as string),
  ];

  const clientIds = new Set(clients.map((c) => c.id));
  for (const client of clients) {
    if (client.ein && client.ein.trim() !== '') {
      const einRes = client.seeded
        ? validateEin(client.ein)
        : validateProductionEin(client.ein, { allowSeeded: false, extraSeedEins: seedEinList });
      if (!einRes.valid) {
        issues.push({
          severity: 'ERROR',
          entity: 'Client',
          entityId: client.id,
          field: 'ein',
          message: einRes.reason || 'Invalid client EIN',
        });
      } else if (!client.seeded && isGeneratedSeedEin(einRes.formatted, seedEinList)) {
        issues.push({
          severity: 'ERROR',
          entity: 'Client',
          entityId: client.id,
          field: 'ein',
          message: 'Generated test/seed EIN detected on non-seeded live client record.',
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
  const clients = getAllClients();
  const seedRuns = getSeedRuns();
  const dispatchEvents = getDispatchEvents();
  const integrity = runDataIntegrityAudit();

  const placeholders = detectEnvPlaceholders();
  const placeholderDetected = placeholders.length > 0;

  // EIN, monitoring, Mailjet, and LetterStream are per-client signups.
  // Their absence for any client is never a global production blocker.
  const readiness = clients.map(getClientReadiness);
  const clientsWithEin = readiness.filter((r) => r.ein).length;
  const clientsWithMonitoring = readiness.filter((r) => r.monitoring).length;
  const clientsWithMailjet = readiness.filter((r) => r.mailjet).length;
  const clientsWithLetterstream = readiness.filter((r) => r.letterstream).length;

  const connected = clients.filter((c) => c.serviceConnections?.monitoring?.provider?.trim());
  const provider = connected[0]?.serviceConnections?.monitoring?.provider?.trim() || null;
  const credentialsConfigured = connected.some(
    (c) => c.serviceConnections?.monitoring?.apiKey && !isPlaceholderValue(c.serviceConnections.monitoring.apiKey)
  );
  let mode: MonitoringSyncStatus['mode'] = 'UNCONFIGURED';
  if (connected.length > 0 && credentialsConfigured) mode = 'API_LIVE';
  else if (connected.length > 0) mode = 'REPORT_PARSER';

  const clientsWithReports = clients.filter(
    (c) =>
      (c.creditProfile?.reportText?.trim().length ?? 0) > 0 ||
      (c.creditProfile?.negativeItems?.length ?? 0) > 0
  ).length;

  const blockers: string[] = [];
  if (placeholderDetected) blockers.push(`Placeholder values detected: ${placeholders.join(', ')}`);
  if (!integrity.passed) blockers.push(`Integrity audit flagged ${integrity.issues.length} issue(s)`);

  const productionReady = blockers.length === 0;
  const syncReady = connected.length > 0 && integrity.passed;

  let message = 'App production checks pass. Each client connects their own EIN, monitoring, Mailjet, and LetterStream.';
  if (placeholderDetected) message = `Placeholder value detected in: ${placeholders.join(', ')}.`;
  else if (!integrity.passed) message = `Data integrity check failed with ${integrity.issues.length} error(s).`;
  else if (connected.length === 0) message = 'No client has connected credit monitoring yet. Each client signs up for monitoring themselves and connects their own account.';

  const latestSeed = seedRuns[0] || null;
  const terminalEvents = dispatchEvents.filter((e) => e.eventType !== 'DISPATCH_QUEUED');
  const lastSyncAt = connected
    .map((c) => c.serviceConnections?.monitoring?.lastSyncAt)
    .filter(Boolean)
    .sort()
    .pop() || null;

  return {
    provider,
    mode,
    credentialsConfigured,
    clientsWithEin,
    clientsWithMonitoring,
    clientsWithMailjet,
    clientsWithLetterstream,
    placeholderDetected,
    placeholders,
    clientsTracked: clients.length,
    clientsWithReports,
    lastSyncAt,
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

export async function runMonitoringSync(clientId?: string): Promise<{
  ok: boolean;
  httpStatus: number;
  status: MonitoringSyncStatus;
  remoteReachable: boolean | null;
  syncNote: string;
}> {
  const statusBefore = getMonitoringSyncStatus();
  if (statusBefore.placeholderDetected || !statusBefore.integrity.passed) {
    return { ok: false, httpStatus: 422, status: statusBefore, remoteReachable: null, syncNote: statusBefore.message };
  }

  const clients = getAllClients();
  const targets = clientId ? clients.filter((c) => c.id === clientId) : clients;
  if (clientId && targets.length === 0) {
    return { ok: false, httpStatus: 404, status: statusBefore, remoteReachable: null, syncNote: 'Client not found.' };
  }
  const connected = targets.filter((c) => c.serviceConnections?.monitoring?.provider?.trim());
  if (connected.length === 0) {
    const who = targets[0];
    return {
      ok: false,
      httpStatus: 422,
      status: statusBefore,
      remoteReachable: null,
      syncNote: who
        ? missingServiceMessage(who, 'monitoring')
        : 'No client has connected credit monitoring yet. Each client signs up for monitoring themselves and connects their own account.',
    };
  }

  let remoteReachable: boolean | null = null;
  const notes: string[] = [];
  for (const client of connected) {
    const conn = client.serviceConnections!.monitoring!;
    if (conn.apiKey && !isPlaceholderValue(conn.apiKey)) {
      if (!conn.syncUrl || !conn.syncUrl.startsWith('https://')) {
        return { ok: false, httpStatus: 422, status: statusBefore, remoteReachable: false, syncNote: `${missingServiceMessage(client, 'monitoring')} A https sync URL is required for live API sync.` };
      }
      try {
        const res = await fetch(conn.syncUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${conn.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        remoteReachable = res.ok;
        if (!res.ok) {
          return { ok: false, httpStatus: 502, status: statusBefore, remoteReachable: false, syncNote: `Remote monitoring sync endpoint returned HTTP ${res.status}.` };
        }
        notes.push(`Remote monitoring sync succeeded for client ${client.id} (HTTP ${res.status}).`);
      } catch (err: any) {
        return { ok: false, httpStatus: 502, status: statusBefore, remoteReachable: false, syncNote: `Remote monitoring sync failed: ${err?.message || 'network error'}` };
      }
    } else {
      notes.push(`Verified client ${client.id} dossier under ${conn.provider} (report ingestion mode).`);
    }
    conn.lastSyncAt = new Date().toISOString();
    saveClient(client);
  }

  return { ok: true, httpStatus: 200, status: getMonitoringSyncStatus(), remoteReachable, syncNote: notes.join(' ') };
}
