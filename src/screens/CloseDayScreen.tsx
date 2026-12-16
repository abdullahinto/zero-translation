import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronRight } from 'lucide-react';
import {
  getDailyMetric,
  getErrorsForTodayReview,
  getPreviousDailyMetric,
  getSubmissionsForProgramDay,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type {
  DailyMetricDoc,
  ErrorLogDoc,
  ProgramDayDoc,
  SubmissionDoc,
} from '../data/types';
import {
  getMainTaskTypeForDay,
  getPhaseForDay,
  getSprintWeekForDay,
  getThemeForDay,
  MAIN_TASK_LABELS,
} from '../engine/day';
import { getErrorTypeFullLabel, getErrorTypeStyle } from '../utils/textDiff';

interface CloseDayScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onBack: () => void;
  onCloseDay: () => Promise<void>;
  closing: boolean;
}

export const CloseDayScreen: React.FC<CloseDayScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onBack,
  onCloseDay,
  closing,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [todayMetric, setTodayMetric] = useState<DailyMetricDoc | null>(null);
  const [yesterdayMetric, setYesterdayMetric] = useState<DailyMetricDoc | null>(null);
  const [todaySubmissions, setTodaySubmissions] = useState<SubmissionDoc[]>([]);
  const [todayErrors, setTodayErrors] = useState<ErrorLogDoc[]>([]);

  // Track which error items he has opened/reviewed
  const [openedErrorKeys, setOpenedErrorKeys] = useState<Set<string>>(new Set());
  const [submittingClose, setSubmittingClose] = useState(false);
  const closingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [metric, prevMetric, subs, errs] = await Promise.all([
          getDailyMetric(scope, todayKey),
          getPreviousDailyMetric(scope, todayKey),
          getSubmissionsForProgramDay(scope, dayDoc.attempt, dayDoc.programDay),
          getErrorsForTodayReview(scope, todayKey, dayDoc.attempt, dayDoc.programDay),
        ]);
        if (cancelled) return;
        setTodayMetric(metric);
        setYesterdayMetric(prevMetric);
        setTodaySubmissions(subs);
        setTodayErrors(errs);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load daily summary.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [scope, todayKey, dayDoc.attempt, dayDoc.programDay]);

  const latestMainSubmission =
    todaySubmissions.find((s) => !['flow', 'gym', 'vocab'].includes(s.kind)) ??
    todaySubmissions[0] ??
    null;

  const todayScore =
    todayMetric?.mainTaskScore ??
    latestMainSubmission?.score ??
    latestMainSubmission?.diagnosis?.score ??
    null;

  const todayErrorsPer100 =
    todayMetric?.errorsPer100Words ??
    latestMainSubmission?.errorsPer100Words ??
    latestMainSubmission?.diagnosis?.errorsPer100Words ??
    null;

  const wordsWrittenToday =
    todayMetric?.wordsWritten ??
    todaySubmissions.reduce((sum, s) => sum + (s.wordCount ?? 0), 0);

  const baselineErrorsPer100 =
    seed.baseline.chatgptExam.metrics.essayErrorsPer100Words;
  const targetDay30ErrorsPer100 = seed.baseline.day30Targets.errorsPer100Words;

  // Group today's errors by type ordered by seed.errorTypes priority
  const groupedErrors = useMemo(() => {
    const priorityMap = new Map(seed.errorTypes.map((e) => [e.id, e.priority]));
    const groups = new Map<string, { key: string; error: ErrorLogDoc }[]>();

    todayErrors.forEach((err, idx) => {
      const uniqueKey = err.id ?? `${err.type}_${idx}`;
      const list = groups.get(err.type) ?? [];
      list.push({ key: uniqueKey, error: err });
      groups.set(err.type, list);
    });

    return Array.from(groups.entries()).sort((a, b) => {
      const pa = priorityMap.get(a[0] as never) ?? 99;
      const pb = priorityMap.get(b[0] as never) ?? 99;
      return pa - pb;
    });
  }, [todayErrors]);

  const totalErrorItems = todayErrors.length;
  const reviewedCount = openedErrorKeys.size;
  const allErrorsReviewed = totalErrorItems === 0 || reviewedCount >= totalErrorItems;

  const toggleErrorReview = (key: string) => {
    setOpenedErrorKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  // Tomorrow preview
  const isFinalDay = dayDoc.programDay >= seed.profile.programLengthDays;
  const tomorrowProgramDay = Math.min(
    seed.profile.programLengthDays,
    dayDoc.programDay + 1
  );
  const tomorrowPhase = getPhaseForDay(tomorrowProgramDay);
  const tomorrowWeek = getSprintWeekForDay(tomorrowProgramDay);
  const tomorrowTheme = getThemeForDay(tomorrowProgramDay);
  const tomorrowMainTask = getMainTaskTypeForDay(tomorrowProgramDay);

  const handleConfirmClose = async () => {
    if (!allErrorsReviewed || closing || submittingClose || closingRef.current) return;
    closingRef.current = true;
    setSubmittingClose(true);
    try {
      await upsertDailyMetric(scope, todayKey, {
        completedProgramDay: dayDoc.programDay,
      });
      await onCloseDay();
    } finally {
      closingRef.current = false;
      setSubmittingClose(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span>Back to Today</span>
        </button>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          Day {dayDoc.programDay} · Close the Day · Local summary
        </span>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
        >
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="h-64 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse" />
      ) : (
        <>
          {/* Metrics vs Yesterday & Baseline */}
          <section className="rounded-lg border border-slate-800 bg-[#111824] p-6">
            <h1 className="text-xl font-semibold text-slate-100">
              Day {dayDoc.programDay} Training Summary
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Measured results for {todayKey} compared against your previous logged day and Dec 13 baseline.
            </p>

            <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-5 border-t border-slate-800 pt-5">
              <div>
                <p className="text-xs text-slate-400">Main Task Score</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-400">
                  {todayScore !== null ? todayScore : '—'}
                  {todayScore !== null && (
                    <span className="text-sm font-normal text-slate-500"> / 100</span>
                  )}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Prev day:{' '}
                  {yesterdayMetric?.mainTaskScore != null
                    ? `${yesterdayMetric.mainTaskScore}/100`
                    : '—'}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">Errors / 100 words</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    todayErrorsPer100 === null
                      ? 'text-slate-200'
                      : todayErrorsPer100 <= targetDay30ErrorsPer100
                        ? 'text-emerald-400'
                        : todayErrorsPer100 >= baselineErrorsPer100
                          ? 'text-red-400'
                          : 'text-slate-100'
                  }`}
                >
                  {todayErrorsPer100 !== null ? todayErrorsPer100.toFixed(1) : '—'}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Prev:{' '}
                  {yesterdayMetric?.errorsPer100Words != null
                    ? yesterdayMetric.errorsPer100Words.toFixed(1)
                    : '—'}{' '}
                  · Base: {baselineErrorsPer100.toFixed(1)} · Target:{' '}
                  {targetDay30ErrorsPer100.toFixed(1)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">Words Written Today</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {wordsWrittenToday}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Prev day: {yesterdayMetric?.wordsWritten ?? '—'}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">Errors Logged Today</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {totalErrorItems}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Reviewed: {reviewedCount} / {totalErrorItems}
                </p>
              </div>
            </div>

            {(todayMetric?.flowWpm != null ||
              todayMetric?.gymTotal != null ||
              todayMetric?.vocabChecked != null ||
              todayMetric?.speakingMinutes != null) && (
              <div className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-2 border-t border-slate-800 pt-4 font-mono text-xs tabular-nums text-slate-400">
                {todayMetric?.flowWpm != null && (
                  <span>
                    Flow:{' '}
                    <span className="text-slate-100">
                      {todayMetric.flowWpm.toFixed(1)} WPM
                    </span>{' '}
                    (base {seed.baseline.chatgptExam.metrics.rapidWriteWpm} · target{' '}
                    {seed.baseline.day30Targets.rapidWriteWpm}) ·{' '}
                    <span
                      className={
                        (todayMetric.flowFreezes ?? 0) > 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                      }
                    >
                      {todayMetric.flowFreezes ?? 0} freezes
                    </span>
                  </span>
                )}
                {todayMetric?.gymTotal != null && (
                  <span>
                    Error Gym:{' '}
                    <span className="text-slate-100">
                      {todayMetric.gymCorrect ?? 0}/{todayMetric.gymTotal}
                    </span>
                  </span>
                )}
                {todayMetric?.vocabChecked != null && (
                  <span>
                    Vocab Forge:{' '}
                    <span className="text-slate-100">
                      {todayMetric.vocabPassed ?? 0}/{todayMetric.vocabChecked} passed
                    </span>
                  </span>
                )}
                {todayMetric?.speakingMinutes != null && (
                  <span>
                    Speaking:{' '}
                    <span className="text-slate-100">
                      {todayMetric.speakingMinutes} min
                    </span>
                    {todayMetric.fillersPerMinute != null && (
                      <>
                        {' '}
                        ·{' '}
                        <span
                          className={
                            todayMetric.fillersPerMinute <=
                            seed.baseline.day30Targets.fillersPerMinute
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }
                        >
                          {todayMetric.fillersPerMinute.toFixed(1)} fillers/min
                        </span>
                      </>
                    )}
                  </span>
                )}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Left: Mandatory Error Review Checklist Grouped by Type */}
            <section className="lg:col-span-8 rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Review Today&apos;s Errors
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Tap every error below to open its correction. &ldquo;Close the day&rdquo; unlocks only after every error is reviewed.
                  </p>
                </div>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    allErrorsReviewed ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {reviewedCount} / {totalErrorItems} opened
                </span>
              </div>

              {groupedErrors.length === 0 ? (
                <p className="py-4 text-sm text-slate-400">
                  No errors were logged today. You are clear to close the day.
                </p>
              ) : (
                <div className="space-y-5">
                  {groupedErrors.map(([errorType, items]) => {
                    const style = getErrorTypeStyle(errorType);
                    return (
                      <div key={errorType} className="space-y-2.5">
                        <div className="flex items-baseline justify-between">
                          <h3 className={`text-xs font-semibold ${style.textClass}`}>
                            {getErrorTypeFullLabel(errorType)}
                          </h3>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            {items.length}
                          </span>
                        </div>

                        <ul className="space-y-2">
                          {items.map(({ key, error }) => {
                            const isOpened = openedErrorKeys.has(key);
                            return (
                              <li key={key}>
                                <button
                                  type="button"
                                  onClick={() => toggleErrorReview(key)}
                                  aria-expanded={isOpened}
                                  className={`w-full rounded-md border text-left p-4 transition-colors ${
                                    isOpened
                                      ? 'border-emerald-500/35 bg-[#0A0F19]'
                                      : 'border-slate-800 bg-[#0D131F] hover:border-amber-500/50'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="font-mono text-xs text-red-300">
                                        &ldquo;{error.original}&rdquo;
                                      </p>
                                      {!isOpened && (
                                        <p className="mt-1 text-xs text-slate-500">
                                          Tap to open correction
                                        </p>
                                      )}
                                    </div>

                                    <span className="shrink-0 text-slate-400 mt-0.5">
                                      {isOpened ? (
                                        <ChevronDown className="h-4 w-4 text-emerald-400" />
                                      ) : (
                                        <ChevronRight className="h-4 w-4 text-amber-400" />
                                      )}
                                    </span>
                                  </div>

                                  {isOpened && (
                                    <div className="mt-3 border-t border-slate-800 pt-3 space-y-1.5">
                                      <p className="font-mono text-xs text-emerald-300">
                                        → {error.corrected}
                                      </p>
                                      <p className="text-xs leading-relaxed text-slate-300">
                                        {error.explanation}
                                      </p>
                                    </div>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right: Tomorrow Preview + Close Button */}
            <aside className="lg:col-span-4 space-y-5">
              <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
                <p className="font-mono text-xs text-slate-400">UP NEXT</p>
                {isFinalDay ? (
                  <>
                    <h2 className="text-lg font-semibold text-emerald-400">
                      Program Complete
                    </h2>
                    <p className="text-xs leading-relaxed text-slate-300">
                      Closing Day 90 finishes the full 90-day Zero Translation curriculum.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="font-mono text-xl font-bold tabular-nums text-slate-100">
                      Day {tomorrowProgramDay}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {tomorrowPhase.phase}
                      {tomorrowWeek ? ` · Week ${tomorrowWeek.week}` : ''}
                    </p>
                    <p className="text-sm leading-relaxed text-slate-300">
                      {tomorrowTheme}
                    </p>
                    <dl className="border-t border-slate-800 pt-3 text-xs space-y-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-slate-400">Main task</dt>
                        <dd className="font-medium text-amber-400 text-right">
                          {MAIN_TASK_LABELS[tomorrowMainTask] ?? tomorrowMainTask}
                        </dd>
                      </div>
                    </dl>
                  </>
                )}
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
                <button
                  type="button"
                  disabled={!allErrorsReviewed || closing || submittingClose}
                  onClick={() => void handleConfirmClose()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-amber-500 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{closing || submittingClose ? 'Closing day...' : 'Close the day'}</span>
                </button>

                {!allErrorsReviewed && (
                  <p className="text-xs text-slate-400">
                    Open the remaining{' '}
                    <span className="font-mono tabular-nums text-amber-400">
                      {totalErrorItems - reviewedCount}
                    </span>{' '}
                    {totalErrorItems - reviewedCount === 1 ? 'error' : 'errors'} above
                    to unlock this button.
                  </p>
                )}
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};
