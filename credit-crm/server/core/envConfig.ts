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
  companyName: string;
  agencyName: string;
  agencyEmail: string;
  agencyPhone: string;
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
  return false;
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
    companyName: (process.env.COMPANY_NAME || '').trim(),
    agencyName: (process.env.AGENCY_NAME || '').trim(),
    agencyEmail: (process.env.AGENCY_EMAIL || '').trim(),
    agencyPhone: (process.env.AGENCY_PHONE || '').trim(),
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
    'CRM_ADMIN_EMAIL',
    'CRM_ADMIN_PASSWORD',
    'CRM_SESSION_SECRET',
    'SECRET_KEY',
    'WEBHOOK_SIGNING_SECRET',
    'TRUEBUILD_API_KEY',
    'TRUEBUILD_ENCRYPTION_KEY',
    'DOCUMENT_ENCRYPTION_KEY',
    'OPENROUTER_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'NVIDIA_API_KEY',
    'STRIPE_SECRET_KEY',
    'AGENCY_LETTERSTREAM_API_KEY',
    'AGENCY_MAILJET_API_KEY',
    'AGENCY_MAILJET_SECRET_KEY',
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
