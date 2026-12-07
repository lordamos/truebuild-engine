import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleDisputeTimers } from '../shared/disputeTimers.js';
import { TACTIC_PLAYBOOKS } from '../shared/tacticPlaybooks.js';
import { DISPUTE_ANGLE_META, type DisputeType } from '../shared/types/credit.js';

describe('scheduleDisputeTimers', () => {
  it('computes 30-day due date, 105-day USPS archive date, and clamped 7-14d follow-up', () => {
    const timers = scheduleDisputeTimers({
      deliveredDate: '2026-11-01',
      extended45DayWindow: false,
      responseReceivedDate: '2026-11-20',
      followUpDays: 25,
      uspsArchiveBufferDays: 105,
    });

    assert.equal(timers.investigationWindowDays, 30);
    assert.equal(timers.investigationDueDate, '2026-12-01');
    assert.equal(timers.followUpWindowDays, 14);
    assert.equal(timers.followUpTargetDate, '2026-12-04');
    assert.equal(timers.uspsArchiveByDate, '2027-02-14');
  });

  it('supports 45-day extended window and clamps short follow-up days to 7', () => {
    const timers = scheduleDisputeTimers({
      deliveredDate: '2026-11-01',
      extended45DayWindow: true,
      responseReceivedDate: '2026-12-01',
      followUpDays: 2,
    });

    assert.equal(timers.investigationWindowDays, 45);
    assert.equal(timers.investigationDueDate, '2026-12-16');
    assert.equal(timers.followUpWindowDays, 7);
    assert.equal(timers.followUpTargetDate, '2026-12-08');
  });

  it('provides a tactic playbook checklist for every dispute and escalation angle', () => {
    const angles = Object.keys(DISPUTE_ANGLE_META) as DisputeType[];
    assert.equal(angles.length, 19);
    for (const angle of angles) {
      assert.ok(DISPUTE_ANGLE_META[angle]?.label, `Missing metadata for ${angle}`);
      const playbook = TACTIC_PLAYBOOKS[angle];
      assert.ok(playbook?.summary, `Missing playbook summary for ${angle}`);
      assert.ok(
        Array.isArray(playbook?.checklist) && playbook.checklist.length >= 1,
        `Missing playbook checklist for ${angle}`
      );
    }
  });
});
