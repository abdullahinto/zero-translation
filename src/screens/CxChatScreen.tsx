import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Eye,
  Loader2,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { GeminiConfigError, RateLimitError } from '../ai/gemini';
import { countWords, StrictEditor } from '../components/StrictEditor';
import {
  addErrorLogsBatch,
  attachBlockSession,
  getDeterministicSubmissionId,
  getSubmission,
  recordVocabUse,
  saveSubmission,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import type {
  CxChatEvaluation,
  CxChatRewriteItem,
  CxChatScenario,
  CxChatSessionState,
  CxChatTurn,
  ProgramDayDoc,
  SubmissionDoc,
} from '../data/types';
import {
  buildCxRewriteItems,
  checkCxWeakestRewrites,
  computeCxObjectiveMetrics,
  CX_LOOKUP_PENALTY_SEC,
  CX_TOTAL_TURNS,
  evaluateCxChat,
  generateCxCustomerReply,
  generateCxScenario,
  getCxReplyLimitSec,
  getEffectiveTurnLimitSec,
  getLocalTimeoutFollowUp,
} from '../engine/cxChat';
import { getDayKeyDueMs } from '../engine/day';
import { getFrameworkById } from '../engine/mainTask';
import { formatTimerMMSS, usePersistentTimer } from '../engine/timer';
import {
  detectUsedVocabItems,
  getErrorTypeFullLabel,
  getErrorTypeStyle,
  splitSentencesFallback,
} from '../utils/textDiff';

interface CxChatScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (nextDayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteMainBlock: (resultRef: string | null) => Promise<void>;
  completingBlock: boolean;
}

const CX_SCORE_LABELS: { key: keyof CxChatEvaluation['scores']; label: string }[] = [
  { key: 'empathy', label: 'Empathy' },
  { key: 'ownership', label: 'Ownership' },
  { key: 'clarity', label: 'Clarity' },
  { key: 'accuracy', label: 'Accuracy (Grammar)' },
  { key: 'resolution', label: 'Resolution' },
  { key: 'tone', label: 'American CX Tone' },
];

function formatAiError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return 'Gemini rate limit hit (429). Your chat transcript is saved — wait a moment and retry.';
  }
  if (err instanceof GeminiConfigError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Unable to reach Gemini.';
}

