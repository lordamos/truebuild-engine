import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-persistence-'));
process.env.CREDIT_CRM_DATA_FILE = path.join(tmp, 'store.json');
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'production';

const { initializeDataStore, getPersistenceStatus, getRawStore, replaceStore, flushDataStore } =
  await import('../server/core/dataStore.js');

await initializeDataStore();
assert.equal(getPersistenceStatus().mode, 'file');
assert.equal(getPersistenceStatus().durable, false);
// File mode in production is a warning, not a write error: flush must not throw,
// otherwise every mutating API response 503s in file-backed deployments/CI.
assert.equal(getPersistenceStatus().error, null);
assert.match(getPersistenceStatus().warning || '', /DATABASE_URL is not configured/);
const store = getRawStore();
store.clients = [{ id: 'test-persistence' } as never];
replaceStore(store);
await flushDataStore();
const onDisk = JSON.parse(fs.readFileSync(process.env.CREDIT_CRM_DATA_FILE, 'utf-8'));
assert.equal(onDisk.clients[0].id, 'test-persistence');
console.log('persistence.test.ts passed');
