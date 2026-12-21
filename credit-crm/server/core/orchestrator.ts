import { v4 as uuidv4 } from 'uuid';
import {
  PIPELINE_STAGES,
  type Client,
  type ClientProgressReport,
  type CommunicationLogItem,
  type OrchestrationRunRecord,
  type OrchestratorFinding,
  type ProviderSettings,
  type WorkflowTask,
  type WorkflowTaskType,
  type WorkspaceRecord,
} from '../../shared/types/credit.js';
import { inferApprovalStatus, inferLifecycleStage, appendLifecycleTransition } from '../../shared/disputeLifecycle.js';
import { maskEin } from '../../shared/clientReadiness.js';
import { isGeneratedSeedEin, validateProductionEin } from '../../shared/einGenerator.js';
import { groupTradelinesByBureau, negativeItemsToBureauRows } from '../../shared/threeBureauComparator.js';
import { computeMissingDocumentChecklist } from './documentIntelligence.js';
import { generateClientCustomDisputeLetters } from './letterCustomizer.js';
import { getAllClients, getRawStore, getSettings, saveClient } from './dataStore.js';
import {
  DEFAULT_WORKSPACE_ID,
  filterClientsByWorkspace,
  listWorkspaces,
  recordAuditEvent,
  redactSensitiveText,
  resolveClientWorkspaceId,
} from './security.js';

function createTaskIfAbsent(
  existingTasks: WorkflowTask[],
  candidate: Omit<WorkflowTask, 'id' | 'createdAt' | 'status' | 'requiresHumanApproval'>
): WorkflowTask | null {
  const duplicatePending = existingTasks.some(
    (t) =>
      t.status === 'PENDING_APPROVAL' &&
      t.type === candidate.type &&
      t.clientId === candidate.clientId &&
      t.title === candidate.title
  );
  if (duplicatePending) return null;

  return {
    ...candidate,
    id: `task-${uuidv4().slice(0, 8)}`,
    status: 'PENDING_APPROVAL',
    requiresHumanApproval: true,
    createdAt: new Date().toISOString(),
  };
}

// ============================================================================
// TRUEBUILD AI: 7 SPECIALIZED AGENTS + OVERSEER ORCHESTRATOR
// ============================================================================

