import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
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
  getAllVocabProgress,
  getSubmission,
  recordVocabUse,
  saveSubmission,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import type {
  ProgramDayDoc,
  SubmissionDoc,
  VocabCheckItemResult,
  VocabForgeItemEntry,
  VocabProgressDoc,
  VocabSessionState,
} from '../data/types';
import { usePersistentTimer } from '../engine/timer';
import {
  checkVocabSentences,
  DAY_30_OWNED_VOCAB_TARGET,
  getDailyNewVocabLimit,
  isVocabCheckPassed,
  selectVocabForgeSessionItems,
} from '../engine/vocab';

interface VocabForgeScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (dayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteVocabBlock: (submissionId: string) => Promise<void>;
  completingBlock: boolean;
}

const VOCAB_TIME_LIMIT_SEC = 15 * 60;

function formatAiError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return 'Gemini rate limit hit (429). Your sentences are saved — wait a moment and retry.';
  }
  if (err instanceof GeminiConfigError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Unable to check sentences.';
}

function getVocabDraftKey(submissionId: string): string {
  return `zt_vocab_sentences_${submissionId}`;
}

export const VocabForgeScreen: React.FC<VocabForgeScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteVocabBlock,
  completingBlock,
}) => {
  const [initializing, setInitializing] = useState(true);
  const [previewItems, setPreviewItems] = useState<VocabForgeItemEntry[]>([]);
  const [ownedCount, setOwnedCount] = useState(0);

  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);
  const [vocabState, setVocabState] = useState<VocabSessionState | null>(null);
  const [sentences, setSentences] = useState<Record<string, string>>({});
  const [updatedStatuses, setUpdatedStatuses] = useState<
    Record<string, VocabProgressDoc['status']>
  >({});

  const [starting, setStarting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [timeExpired, setTimeExpired] = useState(false);

  const checkingRef = useRef(false);

  // Load or resume Vocab Forge session
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setInitializing(true);
      setAiError(null);
      try {
        const progressMap = await getAllVocabProgress(scope);
        if (cancelled) return;

        const owned = Object.values(progressMap).filter(
          (p) => p.status === 'owned'
        ).length;
        setOwnedCount(owned);

        const existingRef = dayDoc.blocks.vocab?.resultRef;
        if (existingRef) {
          const existing = await getSubmission(scope, existingRef);
          if (!cancelled && existing && existing.kind === 'vocab' && existing.vocabState) {
            setSubmission(existing);
            setVocabState(existing.vocabState);

            let merged = { ...(existing.vocabState.sentences ?? {}) };
            if (!existing.vocabState.checked) {
              try {
                const cached = localStorage.getItem(getVocabDraftKey(existing.id!));
                if (cached) {
                  merged = { ...merged, ...(JSON.parse(cached) as Record<string, string>) };
                }
              } catch {
                // ignore
              }
            }
            setSentences(merged);

            // Populate current statuses for checked items
            const statusMap: Record<string, VocabProgressDoc['status']> = {};
            for (const item of existing.vocabState.items) {
              if (progressMap[item.vocabId]) {
                statusMap[item.vocabId] = progressMap[item.vocabId].status;
              }
            }
            setUpdatedStatuses(statusMap);
            setInitializing(false);
            return;
          }
        }

        const selected = selectVocabForgeSessionItems(
          progressMap,
          dayDoc.programDay,
          todayKey
        );
        setPreviewItems(selected);
        setSubmission(null);
        setVocabState(null);
        setSentences({});
      } catch (err) {
        if (!cancelled) {
          setAiError(
            err instanceof Error ? err.message : 'Unable to initialize Vocab Forge.'
          );
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [scope, dayDoc.attempt, dayDoc.programDay, dayDoc.blocks.vocab?.resultRef, todayKey]);

  // Backup sentences locally while editing
  useEffect(() => {
    if (!submission?.id || !vocabState || vocabState.checked) return;
    try {
      localStorage.setItem(getVocabDraftKey(submission.id), JSON.stringify(sentences));
    } catch {
      // ignore
    }
  }, [submission?.id, vocabState, sentences]);

  const writtenCount = useMemo(() => {
    if (!vocabState) return 0;
    return vocabState.items.filter((i) => (sentences[i.vocabId] ?? '').trim().length > 0)
      .length;
  }, [vocabState, sentences]);

  const allSentencesFilled = Boolean(
    vocabState &&
      (vocabState.items.length === 0 || writtenCount === vocabState.items.length)
  );

  const passedCount = useMemo(() => {
    if (!vocabState || !vocabState.checked) return 0;
    return vocabState.items.filter((i) => {
      const res = vocabState.results[i.vocabId];
      return res ? isVocabCheckPassed(res) : false;
    }).length;
  }, [vocabState]);

  // Check ALL sentences in ONE Gemini call (VOCAB_CHECK)
  const handleCheckAll = useCallback(async (autoOnExpire: boolean = false) => {
    if (!submission?.id || !vocabState || vocabState.checked || checkingRef.current) {
      return;
    }

    // D3 / I1: Block manual blank submissions; only timer expiry may submit incomplete answers
    if (!autoOnExpire) {
      const missingCount = vocabState.items.filter(
        (i) => !(sentences[i.vocabId] ?? '').trim()
      ).length;
      if (missingCount > 0) {
        setAiError(
          `Write a sentence for every phrase before checking (${missingCount} still blank).`
        );
        return;
      }
    }

    checkingRef.current = true;
    setChecking(true);
    setAiError(null);

    try {
      // Save sentences to Firestore BEFORE calling Gemini
      const preState: VocabSessionState = {
        ...vocabState,
        sentences: { ...vocabState.sentences, ...sentences },
      };
      await updateSubmission(scope, submission.id, { vocabState: preState });
      setVocabState(preState);

      // ONE Gemini call for every item in the session
      const checkResp = await checkVocabSentences(preState.items, preState.sentences);

      const resultsMap: Record<string, VocabCheckItemResult> = {};
      let passedTotal = 0;
      const nextStatuses: Record<string, VocabProgressDoc['status']> = {};

      for (const r of checkResp.results) {
        resultsMap[r.vocabId] = r;
        const passed = isVocabCheckPassed(r);
        if (passed) passedTotal += 1;

        const sentence = (preState.sentences[r.vocabId] ?? '').trim();
        const updatedDoc = await recordVocabUse(
          scope,
          r.vocabId,
          todayKey,
          sentence,
          true,
          passed
        );
        nextStatuses[r.vocabId] = updatedDoc.status;
      }

      const finalState: VocabSessionState = {
        ...preState,
        checked: true,
        results: resultsMap,
      };

      const totalWords = Object.values(preState.sentences)
        .join(' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;

      const totalItems = preState.items.length;
      const score = totalItems > 0 ? Math.round((passedTotal / totalItems) * 100) : 100;

      await updateSubmission(scope, submission.id, {
        phase: 'completed',
        submittedAt: Date.now(),
        wordCount: totalWords,
        score,
        vocabState: finalState,
        savedToLogs: true,
      });

      if (!submission.savedToLogs) {
        await upsertDailyMetric(scope, todayKey, {
          addWords: totalWords,
          vocabChecked: totalItems,
          vocabPassed: passedTotal,
        });
      }

      try {
        localStorage.removeItem(getVocabDraftKey(submission.id));
      } catch {
        // ignore
      }

      setVocabState(finalState);
      setUpdatedStatuses(nextStatuses);
      setSubmission((prev) =>
        prev
          ? {
              ...prev,
              phase: 'completed',
              vocabState: finalState,
              savedToLogs: true,
              score,
            }
          : prev
      );
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [submission?.id, submission?.savedToLogs, vocabState, sentences, scope, todayKey]);

  const isTimerActive = Boolean(submission && vocabState && !vocabState.checked);

  const handleTimerExpire = useCallback(() => {
    if (!submission || !vocabState || vocabState.checked) return;
    setTimeExpired(true);
    void handleCheckAll(true);
  }, [submission, vocabState, handleCheckAll]);

  const timer = usePersistentTimer({
    startedAtMs: submission?.startedAt ?? null,
    limitSeconds: submission?.timeLimitSec ?? VOCAB_TIME_LIMIT_SEC,
    active: isTimerActive,
    onExpire: handleTimerExpire,
  });

  const handleStartVocab = async () => {
    if (starting) return;
    setStarting(true);
    setAiError(null);
    try {
      const now = Date.now();
      const initialState: VocabSessionState = {
        items: previewItems,
        sentences: {},
        checked: false,
        results: {},
      };

      const newSub: Omit<SubmissionDoc, 'id'> = {
        kind: 'vocab',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'writing',
        prompt: {
          newCount: previewItems.filter((i) => i.isNew).length,
          reviewCount: previewItems.filter((i) => !i.isNew).length,
        },
        text: '',
        startedAt: now,
        submittedAt: null,
        timeLimitSec: VOCAB_TIME_LIMIT_SEC,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        savedToLogs: false,
        vocabState: initialState,
      };

      const subId = await saveSubmission(scope, newSub);
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'vocab',
        subId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmission({ id: subId, ...newSub });
      setVocabState(initialState);
      setSentences({});
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to start Vocab Forge.');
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

  const previewNewCount = previewItems.filter((i) => i.isNew).length;
  const previewReviewCount = previewItems.filter((i) => !i.isNew).length;
  const dailyNewLimit = getDailyNewVocabLimit(dayDoc.programDay);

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
          Day {dayDoc.programDay} · Vocab Forge · 15 min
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
          {submission &&
            vocabState &&
            !vocabState.checked &&
            (allSentencesFilled || timeExpired || timer.isExpired) && (
              <button
                type="button"
                onClick={() => void handleCheckAll(timeExpired || timer.isExpired)}
                disabled={checking}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry check</span>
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
                Vocab Forge · Productive Activation
              </p>
              <h1 className="mt-1.5 text-2xl font-semibold text-slate-100">
                Turn passive C1 words into active output.
              </h1>
            </div>
            <span className="font-mono text-sm tabular-nums text-slate-300">
              15:00 · 1 AI Check
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-b border-slate-800 pb-6 text-sm">
            <div>
              <p className="font-mono text-xs text-slate-500">NEW TODAY</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-400">
                {previewNewCount}
                <span className="text-xs font-normal text-slate-500">
                  {' '}
                  / {dailyNewLimit} max
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                2:3 mix of Priority &amp; CX phrases with Book chapters in order.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">DUE REVIEWS</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                {previewReviewCount}
                <span className="text-xs font-normal text-slate-500"> / 8 max</span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Spaced review items due today (+1, +3, +7, +14 days).
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">DAY 30 TARGET</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                {ownedCount}
                <span className="text-xs font-normal text-slate-500">
                  {' '}
                  / {DAY_30_OWNED_VOCAB_TARGET} owned
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Owned = correct on 3 different days + 1 unprompted use.
              </p>
            </div>
          </div>

          <div className="text-xs text-slate-400 space-y-1.5">
            <p className="text-slate-200 font-medium">Rules for this session:</p>
            <p>
              Write one original sentence for every phrase in a <strong className="text-slate-200">different context</strong> than the book example. Copying the example fails. All sentences are graded together in one Gemini call.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {previewItems.length} total items queued today
            </span>
            <button
              type="button"
              onClick={() => void handleStartVocab()}
              disabled={starting}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Play className="h-4 w-4 shrink-0" />
              <span>{starting ? 'Starting...' : 'Start Vocab Forge (15:00)'}</span>
            </button>
          </div>
        </section>
      )}

      {/* ACTIVE SESSION & CHECKED RESULTS */}
      {submission && vocabState && (
        <div className="space-y-5">
          {/* Header Metrics Strip */}
          <div className="grid grid-cols-3 gap-4 rounded-lg border border-slate-800 bg-[#111824] p-4">
            <div>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                <span>{vocabState.checked ? 'Session' : 'Time Left'}</span>
              </p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  vocabState.checked
                    ? 'text-emerald-400'
                    : timer.remainingSec <= 90
                      ? 'text-red-400'
                      : 'text-amber-400'
                }`}
              >
                {vocabState.checked ? 'Checked' : timer.formatted}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">
                {vocabState.checked ? 'Passed' : 'Written'}
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                {vocabState.checked ? passedCount : writtenCount}
                <span className="text-sm font-normal text-slate-500">
                  {' '}
                  / {vocabState.items.length}
                </span>
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Mix</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-200 pt-1.5">
                {vocabState.items.filter((i) => i.isNew).length} new ·{' '}
                {vocabState.items.filter((i) => !i.isNew).length} review
              </p>
            </div>
          </div>

          {timeExpired && vocabState.checked && (
            <p className="font-mono text-xs text-red-400">
              15:00 timer expired — your written sentences were submitted automatically.
            </p>
          )}

          {/* Items List */}
          <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-6">
            {vocabState.items.length === 0 ? (
              <p className="text-sm text-slate-300">
                All vocabulary items are currently mastered or scheduled for future dates.
              </p>
            ) : (
              <div className="space-y-7">
                {vocabState.items.map((item, idx) => {
                  const res = vocabState.results[item.vocabId];
                  const passed = res ? isVocabCheckPassed(res) : null;
                  const newStatus = updatedStatuses[item.vocabId];

                  return (
                    <div
                      key={item.vocabId}
                      className="border-b border-slate-800 pb-7 last:border-b-0 last:pb-0 space-y-3"
                    >
                      {/* Item Header */}
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-baseline gap-3">
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            #{idx + 1}
                          </span>
                          <h2 className="text-base font-semibold text-amber-300">
                            {item.phrase}
                          </h2>
                          <span className="font-mono text-xs text-slate-400">
                            {item.register}
                          </span>
                        </div>

                        <div className="flex items-baseline gap-3 font-mono text-xs">
                          <span
                            className={
                              item.isNew ? 'text-amber-400' : 'text-sky-400'
                            }
                          >
                            {item.isNew ? 'New' : 'Due review'}
                          </span>
                          <span className="text-slate-500">
                            {item.chapter > 0 ? `Ch. ${item.chapter}` : item.theme}
                          </span>
                        </div>
                      </div>

                      {/* Meaning + Book Example */}
                      <div className="rounded-md border border-slate-800 bg-[#0A0F19] px-4 py-3 text-xs space-y-1.5">
                        <p className="text-slate-200">
                          <span className="text-slate-500">Meaning: </span>
                          {item.meaning}
                        </p>
                        <p className="text-slate-400">
                          <span className="text-slate-500">Example: </span>
                          &ldquo;{item.example}&rdquo;
                        </p>
                      </div>

                      {/* User Sentence Input */}
                      <StrictEditor
                        value={sentences[item.vocabId] ?? ''}
                        onChange={(val) =>
                          setSentences((prev) => ({ ...prev, [item.vocabId]: val }))
                        }
                        readOnly={
                          vocabState.checked ||
                          checking ||
                          timeExpired ||
                          timer.isExpired
                        }
                        minRows={2}
                        placeholder="Write your own sentence in a different context (paste blocked)..."
                        ariaLabel={`Sentence using ${item.phrase}`}
                      />

                      {/* Per-item Check Result */}
                      {res && (
                        <div
                          className={`rounded-md border p-3.5 text-xs space-y-1.5 ${
                            passed
                              ? 'border-emerald-500/35 bg-emerald-950/20'
                              : 'border-red-500/35 bg-red-950/20'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-semibold">
                              {passed ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span className="text-emerald-300">
                                    Natural &amp; accurate
                                  </span>
                                </>
                              ) : (
                                <>
                                  <X className="h-3.5 w-3.5 text-red-400" />
                                  <span className="text-red-300">
                                    {res.copiedExample
                                      ? 'Too close to book example'
                                      : !res.correctUsage
                                        ? 'Incorrect usage'
                                        : 'Awkward / unnatural phrasing'}
                                  </span>
                                </>
                              )}
                            </div>

                            {newStatus && (
                              <span className="font-mono text-[11px] text-slate-400">
                                Status: <span className="text-slate-200">{newStatus}</span>
                              </span>
                            )}
                          </div>

                          <p className="text-slate-300">{res.note}</p>
                          {res.betterSentence && (
                            <p className="font-mono text-emerald-300">
                              Natural: {res.betterSentence}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Footer Controls */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
              {!vocabState.checked ? (
                <>
                  <span className="text-xs text-slate-400">
                    {timeExpired || timer.isExpired
                      ? 'Time is up. Editors locked — submit your written sentences for grading.'
                      : !allSentencesFilled
                        ? `Write all ${vocabState.items.length} sentences before checking (${writtenCount}/${vocabState.items.length} done).`
                        : `All ${vocabState.items.length} sentences are checked together in 1 Gemini call.`}
                  </span>
                  <button
                    type="button"
                    disabled={
                      checking ||
                      (!allSentencesFilled && !timeExpired && !timer.isExpired)
                    }
                    onClick={() => void handleCheckAll(timeExpired || timer.isExpired)}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                  >
                    {checking ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Checking all sentences...</span>
                      </>
                    ) : timeExpired || timer.isExpired ? (
                      <>
                        <Check className="h-4 w-4" />
                        <span>
                          {aiError ? 'Retry Check All Sentences' : 'Submit Sentences'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        <span>Check All Sentences</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    Passed {passedCount} / {vocabState.items.length} · Progress saved to Forge
                  </span>
                  <button
                    type="button"
                    disabled={completingBlock}
                    onClick={() => void onCompleteVocabBlock(submission.id!)}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Check className="h-4 w-4 shrink-0" />
                    <span>
                      {completingBlock
                        ? 'Completing...'
                        : 'Complete Vocab Forge & Unlock Main Task'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
