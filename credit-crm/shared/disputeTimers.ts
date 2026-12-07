import { DISPUTE_ANGLE_META, type DisputeChannel, type DisputeType } from './types/credit.js';

export interface ScheduleTimersInput {
  deliveredDate?: string | null;
  extended45DayWindow?: boolean;
  responseReceivedDate?: string | null;
  followUpDays?: number;
  uspsArchiveBufferDays?: number;
}

export interface ScheduledDisputeTimers {
  investigationWindowDays: 30 | 45;
  investigationDueDate: string | null;
  uspsArchiveByDate: string | null;
  followUpWindowDays: number;
  followUpTargetDate: string | null;
}

export function addDaysIso(isoDateStr: string | undefined | null, days: number): string | null {
  if (!isoDateStr) return null;
  const normalized = isoDateStr.slice(0, 10);
  const parsed = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/**
 * Computes FCRA 30/45-day investigation deadlines, clamped 7-14 day follow-up
 * windows, and 105-day USPS tracking archival dates (ahead of ~120-day retention).
 */
export function scheduleDisputeTimers({
  deliveredDate = null,
  extended45DayWindow = false,
  responseReceivedDate = null,
  followUpDays = 10,
  uspsArchiveBufferDays = 105,
}: ScheduleTimersInput): ScheduledDisputeTimers {
  const investigationWindowDays: 30 | 45 = extended45DayWindow ? 45 : 30;
  const clampedFollowUpDays = Math.min(14, Math.max(7, Math.round(Number(followUpDays) || 10)));

  return {
    investigationWindowDays,
    investigationDueDate: addDaysIso(deliveredDate, investigationWindowDays),
    uspsArchiveByDate: addDaysIso(deliveredDate, uspsArchiveBufferDays),
    followUpWindowDays: clampedFollowUpDays,
    followUpTargetDate: addDaysIso(responseReceivedDate, clampedFollowUpDays),
  };
}

export const DISPUTE_CHANNEL_LABELS: Record<DisputeChannel, string> = {
  USPS_CERTIFIED: 'USPS Certified Mail',
  USPS_MAIL: 'USPS First-Class Mail',
  DIRECT_FURNISHER: 'Direct Furnisher / Collector',
  BUREAU_PORTAL: 'Bureau Online Portal',
  REGULATOR_COMPLAINT: 'Regulator / BBB / AG / FTC Portal',
  SECONDARY_AGENCY: 'Secondary / Specialty Bureau',
};

export function getDisputeAngleMeta(angleType: DisputeType) {
  return DISPUTE_ANGLE_META[angleType] ?? DISPUTE_ANGLE_META.FCRA_FORMAL_DISPUTE;
}
