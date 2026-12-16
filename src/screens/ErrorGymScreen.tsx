import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { GeminiConfigError, RateLimitError } from '../ai/gemini';
import { StrictEditor } from '../components/StrictEditor';
import {
  attachBlockSession,
  getErrorLogs,
  getSubmission,
  getUserProgress,
  markCalquesSeen,
  saveSubmission,
  updateErrorDoc,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import type {
  ErrorLogDoc,
  GymDrillFormat,
  GymItem,
  GymItemCheckResult,
  GymSessionState,
  ProgramDayDoc,
  SubmissionDoc,
} from '../data/types';
import {
  checkGymRound,
  computeNextErrorState,
  generateRound3FocusDrills,
  getFocusErrorsForProgramDay,
  selectRound1DueErrors,
  selectRound2Calques,
} from '../engine/gym';
import { usePersistentTimer } from '../engine/timer';
import { getErrorTypeFullLabel, getErrorTypeStyle } from '../utils/textDiff';

interface ErrorGymScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (dayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteGymBlock: (submissionId: string) => Promise<void>;
  completingBlock: boolean;
}

const GYM_TIME_LIMIT_SEC = 25 * 60;

const FORMAT_LABELS: Record<GymDrillFormat, string> = {
  fill_gap: 'Fill the gap',
  choose_explain: 'Choose & explain',
  transform: 'Transform',
  fix_sentence: 'Fix the sentence',
};

function formatAiError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return 'Gemini rate limit hit (429). Your answers are saved — wait a moment and retry.';
  }
  if (err instanceof GeminiConfigError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Unable to reach Gemini.';
}

function getGymDraftKey(submissionId: string): string {
  return `zt_gym_answers_${submissionId}`;
}

