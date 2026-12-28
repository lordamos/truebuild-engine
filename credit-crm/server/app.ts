import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { clientRouter } from './routes/clients.js';
import { clientsV2Router } from './routes/clientsV2.js';
import { agencyRouter, orchestratorClientRouter } from './routes/orchestrator.js';
import { clientPortalRouter } from './routes/clientPortal.js';
import { fundingReadinessRouter } from './routes/fundingReadiness.js';
import { fcraWorkflowRouter } from './routes/fcraWorkflow.js';
import { settingsRouter } from './routes/settings.js';
import { authRouter } from './routes/auth.js';
import { monitoringRouter } from './routes/monitoring.js';
import { documentsRouter } from './routes/documents.js';
import { securityRouter, workspacesRouter } from './routes/security.js';
import { webhooksRouter } from './routes/webhooks.js';
import { isAuthRequired, requireClientRouteAuth, requireCrmAuth } from './core/auth.js';
import { isDemoModeEnabled, isSimulatedDispatchAllowed } from './core/envConfig.js';
import { getMonitoringSyncStatus } from './core/monitoring.js';
import { flushDataStore, getAllClients, getPersistenceStatus, saveClient } from './core/dataStore.js';
import {
  getClientsNeedingOverdueAlert,
  getClientsNeedingPostCare,
  getClientsNeeding30DayFollowup,
  dispatchEmail,
} from './core/emailScheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();

app.use(cors());
// Raw-body HMAC webhook receiver MUST be mounted before express.json() so signature verification hashes exact bytes
app.use(webhooksRouter);
app.use(express.json({ limit: '25mb' }));
// Durability gate: mutating responses are not sent until queued Postgres writes flush.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const originalJson = res.json.bind(res);
  let flushed = false;
  res.json = ((body: unknown) => {
    if (flushed) return originalJson(body);
    flushed = true;
    flushDataStore()
      .then(() => originalJson(body))
      .catch((err: Error) => {
        if (!res.headersSent) res.status(503);
        originalJson({ error: 'Persistence write failed', detail: err.message });
      });
    return res;
  }) as typeof res.json;
  next();
});

// Public Auth & Health Routes
app.use('/api/auth', authRouter);

// Health
app.get('/api/health', (_req, res) => {
  const monitoring = getMonitoringSyncStatus();
  res.json({
    status: 'healthy',
    service: 'Credit Acceleration CRM',
    version: '1.0.0',
    authRequired: isAuthRequired(),
    demoEnabled: isDemoModeEnabled(),
    simulatedDispatchAllowed: isSimulatedDispatchAllowed(),
    monitoringMode: monitoring.mode,
    clientsWithEin: monitoring.clientsWithEin,
    clientsWithMonitoring: monitoring.clientsWithMonitoring,
    clientsWithMailjet: monitoring.clientsWithMailjet,
    clientsWithLetterstream: monitoring.clientsWithLetterstream,
    integrityPassed: monitoring.integrity.passed,
    persistence: getPersistenceStatus(),
    deployCommit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null,
    productionReady: monitoring.productionReady && isAuthRequired() && !isDemoModeEnabled() && !isSimulatedDispatchAllowed() && getPersistenceStatus().durable,
    blockers: monitoring.blockers,
    timestamp: new Date().toISOString(),
  });
});

// Protected CRM API Routes (public intake token routes exempted inside requireClientRouteAuth)
app.use('/api/clients', requireClientRouteAuth, fcraWorkflowRouter);
app.use('/api/clients', requireClientRouteAuth, fundingReadinessRouter);
app.use('/api/clients', requireClientRouteAuth, clientsV2Router);
app.use('/api/clients', requireClientRouteAuth, orchestratorClientRouter);
app.use('/api/clients', requireClientRouteAuth, clientRouter);
app.use('/api/settings', requireCrmAuth, settingsRouter);
app.use('/api/monitoring', requireCrmAuth, monitoringRouter);
app.use('/api/documents', requireCrmAuth, documentsRouter);
app.use('/api/security', requireCrmAuth, securityRouter);
app.use('/api/workspaces', requireCrmAuth, workspacesRouter);
app.use('/api/agency', requireCrmAuth, agencyRouter);
app.use('/api/portal', clientPortalRouter);

/** Run overdue, 45-day post-care, and 30-day follow-up email checks once. */
export async function runScheduledEmailChecks() {
  const clients = getAllClients();
  const overdue = getClientsNeedingOverdueAlert(clients);
  const postCare = getClientsNeedingPostCare(clients);
  const followUp30 = getClientsNeeding30DayFollowup(clients);

  for (const client of overdue) {
    const entry = await dispatchEmail(client, 'OVERDUE_48H');
    client.emailLog.push(entry);
    if (client.invoice) client.invoice.overdueAlertSent = true;
    saveClient(client);
  }
  for (const client of postCare) {
    const entry = await dispatchEmail(client, 'POST_CARE_45DAY');
    client.emailLog.push(entry);
    saveClient(client);
  }
  for (const client of followUp30) {
    const entry = await dispatchEmail(client, 'DISPUTE_30DAY_FOLLOWUP');
    client.emailLog.push(entry);
    saveClient(client);
  }

  return {
    overdueSent: overdue.length,
    postCareSent: postCare.length,
    followUp30Sent: followUp30.length,
  };
}

// Serve static frontend in standalone Node mode (Vercel serves Vite dist/ directly via CDN)
if (!process.env.VERCEL) {
  const distPath = path.resolve(__dirname, '../dist');
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

export default app;