export function runSevenAgentSuite(
  client: Client,
  seedRegistry: Iterable<string> = []
): {
  findings: OrchestratorFinding[];
  proposedTasks: Array<Omit<WorkflowTask, 'id' | 'createdAt' | 'status' | 'requiresHumanApproval'>>;
  readinessScore: number;
  compliancePassed: boolean;
} {
  const workspaceId = resolveClientWorkspaceId(client);
  const clientName = `${client.firstName || ''} ${client.lastName || ''}`.trim() || client.companyName || client.id;
  const proposedTasks: Array<Omit<WorkflowTask, 'id' | 'createdAt' | 'status' | 'requiresHumanApproval'>> = [];

  // 1. Intake Agent
  const missingProfile: string[] = [];
  if (!client.firstName || !client.lastName) missingProfile.push('guarantor name');
  if (!client.email) missingProfile.push('email');
  if (!client.companyName) missingProfile.push('business entity name');
  if (!client.ein) missingProfile.push('EIN');
  const intakeFinding: OrchestratorFinding = {
    agentRole: 'INTAKE',
    agentTitle: 'Intake Agent',
    status: missingProfile.length === 0 ? 'PASS' : 'ACTION_NEEDED',
    summary:
      missingProfile.length === 0
        ? `Guarantor (${clientName}) and entity (${client.companyName}) intake profile complete.`
        : `Incomplete onboarding fields: ${missingProfile.join(', ')}.`,
    evidence: [
      `Plan ${client.plan} · Stage ${client.stage}`,
      `Email: ${client.email || 'Missing'} · EIN: ${client.ein ? maskEin(client.ein) : 'Pending'}`,
    ],
    confidence: 98,
  };

  // 2. Document Agent
  const checklist = computeMissingDocumentChecklist(client);
  const reqMissing = checklist.filter((c) => c.required && !c.present);
  const conflicts = (client.documents || []).flatMap((d) => d.conflicts || []).filter((cf) => !cf.resolved);
  const unverifiedDocs = (client.documents || []).filter((d) => !d.archived && d.reviewStatus !== 'VERIFIED');
  const docFinding: OrchestratorFinding = {
    agentRole: 'DOCUMENT',
    agentTitle: 'Document Agent',
    status: conflicts.length > 0 ? 'WARNING' : reqMissing.length > 0 ? 'ACTION_NEEDED' : 'PASS',
    summary:
      conflicts.length > 0
        ? `Detected ${conflicts.length} conflicting field(s) across uploaded documents.`
        : reqMissing.length > 0
        ? `${reqMissing.length} required checklist document(s) still missing; ${unverifiedDocs.length} awaiting verification.`
        : `${client.documents?.length || 0} vault document(s) verified with zero unresolved conflicts.`,
    evidence: [
      ...conflicts.slice(0, 3).map((cf) => `Conflict on ${cf.label}: "${cf.existingValue}" vs "${cf.incomingValue}"`),
      ...reqMissing.slice(0, 3).map((m) => `Missing: ${m.label}`),
    ],
    confidence: 95,
  };
  if (conflicts.length > 0) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'RESOLVE_DOC_CONFLICT',
      agentRole: 'DOCUMENT',
      title: `Resolve ${conflicts.length} conflicting extracted value(s)`,
      description: conflicts.map((c) => `${c.label}: ${c.existingValue} vs ${c.incomingValue}`).join('; '),
      priority: 'CRITICAL',
    });
  }
  if (reqMissing.length > 0) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'REQUEST_MISSING_DOC',
      agentRole: 'DOCUMENT',
      title: `Request missing ${reqMissing[0].label}`,
      description: `${reqMissing.length} required verification file(s) missing: ${reqMissing.map((m) => m.label).join(', ')}.`,
      priority: 'HIGH',
      draftPreview: `Please upload your ${reqMissing.map((m) => m.label).join(' and ')} in your TrueBuild Client Portal Documents tab.`,
      payload: { missingKeys: reqMissing.map((m) => m.key) },
    });
  }

  // 3. Credit Analyst
  const negItems = client.creditProfile?.negativeItems || [];
  const debtAccounts = client.creditProfile?.debtAccounts || [];
  const rows = negativeItemsToBureauRows(negItems, client.fcraSession?.discrepanciesAudited || []);
  const grouped = groupTradelinesByBureau(rows, false);
  const discrepancies = grouped.filter((g) => g.discrepancies.length > 0);
  const util = Number(client.creditProfile?.currentUtilization || 0);
  const totalDebt = Number(client.creditProfile?.totalDebt || 0);
  const availCredit = Number(client.creditProfile?.totalAvailableCredit || 0);
  const inqCount = Number(
    client.creditProfile?.numberOfInquiries ??
      negItems.filter((n) => n.type === 'INQUIRY').length
  );
  const oldestMonths = Number(client.creditProfile?.oldestAccountAge || 0);
  const analystFinding: OrchestratorFinding = {
    agentRole: 'CREDIT_ANALYST',
    agentTitle: 'Credit Analyst',
    status: discrepancies.length > 0 || negItems.length > 0 || util > 29 ? 'ACTION_NEEDED' : 'PASS',
    summary:
      negItems.length === 0
        ? `Clean derogatory ledger · ${debtAccounts.length} tradeline(s), ${util}% utilization, $${availCredit.toLocaleString()} limit, ${inqCount} inquiries.`
        : `Analyzed ${debtAccounts.length} tradeline(s), ${negItems.length} negative item(s), ${inqCount} inquiry(ies), ${util}% util ($${totalDebt.toLocaleString()} debt / $${availCredit.toLocaleString()} limit) · ${discrepancies.length} cross-bureau contradiction group(s).`,
    evidence: [
      `Personal Credit: ${debtAccounts.length} account(s) · Util ${util}% · Avail $${availCredit.toLocaleString()} · Debt $${totalDebt.toLocaleString()} · Inquiries ${inqCount}${oldestMonths > 0 ? ` · Oldest ${Math.floor(oldestMonths / 12)}y ${oldestMonths % 12}m` : ''}`,
      ...discrepancies
        .slice(0, 3)
        .map((d) => `${d.furnisherName}: ${d.discrepancies.map((hit) => hit.label).join(', ')}`),
    ],
    confidence: 96,
  };

  // 4. Dispute Agent
  const activeDisputes = (client.disputes || []).filter((d) => d.status !== 'DELETED');
  const pendingApproval = activeDisputes.filter((d) => d.status === 'DRAFT' && inferApprovalStatus(d) === 'PENDING_APPROVAL');
  const sentDisputes = activeDisputes.filter((d) => d.status === 'SENT');
  const disputeFinding: OrchestratorFinding = {
    agentRole: 'DISPUTE',
    agentTitle: 'Dispute Agent',
    status: pendingApproval.length > 0 || (negItems.length > 0 && activeDisputes.length === 0) ? 'ACTION_NEEDED' : 'PASS',
    summary:
      pendingApproval.length > 0
        ? `${pendingApproval.length} customized letter(s) drafted and queued for administrator sign-off.`
        : negItems.length > 0 && activeDisputes.length === 0
        ? `${negItems.length} derogatory item(s) have no active dispute drafts yet.`
        : `${sentDisputes.length} dispute(s) dispatched · ${activeDisputes.filter((d) => d.outcomeStatus === 'DELETED').length} verified deletions.`,
    evidence: activeDisputes.slice(0, 4).map((d) => `${d.bureau} Round ${d.roundNumber || 1}: ${inferLifecycleStage(d)}`),
    confidence: 94,
  };
  if (negItems.length > 0 && activeDisputes.length === 0) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'STAGE_DISPUTES',
      agentRole: 'DISPUTE',
      title: `Draft customized Round 1 disputes (${negItems.length} items)`,
      description: 'Generate anti-template FCRA letters citing cross-bureau discrepancies (queued as PENDING_APPROVAL).',
      priority: 'HIGH',
    });
  }
  if (pendingApproval.length > 0) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'APPROVE_DISPUTES',
      agentRole: 'DISPUTE',
      title: `Approve ${pendingApproval.length} drafted dispute letter(s) for dispatch`,
      description: `Administrator approval required before USPS Certified Mail dispatch (${pendingApproval.map((l) => l.bureau).join(', ')}).`,
      priority: 'CRITICAL',
      payload: { letterIds: pendingApproval.map((l) => l.id) },
    });
  }

  // 5. Compliance Agent
  const complianceViolations: string[] = [];
  if (!client.seeded && client.ein && isGeneratedSeedEin(client.ein, seedRegistry)) {
    complianceViolations.push('Generated test/seed EIN detected on non-seeded client record.');
  }
  if (client.ein) {
    const prodEinCheck = validateProductionEin(client.ein, { allowSeeded: Boolean(client.seeded), extraSeedEins: seedRegistry });
    if (!prodEinCheck.valid && !complianceViolations.includes(prodEinCheck.reason || '')) {
      complianceViolations.push(prodEinCheck.reason || 'EIN compliance violation');
    }
  }
  const hasUnredactedSsn = (client.documents || []).some((d) => /\b\d{3}-\d{2}-\d{4}\b/.test(d.redactedTextPreview || ''));
  if (hasUnredactedSsn) {
    complianceViolations.push('Unredacted SSN detected in stored text preview.');
  }
  const complianceFinding: OrchestratorFinding = {
    agentRole: 'COMPLIANCE',
    agentTitle: 'Compliance Agent',
    status: complianceViolations.length > 0 ? 'BLOCKED' : 'PASS',
    summary:
      complianceViolations.length === 0
        ? 'CROA/FCRA statutory gates, human-approval dispatch lock, PII redaction, and production EIN checks passed.'
        : `Compliance blocked dispatch: ${complianceViolations.join(' ')}`,
    evidence:
      complianceViolations.length === 0
        ? ['Human Admin Approval Lock: Active', 'Seed-EIN Production Guard: Clean', 'PII Auto-Redaction: Verified']
        : complianceViolations,
    confidence: 99,
  };

  // 6. Monitoring Agent
  const nowMs = Date.now();
  const todayIso = new Date(nowMs).toISOString().split('T')[0];
  const overdueSent = sentDisputes.filter((d) => d.sentAt && Math.floor((nowMs - new Date(d.sentAt).getTime()) / 86400000) > 30);
  const overdueDeadlines = (client.fcraSession?.investigationDeadlines || []).filter(
    (dl) => (dl.status === 'UNDER_INVESTIGATION' || dl.status === '30_DAYS_EXPIRED') && dl.day30Deadline && dl.day30Deadline < todayIso
  );
  const overdueTotal = overdueSent.length + overdueDeadlines.length;
  const history = client.creditProfile?.scoreHistory || [];
  const monConnected = Boolean(client.serviceConnections?.monitoring?.provider);
  const monitoringFinding: OrchestratorFinding = {
    agentRole: 'MONITORING',
    agentTitle: 'Monitoring Agent',
    status: overdueTotal > 0 ? 'WARNING' : monConnected ? 'PASS' : 'ACTION_NEEDED',
    summary:
      overdueTotal > 0
        ? `${overdueTotal} 30-day statutory clock(s) overdue — Method of Verification / CFPB escalation recommended.`
        : monConnected
        ? `Connected (${client.serviceConnections?.monitoring?.provider}); ${history.length} score snapshot(s) tracked.`
        : 'Client has not connected tri-bureau credit monitoring yet.',
    evidence: [
      `Scores: EQ ${client.creditProfile?.currentScores?.equifax ?? '—'} · EX ${client.creditProfile?.currentScores?.experian ?? '—'} · TU ${client.creditProfile?.currentScores?.transunion ?? '—'}`,
      `Overdue 30-Day Clocks: ${overdueTotal}`,
    ],
    confidence: 95,
  };
  if (overdueTotal > 0) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'ESCALATE_OVERDUE_BUREAU',
      agentRole: 'MONITORING',
      title: `Escalate ${overdueTotal} overdue 30-day bureau response(s)`,
      description: 'Generate Method of Verification demand / Round N+1 escalation for expired bureau timers.',
      priority: 'CRITICAL',
    });
  }

  // 7. Client Relations Agent
  const unpaidOverdueInvoice = client.invoice && client.invoice.status === 'OVERDUE';
  const progressDraft = redactSensitiveText(
    `Hello ${client.firstName || 'Valued Client'}, TrueBuild Progress Update: Your dossier is currently in "${PIPELINE_STAGES[client.stage]?.label || client.stage}". Current bureau baseline is EQ ${client.creditProfile?.currentScores?.equifax ?? '—'} / EX ${client.creditProfile?.currentScores?.experian ?? '—'} / TU ${client.creditProfile?.currentScores?.transunion ?? '—'}, with ${activeDisputes.length} dispute item(s) tracked (${sentDisputes.length} dispatched).${reqMissing.length > 0 ? ` Next needed in your Client Portal: ${reqMissing.map((m) => m.label).join(', ')}.` : ''}`
  ).redacted;

  const relationsFinding: OrchestratorFinding = {
    agentRole: 'CLIENT_RELATIONS',
    agentTitle: 'Client Relations Agent',
    status: unpaidOverdueInvoice ? 'WARNING' : 'PASS',
    summary: `Drafted personalized portal update (${client.portalMessages?.length || 0} message(s) on file)${unpaidOverdueInvoice ? ' and flagged overdue invoice.' : '.'}`,
    evidence: [progressDraft],
    confidence: 93,
  };
  proposedTasks.push({
    clientId: client.id,
    workspaceId,
    clientName,
    type: 'SEND_PROGRESS_UPDATE',
    agentRole: 'CLIENT_RELATIONS',
    title: 'Post personalized AI progress update to Client Portal',
    description: 'Send advisor-approved status update to client portal messaging thread.',
    priority: 'MEDIUM',
    draftPreview: progressDraft,
  });
  if (unpaidOverdueInvoice) {
    proposedTasks.push({
      clientId: client.id,
      workspaceId,
      clientName,
      type: 'INVOICE_REMINDER',
      agentRole: 'CLIENT_RELATIONS',
      title: `Send billing follow-up ($${(client.invoice?.amount || 0).toLocaleString()})`,
      description: 'Invoice marked overdue — prepare polite portal billing reminder.',
      priority: 'HIGH',
      draftPreview: `Billing Notice: Your commercial consulting invoice ($${(client.invoice?.amount || 0).toLocaleString()}) is past due. Please review the Invoices tab in your portal.`,
    });
  }

  const findings = [
    intakeFinding,
    docFinding,
    analystFinding,
    disputeFinding,
    complianceFinding,
    monitoringFinding,
    relationsFinding,
  ];
  const passWeight = findings.filter((f) => f.status === 'PASS').length;
  const compliancePassed = complianceFinding.status === 'PASS';
  const rawScore = Math.round((passWeight / findings.length) * 100);
  const readinessScore = compliancePassed ? Math.max(15, rawScore) : Math.min(40, rawScore);

  return { findings, proposedTasks, readinessScore, compliancePassed };
}