export const ErrorGymScreen: React.FC<ErrorGymScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteGymBlock,
  completingBlock,
}) => {
  const [initializing, setInitializing] = useState(true);
  const [errorMap, setErrorMap] = useState<Map<string, ErrorLogDoc>>(new Map());
  const [previewR1, setPreviewR1] = useState<GymItem[]>([]);
  const [previewR2, setPreviewR2] = useState<GymItem[]>([]);

  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);
  const [gymState, setGymState] = useState<GymSessionState | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const [starting, setStarting] = useState(false);
  const [checkingRound, setCheckingRound] = useState(false);
  const [generatingR3, setGeneratingR3] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [resolvedThisSession, setResolvedThisSession] = useState(0);
  const [timeExpired, setTimeExpired] = useState(false);

  const checkingRef = useRef(false);
  const focusErrors = useMemo(
    () => getFocusErrorsForProgramDay(dayDoc.programDay),
    [dayDoc.programDay]
  );

  // Load or resume Error Gym session
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setInitializing(true);
      setAiError(null);
      try {
        const [allErrors, progress] = await Promise.all([
          getErrorLogs(scope),
          getUserProgress(scope),
        ]);
        if (cancelled) return;

        const map = new Map<string, ErrorLogDoc>();
        for (const err of allErrors) {
          if (err.id) map.set(err.id, err);
        }
        setErrorMap(map);

        const existingRef = dayDoc.blocks.gym?.resultRef;
        if (existingRef) {
          const existing = await getSubmission(scope, existingRef);
          if (!cancelled && existing && existing.kind === 'gym' && existing.gymState) {
            setSubmission(existing);
            setGymState(existing.gymState);
            let mergedAnswers = { ...(existing.gymState.answers ?? {}) };
            try {
              const cached = localStorage.getItem(getGymDraftKey(existing.id!));
              if (cached) {
                mergedAnswers = { ...mergedAnswers, ...(JSON.parse(cached) as Record<string, string>) };
              }
            } catch {
              // ignore
            }
            setAnswers(mergedAnswers);
            setInitializing(false);
            return;
          }
        }

        // Prepare fresh brief preview
        const r1 = selectRound1DueErrors(allErrors, todayKey, 6);
        const r2 = selectRound2Calques(progress.seenCalqueIds, 4);
        setPreviewR1(r1);
        setPreviewR2(r2);
        setSubmission(null);
        setGymState(null);
        setAnswers({});
      } catch (err) {
        if (!cancelled) {
          setAiError(err instanceof Error ? err.message : 'Unable to load Error Gym.');
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [scope, dayDoc.attempt, dayDoc.programDay, dayDoc.blocks.gym?.resultRef, todayKey]);

  // Persist typed answers to localStorage as backup
  useEffect(() => {
    if (!submission?.id || !gymState || gymState.currentRound === 4) return;
    try {
      localStorage.setItem(getGymDraftKey(submission.id), JSON.stringify(answers));
    } catch {
      // ignore
    }
  }, [submission?.id, gymState, answers]);

  const currentRoundItems = useMemo<GymItem[]>(() => {
    if (!gymState) return [];
    if (gymState.currentRound === 1) return gymState.round1Items;
    if (gymState.currentRound === 2) return gymState.round2Items;
    if (gymState.currentRound === 3) return gymState.round3Items;
    return [];
  }, [gymState]);

  const isCurrentRoundChecked = Boolean(
    gymState && gymState.checkedRounds.includes(gymState.currentRound)
  );

  const answeredCurrentRoundCount = useMemo(
    () =>
      currentRoundItems.filter((item) => (answers[item.itemId] ?? '').trim().length > 0)
        .length,
    [currentRoundItems, answers]
  );

  const allCurrentRoundAnswered =
    currentRoundItems.length === 0 ||
    answeredCurrentRoundCount === currentRoundItems.length;

  // Running score across all checked items
  const runningScore = useMemo(() => {
    if (!gymState) return { correct: 0, total: 0 };
    const vals = Object.values(gymState.results);
    return {
      correct: vals.filter((r) => r.correct).length,
      total: vals.length,
    };
  }, [gymState]);

  // Per-error-type accuracy summary for end screen
  const perTypeSummary = useMemo(() => {
    if (!gymState) return [];
    const allItems = [
      ...gymState.round1Items,
      ...gymState.round2Items,
      ...gymState.round3Items,
    ];
    const buckets = new Map<string, { type: string; correct: number; total: number }>();

    for (const item of allItems) {
      const res = gymState.results[item.itemId];
      if (!res) continue;
      const entry = buckets.get(item.errorType) ?? {
        type: item.errorType,
        correct: 0,
        total: 0,
      };
      entry.total += 1;
      if (res.correct) entry.correct += 1;
      buckets.set(item.errorType, entry);
    }

    return Array.from(buckets.values()).sort(
      (a, b) => a.correct / a.total - b.correct / b.total
    );
  }, [gymState]);

  const persistGymState = useCallback(
    async (
      subId: string,
      nextGymState: GymSessionState,
      extraPatch: Partial<SubmissionDoc> = {}
    ) => {
      const patch: Partial<SubmissionDoc> = {
        gymState: nextGymState,
        ...extraPatch,
      };
      await updateSubmission(scope, subId, patch);
      setGymState(nextGymState);
      setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
    },
    [scope]
  );

  // Finalize & log daily metrics when entering Summary (round 4)
  const enterSummaryScreen = useCallback(
    async (subId: string, stateToFinalize: GymSessionState) => {
      const finalState: GymSessionState = {
        ...stateToFinalize,
        currentRound: 4,
      };
      const resultsList = Object.values(finalState.results);
      const correctCount = resultsList.filter((r) => r.correct).length;
      const totalCount = resultsList.length;
      const totalWords = Object.values(finalState.answers)
        .join(' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;

      await persistGymState(subId, finalState, {
        phase: 'completed',
        submittedAt: Date.now(),
        wordCount: totalWords,
        score: totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 100,
      });

      if (!submission?.savedToLogs) {
        await upsertDailyMetric(scope, todayKey, {
          addWords: totalWords,
          gymCorrect: correctCount,
          gymTotal: totalCount,
        });
        await updateSubmission(scope, subId, { savedToLogs: true });
        setSubmission((prev) => (prev ? { ...prev, savedToLogs: true } : prev));
      }

      try {
        localStorage.removeItem(getGymDraftKey(subId));
      } catch {
        // ignore
      }
    },
    [persistGymState, scope, submission?.savedToLogs, todayKey]
  );

  // Check current round in ONE Gemini call (GYM_CHECK)
  const handleCheckCurrentRound = useCallback(
    async (autoOnExpire: boolean = false) => {
      if (!submission?.id || !gymState || checkingRef.current) return;
      const round = gymState.currentRound;
      if (round === 4) return;
      if (gymState.checkedRounds.includes(round)) {
        if (autoOnExpire) {
          await enterSummaryScreen(submission.id, gymState);
        }
        return;
      }

      const items =
        round === 1
          ? gymState.round1Items
          : round === 2
            ? gymState.round2Items
            : gymState.round3Items;

      // If 0 items (e.g. Round 1 with no due errors), skip AI call completely
      if (items.length === 0) {
        const nextState: GymSessionState = {
          ...gymState,
          checkedRounds: Array.from(new Set([...gymState.checkedRounds, round])),
        };
        if (autoOnExpire) {
          await enterSummaryScreen(submission.id, nextState);
        } else {
          await persistGymState(submission.id, nextState);
        }
        return;
      }

      // D3 / I1: Block manual blank submissions; only timer expiry may submit incomplete answers
      if (!autoOnExpire) {
        const missingCount = items.filter(
          (i) => !(answers[i.itemId] ?? '').trim()
        ).length;
        if (missingCount > 0) {
          setAiError(
            `Complete all ${items.length} items before checking (${missingCount} still blank).`
          );
          return;
        }
      }

      checkingRef.current = true;
      setCheckingRound(true);
      setAiError(null);

      try {
        // Save answers to Firestore BEFORE calling Gemini
        const preCheckState: GymSessionState = {
          ...gymState,
          answers: { ...gymState.answers, ...answers },
        };
        await persistGymState(submission.id, preCheckState);

        // ONE Gemini call for the entire round
        const checkResp = await checkGymRound(items, preCheckState.answers);

        const nextResults: Record<string, GymItemCheckResult> = {
          ...preCheckState.results,
        };
        for (const r of checkResp.results) {
          nextResults[r.itemId] = r;
        }

        // Apply Round 1 spaced repetition updates to Firestore errors/
        if (round === 1) {
          let newlyResolved = 0;
          const now = Date.now();
          for (const item of items) {
            if (!item.sourceErrorId) continue;
            const errDoc = errorMap.get(item.sourceErrorId);
            const res = nextResults[item.itemId];
            if (!errDoc || !res) continue;

            const nextErrFields = computeNextErrorState(
              errDoc,
              res.correct,
              todayKey,
              now
            );
            await updateErrorDoc(scope, item.sourceErrorId, nextErrFields);
            if (nextErrFields.status === 'resolved' && errDoc.status !== 'resolved') {
              newlyResolved += 1;
            }
          }
          if (newlyResolved > 0) {
            setResolvedThisSession((prev) => prev + newlyResolved);
          }
        }

        // Mark Round 2 calques as seen
        if (round === 2) {
          const calqueIds = items
            .map((i) => i.calqueId)
            .filter((id): id is string => Boolean(id));
          await markCalquesSeen(scope, calqueIds);
        }

        const nextState: GymSessionState = {
          ...preCheckState,
          results: nextResults,
          checkedRounds: Array.from(new Set([...preCheckState.checkedRounds, round])),
        };

        if (autoOnExpire) {
          await enterSummaryScreen(submission.id, nextState);
        } else {
          await persistGymState(submission.id, nextState);
        }
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        checkingRef.current = false;
        setCheckingRound(false);
      }
    },
    [
      submission?.id,
      gymState,
      answers,
      persistGymState,
      errorMap,
      todayKey,
      scope,
      enterSummaryScreen,
    ]
  );

  // Move to Round 2, Round 3 (generating 5 focus drills once), or Summary
  const handleAdvanceRound = async () => {
    if (!submission?.id || !gymState) return;
    setAiError(null);

    if (gymState.currentRound === 1) {
      const nextState: GymSessionState = {
        ...gymState,
        currentRound: 2,
        checkedRounds: Array.from(new Set([...gymState.checkedRounds, 1])),
      };
      await persistGymState(submission.id, nextState);
      return;
    }

    if (gymState.currentRound === 2) {
      if (gymState.round3Generated && gymState.round3Items.length > 0) {
        await persistGymState(submission.id, { ...gymState, currentRound: 3 });
        return;
      }

      setGeneratingR3(true);
      try {
        // ONE Gemini call (GYM_GENERATE) for Round 3
        const drills = await generateRound3FocusDrills(dayDoc.programDay);
        const nextState: GymSessionState = {
          ...gymState,
          currentRound: 3,
          round3Items: drills,
          round3Generated: true,
        };
        await persistGymState(submission.id, nextState);
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        setGeneratingR3(false);
      }
      return;
    }

    if (gymState.currentRound === 3) {
      await enterSummaryScreen(submission.id, gymState);
    }
  };

  // Single 25-minute countdown for the whole Error Gym block
  const isTimerActive = Boolean(submission && gymState && gymState.currentRound < 4);

  const handleTimerExpire = useCallback(() => {
    if (!submission || !gymState || gymState.currentRound === 4) return;
    setTimeExpired(true);
    void handleCheckCurrentRound(true);
  }, [submission, gymState, handleCheckCurrentRound]);

  const timer = usePersistentTimer({
    startedAtMs: submission?.startedAt ?? null,
    limitSeconds: submission?.timeLimitSec ?? GYM_TIME_LIMIT_SEC,
    active: isTimerActive,
    onExpire: handleTimerExpire,
  });

  const handleStartGym = async () => {
    if (starting) return;
    setStarting(true);
    setAiError(null);
    try {
      const now = Date.now();
      const initialGymState: GymSessionState = {
        currentRound: 1,
        round1Items: previewR1,
        round2Items: previewR2,
        round3Items: [],
        round3Generated: false,
        answers: {},
        results: {},
        checkedRounds: [],
      };

      const newSub: Omit<SubmissionDoc, 'id'> = {
        kind: 'gym',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'writing',
        prompt: {
          focusErrors,
          round1Count: previewR1.length,
          round2Count: previewR2.length,
        },
        text: '',
        startedAt: now,
        submittedAt: null,
        timeLimitSec: GYM_TIME_LIMIT_SEC,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        savedToLogs: false,
        gymState: initialGymState,
      };

      const subId = await saveSubmission(scope, newSub);
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'gym',
        subId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmission({ id: subId, ...newSub });
      setGymState(initialGymState);
      setAnswers({});
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to start Error Gym.');
    } finally {
      setStarting(false);
    }
  };

  if (initializing) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-40 rounded-md bg-slate-800/60 animate-pulse" />
        <div className="h-80 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span>Back to Today</span>
        </button>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          Day {dayDoc.programDay} · Error Gym · 25 min
        </span>
      </div>

      {aiError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
            <span>{aiError}</span>
          </div>
          {gymState &&
            gymState.currentRound < 4 &&
            (isCurrentRoundChecked ||
              allCurrentRoundAnswered ||
              timeExpired ||
              timer.isExpired) && (
              <button
                type="button"
                onClick={() =>
                  isCurrentRoundChecked
                    ? void handleAdvanceRound()
                    : void handleCheckCurrentRound(timeExpired || timer.isExpired)
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            )}
        </div>
      )}

      {/* BRIEF SCREEN */}
      {!submission && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800 pb-5">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
                Error Gym · Spaced Repetition Drills
              </p>
              <h1 className="mt-1.5 text-2xl font-semibold text-slate-100">
                Kill your exact recurring mistakes.
              </h1>
            </div>
            <span className="font-mono text-sm tabular-nums text-slate-300">
              25:00 · 3 Rounds
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-b border-slate-800 pb-6 text-sm">
            <div>
              <p className="font-mono text-xs text-slate-500">ROUND 1</p>
              <p className="mt-1 font-semibold text-slate-100">
                My Mistakes ({previewR1.length} due)
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Due errors from your log ordered by priority &amp; age. Correct on 3 different days = resolved.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">ROUND 2</p>
              <p className="mt-1 font-semibold text-slate-100">
                Calque Bank ({previewR2.length} items)
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Next unseen Urdu-to-English calques turned into real sentences to rewrite cleanly.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">ROUND 3</p>
              <p className="mt-1 font-semibold text-slate-100">
                Focus Drills (5 items)
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Mixed fill-the-gap, choose-and-explain, and transform drills targeting this week&apos;s focus types.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-xs text-slate-400">THIS WEEK&apos;S FOCUS ERRORS</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
              {focusErrors.map((id) => (
                <span key={id} className={`font-medium ${getErrorTypeStyle(id).textClass}`}>
                  {getErrorTypeFullLabel(id)}
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <p className="text-xs text-slate-400">
              One 25:00 countdown runs across all 3 rounds. Paste is disabled.
            </p>
            <button
              type="button"
              onClick={() => void handleStartGym()}
              disabled={starting}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Play className="h-4 w-4 shrink-0" />
              <span>{starting ? 'Starting...' : 'Start Error Gym (25:00)'}</span>
            </button>
          </div>
        </section>
      )}

      {/* ACTIVE ROUNDS (1, 2, or 3) */}
      {submission && gymState && gymState.currentRound < 4 && (
        <div className="space-y-5">
          {/* Persistent Timer & Running Score Strip */}
          <div className="grid grid-cols-3 gap-4 rounded-lg border border-slate-800 bg-[#111824] p-4">
            <div>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                <span>Block Time</span>
              </p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  timer.remainingSec <= 120 ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                {timer.formatted}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Round</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                {gymState.currentRound} <span className="text-sm font-normal text-slate-500">/ 3</span>
              </p>
              <p className="text-xs text-slate-400 truncate">
                {gymState.currentRound === 1
                  ? 'My Mistakes'
                  : gymState.currentRound === 2
                    ? 'Calque Bank'
                    : 'Focus Drills'}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Running Score</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                {runningScore.correct}
                <span className="text-sm font-normal text-slate-500">
                  {' '}
                  / {runningScore.total}
                </span>
              </p>
              <p className="font-mono text-xs text-slate-500 tabular-nums">
                {runningScore.total > 0
                  ? `${Math.round((runningScore.correct / runningScore.total) * 100)}% accuracy`
                  : 'Not checked yet'}
              </p>
            </div>
          </div>

          {/* Round Card */}
          <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-6">
            <div className="border-b border-slate-800 pb-4">
              <h2 className="text-lg font-semibold text-slate-100">
                {gymState.currentRound === 1
                  ? 'Round 1 · My Mistakes'
                  : gymState.currentRound === 2
                    ? 'Round 2 · Calque Bank'
                    : 'Round 3 · Focus Drills'}
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                {gymState.currentRound === 1
                  ? 'Fix each sentence from your own error log. Type the corrected American English sentence.'
                  : gymState.currentRound === 2
                    ? 'Rewrite each Urdu-transfer sentence into natural American English.'
                    : 'Complete all 5 focus drills in your own words. Follow each drill’s format instruction.'}
              </p>
            </div>

            {currentRoundItems.length === 0 ? (
              <div className="py-6 space-y-4">
                <p className="text-sm text-slate-300">
                  No due errors are scheduled for review today yet. Once you log errors in Flow Mode or Main Task, they will appear here automatically on their due dates.
                </p>
                <button
                  type="button"
                  onClick={() => void handleAdvanceRound()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                >
                  <span>Continue to Round 2 (Calque Bank)</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-6">
                  {currentRoundItems.map((item, idx) => {
                    const style = getErrorTypeStyle(item.errorType);
                    const result = gymState.results[item.itemId];
                    const errRecord = item.sourceErrorId
                      ? errorMap.get(item.sourceErrorId)
                      : undefined;

                    return (
                      <div
                        key={item.itemId}
                        className="border-b border-slate-800 pb-6 last:border-b-0 last:pb-0 space-y-3"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-3">
                            <span className="font-mono text-xs text-slate-500 tabular-nums">
                              #{idx + 1}
                            </span>
                            <span className={`text-xs font-semibold ${style.textClass}`}>
                              {getErrorTypeFullLabel(item.errorType)}
                            </span>
                            {item.round === 3 && (
                              <span className="font-mono text-xs text-slate-400">
                                · {FORMAT_LABELS[item.format]}
                              </span>
                            )}
                          </div>
                          {item.context && (
                            <span className="font-mono text-xs text-slate-500">
                              {item.context}
                              {errRecord && errRecord.correctDays.length > 0
                                ? ` · ${errRecord.correctDays.length}/3 days`
                                : ''}
                            </span>
                          )}
                        </div>

                        <p className="rounded-md border border-slate-800 bg-[#0A0F19] px-4 py-3 text-sm leading-relaxed text-slate-100">
                          {item.prompt}
                        </p>

                        <StrictEditor
                          value={answers[item.itemId] ?? ''}
                          onChange={(val) =>
                            setAnswers((prev) => ({ ...prev, [item.itemId]: val }))
                          }
                          readOnly={
                            isCurrentRoundChecked ||
                            checkingRound ||
                            timeExpired ||
                            timer.isExpired
                          }
                          minRows={2}
                          placeholder={
                            item.format === 'choose_explain'
                              ? 'Type the correct sentence and a brief reason...'
                              : 'Type your corrected American English sentence...'
                          }
                          ariaLabel={`Answer for drill ${idx + 1}`}
                        />

                        {result && (
                          <div
                            className={`rounded-md border p-3.5 text-xs space-y-1.5 ${
                              result.correct
                                ? 'border-emerald-500/35 bg-emerald-950/20'
                                : 'border-red-500/35 bg-red-950/20'
                            }`}
                          >
                            <div className="flex items-center gap-2 font-semibold">
                              {result.correct ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span className="text-emerald-300">Correct</span>
                                </>
                              ) : (
                                <>
                                  <X className="h-3.5 w-3.5 text-red-400" />
                                  <span className="text-red-300">Needs fix</span>
                                </>
                              )}
                            </div>
                            <p className="text-slate-300">{result.explanation}</p>
                            {result.modelAnswer && (
                              <p className="font-mono text-emerald-300">
                                Model: {result.modelAnswer}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Round Footer Controls */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
                  <span className="text-xs text-slate-400">
                    {isCurrentRoundChecked
                      ? 'Round checked in 1 batch Gemini call.'
                      : timeExpired || timer.isExpired
                        ? 'Time is up. Editor locked — submit your written answers for grading.'
                        : !allCurrentRoundAnswered
                          ? `Answer all ${currentRoundItems.length} items to check (${answeredCurrentRoundCount}/${currentRoundItems.length} completed).`
                          : 'All answers in this round are graded together in 1 Gemini call.'}
                  </span>

                  {!isCurrentRoundChecked ? (
                    <button
                      type="button"
                      disabled={
                        checkingRound ||
                        (!allCurrentRoundAnswered && !timeExpired && !timer.isExpired)
                      }
                      onClick={() =>
                        void handleCheckCurrentRound(timeExpired || timer.isExpired)
                      }
                      className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                    >
                      {checkingRound ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Checking Round {gymState.currentRound}...</span>
                        </>
                      ) : timeExpired || timer.isExpired ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>
                            {aiError
                              ? `Retry Submit Round ${gymState.currentRound}`
                              : `Submit Round ${gymState.currentRound}`}
                          </span>
                        </>
                      ) : (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Check Round {gymState.currentRound}</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={generatingR3}
                      onClick={() => void handleAdvanceRound()}
                      className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                    >
                      {generatingR3 ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Generating 5 Focus Drills...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            {gymState.currentRound === 1
                              ? 'Continue to Round 2 (Calque Bank)'
                              : gymState.currentRound === 2
                                ? 'Generate Round 3 (Focus Drills)'
                                : 'View Error Gym Summary'}
                          </span>
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* SUMMARY SCREEN (currentRound === 4) */}
      {submission && gymState && gymState.currentRound === 4 && (
        <section className="space-y-6">
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-emerald-400">
                  Error Gym Complete
                </p>
                <h1 className="mt-1 text-xl font-semibold text-slate-100">
                  Session Accuracy Summary
                </h1>
              </div>
              {timeExpired && (
                <span className="font-mono text-xs text-red-400">
                  25:00 timer ended — completed rounds saved
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-slate-400">Total Score</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-400">
                  {runningScore.correct}
                  <span className="text-base font-normal text-slate-500">
                    {' '}
                    / {runningScore.total}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Accuracy</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    runningScore.total > 0 &&
                    runningScore.correct / runningScore.total >= 0.8
                      ? 'text-emerald-400'
                      : 'text-slate-100'
                  }`}
                >
                  {runningScore.total > 0
                    ? `${Math.round((runningScore.correct / runningScore.total) * 100)}%`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Errors Resolved Today</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-400">
                  {resolvedThisSession}
                </p>
              </div>
            </div>
          </div>

          {/* Per-Type Accuracy Breakdown */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
              Accuracy by Error Type
            </h2>

            {perTypeSummary.length === 0 ? (
              <p className="text-sm text-slate-400">No drills were checked this session.</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {perTypeSummary.map((row) => {
                  const pct = Math.round((row.correct / row.total) * 100);
                  const style = getErrorTypeStyle(row.type);
                  return (
                    <div
                      key={row.type}
                      className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0 text-sm"
                    >
                      <span className={`font-medium ${style.textClass}`}>
                        {getErrorTypeFullLabel(row.type)}
                      </span>
                      <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                        <span className="text-slate-300">
                          {row.correct} / {row.total}
                        </span>
                        <span
                          className={`w-10 text-right font-semibold ${
                            pct >= 80
                              ? 'text-emerald-400'
                              : pct >= 50
                                ? 'text-amber-400'
                                : 'text-red-400'
                          }`}
                        >
                          {pct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={completingBlock}
              onClick={() => void onCompleteGymBlock(submission.id!)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>
                {completingBlock
                  ? 'Completing...'
                  : 'Complete Error Gym & Unlock Vocab Forge'}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
