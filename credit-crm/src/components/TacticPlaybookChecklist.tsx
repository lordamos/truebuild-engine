import React from 'react';
import type { DisputeType } from '../../shared/types/credit.js';
import { TACTIC_PLAYBOOKS } from '../../shared/tacticPlaybooks.js';

interface TacticPlaybookChecklistProps {
  angle: DisputeType;
  checkedSteps: Record<string, boolean>;
  onToggleStep: (angle: DisputeType, stepText: string) => void;
  className?: string;
}

export function TacticPlaybookChecklist({
  angle,
  checkedSteps,
  onToggleStep,
  className = '',
}: TacticPlaybookChecklistProps) {
  const playbook = TACTIC_PLAYBOOKS[angle];
  if (!playbook) return null;

  const readyCount = playbook.checklist.filter(
    (step) => checkedSteps[`${angle}::${step}`]
  ).length;

  return (
    <div
      className={`rounded-xl border border-[#D4AF6A]/35 bg-[#D4AF6A]/[0.05] p-4 text-xs ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-[#E4C484]">{playbook.summary}</p>
        <span className="font-mono text-[11px] font-medium text-[#D4AF6A] tabular-nums">
          {readyCount} / {playbook.checklist.length} ready
        </span>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {playbook.checklist.map((step) => {
          const isChecked = Boolean(checkedSteps[`${angle}::${step}`]);
          return (
            <label
              key={step}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                isChecked
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/[0.08] bg-canvas-base text-slate-300 hover:border-[#D4AF6A]/40'
              }`}
            >
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggleStep(angle, step)}
                className="mt-0.5 rounded border-white/20 bg-surface-subtle text-emerald-500"
              />
              <span className={isChecked ? 'line-through opacity-80' : ''}>{step}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
