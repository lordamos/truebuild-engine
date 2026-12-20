import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import type { DisputeLifecycleStage } from '../../shared/types/credit.js';
import {
  LIFECYCLE_STAGE_MAP,
  appendLifecycleTransition,
  inferApprovalStatus,
} from '../../shared/disputeLifecycle.js';
import { getRequestUser, requireAdminRole, requireWriteRole } from '../core/auth.js';
import { buildClientPortalBundle } from '../core/clientAuth.js';
import { answerClientCopilotQuestion } from '../core/copilot.js';
import { getClientById, getClientByToken, saveClient } from '../core/dataStore.js';
import { computeMissingDocumentChecklist } from '../core/documentIntelligence.js';
import { generateClientCustomDisputeLetters } from '../core/letterCustomizer.js';
import {
  DEFAULT_WORKSPACE_ID,
  decryptPayload,
  recordAuditEvent,
  redactSensitiveText,
} from '../core/security.js';

export const clientsV2Router = express.Router();

// ── P2: Intelligent Document Center Vault Actions ──────────────

// GET /api/clients/:id/documents/:docId/content — Side-by-side redacted viewer & field sources
clientsV2Router.get('/:id/documents/:docId/content', (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const doc = (client.documents || []).find((d) => d.id === req.params.docId);
  if (!doc) return res.status(404).json({ success: false, error: 'Document not found' });

  const requestUnredacted = req.query.redacted === 'false' || req.query.raw === '1';
  if (requestUnredacted && actor.role !== 'admin') {
    return res.status(403).json({
      success: false,
      error: 'Only administrators may view unredacted encrypted document payloads.',
    });
  }

  let decryptedText = doc.redactedTextPreview || doc.extractedTextPreview || '';
  if (doc.encryptedContent) {
    try {
      decryptedText = decryptPayload(doc.encryptedContent, 'truebuild-doc-v1').toString('utf8');
    } catch {
      decryptedText = doc.redactedTextPreview || doc.extractedTextPreview || '';
    }
  }

  const redaction = redactSensitiveText(decryptedText);
  if (requestUnredacted) {
    recordAuditEvent({
      workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'DOCUMENT_UNREDACTED_VIEW',
      resourceType: 'DOCUMENT',
      resourceId: doc.id,
      summary: `Admin viewed unredacted content for "${doc.fileName}"`,
      ip: req.ip,
    });
  }

  res.json({
    success: true,
    data: {
      document: {
        ...doc,
        encryptedContent: undefined,
      },
      encryptedAtRest: Boolean(doc.encryptedContent),
      contentText: requestUnredacted ? decryptedText : redaction.redacted,
      redacted: !requestUnredacted,
      redactionFindings: redaction.findings,
      redactionCount: redaction.redactionCount,
      fieldConfidences: doc.fieldConfidences || {},
      conflicts: doc.conflicts || [],
    },
  });
});

// POST /api/clients/:id/documents/:docId/verify — Verify document, resolve conflicts, or archive
clientsV2Router.post('/:id/documents/:docId/verify', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const doc = (client.documents || []).find((d) => d.id === req.params.docId);
  if (!doc) return res.status(404).json({ success: false, error: 'Document not found' });

  const { resolveConflicts, archived } = req.body || {};
  if (typeof archived === 'boolean') {
    doc.archived = archived;
  } else {
    doc.reviewStatus = 'VERIFIED';
    doc.reviewedBy = actor.email;
    doc.reviewedAt = new Date().toISOString();
    if (resolveConflicts !== false && Array.isArray(doc.conflicts)) {
      doc.conflicts = doc.conflicts.map((cf) => ({ ...cf, resolved: true }));
    }
  }

  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: typeof archived === 'boolean' ? 'DOCUMENT_ARCHIVE_TOGGLE' : 'DOCUMENT_VERIFIED',
    resourceType: 'DOCUMENT',
    resourceId: doc.id,
    summary:
      typeof archived === 'boolean'
        ? `Set document "${doc.fileName}" archived=${archived}`
        : `Verified document "${doc.fileName}" and cleared review queue`,
    ip: req.ip,
  });

  res.json({
    success: true,
    data: {
      document: { ...doc, encryptedContent: undefined },
      missingChecklist: computeMissingDocumentChecklist(client),
      client,
    },
  });
});

// ── P4: Human Approval Gate & 9-Stage Dispute Lifecycle ────────

