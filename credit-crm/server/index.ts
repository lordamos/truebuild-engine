import { app, runScheduledEmailChecks } from './app.js';
import { initializeDataStore } from './core/dataStore.js';

const PORT = process.env.PORT || 3002;

if (!process.env.VERCEL) {
  await initializeDataStore();
  app.listen(PORT, () => {
    console.log(`\n🚀 Credit Acceleration CRM running at http://localhost:${PORT}`);
    console.log(`🌍 Jurisdiction: Brevard County, Florida\n`);

    // Start the automated scheduler - runs every hour
    setInterval(async () => {
      try {
        const result = await runScheduledEmailChecks();
        if (result.overdueSent || result.postCareSent || result.followUp30Sent) {
          console.log('[Scheduler] Emails dispatched:', result);
        }
      } catch (err: any) {
        console.error('[Scheduler] Error:', err.message);
      }
    }, 60 * 60 * 1000);
  });
}

export default app;
