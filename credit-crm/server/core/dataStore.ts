import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AuthUserRecord,
  Client,
  DataStore,
  DispatchEventRecord,
  ProviderSettings,
  SeedRunRecord,
  ShellEntityRecord,
} from '../../shared/types/credit.js';
import { getEnvRuntimeConfig } from './envConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DATA_DIR = path.join(__dirname, '../../data');
const BUNDLED_DATA_FILE = path.join(BUNDLED_DATA_DIR, 'store.json');

function resolveDataFile(): { dataDir: string; dataFile: string; isCustomPath: boolean } {
  const override = (process.env.CREDIT_CRM_DATA_FILE || '').trim();
  if (override) {
    const resolved = path.resolve(override);
    return { dataDir: path.dirname(resolved), dataFile: resolved, isCustomPath: true };
  }
  // Vercel Functions mount the deployment bundle read-only; persist ephemeral runtime state under /tmp.
  const dataDir = process.env.VERCEL ? '/tmp/credit-crm-data' : BUNDLED_DATA_DIR;
  return { dataDir, dataFile: path.join(dataDir, 'store.json'), isCustomPath: false };
}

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
  users: [],
  clients: [],
  settings: DEFAULT_SETTINGS,
  seedRuns: [],
  dispatchEvents: [],
  version: '1.0.0',
};

function ensureDataDir(dataDir: string) {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function readStore(): DataStore {
  const { dataDir, dataFile, isCustomPath } = resolveDataFile();
  ensureDataDir(dataDir);
  if (!fs.existsSync(dataFile)) {
    const initialStore =
      !isCustomPath && dataFile !== BUNDLED_DATA_FILE && fs.existsSync(BUNDLED_DATA_FILE)
        ? fs.readFileSync(BUNDLED_DATA_FILE, 'utf-8')
        : JSON.stringify(DEFAULT_STORE, null, 2);
    fs.writeFileSync(dataFile, initialStore);
    return JSON.parse(initialStore) as DataStore;
  }
  const raw = fs.readFileSync(dataFile, 'utf-8');
  return JSON.parse(raw) as DataStore;
}

function writeStore(store: DataStore): void {
  const { dataDir, dataFile } = resolveDataFile();
  ensureDataDir(dataDir);
  fs.writeFileSync(dataFile, JSON.stringify(store, null, 2));
}

export function getRawStore(): DataStore {
  return readStore();
}

export function replaceStore(store: DataStore): void {
  writeStore(store);
}

// ── Shell & Auth Users ───────────────────────────────────────
export function getShellRecord(): ShellEntityRecord | undefined {
  return readStore().shell;
}

export function saveShellRecord(shell: ShellEntityRecord): ShellEntityRecord {
  const store = readStore();
  store.shell = shell;
  writeStore(store);
  return shell;
}

export function getAuthUsers(): AuthUserRecord[] {
  return readStore().users ?? [];
}

export function saveAuthUser(user: AuthUserRecord): AuthUserRecord {
  const store = readStore();
  const users = store.users ?? [];
  const idx = users.findIndex((u) => u.id === user.id || u.email.toLowerCase() === user.email.toLowerCase());
  if (idx >= 0) {
    users[idx] = user;
  } else {
    users.push(user);
  }
  store.users = users;
  writeStore(store);
  return user;
}

// ── Seed Runs & Dispatch Events ──────────────────────────────
export function getSeedRuns(): SeedRunRecord[] {
  return readStore().seedRuns ?? [];
}

export function recordSeedRun(run: SeedRunRecord): SeedRunRecord {
  const store = readStore();
  const runs = store.seedRuns ?? [];
  store.seedRuns = [run, ...runs].slice(0, 50);
  writeStore(store);
  return run;
}

export function getDispatchEvents(): DispatchEventRecord[] {
  return readStore().dispatchEvents ?? [];
}

export function recordDispatchEvent(evt: DispatchEventRecord): DispatchEventRecord {
  const store = readStore();
  const events = store.dispatchEvents ?? [];
  store.dispatchEvents = [evt, ...events].slice(0, 200);
  writeStore(store);
  return evt;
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