// POST /api/clients/:id/disputes/:letterId/approve — Administrator human-in-the-loop gate
clientsV2Router.post('/:id/disputes/:letterId/approve', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const idx = client.disputes.findIndex((d) => d.id === req.params.letterId);
  if (idx < 0) return res.status(404).json({ success: false, error: 'Dispute letter not found' });

  const decision = req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
  const nowIso = new Date().toISOString();

  let letter = client.disputes[idx];
  letter.approvalStatus = decision;
  letter.approvedBy = actor.email;
  letter.approvedAt = nowIso;
  if (note) letter.approvalNote = note;

  if (decision === 'APPROVED') {
    letter = appendLifecycleTransition(
      letter,
      'ADMIN_APPROVED',
      actor.email,
      note || 'Approved by human administrator for correspondence dispatch'
    );
  }
  client.disputes[idx] = letter;
  saveClient(client);

  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `DISPUTE_${decision}`,
    resourceType: 'DISPUTE',
    resourceId: letter.id,
    summary: `Administrator ${decision.toLowerCase()} ${letter.bureau} dispute letter`,
    ip: req.ip,
  });

  res.json({ success: true, data: { letter, client } });
});

// POST /api/clients/:id/disputes/approve-all — Admin approves all pending draft disputes
clientsV2Router.post('/:id/disputes/approve-all', requireAdminRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const nowIso = new Date().toISOString();
  let approvedCount = 0;

  client.disputes = client.disputes.map((letter) => {
    if (letter.status === 'DRAFT' && inferApprovalStatus(letter) !== 'APPROVED') {
      approvedCount++;
      const updated = appendLifecycleTransition(
        {
          ...letter,
          approvalStatus: 'APPROVED',
          approvedBy: actor.email,
          approvedAt: nowIso,
        },
        'ADMIN_APPROVED',
        actor.email,
        'Batch administrator approval'
      );
      return updated;
    }
    return letter;
  });

  saveClient(client);
  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DISPUTE_BATCH_APPROVED',
    resourceType: 'DISPUTE',
    resourceId: client.id,
    summary: `Administrator batch-approved ${approvedCount} pending dispute letter(s)`,
    ip: req.ip,
  });

  res.json({ success: true, data: { approvedCount, letters: client.disputes, client } });
});

// POST /api/clients/:id/disputes/:letterId/lifecycle — Record lifecycle stages 7-9 (Response -> Outcome -> Next Action)
clientsV2Router.post('/:id/disputes/:letterId/lifecycle', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const idx = client.disputes.findIndex((d) => d.id === req.params.letterId);
  if (idx < 0) return res.status(404).json({ success: false, error: 'Dispute letter not found' });

  const stage = String(req.body?.stage || '') as DisputeLifecycleStage;
  if (!LIFECYCLE_STAGE_MAP[stage]) {
    return res.status(400).json({ success: false, error: 'Invalid dispute lifecycle stage.' });
  }
  if (stage === 'ADMIN_APPROVED' && actor.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Only administrators can set ADMIN_APPROVED.' });
  }

  let letter = client.disputes[idx];
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
  const outcomeStatus = req.body?.outcomeStatus;
  if (outcomeStatus) letter.outcomeStatus = outcomeStatus;
  if (req.body?.nextActionAt) letter.nextActionAt = String(req.body.nextActionAt);
  if (stage === 'RESPONSE_RECEIVED' || stage === 'OUTCOME_VERIFIED') {
    letter.status = 'RESPONDED';
    letter.respondedAt = new Date().toISOString();
  }

  letter = appendLifecycleTransition(letter, stage, actor.email, note);
  client.disputes[idx] = letter;
  saveClient(client);

  recordAuditEvent({
    workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `DISPUTE_STAGE_${stage}`,
    resourceType: 'DISPUTE',
    resourceId: letter.id,
    summary: `Moved ${letter.bureau} dispute to "${LIFECYCLE_STAGE_MAP[stage].label}"`,
    ip: req.ip,
  });

  res.json({ success: true, data: { letter, client } });
});

// ── P3: AI Client Copilot ────────────────────────────────────

// POST /api/clients/:id/copilot/ask — Grounded case Q&A (allowed for readonly_auditor too!)
clientsV2Router.post('/:id/copilot/ask', async (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const question = String(req.body?.question || 'What is the next recommended action?').trim();
  const answer = await answerClientCopilotQuestion(client, question);

  // Only persist copilot history for non-readonly sessions so read-only audit leaves data untouched
  if (actor.role !== 'readonly_auditor') {
    client.copilotHistory = [answer, ...(client.copilotHistory || [])].slice(0, 20);
    saveClient(client);
  }

  res.json({ success: true, data: answer });
});

