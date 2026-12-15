import Mailjet from 'node-mailjet';
import { getSettings } from './dataStore.js';
import { isPlaceholderValue } from './envConfig.js';

function getMailjetClient() {
  const settings = getSettings();
  if (
    !settings.mailjetApiKey ||
    !settings.mailjetSecretKey ||
    isPlaceholderValue(settings.mailjetApiKey) ||
    isPlaceholderValue(settings.mailjetSecretKey)
  ) {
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

  if (!fromEmail || isPlaceholderValue(fromEmail)) {
    return {
      success: false,
      error: 'Verified dispatch fromEmail (MAILJET_FROM_EMAIL) is not configured.',
    };
  }

  const mj = getMailjetClient();
  if (!mj) {
    return {
      success: false,
      error: 'Mailjet API key and secret key (MAILJET_API_KEY / MAILJET_SECRET_KEY) are not configured.',
    };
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

export async function testMailjetConnection(): Promise<{
  success: boolean;
  message: string;
  status: 'CONNECTED' | 'UNCONFIGURED' | 'ERROR';
}> {
  const settings = getSettings();
  const fromEmail = settings.fromEmail || settings.email;
  const mj = getMailjetClient();
  if (!mj) {
    return {
      success: false,
      message: 'Mailjet API key and secret key are not configured.',
      status: 'UNCONFIGURED',
    };
  }
  if (!fromEmail || isPlaceholderValue(fromEmail)) {
    return {
      success: false,
      message: 'Verified dispatch sender email (MAILJET_FROM_EMAIL) is not configured.',
      status: 'UNCONFIGURED',
    };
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
