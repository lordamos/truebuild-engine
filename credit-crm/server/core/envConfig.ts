import { validateEin } from '../../shared/einGenerator.js';

/**
 * Centralized environment variable resolution and placeholder detection
 * for Credit Acceleration CRM. Never logs or returns secret values.
 */

const PLACEHOLDER_PATTERNS = [
  'xx-xxxxxxx',
  '00-0000000',
  '12-3456789',
  'placeholder',
  'changeme',
  'change-in-prod',
  'change_me',
  'your_',
  'your-',
  'replace_me',
  'dummy',
  'example.com',
  'domain.com',
  'todo',
  '***masked***',
  'ls_live_key_...',
];

export function isPlaceholderValue(value?: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return false;
  return PLACEHOLDER_PATTERNS.some((pattern) => normalized.includes(pattern));
}

export function isValidEin(value?: string | null): boolean {
  return validateEin(value).valid;
}

export interface EnvRuntimeConfig {
  companyEin: string;
  companyName: string;
  agencyName: string;
  agencyEmail: string;
  agencyPhone: string;
  mailjetApiKey: string;
  mailjetSecretKey: string;
  mailjetFromEmail: string;
  mailjetFromName: string;
  letterstreamApiKey: string;
  letterstreamApiSecret: string;
  monitoringProvider: string;
  monitoringApiKey: string;
  monitoringApiSecret: string;
  monitoringSyncUrl: string;
  adminEmail: string;
  adminPassword: string;
  sessionSecret: string;
  authRequired: boolean;
  demoEnabled: boolean;
  simulatedDispatchAllowed: boolean;
}

export function isDemoModeEnabled(): boolean {
  if (process.env.ALLOW_DEMO_MODE === 'true') return true;
  if (process.env.ALLOW_DEMO_MODE === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

export function isSimulatedDispatchAllowed(): boolean {
  if (process.env.ALLOW_SIMULATED_DISPATCH === 'true') return true;
  if (process.env.ALLOW_SIMULATED_DISPATCH === 'false') return false;
  return false;
}

export function getEnvRuntimeConfig(): EnvRuntimeConfig {
  const adminEmail = (process.env.CRM_ADMIN_EMAIL || '').trim();
  const adminPassword = process.env.CRM_ADMIN_PASSWORD || '';
  const sessionSecret = (process.env.CRM_SESSION_SECRET || process.env.SECRET_KEY || '').trim();
  const explicitAuth = process.env.CRM_AUTH_REQUIRED === 'true';
  const authRequired = explicitAuth || Boolean(adminPassword);


  return {
    companyEin: (process.env.COMPANY_EIN || process.env.AGENCY_EIN || process.env.EIN || '').trim(),
    companyName: (process.env.COMPANY_NAME || '').trim(),
    agencyName: (process.env.AGENCY_NAME || '').trim(),
    agencyEmail: (process.env.AGENCY_EMAIL || '').trim(),
    agencyPhone: (process.env.AGENCY_PHONE || '').trim(),
    mailjetApiKey: (process.env.MAILJET_API_KEY || '').trim(),
    mailjetSecretKey: (process.env.MAILJET_SECRET_KEY || '').trim(),
    mailjetFromEmail: (process.env.MAILJET_FROM_EMAIL || process.env.FROM_EMAIL || '').trim(),
    mailjetFromName: (process.env.MAILJET_FROM_NAME || '').trim(),
    letterstreamApiKey: (process.env.LETTERSTREAM_API_KEY || '').trim(),
    letterstreamApiSecret: (process.env.LETTERSTREAM_API_SECRET || '').trim(),
    monitoringProvider: (
      process.env.MONITORING_PROVIDER ||
      process.env.CREDIT_MONITORING_PROVIDER ||
      ''
    ).trim(),
    monitoringApiKey: (process.env.MONITORING_API_KEY || '').trim(),
    monitoringApiSecret: (process.env.MONITORING_API_SECRET || '').trim(),
    monitoringSyncUrl: (process.env.MONITORING_SYNC_URL || '').trim(),
    adminEmail,
    adminPassword,
    sessionSecret,
    authRequired,
    demoEnabled: isDemoModeEnabled(),
    simulatedDispatchAllowed: isSimulatedDispatchAllowed(),
  };
}

/**
 * Returns environment variable KEY NAMES (never values) that contain placeholders.
 */
export function detectEnvPlaceholders(): string[] {
  const checkedKeys = [
    'COMPANY_EIN',
    'AGENCY_EIN',
    'EIN',
    'MONITORING_PROVIDER',
    'CREDIT_MONITORING_PROVIDER',
    'MONITORING_API_KEY',
    'MONITORING_API_SECRET',
    'CRM_ADMIN_EMAIL',
    'CRM_ADMIN_PASSWORD',
    'CRM_SESSION_SECRET',
    'SECRET_KEY',
    'MAILJET_API_KEY',
    'MAILJET_SECRET_KEY',
    'MAILJET_FROM_EMAIL',
    'LETTERSTREAM_API_KEY',
    'LETTERSTREAM_API_SECRET',
  ];

  const flagged: string[] = [];
  for (const key of checkedKeys) {
    const val = process.env[key];
    if (val && isPlaceholderValue(val)) {
      flagged.push(key);
    }
  }
  return flagged;
}
