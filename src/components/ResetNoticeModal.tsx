import React from 'react';
import type { PendingResetNotice } from '../data/types';

interface ResetNoticeModalProps {
  notice: PendingResetNotice;
  onAcknowledge: () => void;
  acknowledging: boolean;
}

export const ResetNoticeModal: React.FC<ResetNoticeModalProps> = ({
  notice,
  onAcknowledge,
  acknowledging,
}) => {
  const isSprint = notice.kind === 'sprint';
  const headline = isSprint
    ? 'Sprint reset. 3 missed days. Day 1 starts now. Your error log and vocabulary are kept.'
    : `${notice.phaseName} reset. 3 missed days. Day ${notice.restartDay} starts now. Your error log and vocabulary are kept.`;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="reset-notice-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#070A10]/95 px-6 py-10"
    >
      <div className="w-full max-w-xl border border-red-500/40 bg-[#111824] p-8 sm:p-10 rounded-lg">
        <p className="font-mono text-xs tracking-wider text-red-400">
          ATTEMPT {notice.attempt} · {notice.triggeredOnDayKey}
        </p>

        <h1
          id="reset-notice-title"
          className="mt-4 text-2xl sm:text-3xl font-semibold leading-snug text-slate-100 [text-wrap:balance]"
        >
          {headline}
        </h1>

        <div className="mt-8 grid grid-cols-3 gap-4 border-y border-slate-800 py-5">
          <div>
            <p className="text-xs text-slate-400">Attempt</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-100">
              #{notice.attempt}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Restart Day</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-amber-400">
              Day {notice.restartDay}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Misses Reset</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-100">
              0 / 3
            </p>
          </div>
        </div>

        <p className="mt-6 text-sm leading-relaxed text-slate-400">
          All prior submissions, error log entries, vocabulary progress, stories, and speaking logs
          remain intact and tagged to previous attempts.
        </p>

        <div className="mt-8">
          <button
            type="button"
            disabled={acknowledging}
            onClick={onAcknowledge}
            className="w-full sm:w-auto min-h-[44px] rounded-md bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
          >
            {acknowledging ? 'Starting...' : `Start Day ${notice.restartDay}`}
          </button>
        </div>
      </div>
    </div>
  );
};