export const CxChatScreen: React.FC<CxChatScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteMainBlock,
  completingBlock,
}) => {
  const baseReplyLimitSec = getCxReplyLimitSec(dayDoc.programDay);
  const cxFramework = useMemo(() => getFrameworkById('CX'), []);

  const [initializing, setInitializing] = useState(true);
  const [scenario, setScenario] = useState<CxChatScenario | null>(null);
  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);
  const [chatState, setChatState] = useState<CxChatSessionState | null>(null);

  const [replyDraft, setReplyDraft] = useState('');
  const [startingChat, setStartingChat] = useState(false);
  const [customerTyping, setCustomerTyping] = useState(false);
  const [timeoutLocked, setTimeoutLocked] = useState(false);
  const [lookupNotice, setLookupNotice] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [checkingRewrites, setCheckingRewrites] = useState(false);
  const [savingLogs, setSavingLogs] = useState(false);
  const [detectedVocabPhrases, setDetectedVocabPhrases] = useState<string[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);

  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const turnActionLockRef = useRef(false);
  const autoRecoverTurnRef = useRef<number | null>(null);
  const autoRecoverEvalRef = useRef(false);

  // Scroll chat log to latest bubble
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatState?.turns.length, chatState?.currentCustomerMessage, customerTyping]);

  // Boot or resume CX Chat session (persists pre-start scenario to prevent prompt rerolling)
  const loadOrCreateScenario = useCallback(async () => {
    setInitializing(true);
    setAiError(null);
    try {
      const deterministicRef = getDeterministicSubmissionId(
        dayDoc.attempt,
        dayDoc.programDay,
        todayKey,
        'cx_chat'
      );
      const lookupRef = dayDoc.blocks.main?.resultRef ?? deterministicRef;
      const existing = await getSubmission(scope, lookupRef);

      if (existing && existing.kind === 'cx_chat') {
        if (existing.phase === 'prompt') {
          setScenario(existing.prompt as CxChatScenario);
          setSubmission(null);
          setChatState(null);
          setInitializing(false);
          return;
        }
        if (existing.cxChatState) {
          setSubmission(existing);
          setChatState(existing.cxChatState);
          setScenario(existing.cxChatState.scenario);
          setInitializing(false);
          return;
        }
      }

      const freshScenario = await generateCxScenario(scope);
      const promptDraft: Omit<SubmissionDoc, 'id'> = {
        kind: 'cx_chat',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'prompt',
        prompt: freshScenario,
        text: '',
        startedAt: 0,
        submittedAt: null,
        timeLimitSec: baseReplyLimitSec * CX_TOTAL_TURNS,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        savedToLogs: false,
        cxChatState: null,
      };
      await saveSubmission(scope, promptDraft);
      setScenario(freshScenario);
      setSubmission(null);
      setChatState(null);
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      setInitializing(false);
    }
  }, [
    scope,
    dayDoc.attempt,
    dayDoc.programDay,
    dayDoc.blocks.main?.resultRef,
    todayKey,
    baseReplyLimitSec,
  ]);

  useEffect(() => {
    void loadOrCreateScenario();
  }, [loadOrCreateScenario]);

  const persistChatState = useCallback(
    async (
      subId: string,
      nextState: CxChatSessionState,
      extraPatch: Partial<SubmissionDoc> = {}
    ) => {
      const patch: Partial<SubmissionDoc> = {
        cxChatState: nextState,
        ...extraPatch,
      };
      await updateSubmission(scope, subId, patch);
      setChatState(nextState);
      setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
    },
    [scope]
  );

  // Idempotently save errors (source "writing", context "cx_chat"), unprompted vocab, and metrics
  const persistFinalLogs = useCallback(
    async (sub: SubmissionDoc, state: CxChatSessionState) => {
      if (!sub.id || !state.evaluation) return;
      if (sub.savedToLogs) return;

      setSavingLogs(true);
      try {
        const now = Date.now();
        const tomorrowMs = getDayKeyDueMs(todayKey, 1);
        const evalData = state.evaluation;

        const errorEntries = evalData.errors.map((err) => {
          const turn = state.turns[err.turnIndex];
          return {
            type: err.type,
            original: err.original,
            sentence: turn?.agentReply?.trim() || err.original,
            corrected: err.corrected,
            explanation: err.explanation,
            source: 'writing' as const,
            context: 'cx_chat',
            submissionId: sub.id!,
            programDay: sub.programDay,
            attempt: sub.attempt,
            dayKey: todayKey,
            createdAt: now,
            status: 'open' as const,
            correctDays: [],
            lastDrilledAt: null,
            nextDueAt: tomorrowMs,
          };
        });

        await addErrorLogsBatch(scope, errorEntries);

        // Detect unprompted vocab (especially CX phrases!) across all agent replies
        const allAgentText = state.turns
          .filter((t) => !t.timedOut && t.agentReply.trim())
          .map((t) => t.agentReply.trim())
          .join('\n');

        const cxGuardErrors = evalData.errors.map((err) => ({
          type: err.type,
          original: err.original,
          sentence: state.turns[err.turnIndex]?.agentReply?.trim() || '',
        }));
        const usedVocab = detectUsedVocabItems(
          allAgentText,
          splitSentencesFallback(allAgentText),
          cxGuardErrors
        );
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

        const objective = computeCxObjectiveMetrics(state.turns);
        const errPer100 =
          objective.totalWords > 0
            ? Math.round((evalData.errors.length / objective.totalWords) * 1000) / 10
            : 0;

        await upsertDailyMetric(scope, todayKey, {
          addWords: objective.totalWords,
          addErrors: errorEntries.length,
          mainTaskScore: evalData.overall,
          errorsPer100Words: errPer100,
          mainTaskKind: 'cx_chat',
          mainTaskSubmissionId: sub.id,
        });

        const patch: Partial<SubmissionDoc> = {
          savedToLogs: true,
          detectedVocabIds: usedVocab.map((u) => u.vocabId),
          score: evalData.overall,
          errorsPer100Words: errPer100,
        };
        await updateSubmission(scope, sub.id, patch);
        setSubmission((prev) => (prev ? { ...prev, ...patch } : prev));
      } finally {
        setSavingLogs(false);
      }
    },
    [scope, todayKey]
  );

  // Run ONE CX_EVALUATE Gemini call on the completed 8-turn chat
  const runEvaluation = useCallback(
    async (subId: string, stateToEval: CxChatSessionState) => {
      setEvaluating(true);
      setAiError(null);
      try {
        const evalResult = await evaluateCxChat(stateToEval.scenario, stateToEval.turns);
        const rewriteItems = buildCxRewriteItems(stateToEval.turns, evalResult);
        const objective = computeCxObjectiveMetrics(stateToEval.turns);

        const nextState: CxChatSessionState = {
          ...stateToEval,
          phase: 'evaluated',
          evaluation: evalResult,
          rewriteItems,
        };

        await persistChatState(subId, nextState, {
          phase: 'diagnosed',
          submittedAt: Date.now(),
          wordCount: objective.totalWords,
          wpm: objective.wpm,
          score: evalResult.overall,
        });
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        setEvaluating(false);
      }
    },
    [persistChatState]
  );

  // Start Live Chat from Brief screen
  const handleStartChat = async () => {
    if (!scenario || startingChat) return;
    setStartingChat(true);
    setAiError(null);
    try {
      const now = Date.now();
      const initialState: CxChatSessionState = {
        phase: 'chatting',
        scenario,
        turns: [],
        currentTurnNumber: 1,
        currentCustomerMessage: scenario.openingMessage,
        currentCustomerMood: scenario.mood,
        currentTurnStartedAt: now,
        currentTurnPenaltySec: 0,
        lookupRevealed: false,
        rollingSummary: `${scenario.customerFirstName} from ${scenario.usState} contacted ${scenario.companyName} (${scenario.companyType}) about a ${scenario.issue}, feeling ${scenario.mood}.`,
        timeoutsCount: 0,
        askedForSupervisor: false,
        evaluation: null,
        rewriteItems: [],
      };

      const newSub: Omit<SubmissionDoc, 'id'> = {
        kind: 'cx_chat',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        phase: 'writing',
        prompt: {
          title: scenario.title,
          companyName: scenario.companyName,
          companyType: scenario.companyType,
          issue: scenario.issue,
          mood: scenario.mood,
        },
        text: '',
        startedAt: now,
        submittedAt: null,
        timeLimitSec: baseReplyLimitSec * CX_TOTAL_TURNS,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        savedToLogs: false,
        cxChatState: initialState,
      };

      const subId = await saveSubmission(scope, newSub);
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'main',
        subId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmission({ id: subId, ...newSub });
      setChatState(initialState);
      setReplyDraft('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to start CX Chat.');
    } finally {
      setStartingChat(false);
    }
  };

  // True when the agent already sent Turn N, persisted midState, and we are waiting on CX_CUSTOMER for Turn N+1
  const awaitingCustomerReply = Boolean(
    chatState &&
      chatState.phase === 'chatting' &&
      chatState.turns.length === chatState.currentTurnNumber &&
      chatState.currentTurnNumber < CX_TOTAL_TURNS &&
      chatState.currentTurnStartedAt === null
  );

  // Reusable CX_CUSTOMER request so failed or interrupted mid-chat turns can be cleanly retried without duplicating Turn N
  const requestNextCustomerTurn = useCallback(
    async (
      subId: string,
      midState: CxChatSessionState,
      alreadyLocked: boolean = false
    ) => {
      if (!alreadyLocked) {
        if (turnActionLockRef.current) return;
        turnActionLockRef.current = true;
      }
      setAiError(null);
      setCustomerTyping(true);

      try {
        const nextTurnNumber = midState.currentTurnNumber + 1;
        const customerResp = await generateCxCustomerReply({
          scenario: midState.scenario,
          rollingSummary: midState.rollingSummary,
          recentTurns: midState.turns,
          nextTurnNumber,
          timeoutsSoFar: midState.timeoutsCount,
          currentMood: midState.currentCustomerMood,
        });

        const nextState: CxChatSessionState = {
          ...midState,
          currentTurnNumber: nextTurnNumber,
          currentCustomerMessage: customerResp.message,
          currentCustomerMood: customerResp.moodNow,
          currentTurnStartedAt: Date.now(),
          currentTurnPenaltySec: 0,
          rollingSummary: customerResp.updatedSummary,
          askedForSupervisor:
            midState.askedForSupervisor || customerResp.askedForSupervisor,
        };
        await persistChatState(subId, nextState);
      } catch (err) {
        setAiError(formatAiError(err));
      } finally {
        setCustomerTyping(false);
        turnActionLockRef.current = false;
      }
    },
    [persistChatState]
  );

  // Send Agent Reply for current turn
  const handleSendReply = useCallback(async () => {
    if (
      !submission?.id ||
      !chatState ||
      chatState.phase !== 'chatting' ||
      customerTyping ||
      timeoutLocked ||
      awaitingCustomerReply ||
      turnActionLockRef.current
    ) {
      return;
    }

    const trimmed = replyDraft.trim();
    if (!trimmed) return;

    turnActionLockRef.current = true;
    setAiError(null);
    let handedOffLock = false;

    try {
      const now = Date.now();
      const effectiveLimit = getEffectiveTurnLimitSec(
        baseReplyLimitSec,
        chatState.currentTurnPenaltySec
      );
      const elapsedSec = chatState.currentTurnStartedAt
        ? Math.min(
            effectiveLimit,
            Math.max(1, Math.round((now - chatState.currentTurnStartedAt) / 1000))
          )
        : 1;

      const completedTurn: CxChatTurn = {
        turnNumber: chatState.currentTurnNumber,
        customerMessage: chatState.currentCustomerMessage,
        customerMoodNow: chatState.currentCustomerMood,
        agentReply: trimmed,
        timedOut: false,
        replySeconds: elapsedSec,
        lookupUsedOnTurn: chatState.currentTurnPenaltySec > 0,
        wordCount: countWords(trimmed),
      };

      const nextTurns = [...chatState.turns, completedTurn];
      setReplyDraft('');

      // If this was Turn 8, save full transcript to Firestore FIRST, then run CX_EVALUATE
      if (chatState.currentTurnNumber >= CX_TOTAL_TURNS) {
        const preEvalState: CxChatSessionState = {
          ...chatState,
          phase: 'evaluating',
          turns: nextTurns,
          currentTurnStartedAt: null,
        };
        const transcriptText = nextTurns
          .map(
            (t) =>
              `[Turn ${t.turnNumber}]\nCustomer: ${t.customerMessage}\nAgent: ${
                t.timedOut ? '[TIMED OUT]' : t.agentReply
              }`
          )
          .join('\n\n');

        await persistChatState(submission.id, preEvalState, {
          text: transcriptText,
          phase: 'diagnosing',
        });
        await runEvaluation(submission.id, preEvalState);
        return;
      }

      // Otherwise save midState first, then request next customer turn via CX_CUSTOMER
      const midState: CxChatSessionState = {
        ...chatState,
        turns: nextTurns,
        currentTurnStartedAt: null,
      };
      await persistChatState(submission.id, midState);
      handedOffLock = true;
      await requestNextCustomerTurn(submission.id, midState, true);
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      if (!handedOffLock) {
        setCustomerTyping(false);
        turnActionLockRef.current = false;
      }
    }
  }, [
    submission?.id,
    chatState,
    customerTyping,
    timeoutLocked,
    awaitingCustomerReply,
    replyDraft,
    baseReplyLimitSec,
    persistChatState,
    runEvaluation,
    requestNextCustomerTurn,
  ]);

  // Handle Per-Turn Timer Expiry: lock box -> record timeout -> impatient follow-up (or evaluate on turn 8)
  const handleTurnTimeout = useCallback(async () => {
    if (
      !submission?.id ||
      !chatState ||
      chatState.phase !== 'chatting' ||
      customerTyping ||
      awaitingCustomerReply ||
      turnActionLockRef.current
    ) {
      return;
    }

    turnActionLockRef.current = true;
    setTimeoutLocked(true);
    setReplyDraft('');

    try {
      const effectiveLimit = getEffectiveTurnLimitSec(
        baseReplyLimitSec,
        chatState.currentTurnPenaltySec
      );
      const completedTurn: CxChatTurn = {
        turnNumber: chatState.currentTurnNumber,
        customerMessage: chatState.currentCustomerMessage,
        customerMoodNow: chatState.currentCustomerMood,
        agentReply: '',
        timedOut: true,
        replySeconds: effectiveLimit,
        lookupUsedOnTurn: chatState.currentTurnPenaltySec > 0,
        wordCount: 0,
      };

      const nextTurns = [...chatState.turns, completedTurn];
      const nextTimeouts = chatState.timeoutsCount + 1;

      if (chatState.currentTurnNumber >= CX_TOTAL_TURNS) {
        const preEvalState: CxChatSessionState = {
          ...chatState,
          phase: 'evaluating',
          turns: nextTurns,
          timeoutsCount: nextTimeouts,
          currentTurnStartedAt: null,
        };
        await persistChatState(submission.id, preEvalState, { phase: 'diagnosing' });
        setTimeoutLocked(false);
        await runEvaluation(submission.id, preEvalState);
        return;
      }

      // Show customer typing indicator briefly, then deliver impatient follow-up (0 AI calls)
      setCustomerTyping(true);
      await new Promise((r) => window.setTimeout(r, 1000));

      const followUp = getLocalTimeoutFollowUp(nextTimeouts);
      const nextTurnNumber = chatState.currentTurnNumber + 1;
      const nextState: CxChatSessionState = {
        ...chatState,
        turns: nextTurns,
        timeoutsCount: nextTimeouts,
        currentTurnNumber: nextTurnNumber,
        currentCustomerMessage: followUp.message,
        currentCustomerMood: followUp.moodNow,
        currentTurnStartedAt: Date.now(),
        currentTurnPenaltySec: 0,
        rollingSummary: `${chatState.rollingSummary} Agent timed out on turn ${chatState.currentTurnNumber}; customer sent impatient follow-up.`.slice(
          -450
        ),
        askedForSupervisor:
          chatState.askedForSupervisor || followUp.askedForSupervisor,
      };

      await persistChatState(submission.id, nextState);
    } finally {
      setCustomerTyping(false);
      setTimeoutLocked(false);
      turnActionLockRef.current = false;
    }
  }, [
    submission?.id,
    chatState,
    customerTyping,
    awaitingCustomerReply,
    baseReplyLimitSec,
    persistChatState,
    runEvaluation,
  ]);

  const effectiveTurnLimitSec = getEffectiveTurnLimitSec(
    baseReplyLimitSec,
    chatState?.currentTurnPenaltySec ?? 0
  );

  const isChatTimerActive = Boolean(
    chatState &&
      chatState.phase === 'chatting' &&
      chatState.currentTurnStartedAt !== null &&
      !customerTyping &&
      !timeoutLocked &&
      !awaitingCustomerReply
  );

  const turnTimer = usePersistentTimer({
    startedAtMs: chatState?.currentTurnStartedAt ?? null,
    limitSeconds: effectiveTurnLimitSec,
    active: isChatTimerActive,
    onExpire: () => {
      void handleTurnTimeout();
    },
  });

  // Auto-resume interrupted CX_CUSTOMER turn, pending CX_EVALUATE, or pending native log save
  useEffect(() => {
    if (
      submission?.id &&
      chatState &&
      awaitingCustomerReply &&
      !customerTyping &&
      !aiError &&
      !turnActionLockRef.current &&
      autoRecoverTurnRef.current !== chatState.turns.length
    ) {
      autoRecoverTurnRef.current = chatState.turns.length;
      void requestNextCustomerTurn(submission.id, chatState);
    }
  }, [
    submission?.id,
    chatState,
    awaitingCustomerReply,
    customerTyping,
    aiError,
    requestNextCustomerTurn,
  ]);

  useEffect(() => {
    if (
      submission?.id &&
      chatState?.phase === 'evaluating' &&
      !chatState.evaluation &&
      !evaluating &&
      !aiError &&
      !autoRecoverEvalRef.current
    ) {
      autoRecoverEvalRef.current = true;
      void runEvaluation(submission.id, chatState);
    }
  }, [submission?.id, chatState, evaluating, aiError, runEvaluation]);

  useEffect(() => {
    if (
      submission?.id &&
      chatState?.phase === 'native' &&
      chatState.evaluation &&
      !submission.savedToLogs &&
      !savingLogs
    ) {
      void persistFinalLogs(submission, chatState);
    }
  }, [submission, chatState, savingLogs, persistFinalLogs]);

  // "Look up" button: reveals hidden CRM facts and deducts 10 seconds from current reply timer
  const handleLookupFacts = async () => {
    if (
      !submission?.id ||
      !chatState ||
      chatState.phase !== 'chatting' ||
      customerTyping ||
      timeoutLocked ||
      awaitingCustomerReply ||
      turnTimer.isExpired
    ) {
      return;
    }
    if (chatState.lookupRevealed) return;

    const nextPenalty = chatState.currentTurnPenaltySec + CX_LOOKUP_PENALTY_SEC;
    const nextState: CxChatSessionState = {
      ...chatState,
      lookupRevealed: true,
      currentTurnPenaltySec: nextPenalty,
    };

    setLookupNotice(true);
    window.setTimeout(() => setLookupNotice(false), 2500);
    await persistChatState(submission.id, nextState);
  };

  // Move from Evaluation -> Rewrite 2 Weakest Replies
  const handleStartRewritePhase = async () => {
    if (!submission?.id || !chatState) return;
    const nextState: CxChatSessionState = {
      ...chatState,
      phase: 'rewriting',
    };
    await persistChatState(submission.id, nextState, { phase: 'rewriting' });
  };

  // Update rewrite draft
  const handleRewriteDraftChange = (turnIndex: number, value: string) => {
    setChatState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rewriteItems: prev.rewriteItems.map((item) =>
          item.turnIndex === turnIndex ? { ...item, draft: value } : item
        ),
      };
    });
  };

  // Check both weakest reply rewrites in ONE REWRITE_CHECK call
  const handleCheckRewrites = async () => {
    if (!submission?.id || !chatState || !chatState.evaluation || checkingRewrites) return;
    const unchecked = chatState.rewriteItems.filter((item) => !item.fixed && !item.revealed);
    if (unchecked.length === 0) {
      await handleProceedToNative();
      return;
    }

    const empty = unchecked.some((item) => !item.draft.trim());
    if (empty) {
      setAiError('Write a rewrite for both weak replies before checking.');
      return;
    }

    setCheckingRewrites(true);
    setAiError(null);
    try {
      // Save drafts to Firestore before calling Gemini
      await persistChatState(submission.id, chatState);

      const checkResp = await checkCxWeakestRewrites(
        unchecked,
        chatState.evaluation.errors
      );
      const byIndex = new Map(checkResp.results.map((r) => [r.sentenceIndex, r]));

      const updatedItems: CxChatRewriteItem[] = chatState.rewriteItems.map((item) => {
        const res = byIndex.get(item.turnIndex);
        if (!res) return item;
        const nextAttempts = item.attemptsUsed + 1;
        return {
          ...item,
          attemptsUsed: nextAttempts,
          fixed: res.fixed,
          // Strictly keep total session Gemini calls <= 11 by revealing native version after check
          revealed: true,
          lastNote: res.note,
        };
      });

      const nextState: CxChatSessionState = {
        ...chatState,
        rewriteItems: updatedItems,
      };
      await persistChatState(submission.id, nextState);
    } catch (err) {
      setAiError(formatAiError(err));
    } finally {
      setCheckingRewrites(false);
    }
  };

  const handleProceedToNative = async () => {
    if (!submission?.id || !chatState) return;
    const nextState: CxChatSessionState = {
      ...chatState,
      phase: 'native',
    };
    await persistChatState(submission.id, nextState, { phase: 'native' });
    await persistFinalLogs({ ...submission, cxChatState: nextState }, nextState);
  };

  const allRewritesChecked = Boolean(
    chatState &&
      chatState.rewriteItems.length > 0 &&
      chatState.rewriteItems.every((i) => i.fixed || i.revealed)
  );

  const allRewritesFilled = Boolean(
    chatState &&
      chatState.rewriteItems.length > 0 &&
      chatState.rewriteItems.every(
        (i) => i.fixed || i.revealed || i.draft.trim().length > 0
      )
  );

  const timerPct = Math.max(
    0,
    Math.min(100, Math.round((turnTimer.remainingSec / baseReplyLimitSec) * 100))
  );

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
          Day {dayDoc.programDay} · CX Live Chat Simulator · {baseReplyLimitSec}s/reply · 8 turns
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
          {!scenario && (
            <button
              type="button"
              onClick={() => void loadOrCreateScenario()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry scenario</span>
            </button>
          )}
          {submission?.id && chatState && awaitingCustomerReply && (
            <button
              type="button"
              disabled={customerTyping}
              onClick={() => void requestNextCustomerTurn(submission.id!, chatState)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry customer reply</span>
            </button>
          )}
          {submission?.id && chatState?.phase === 'evaluating' && (
            <button
              type="button"
              disabled={evaluating}
              onClick={() => void runEvaluation(submission.id!, chatState)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry evaluation</span>
            </button>
          )}
        </div>
      )}

      {/* STAGE 1: BRIEF */}
      {!chatState && scenario && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800 pb-5">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
                Main Task · CX Live Chat Simulator (ibex Prep)
              </p>
              <h1 className="mt-1.5 text-2xl font-semibold text-slate-100">
                {scenario.title}
              </h1>
            </div>
            <span className="font-mono text-sm tabular-nums text-slate-300">
              {CX_TOTAL_TURNS} turns · {baseReplyLimitSec}s / reply
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-b border-slate-800 pb-5 text-sm">
            <div>
              <p className="font-mono text-xs text-slate-500">CUSTOMER</p>
              <p className="mt-1 font-medium text-slate-100">
                {scenario.customerFirstName} ({scenario.usState})
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">COMPANY</p>
              <p className="mt-1 font-medium text-slate-100">
                {scenario.companyName}
              </p>
              <p className="text-xs text-slate-400 capitalize">{scenario.companyType}</p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">ISSUE</p>
              <p className="mt-1 font-medium text-slate-100 capitalize">
                {scenario.issue}
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-slate-500">INITIAL MOOD</p>
              <p className="mt-1 font-medium text-amber-400 capitalize">
                {scenario.mood}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs text-slate-300">
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-1.5">
              <p className="font-mono text-slate-400">FRAMEWORK · {cxFramework.name}</p>
              <p className="text-slate-100 font-medium">
                {cxFramework.parts.join(' → ')}
              </p>
              <p className="text-slate-400">
                Show real empathy, take ownership, verify CRM facts via Look up, and confirm the resolution clearly.
              </p>
            </div>

            <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-1.5">
              <p className="font-mono text-slate-400">LIVE CHAT RULES</p>
              <p>
                • Each reply has a strict <span className="font-mono text-amber-400">{baseReplyLimitSec}s</span> countdown bar.
              </p>
              <p>
                • Clicking <strong className="text-slate-100">Look up</strong> reveals hidden CRM facts (order #, dates, policy) and deducts <span className="font-mono text-red-400">10s</span> from the active timer.
              </p>
              <p>
                • Letting the timer hit 0 locks the box, scores a timeout, and triggers an impatient follow-up.
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={startingChat}
              onClick={() => void handleStartChat()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Play className="h-4 w-4 shrink-0" />
              <span>{startingChat ? 'Opening chat...' : 'Start Live Chat'}</span>
            </button>
          </div>
        </section>
      )}

      {/* STAGE 2: LIVE CHAT SIMULATOR */}
      {chatState && chatState.phase === 'chatting' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Chat Column */}
          <section className="lg:col-span-8 rounded-lg border border-slate-800 bg-[#111824] flex flex-col overflow-hidden">
            {/* Live Chat Header & Countdown Bar */}
            <div className="border-b border-slate-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-100">
                    {chatState.scenario.customerFirstName} · {chatState.scenario.usState}
                    <span className="ml-2 font-mono text-xs font-normal text-slate-400">
                      ({chatState.scenario.companyName})
                    </span>
                  </p>
                  <p className="text-xs text-slate-400 capitalize">
                    Mood: <span className="text-slate-200">{chatState.currentCustomerMood}</span>
                    {chatState.askedForSupervisor && (
                      <span className="ml-2 font-mono text-red-400">
                        · Supervisor requested
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                  <span className="text-slate-300">
                    Turn {chatState.currentTurnNumber} / {CX_TOTAL_TURNS}
                  </span>
                  <span
                    className={
                      chatState.timeoutsCount > 0 ? 'text-red-400' : 'text-slate-400'
                    }
                  >
                    Timeouts: {chatState.timeoutsCount}
                  </span>
                  <span
                    className={`flex items-center gap-1 text-base font-bold ${
                      turnTimer.remainingSec <= 15 ? 'text-red-400' : 'text-amber-400'
                    }`}
                  >
                    <Clock className="h-4 w-4" />
                    {formatTimerMMSS(turnTimer.remainingSec)}
                  </span>
                </div>
              </div>

              {/* Visible Countdown Bar */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    turnTimer.remainingSec <= 15 ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${timerPct}%` }}
                />
              </div>

              {lookupNotice && (
                <p className="font-mono text-xs text-amber-400">
                  CRM system lookup complete (-10s applied to current reply timer).
                </p>
              )}
            </div>

            {/* Chat Bubbles Area */}
            <div className="flex-1 space-y-4 p-4 sm:p-5 max-h-[460px] overflow-y-auto bg-[#0A0F19]">
              {chatState.turns.map((turn) => (
                <React.Fragment key={turn.turnNumber}>
                  {/* Customer Bubble (Left) */}
                  <div className="flex flex-col items-start">
                    <span className="mb-1 font-mono text-[11px] text-slate-500">
                      {chatState.scenario.customerFirstName} · Turn {turn.turnNumber}
                    </span>
                    <div className="max-w-[85%] rounded-lg rounded-tl-none border border-slate-800 bg-[#151E2E] px-4 py-3 text-sm leading-relaxed text-slate-100">
                      {turn.customerMessage}
                    </div>
                  </div>

                  {/* Agent Bubble (Right) */}
                  <div className="flex flex-col items-end">
                    <span className="mb-1 font-mono text-[11px] text-slate-500 tabular-nums">
                      You · {turn.timedOut ? 'TIMED OUT' : `${turn.replySeconds}s`}
                    </span>
                    {turn.timedOut ? (
                      <div className="max-w-[85%] rounded-lg rounded-tr-none border border-red-500/40 bg-red-950/30 px-4 py-2.5 font-mono text-xs text-red-300">
                        Reply timer expired — no response sent.
                      </div>
                    ) : (
                      <div className="max-w-[85%] rounded-lg rounded-tr-none border border-amber-500/30 bg-[#1B2232] px-4 py-3 text-sm leading-relaxed text-slate-100">
                        {turn.agentReply}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              ))}

              {/* Active Customer Message Waiting for Agent Reply */}
              {!customerTyping && !awaitingCustomerReply && (
                <div className="flex flex-col items-start">
                  <span className="mb-1 font-mono text-[11px] text-amber-400/90">
                    {chatState.scenario.customerFirstName} · Turn {chatState.currentTurnNumber}
                  </span>
                  <div className="max-w-[85%] rounded-lg rounded-tl-none border border-slate-700 bg-[#151E2E] px-4 py-3 text-sm leading-relaxed text-slate-100">
                    {chatState.currentCustomerMessage}
                  </div>
                </div>
              )}

              {/* Typing Indicator */}
              {customerTyping && (
                <div className="flex flex-col items-start">
                  <span className="mb-1 font-mono text-[11px] text-slate-500">
                    {chatState.scenario.customerFirstName} is typing...
                  </span>
                  <div className="inline-flex items-center gap-1.5 rounded-lg rounded-tl-none border border-slate-800 bg-[#151E2E] px-4 py-3">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-400 animate-bounce" />
                  </div>
                </div>
              )}

              <div ref={chatBottomRef} />
            </div>

            {/* Reply Composer */}
            <div className="border-t border-slate-800 bg-[#111824] p-4 space-y-3">
              {timeoutLocked && (
                <div className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 font-mono text-xs text-red-300 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>Time ran out — reply box locked. Customer is following up...</span>
                </div>
              )}

              {awaitingCustomerReply && !customerTyping && (
                <div className="rounded-md border border-amber-500/40 bg-amber-950/25 px-3 py-2 font-mono text-xs text-amber-300 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Your Turn {chatState.currentTurnNumber} reply is saved. Waiting on the next customer message.
                  </span>
                  {submission?.id && (
                    <button
                      type="button"
                      onClick={() => void requestNextCustomerTurn(submission.id!, chatState)}
                      className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Retry customer reply</span>
                    </button>
                  )}
                </div>
              )}

              <StrictEditor
                value={replyDraft}
                onChange={setReplyDraft}
                readOnly={
                  customerTyping ||
                  timeoutLocked ||
                  awaitingCustomerReply ||
                  turnTimer.isExpired
                }
                minRows={3}
                placeholder={
                  customerTyping || awaitingCustomerReply
                    ? 'Waiting for customer reply...'
                    : 'Type your support reply (paste & spellcheck disabled)...'
                }
                ariaLabel="Support agent reply box"
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={
                    chatState.lookupRevealed ||
                    customerTyping ||
                    timeoutLocked ||
                    awaitingCustomerReply ||
                    turnTimer.isExpired
                  }
                  onClick={() => void handleLookupFacts()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-slate-700 bg-[#0A0F19] px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Eye className="h-4 w-4 shrink-0" />
                  <span>
                    {chatState.lookupRevealed
                      ? 'CRM Facts Loaded'
                      : `Look up CRM (-${CX_LOOKUP_PENALTY_SEC}s)`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={
                    !replyDraft.trim() ||
                    customerTyping ||
                    timeoutLocked ||
                    awaitingCustomerReply ||
                    turnTimer.isExpired
                  }
                  onClick={() => void handleSendReply()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  <span>
                    {chatState.currentTurnNumber === CX_TOTAL_TURNS
                      ? 'Send Final Reply (Turn 8)'
                      : `Send Reply (Turn ${chatState.currentTurnNumber})`}
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* Right Sidebar: CRM Lookup Panel & CX Checklist */}
          <aside className="lg:col-span-4 space-y-5">
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-mono text-xs uppercase tracking-wider text-slate-400">
                  CRM System Lookup
                </h2>
                <span className="font-mono text-[11px] text-slate-500">
                  {chatState.lookupRevealed ? 'Unlocked' : `-${CX_LOOKUP_PENALTY_SEC}s cost`}
                </span>
              </div>

              {chatState.lookupRevealed ? (
                <ul className="space-y-2 text-xs leading-relaxed text-slate-200 border-t border-slate-800 pt-3">
                  {chatState.scenario.hiddenFacts.map((fact, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="font-mono text-amber-400 shrink-0">•</span>
                      <span>{fact}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs leading-relaxed text-slate-400">
                  Order numbers, account dates, and policy limits are hidden until you press{' '}
                  <strong className="text-slate-200">Look up CRM</strong>. Looking them up deducts 10 seconds from your active reply timer.
                </p>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-2.5">
              <h2 className="font-mono text-xs uppercase tracking-wider text-slate-400">
                CX Reply Flow
              </h2>
              <ol className="space-y-1.5 text-xs text-slate-300">
                {cxFramework.parts.map((part, idx) => (
                  <li key={part} className="flex items-baseline gap-2.5">
                    <span className="font-mono text-slate-500">0{idx + 1}</span>
                    <span>{part}</span>
                  </li>
                ))}
              </ol>
            </div>
          </aside>
        </div>
      )}

      {/* STAGE 3: EVALUATING */}
      {chatState && chatState.phase === 'evaluating' && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-8 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Grading your 8-turn live chat
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Scoring empathy, ownership, clarity, grammar accuracy, resolution, and tone...
            </p>
          </div>
        </section>
      )}

      {/* STAGE 4: EVALUATION RESULTS */}
      {chatState && chatState.phase === 'evaluated' && chatState.evaluation && (
        <section className="space-y-6">
          {/* Headline KPIs */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
                  CX QA Scorecard
                </p>
                <h1 className="mt-1 text-xl font-semibold text-slate-100">
                  {chatState.scenario.title}
                </h1>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  chatState.evaluation.resolved ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {chatState.evaluation.resolved ? 'ISSUE RESOLVED' : 'UNRESOLVED'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-slate-400">Overall QA Score</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-400">
                  {chatState.evaluation.overall}
                  <span className="text-sm font-normal text-slate-500"> / 100</span>
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Timeouts</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    chatState.evaluation.timeouts > 0
                      ? 'text-red-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {chatState.evaluation.timeouts}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Avg Reply Speed</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {chatState.evaluation.avgReplySeconds}
                  <span className="text-sm font-normal text-slate-500">s</span>
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Typing Pace</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {chatState.evaluation.wpm}
                  <span className="text-sm font-normal text-slate-500"> wpm</span>
                </p>
              </div>
            </div>

            {/* All 6 CX Scores */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-slate-800 pt-5">
              {CX_SCORE_LABELS.map(({ key, label }) => {
                const score = chatState.evaluation!.scores[key];
                return (
                  <div key={key} className="space-y-1.5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-slate-300">{label}</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          score >= 8
                            ? 'text-emerald-400'
                            : score >= 6
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      >
                        {score} / 10
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full ${
                          score >= 8
                            ? 'bg-emerald-500'
                            : score >= 6
                              ? 'bg-amber-500'
                              : 'bg-red-500'
                        }`}
                        style={{ width: `${Math.round((score / 10) * 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* CX Framework Check + Best/Worst Highlights */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
                CX Framework Check
              </h2>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
                {cxFramework.parts.map((part) => {
                  const normalized = part.toLowerCase();
                  const hit = chatState.evaluation!.cxFrameworkCheck.present.some((p) =>
                    p.toLowerCase().includes(normalized.split(' ')[0])
                  );
                  return (
                    <span
                      key={part}
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        hit ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {hit ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      <span>{part}</span>
                    </span>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                {chatState.evaluation.cxFrameworkCheck.note}
              </p>
              <div className="border-t border-slate-800 pt-3 text-xs text-slate-400">
                <span className="text-slate-200 font-medium">Ideal resolution: </span>
                {chatState.scenario.idealResolution}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
                Best &amp; Weakest Replies
              </h2>
              <div className="space-y-3 text-xs">
                <div className="rounded-md border border-emerald-500/30 bg-emerald-950/20 p-3.5 space-y-1">
                  <p className="font-mono text-emerald-400">
                    BEST · Turn {chatState.evaluation.bestReply.turnIndex + 1}
                  </p>
                  <p className="text-slate-200">
                    &ldquo;
                    {chatState.turns[chatState.evaluation.bestReply.turnIndex]?.agentReply ||
                      '(No reply)'}
                    &rdquo;
                  </p>
                  <p className="text-slate-400">{chatState.evaluation.bestReply.why}</p>
                </div>

                <div className="rounded-md border border-red-500/30 bg-red-950/20 p-3.5 space-y-1">
                  <p className="font-mono text-red-400">
                    WEAKEST · Turn {chatState.evaluation.worstReply.turnIndex + 1}
                  </p>
                  <p className="text-slate-200">
                    &ldquo;
                    {chatState.turns[chatState.evaluation.worstReply.turnIndex]?.timedOut
                      ? '(Timed out)'
                      : chatState.turns[chatState.evaluation.worstReply.turnIndex]
                          ?.agentReply}
                    &rdquo;
                  </p>
                  <p className="text-slate-400">{chatState.evaluation.worstReply.why}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Diagnosed Writing Errors (Corrections hidden until Rewrite complete) */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="text-base font-semibold text-slate-100">
                English Errors Flagged ({chatState.evaluation.errors.length})
              </h2>
              <span className="font-mono text-xs text-slate-400">
                Native corrections unlock after your rewrite
              </span>
            </div>

            {chatState.evaluation.errors.length === 0 ? (
              <p className="text-sm text-slate-400">
                No grammar or phrasing errors were flagged in your replies.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800">
                {chatState.evaluation.errors.map((err, idx) => {
                  const style = getErrorTypeStyle(err.type);
                  return (
                    <li key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className={`font-semibold ${style.textClass}`}>
                          {getErrorTypeFullLabel(err.type)}
                        </span>
                        <span className="font-mono text-slate-500">
                          Turn {err.turnIndex + 1} · {err.severity}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-red-300">
                        &ldquo;{err.original}&rdquo;
                      </p>
                      <p className="text-xs text-slate-400">{err.explanation}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleStartRewritePhase()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
            >
              <span>Rewrite Your 2 Weakest Replies</span>
            </button>
          </div>
        </section>
      )}

      {/* STAGE 5: REWRITE 2 WEAKEST REPLIES */}
      {chatState && chatState.phase === 'rewriting' && (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-6">
          <div className="border-b border-slate-800 pb-4">
            <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
              Mandatory Self-Rewrite
            </p>
            <h1 className="mt-1 text-xl font-semibold text-slate-100">
              Fix your 2 weakest replies before seeing the native versions.
            </h1>
          </div>

          <div className="space-y-6">
            {chatState.rewriteItems.map((item, idx) => (
              <div
                key={item.turnIndex}
                className="border-b border-slate-800 pb-6 last:border-b-0 last:pb-0 space-y-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-amber-400">
                    Weak Reply #{idx + 1} · Turn {item.turnIndex + 1}
                  </span>
                </div>

                <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 text-xs space-y-2">
                  <p className="text-slate-400">
                    <span className="font-mono text-slate-500">Customer: </span>
                    &ldquo;{item.customerPrompt}&rdquo;
                  </p>
                  <p className="text-red-300">
                    <span className="font-mono text-slate-500">Your original: </span>
                    &ldquo;{item.originalReply}&rdquo;
                  </p>
                  <p className="text-slate-300">
                    <span className="font-mono text-slate-500">Why weak: </span>
                    {item.whyWeak}
                  </p>
                </div>

                <StrictEditor
                  value={item.draft}
                  onChange={(val) => handleRewriteDraftChange(item.turnIndex, val)}
                  readOnly={allRewritesChecked || checkingRewrites}
                  minRows={3}
                  placeholder="Write a stronger, natural American CX reply..."
                  ariaLabel={`Rewrite for turn ${item.turnIndex + 1}`}
                />

                {item.lastNote && (
                  <div
                    className={`rounded-md border p-3.5 text-xs space-y-1.5 ${
                      item.fixed
                        ? 'border-emerald-500/35 bg-emerald-950/20'
                        : 'border-amber-500/35 bg-amber-950/20'
                    }`}
                  >
                    <p
                      className={`font-semibold ${
                        item.fixed ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {item.fixed ? 'Fixed cleanly' : 'Checked — compare against native version'}
                    </p>
                    <p className="text-slate-300">{item.lastNote}</p>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
            <span className="text-xs text-slate-400">
              Both rewrites are checked together in 1 Gemini call.
            </span>

            {!allRewritesChecked ? (
              <button
                type="button"
                disabled={checkingRewrites || !allRewritesFilled}
                onClick={() => void handleCheckRewrites()}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
              >
                {checkingRewrites ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Checking rewrites...</span>
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Check Both Rewrites</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleProceedToNative()}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
              >
                <span>Reveal Native Versions &amp; Save Logs</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* STAGE 6: NATIVE COMPARISON & COMPLETE */}
      {chatState && chatState.phase === 'native' && chatState.evaluation && (
        <section className="space-y-6">
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-emerald-400">
                  Native American CX Comparison
                </p>
                <h1 className="mt-1 text-xl font-semibold text-slate-100">
                  Your Rewrites vs. Native CX Replies
                </h1>
              </div>
              <span className="font-mono text-xs text-slate-400">
                Errors saved to log (context: cx_chat)
              </span>
            </div>

            {chatState.rewriteItems.map((item, idx) => (
              <div
                key={item.turnIndex}
                className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-b border-slate-800 pb-5 last:border-b-0 last:pb-0 text-xs"
              >
                <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-2">
                  <p className="font-mono text-slate-400">
                    YOUR REWRITE · Weak Reply #{idx + 1} (Turn {item.turnIndex + 1})
                  </p>
                  <p className="text-sm leading-relaxed text-slate-200">{item.draft}</p>
                </div>
                <div className="rounded-md border border-emerald-500/30 bg-emerald-950/15 p-4 space-y-2">
                  <p className="font-mono text-emerald-400">NATIVE AMERICAN CX VERSION</p>
                  <p className="text-sm leading-relaxed text-emerald-100">
                    {item.betterVersion}
                  </p>
                </div>
              </div>
            ))}

            {chatState.evaluation.errors.length > 0 && (
              <div className="border-t border-slate-800 pt-4 space-y-2">
                <p className="font-mono text-xs text-slate-400">
                  LOGGED ERRORS ({chatState.evaluation.errors.length})
                </p>
                <ul className="space-y-2 text-xs">
                  {chatState.evaluation.errors.map((err, i) => (
                    <li key={i} className="text-slate-300">
                      <span className="font-mono text-red-300">&ldquo;{err.original}&rdquo;</span>{' '}
                      →{' '}
                      <span className="font-mono text-emerald-300">{err.corrected}</span>{' '}
                      <span className="text-slate-500">({err.explanation})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detectedVocabPhrases.length > 0 && (
              <p className="text-xs text-emerald-400 border-t border-slate-800 pt-4">
                Unprompted CX &amp; target vocab credited:{' '}
                <span className="font-mono text-slate-200">
                  {detectedVocabPhrases.join(', ')}
                </span>
              </p>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={completingBlock || savingLogs}
              onClick={() => void onCompleteMainBlock(submission?.id ?? null)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>
                {completingBlock || savingLogs
                  ? 'Completing...'
                  : 'Complete CX Chat & Unlock Speaking Import'}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
