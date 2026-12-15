import React from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import type { DailyBlockDef, ProgramDayDoc } from '../data/types';
import { MAIN_TASK_LABELS } from '../engine/day';
import { usePersistentTimer } from '../engine/timer';

interface BlockPlaceholderScreenProps {
  dayDoc: ProgramDayDoc;
  blockSpec: DailyBlockDef;
  onBack: () => void;
  onMarkDone: () => Promise<void>;
  completing: boolean;
}

const PHASE_ROADMAP: Record<string, { phase: string; summary: string }> = {
  flow: {
    phase: 'Phase 3',
    summary: 'Uninterrupted timed writing with backspace disabled and idle warnings.',
  },
  gym: {
    phase: 'Phase 2',
    summary: 'Targeted drills built from your personal error log and Urdu calque bank.',
  },
  vocab: {
    phase: 'Phase 3',
    summary: 'Active production sentences using scheduled vocabulary and CX phrases.',
  },
  main: {
    phase: 'Phase 2 / 4',
    summary: 'Timed production task with Gemini diagnosis, self-rewrite, and native version.',
  },
  speaking_import: {
    phase: 'Phase 4',
    summary: 'Log external speaking minutes and extract speaking mistakes into the master error log.',
  },
  close: {
    phase: 'Phase 3',
    summary: 'End-of-day review, metrics rollup, and lock-in for tomorrow.',
  },
  mock: {
    phase: 'Phase 5',
    summary: 'Weekly timed mock exam and Day 30 full retest.',
  },
};

export const BlockPlaceholderScreen: React.FC<BlockPlaceholderScreenProps> = ({
  dayDoc,
  blockSpec,
  onBack,
  onMarkDone,
  completing,
}) => {
  const blockState = dayDoc.blocks[blockSpec.id];
  const limitSeconds = blockSpec.minutes * 60;

  const timer = usePersistentTimer({
    startedAtMs: blockState?.startedAt ?? null,
    limitSeconds,
    active: blockState?.status === 'in_progress',
  });

  const info = PHASE_ROADMAP[blockSpec.id] ?? {
    phase: 'Upcoming phase',
    summary: 'Training module placeholder.',
  };

  const mainTaskName =
    blockSpec.id === 'main'
      ? MAIN_TASK_LABELS[dayDoc.mainTaskType] ?? dayDoc.mainTaskType
      : null;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" />
        <span>Back to Today</span>
      </button>

      <div className="mt-4 rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
              <span>Day {dayDoc.programDay}</span>
              <span aria-hidden="true">·</span>
              <span>Attempt #{dayDoc.attempt}</span>
              <span aria-hidden="true">·</span>
              <span>{blockSpec.minutes} min</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400">Phase 1 placeholder</span>
            </div>
            <h1 className="mt-2 text-2xl font-semibold text-slate-100">
              {blockSpec.name}
            </h1>
            {mainTaskName && (
              <p className="mt-1 text-sm text-slate-300">
                Scheduled task: <span className="text-amber-400">{mainTaskName}</span>
              </p>
            )}
          </div>

          <div className="text-left sm:text-right">
            <p className="text-xs text-slate-500">Persisted block timer</p>
            <p
              className={`mt-1 font-mono text-3xl font-semibold tabular-nums ${
                timer.isExpired || timer.isLowTime ? 'text-red-400' : 'text-amber-400'
              }`}
            >
              {timer.formatted}
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-3 text-sm leading-relaxed text-slate-400">
          <p>
            This is the Phase 1 placeholder screen for{' '}
            <span className="text-slate-200 font-medium">{blockSpec.name}</span>. The full module
            will be built in <span className="text-slate-200">{info.phase}</span>: {info.summary}
          </p>
          <p className="font-mono text-xs text-slate-500 tabular-nums">
            Started timestamp persisted in Firestore:{' '}
            {blockState?.startedAt ? new Date(blockState.startedAt).toLocaleTimeString() : '—'} ·
            Refreshing will not reset or pause this countdown.
          </p>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-800 pt-6">
          <button
            type="button"
            disabled={completing}
            onClick={onMarkDone}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>{completing ? 'Saving...' : 'Mark done'}</span>
          </button>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 whitespace-nowrap"
          >
            Return without finishing
          </button>
        </div>
      </div>
    </div>
  );
};