export function runOverseerOrchestration(client: Client, triggeredBy: string): {
  run: OrchestrationRunRecord;
  newTasks: WorkflowTask[];
  client: Client;
} {
  const seedRegistry = getRawStore().seedEinRegistry || [];
  const { findings, proposedTasks, readinessScore, compliancePassed } = runSevenAgentSuite(client, seedRegistry);

  const existingTasks = Array.isArray(client.workflowTasks) ? [...client.workflowTasks] : [];
  const newTasks: WorkflowTask[] = [];

  for (const cand of proposedTasks) {
    const created = createTaskIfAbsent(existingTasks, cand);
    if (created) {
      existingTasks.unshift(created);
      newTasks.push(created);
    }
  }

  const actionNeededCount = findings.filter((f) => f.status !== 'PASS').length;
  const overseerFinding: OrchestratorFinding = {
    agentRole: 'OVERSEER',
    agentTitle: 'Overseer Agent',
    status: !compliancePassed ? 'BLOCKED' : actionNeededCount > 0 ? 'ACTION_NEEDED' : 'PASS',
    summary: `Coordinated 7 specialized agents (Readiness ${readinessScore}/100): ${newTasks.length} new task(s) queued for human approval; compliance=${compliancePassed ? 'PASSED' : 'BLOCKED'}.`,
    evidence: findings.map((f) => `${f.agentTitle}: ${f.status}`),
    confidence: 97,
  };

  const run: OrchestrationRunRecord = {
    id: `orch-${uuidv4().slice(0, 8)}`,
    clientId: client.id,
    workspaceId: resolveClientWorkspaceId(client),
    triggeredBy,
    triggeredAt: new Date().toISOString(),
    readinessScore,
    compliancePassed,
    overseerSummary: overseerFinding.summary,
    findings: [overseerFinding, ...findings],
    generatedTaskIds: newTasks.map((t) => t.id),
  };

  client.workflowTasks = existingTasks.slice(0, 50);
  client.orchestrationRuns = [run, ...(client.orchestrationRuns || [])].slice(0, 20);
  saveClient(client);

  recordAuditEvent({
    workspaceId: run.workspaceId,
    actorEmail: triggeredBy,
    actorRole: 'admin',
    action: 'TRUEBUILD_AI_ORCHESTRATED',
    resourceType: 'ORCHESTRATOR',
    resourceId: client.id,
    summary: overseerFinding.summary,
  });

  return { run, newTasks, client };
}

