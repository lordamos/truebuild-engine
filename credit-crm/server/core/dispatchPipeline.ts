import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import type {
  Client,
  DispatchEventRecord,
  DispatchTransportMode,
  DisputeLetter,
  EmailStage,
  ProviderSettings,
} from '../../shared/types/credit.js';
import { getSettings, recordDispatchEvent } from './dataStore.js';
import { isSimulatedDispatchAllowed } from './envConfig.js';
import { sendEmail, type SendEmailParams, type SendResult } from './mailer.js';
import {
  generateSimulatedTracking,
  prepareLetterStreamAddresses,
  sendLetterThroughLetterStream,
  type LetterStreamJobResult,
} from './letterstream.js';

export type DispatchEventListener = (event: DispatchEventRecord) => void;
const listeners = new Set<DispatchEventListener>();

export function onDispatchEvent(listener: DispatchEventListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitDispatchEvent(event: DispatchEventRecord): DispatchEventRecord {
  recordDispatchEvent(event);
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // keep pipeline non-blocking for listener errors
    }
  }
  return event;
}

export function resolveDispatchTransportMode(requestedSimulation?: boolean): {
  allowed: boolean;
  mode: DispatchTransportMode;
  reason?: string;
} {
  const simAllowed = isSimulatedDispatchAllowed();
  if (requestedSimulation) {
    if (!simAllowed) {
      return {
        allowed: false,
        mode: 'LIVE',
        reason: 'Simulated dispatch is disabled in production (set ALLOW_SIMULATED_DISPATCH=true only in non-production/CI).',
      };
    }
    return { allowed: true, mode: 'SIMULATION' };
  }
  return { allowed: true, mode: 'LIVE' };
}

export interface EmailDispatchPipelineInput {
  clientId: string;
  stage: EmailStage;
  email: SendEmailParams;
  simulate?: boolean;
  correlationId?: string;
}

export interface EmailDispatchPipelineOutput {
  result: SendResult;
  transportMode: DispatchTransportMode;
  correlationId: string;
  events: DispatchEventRecord[];
}

