import fs from 'fs';
import path from 'path';
import { getMonitoringSyncStatus } from '../server/core/monitoring.js';
import { getDispatchEvents, getSeedRuns } from '../server/core/dataStore.js';

function main() {
  const args = process.argv.slice(2);
  const requireSeed = args.includes('--require-seed');
  const requireDispatch = args.includes('--require-dispatch');
  const allowUnconfigured = args.includes('--allow-unconfigured');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : undefined;

  const status = getMonitoringSyncStatus();
  const seedRuns = getSeedRuns();
  const dispatchEvents = getDispatchEvents();

  const failures: string[] = [];
  if (status.placeholderDetected) {
    failures.push(`Placeholder values detected: ${status.placeholders.join(', ')}`);
  }
  if (!status.integrity.passed) {
    failures.push(`Integrity audit failed with ${status.integrity.issues.length} issue(s)`);
  }
  if (!allowUnconfigured && !status.syncReady) {
    failures.push(`Monitoring sync not ready: ${status.message}`);
  }
  if (requireSeed && seedRuns.length === 0) {
    failures.push('Expected at least 1 recorded seed run');
  }
  if (requireSeed && seedRuns[0] && !seedRuns[0].integrityPassed) {
    failures.push('Latest seed run failed integrity verification');
  }
  if (requireDispatch && status.dispatchSummary.totalEvents === 0) {
    failures.push('Expected at least 1 recorded dispatch event');
  }

  const report = {
    checkedAt: new Date().toISOString(),
    passed: failures.length === 0,
    failures,
    monitoring: {
      provider: status.provider,
      mode: status.mode,
      clientsWithEin: status.clientsWithEin,
      clientsWithMonitoring: status.clientsWithMonitoring,
      syncReady: status.syncReady,
      productionReady: status.productionReady,
      blockers: status.blockers,
      seedSummary: status.seedSummary,
      dispatchSummary: status.dispatchSummary,
      integrity: status.integrity,
    },
    recentSeedRuns: seedRuns.slice(0, 5),
    recentDispatchEvents: dispatchEvents.slice(0, 10),
  };

  const json = JSON.stringify(report, null, 2);
  if (outPath) {
    const resolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, json);
  }
  console.log(json);

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main();
