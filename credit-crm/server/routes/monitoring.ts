import express from 'express';
import { getDispatchEvents, getSeedRuns } from '../core/dataStore.js';
import {
  computeCommandCenterMetrics,
  getMonitoringSyncStatus,
  runDataIntegrityAudit,
  runMonitoringSync,
} from '../core/monitoring.js';

export const monitoringRouter = express.Router();

// GET /api/monitoring/command-center
monitoringRouter.get('/command-center', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  res.json({
    success: true,
    data: computeCommandCenterMetrics(undefined, workspaceId),
  });
});

// GET /api/monitoring/status
monitoringRouter.get('/status', (_req, res) => {
  const status = getMonitoringSyncStatus();
  res.json({ success: true, data: status });
});

// GET /api/monitoring/events
monitoringRouter.get('/events', (_req, res) => {
  res.json({
    success: true,
    data: {
      seedRuns: getSeedRuns(),
      dispatchEvents: getDispatchEvents(),
      integrity: runDataIntegrityAudit(),
    },
  });
});

// GET /api/monitoring/integrity
monitoringRouter.get('/integrity', (req, res) => {
  const report = runDataIntegrityAudit();
  const strict = req.query.strict === 'true';
  res.status(strict && !report.passed ? 422 : 200).json({
    success: report.passed,
    data: report,
  });
});

// POST /api/monitoring/sync
monitoringRouter.post('/sync', async (req, res) => {
  const result = await runMonitoringSync(req.body?.clientId);
  res.status(result.httpStatus).json({
    success: result.ok,
    data: result.status,
    remoteReachable: result.remoteReachable,
    message: result.syncNote,
    error: result.ok ? undefined : result.syncNote,
  });
});
