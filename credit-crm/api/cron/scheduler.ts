import { handleSchedule } from '@vercel/schedules';
import { runScheduledEmailChecks } from '../../server/app.js';

export const POST = handleSchedule(async (metadata) => {
  const result = await runScheduledEmailChecks();
  console.log(
    `[Vercel Schedule:${metadata.name}] run ${metadata.executionId}:`,
    result
  );
});
