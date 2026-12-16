import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw, Send } from 'lucide-react';
import {
  GeminiAuthError,
  GeminiConfigError,
  RateLimitError,
} from '../ai/gemini';
import { countWords, StrictEditor } from '../components/StrictEditor';
import { DiagnosisView } from '../components/main/DiagnosisView';
import { NativeComparisonView } from '../components/main/NativeComparisonView';
import { RewriteView } from '../components/main/RewriteView';
import { TaskScenarioCard } from '../components/main/TaskScenarioCard';
import {
  addErrorLogsBatch,
  attachBlockSession,
  getSubmission,
  recordVocabUse,
  saveStoryDraftAndFinal,
  saveSubmission,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type {
  DiagnosedError,
  DiagnosisResult,
  ProgramDayDoc,
  RewriteSentenceState,
  SubmissionDoc,
  TaskPromptScenario,
} from '../data/types';
import { getDayKeyDueMs, getSprintWeekForDay, MAIN_TASK_LABELS } from '../engine/day';
import {
  getFrameworkById,
  isMainTaskTypeBuilt,
  prepareMainTaskScenario,
  runDiagnosis,
  runRewriteCheck,
  TONE_LAB_VERSIONS,
} from '../engine/mainTask';
import { usePersistentTimer } from '../engine/timer';
import {
  detectUsedVocabItems,
  splitSentencesFallback,
} from '../utils/textDiff';

interface MainTaskScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (nextDayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteMainBlock: (resultRef: string | null) => Promise<void>;
  completingBlock: boolean;
}

const STEP_LABELS = ['Brief', 'Write', 'Diagnose', 'Rewrite', 'Native'] as const;

function formatAiError(err: unknown): string {
  if (
    err instanceof RateLimitError ||
    err instanceof GeminiAuthError ||
    err instanceof GeminiConfigError
  ) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Request failed. Please try again.';
}

function getDraftStorageKey(submissionId: string): string {
  return `zt_draft_${submissionId}`;
}

function buildCombinedToneLabText(texts: string[]): string {
  return TONE_LAB_VERSIONS.map(
    (v, idx) => `[${v.label} (${v.audience})]\n${(texts[idx] ?? '').trim()}`
  ).join('\n\n');
}

function buildRewriteInitialStates(
  text: string,
  diagnosis: DiagnosisResult
): RewriteSentenceState[] {
  const sentences =
    diagnosis.sentences.length > 0
      ? diagnosis.sentences
      : splitSentencesFallback(text);

  const majorSentenceIndices = new Set<number>();
  for (const err of diagnosis.errors) {
    if (err.severity === 'major') {
      const idx =
        err.sentenceIndex >= 0 && err.sentenceIndex < sentences.length
          ? err.sentenceIndex
          : Math.max(
              0,
              sentences.findIndex((s) => err.original && s.includes(err.original))
            );
      majorSentenceIndices.add(idx);
    }
  }

  return Array.from(majorSentenceIndices)
    .sort((a, b) => a - b)
    .map((sentenceIndex) => ({
      sentenceIndex,
      originalSentence: sentences[sentenceIndex] ?? text,
      attemptsUsed: 0,
      draft: '',
      fixed: false,
      revealed: false,
      lastNote: null,
      lastNewErrors: [],
    }));
}

export const MainTaskScreen: React.FC<MainTaskScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteMainBlock,
  completingBlock,
}) => {
  const mainTaskType = dayDoc.mainTaskType;
  const taskIsBuilt = isMainTaskTypeBuilt(mainTaskType);

  const sprintWeek = getSprintWeekForDay(dayDoc.programDay);
  const focusErrorIds = useMemo(() => {
    const raw = sprintWeek?.focusErrors ?? ['articles', 'calques', 'prepositions'];
    if (raw.includes('all')) {
      return ['articles', 'calques', 'prepositions'];
    }
    return raw.slice(0, 3);
  }, [sprintWeek]);

  const [initializing, setInitializing] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [scenario, setScenario] = useState<TaskPromptScenario | null>(null);
  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);

  // Writing step local state (synced to Firestore & localStorage)
  const [draftText, setDraftText] = useState('');
  const [essayTitle, setEssayTitle] = useState('');
  const [titleToast, setTitleToast] = useState<string | null>(null);
  const [toneTexts, setToneTexts] = useState<string[]>(['', '', '']);
  const [writeValidationMsg, setWriteValidationMsg] = useState<string | null>(null);
  const [startingWrite, setStartingWrite] = useState(false);

  // Diagnosis & Rewrite state
  const [diagnosing, setDiagnosing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [checkingRewrites, setCheckingRewrites] = useState(false);

  // Step 5 Save logs state
  const [savingLogs, setSavingLogs] = useState(false);
  const [savedErrorsCount, setSavedErrorsCount] = useState(0);
  const [detectedVocabPhrases, setDetectedVocabPhrases] = useState<string[]>([]);
  const [savedStoryLabel, setSavedStoryLabel] = useState<string | null>(null);

  const submittingWriteRef = useRef(false);
  const draftSaveTimeoutRef = useRef<number | null>(null);

  const loadOrCreateScenario = useCallback(async () => {
    if (!taskIsBuilt) {
      setInitializing(false);
      return;
    }

    setInitializing(true);
    setInitError(null);
    try {
      const existingRef = dayDoc.blocks.main?.resultRef;
      if (existingRef) {
        const loaded = await getSubmission(scope, existingRef);
        if (loaded) {
          const loadedScenario = loaded.prompt as TaskPromptScenario;
          setScenario(loadedScenario);
          setSubmission(loaded);

          // Restore local draft backup if user refreshed mid-typing
          let restoredText = loaded.text ?? '';
          let restoredTitle = loaded.essayTitle ?? '';
          let restoredToneTexts = loaded.toneTexts ?? ['', '', ''];
          try {
            const rawLocal = localStorage.getItem(getDraftStorageKey(existingRef));
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal) as {
                text?: string;
                essayTitle?: string;
                toneTexts?: string[];
              };
              if (loaded.phase === 'writing') {
                if (typeof parsed.text === 'string' && parsed.text.length > restoredText.length) {
                  restoredText = parsed.text;
                }
                if (typeof parsed.essayTitle === 'string' && parsed.essayTitle.length > restoredTitle.length) {
                  restoredTitle = parsed.essayTitle;
                }
                if (Array.isArray(parsed.toneTexts)) {
                  restoredToneTexts = [0, 1, 2].map((i) => {
                    const localVal = parsed.toneTexts?.[i] ?? '';
                    const remoteVal = restoredToneTexts[i] ?? '';
                    return localVal.length > remoteVal.length ? localVal : remoteVal;
                  });
                }
              }
            }
          } catch {
            // ignore local draft parse error
          }

          setDraftText(restoredText);
          setEssayTitle(restoredTitle);
          setToneTexts(restoredToneTexts);
          if (loaded.diagnosis) {
            setSavedErrorsCount(loaded.diagnosis.errors.length);
          }
          setInitializing(false);
          return;
        }
      }

      const freshScenario = await prepareMainTaskScenario(scope, mainTaskType);
      setScenario(freshScenario);
    } catch (err) {
      setInitError(formatAiError(err));
    } finally {
      setInitializing(false);
    }
  }, [scope, dayDoc.blocks.main?.resultRef, mainTaskType, taskIsBuilt]);

  useEffect(() => {
    void loadOrCreateScenario();
  }, [loadOrCreateScenario]);

  // Debounced draft sync during writing step so refresh never loses typed text
  useEffect(() => {
    if (!submission?.id || submission.phase !== 'writing') return;

    try {
      localStorage.setItem(
        getDraftStorageKey(submission.id),
        JSON.stringify({ text: draftText, essayTitle, toneTexts })
      );
    } catch {
      // ignore storage quota
    }

    if (draftSaveTimeoutRef.current !== null) {
      window.clearTimeout(draftSaveTimeoutRef.current);
    }
    draftSaveTimeoutRef.current = window.setTimeout(() => {
      if (!submission.id) return;
      void updateSubmission(scope, submission.id, {
        text: draftText,
        essayTitle,
        toneTexts,
      });
    }, 2500);

    return () => {
      if (draftSaveTimeoutRef.current !== null) {
        window.clearTimeout(draftSaveTimeoutRef.current);
      }
    };
  }, [submission?.id, submission?.phase, draftText, essayTitle, toneTexts, scope]);

  // Trigger diagnosis for a saved submission
  const executeDiagnosis = useCallback(
    async (sub: SubmissionDoc, activeScenario: TaskPromptScenario) => {
      if (!sub.id) return;
      setDiagnosing(true);
      setAiError(null);

      try {
        const result = await runDiagnosis({
          scenario: activeScenario,
          text: sub.text,
          focusErrorIds,
        });

        const rewriteStates = buildRewriteInitialStates(sub.text, result);

        const patch: Partial<SubmissionDoc> = {
          phase: 'diagnosed',
          diagnosis: result,
          nativeVersion: result.nativeVersion,
          score: result.score,
          errorsPer100Words: result.errorsPer100Words,
          wordCount: result.wordCount,
          rewriteStates,
        };

        await updateSubmission(scope, sub.id, patch);
        setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        setDiagnosing(false);
      }
    },
    [scope, focusErrorIds]
  );

  // Save final writing text to Firestore BEFORE calling Gemini
  const finalizeWritingAndDiagnose = useCallback(
    async (
      finalText: string,
      finalEssayTitle: string,
      finalToneTexts: string[],
      overrideSub?: SubmissionDoc
    ) => {
      const targetSub = overrideSub ?? submission;
      if (!targetSub?.id || !scenario || submittingWriteRef.current) return;
      submittingWriteRef.current = true;
      setWriteValidationMsg(null);
      setAiError(null);

      try {
        const now = Date.now();
        const combinedText =
          scenario.kind === 'tone_lab'
            ? buildCombinedToneLabText(finalToneTexts)
            : scenario.kind === 'essay' && finalEssayTitle.trim()
              ? `${finalEssayTitle.trim()}\n\n${finalText.trim()}`
              : finalText.trim();

        const words = countWords(combinedText);
        const elapsedMin = Math.max(0.1, (now - targetSub.startedAt) / 60000);
        const wpm = Math.round(words / elapsedMin);

        const savedPatch: Partial<SubmissionDoc> = {
          text: combinedText,
          essayTitle: finalEssayTitle.trim(),
          toneTexts: finalToneTexts,
          submittedAt: now,
          wordCount: words,
          wpm,
          phase: 'diagnosing',
        };

        // CRITICAL: Save text to Firestore BEFORE calling Gemini
        await updateSubmission(scope, targetSub.id, savedPatch);
        try {
          localStorage.removeItem(getDraftStorageKey(targetSub.id));
        } catch {
          // ignore
        }

        const updatedSub: SubmissionDoc = { ...targetSub, ...savedPatch };
        setSubmission(updatedSub);

        if (!combinedText.trim()) {
          // Handle completely empty submission gracefully without crashing Gemini
          const emptyDiag: DiagnosisResult = {
            score: 0,
            cefrEstimate: 'N/A',
            wordCount: 0,
            errorsPer100Words: 0,
            errors: [],
            sentences: [],
            frameworkCheck: {
              framework: scenario.frameworkId,
              present: [],
              missing: getFrameworkById(scenario.frameworkId).parts,
              note: 'No text was written before time expired.',
            },
            toneCheck: { fits: false, note: 'No text submitted.' },
            strengths: [],
            upgrades: [],
            nativeVersion: 'No draft was submitted before the timer expired.',
          };
          const patch: Partial<SubmissionDoc> = {
            phase: 'diagnosed',
            diagnosis: emptyDiag,
            nativeVersion: emptyDiag.nativeVersion,
            score: 0,
            errorsPer100Words: 0,
            rewriteStates: [],
          };
          await updateSubmission(scope, targetSub.id, patch);
          setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
          return;
        }

        await executeDiagnosis(updatedSub, scenario);
      } finally {
        submittingWriteRef.current = false;
      }
    },
    [submission, scenario, scope, executeDiagnosis]
  );

  // Tone lab: advance from Version 0 -> 1 -> 2, or finalize after Version 2
  const advanceToneLabStep = useCallback(
    async (isAutoExpire: boolean) => {
      if (!submission?.id || !scenario || scenario.kind !== 'tone_lab') return;
      const stepIdx = submission.toneStepIndex ?? 0;
      const currentDraft = toneTexts[stepIdx] ?? '';

      if (!isAutoExpire && !currentDraft.trim()) {
        setWriteValidationMsg('Write your version before continuing.');
        return;
      }
      setWriteValidationMsg(null);

      if (stepIdx < 2) {
        const nextStep = stepIdx + 1;
        const now = Date.now();
        const nextStartedAt = [...(submission.toneStartedAt ?? [submission.startedAt, null, null])];
        nextStartedAt[nextStep] = now;

        const patch: Partial<SubmissionDoc> = {
          toneStepIndex: nextStep,
          toneStartedAt: nextStartedAt,
          toneTexts,
        };
        await updateSubmission(scope, submission.id, patch);
        setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
      } else {
        await finalizeWritingAndDiagnose(draftText, essayTitle, toneTexts);
      }
    },
    [submission, scenario, toneTexts, draftText, essayTitle, scope, finalizeWritingAndDiagnose]
  );

  // Active writing timer (supports both normal single timer and tone_lab 5-min sequential timers)
  const isWritingPhase = submission?.phase === 'writing' && Boolean(scenario);
  const currentToneIdx = submission?.toneStepIndex ?? 0;
  const activeWriteStartedAt =
    scenario?.kind === 'tone_lab'
      ? (submission?.toneStartedAt?.[currentToneIdx] ?? submission?.startedAt ?? null)
      : (submission?.startedAt ?? null);
  const activeWriteLimitSec =
    scenario?.kind === 'tone_lab'
      ? TONE_LAB_VERSIONS[currentToneIdx].timeLimitSec
      : (submission?.timeLimitSec ?? scenario?.timeLimitSec ?? 600);

  const handleWriteTimerExpire = useCallback(() => {
    if (!submission || !scenario || submission.phase !== 'writing') return;
    if (scenario.kind === 'tone_lab') {
      void advanceToneLabStep(true);
    } else {
      void finalizeWritingAndDiagnose(draftText, essayTitle, toneTexts);
    }
  }, [
    submission,
    scenario,
    advanceToneLabStep,
    finalizeWritingAndDiagnose,
    draftText,
    essayTitle,
    toneTexts,
  ]);

  const writeTimer = usePersistentTimer({
    startedAtMs: activeWriteStartedAt,
    limitSeconds: activeWriteLimitSec,
    active: isWritingPhase,
    onExpire: handleWriteTimerExpire,
  });

  // Start Writing button on Brief screen -> creates submission doc & starts Firestore timer
  const handleStartWriting = async () => {
    if (!scenario) return;
    setStartingWrite(true);
    setAiError(null);
    try {
      const now = Date.now();
      const newSub: Omit<SubmissionDoc, 'id'> = {
        kind: scenario.kind,
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'writing',
        prompt: scenario,
        text: '',
        essayTitle: '',
        ...(scenario.kind === 'tone_lab'
          ? {
              toneStepIndex: 0,
              toneStartedAt: [now, null, null],
              toneTexts: ['', '', ''],
            }
          : {}),
        startedAt: now,
        submittedAt: null,
        timeLimitSec: scenario.timeLimitSec,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewriteStartedAt: null,
        rewriteStates: [],
        rewrite: null,
        nativeVersion: null,
        score: null,
        errorsPer100Words: null,
        savedToLogs: false,
      };

      const submissionId = await saveSubmission(scope, newSub);
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'main',
        submissionId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmission({ id: submissionId, ...newSub });
      setDraftText('');
      setEssayTitle('');
      setToneTexts(['', '', '']);
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      setStartingWrite(false);
    }
  };

  // Step 5 SAVE: idempotently persist errors, vocab uses, story/interview draft, and daily metrics
  const persistStep5Logs = useCallback(
    async (sub: SubmissionDoc, activeScenario: TaskPromptScenario) => {
      if (!sub.id || !sub.diagnosis) return;
      if (sub.savedToLogs) {
        setSavedErrorsCount(sub.diagnosis.errors.length);
        return;
      }

      setSavingLogs(true);
      try {
        const now = Date.now();
        const tomorrowMs = getDayKeyDueMs(todayKey, 1);

        // 1. Write every diagnosed error to errors/ with source "writing", status "open", nextDueAt = tomorrow
        const errorEntries = sub.diagnosis.errors.map((err) => ({
          type: err.type,
          original: err.original,
          sentence: sub.diagnosis?.sentences[err.sentenceIndex] ?? err.original,
          corrected: err.corrected,
          explanation: err.explanation,
          source: 'writing' as const,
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
        setSavedErrorsCount(errorEntries.length);

        // 2. Detect natural vocab items used (prompted = false) & record lazily
        const usedVocab = detectUsedVocabItems(sub.text, sub.diagnosis.sentences);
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

        // 3. Save story_star or interview_answer into stories/
        if (activeScenario.kind === 'story_star' && activeScenario.storyId) {
          await saveStoryDraftAndFinal(
            scope,
            activeScenario.storyId,
            {
              title: activeScenario.title,
              type: 'project',
              facts: activeScenario.storyFacts,
              star: activeScenario.storyStar,
            },
            {
              text: sub.text,
              submissionId: sub.id,
              score: sub.diagnosis.score,
            },
            sub.text
          );
          setSavedStoryLabel(`Saved to Story Bank (${activeScenario.storyId})`);
        } else if (
          activeScenario.kind === 'interview_answer' &&
          activeScenario.interviewIndex !== undefined
        ) {
          const interviewStoryId = `interview_${activeScenario.interviewIndex}`;
          await saveStoryDraftAndFinal(
            scope,
            interviewStoryId,
            {
              title: activeScenario.interviewQuestion ?? activeScenario.title,
              type: 'interview',
            },
            {
              text: sub.text,
              submissionId: sub.id,
              score: sub.diagnosis.score,
            },
            sub.text
          );
          setSavedStoryLabel(`Saved to stories/${interviewStoryId}`);
        }

        // 4. Update metrics/{dayKey}
        await upsertDailyMetric(scope, todayKey, {
          addWords: sub.diagnosis.wordCount,
          addErrors: errorEntries.length,
          mainTaskScore: sub.diagnosis.score,
          errorsPer100Words: sub.diagnosis.errorsPer100Words,
          mainTaskKind: activeScenario.kind,
          mainTaskSubmissionId: sub.id,
        });

        // 5. Mark submission savedToLogs = true to prevent duplicate writes on refresh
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

  // Move from Diagnose -> Rewrite (or straight to Native if 0 major-error sentences)
  const handleProceedFromDiagnose = async () => {
    if (!submission?.id || !scenario || !submission.diagnosis) return;
    const states =
      submission.rewriteStates && submission.rewriteStates.length > 0
        ? submission.rewriteStates
        : buildRewriteInitialStates(submission.text, submission.diagnosis);

    if (states.length === 0) {
      const patch: Partial<SubmissionDoc> = { phase: 'native', rewriteStates: [] };
      await updateSubmission(scope, submission.id, patch);
      const nextSub: SubmissionDoc = { ...submission, ...patch };
      setSubmission(nextSub);
      await persistStep5Logs(nextSub, scenario);
      return;
    }

    const now = Date.now();
    const patch: Partial<SubmissionDoc> = {
      phase: 'rewriting',
      rewriteStartedAt: submission.rewriteStartedAt ?? now,
      rewriteStates: states,
    };
    await updateSubmission(scope, submission.id, patch);
    setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  // Errors grouped by sentenceIndex for RewriteView
  const errorsBySentence = useMemo(() => {
    const map = new Map<number, DiagnosedError[]>();
    if (!submission?.diagnosis) return map;
    const sentences =
      submission.diagnosis.sentences.length > 0
        ? submission.diagnosis.sentences
        : splitSentencesFallback(submission.text);

    for (const err of submission.diagnosis.errors) {
      const idx =
        err.sentenceIndex >= 0 && err.sentenceIndex < sentences.length
          ? err.sentenceIndex
          : Math.max(
              0,
              sentences.findIndex((s) => err.original && s.includes(err.original))
            );
      const list = map.get(idx) ?? [];
      list.push(err);
      map.set(idx, list);
    }
    return map;
  }, [submission?.diagnosis, submission?.text]);

  const handleRewriteDraftChange = (sentenceIndex: number, nextDraft: string) => {
    setSubmission((prev) => {
      if (!prev?.rewriteStates) return prev;
      return {
        ...prev,
        rewriteStates: prev.rewriteStates.map((item) =>
          item.sentenceIndex === sentenceIndex ? { ...item, draft: nextDraft } : item
        ),
      };
    });
  };

  const handleCheckRewrites = async () => {
    if (!submission?.id || !submission.rewriteStates) return;
    const pending = submission.rewriteStates.filter(
      (item) => !item.fixed && !item.revealed
    );
    if (pending.length === 0) return;

    setCheckingRewrites(true);
    setAiError(null);
    try {
      const inputItems = pending.map((item) => ({
        sentenceIndex: item.sentenceIndex,
        originalSentence: item.originalSentence,
        errorsFound: (errorsBySentence.get(item.sentenceIndex) ?? []).map((e) => ({
          original: e.original,
          corrected: e.corrected,
          type: e.type,
          explanation: e.explanation,
        })),
        userRewrite: item.draft.trim(),
      }));

      const response = await runRewriteCheck(inputItems);
      const resultMap = new Map(response.results.map((r) => [r.sentenceIndex, r]));

      const updatedStates: RewriteSentenceState[] = submission.rewriteStates.map(
        (item) => {
          if (item.fixed || item.revealed) return item;
          const res = resultMap.get(item.sentenceIndex);
          if (!res) return item;

          const nextAttempts = item.attemptsUsed + 1;
          const fixed = res.fixed;
          const revealed = !fixed && nextAttempts >= 2;

          return {
            ...item,
            attemptsUsed: nextAttempts,
            fixed,
            revealed,
            lastNote: res.note,
            lastNewErrors: res.newErrors ?? [],
          };
        }
      );

      const rewriteMap: Record<number, string> = {};
      updatedStates.forEach((s) => {
        rewriteMap[s.sentenceIndex] = s.draft;
      });

      const patch: Partial<SubmissionDoc> = {
        rewriteStates: updatedStates,
        rewrite: rewriteMap,
      };

      await updateSubmission(scope, submission.id, patch);
      setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      setCheckingRewrites(false);
    }
  };

  const handleRewriteTimerExpire = useCallback(() => {
    if (!submission?.id || !submission.rewriteStates) return;
    const revealedStates = submission.rewriteStates.map((item) =>
      item.fixed ? item : { ...item, revealed: true }
    );
    const patch: Partial<SubmissionDoc> = { rewriteStates: revealedStates };
    void updateSubmission(scope, submission.id, patch);
    setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
  }, [submission?.id, submission?.rewriteStates, scope]);

  const handleContinueToNative = async () => {
    if (!submission?.id || !scenario) return;
    const patch: Partial<SubmissionDoc> = { phase: 'native' };
    await updateSubmission(scope, submission.id, patch);
    const nextSub: SubmissionDoc = { ...submission, ...patch };
    setSubmission(nextSub);
    await persistStep5Logs(nextSub, scenario);
  };

  // Auto-run Step 5 save if user refreshed directly onto 'native' before save completed
  useEffect(() => {
    if (
      submission?.phase === 'native' &&
      submission.diagnosis &&
      !submission.savedToLogs &&
      !savingLogs &&
      scenario
    ) {
      void persistStep5Logs(submission, scenario);
    }
  }, [submission, scenario, savingLogs, persistStep5Logs]);

  // ============================================================================
  // Unbuilt main task types (cx_chat, ibex_final_prep, weekly_mock, full_retest)
  // ============================================================================
  if (!taskIsBuilt) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 hover:text-slate-100 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span>Back to Today</span>
        </button>

        <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
            <span>Day {dayDoc.programDay}</span>
            <span aria-hidden="true">·</span>
            <span>Main Task</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-500">Not built yet</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-100">
            {MAIN_TASK_LABELS[mainTaskType] ?? mainTaskType}
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            This main task module is not built yet and will be added in a later phase. You can
            mark it skipped for now to continue through the rest of today&apos;s blocks.
          </p>
          <div className="pt-2">
            <button
              type="button"
              disabled={completingBlock}
              onClick={() => void onCompleteMainBlock(null)}
              className="min-h-[44px] rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
            >
              {completingBlock ? 'Saving...' : 'Mark done & continue'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Determine current step index for quiet progress bar
  const currentStepIdx = !submission
    ? 0
    : submission.phase === 'writing'
      ? 1
      : submission.phase === 'diagnosing' || submission.phase === 'diagnosed'
        ? 2
        : submission.phase === 'rewriting'
          ? 3
          : 4;

  const framework = scenario ? getFrameworkById(scenario.frameworkId) : null;

  return (
    <div className="space-y-6">
      {/* Top Back + Step Progression Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span>Back to Today</span>
        </button>

        <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs">
          {STEP_LABELS.map((label, idx) => (
            <li
              key={label}
              className={`flex items-center gap-1.5 ${
                idx === currentStepIdx
                  ? 'font-semibold text-amber-400'
                  : idx < currentStepIdx
                    ? 'text-emerald-400'
                    : 'text-slate-600'
              }`}
            >
              <span>{idx + 1}.</span>
              <span>{label}</span>
              {idx < STEP_LABELS.length - 1 && (
                <span aria-hidden="true" className="ml-1.5 text-slate-700">/</span>
              )}
            </li>
          ))}
        </ol>
      </div>

      {/* Loading Scenario */}
      {initializing && (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-8 space-y-3">
          <p className="font-mono text-xs text-amber-400">PREPARING MAIN TASK</p>
          <p className="text-sm text-slate-300">
            Loading {MAIN_TASK_LABELS[mainTaskType] ?? mainTaskType} scenario...
          </p>
        </div>
      )}

      {/* Scenario Init Error */}
      {!initializing && initError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 p-6 space-y-4"
        >
          <p className="text-sm text-red-300">{initError}</p>
          <button
            type="button"
            onClick={() => void loadOrCreateScenario()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-red-400/40 bg-red-500/15 px-4 py-2 text-xs font-semibold text-red-100 hover:bg-red-500/25"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry scenario generation</span>
          </button>
        </div>
      )}

      {/* STEP 0: BRIEF (timer has NOT started yet) */}
      {!initializing && !initError && scenario && !submission && framework && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-7 space-y-6">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
              <span>Day {dayDoc.programDay}</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400">
                {MAIN_TASK_LABELS[scenario.kind]}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {scenario.kind === 'tone_lab'
                  ? '5 min × 3 versions'
                  : `${Math.round(scenario.timeLimitSec / 60)} min`}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {scenario.targetWordsMin}–{scenario.targetWordsMax} words
                {scenario.kind === 'tone_lab' ? ' each' : ''}
              </span>
            </div>

            <TaskScenarioCard scenario={scenario} />

            {aiError && (
              <p role="alert" className="text-sm text-red-400">
                {aiError}
              </p>
            )}

            <div className="border-t border-slate-800 pt-5 flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs text-slate-400">
                The timer starts the moment you press Start writing. Paste is disabled and auto-submit runs at 00:00.
              </p>
              <button
                type="button"
                disabled={startingWrite}
                onClick={() => void handleStartWriting()}
                className="min-h-[48px] rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
              >
                {startingWrite ? 'Starting...' : 'Start writing'}
              </button>
            </div>
          </section>

          {/* Right Brief Reference: Framework + Week Focus Errors */}
          <aside className="lg:col-span-5 space-y-5">
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
              <p className="font-mono text-xs text-amber-400">FRAMEWORK TO USE</p>
              <h3 className="text-base font-semibold text-slate-100">
                {framework.name}
                {scenario.kind === 'interview_answer' ? ' (or STAR)' : ''}
              </h3>
              <p className="text-xs text-slate-400">Use for: {framework.useFor}</p>
              <ol className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-sm text-slate-200">
                {framework.parts.map((part, idx) => (
                  <li key={part} className="flex items-baseline gap-2.5">
                    <span className="font-mono text-xs text-amber-400 tabular-nums">
                      0{idx + 1}
                    </span>
                    <span>{part}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
              <p className="font-mono text-xs text-red-400">
                WATCH FOR THESE 3 ERRORS THIS WEEK
              </p>
              <ul className="space-y-3">
                {focusErrorIds.map((errId) => {
                  const def = seed.errorTypes.find((e) => e.id === errId);
                  if (!def) return null;
                  return (
                    <li
                      key={errId}
                      className="border-t border-slate-800/80 pt-3 first:border-0 first:pt-0"
                    >
                      <p className="text-sm font-medium text-slate-100">{def.label}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                        {def.description}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>
        </div>
      )}

      {/* STEP 1: WRITE */}
      {!initializing && scenario && submission?.phase === 'writing' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left: Prompt Reference */}
          <aside className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#111824] p-5 sm:p-6 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
              <span className="font-mono text-xs text-amber-400">
                {MAIN_TASK_LABELS[scenario.kind]}
              </span>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                Target: {scenario.targetWordsMin}–{scenario.targetWordsMax}w
              </span>
            </div>
            <TaskScenarioCard scenario={scenario} />
          </aside>

          {/* Right: Live Timer + StrictEditor */}
          <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111824] p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs text-slate-400">
                  {scenario.kind === 'tone_lab'
                    ? `${TONE_LAB_VERSIONS[currentToneIdx].label} · ${TONE_LAB_VERSIONS[currentToneIdx].audience}`
                    : 'TIMED PRODUCTION · NO PAUSE'}
                </p>
                {scenario.kind === 'tone_lab' && (
                  <p className="mt-1 text-xs text-slate-400">
                    Version {currentToneIdx + 1} of 3 — sequential 5-minute timers
                  </p>
                )}
              </div>

              <div className="text-right">
                <p className="text-[11px] text-slate-500">Time remaining</p>
                <p
                  className={`font-mono text-3xl sm:text-4xl font-bold tabular-nums ${
                    writeTimer.isExpired || writeTimer.isLowTime
                      ? 'text-red-400'
                      : 'text-amber-400'
                  }`}
                >
                  {writeTimer.formatted}
                </p>
              </div>
            </div>

            {/* Essay Title Input (required for essays, paste disabled) */}
            {scenario.kind === 'essay' && (
              <div>
                <label
                  htmlFor="essay-title-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  Essay Title (required)
                </label>
                <input
                  id="essay-title-input"
                  type="text"
                  value={essayTitle}
                  readOnly={writeTimer.isExpired}
                  onChange={(e) => setEssayTitle(e.target.value)}
                  onPaste={(e) => {
                    e.preventDefault();
                    setTitleToast('Paste is disabled. Write it yourself.');
                    window.setTimeout(() => setTitleToast(null), 2400);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setTitleToast('Paste is disabled. Write it yourself.');
                    window.setTimeout(() => setTitleToast(null), 2400);
                  }}
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  placeholder="Write a clear, direct title for your argument..."
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-slate-800 bg-[#0D131F] px-3.5 py-2 text-sm font-medium text-slate-100 placeholder:text-slate-600 focus:border-amber-500/70 focus:outline-none"
                />
                {titleToast && (
                  <p className="mt-1 text-xs text-red-400">{titleToast}</p>
                )}
              </div>
            )}

            {/* Tone Lab vs Standard StrictEditor */}
            {scenario.kind === 'tone_lab' ? (
              <StrictEditor
                ariaLabel={TONE_LAB_VERSIONS[currentToneIdx].label}
                value={toneTexts[currentToneIdx] ?? ''}
                onChange={(val) => {
                  setToneTexts((prev) => {
                    const next = [...prev];
                    next[currentToneIdx] = val;
                    return next;
                  });
                }}
                readOnly={writeTimer.isExpired}
                minRows={8}
                placeholder={`Rewrite the base message for: ${TONE_LAB_VERSIONS[currentToneIdx].audience}...`}
              />
            ) : (
              <StrictEditor
                ariaLabel="Main task writing editor"
                value={draftText}
                onChange={setDraftText}
                readOnly={writeTimer.isExpired}
                minRows={12}
                placeholder="Write directly in American English without translating..."
              />
            )}

            {writeValidationMsg && (
              <p role="alert" className="text-xs text-red-400">
                {writeValidationMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
              <span className="font-mono text-xs text-slate-500">
                Draft auto-saved · Paste blocked
              </span>

              {scenario.kind === 'tone_lab' ? (
                <button
                  type="button"
                  disabled={writeTimer.isExpired || diagnosing}
                  onClick={() => void advanceToneLabStep(false)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  <span>
                    {currentToneIdx < 2
                      ? `Submit & Start Version ${currentToneIdx + 2}`
                      : 'Submit All 3 & Diagnose'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={writeTimer.isExpired || diagnosing}
                  onClick={() => {
                    if (!draftText.trim()) {
                      setWriteValidationMsg('Write your response before submitting.');
                      return;
                    }
                    if (scenario.kind === 'essay' && !essayTitle.trim()) {
                      setWriteValidationMsg('Add a title to your essay before submitting.');
                      return;
                    }
                    void finalizeWritingAndDiagnose(draftText, essayTitle, toneTexts);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  <span>Submit &amp; Diagnose</span>
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {/* STEP 2A: DIAGNOSING / RETRY STATE (text is ALREADY safely stored in Firestore) */}
      {!initializing && scenario && submission?.phase === 'diagnosing' && (
        <div className="mx-auto max-w-2xl rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-5">
          <div className="space-y-1">
            <p className="font-mono text-xs text-amber-400">STEP 2 · DIAGNOSIS</p>
            <h2 className="text-xl font-semibold text-slate-100">
              {diagnosing
                ? 'Analyzing your draft...'
                : 'Your writing is saved safely in Firestore'}
            </h2>
            <p className="text-xs text-slate-400">
              {diagnosing
                ? 'Checking articles, Urdu calques, prepositions, tense/aspect, framework coverage, and tone.'
                : 'Diagnosis did not finish yet, but your full submission is stored. Retry when ready.'}
            </p>
          </div>

          {aiError && (
            <div
              role="alert"
              className="rounded-md border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
            >
              {aiError}
            </div>
          )}

          <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 max-h-48 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
            {submission.text}
          </div>

          {!diagnosing && (
            <button
              type="button"
              onClick={() => void executeDiagnosis(submission, scenario)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4 shrink-0" />
              <span>Run Diagnosis</span>
            </button>
          )}
        </div>
      )}

      {/* STEP 2B: DIAGNOSED */}
      {!initializing &&
        scenario &&
        submission?.phase === 'diagnosed' &&
        submission.diagnosis && (
          <DiagnosisView
            text={submission.text}
            wpm={submission.wpm}
            diagnosis={submission.diagnosis}
            majorSentenceCount={
              (submission.rewriteStates ?? buildRewriteInitialStates(submission.text, submission.diagnosis)).length
            }
            onProceedToRewrite={() => void handleProceedFromDiagnose()}
          />
        )}

      {/* STEP 3: REWRITE (10-min persistent timer) */}
      {!initializing &&
        scenario &&
        submission?.phase === 'rewriting' &&
        submission.diagnosis &&
        submission.rewriteStates && (
          <RewriteView
            rewriteStartedAt={submission.rewriteStartedAt ?? Date.now()}
            items={submission.rewriteStates}
            errorsBySentence={errorsBySentence}
            checking={checkingRewrites}
            errorMessage={aiError}
            onDraftChange={handleRewriteDraftChange}
            onCheckRewrites={handleCheckRewrites}
            onTimerExpire={handleRewriteTimerExpire}
            onContinueToNative={() => void handleContinueToNative()}
          />
        )}

      {/* STEP 4 & 5: NATIVE COMPARISON + SAVE */}
      {!initializing &&
        scenario &&
        (submission?.phase === 'native' || submission?.phase === 'completed') &&
        submission.diagnosis && (
          <NativeComparisonView
            originalText={submission.text}
            diagnosis={submission.diagnosis}
            savingLogs={savingLogs}
            savedErrorsCount={savedErrorsCount}
            detectedVocabPhrases={detectedVocabPhrases}
            savedStoryLabel={savedStoryLabel}
            completingBlock={completingBlock}
            onFinishMainBlock={async () => {
              if (submission.id) {
                await updateSubmission(scope, submission.id, { phase: 'completed' });
              }
              await onCompleteMainBlock(submission.id ?? null);
            }}
          />
        )}
    </div>
  );
};