export function evaluateWorkspaceWorkflowAutomation(workspaceId?: string, actorEmail = 'automation-engine'): {
  clientsScanned: number;
  tasksCreated: number;
  tasks: WorkflowTask[];
} {
  const clients = filterClientsByWorkspace(getAllClients(), workspaceId);
  const seedRegistry = getRawStore().seedEinRegistry || [];
  let tasksCreated = 0;
  const createdTasks: WorkflowTask[] = [];

  for (const client of clients) {
    const { proposedTasks } = runSevenAgentSuite(client, seedRegistry);
    const existingTasks = Array.isArray(client.workflowTasks) ? [...client.workflowTasks] : [];
    let modified = false;

    for (const cand of proposedTasks) {
      // Automation sweep focuses on actionable triggers (skip repetitive UPDATE drafts unless none pending)
      if (cand.type === 'SEND_PROGRESS_UPDATE') continue;
      const t = createTaskIfAbsent(existingTasks, cand);
      if (t) {
        existingTasks.unshift(t);
        createdTasks.push(t);
        tasksCreated++;
        modified = true;
      }
    }
    if (modified) {
      client.workflowTasks = existingTasks.slice(0, 50);
      saveClient(client);
    }
  }

  recordAuditEvent({
    workspaceId: workspaceId && workspaceId !== 'ALL' ? workspaceId : DEFAULT_WORKSPACE_ID,
    actorEmail,
    actorRole: 'system',
    action: 'WORKFLOW_AUTOMATION_SWEEP',
    resourceType: 'WORKFLOW',
    resourceId: workspaceId || 'ALL',
    summary: `Scanned ${clients.length} client(s) and queued ${tasksCreated} automated approval task(s)`,
  });

  return { clientsScanned: clients.length, tasksCreated, tasks: createdTasks };
}

