import Mailjet from 'node-mailjet';
import type { Client } from '../../shared/types/credit.js';
import { missingServiceMessage } from '../../shared/clientReadiness.js';
import { isPlaceholderValue } from './envConfig.js';

function getMailjetClient(client?: Client) {
  const conn = client?.serviceConnections?.mailjet;
  if (conn?.apiKey && conn?.secretKey && !isPlaceholderValue(conn.apiKey) && !isPlaceholderValue(conn.secretKey)) {
    return Mailjet.apiConnect(conn.apiKey, conn.secretKey);
  }
  if (
    conn?.mode === 'AGENCY_MANAGED' &&
    client?.serviceConnections?.letterstream?.mode === 'AGENCY_PAID' &&
    client?.serviceConnections?.letterstream?.stripePaymentStatus === 'PAID'
  ) {
    const aKey = (process.env.AGENCY_MAILJET_API_KEY || '').trim();
    const aSec = (process.env.AGENCY_MAILJET_SECRET_KEY || '').trim();
    if (aKey && aSec && !isPlaceholderValue(aKey) && !isPlaceholderValue(aSec)) {
      return Mailjet.apiConnect(aKey, aSec);
    }
  }
  return null;
}

export interface SendEmailParams {
  client?: Client;
  toEmail: string;
  toName: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
}

export interface SendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendEmail(params: SendEmailParams): Promise<SendResult> {
  const conn = params.client?.serviceConnections?.mailjet;
  const fromEmail = conn?.fromEmail || (conn?.mode === 'AGENCY_MANAGED' ? (process.env.AGENCY_MAILJET_FROM_EMAIL || '').trim() : '');
  const fromName = conn?.fromName || 'Credit Acceleration Team';
  const notConnected = params.client
    ? missingServiceMessage(params.client, 'Mailjet')
    : 'No client Mailjet account is connected. The client must sign up for Mailjet themselves and connect their own account.';

  if (!fromEmail || isPlaceholderValue(fromEmail)) {
    return { success: false, error: notConnected };
  }
  const mj = getMailjetClient(params.client);
  if (!mj) {
    return { success: false, error: notConnected };
  }

  try {
    const result = await mj.post('send', { version: 'v3.1' }).request({
      Messages: [
        {
          From: { Email: fromEmail, Name: fromName },
          To: [{ Email: params.toEmail, Name: params.toName }],
          Subject: params.subject,
          TextPart: params.textBody || stripHtml(params.htmlBody),
          HTMLPart: params.htmlBody,
        },
      ],
    });

    const body = result.body as any;
    const msgId = body?.Messages?.[0]?.To?.[0]?.MessageID?.toString() ?? 'unknown';
    return { success: true, messageId: msgId };
  } catch (err: any) {
    return { success: false, error: err?.message ?? 'Mailjet send failed' };
  }
}

export async function testMailjetConnection(client?: Client): Promise<{
  success: boolean;
  message: string;
  status: 'CONNECTED' | 'UNCONFIGURED' | 'ERROR';
}> {
  const fromEmail = client?.serviceConnections?.mailjet?.fromEmail || '';
  const mj = getMailjetClient(client);
  const notConnected = client
    ? missingServiceMessage(client, 'Mailjet')
    : 'Mailjet is connected per client. The client must sign up for Mailjet themselves and connect their own account on their client record.';
  if (!mj || !fromEmail || isPlaceholderValue(fromEmail)) {
    return { success: false, message: notConnected, status: 'UNCONFIGURED' };
  }

  try {
    await mj.get('sender', { version: 'v3' }).request();
    return {
      success: true,
      message: `Mailjet API authenticated and ready to dispatch from ${fromEmail}.`,
      status: 'CONNECTED',
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Mailjet connection check failed: ${err?.message || 'Unauthorized or unreachable'}`,
      status: 'ERROR',
    };
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
