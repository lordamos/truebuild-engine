import Mailjet from 'node-mailjet';
import { getSettings } from './dataStore.js';

function getMailjetClient() {
  const settings = getSettings();
  if (!settings.mailjetApiKey || !settings.mailjetSecretKey) {
    return null;
  }
  return Mailjet.apiConnect(settings.mailjetApiKey, settings.mailjetSecretKey);
}

export interface SendEmailParams {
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
  const settings = getSettings();
  const fromEmail = settings.fromEmail || settings.email;
  const fromName = settings.fromName || 'Credit Acceleration Team';

  if (!fromEmail) {
    console.warn('[Mailer] No fromEmail configured – email skipped, logging instead.');
    console.log(`[EMAIL PREVIEW]\nTo: ${params.toEmail}\nSubject: ${params.subject}\n---\n${params.textBody || params.htmlBody}`);
    return { success: true, messageId: 'PREVIEW_MODE' };
  }

  try {
    const mj = getMailjetClient();
    if (!mj) {
      console.warn('[Mailer] Mailjet credentials not configured – email logged in preview mode.');
      return { success: true, messageId: 'PREVIEW_MODE' };
    }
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
    console.log(`[Mailer] ✅ Sent to ${params.toEmail} | MJ ID: ${msgId}`);
    return { success: true, messageId: msgId };
  } catch (err: any) {
    console.error('[Mailer] ❌ Send failed:', err?.message);
    return { success: false, error: err?.message ?? 'Unknown error' };
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