// POST /api/clients/:id/copilot/stage — Human approves an AI copilot recommendation
clientsV2Router.post('/:id/copilot/stage', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const actionType = String(req.body?.actionType || '');
  if (actionType === 'STAGE_DISPUTES') {
    const letters = generateClientCustomDisputeLetters(client, client.creditProfile, {
      channel: 'USPS_CERTIFIED',
      roundNumber: 1,
    });
    if (letters.length > 0) {
      const existingOther = client.disputes.filter((d) => !letters.some((nl) => nl.bureau === d.bureau));
      client.disputes = [...existingOther, ...letters];
      saveClient(client);
    }
    recordAuditEvent({
      workspaceId: client.workspaceId || DEFAULT_WORKSPACE_ID,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'COPILOT_STAGED_DISPUTES',
      resourceType: 'COPILOT',
      resourceId: client.id,
      summary: `Human operator approved AI Copilot draft generation (${letters.length} pending letters)`,
      ip: req.ip,
    });
    return res.json({ success: true, data: { stagedLetters: letters.length, client } });
  }

  if (actionType === 'REQUEST_DOCUMENT') {
    const docLabel = String(req.body?.label || 'Supporting Verification Document');
    client.portalMessages = [
      ...(client.portalMessages || []),
      {
        id: `msg-${uuidv4().slice(0, 8)}`,
        senderRole: 'ADVISOR',
        senderName: actor.name || 'TrueBuild Advisor',
        body: `Action Required: Please upload "${docLabel}" in the Documents tab of your Client Portal so we can finalize your verification package.`,
        createdAt: new Date().toISOString(),
        readByAdvisor: true,
        readByClient: false,
      },
    ];
    saveClient(client);
    return res.json({ success: true, data: { messageSent: true, client } });
  }

  return res.status(400).json({ success: false, error: `Unsupported copilot recommendation action: ${actionType}` });
});

// ── P5: Client Portal (Tokenized Secure Consumer View + Messaging + Appointments) ──

// GET /api/clients/intake/:token/portal — Safe token-scoped portal bundle
clientsV2Router.get('/intake/:token/portal', (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Portal link invalid or expired' });

  res.json({
    success: true,
    data: buildClientPortalBundle(client),
  });
});

// POST /api/clients/intake/:token/messages — Client sends secure message from portal
clientsV2Router.post('/intake/:token/messages', (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Portal link invalid' });

  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ success: false, error: 'Message body is required.' });

  const msg = {
    id: `msg-${uuidv4().slice(0, 8)}`,
    senderRole: 'CLIENT' as const,
    senderName: `${client.firstName} ${client.lastName}`.trim() || 'Client',
    body: redactSensitiveText(body).redacted,
    createdAt: new Date().toISOString(),
    readByAdvisor: false,
    readByClient: true,
  };
  client.portalMessages = [...(client.portalMessages || []), msg];
  saveClient(client);

  res.status(201).json({ success: true, data: msg });
});

// POST /api/clients/:id/portal-messages — Advisor sends message to client portal
clientsV2Router.post('/:id/portal-messages', requireWriteRole, (req, res) => {
  const actor = getRequestUser(req);
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ success: false, error: 'Message body is required.' });

  const msg = {
    id: `msg-${uuidv4().slice(0, 8)}`,
    senderRole: 'ADVISOR' as const,
    senderName: actor.name || 'TrueBuild Advisor',
    body,
    createdAt: new Date().toISOString(),
    readByAdvisor: true,
    readByClient: false,
  };
  client.portalMessages = [...(client.portalMessages || []), msg];
  saveClient(client);

  res.status(201).json({ success: true, data: msg });
});

// POST /api/clients/intake/:token/appointments — Client requests appointment in portal
clientsV2Router.post('/intake/:token/appointments', (req, res) => {
  const client = getClientByToken(req.params.token);
  if (!client) return res.status(404).json({ success: false, error: 'Portal link invalid' });

  const title = String(req.body?.title || 'Credit Progress Review Call').trim();
  const scheduledAt = String(req.body?.scheduledAt || new Date(Date.now() + 2 * 86400000).toISOString());
  const meetingType = req.body?.meetingType || 'PORTAL_CHECKIN';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined;

  const appt = {
    id: `appt-${uuidv4().slice(0, 8)}`,
    title,
    scheduledAt,
    durationMinutes: Number(req.body?.durationMinutes) || 30,
    status: 'REQUESTED' as const,
    meetingType,
    notes,
    createdAt: new Date().toISOString(),
  };
  client.appointments = [appt, ...(client.appointments || [])];
  saveClient(client);

  res.status(201).json({ success: true, data: appt });
});

// PATCH /api/clients/:id/appointments/:apptId — Staff updates appointment status
clientsV2Router.patch('/:id/appointments/:apptId', requireWriteRole, (req, res) => {
  const client = getClientById(req.params.id);
  if (!client) return res.status(404).json({ success: false, error: 'Client not found' });

  const appt = (client.appointments || []).find((a) => a.id === req.params.apptId);
  if (!appt) return res.status(404).json({ success: false, error: 'Appointment not found' });

  if (req.body?.status) appt.status = req.body.status;
  if (req.body?.scheduledAt) appt.scheduledAt = String(req.body.scheduledAt);
  saveClient(client);

  res.json({ success: true, data: appt });
});
