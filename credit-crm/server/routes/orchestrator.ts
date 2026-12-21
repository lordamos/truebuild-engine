import express from 'express';
import { getRequestUser, requireAdminRole, requireWriteRole } from '../core/auth.js';
import { getClientById, getClientByToken, getRawStore, replaceStore, saveClient } from '../core/dataStore.js';
import {
  buildBrandedProgressReport,
  buildCommunicationHubFeed,
  evaluateWorkspaceWorkflowAutomation,
  executeApprovedWorkflowTask,
  runOverseerOrchestration,
} from '../core/orchestrator.js';
import {
  DEFAULT_WORKSPACE_ID,
  ensureDefaultWorkspace,
  filterClientsByWorkspace,
  recordAuditEvent,
  resolveClientWorkspaceId,
} from '../core/security.js';
import { getAllClients } from '../core/dataStore.js';
import { runV3ParallelResolution } from '../core/v3Engine.js';

export const agencyRouter = express.Router();

// GET /api/agency/communications — Centralized emails, certified mail, portal messages & AI drafts
agencyRouter.get('/communications', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
  let feed = buildCommunicationHubFeed(workspaceId);
  if (channel && channel !== 'ALL') {
    feed = feed.filter((item) => item.channel === channel);
  }
  res.json({
    success: true,
    data: {
      total: feed.length,
      items: feed.slice(0, 200),
    },
  });
});

// GET /api/agency/workflows — All automated & orchestrated tasks across workspace
agencyRouter.get('/workflows', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const clients = filterClientsByWorkspace(getAllClients(), workspaceId);
  const allTasks = clients
    .flatMap((c) => c.workflowTasks || [])
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  res.json({
    success: true,
    data: {
      pendingCount: allTasks.filter((t) => t.status === 'PENDING_APPROVAL').length,
      tasks: allTasks.slice(0, 150),
    },
  });
});

// POST /api/agency/workflows/sweep — Evaluate workflow automation rules & queue approval tasks
agencyRouter.post('/workflows/sweep', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : undefined;
  const out = evaluateWorkspaceWorkflowAutomation(workspaceId, actor.email);
  res.json({ success: true, data: out });
});

// PATCH /api/agency/workspaces/:wsId — Update SaaS licensing tier / quotas / branding
agencyRouter.patch('/workspaces/:wsId', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const store = getRawStore();
  ensureDefaultWorkspace(store);
  const ws = (store.workspaces || []).find((w) => w.id === req.params.wsId);
  if (!ws) return res.status(404).json({ success: false, error: 'Workspace not found.' });

  const { name, brandTitle, retentionDays, saasTier, clientQuota, seatQuota, billingStatus } = req.body || {};
  if (typeof name === 'string' && name.trim()) ws.name = name.trim();
  if (typeof brandTitle === 'string' && brandTitle.trim()) ws.brandTitle = brandTitle.trim();
  if (typeof retentionDays === 'number' && retentionDays >= 30) ws.retentionDays = retentionDays;
  if (saasTier) ws.saasTier = saasTier;
  if (typeof clientQuota === 'number' && clientQuota > 0) ws.clientQuota = clientQuota;
  if (typeof seatQuota === 'number' && seatQuota > 0) ws.seatQuota = seatQuota;
  if (billingStatus) ws.billingStatus = billingStatus;
  ws.updatedAt = new Date().toISOString();

  replaceStore(store);
  recordAuditEvent({
    workspaceId: ws.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'WORKSPACE_UPDATED',
    resourceType: 'WORKSPACE',
    resourceId: ws.id,
    summary: `Updated workspace "${ws.name}" (tier=${ws.saasTier || 'ENTERPRISE_OS'}, status=${ws.billingStatus || 'ACTIVE'})`,
    ip: req.ip,
  });
  res.json({ success: true, data: ws });
});

// Mount client-level orchestrator & report routes via existing client prefix router too
export const orchestratorClientRouter = express.Router();

// POST /api/clients/:id/orchestrate — Run TrueBuild AI 8-Agent Orchestrator
orchestratorClientRouter.post('/:id/orchestrate', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const { run, newTasks, client: updated } = runOverseerOrchestration(client, actor.email);
  res.json({
    success: true,
    data: {
      run,
      newTasks,
      client: updated,
    },
  });
});

// POST /api/clients/:id/workflows/:taskId/decide — Approve & execute OR dismiss orchestrated task
orchestratorClientRouter.post('/:id/workflows/:taskId/decide', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const decision = req.body?.decision === 'DISMISS' ? 'DISMISS' : 'APPROVE';
  try {
    const out = executeApprovedWorkflowTask(client, req.params.taskId, decision, actor);
    res.json({ success: true, data: out });
  } catch (err: any) {
    res.status(err?.status || 400).json({
      success: false,
      error: err?.message || 'Unable to resolve workflow task.',
    });
  }
});

// GET /api/clients/:id/progress-report — Branded Client Progress Report
orchestratorClientRouter.get('/:id/progress-report', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const report = buildBrandedProgressReport(client);
  recordAuditEvent({
    workspaceId: resolveClientWorkspaceId(client) || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'PROGRESS_REPORT_GENERATED',
    resourceType: 'REPORT',
    resourceId: client.id,
    summary: `Generated branded client progress report ${report.reportId}`,
    ip: req.ip,
  });
  res.json({ success: true, data: report });
});

// GET /api/clients/intake/:token/progress-report — Public client-safe branded progress report
orchestratorClientRouter.get('/intake/:token/progress-report', (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Portal link invalid or expired' });
  const report = buildBrandedProgressReport(client);
  res.json({ success: true, data: report });
});

// POST /api/clients/:id/v3-resolve — Run Engine 3.0 Unrestricted Parallel Resolution across Credit, Banking (Chex/EWS) & Secondary Tracks
orchestratorClientRouter.post('/:id/v3-resolve', requireWriteRole, async (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const out = await runV3ParallelResolution(client, {
    includeEscalations: req.body?.includeEscalations !== false,
    includeSecondaryFreezes: req.body?.includeSecondaryFreezes !== false,
    actorEmail: actor.email,
  });
  res.json({ success: true, data: out });
});