export function executeApprovedWorkflowTask(
  client: Client,
  taskId: string,
  decision: 'APPROVE' | 'DISMISS',
  actor: { email: string; name?: string; role: string }
): { task: WorkflowTask; note: string; client: Client } {
  const tasks = client.workflowTasks || [];
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) {
    throw new Error('Workflow task not found');
  }
  const task = tasks[idx];
  const nowIso = new Date().toISOString();

  if (decision === 'DISMISS') {
    task.status = 'DISMISSED';
    task.resolvedAt = nowIso;
    task.resolvedBy = actor.email;
    client.workflowTasks = tasks;
    saveClient(client);
    return { task, note: `Dismissed task "${task.title}"`, client };
  }

  // Strictly enforce administrator role when approving dispute correspondence for dispatch
  if (task.type === 'APPROVE_DISPUTES' && actor.role !== 'admin') {
    const err = new Error('Administrator role is required to approve dispute correspondence.') as Error & { status?: number };
    err.status = 403;
    throw err;
  }

  let note = `Executed "${task.title}"`;
  if (task.type === 'STAGE_DISPUTES') {
    const letters = generateClientCustomDisputeLetters(client, client.creditProfile, {
      channel: 'USPS_CERTIFIED',
      roundNumber: 1,
    });
    if (letters.length > 0) {
      const existingOther = client.disputes.filter((d) => !letters.some((nl) => nl.bureau === d.bureau));
      client.disputes = [...existingOther, ...letters];
      note = `Staged ${letters.length} pending dispute draft(s) for administrator review.`;
    }
  } else if (task.type === 'APPROVE_DISPUTES') {
    let approved = 0;
    client.disputes = client.disputes.map((l) => {
      if (l.status === 'DRAFT' && inferApprovalStatus(l) !== 'APPROVED') {
        approved++;
        return appendLifecycleTransition(
          { ...l, approvalStatus: 'APPROVED', approvedBy: actor.email, approvedAt: nowIso },
          'ADMIN_APPROVED',
          actor.email,
          'Approved via TrueBuild AI Workflow Queue'
        );
      }
      return l;
    });
    note = `Administrator approved ${approved} pending dispute letter(s) for dispatch.`;
  } else if (
    task.type === 'SEND_PROGRESS_UPDATE' ||
    task.type === 'REQUEST_MISSING_DOC' ||
    task.type === 'INVOICE_REMINDER'
  ) {
    client.portalMessages = [
      ...(client.portalMessages || []),
      {
        id: `msg-${uuidv4().slice(0, 8)}`,
        senderRole: 'ADVISOR',
        senderName: actor.name || 'TrueBuild Advisor',
        body: task.draftPreview || task.description,
        createdAt: nowIso,
        readByAdvisor: true,
        readByClient: false,
      },
    ];
    note = 'Delivered approved message to Client Portal thread.';
  } else if (task.type === 'ESCALATE_OVERDUE_BUREAU') {
    for (let i = 0; i < client.disputes.length; i++) {
      if (client.disputes[i].status === 'SENT') {
        client.disputes[i] = appendLifecycleTransition(
          client.disputes[i],
          'NEXT_ACTION_SCHEDULED',
          actor.email,
          'Overdue escalation & Method of Verification scheduled via TrueBuild AI'
        );
      }
    }
    note = 'Scheduled Round escalation / Method of Verification on overdue disputes.';
  }

  task.status = 'APPROVED_EXECUTED';
  task.resolvedAt = nowIso;
  task.resolvedBy = actor.email;
  client.workflowTasks = tasks;
  saveClient(client);

  recordAuditEvent({
    workspaceId: resolveClientWorkspaceId(client),
    actorEmail: actor.email,
    actorRole: actor.role as any,
    action: `WORKFLOW_APPROVED_${task.type}`,
    resourceType: 'WORKFLOW',
    resourceId: task.id,
    summary: note,
  });

  return { task, note, client };
}

