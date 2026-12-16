import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Flame,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import { callGemini, GeminiConfigError, RateLimitError } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import { StrictEditor } from '../components/StrictEditor';
import { FLOW_TOPICS, type FlowTopic } from '../data/flowTopics';
import {
  addErrorLogsBatch,
  attachBlockSession,
  getSubmission,
  getUserProgress,
  markFlowTopicUsed,
  recordVocabUse,
  saveSubmission,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type {
  FlowAnalyzeResult,
  ProgramDayDoc,
  SubmissionDoc,
} from '../data/types';
import { getDayKeyDueMs, getFlowDurationMinutes } from '../engine/day';
import { usePersistentTimer } from '../engine/timer';
import {
  detectUsedVocabItems,
  getErrorTypeFullLabel,
  getErrorTypeStyle,
  splitSentencesFallback,
} from '../utils/textDiff';

interface FlowModeScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (dayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteFlowBlock: (submissionId: string) => Promise<void>;
  completingBlock: boolean;
}

const FLOW_CATEGORY_ORDER: FlowTopic['category'][] = [
  'yesterday',
  'today_plan',
  'project_explain',
  'opinion',
  'place',
  'person',
  'how_it_works',
];

const FLOW_CATEGORY_LABELS: Record<FlowTopic['category'], string> = {
  yesterday: 'Yesterday Recap',
  today_plan: 'Today’s Plan',
  project_explain: 'Explain Your Project',
  opinion: 'Quick Opinion',
  place: 'Describe a Place',
  person: 'Person You Admire',
  how_it_works: 'How It Works',
};

function pickNextFlowTopic(usedIds: string[]): FlowTopic {
  const usedSet = new Set(usedIds);
  const unused = FLOW_TOPICS.filter((t) => !usedSet.has(t.id));
  const pool = unused.length > 0 ? unused : FLOW_TOPICS;

  // Rotate cleanly across the 7 categories based on how many topics have been used
  for (let offset = 0; offset < FLOW_CATEGORY_ORDER.length; offset++) {
    const targetCategory =
      FLOW_CATEGORY_ORDER[(usedIds.length + offset) % FLOW_CATEGORY_ORDER.length];
    const match = pool.find((t) => t.category === targetCategory);
    if (match) return match;
  }

  return pool[0];
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function getFlowDraftKey(submissionId: string): string {
  return `zt_flow_draft_${submissionId}`;
}

function formatAiError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return 'Gemini rate limit hit (429). Your Flow write is saved — wait a moment and retry.';
  }
  if (err instanceof GeminiConfigError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Unable to analyze Flow write.';
}

export const FlowModeScreen: React.FC<FlowModeScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteFlowBlock,
  completingBlock,
}) => {
  const durationMinutes = getFlowDurationMinutes(dayDoc.programDay);
  const durationSec = durationMinutes * 60;

  const [initializing, setInitializing] = useState(true);
  const [topic, setTopic] = useState<FlowTopic | null>(null);
  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);
  const [text, setText] = useState('');
  const [freezes, setFreezes] = useState(0);
  const [edgeFlashActive, setEdgeFlashActive] = useState(false);

  const [starting, setStarting] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [savingLogs, setSavingLogs] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [detectedVocabPhrases, setDetectedVocabPhrases] = useState<string[]>([]);

  const submittingRef = useRef(false);
  const flashTimeoutRef = useRef<number | null>(null);

  const baselineWpm = seed.baseline.chatgptExam.metrics.rapidWriteWpm;
  const targetWpm = seed.baseline.day30Targets.rapidWriteWpm;

  // Persist Flow analysis logs idempotently (errors with flow:true, unprompted vocab, metrics)
  const persistFlowResults = useCallback(
    async (sub: SubmissionDoc, analysis: FlowAnalyzeResult) => {
      if (!sub.id) return;
      if (sub.savedToLogs) {
        return;
      }

      setSavingLogs(true);
      try {
        const now = Date.now();
        const tomorrowMs = getDayKeyDueMs(todayKey, 1);

        const errorEntries = analysis.errors.map((err) => ({
          type: err.type,
          original: err.original,
          sentence: err.sentence?.trim() || err.original,
          corrected: err.corrected,
          explanation: err.explanation,
          source: 'writing' as const,
          flow: true,
          submissionId: sub.id!,
          programDay: sub.programDay,
          attempt: sub.attempt,
          dayKey: todayKey,
          createdAt: now,
          status: 'open' as const,
          correctDays: [],
          lastDrilledAt: null,
          nextDueAt: tomorrowMs,
        }));

        await addErrorLogsBatch(scope, errorEntries);

        // Auto-detect unprompted vocab uses (excluding sentences with word_choice/collocations errors)
        const sentences = splitSentencesFallback(sub.text);
        const usedVocab = detectUsedVocabItems(sub.text, sentences, analysis.errors);
        for (const item of usedVocab) {
          await recordVocabUse(
            scope,
            item.vocabId,
            todayKey,
            item.sentence,
            false,
            true
          );
        }
        setDetectedVocabPhrases(usedVocab.map((u) => u.phrase));

        await upsertDailyMetric(scope, todayKey, {
          addWords: sub.wordCount,
          addErrors: errorEntries.length,
          flowWpm: sub.wpm,
          flowFreezes: sub.flowFreezes ?? 0,
        });

        const patch: Partial<SubmissionDoc> = {
          savedToLogs: true,
          detectedVocabIds: usedVocab.map((u) => u.vocabId),
        };
        await updateSubmission(scope, sub.id, patch);
        setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
      } finally {
        setSavingLogs(false);
      }
    },
    [scope, todayKey]
  );

  // Run ONE Gemini call (FLOW_ANALYZE) on saved text
  const runFlowAnalysis = useCallback(
    async (sub: SubmissionDoc, activeTopic: FlowTopic) => {
      if (!sub.id) return;
      setAnalyzing(true);
      setAiError(null);

      try {
        let analysis: FlowAnalyzeResult;
        if (!sub.text.trim()) {
          analysis = {
            errors: [],
            note: 'No text was written before time expired.',
          };
        } else {
          analysis = await callGemini<FlowAnalyzeResult>({
            task: PROMPTS.flowAnalyze.task,
            systemInstruction: PROMPTS.flowAnalyze.systemInstruction,
            userContent: JSON.stringify(
              {
                topicPrompt: activeTopic.prompt,
                durationMinutes,
                wordCount: sub.wordCount,
                wpm: sub.wpm,
                freezes: sub.flowFreezes ?? 0,
                learnerText: sub.text,
              },
              null,
              2
            ),
            responseSchema: PROMPTS.flowAnalyze.responseSchema,
            temperature: PROMPTS.flowAnalyze.temperature,
            validate: PROMPTS.flowAnalyze.validate,
          });
        }

        const patch: Partial<SubmissionDoc> = {
          phase: 'completed',
          flowAnalysis: analysis,
        };
        await updateSubmission(scope, sub.id, patch);
        const updatedSub: SubmissionDoc = { ...sub, ...patch };
        setSubmission(updatedSub);
        await persistFlowResults(updatedSub, analysis);
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        setAnalyzing(false);
      }
    },
    [durationMinutes, scope, persistFlowResults]
  );

  // Load or resume existing Flow session for this program day
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setInitializing(true);
      setAiError(null);
      try {
        const existingRef = dayDoc.blocks.flow?.resultRef;
        if (existingRef) {
          const existing = await getSubmission(scope, existingRef);
          if (!cancelled && existing && existing.kind === 'flow') {
            const matchedTopic =
              FLOW_TOPICS.find((t) => t.id === existing.flowTopicId) ??
              (existing.prompt as unknown as FlowTopic) ??
              FLOW_TOPICS[0];
            setTopic(matchedTopic);
            setSubmission(existing);

            // Restore unsaved local draft if still in writing phase
            if (existing.phase === 'writing') {
              try {
                const cached = localStorage.getItem(getFlowDraftKey(existing.id!));
                if (cached) {
                  const parsed = JSON.parse(cached) as { text?: string; freezes?: number };
                  setText(parsed.text ?? existing.text ?? '');
                  setFreezes(parsed.freezes ?? existing.flowFreezes ?? 0);
                } else {
                  setText(existing.text ?? '');
                  setFreezes(existing.flowFreezes ?? 0);
                }
              } catch {
                setText(existing.text ?? '');
                setFreezes(existing.flowFreezes ?? 0);
              }
            } else {
              setText(existing.text ?? '');
              setFreezes(existing.flowFreezes ?? 0);
            }

            setInitializing(false);
            return;
          }
        }

        const progress = await getUserProgress(scope);
        if (cancelled) return;
        const nextTopic = pickNextFlowTopic(progress.usedFlowTopicIds);
        setTopic(nextTopic);
        setSubmission(null);
        setText('');
        setFreezes(0);
      } catch (err) {
        if (!cancelled) {
          setAiError(err instanceof Error ? err.message : 'Unable to initialize Flow Mode.');
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [scope, dayDoc.attempt, dayDoc.programDay, dayDoc.blocks.flow?.resultRef]);

  // Save draft + freezes locally while typing
  useEffect(() => {
    if (!submission?.id || submission.phase !== 'writing') return;
    try {
      localStorage.setItem(
        getFlowDraftKey(submission.id),
        JSON.stringify({ text, freezes })
      );
    } catch {
      // ignore storage errors
    }
  }, [submission?.id, submission?.phase, text, freezes]);

  // Cleanup flash timeout on unmount
  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current !== null) {
        window.clearTimeout(flashTimeoutRef.current);
      }
    };
  }, []);

  const [submittingFlow, setSubmittingFlow] = useState(false);

  const finalizeFlowWrite = useCallback(
    async (finalText: string, finalFreezes: number, overrideSub?: SubmissionDoc) => {
      const targetSub = overrideSub ?? submission;
      if (!targetSub?.id || !topic || submittingRef.current) return;
      submittingRef.current = true;
      setSubmittingFlow(true);
      setAiError(null);

      try {
        const now = Date.now();
        const cleanedText = finalText.trim();
        const words = countWords(cleanedText);
        // Use actual elapsed time (clamped to full duration if timer expired)
        const elapsedSec = Math.min(
          targetSub.timeLimitSec,
          Math.max(10, Math.round((now - targetSub.startedAt) / 1000))
        );
        const wpm = Math.round((words / (elapsedSec / 60)) * 10) / 10;

        const savedPatch: Partial<SubmissionDoc> = {
          text: cleanedText,
          submittedAt: now,
          wordCount: words,
          wpm,
          flowFreezes: finalFreezes,
          phase: 'diagnosing',
        };

        // CRITICAL: Save text & stats to Firestore BEFORE calling Gemini
        await updateSubmission(scope, targetSub.id, savedPatch);
        try {
          localStorage.removeItem(getFlowDraftKey(targetSub.id));
        } catch {
          // ignore
        }

        const updatedSub: SubmissionDoc = { ...targetSub, ...savedPatch };
        setSubmission(updatedSub);

        await runFlowAnalysis(updatedSub, topic);
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        submittingRef.current = false;
        setSubmittingFlow(false);
      }
    },
    [submission, topic, scope, runFlowAnalysis]
  );

  const isWriting = submission?.phase === 'writing' && Boolean(topic);

  const handleTimerExpire = useCallback(() => {
    if (!submission || submission.phase !== 'writing') return;
    void finalizeFlowWrite(text, freezes);
  }, [submission, finalizeFlowWrite, text, freezes]);

  const timer = usePersistentTimer({
    startedAtMs: submission?.startedAt ?? null,
    limitSeconds: submission?.timeLimitSec ?? durationSec,
    active: isWriting,
    onExpire: handleTimerExpire,
  });

  // Trigger full-viewport red edge flash + live freeze counter
  const handleIdleFreeze = useCallback(() => {
    setFreezes((prev) => prev + 1);
    setEdgeFlashActive(true);
    if (flashTimeoutRef.current !== null) {
      window.clearTimeout(flashTimeoutRef.current);
    }
    flashTimeoutRef.current = window.setTimeout(() => {
      setEdgeFlashActive(false);
    }, 850);
  }, []);

  const handleStartFlow = async () => {
    if (!topic || starting) return;
    setStarting(true);
    setAiError(null);
    try {
      const now = Date.now();
      const newSub: Omit<SubmissionDoc, 'id'> = {
        kind: 'flow',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'writing',
        prompt: {
          id: topic.id,
          category: topic.category,
          prompt: topic.prompt,
        },
        text: '',
        startedAt: now,
        submittedAt: null,
        timeLimitSec: durationSec,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        savedToLogs: false,
        flowTopicId: topic.id,
        flowFreezes: 0,
        flowAnalysis: null,
      };

      const subId = await saveSubmission(scope, newSub);
      await markFlowTopicUsed(scope, topic.id);
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'flow',
        subId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmission({ id: subId, ...newSub });
      setText('');
      setFreezes(0);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to start Flow Mode.');
    } finally {
      setStarting(false);
    }
  };

  const liveWords = useMemo(() => countWords(text), [text]);
  const liveElapsedSec = Math.max(
    0,
    (submission?.timeLimitSec ?? durationSec) - timer.remainingSec
  );
  const liveWpm = useMemo(() => {
    if (!isWriting || liveElapsedSec < 5) return 0;
    return Math.round((liveWords / (liveElapsedSec / 60)) * 10) / 10;
  }, [isWriting, liveWords, liveElapsedSec]);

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
      {/* Full-viewport Red Screen-Edge Flash on 3s Idle Freeze */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 border-[6px] border-red-500/85 shadow-[inset_0_0_64px_rgba(239,68,68,0.5)] transition-opacity duration-300 ${
          edgeFlashActive ? 'opacity-100' : 'opacity-0'
        }`}
      />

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
          Day {dayDoc.programDay} · Flow Mode · {durationMinutes} min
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
          {submission && topic && submission.phase === 'diagnosing' && (
            <button
              type="button"
              onClick={() => void runFlowAnalysis(submission, topic)}
              disabled={analyzing}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry analysis</span>
            </button>
          )}
        </div>
      )}

      {/* PHASE 1: BRIEF SCREEN */}
      {!submission && topic && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800 pb-5">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
                Flow Mode · Zero Translation Sprint
              </p>
              <h1 className="mt-1.5 text-2xl font-semibold text-slate-100">
                Write directly in English. Never look back.
              </h1>
            </div>
            <div className="font-mono text-sm tabular-nums text-slate-300">
              {durationMinutes}:00 · Non-pausable
            </div>
          </div>

          <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-5 space-y-2">
            <p className="font-mono text-xs text-slate-400">
              TODAY&apos;S TOPIC · {FLOW_CATEGORY_LABELS[topic.category]}
            </p>
            <p className="text-base leading-relaxed text-slate-100 font-medium">
              {topic.prompt}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-y border-slate-800 py-5 text-sm">
            <div>
              <p className="font-mono text-xs text-slate-500">RULE 01</p>
              <p className="mt-1 font-medium text-slate-200">No Backspace or Delete</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Editing keys, text overwrite, and paste are locked. Keep moving forward even if you mistype.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">RULE 02</p>
              <p className="mt-1 font-medium text-slate-200">3-Second Freeze Alarm</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Stopping for 3 seconds flashes the screen edge red and logs a freeze. Type the next English thought immediately.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">SPEED TARGET</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-amber-400">
                {baselineWpm} → {targetWpm} WPM
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Your Dec 13 rapid-write baseline is {baselineWpm} WPM. Day 30 target is {targetWpm} WPM.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-400">
              Timer starts the instant you press Start Flow and auto-submits at 00:00.
            </p>
            <button
              type="button"
              onClick={() => void handleStartFlow()}
              disabled={starting}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Play className="h-4 w-4 shrink-0" />
              <span>{starting ? 'Starting...' : `Start Flow (${durationMinutes} min)`}</span>
            </button>
          </div>
        </section>
      )}

      {/* PHASE 2: ACTIVE TIMED WRITING */}
      {isWriting && topic && (
        <section className="space-y-5">
          {/* Live Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 rounded-lg border border-slate-800 bg-[#111824] p-4">
            <div>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                <span>Time Left</span>
              </p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  timer.remainingSec <= 30 ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                {timer.formatted}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Words</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-100">
                {liveWords}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Pace (WPM)</p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  liveWpm >= targetWpm ? 'text-emerald-400' : 'text-slate-100'
                }`}
              >
                {liveWpm.toFixed(1)}
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Flame className="h-3.5 w-3.5 text-slate-500" />
                <span>Freezes (3s+)</span>
              </p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  freezes > 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {freezes}
              </p>
            </div>
          </div>

          {/* Topic Reminder */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-4">
            <div className="border-b border-slate-800 pb-3">
              <p className="font-mono text-xs text-slate-400">
                TOPIC · {FLOW_CATEGORY_LABELS[topic.category]}
              </p>
              <p className="mt-1 text-base font-medium text-slate-100">
                {topic.prompt}
              </p>
            </div>

            <StrictEditor
              value={text}
              onChange={setText}
              readOnly={timer.isExpired || submittingFlow}
              disableBackspace={true}
              idleWarningSec={3}
              onIdleFreeze={handleIdleFreeze}
              minRows={12}
              placeholder="Start typing in English right away — do not stop for more than 3 seconds..."
              ariaLabel="Flow Mode forward-only writing editor"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
              <span>
                {timer.isExpired
                  ? 'Time is up. Editor locked — submitting your draft.'
                  : 'Auto-submits at 00:00. Timer cannot be paused.'}
              </span>

              <div className="flex items-center gap-2">
                {timer.isExpired && !submittingFlow && (
                  <button
                    type="button"
                    onClick={() => void finalizeFlowWrite(text, freezes)}
                    className="min-h-[38px] rounded-md bg-amber-500 px-4 py-1.5 font-mono text-xs font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                  >
                    Retry Submit
                  </button>
                )}

                {scope.testMode && !timer.isExpired && (
                  <button
                    type="button"
                    disabled={submittingFlow}
                    onClick={() => void finalizeFlowWrite(text, freezes)}
                    className="min-h-[38px] rounded-md border border-red-500/50 bg-red-950/40 px-3.5 py-1.5 font-mono text-xs font-medium text-red-200 hover:bg-red-900/40 disabled:opacity-50 whitespace-nowrap"
                  >
                    Test Mode: Finish timer now
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* PHASE 3: ANALYZING */}
      {submission && submission.phase === 'diagnosing' && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-8 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Tagging your Flow Mode errors
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Your {submission.wordCount} words ({submission.wpm.toFixed(1)} WPM,{' '}
              {submission.flowFreezes ?? 0} freezes) are saved. Running 1 Gemini pass now...
            </p>
          </div>
        </section>
      )}

      {/* PHASE 4: RESULTS */}
      {submission && submission.phase === 'completed' && (
        <section className="space-y-6">
          {/* Stats Summary */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-emerald-400">
                  Flow Complete
                </p>
                <h1 className="mt-1 text-xl font-semibold text-slate-100">
                  Rapid-Write Output Logged
                </h1>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                No rewrite required · Errors queued for Error Gym
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-slate-400">Words Written</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {submission.wordCount}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Speed (WPM)</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    submission.wpm >= targetWpm
                      ? 'text-emerald-400'
                      : submission.wpm >= baselineWpm
                        ? 'text-amber-400'
                        : 'text-slate-100'
                  }`}
                >
                  {submission.wpm.toFixed(1)}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Base: {baselineWpm} · Target: {targetWpm}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Freezes (3s+)</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    (submission.flowFreezes ?? 0) === 0
                      ? 'text-emerald-400'
                      : 'text-red-400'
                  }`}
                >
                  {submission.flowFreezes ?? 0}
                </p>
              </div>
            </div>

            {submission.flowAnalysis?.note && (
              <p className="border-t border-slate-800 pt-4 text-sm text-slate-300">
                {submission.flowAnalysis.note}
              </p>
            )}

            {detectedVocabPhrases.length > 0 && (
              <p className="text-xs text-emerald-400">
                Unprompted vocab detected and credited:{' '}
                <span className="font-mono text-slate-200">
                  {detectedVocabPhrases.join(', ')}
                </span>
              </p>
            )}
          </div>

          {/* Tagged Errors List */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="text-base font-semibold text-slate-100">
                Tagged Errors Logged ({submission.flowAnalysis?.errors.length ?? 0})
              </h2>
              <span className="font-mono text-xs text-slate-400">
                source: writing · flow: true
              </span>
            </div>

            {!submission.flowAnalysis || submission.flowAnalysis.errors.length === 0 ? (
              <p className="text-sm text-slate-400">
                No major errors were tagged in this Flow write.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800">
                {submission.flowAnalysis.errors.map((err, idx) => {
                  const style = getErrorTypeStyle(err.type);
                  return (
                    <li key={idx} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className={`text-xs font-semibold ${style.textClass}`}>
                          {getErrorTypeFullLabel(err.type)}
                        </span>
                        <span className="font-mono text-xs text-slate-500">
                          {err.severity}
                          {err.l1Transfer ? ' · L1 transfer' : ''}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-red-300">
                        &ldquo;{err.original}&rdquo;
                      </p>
                      <p className="font-mono text-xs text-emerald-300">
                        → {err.corrected}
                      </p>
                      <p className="text-xs text-slate-400">{err.explanation}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Complete Action */}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={completingBlock || savingLogs}
              onClick={() => void onCompleteFlowBlock(submission.id!)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>
                {completingBlock || savingLogs
                  ? 'Completing...'
                  : 'Complete Flow Mode & Unlock Error Gym'}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
