import React, { useEffect, useState } from 'react';
import { Lock, Play } from 'lucide-react';
import { getSpeakingLogs, type RepoScope } from '../data/repo';
import { seed } from '../data/seed';
import type {
  BlockStatus,
  DailyBlockDef,
  DailyBlockId,
  ProgramDayDoc,
  UserStateDoc,
} from '../data/types';
import {
  addDaysToDayKey,
  diffDayKeys,
  formatDayKeyDisplay,
  formatDayKeyShort,
  getBlockSpecsForDay,
  getMilestoneDayKey,
  getMilestoneForDay,
  getNextUnlockedBlockId,
  getPhaseForDay,
  getSprintStartDate,
  getSprintStartUtcMs,
  getSprintWeekForDay,
  getThemeForDay,
  isDoubleLoadActive,
  isPreSprint,
  isSprintNotStarted,
  MAIN_TASK_LABELS,
  MILESTONE_LABELS,
} from '../engine/day';
import {
  computeWeeklyHumanConversations,
  type WeeklyHumanConversationStats,
} from '../engine/speaking';

interface TodayScreenProps {
  scope: RepoScope;
  state: UserStateDoc;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  startingBlockId: DailyBlockId | null;
  startingSprint: boolean;
  onStartSprint: (startDayKey: string) => Promise<void>;
  onStartBlock: (blockSpec: DailyBlockDef) => Promise<void>;
}

const STATUS_META: Record<BlockStatus, { label: string; className: string }> = {
  done: { label: 'Done', className: 'text-emerald-400' },
  in_progress: { label: 'In progress', className: 'text-amber-400' },
  ready: { label: 'Next', className: 'text-amber-400' },
  locked: { label: 'Locked', className: 'text-slate-500' },
  not_built: { label: 'Not built', className: 'text-slate-500' },
};