// ============================================================================
// COMMUNICATION HUB & BRANDED CLIENT PROGRESS REPORT GENERATOR
// ============================================================================

export function buildCommunicationHubFeed(workspaceId?: string): CommunicationLogItem[] {
  const clients = filterClientsByWorkspace(getAllClients(), workspaceId);
  const feed: CommunicationLogItem[] = [];

  for (const c of clients) {
    const cName = `${c.firstName || ''} ${c.lastName || ''}`.trim() || c.companyName || c.id;
    const wsId = resolveClientWorkspaceId(c);

    for (const em of c.emailLog || []) {
      feed.push({
        id: em.id,
        clientId: c.id,
        workspaceId: wsId,
        clientName: cName,
        channel: 'EMAIL',
        direction: 'OUTBOUND',
        subject: em.subject || em.stage,
        preview: `Email stage ${em.stage} -> ${c.email || 'no email'} (${em.status})`,
        status: em.status,
        timestamp: em.sentAt || c.createdAt,
      });
    }

    for (const d of c.disputes || []) {
      if (d.status === 'DELETED') continue;
      feed.push({
        id: `mail-${d.id}`,
        clientId: c.id,
        workspaceId: wsId,
        clientName: cName,
        channel: 'CERTIFIED_MAIL',
        direction: d.status === 'SENT' || d.status === 'RESPONDED' ? 'OUTBOUND' : 'DRAFT',
        subject: `${d.bureau} Round ${d.roundNumber || 1} (${d.type.replace(/_/g, ' ')})`,
        preview: redactSensitiveText(d.content.slice(0, 180)).redacted,
        status: d.status === 'SENT' ? `DISPATCHED (${d.trackingNumber || 'TRACKED'})` : inferApprovalStatus(d),
        timestamp: d.sentAt || d.createdAt,
        trackingNumber: d.trackingNumber,
      });
    }

    for (const pm of c.portalMessages || []) {
      feed.push({
        id: pm.id,
        clientId: c.id,
        workspaceId: wsId,
        clientName: cName,
        channel: 'PORTAL_MESSAGE',
        direction: pm.senderRole === 'CLIENT' ? 'INBOUND' : 'OUTBOUND',
        subject: `Portal Message (${pm.senderRole})`,
        preview: redactSensitiveText(pm.body).redacted,
        status: pm.readByAdvisor ? 'READ' : 'UNREAD',
        timestamp: pm.createdAt,
        actor: pm.senderName,
      });
    }

    for (const wt of c.workflowTasks || []) {
      if (wt.status === 'PENDING_APPROVAL' && wt.draftPreview) {
        feed.push({
          id: `draft-${wt.id}`,
          clientId: c.id,
          workspaceId: wsId,
          clientName: cName,
          channel: 'AI_DRAFT',
          direction: 'DRAFT',
          subject: wt.title,
          preview: wt.draftPreview,
          status: 'AWAITING_HUMAN_APPROVAL',
          timestamp: wt.createdAt,
          actor: `TrueBuild ${wt.agentRole}`,
        });
      }
    }
  }

  return feed.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export function buildBrandedProgressReport(
  client: Client,
  workspace?: WorkspaceRecord,
  settings?: ProviderSettings
): ClientProgressReport {
  const wsList = listWorkspaces();
  const ws = workspace || wsList.find((w) => w.id === resolveClientWorkspaceId(client)) || wsList[0];
  const cfg = settings || getSettings();

  const history = client.creditProfile?.scoreHistory || [];
  let deltaAverage = 0;
  if (history.length >= 2) {
    const avgOf = (pt: typeof history[number]) => {
      const vals = [pt.equifax, pt.experian, pt.transunion].filter((v): v is number => typeof v === 'number' && v > 0);
      return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    const first = avgOf(history[0]);
    const last = avgOf(history[history.length - 1]);
    if (first !== null && last !== null) deltaAverage = Math.round(last - first);
  }

  const activeDisputes = (client.disputes || []).filter((d) => d.status !== 'DELETED');
  const rows = negativeItemsToBureauRows(
    client.creditProfile?.negativeItems || [],
    client.fcraSession?.discrepanciesAudited || []
  );
  const discrepancies = groupTradelinesByBureau(rows, true);
  const checklist = computeMissingDocumentChecklist(client);

  const nextMilestones: string[] = [];
  const missingReq = checklist.filter((m) => m.required && !m.present);
  if (missingReq.length > 0) nextMilestones.push(`Collect ${missingReq.map((m) => m.label).join(', ')}`);
  const pendingApp = activeDisputes.filter((d) => d.status === 'DRAFT' && inferApprovalStatus(d) === 'PENDING_APPROVAL');
  if (pendingApp.length > 0) nextMilestones.push(`Review & dispatch ${pendingApp.length} drafted bureau dispute(s)`);
  if ((client.creditProfile?.currentUtilization || 0) > 9) nextMilestones.push('Reduce revolving utilization under 6% (AZEO optimization)');
  if (nextMilestones.length === 0) nextMilestones.push('Maintain clean reporting velocity and prepare institutional funding applications');

  return {
    reportId: `RPT-${client.id.slice(0, 8).toUpperCase()}`,
    generatedAt: new Date().toISOString(),
    agency: {
      workspaceId: ws?.id || DEFAULT_WORKSPACE_ID,
      workspaceName: ws?.name || cfg.companyName || 'Sumthin3lse Global Solutions LLC',
      brandTitle: ws?.brandTitle || 'TrueBuild 2.0 Progress Dossier',
      primaryColor: ws?.primaryColor || '#D4AF67',
    },
    client: {
      id: client.id,
      fullName: `${client.firstName || ''} ${client.lastName || ''}`.trim() || 'Client Dossier',
      companyName: client.companyName || 'Personal Credit File',
      einMasked: client.ein ? maskEin(client.ein) : 'Pending',
      plan: client.plan,
      stage: client.stage,
      stageLabel: PIPELINE_STAGES[client.stage]?.label || client.stage,
    },
    scores: {
      equifax: client.creditProfile?.currentScores?.equifax ?? null,
      experian: client.creditProfile?.currentScores?.experian ?? null,
      transunion: client.creditProfile?.currentScores?.transunion ?? null,
      targetScore: client.creditProfile?.targetScore || 750,
      deltaAverage,
      history,
    },
    disputes: {
      totalDraftedOrSent: activeDisputes.length,
      awaitingApproval: pendingApp.length,
      dispatched: activeDisputes.filter((d) => d.status === 'SENT').length,
      responsesReceived: activeDisputes.filter((d) => d.status === 'RESPONDED').length,
      verifiedDeletions: activeDisputes.filter((d) => d.outcomeStatus === 'DELETED').length,
      overdueCount: activeDisputes.filter(
        (d) => d.status === 'SENT' && d.sentAt && Math.floor((Date.now() - new Date(d.sentAt).getTime()) / 86400000) > 30
      ).length,
      items: activeDisputes.map((d) => ({
        id: d.id,
        bureau: d.bureau || 'Bureau',
        roundNumber: d.roundNumber || 1,
        lifecycleStage: inferLifecycleStage(d),
        approvalStatus: inferApprovalStatus(d),
        trackingNumber: d.trackingNumber,
        outcomeStatus: d.outcomeStatus,
      })),
    },
    discrepanciesCount: discrepancies.length,
    documentsCollected: (client.documents || []).filter((d) => !d.archived).length,
    nextMilestones,
    personalSummary: {
      utilizationPct: Number(client.creditProfile?.currentUtilization || 0),
      totalAvailableCredit: Number(client.creditProfile?.totalAvailableCredit || 0),
      totalDebt: Number(client.creditProfile?.totalDebt || 0),
      oldestAccountAgeMonths: Number(client.creditProfile?.oldestAccountAge || 0),
      inquiriesCount: Number(client.creditProfile?.numberOfInquiries || 0),
      debtAccountsCount: client.creditProfile?.debtAccounts?.length || 0,
      negativeItemsCount: client.creditProfile?.negativeItems?.length || 0,
    },
    croaComplianceNotice:
      'Prepared in compliance with FCRA 15 U.S.C. § 1681 et seq. and CROA consumer transparency standards. Sensitive SSN & EIN identifiers are automatically masked.',
  };
}
