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
import pg from 'pg';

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
};

const DEFAULT_STORE: DataStore = {
  users: [],
  clients: [],
  settings: DEFAULT_SETTINGS,
  seedRuns: [],
  dispatchEvents: [],
  version: '1.0.0',
};

type PersistenceMode = 'postgres' | 'file';
let cachedStore: DataStore | null = null;
let pgPool: pg.Pool | null = null;
let persistenceMode: PersistenceMode = 'file';
let persistenceReady = false;
let persistenceError: string | null = null;
let persistenceWarning: string | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let cachedFilePath: string | null = null;

export function getPersistenceStatus() {
  return {
    mode: persistenceMode,
    durable: persistenceMode === 'postgres' && persistenceReady && !persistenceError,
    ready: persistenceReady,
    error: persistenceError,
    warning: persistenceWarning,
    databaseConfigured: Boolean((process.env.DATABASE_URL || '').trim()),
  };
}

export function resolveStoreId(): string {
  const raw = (process.env.CREDIT_CRM_STORE_ID || '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : 'main';
}

export async function initializeDataStore(): Promise<void> {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    persistenceMode = 'file';
    cachedStore = readFileStore();
    persistenceReady = true;
    if (process.env.NODE_ENV === 'production') {
      // Warning only: file mode is not durable (productionReady stays false),
      // but it must not poison flushDataStore() into 503ing every mutation.
      persistenceWarning = 'DATABASE_URL is not configured; production data is on ephemeral filesystem and will be lost on deploy/restart.';
      console.error(`[persistence] ${persistenceWarning}`);
    }
    return;
  }
  persistenceMode = 'postgres';
  pgPool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: /sslmode=require|supabase\.co|render\.com/i.test(databaseUrl) ? { rejectUnauthorized: false } : undefined,
    max: 5,
  });
  await pgPool.query(`CREATE TABLE IF NOT EXISTS crm_store (
    id TEXT PRIMARY KEY,
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const existing = await pgPool.query<{ data: DataStore }>('SELECT data FROM crm_store WHERE id = $1', [resolveStoreId()]);
  if (existing.rows[0]?.data) {
    cachedStore = existing.rows[0].data;
  } else {
    // One-time migration: seed Postgres from bundled/local JSON if present.
    cachedStore = readFileStore();
    await pgPool.query(
      'INSERT INTO crm_store (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING',
      [resolveStoreId(), JSON.stringify(cachedStore)],
    );
    const seeded = await pgPool.query<{ data: DataStore }>('SELECT data FROM crm_store WHERE id = $1', [resolveStoreId()]);
    if (seeded.rows[0]?.data) cachedStore = seeded.rows[0].data;
  }
  persistenceReady = true;
  persistenceError = null;
  persistenceWarning = null;
  console.log('[persistence] Postgres durable store ready');
}

export async function flushDataStore(): Promise<void> {
  await writeQueue;
  if (persistenceError) throw new Error(persistenceError);
}

function ensureDataDir(dataDir: string) {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function readFileStore(): DataStore {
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

function readStore(): DataStore {
  if (persistenceMode === 'file') {
    const { dataFile } = resolveDataFile();
    if (!cachedStore || cachedFilePath !== dataFile) {
      cachedStore = readFileStore();
      cachedFilePath = dataFile;
    }
  } else if (!cachedStore) cachedStore = readFileStore();
  // Clone so callers cannot mutate cache without writeStore().
  return JSON.parse(JSON.stringify(cachedStore)) as DataStore;
}

function writeStore(store: DataStore): void {
  cachedStore = JSON.parse(JSON.stringify(store)) as DataStore;
  if (persistenceMode === 'postgres' && pgPool) {
    const snapshot = JSON.stringify(cachedStore);
    writeQueue = writeQueue.then(async () => {
      await pgPool!.query(
        `INSERT INTO crm_store (id, data, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [resolveStoreId(), snapshot],
      );
      persistenceError = null;
    }).catch((err: Error) => {
      persistenceError = `Postgres write failed: ${err.message}`;
      console.error('[persistence]', persistenceError);
    });
    return;
  }
  const { dataDir, dataFile } = resolveDataFile();
  cachedFilePath = dataFile;
  ensureDataDir(dataDir);
  const tmp = `${dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, dataFile);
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

const LEGACY_GLOBAL_SERVICE_FIELDS = [
  'letterstreamSandbox', 'ein', 'mailjetApiKey', 'mailjetSecretKey', 'fromEmail', 'fromName',
  'letterstreamApiKey', 'letterstreamApiSecret', 'monitoringProvider', 'monitoringApiKey',
  'monitoringApiSecret', 'monitoringSyncUrl', 'monitoringLastSyncAt',
] as const;
function stripLegacyGlobalServices<T extends object>(settings: T): T {
  const clean: Record<string, unknown> = { ...(settings as Record<string, unknown>) };
  for (const field of LEGACY_GLOBAL_SERVICE_FIELDS) delete clean[field];
  return clean as T;
}

// ── Settings ─────────────────────────────────────────────────
export function getSettings(): ProviderSettings {
  const stored = stripLegacyGlobalServices(readStore().settings || DEFAULT_SETTINGS);
  const env = getEnvRuntimeConfig();

  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    name: env.agencyName || stored.name || DEFAULT_SETTINGS.name,
    email: env.agencyEmail || stored.email || DEFAULT_SETTINGS.email,
    phone: env.agencyPhone || stored.phone || DEFAULT_SETTINGS.phone,
    companyName: env.companyName || stored.companyName || DEFAULT_SETTINGS.companyName,
  };
}

export function saveSettings(settings: ProviderSettings): ProviderSettings {
  const store = readStore();
  const clean = stripLegacyGlobalServices(settings);
  store.settings = clean;
  writeStore(store);
  return clean;
}