export const TodayScreen: React.FC<TodayScreenProps> = ({
  scope,
  state,
  dayDoc,
  todayKey,
  startingBlockId,
  startingSprint,
  onStartSprint,
  onStartBlock,
}) => {
  const [weeklySpeaking, setWeeklySpeaking] =
    useState<WeeklyHumanConversationStats | null>(null);
  const sprintStartDate = getSprintStartDate(state);
  const notStarted = isSprintNotStarted(sprintStartDate);
  const preSprint = isPreSprint(todayKey, sprintStartDate);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmStartOpen, setConfirmStartOpen] = useState(false);
  const [selectedStartChoice, setSelectedStartChoice] = useState<'today' | 'tomorrow'>('today');
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    if (!preSprint) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [preSprint]);

  useEffect(() => {
    let cancelled = false;
    const loadSpeaking = async () => {
      try {
        const logs = await getSpeakingLogs(scope);
        if (!cancelled) {
          setWeeklySpeaking(
            computeWeeklyHumanConversations(logs, todayKey, dayDoc.programDay)
          );
        }
      } catch {
        // non-critical summary
      }
    };
    void loadSpeaking();
    return () => {
      cancelled = true;
    };
  }, [scope, todayKey, dayDoc.programDay]);

  const phase = getPhaseForDay(dayDoc.programDay);
  const sprintWeek = getSprintWeekForDay(dayDoc.programDay);
  const theme = getThemeForDay(dayDoc.programDay);
  const milestone = getMilestoneForDay(dayDoc.programDay);
  const blockSpecs = getBlockSpecsForDay(dayDoc.programDay);

  const doubleLoad = isDoubleLoadActive(state);
  const quotaDoneToday = state.dayQuotaCompletedOn === todayKey;
  const nextUnlockedId = quotaDoneToday ? null : getNextUnlockedBlockId(dayDoc);

  const totalMinutes = blockSpecs.reduce((sum, b) => sum + b.minutes, 0);
  const completedBlocksCount = blockSpecs.filter((b) => {
    const st = dayDoc.blocks[b.id]?.status;
    return st === 'done' || st === 'not_built';
  }).length;

  const mainTaskLabel = MAIN_TASK_LABELS[dayDoc.mainTaskType] ?? dayDoc.mainTaskType;

  const focusErrorLabels = (sprintWeek?.focusErrors ?? []).map((id) => {
    if (id === 'all') return 'All diagnosed error categories';
    const def = seed.errorTypes.find((e) => e.id === id);
    return def ? def.label : id;
  });

  const requiredDays = state.requiredToday?.length ? state.requiredToday : [dayDoc.programDay];
  const completedDaysCount = requiredDays.filter((d) =>
    state.completedToday?.includes(d)
  ).length;

  if (notStarted) {
    const tomorrowKey = addDaysToDayKey(todayKey, 1);
    const chosenDayKey = selectedStartChoice === 'today' ? todayKey : tomorrowKey;

    const handleConfirmStart = async () => {
      if (startingSprint) return;
      setStartError(null);
      try {
        await onStartSprint(chosenDayKey);
        setConfirmStartOpen(false);
      } catch (err) {
        setStartError(
          err instanceof Error ? err.message : 'Unable to start Day 1. Please try again.'
        );
      }
    };

    return (
      <div className="space-y-6">
        <section className="rounded-lg border border-amber-500/35 bg-[#111824] p-6 sm:p-10 max-w-2xl mx-auto mt-6">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-amber-400">
            NOT STARTED
          </p>
          <h1 className="mt-3 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-100">
            Sprint not started. Finish the book first.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            No misses are counted and no days advance until you press Start Day 1.
            Your error log, vocab, stories, speaking logs, submissions, metrics, and mocks are safe.
          </p>

          {!confirmStartOpen ? (
            <div className="mt-8">
              <button
                type="button"
                onClick={() => {
                  setSelectedStartChoice('today');
                  setStartError(null);
                  setConfirmStartOpen(true);
                }}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap"
              >
                <Play className="h-4 w-4 fill-current shrink-0" />
                <span>Start Day 1</span>
              </button>
            </div>
          ) : (
            <div className="mt-8 rounded-md border border-slate-700 bg-[#0A0F19] p-5 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Confirm Day 1 start date
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Choose whether Day 1 begins today or tomorrow at 05:00 PKT.
                  This creates a fresh Day 1 (attempt 1, streak 0, misses 0).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Day 1 start date">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedStartChoice === 'today'}
                  onClick={() => setSelectedStartChoice('today')}
                  className={`rounded-md border p-4 text-left transition-colors ${
                    selectedStartChoice === 'today'
                      ? 'border-amber-400 bg-amber-500/10 text-slate-100'
                      : 'border-slate-800 bg-[#111824] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <p className="text-sm font-semibold">Today</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-slate-400">
                    {formatDayKeyDisplay(todayKey)}
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedStartChoice === 'tomorrow'}
                  onClick={() => setSelectedStartChoice('tomorrow')}
                  className={`rounded-md border p-4 text-left transition-colors ${
                    selectedStartChoice === 'tomorrow'
                      ? 'border-amber-400 bg-amber-500/10 text-slate-100'
                      : 'border-slate-800 bg-[#111824] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <p className="text-sm font-semibold">Tomorrow</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-slate-400">
                    {formatDayKeyDisplay(tomorrowKey)}
                  </p>
                </button>
              </div>

              {startError && (
                <p role="alert" className="text-xs text-red-400">
                  {startError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={startingSprint}
                  onClick={() => void handleConfirmStart()}
                  className="min-h-[44px] rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                >
                  {startingSprint
                    ? 'Starting...'
                    : `Confirm: Start ${selectedStartChoice === 'today' ? 'Today' : 'Tomorrow'}`}
                </button>
                <button
                  type="button"
                  disabled={startingSprint}
                  onClick={() => setConfirmStartOpen(false)}
                  className="min-h-[44px] rounded-md border border-slate-700 bg-[#111824] px-4 py-2.5 text-sm font-medium text-slate-300 hover:border-slate-500 disabled:opacity-50 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (preSprint && sprintStartDate) {
    const startUtcMs = getSprintStartUtcMs(sprintStartDate);
    const diffSec = Math.max(0, Math.floor((startUtcMs - nowMs) / 1000));
    const daysLeft = Math.floor(diffSec / 86400);
    const hoursLeft = Math.floor((diffSec % 86400) / 3600);
    const minsLeft = Math.floor((diffSec % 3600) / 60);
    const secsLeft = diffSec % 60;
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const day1Blocks = getBlockSpecsForDay(1);
    const day30Key = getMilestoneDayKey(sprintStartDate, 30);
    const startsTomorrow = diffDayKeys(todayKey, sprintStartDate) === 1;

    return (
      <div className="space-y-6">
        <section className="rounded-lg border border-amber-500/35 bg-[#111824] p-6 sm:p-8">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-amber-400">
            PRE-SPRINT LOCK · STARTS {sprintStartDate} AT 05:00 PKT
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-100">
            {startsTomorrow ? 'Day 1 starts tomorrow' : 'Day 1 unlocks in'}
          </h1>

          <div className="mt-6 grid grid-cols-4 gap-3 sm:gap-5 max-w-xl">
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] px-3 py-4 text-center">
              <p className="font-mono text-3xl sm:text-4xl font-bold tabular-nums text-amber-400">
                {pad2(daysLeft)}
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-400">Days</p>
            </div>
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] px-3 py-4 text-center">
              <p className="font-mono text-3xl sm:text-4xl font-bold tabular-nums text-slate-100">
                {pad2(hoursLeft)}
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-400">Hours</p>
            </div>
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] px-3 py-4 text-center">
              <p className="font-mono text-3xl sm:text-4xl font-bold tabular-nums text-slate-100">
                {pad2(minsLeft)}
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-400">Minutes</p>
            </div>
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] px-3 py-4 text-center">
              <p className="font-mono text-3xl sm:text-4xl font-bold tabular-nums text-slate-100">
                {pad2(secsLeft)}
              </p>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-400">Seconds</p>
            </div>
          </div>

          <p className="mt-6 text-sm leading-relaxed text-slate-300 max-w-2xl">
            Training blocks are locked until{' '}
            <span className="font-mono text-slate-100">
              {formatDayKeyDisplay(sprintStartDate)} (05:00 PKT)
            </span>
            . No misses are counted before the sprint begins. Use{' '}
            <span className="text-slate-100 font-medium">Settings → Test Mode</span> to practice
            in the isolated sandbox, or{' '}
            <span className="text-slate-100 font-medium">Reset to not-started</span> in
            Settings if you want to postpone Day 1 again.
          </p>

          <dl className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-800 pt-5 text-xs">
            <div>
              <dt className="text-slate-400">Current Karachi day key</dt>
              <dd className="mt-1 font-mono text-sm text-slate-200 tabular-nums">{todayKey}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Sprint window</dt>
              <dd className="mt-1 font-mono text-sm text-slate-200">
                {day30Key
                  ? `${formatDayKeyShort(sprintStartDate)} – ${formatDayKeyShort(day30Key)}`
                  : formatDayKeyShort(sprintStartDate)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Day 1 schedule</dt>
              <dd className="mt-1 font-mono text-sm text-slate-200">
                {day1Blocks.length} blocks · {seed.profile.dailyWritingMinutes} min writing
              </dd>
            </div>
          </dl>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {doubleLoad && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/50 bg-red-950/35 px-5 py-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-semibold tracking-wider text-red-400">
                DOUBLE LOAD ACTIVE
              </p>
              <p className="mt-1 text-sm text-slate-100">
                You missed a prior training day. Complete Program{' '}
                {requiredDays.length === 2
                  ? `Days ${requiredDays[0]} and ${requiredDays[1]}`
                  : `Day ${requiredDays[0]}`}{' '}
                before 05:00 PKT tomorrow to clear the backlog and rebuild your streak.
              </p>
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums text-red-300 shrink-0">
              {completedDaysCount} / {requiredDays.length} days done
            </div>
          </div>
        </div>
      )}

      {quotaDoneToday && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/25 px-5 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-semibold tracking-wider text-emerald-400">
                TODAY COMPLETE
              </p>
              <p className="mt-1 text-sm text-slate-200">
                {dayDoc.programDay >= seed.profile.programLengthDays
                  ? 'All 90 program days completed.'
                  : `All required training for ${formatDayKeyDisplay(todayKey)} is logged. Program Day ${state.currentProgramDay} unlocks tomorrow at 05:00 PKT.`}
              </p>
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums text-emerald-400 shrink-0">
              Streak: {state.streak}d
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left column: Day status, theme, metrics */}
        <section className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#111824] p-6">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-slate-200">{phase.phase}</span>
            {sprintWeek && (
              <>
                <span aria-hidden="true">·</span>
                <span>Week {sprintWeek.week}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDayKeyDisplay(todayKey)}</span>
            {milestone && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400 font-medium">
                  {MILESTONE_LABELS[milestone.type]}
                </span>
              </>
            )}
          </div>

          <div className="mt-4 flex items-baseline gap-2">
            <h1 className="font-mono text-4xl sm:text-5xl font-bold tracking-tight tabular-nums text-slate-100">
              Day {dayDoc.programDay}
            </h1>
            <span className="font-mono text-xl tabular-nums text-slate-500">
              / {seed.profile.programLengthDays}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-slate-300">{theme}</p>

          {/* Key Athlete Counters */}
          <div className="mt-6 grid grid-cols-3 gap-4 border-y border-slate-800 py-5">
            <div>
              <p className="text-xs text-slate-400">Streak</p>
              <p
                className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                  state.streak > 0 ? 'text-emerald-400' : 'text-slate-200'
                }`}
              >
                {state.streak}
                <span className="ml-0.5 text-xs font-normal text-slate-500">d</span>
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Misses</p>
              <p
                className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                  state.missesThisAttempt > 0 ? 'text-red-400' : 'text-slate-200'
                }`}
              >
                {state.missesThisAttempt}
                <span className="text-sm font-normal text-slate-500"> / 3</span>
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Attempt</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-200">
                #{state.attempt}
              </p>
            </div>
          </div>

          {/* Today's Brief */}
          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-slate-400">Main task</dt>
              <dd className="text-right font-medium text-slate-100">{mainTaskLabel}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-slate-400">Writing load</dt>
              <dd className="font-mono tabular-nums text-slate-200">{totalMinutes} min</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-slate-400">Training day key</dt>
              <dd className="font-mono tabular-nums text-slate-300">{todayKey}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-slate-400">Longest streak</dt>
              <dd className="font-mono tabular-nums text-slate-300">
                {state.longestStreak}d
              </dd>
            </div>
            {weeklySpeaking?.showTarget && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-slate-400">Human convos (7d)</dt>
                <dd
                  className={`font-mono font-semibold tabular-nums ${
                    weeklySpeaking.humanConversationsCount >= weeklySpeaking.target
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {weeklySpeaking.humanConversationsCount} / {weeklySpeaking.target} target
                </dd>
              </div>
            )}
          </dl>

          {focusErrorLabels.length > 0 && (
            <div className="mt-5 border-t border-slate-800 pt-4">
              <p className="text-xs text-slate-400">Week focus errors</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                {focusErrorLabels.join(' · ')}
              </p>
            </div>
          )}
        </section>

        {/* Right column: Sequential Training Blocks */}
        <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111824]">
          <div className="flex items-baseline justify-between border-b border-slate-800 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Daily Training Blocks
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Strict sequence. Each block unlocks only after the previous block is finished.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap shrink-0">
              {completedBlocksCount} / {blockSpecs.length} done
            </span>
          </div>

          <ol className="divide-y divide-slate-800/80">
            {blockSpecs.map((spec, index) => {
              const blockState = dayDoc.blocks[spec.id];
              const status: BlockStatus = blockState?.status ?? 'locked';
              const meta = STATUS_META[status];
              const isNextUnlocked = nextUnlockedId === spec.id;
              const isStarting = startingBlockId === spec.id;

              return (
                <li
                  key={spec.id}
                  className={`flex items-center justify-between gap-4 px-5 sm:px-6 py-4 transition-colors ${
                    isNextUnlocked ? 'bg-amber-500/[0.04]' : ''
                  }`}
                >
                  <div className="min-w-0 flex items-start gap-3.5">
                    <span
                      className={`mt-0.5 font-mono text-xs tabular-nums shrink-0 ${
                        status === 'done'
                          ? 'text-emerald-400'
                          : isNextUnlocked
                            ? 'text-amber-400'
                            : 'text-slate-600'
                      }`}
                    >
                      {String(index + 1).padStart(2, '0')}
                    </span>

                    <div className="min-w-0">
                      <p
                        className={`text-sm sm:text-[15px] font-medium ${
                          status === 'locked' || status === 'not_built'
                            ? 'text-slate-400'
                            : 'text-slate-100'
                        }`}
                      >
                        {spec.name}
                      </p>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className={`font-medium ${meta.className}`}>
                          {meta.label}
                        </span>
                        <span aria-hidden="true" className="text-slate-700">·</span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {spec.minutes} min
                        </span>
                        {spec.id === 'main' && (
                          <>
                            <span aria-hidden="true" className="text-slate-700">·</span>
                            <span className="text-slate-400 truncate">
                              {mainTaskLabel}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isNextUnlocked ? (
                      <button
                        type="button"
                        disabled={isStarting}
                        onClick={() => onStartBlock(spec)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 fill-current shrink-0" />
                        <span>
                          {isStarting
                            ? 'Opening...'
                            : status === 'in_progress'
                              ? 'Resume'
                              : 'Start'}
                        </span>
                      </button>
                    ) : status === 'locked' ? (
                      <span
                        aria-label="Locked"
                        className="inline-flex h-9 w-9 items-center justify-center text-slate-600"
                      >
                        <Lock className="h-4 w-4" />
                      </span>
                    ) : status === 'done' ? (
                      <span className="font-mono text-xs tabular-nums text-emerald-400">
                        {blockState?.completedAt
                          ? new Date(blockState.completedAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'Done'}
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-slate-500 whitespace-nowrap">
                        Not built
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </div>
  );
};
