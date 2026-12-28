# Persistence

Production dossiers must live in Postgres, not the Render filesystem.
Render web services have an ephemeral filesystem: `data/store.json` is reset
on deploy/restart, which wiped dossiers.

## Required production env

- `DATABASE_URL` — Postgres connection string. `render.yaml` provisions
  `credit-acceleration-db` (basic-256mb, Ohio, Postgres 16) and injects its
  internal `connectionString` into `credit-acceleration-crm`.
- Alternative: set `DATABASE_URL` manually in Render to a Supabase/Neon
  Postgres connection string. Do not commit the value.

## Behavior

- On boot `initializeDataStore()` creates `crm_store(id, data jsonb, updated_at)`
  if needed (migration), loads `id='main'`, or seeds it once from local JSON.
- Writes update an in-memory cache and queue a Postgres upsert.
- Mutating API responses wait for `flushDataStore()` before responding.
- `GET /api/health` reports `persistence: {mode, durable, ready, error,
  databaseConfigured}` and `productionReady` is false unless durable.
- Without `DATABASE_URL`, local/dev falls back to atomic JSON file writes.
  Production logs an error and health shows `durable:false`.

## Existing live data

Data already lost from ephemeral disk cannot be recovered from the app.
Recreate dossiers after the Postgres-backed deploy is live, then verify
`/api/health` shows `persistence.mode="postgres"` and `durable=true` before
entering real client data.