export async function dispatchEmailThroughPipeline(
  input: EmailDispatchPipelineInput
): Promise<EmailDispatchPipelineOutput> {
  const correlationId = input.correlationId || `corr-email-${uuidv4().slice(0, 8)}`;
  const resolution = resolveDispatchTransportMode(input.simulate);
  const events: DispatchEventRecord[] = [];

  events.push(
    emitDispatchEvent({
      id: uuidv4(),
      correlationId,
      channel: 'EMAIL',
      eventType: 'DISPATCH_QUEUED',
      stageOrLetterType: input.stage,
      clientId: input.clientId,
      recipient: input.email.toEmail,
      provider: 'MAILJET',
      transportMode: resolution.mode,
      status: 'QUEUED',
      timestamp: new Date().toISOString(),
    })
  );

  if (!resolution.allowed) {
    events.push(
      emitDispatchEvent({
        id: uuidv4(),
        correlationId,
        channel: 'EMAIL',
        eventType: 'DISPATCH_FAILED',
        stageOrLetterType: input.stage,
        clientId: input.clientId,
        recipient: input.email.toEmail,
        provider: 'MAILJET',
        transportMode: 'LIVE',
        status: 'FAILED',
        error: resolution.reason,
        timestamp: new Date().toISOString(),
      })
    );
    return {
      result: { success: false, error: resolution.reason },
      transportMode: 'LIVE',
      correlationId,
      events,
    };
  }

  if (resolution.mode === 'SIMULATION') {
    const simMsgId = `SIM-MJ-${crypto
      .createHash('sha256')
      .update(`${correlationId}:${input.clientId}:${input.stage}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase()}`;

    events.push(
      emitDispatchEvent({
        id: uuidv4(),
        correlationId,
        channel: 'EMAIL',
        eventType: 'DISPATCH_SIMULATED',
        stageOrLetterType: input.stage,
        clientId: input.clientId,
        recipient: input.email.toEmail,
        provider: 'MAILJET',
        transportMode: 'SIMULATION',
        status: 'SIMULATED',
        externalId: simMsgId,
        timestamp: new Date().toISOString(),
      })
    );
    return {
      result: { success: true, messageId: simMsgId },
      transportMode: 'SIMULATION',
      correlationId,
      events,
    };
  }

  const sendResult = await sendEmail(input.email);
  events.push(
    emitDispatchEvent({
      id: uuidv4(),
      correlationId,
      channel: 'EMAIL',
      eventType: sendResult.success ? 'DISPATCH_SENT' : 'DISPATCH_FAILED',
      stageOrLetterType: input.stage,
      clientId: input.clientId,
      recipient: input.email.toEmail,
      provider: 'MAILJET',
      transportMode: 'LIVE',
      status: sendResult.success ? 'SENT' : 'FAILED',
      externalId: sendResult.messageId,
      error: sendResult.error,
      timestamp: new Date().toISOString(),
    })
  );

  return {
    result: sendResult,
    transportMode: 'LIVE',
    correlationId,
    events,
  };
}

export interface MailDispatchPipelineInput {
  client: Client;
  letter: DisputeLetter;
  bureau: 'Equifax' | 'Experian' | 'TransUnion';
  settings?: ProviderSettings;
  deliveryType?: 'CERTIFIED_ERR' | 'CERTIFIED_RR' | 'FIRST_CLASS';
  simulate?: boolean;
  correlationId?: string;
}

export interface MailDispatchPipelineOutput {
  success: boolean;
  transportMode: DispatchTransportMode;
  correlationId: string;
  jobResult?: LetterStreamJobResult;
  error?: string;
  events: DispatchEventRecord[];
}

export async function dispatchCertifiedMailThroughPipeline(
  input: MailDispatchPipelineInput
): Promise<MailDispatchPipelineOutput> {
  const settings = input.settings || getSettings();
  const correlationId =
    input.correlationId || `corr-mail-${input.client.id.slice(0, 8)}-${input.bureau.toLowerCase()}`;
  const requestedSimulation = Boolean(input.simulate);
  const resolution = resolveDispatchTransportMode(requestedSimulation);
  const events: DispatchEventRecord[] = [];

  events.push(
    emitDispatchEvent({
      id: uuidv4(),
      correlationId,
      channel: 'CERTIFIED_MAIL',
      eventType: 'DISPATCH_QUEUED',
      stageOrLetterType: input.letter.type,
      clientId: input.client.id,
      recipient: input.bureau,
      provider: 'LETTERSTREAM',
      transportMode: resolution.mode,
      status: 'QUEUED',
      timestamp: new Date().toISOString(),
    })
  );

  if (!resolution.allowed) {
    events.push(
      emitDispatchEvent({
        id: uuidv4(),
        correlationId,
        channel: 'CERTIFIED_MAIL',
        eventType: 'DISPATCH_FAILED',
        stageOrLetterType: input.letter.type,
        clientId: input.client.id,
        recipient: input.bureau,
        provider: 'LETTERSTREAM',
        transportMode: 'LIVE',
        status: 'FAILED',
        error: resolution.reason,
        timestamp: new Date().toISOString(),
      })
    );
    return {
      success: false,
      transportMode: 'LIVE',
      correlationId,
      error: resolution.reason,
      events,
    };
  }

  if (resolution.mode === 'SIMULATION') {
    try {
      const { bureauInfo, returnAddress, recipientAddress } = prepareLetterStreamAddresses(
        input.client,
        input.bureau
      );
      const estDelivery = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split('T')[0];
      const jobId = `SIM-LS-${crypto
        .createHash('sha256')
        .update(correlationId)
        .digest('hex')
        .slice(0, 6)
        .toUpperCase()}`;
      const trackingNumber = generateSimulatedTracking(correlationId);
      const cost = input.deliveryType === 'FIRST_CLASS' ? 1.75 : 8.85;

      const jobResult: LetterStreamJobResult = {
        success: true,
        simulated: true,
        jobId,
        trackingNumber,
        status: 'SIMULATED',
        cost,
        estimatedDeliveryDate: estDelivery,
        bureau: input.bureau,
        details: `Simulated Certified Mail event through unified dispatch pipeline for ${bureauInfo.legalName}`,
        rawResponse: {
          mode: 'SIMULATION',
          correlationId,
          recipientAddress,
          returnAddress,
        },
      };

      events.push(
        emitDispatchEvent({
          id: uuidv4(),
          correlationId,
          channel: 'CERTIFIED_MAIL',
          eventType: 'DISPATCH_SIMULATED',
          stageOrLetterType: input.letter.type,
          clientId: input.client.id,
          recipient: input.bureau,
          provider: 'LETTERSTREAM',
          transportMode: 'SIMULATION',
          status: 'SIMULATED',
          externalId: jobId,
          trackingNumber,
          timestamp: new Date().toISOString(),
        })
      );

      return {
        success: true,
        transportMode: 'SIMULATION',
        correlationId,
        jobResult,
        events,
      };
    } catch (err: any) {
      const errMsg = err?.message || 'Simulated mail preparation failed';
      events.push(
        emitDispatchEvent({
          id: uuidv4(),
          correlationId,
          channel: 'CERTIFIED_MAIL',
          eventType: 'DISPATCH_FAILED',
          stageOrLetterType: input.letter.type,
          clientId: input.client.id,
          recipient: input.bureau,
          provider: 'LETTERSTREAM',
          transportMode: 'SIMULATION',
          status: 'FAILED',
          error: errMsg,
          timestamp: new Date().toISOString(),
        })
      );
      return {
        success: false,
        transportMode: 'SIMULATION',
        correlationId,
        error: errMsg,
        events,
      };
    }
  }

  try {
    const jobResult = await sendLetterThroughLetterStream({
      client: input.client,
      letter: input.letter,
      bureau: input.bureau,
      settings,
      deliveryType: input.deliveryType,
      correlationId,
    });

    events.push(
      emitDispatchEvent({
        id: uuidv4(),
        correlationId,
        channel: 'CERTIFIED_MAIL',
        eventType: 'DISPATCH_SENT',
        stageOrLetterType: input.letter.type,
        clientId: input.client.id,
        recipient: input.bureau,
        provider: 'LETTERSTREAM',
        transportMode: 'LIVE',
        status: 'SENT',
        externalId: jobResult.jobId,
        trackingNumber: jobResult.trackingNumber,
        timestamp: new Date().toISOString(),
      })
    );

    return {
      success: true,
      transportMode: 'LIVE',
      correlationId,
      jobResult,
      events,
    };
  } catch (err: any) {
    const errMsg = err?.message || 'LetterStream dispatch failed';
    events.push(
      emitDispatchEvent({
        id: uuidv4(),
        correlationId,
        channel: 'CERTIFIED_MAIL',
        eventType: 'DISPATCH_FAILED',
        stageOrLetterType: input.letter.type,
        clientId: input.client.id,
        recipient: input.bureau,
        provider: 'LETTERSTREAM',
        transportMode: 'LIVE',
        status: 'FAILED',
        error: errMsg,
        timestamp: new Date().toISOString(),
      })
    );
    return {
      success: false,
      transportMode: 'LIVE',
      correlationId,
      error: errMsg,
      events,
    };
  }
}
