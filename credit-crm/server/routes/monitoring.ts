import express from 'express';
import { getMonitoringSyncStatus, runMonitoringSync } from '../core/monitoring.js';

export const monitoringRouter = express.Router();

// GET /api/monitoring/status
monitoringRouter.get('/status', (_req, res) => {
  const status = getMonitoringSyncStatus();
  res.json({ success: true, data: status });
});

// POST /api/monitoring/sync
monitoringRouter.post('/sync', async (_req, res) => {
  const result = await runMonitoringSync();
  res.json({
    success: true,
    data: result.status,
    remoteReachable: result.remoteReachable,
    message: result.syncNote,
  });
});
