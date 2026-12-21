import crypto from 'node:crypto';
import express from 'express';
import { getAllClients, getRawStore, replaceStore, saveClient } from '../core/dataStore.js';
import { recordAuditEvent } from '../core/security.js';

export const webhooksRouter = express.Router();

const MAX_REPLAY_WINDOW_SECONDS = 300;

export function verifyTrueBuildWebhookSignature(
  secret: string,
  timestampHeader: string,
  signatureHeader: string,
  rawBody: Buffer
): { valid: boolean; reason?: string } {
  if (!secret) {
    return { valid: false, reason: 'WEBHOOK_SIGNING_SECRET not configured' };
  }
  if (!timestampHeader || !signatureHeader || !Buffer.isBuffer(rawBody)) {
    return { valid: false, reason: 'Missing signature headers or raw payload' };
  }
  if (!/^\d+$/.test(timestampHeader.trim())) {
    return { valid: false, reason: 'Invalid X-TrueBuild-Timestamp header' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number(timestampHeader.trim())) > MAX_REPLAY_WINDOW_SECONDS) {
    return { valid: false, reason: 'Timestamp outside 300s replay window' };
  }

  const normalizedSig = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedSig)) {
    return { valid: false, reason: 'Invalid signature hex format' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader.trim()}.`)
    .update(rawBody)
    .digest('hex');

  const actualBuf = Buffer.from(normalizedSig, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch' };
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf)
    ? { valid: true }
    : { valid: false, reason: 'Signature mismatch' };
}

webhooksRouter.post(
  '/api/webhooks/truebuild',
  express.raw({ type: 'application/json', limit: '256kb' }),
  (req, res) => {
    const secret = (process.env.WEBHOOK_SIGNING_SECRET || '').trim();
    if (!secret) {
      return res.status(503).json({ success: false, error: 'WEBHOOK_SIGNING_SECRET is not configured.' });
    }

    const timestamp = req.get('X-TrueBuild-Timestamp') || '';
    const signature = req.get('X-TrueBuild-Signature') || '';
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');

    const check = verifyTrueBuildWebhookSignature(secret, timestamp, signature, rawBody);
    if (!check.valid) {
      return res.status(401).json({ success: false, error: check.reason || 'Invalid webhook signature' });
    }

    let event: any;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ success: false, error: 'Malformed webhook JSON payload' });
    }

    const eventId = String(
      event?.event_id || req.get('X-TrueBuild-Event-ID') || req.get('X-TrueBuild-Delivery') || ''
    ).trim();
    const eventName = String(event?.event || req.get('X-TrueBuild-Event') || 'credit.case_updated');
    if (!eventId) {
      return res.status(400).json({ success: false, error: 'Missing webhook event_id' });
    }

    const store = getRawStore();
    store.webhookDeliveries = store.webhookDeliveries || [];
    if (store.webhookDeliveries.some((w) => w.eventId === eventId)) {
      return res.status(200).json({
        received: true,
        idempotentReplay: true,
        eventId,
        event: eventName,
      });
    }

    store.webhookDeliveries.unshift({
      eventId,
      event: eventName,
      caseId: event?.case_id ? String(event.case_id) : undefined,
      jobId: event?.job_id ? String(event.job_id) : undefined,
      revision: typeof event?.revision === 'number' ? event.revision : undefined,
      stage: event?.stage ? String(event.stage) : undefined,
      receivedAt: new Date().toISOString(),
    });
    store.webhookDeliveries = store.webhookDeliveries.slice(0, 500);
    replaceStore(store);

    if (event?.case_id) {
      const target = getAllClients().find((c) => c.v3CaseId === event.case_id || c.id === event.case_id);
      if (target) {
        if (typeof event.revision === 'number') target.v3Revision = event.revision;
        saveClient(target);
      }
    }

    recordAuditEvent({
      actorEmail: 'truebuild-worker@system',
      actorRole: 'admin',
      action: 'TRUEBUILD_WEBHOOK_RECEIVED',
      resourceType: 'DISPATCH',
      resourceId: eventId,
      summary: `Processed signed event "${eventName}" (case=${event?.case_id || 'n/a'}, rev=${event?.revision ?? 'n/a'})`,
      ip: req.ip,
    });

    return res.status(200).json({
      received: true,
      idempotentReplay: false,
      eventId,
      event: eventName,
      revision: event?.revision ?? null,
    });
  }
);
