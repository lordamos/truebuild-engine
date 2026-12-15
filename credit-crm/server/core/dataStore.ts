import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { DataStore, Client, ProviderSettings } from '../../shared/types/credit.js';
import { getEnvRuntimeConfig } from './envConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DATA_DIR = path.join(__dirname, '../../data');
const BUNDLED_DATA_FILE = path.join(BUNDLED_DATA_DIR, 'store.json');
// Vercel Functions mount the deployment bundle read-only; persist ephemeral runtime state under /tmp.
const DATA_DIR = process.env.VERCEL ? '/tmp/credit-crm-data' : BUNDLED_DATA_DIR;
const DATA_FILE = path.join(DATA_DIR, 'store.json');

const DEFAULT_SETTINGS: ProviderSettings = {
  name: '',
  email: '',
  phone: '',
  address: 'Palm Bay',
  city: 'Palm Bay',
  state: 'FL',
  zip: '32905',
  companyName: 'Credit Acceleration Services',
  ein: '',
  mailjetApiKey: '',
  mailjetSecretKey: '',
  fromEmail: '',
  fromName: 'Credit Acceleration Team',
  letterstreamApiKey: '',
  letterstreamApiSecret: '',
  monitoringProvider: '',
  monitoringApiKey: '',
  monitoringApiSecret: '',
  monitoringSyncUrl: '',
};

const DEFAULT_STORE: DataStore = {
  clients: [],
  settings: DEFAULT_SETTINGS,
  version: '1.0.0',
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStore(): DataStore {
  ensureDataDir();
  if (!fs.existsSync(DATA_FILE)) {
    const initialStore = fs.existsSync(BUNDLED_DATA_FILE)
      ? fs.readFileSync(BUNDLED_DATA_FILE, 'utf-8')
      : JSON.stringify(DEFAULT_STORE, null, 2);
    fs.writeFileSync(DATA_FILE, initialStore);
    return JSON.parse(initialStore) as DataStore;
  }
  const raw = fs.readFileSync(DATA_FILE, 'utf-8');
  return JSON.parse(raw) as DataStore;
}

function writeStore(store: DataStore): void {
  ensureDataDir();
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

// ── Clients ──────────────────────────────────────────────────
export function getAllClients(): Client[] {
  return readStore().clients;
}

export function getClientById(id: string): Client | undefined {
  return readStore().clients.find((c) => c.id === id);
}

export function getClientByToken(token: string): Client | undefined {
  return readStore().clients.find((c) => c.intakeToken === token);
}

export function saveClient(client: Client): Client {
  const store = readStore();
  const idx = store.clients.findIndex((c) => c.id === client.id);
  client.updatedAt = new Date().toISOString();
  if (idx >= 0) {
    store.clients[idx] = client;
  } else {
    store.clients.push(client);
  }
  writeStore(store);
  return client;
}

export function deleteClient(id: string): boolean {
  const store = readStore();
  const before = store.clients.length;
  store.clients = store.clients.filter((c) => c.id !== id);
  writeStore(store);
  return store.clients.length < before;
}

// ── Settings ─────────────────────────────────────────────────
export function getSettings(): ProviderSettings {
  const { letterstreamSandbox: _legacySandbox, ...stored } = (readStore().settings || DEFAULT_SETTINGS) as ProviderSettings & { letterstreamSandbox?: boolean };
  const env = getEnvRuntimeConfig();

  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    name: env.agencyName || stored.name || DEFAULT_SETTINGS.name,
    email: env.agencyEmail || stored.email || DEFAULT_SETTINGS.email,
    phone: env.agencyPhone || stored.phone || DEFAULT_SETTINGS.phone,
    companyName: env.companyName || stored.companyName || DEFAULT_SETTINGS.companyName,
    ein: env.companyEin || stored.ein || '',
    mailjetApiKey: env.mailjetApiKey || stored.mailjetApiKey || '',
    mailjetSecretKey: env.mailjetSecretKey || stored.mailjetSecretKey || '',
    fromEmail: env.mailjetFromEmail || stored.fromEmail || '',
    fromName: env.mailjetFromName || stored.fromName || DEFAULT_SETTINGS.fromName,
    letterstreamApiKey: env.letterstreamApiKey || stored.letterstreamApiKey || '',
    letterstreamApiSecret: env.letterstreamApiSecret || stored.letterstreamApiSecret || '',
    monitoringProvider: env.monitoringProvider || stored.monitoringProvider || '',
    monitoringApiKey: env.monitoringApiKey || stored.monitoringApiKey || '',
    monitoringApiSecret: env.monitoringApiSecret || stored.monitoringApiSecret || '',
    monitoringSyncUrl: env.monitoringSyncUrl || stored.monitoringSyncUrl || '',
  };
}

export function saveSettings(settings: ProviderSettings): ProviderSettings {
  const store = readStore();
  const { letterstreamSandbox: _legacySandbox, ...clean } = settings as ProviderSettings & { letterstreamSandbox?: boolean };
  store.settings = clean;
  writeStore(store);
  return clean;
}
