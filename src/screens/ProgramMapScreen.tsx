import React, { useMemo, useState } from 'react';
import { seed } from '../data/seed';
import type { ProgramDayDoc, UserStateDoc } from '../data/types';
import {
  formatDayKeyShort,
  getBlockSpecsForDay,
  getMainTaskTypeForDay,
  getMilestoneDayKey,
  getMilestoneForDay,
  getPhaseForDay,
  getSprintStartDate,
  getSprintWeekForDay,
  getThemeForDay,
  isProgramDayComplete,
  MAIN_TASK_LABELS,
  MILESTONE_LABELS,
} from '../engine/day';

interface ProgramMapScreenProps {
  state: UserStateDoc;
  attemptDays: Record<number, ProgramDayDoc>;
  todayKey: string;
}

type CellVisualState = 'done' | 'current' | 'missed' | 'locked';

const MILESTONE_SHORT: Record<string, string> = {
  weekly_mock: 'M',
  ibex_walk_in: 'IBEX',
  full_retest: 'RT',
};

export const ProgramMapScreen: React.FC<ProgramMapScreenProps> = ({
  state,
  attemptDays,
  todayKey,
}) => {
  const [selectedDay, setSelectedDay] = useState<number>(state.currentProgramDay);

  const missedDaysSet = useMemo(() => {
    const s = new Set<number>();
    for (const entry of state.missLog ?? []) {
      s.add(entry.programDay);
    }
    return s;
  }, [state.missLog]);

  const getDayVisualState = (dayNum: number): CellVisualState => {
    const doc = attemptDays[dayNum];
    if (doc && (Boolean(doc.completedDayKey) || isProgramDayComplete(doc))) {
      return 'done';
    }
    if (dayNum === state.currentProgramDay) {
      return 'current';
    }
    if (dayNum < state.currentProgramDay) {
      return 'done';
    }
    if (missedDaysSet.has(dayNum)) {
      return 'missed';
    }
    return 'locked';
  };

  const completedCount = useMemo(() => {
    let count = 0;
    for (let d = 1; d <= seed.profile.programLengthDays; d++) {
      if (getDayVisualState(d) === 'done') count++;
    }
    return count;
  }, [attemptDays, state.currentProgramDay, missedDaysSet]);

  const selectedDoc = attemptDays[selectedDay];
  const selectedPhase = getPhaseForDay(selectedDay);
  const selectedWeek = getSprintWeekForDay(selectedDay);
  const selectedMilestone = getMilestoneForDay(selectedDay);
  const selectedMainTask = getMainTaskTypeForDay(selectedDay);
  const selectedBlocks = getBlockSpecsForDay(selectedDay);
  const selectedStatus = getDayVisualState(selectedDay);
  const selectedWasMissed = missedDaysSet.has(selectedDay);

  const sprintStartDate = getSprintStartDate(state);
  const sprintEndDate = getMilestoneDayKey(sprintStartDate, 30);
  const selectedScheduledDate = getMilestoneDayKey(sprintStartDate, selectedDay);

  const phases = [
    {
      title: 'Sprint — Days 1–30',
      subtitle:
        sprintStartDate && sprintEndDate
          ? `${formatDayKeyShort(sprintStartDate)} – ${formatDayKeyShort(sprintEndDate)} · ibex readiness sprint`
          : '30-day ibex readiness sprint · Start Day 1 to schedule dates',
      start: 1,
      end: 30,
      emphasized: true,
    },
    {
      title: 'Fluency Engine — Days 31–60',
      subtitle: 'Chapters 7–19 vocabulary themes & rapid production',
      start: 31,
      end: 60,
      emphasized: false,
    },
    {
      title: 'Polish — Days 61–90',
      subtitle: 'Chapters 20–28 register mastery & executive accuracy',
      start: 61,
      end: 90,
      emphasized: false,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            90-Day Program Map
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Attempt #{state.attempt} ·{' '}
            <span className="font-mono tabular-nums text-slate-200">
              {completedCount} / 90
            </span>{' '}
            completed ·{' '}
            <span className="font-mono tabular-nums text-slate-300">
              {state.missLog.length}
            </span>{' '}
            total logged misses
          </p>
        </div>

        {/* Clean Legend (no pills, no dots scatter) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-500/80" />
            Done
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-amber-500" />
            Current
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-red-500/80" />
            Missed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] border border-slate-700 bg-[#0D131F]" />
            Locked
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: 90-cell Grid grouped by phase */}
        <div className="lg:col-span-8 space-y-6">
          {phases.map((section) => {
            const days: number[] = [];
            for (let d = section.start; d <= section.end; d++) {
              days.push(d);
            }

            return (
              <section
                key={section.title}
                className={`rounded-lg border p-5 sm:p-6 ${
                  section.emphasized
                    ? 'border-amber-500/35 bg-[#111824]'
                    : 'border-slate-800/90 bg-[#0E1420]'
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-800/80">
                  <div>
                    <h2
                      className={`text-sm sm:text-base font-semibold ${
                        section.emphasized ? 'text-slate-100' : 'text-slate-300'
                      }`}
                    >
                      {section.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">{section.subtitle}</p>
                  </div>
                  {section.emphasized && (
                    <span className="font-mono text-xs text-amber-400">
                      Primary Sprint
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-5 sm:grid-cols-10 gap-2">
                  {days.map((dayNum) => {
                    const visual = getDayVisualState(dayNum);
                    const milestone = getMilestoneForDay(dayNum);
                    const hasMissHistory = missedDaysSet.has(dayNum);
                    const isSelected = selectedDay === dayNum;

                    let cellClasses =
                      'border-slate-800 bg-[#0A0F19] text-slate-500 hover:border-slate-700';

                    if (visual === 'done') {
                      cellClasses =
                        'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:border-emerald-400/70';
                    } else if (visual === 'current') {
                      cellClasses =
                        hasMissHistory && state.missesThisAttempt > 0
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200 ring-1 ring-red-500/70'
                          : 'border-amber-400 bg-amber-500/20 text-amber-200';
                    } else if (visual === 'missed') {
                      cellClasses =
                        'border-red-500/50 bg-red-500/15 text-red-300 hover:border-red-400';
                    }

                    return (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => setSelectedDay(dayNum)}
                        aria-label={`Day ${dayNum}, ${visual}${milestone ? `, ${MILESTONE_LABELS[milestone.type]}` : ''}`}
                        className={`relative flex min-h-[46px] flex-col items-center justify-center rounded-md border px-1 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${cellClasses} ${
                          isSelected ? 'outline-2 outline-offset-1 outline-slate-200' : ''
                        }`}
                      >
                        <span className="font-mono text-xs font-semibold tabular-nums">
                          {dayNum}
                        </span>
                        {milestone && (
                          <span
                            className={`mt-0.5 font-mono text-[9px] font-semibold tracking-tight ${
                              milestone.type === 'ibex_walk_in'
                                ? 'text-amber-400'
                                : milestone.type === 'full_retest'
                                  ? 'text-red-300'
                                  : 'text-slate-300'
                            }`}
                          >
                            {MILESTONE_SHORT[milestone.type]}
                          </span>
                        )}
                        {hasMissHistory && (
                          <span
                            aria-hidden="true"
                            title="Miss recorded on this day"
                            className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-red-500"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* Right: Selected Day Inspector */}
        <aside className="lg:col-span-4 rounded-lg border border-slate-800 bg-[#111824] p-6 lg:sticky lg:top-20">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <p className="text-xs text-slate-400">
                {selectedPhase.phase}
                {selectedWeek ? ` · Week ${selectedWeek.week}` : ''}
              </p>
              <h2 className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                Day {selectedDay}
              </h2>
            </div>

            <span
              className={`font-mono text-xs font-semibold uppercase ${
                selectedStatus === 'done'
                  ? 'text-emerald-400'
                  : selectedStatus === 'current'
                    ? 'text-amber-400'
                    : selectedStatus === 'missed'
                      ? 'text-red-400'
                      : 'text-slate-500'
              }`}
            >
              {selectedStatus}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            {getThemeForDay(selectedDay)}
          </p>

          {selectedMilestone && (
            <div className="mt-4 rounded-md border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
              Milestone: <span className="font-semibold">{MILESTONE_LABELS[selectedMilestone.type]}</span>
              {selectedScheduledDate ? ` (Target ${formatDayKeyShort(selectedScheduledDate)})` : ''}
            </div>
          )}

          {selectedWasMissed && (
            <div className="mt-3 rounded-md border border-red-500/35 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-300">
              Miss logged on this program day during training.
            </div>
          )}

          <dl className="mt-5 space-y-2.5 border-y border-slate-800 py-4 text-xs">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-400">Main task</dt>
              <dd className="font-medium text-slate-200 text-right">
                {MAIN_TASK_LABELS[selectedMainTask] ?? selectedMainTask}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-400">Completed on</dt>
              <dd className="font-mono tabular-nums text-slate-300">
                {selectedDoc?.completedDayKey ?? '—'}
              </dd>
            </div>
            {selectedScheduledDate && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-400">Scheduled date</dt>
                <dd className="font-mono tabular-nums text-slate-300">
                  {formatDayKeyShort(selectedScheduledDate)}
                </dd>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-400">Today key</dt>
              <dd className="font-mono tabular-nums text-slate-400">{todayKey}</dd>
            </div>
          </dl>

          <div className="mt-4">
            <p className="text-xs font-medium text-slate-400">Blocks ({selectedBlocks.length})</p>
            <ul className="mt-2.5 space-y-2">
              {selectedBlocks.map((b) => {
                const st = selectedDoc?.blocks[b.id]?.status;
                return (
                  <li
                    key={b.id}
                    className="flex items-center justify-between text-xs text-slate-300"
                  >
                    <span>{b.name}</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {b.minutes}m
                      {st ? ` · ${st.replace('_', ' ')}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Milestones Quick Reference */}
          <div className="mt-6 border-t border-slate-800 pt-4">
            <p className="text-xs font-medium text-slate-400">Sprint Milestones</p>
            <ul className="mt-2 space-y-1.5 text-xs">
              {seed.profile.milestones.map((m) => {
                const mDate = getMilestoneDayKey(sprintStartDate, m.day);
                return (
                  <li key={m.day} className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedDay(m.day)}
                      className="font-mono tabular-nums text-slate-300 hover:text-amber-400 transition-colors shrink-0"
                    >
                      Day {m.day}
                    </button>
                    <span className="text-slate-400 text-right">
                      {MILESTONE_LABELS[m.type]}
                      {mDate ? ` · ${formatDayKeyShort(mDate)}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
};
