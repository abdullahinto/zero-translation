import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { StrictEditor, StrictInput } from '../components/StrictEditor';
import {
  addErrorLogsBatch,
  attachBlockSession,
  getAllVocabProgress,
  getDeterministicSubmissionId,
  getErrorLogs,
  getMockDocs,
  getSpeakingLogs,
  getSubmission,
  getUserProgress,
  markFlowTopicUsed,
  saveMockDoc,
  saveSubmission,
  updateSubmission,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type {
  CxChatTurn,
  MockDoc,
  MockErrorCorrectionAnswer,
  MockSessionState,
  ProgramDayDoc,
} from '../data/types';
import {
  CX_LOOKUP_PENALTY_SEC,
  generateCxCustomerReply,
  generateCxScenario,
  getCxReplyLimitSec,
  getEffectiveTurnLimitSec,
  getLocalTimeoutFollowUp,
} from '../engine/cxChat';
import { getDayKeyDueMs } from '../engine/day';
import { prepareMainTaskScenario } from '../engine/mainTask';
import {
  MOCK_CX_TOTAL_TURNS,
  MOCK_EC_LIMIT_SEC,
  MOCK_EMAIL_LIMIT_SEC,
  MOCK_ESSAY_LIMIT_SEC,
  MOCK_FLOW_LIMIT_SEC,
  MOCK_VOCAB_LIMIT_SEC,
  buildDay1VsDay30Rows,
  createInitialMockSessionState,
  evaluateMockSession,
  findPreviousMock,
  generateMockErrorCorrectionItems,
  getMockSectionOrder,
  pickRetestFlowTopic,
  selectRetestVocabItems,
} from '../engine/mock';
import { formatTimerMMSS, usePersistentTimer } from '../engine/timer';

interface MockExamScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (nextDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteMockBlock: (resultRef: string | null) => Promise<void>;
  completingBlock: boolean;
}

function getMockDraftKey(subId: string): string {
  return `zt_mock_draft_${subId}`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function MockExamScreen({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteMockBlock,
  completingBlock,
}: MockExamScreenProps) {
  const isFullRetest = dayDoc.programDay === 30;
  const sections = useMemo(() => getMockSectionOrder(isFullRetest), [isFullRetest]);
  const cxBaseReplyLimitSec = getCxReplyLimitSec(dayDoc.programDay);

  const [submissionId, setSubmissionId] = useState<string | null>(
    dayDoc.blocks.mock?.resultRef ?? null
  );
  const [mockState, setMockState] = useState<MockSessionState>(() =>
    createInitialMockSessionState(isFullRetest)
  );
  const [loadingInit, setLoadingInit] = useState(true);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Active section transient UI state
  const [cxDraft, setCxDraft] = useState('');
  const [cxSending, setCxSending] = useState(false);
  const [flowRedFlash, setFlowRedFlash] = useState(false);

  // Report context data
  const [previousMock, setPreviousMock] = useState<MockDoc | null>(null);
  const [ownedVocabCount, setOwnedVocabCount] = useState(0);
  const [recentFillers, setRecentFillers] = useState<number | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const autoAdvanceLockRef = useRef<string | null>(null);
  const draftSaveTimeoutRef = useRef<number | null>(null);
  const autoResumeEvalRef = useRef(false);
  const flowFlashTimeoutRef = useRef<number | null>(null);

  const persistMockState = useCallback(
    async (subId: string, nextState: MockSessionState) => {
      await updateSubmission(scope, subId, {
        mockState: nextState,
        score: nextState.evaluation?.overallScore ?? null,
        errorsPer100Words: nextState.evaluation?.combinedErrorsPer100Words ?? null,
        wordCount: nextState.evaluation?.totalWordsWritten ?? 0,
      });
    },
    [scope]
  );

  // Hydrate existing active mock session (refresh NEVER pauses timers or loses typed drafts!)
  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      setLoadingInit(true);
      setError(null);
      try {
        const deterministicRef = getDeterministicSubmissionId(
          dayDoc.attempt,
          dayDoc.programDay,
          todayKey,
          isFullRetest ? 'full_retest' : 'weekly_mock'
        );
        const lookupRef = dayDoc.blocks.mock?.resultRef ?? deterministicRef;
        const [allMocks, vocabProg, speakingLogs, sub] = await Promise.all([
          getMockDocs(scope),
          getAllVocabProgress(scope),
          getSpeakingLogs(scope),
          getSubmission(scope, lookupRef),
        ]);
        if (!active) return;

        const owned = Object.values(vocabProg).filter((v) => v.status === 'owned').length;
        setOwnedVocabCount(owned);
        const latestFiller =
          speakingLogs.find((s) => typeof s.fillersPerMinute === 'number')
            ?.fillersPerMinute ?? null;
        setRecentFillers(latestFiller);

        if (sub?.mockState) {
          let restored: MockSessionState = sub.mockState;
          try {
            const rawDraft = localStorage.getItem(getMockDraftKey(lookupRef));
            if (rawDraft) {
              const parsed = JSON.parse(rawDraft) as Partial<MockSessionState>;
              if (parsed.phase === restored.phase) {
                restored = {
                  ...restored,
                  ecAnswers:
                    parsed.ecAnswers &&
                    Object.keys(parsed.ecAnswers).length >=
                      Object.keys(restored.ecAnswers).length
                      ? parsed.ecAnswers
                      : restored.ecAnswers,
                  emailText:
                    typeof parsed.emailText === 'string' &&
                    parsed.emailText.length > restored.emailText.length
                      ? parsed.emailText
                      : restored.emailText,
                  essayTitle:
                    typeof parsed.essayTitle === 'string' &&
                    parsed.essayTitle.length > restored.essayTitle.length
                      ? parsed.essayTitle
                      : restored.essayTitle,
                  essayText:
                    typeof parsed.essayText === 'string' &&
                    parsed.essayText.length > restored.essayText.length
                      ? parsed.essayText
                      : restored.essayText,
                  vocabSentences:
                    parsed.vocabSentences &&
                    Object.keys(parsed.vocabSentences).length >=
                      Object.keys(restored.vocabSentences).length
                      ? parsed.vocabSentences
                      : restored.vocabSentences,
                  flowText:
                    typeof parsed.flowText === 'string' &&
                    parsed.flowText.length > restored.flowText.length
                      ? parsed.flowText
                      : restored.flowText,
                  flowFreezes:
                    typeof parsed.flowFreezes === 'number' &&
                    parsed.flowFreezes > restored.flowFreezes
                      ? parsed.flowFreezes
                      : restored.flowFreezes,
                };
              }
            }
          } catch {
            // ignore local draft parse error
          }
          setSubmissionId(lookupRef);
          setMockState(restored);
          setPreviousMock(findPreviousMock(allMocks, restored.savedMockId));
        } else {
          setPreviousMock(findPreviousMock(allMocks, null));
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load exam state.');
        }
      } finally {
        if (active) setLoadingInit(false);
      }
    };

    void hydrate();
    return () => {
      active = false;
    };
  }, [scope, dayDoc.attempt, dayDoc.programDay, dayDoc.blocks.mock?.resultRef, todayKey, isFullRetest]);

  // Keep CX chat scrolled to latest bubble
  useEffect(() => {
    if (mockState.phase === 'cx_chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [mockState.phase, mockState.cxTurns.length, mockState.cxCurrentCustomerMessage]);

  // ============================================================================
  // Persisted Wall-Clock Timers (strictly enforced — zero pause/postpone)
  // ============================================================================
  const ecTimer = usePersistentTimer({
    startedAtMs: mockState.phase === 'error_correction' ? mockState.ecStartedAt : null,
    limitSeconds: MOCK_EC_LIMIT_SEC,
    active: mockState.phase === 'error_correction',
  });

  const cxTurnEffectiveLimit = getEffectiveTurnLimitSec(
    cxBaseReplyLimitSec,
    mockState.cxCurrentTurnPenaltySec
  );
  const cxTimer = usePersistentTimer({
    startedAtMs:
      mockState.phase === 'cx_chat' && !cxSending ? mockState.cxCurrentTurnStartedAt : null,
    limitSeconds: cxTurnEffectiveLimit,
    active: mockState.phase === 'cx_chat' && !cxSending,
  });

  const emailTimer = usePersistentTimer({
    startedAtMs: mockState.phase === 'email' ? mockState.emailStartedAt : null,
    limitSeconds: MOCK_EMAIL_LIMIT_SEC,
    active: mockState.phase === 'email',
  });

  const essayTimer = usePersistentTimer({
    startedAtMs: mockState.phase === 'essay' ? mockState.essayStartedAt : null,
    limitSeconds: MOCK_ESSAY_LIMIT_SEC,
    active: mockState.phase === 'essay',
  });

  const vocabTimer = usePersistentTimer({
    startedAtMs: mockState.phase === 'vocab' ? mockState.vocabStartedAt : null,
    limitSeconds: MOCK_VOCAB_LIMIT_SEC,
    active: mockState.phase === 'vocab',
  });

  const flowTimer = usePersistentTimer({
    startedAtMs: mockState.phase === 'flow' ? mockState.flowStartedAt : null,
    limitSeconds: MOCK_FLOW_LIMIT_SEC,
    active: mockState.phase === 'flow',
  });

  // Flow Mode 3-second freeze callback wired directly to StrictEditor (identical to FlowModeScreen)
  const handleFlowIdleFreeze = useCallback(() => {
    if (flowTimer.isExpired) return;
    setFlowRedFlash(true);
    if (flowFlashTimeoutRef.current !== null) {
      window.clearTimeout(flowFlashTimeoutRef.current);
    }
    flowFlashTimeoutRef.current = window.setTimeout(() => {
      setFlowRedFlash(false);
      flowFlashTimeoutRef.current = null;
    }, 850);
    setMockState((prev) => ({ ...prev, flowFreezes: prev.flowFreezes + 1 }));
  }, [flowTimer.isExpired]);

  useEffect(() => {
    return () => {
      if (flowFlashTimeoutRef.current !== null) {
        window.clearTimeout(flowFlashTimeoutRef.current);
      }
    };
  }, []);

  // Continuous draft autosave to localStorage + debounced Firestore sync during active writing sections
  useEffect(() => {
    if (!submissionId) return;
    if (mockState.phase === 'report') {
      try {
        localStorage.removeItem(getMockDraftKey(submissionId));
      } catch {
        // ignore
      }
      return;
    }

    const activeDraftPhases = new Set([
      'error_correction',
      'email',
      'essay',
      'vocab',
      'flow',
    ]);
    if (!activeDraftPhases.has(mockState.phase)) return;

    try {
      localStorage.setItem(
        getMockDraftKey(submissionId),
        JSON.stringify({
          phase: mockState.phase,
          ecAnswers: mockState.ecAnswers,
          emailText: mockState.emailText,
          essayTitle: mockState.essayTitle,
          essayText: mockState.essayText,
          vocabSentences: mockState.vocabSentences,
          flowText: mockState.flowText,
          flowFreezes: mockState.flowFreezes,
        })
      );
    } catch {
      // ignore quota error
    }

    if (draftSaveTimeoutRef.current !== null) {
      window.clearTimeout(draftSaveTimeoutRef.current);
    }
    draftSaveTimeoutRef.current = window.setTimeout(() => {
      void persistMockState(submissionId, mockState).catch(() => {
        // localStorage retains draft until next sync
      });
    }, 2500);

    return () => {
      if (draftSaveTimeoutRef.current !== null) {
        window.clearTimeout(draftSaveTimeoutRef.current);
      }
    };
  }, [
    submissionId,
    mockState.phase,
    mockState.ecAnswers,
    mockState.emailText,
    mockState.essayTitle,
    mockState.essayText,
    mockState.vocabSentences,
    mockState.flowText,
    mockState.flowFreezes,
    mockState,
    persistMockState,
  ]);

  // ============================================================================
  // Section Transitions (strict sequential order, persisted before AI calls)
  // ============================================================================
  const handleBeginExam = async () => {
    setError(null);
    setBusyMessage('Generating Section 1 (15 Error Correction sentences)...');
    try {
      const allErrors = await getErrorLogs(scope);
      const ecItems = await generateMockErrorCorrectionItems(allErrors);
      const now = Date.now();

      const nextState: MockSessionState = {
        ...createInitialMockSessionState(isFullRetest),
        phase: 'error_correction',
        examStartedAt: now,
        ecItems,
        ecAnswers: {},
        ecStartedAt: now,
      };

      const subId = await saveSubmission(scope, {
        kind: isFullRetest ? 'full_retest' : 'weekly_mock',
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        prompt: {
          title: isFullRetest
            ? 'Day 30 Full Retest'
            : `Weekly Mock (Day ${dayDoc.programDay})`,
        },
        text: '',
        startedAt: now,
        submittedAt: null,
        timeLimitSec: isFullRetest ? 90 * 60 : 75 * 60,
        wordCount: 0,
        wpm: 0,
        diagnosis: null,
        rewrite: null,
        nativeVersion: null,
        score: null,
        mockState: nextState,
      });

      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'mock',
        subId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);
      setSubmissionId(subId);
      setMockState(nextState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start timed exam.');
    } finally {
      setBusyMessage(null);
    }
  };

  const advanceToCxChat = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      setBusyMessage('Preparing Section 2 (US CX Live Chat — 6 turns)...');
      try {
        // Persist Section 1 answers immediately first
        const savedEc: MockSessionState = {
          ...stateSnapshot,
          ecCompletedAt: Date.now(),
        };
        await persistMockState(subId, savedEc);

        const scenario = await generateCxScenario(scope);
        const now = Date.now();
        const nextState: MockSessionState = {
          ...savedEc,
          phase: 'cx_chat',
          cxScenario: scenario,
          cxTurns: [],
          cxCurrentTurnNumber: 1,
          cxCurrentCustomerMessage: scenario.openingMessage,
          cxCurrentCustomerMood: scenario.mood,
          cxCurrentTurnStartedAt: now,
          cxCurrentTurnPenaltySec: 0,
          cxLookupRevealed: false,
          cxRollingSummary: '',
          cxTimeoutsCount: 0,
          cxAskedForSupervisor: false,
        };
        await persistMockState(subId, nextState);
        setMockState(nextState);
        setCxDraft('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load CX Chat section.');
      } finally {
        setBusyMessage(null);
      }
    },
    [persistMockState, scope]
  );

  const advanceToEmail = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      setBusyMessage('Preparing Section 3 (Professional Email — 10 min)...');
      try {
        const savedCx: MockSessionState = {
          ...stateSnapshot,
          cxCompletedAt: Date.now(),
        };
        await persistMockState(subId, savedCx);

        const emailScenario = await prepareMainTaskScenario(scope, 'email');
        const now = Date.now();
        const nextState: MockSessionState = {
          ...savedCx,
          phase: 'email',
          emailScenario: { ...emailScenario, timeLimitSec: MOCK_EMAIL_LIMIT_SEC },
          emailText: '',
          emailStartedAt: now,
        };
        await persistMockState(subId, nextState);
        setMockState(nextState);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Email section.');
      } finally {
        setBusyMessage(null);
      }
    },
    [persistMockState, scope]
  );

  const advanceToEssay = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      setBusyMessage('Preparing Section 4 (PEEL Argument Essay — 20 min)...');
      try {
        const savedEmail: MockSessionState = {
          ...stateSnapshot,
          emailCompletedAt: Date.now(),
        };
        await persistMockState(subId, savedEmail);

        const essayScenario = await prepareMainTaskScenario(scope, 'essay');
        const now = Date.now();
        const nextState: MockSessionState = {
          ...savedEmail,
          phase: 'essay',
          essayScenario: {
            ...essayScenario,
            timeLimitSec: MOCK_ESSAY_LIMIT_SEC,
            targetWordsMin: 200,
            targetWordsMax: 300,
            requiresTitle: true,
          },
          essayTitle: '',
          essayText: '',
          essayStartedAt: now,
        };
        await persistMockState(subId, nextState);
        setMockState(nextState);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Essay section.');
      } finally {
        setBusyMessage(null);
      }
    },
    [persistMockState, scope]
  );

  const advanceToVocabTest = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      setBusyMessage('Loading Section 5 (10-item Productive Vocabulary Test)...');
      try {
        const savedEssay: MockSessionState = {
          ...stateSnapshot,
          essayCompletedAt: Date.now(),
        };
        await persistMockState(subId, savedEssay);

        const vocabProg = await getAllVocabProgress(scope);
        const vocabItems = selectRetestVocabItems(vocabProg, 10);
        const now = Date.now();
        const nextState: MockSessionState = {
          ...savedEssay,
          phase: 'vocab',
          vocabItems,
          vocabSentences: {},
          vocabStartedAt: now,
        };
        await persistMockState(subId, nextState);
        setMockState(nextState);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Vocab Test section.');
      } finally {
        setBusyMessage(null);
      }
    },
    [persistMockState, scope]
  );

  const advanceToFlowSection = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      setBusyMessage('Starting Section 6 (5-Minute Flow Mode)...');
      try {
        const savedVocab: MockSessionState = {
          ...stateSnapshot,
          vocabCompletedAt: Date.now(),
        };
        await persistMockState(subId, savedVocab);

        const progress = await getUserProgress(scope);
        const topic = pickRetestFlowTopic(progress.usedFlowTopicIds);
        await markFlowTopicUsed(scope, topic.id);

        const now = Date.now();
        const nextState: MockSessionState = {
          ...savedVocab,
          phase: 'flow',
          flowTopicId: topic.id,
          flowTopicPrompt: topic.prompt,
          flowText: '',
          flowFreezes: 0,
          flowWpm: null,
          flowStartedAt: now,
        };
        await persistMockState(subId, nextState);
        setMockState(nextState);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Flow Mode section.');
      } finally {
        setBusyMessage(null);
      }
    },
    [persistMockState, scope]
  );

  const runFinalEvaluation = useCallback(
    async (stateSnapshot: MockSessionState, subId: string) => {
      setError(null);
      const evaluatingState: MockSessionState = {
        ...stateSnapshot,
        phase: 'evaluating',
      };
      setMockState(evaluatingState);
      await persistMockState(subId, evaluatingState);

      try {
        const evaluation = await evaluateMockSession(evaluatingState);
        const now = Date.now();

        // Save MockDoc to mocks/ collection
        const mockId = await saveMockDoc(scope, {
          kind: evaluatingState.isFullRetest ? 'full_retest' : 'weekly_mock',
          programDay: dayDoc.programDay,
          attempt: dayDoc.attempt,
          dayKey: todayKey,
          startedAt: evaluatingState.examStartedAt ?? now,
          completedAt: now,
          submissionId: subId,
          evaluation,
          ownedVocabCount,
          recentFillersPerMinute: recentFillers,
        });

        // Log discovered writing errors & daily metrics idempotently (never double-count on retry)
        if (!evaluatingState.savedToLogs) {
          if (evaluation.errors.length > 0) {
            const nextDueAt = getDayKeyDueMs(todayKey, 1);
            await addErrorLogsBatch(
              scope,
              evaluation.errors.map((e) => ({
                type: e.type,
                original: e.original,
                sentence: e.sentence,
                corrected: e.corrected,
                explanation: e.explanation,
                source: 'writing',
                context: evaluatingState.isFullRetest
                  ? `Day 30 Full Retest (${e.section})`
                  : `Weekly Mock Day ${dayDoc.programDay} (${e.section})`,
                flow: e.section === 'flow',
                submissionId: subId,
                programDay: dayDoc.programDay,
                attempt: dayDoc.attempt,
                dayKey: todayKey,
                createdAt: now,
                status: 'open',
                correctDays: [],
                lastDrilledAt: null,
                nextDueAt,
              }))
            );
          }

          await upsertDailyMetric(scope, todayKey, {
            addWords: evaluation.totalWordsWritten,
            addErrors: evaluation.errors.length,
            mainTaskScore: evaluation.overallScore,
            errorsPer100Words: evaluation.combinedErrorsPer100Words,
            mainTaskKind: evaluatingState.isFullRetest ? 'full_retest' : 'weekly_mock',
            mainTaskSubmissionId: subId,
            ...(evaluatingState.isFullRetest && evaluation.flowWpm
              ? { flowWpm: evaluation.flowWpm, flowFreezes: evaluation.flowFreezes ?? 0 }
              : {}),
          });
        }

        const finalState: MockSessionState = {
          ...evaluatingState,
          phase: 'report',
          evaluation,
          savedMockId: mockId,
          savedToLogs: true,
        };
        await persistMockState(subId, finalState);

        const allMocks = await getMockDocs(scope);
        setPreviousMock(findPreviousMock(allMocks, mockId));
        setMockState(finalState);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Evaluation failed. Your exam answers are saved — click Retry Grading.'
        );
      }
    },
    [dayDoc.attempt, dayDoc.programDay, ownedVocabCount, persistMockState, recentFillers, scope, todayKey]
  );

  // ============================================================================
  // CX Chat Turn Handling (6 turns inside Section 2)
  // ============================================================================
  const submitCxTurn = useCallback(
    async (timedOut: boolean) => {
      if (!submissionId || !mockState.cxScenario || cxSending) return;
      const replyText = timedOut ? '' : cxDraft.trim();
      if (!timedOut && !replyText) return;

      setCxSending(true);
      setError(null);
      try {
        const elapsedSec = mockState.cxCurrentTurnStartedAt
          ? Math.max(
              1,
              Math.min(
                cxTurnEffectiveLimit,
                Math.round((Date.now() - mockState.cxCurrentTurnStartedAt) / 1000)
              )
            )
          : cxTurnEffectiveLimit;

        const completedTurn: CxChatTurn = {
          turnNumber: mockState.cxCurrentTurnNumber,
          customerMessage: mockState.cxCurrentCustomerMessage,
          customerMoodNow: mockState.cxCurrentCustomerMood,
          agentReply: replyText,
          timedOut,
          replySeconds: timedOut ? cxTurnEffectiveLimit : elapsedSec,
          lookupUsedOnTurn: mockState.cxCurrentTurnPenaltySec > 0,
          wordCount: countWords(replyText),
        };

        const updatedTurns = [...mockState.cxTurns, completedTurn];
        const nextTimeouts = mockState.cxTimeoutsCount + (timedOut ? 1 : 0);

        // Finished all 6 turns -> move directly to Section 3 (Email)
        if (updatedTurns.length >= MOCK_CX_TOTAL_TURNS) {
          const doneCxState: MockSessionState = {
            ...mockState,
            cxTurns: updatedTurns,
            cxTimeoutsCount: nextTimeouts,
            cxCompletedAt: Date.now(),
          };
          setMockState(doneCxState);
          setCxDraft('');
          setCxSending(false);
          await advanceToEmail(doneCxState, submissionId);
          return;
        }

        // Next customer turn
        const nextTurnNumber = updatedTurns.length + 1;
        let nextMsg: string;
        let nextMood: string;
        let nextSummary = mockState.cxRollingSummary;
        let askedSup = mockState.cxAskedForSupervisor;

        if (timedOut) {
          const local = getLocalTimeoutFollowUp(nextTimeouts);
          nextMsg = local.message;
          nextMood = local.moodNow;
          askedSup = askedSup || local.askedForSupervisor;
          nextSummary = `${mockState.cxRollingSummary} Turn ${completedTurn.turnNumber}: Agent timed out.`.trim();
        } else {
          const reply = await generateCxCustomerReply({
            scenario: mockState.cxScenario,
            rollingSummary: mockState.cxRollingSummary,
            recentTurns: updatedTurns,
            nextTurnNumber,
            timeoutsSoFar: nextTimeouts,
            currentMood: mockState.cxCurrentCustomerMood,
          });
          nextMsg = reply.message;
          nextMood = reply.moodNow;
          nextSummary = reply.updatedSummary;
          askedSup = askedSup || reply.askedForSupervisor;
        }

        const nextState: MockSessionState = {
          ...mockState,
          cxTurns: updatedTurns,
          cxCurrentTurnNumber: nextTurnNumber,
          cxCurrentCustomerMessage: nextMsg,
          cxCurrentCustomerMood: nextMood,
          cxCurrentTurnStartedAt: Date.now(),
          cxCurrentTurnPenaltySec: 0,
          cxRollingSummary: nextSummary,
          cxTimeoutsCount: nextTimeouts,
          cxAskedForSupervisor: askedSup,
        };

        await persistMockState(submissionId, nextState);
        setMockState(nextState);
        setCxDraft('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to send CX chat reply.');
      } finally {
        setCxSending(false);
      }
    },
    [
      advanceToEmail,
      cxDraft,
      cxSending,
      cxTurnEffectiveLimit,
      mockState,
      persistMockState,
      submissionId,
    ]
  );

  // Auto-enforce strict timers when any section timer hits 00:00
  useEffect(() => {
    if (!submissionId || busyMessage) return;

    if (mockState.phase === 'error_correction' && ecTimer.isExpired) {
      const key = `ec_${mockState.ecStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        void advanceToCxChat(mockState, submissionId);
      }
    } else if (mockState.phase === 'cx_chat' && !cxSending && cxTimer.isExpired) {
      const key = `cx_${mockState.cxCurrentTurnNumber}_${mockState.cxCurrentTurnStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        void submitCxTurn(true);
      }
    } else if (mockState.phase === 'email' && emailTimer.isExpired) {
      const key = `email_${mockState.emailStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        void advanceToEssay(mockState, submissionId);
      }
    } else if (mockState.phase === 'essay' && essayTimer.isExpired) {
      const key = `essay_${mockState.essayStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        if (mockState.isFullRetest) {
          void advanceToVocabTest(mockState, submissionId);
        } else {
          void runFinalEvaluation({ ...mockState, essayCompletedAt: Date.now() }, submissionId);
        }
      }
    } else if (mockState.phase === 'vocab' && vocabTimer.isExpired) {
      const key = `vocab_${mockState.vocabStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        void advanceToFlowSection(mockState, submissionId);
      }
    } else if (mockState.phase === 'flow' && flowTimer.isExpired) {
      const key = `flow_${mockState.flowStartedAt}`;
      if (autoAdvanceLockRef.current !== key) {
        autoAdvanceLockRef.current = key;
        const words = countWords(mockState.flowText);
        const wpm = Math.round((words / (MOCK_FLOW_LIMIT_SEC / 60)) * 10) / 10;
        void runFinalEvaluation(
          { ...mockState, flowWpm: wpm, flowCompletedAt: Date.now() },
          submissionId
        );
      }
    }
  }, [
    advanceToCxChat,
    advanceToEssay,
    advanceToFlowSection,
    advanceToVocabTest,
    busyMessage,
    cxSending,
    cxTimer.isExpired,
    ecTimer.isExpired,
    emailTimer.isExpired,
    essayTimer.isExpired,
    flowTimer.isExpired,
    mockState,
    runFinalEvaluation,
    submissionId,
    submitCxTurn,
    vocabTimer.isExpired,
  ]);

  // Auto-resume grading if the tab was reloaded while phase === 'evaluating'
  useEffect(() => {
    if (
      submissionId &&
      mockState.phase === 'evaluating' &&
      !mockState.evaluation &&
      !error &&
      !autoResumeEvalRef.current
    ) {
      autoResumeEvalRef.current = true;
      void runFinalEvaluation(mockState, submissionId);
    }
  }, [submissionId, mockState, error, runFinalEvaluation]);

  const handleLookupCrm = async () => {
    if (!submissionId || mockState.cxLookupRevealed || cxSending || cxTimer.isExpired) return;
    const nextState: MockSessionState = {
      ...mockState,
      cxLookupRevealed: true,
      cxCurrentTurnPenaltySec: mockState.cxCurrentTurnPenaltySec + CX_LOOKUP_PENALTY_SEC,
    };
    setMockState(nextState);
    await persistMockState(submissionId, nextState);
  };

  const updateEcAnswer = (itemId: string, patch: Partial<MockErrorCorrectionAnswer>) => {
    setMockState((prev) => {
      const existing = prev.ecAnswers[itemId] ?? { markedCorrect: false, rewrite: '' };
      return {
        ...prev,
        ecAnswers: {
          ...prev.ecAnswers,
          [itemId]: { ...existing, ...patch },
        },
      };
    });
  };

  // Manual completion guards (blocks blank speed-running; timer expiry still auto-advances)
  const ecAnsweredCount = mockState.ecItems.filter((item) => {
    const ans = mockState.ecAnswers[item.id];
    return Boolean(ans && (ans.markedCorrect || ans.rewrite.trim().length > 0));
  }).length;
  const allEcAnswered =
    mockState.ecItems.length > 0 && ecAnsweredCount === mockState.ecItems.length;
  const emailWordCount = countWords(mockState.emailText);
  const emailReady = emailWordCount >= 20;
  const essayWordCount = countWords(mockState.essayText);
  const essayReady = mockState.essayTitle.trim().length > 0 && essayWordCount >= 150;
  const vocabAnsweredCount = mockState.vocabItems.filter(
    (item) => (mockState.vocabSentences[item.vocabId] ?? '').trim().length > 0
  ).length;
  const allVocabAnswered =
    mockState.vocabItems.length > 0 && vocabAnsweredCount === mockState.vocabItems.length;

  if (loadingInit) {
    return (
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-8 text-center">
        <p className="font-mono text-xs text-slate-400">Loading timed exam state...</p>
      </div>
    );
  }

  const currentSectionIndex = sections.findIndex((s) => s.id === mockState.phase);

  return (
    <div className="space-y-6">
      {/* Full-viewport Red Screen-Edge Flash on 3s Idle Freeze in Section 6 Flow Mode */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 border-[6px] border-red-500/85 shadow-[inset_0_0_64px_rgba(239,68,68,0.5)] transition-opacity duration-300 ${
          mockState.phase === 'flow' && flowRedFlash ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {/* Top Exam Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          {mockState.phase === 'brief' || mockState.phase === 'report' ? (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#111824] px-3 text-xs font-medium text-slate-300 hover:text-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Today
            </button>
          ) : (
            <button
              type="button"
              onClick={onBack}
              title="Leaving does NOT pause exam timers. Unfinished mocks leave the day incomplete."
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-950/20 px-3 text-xs font-medium text-red-300 hover:bg-red-950/40"
            >
              <Lock className="h-3.5 w-3.5" />
              Exit (timer keeps running)
            </button>
          )}

          <div>
            <h1 className="text-lg font-semibold text-slate-100">
              {isFullRetest
                ? 'Day 30 Full Retest'
                : `Weekly Timed Mock · Day ${dayDoc.programDay}`}
            </h1>
            <p className="font-mono text-[11px] text-slate-400">
              {isFullRetest ? '6 sections · 90 min' : '4 sections · 75 min'} · No pause · No rewrites
            </p>
          </div>
        </div>

        {/* Section Progress Indicator */}
        {currentSectionIndex >= 0 && (
          <div className="flex items-center gap-1.5 font-mono text-xs">
            {sections.map((sec, idx) => (
              <span
                key={sec.id}
                className={`px-2 py-1 rounded border text-[11px] ${
                  idx < currentSectionIndex
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : idx === currentSectionIndex
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 font-semibold'
                      : 'border-slate-800 bg-[#0A0F19] text-slate-500'
                }`}
              >
                {sec.number}
              </span>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          {mockState.phase === 'evaluating' && submissionId && (
            <button
              type="button"
              onClick={() => void runFinalEvaluation(mockState, submissionId)}
              className="min-h-[38px] rounded-md bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              Retry Grading
            </button>
          )}
        </div>
      )}

      {busyMessage && (
        <div className="flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          <span>{busyMessage}</span>
        </div>
      )}

      {/* ====================================================================
          PHASE 0: BRIEF
         ==================================================================== */}
      {mockState.phase === 'brief' && (
        <div className="space-y-6 rounded-lg border border-slate-800 bg-[#111824] p-6">
          <div className="space-y-2">
            <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
              Strict Exam Protocol
            </p>
            <h2 className="text-xl font-semibold text-slate-100">
              {isFullRetest
                ? 'Day 30 Full Sprint Retest (6 Sections)'
                : `Week ${Math.ceil(dayDoc.programDay / 7)} Timed Mock Exam (4 Sections)`}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
              Every section runs in strict order under wall-clock timers stored in Firestore.
              There is no pause button, no postpone option, and no rewrite loop during the exam.
              If you leave unfinished, today stays incomplete and miss rules apply at 05:00 PKT.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {sections.map((sec) => (
              <div
                key={sec.id}
                className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-100">
                    {sec.number}. {sec.title}
                  </span>
                  <span className="font-mono text-xs text-amber-400">{sec.minutesLabel}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{sec.description}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4">
            <p className="text-xs text-slate-400">
              Paste &amp; spellcheck are disabled on all writing sections.
            </p>
            <button
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={() => void handleBeginExam()}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {busyMessage ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Starting...
                </>
              ) : (
                <>
                  Start Timed Exam
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 1: ERROR CORRECTION (15 sentences, 10 min)
         ==================================================================== */}
      {mockState.phase === 'error_correction' && (
        <div className="space-y-5">
          <SectionTimerBanner
            sectionLabel="Section 1 of"
            totalSections={sections.length}
            title="Error Correction — 15 Sentences"
            instruction="Mark 'Already correct' if a sentence has zero errors; otherwise write the clean American English sentence."
            remainingSec={ecTimer.remainingSec}
          />

          <div className="space-y-3">
            {mockState.ecItems.map((item, idx) => {
              const ans = mockState.ecAnswers[item.id] ?? {
                markedCorrect: false,
                rewrite: '',
              };
              return (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <p className="text-sm text-slate-100 leading-relaxed">
                      <span className="mr-2 font-mono text-xs text-slate-500">
                        {idx + 1}.
                      </span>
                      {item.sentence}
                    </p>
                    <button
                      type="button"
                      disabled={ecTimer.isExpired || Boolean(busyMessage)}
                      onClick={() =>
                        updateEcAnswer(item.id, {
                          markedCorrect: !ans.markedCorrect,
                          rewrite: !ans.markedCorrect ? '' : ans.rewrite,
                        })
                      }
                      className={`min-h-[38px] shrink-0 rounded-md border px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
                        ans.markedCorrect
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-700 bg-[#0A0F19] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {ans.markedCorrect ? 'Marked: Already correct' : 'Already correct'}
                    </button>
                  </div>

                  {!ans.markedCorrect && (
                    <StrictEditor
                      value={ans.rewrite}
                      onChange={(val) => updateEcAnswer(item.id, { rewrite: val })}
                      readOnly={ecTimer.isExpired || Boolean(busyMessage)}
                      placeholder="Type the corrected sentence here..."
                      minRows={2}
                      showWordCount={false}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xs text-slate-400">
              {ecTimer.isExpired
                ? 'Time is up — answers locked. Advance to Section 2.'
                : `${ecAnsweredCount} / ${mockState.ecItems.length} sentences answered`}
            </span>
            <button
              type="button"
              disabled={
                Boolean(busyMessage) ||
                !submissionId ||
                (!allEcAnswered && !ecTimer.isExpired)
              }
              onClick={() => submissionId && void advanceToCxChat(mockState, submissionId)}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Finish Section 1 → Start CX Chat
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 2: CX LIVE CHAT (6 turns, per-reply timer + Look up -10s)
         ==================================================================== */}
      {mockState.phase === 'cx_chat' && mockState.cxScenario && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
                  Section 2 of {sections.length} · CX Live Chat (Turn{' '}
                  {mockState.cxCurrentTurnNumber} / {MOCK_CX_TOTAL_TURNS})
                </p>
                <h2 className="text-base font-semibold text-slate-100">
                  {mockState.cxScenario.customerFirstName} ({mockState.cxScenario.usState}) ·{' '}
                  {mockState.cxScenario.companyName} ({mockState.cxScenario.issue})
                </h2>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={mockState.cxLookupRevealed || cxSending || cxTimer.isExpired}
                  onClick={() => void handleLookupCrm()}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:opacity-50 ${
                    mockState.cxLookupRevealed
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-amber-500/50 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <Database className="h-3.5 w-3.5" />
                  {mockState.cxLookupRevealed ? 'CRM Loaded' : `Look up (-${CX_LOOKUP_PENALTY_SEC}s)`}
                </button>

                <span
                  className={`font-mono text-lg font-semibold tabular-nums ${
                    cxTimer.remainingSec <= 15 ? 'text-red-400' : 'text-amber-400'
                  }`}
                >
                  {formatTimerMMSS(cxTimer.remainingSec)}
                </span>
              </div>
            </div>

            {/* Per-turn countdown bar */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all duration-500 ${
                  cxTimer.remainingSec <= 15 ? 'bg-red-500' : 'bg-amber-500'
                }`}
                style={{
                  width: `${
                    cxTurnEffectiveLimit > 0
                      ? Math.max(0, Math.min(100, (cxTimer.remainingSec / cxTurnEffectiveLimit) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>

            {mockState.cxLookupRevealed && (
              <div className="rounded-md border border-slate-700 bg-[#0A0F19] p-3 space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
                  CRM Account Facts
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs text-slate-200">
                  {mockState.cxScenario.hiddenFacts.map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Chat Transcript */}
          <div className="rounded-lg border border-slate-800 bg-[#0A0F19] p-4 space-y-3 max-h-[380px] overflow-y-auto">
            {mockState.cxTurns.map((t) => (
              <React.Fragment key={t.turnNumber}>
                <div className="flex justify-start">
                  <div className="max-w-[82%] rounded-lg border border-slate-800 bg-[#141D2B] px-3.5 py-2.5 text-sm text-slate-100">
                    <p className="font-mono text-[10px] text-slate-400 mb-1">
                      {mockState.cxScenario?.customerFirstName} · Turn {t.turnNumber}
                    </p>
                    <p>{t.customerMessage}</p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <div
                    className={`max-w-[82%] rounded-lg px-3.5 py-2.5 text-sm ${
                      t.timedOut
                        ? 'border border-red-500/40 bg-red-950/30 text-red-300 italic'
                        : 'border border-amber-500/30 bg-amber-500/15 text-slate-100'
                    }`}
                  >
                    <p className="font-mono text-[10px] text-slate-400 mb-1">
                      You · {t.replySeconds}s
                    </p>
                    <p>{t.timedOut ? 'Timed out — no reply sent.' : t.agentReply}</p>
                  </div>
                </div>
              </React.Fragment>
            ))}

            {/* Current customer prompt */}
            <div className="flex justify-start">
              <div className="max-w-[85%] rounded-lg border border-amber-500/30 bg-[#141D2B] px-3.5 py-2.5 text-sm text-slate-100">
                <p className="font-mono text-[10px] text-amber-400 mb-1">
                  {mockState.cxScenario.customerFirstName} · Turn{' '}
                  {mockState.cxCurrentTurnNumber} · {mockState.cxCurrentCustomerMood}
                </p>
                <p>{mockState.cxCurrentCustomerMessage}</p>
              </div>
            </div>
            <div ref={chatEndRef} />
          </div>

          {/* Agent Reply Box */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-3">
            <StrictEditor
              value={cxDraft}
              onChange={setCxDraft}
              readOnly={cxSending || cxTimer.isExpired}
              disabled={cxSending || cxTimer.isExpired}
              placeholder="Write your live chat reply directly in natural American English..."
              minRows={3}
            />
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-slate-400">
                Timeouts so far: {mockState.cxTimeoutsCount}
              </span>
              <button
                type="button"
                disabled={cxSending || !cxDraft.trim() || cxTimer.isExpired}
                onClick={() => void submitCxTurn(false)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {cxSending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Customer typing...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Send Reply ({mockState.cxCurrentTurnNumber}/{MOCK_CX_TOTAL_TURNS})
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 3: PROFESSIONAL EMAIL (10 min)
         ==================================================================== */}
      {mockState.phase === 'email' && mockState.emailScenario && (
        <div className="space-y-5">
          <SectionTimerBanner
            sectionLabel="Section 3 of"
            totalSections={sections.length}
            title={`Professional Email · ${mockState.emailScenario.title}`}
            instruction={mockState.emailScenario.instructions}
            remainingSec={emailTimer.remainingSec}
          />

          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <div>
              <p className="font-mono uppercase text-slate-500">Recipient</p>
              <p className="text-slate-100 mt-0.5">
                {mockState.emailScenario.recipientName} ({mockState.emailScenario.relationship})
              </p>
            </div>
            <div>
              <p className="font-mono uppercase text-slate-500">Goal</p>
              <p className="text-slate-100 mt-0.5">{mockState.emailScenario.goal}</p>
            </div>
            <div className="sm:col-span-2">
              <p className="font-mono uppercase text-slate-500">Situation</p>
              <p className="text-slate-200 mt-0.5 leading-relaxed">
                {mockState.emailScenario.situation}
              </p>
            </div>
          </div>

          <StrictEditor
            value={mockState.emailText}
            onChange={(val) => setMockState((prev) => ({ ...prev, emailText: val }))}
            readOnly={emailTimer.isExpired || Boolean(busyMessage)}
            placeholder="Subject: ...&#10;&#10;Hi ...,&#10;&#10;Write your email here..."
            minRows={10}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xs text-slate-400">
              {emailTimer.isExpired
                ? 'Time is up — email locked. Advance to Section 4.'
                : emailReady
                  ? `${emailWordCount} words written`
                  : `Write at least 20 words to finish early (${emailWordCount}/20)`}
            </span>
            <button
              type="button"
              disabled={
                Boolean(busyMessage) ||
                !submissionId ||
                (!emailReady && !emailTimer.isExpired)
              }
              onClick={() => submissionId && void advanceToEssay(mockState, submissionId)}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Finish Section 3 → Start PEEL Essay
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 4: PEEL ESSAY (20 min, 200-300 words, title required)
         ==================================================================== */}
      {mockState.phase === 'essay' && mockState.essayScenario && (
        <div className="space-y-5">
          <SectionTimerBanner
            sectionLabel="Section 4 of"
            totalSections={sections.length}
            title={`PEEL Argument Essay · ${mockState.essayScenario.essayDomain ?? 'Debate'}`}
            instruction="Use PEEL structure (Point, Evidence, Explanation, Link). Target 200–300 words. Title required."
            remainingSec={essayTimer.remainingSec}
          />

          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
              Essay Prompt
            </p>
            <p className="text-base font-medium text-slate-100 leading-relaxed">
              {mockState.essayScenario.essayTopic || mockState.essayScenario.instructions}
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="mock-essay-title"
                className="block text-xs font-medium text-slate-300"
              >
                Essay Title (required)
              </label>
              <StrictInput
                id="mock-essay-title"
                value={mockState.essayTitle}
                onChange={(val) => setMockState((prev) => ({ ...prev, essayTitle: val }))}
                readOnly={essayTimer.isExpired || Boolean(busyMessage)}
                placeholder="Write a clear argument title..."
                ariaLabel="Mock essay title"
              />
            </div>

            <StrictEditor
              value={mockState.essayText}
              onChange={(val) => setMockState((prev) => ({ ...prev, essayText: val }))}
              readOnly={essayTimer.isExpired || Boolean(busyMessage)}
              placeholder="Write your 200–300 word PEEL essay directly in English..."
              minRows={13}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xs text-slate-400">
              {essayTimer.isExpired
                ? 'Time is up — essay locked.'
                : !mockState.essayTitle.trim()
                  ? 'Add an essay title + at least 150 words (target 200–300) to finish early.'
                  : essayWordCount < 150
                    ? `Write at least 150 words to finish early (${essayWordCount}/150)`
                    : `${essayWordCount} words · Title set`}
            </span>
            <button
              type="button"
              disabled={
                Boolean(busyMessage) ||
                !submissionId ||
                (!essayReady && !essayTimer.isExpired)
              }
              onClick={() => {
                if (!submissionId) return;
                if (isFullRetest) {
                  void advanceToVocabTest(mockState, submissionId);
                } else {
                  void runFinalEvaluation(
                    { ...mockState, essayCompletedAt: Date.now() },
                    submissionId
                  );
                }
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {isFullRetest
                ? 'Finish Section 4 → Start Vocab Test'
                : 'Finish Exam & Grade All Sections'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 5 (DAY 30 ONLY): 10-ITEM PRODUCTIVE VOCAB TEST (10 min)
         ==================================================================== */}
      {mockState.phase === 'vocab' && (
        <div className="space-y-5">
          <SectionTimerBanner
            sectionLabel="Section 5 of"
            totalSections={sections.length}
            title="Productive Vocabulary Test — 10 Phrases"
            instruction="Write one original, natural American English sentence for each phrase. Do not copy book examples."
            remainingSec={vocabTimer.remainingSec}
          />

          <div className="space-y-3">
            {mockState.vocabItems.map((item, idx) => (
              <div
                key={item.vocabId}
                className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-amber-300">
                    {idx + 1}. {item.phrase}
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500">
                    {item.register}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{item.meaning}</p>
                <StrictEditor
                  value={mockState.vocabSentences[item.vocabId] ?? ''}
                  onChange={(val) =>
                    setMockState((prev) => ({
                      ...prev,
                      vocabSentences: { ...prev.vocabSentences, [item.vocabId]: val },
                    }))
                  }
                  readOnly={vocabTimer.isExpired || Boolean(busyMessage)}
                  placeholder={`Use "${item.phrase}" in an original sentence...`}
                  minRows={2}
                  showWordCount={false}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xs text-slate-400">
              {vocabTimer.isExpired
                ? 'Time is up — vocab answers locked. Advance to Section 6.'
                : `${vocabAnsweredCount} / ${mockState.vocabItems.length} sentences written`}
            </span>
            <button
              type="button"
              disabled={
                Boolean(busyMessage) ||
                !submissionId ||
                (!allVocabAnswered && !vocabTimer.isExpired)
              }
              onClick={() =>
                submissionId && void advanceToFlowSection(mockState, submissionId)
              }
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Finish Section 5 → Start 5-Min Flow Mode
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SECTION 6 (DAY 30 ONLY): 5-MIN FLOW MODE
         ==================================================================== */}
      {mockState.phase === 'flow' && (
        <div className="space-y-5">
          <SectionTimerBanner
            sectionLabel="Section 6 of"
            totalSections={sections.length}
            title="5-Minute Flow Mode (Rapid Direct English)"
            instruction="Backspace & Delete disabled. Keep typing — pausing for 3 seconds counts a freeze."
            remainingSec={flowTimer.remainingSec}
          />

          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
                Flow Topic
              </p>
              <p className="text-base font-medium text-slate-100">
                {mockState.flowTopicPrompt}
              </p>
            </div>
            <div className="flex gap-5 font-mono text-xs tabular-nums">
              <div>
                <p className="text-slate-500">Words</p>
                <p className="text-lg font-semibold text-slate-100">
                  {countWords(mockState.flowText)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Freezes</p>
                <p
                  className={`text-lg font-semibold ${
                    mockState.flowFreezes > 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {mockState.flowFreezes}
                </p>
              </div>
            </div>
          </div>

          <StrictEditor
            value={mockState.flowText}
            onChange={(val) => setMockState((prev) => ({ ...prev, flowText: val }))}
            readOnly={flowTimer.isExpired || Boolean(busyMessage)}
            disableBackspace
            idleWarningSec={3}
            onIdleFreeze={handleFlowIdleFreeze}
            placeholder="Keep moving forward in English without stopping or editing..."
            minRows={12}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-xs text-slate-400">
              {flowTimer.isExpired
                ? '5:00 complete — Flow Mode locked.'
                : 'Flow Mode runs the full 5:00 and auto-submits at 00:00.'}
            </span>
            <button
              type="button"
              disabled={!submissionId || !flowTimer.isExpired || Boolean(busyMessage)}
              onClick={() => {
                if (!submissionId || !flowTimer.isExpired) return;
                const wpm =
                  Math.round(
                    (countWords(mockState.flowText) / (MOCK_FLOW_LIMIT_SEC / 60)) * 10
                  ) / 10;
                void runFinalEvaluation(
                  { ...mockState, flowWpm: wpm, flowCompletedAt: Date.now() },
                  submissionId
                );
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {flowTimer.isExpired
                ? 'Submit & Grade Everything'
                : 'Locked until 00:00'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          EVALUATING SPINNER
         ==================================================================== */}
      {mockState.phase === 'evaluating' && !error && (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-10 text-center space-y-3">
          <Loader2 className="mx-auto h-7 w-7 animate-spin text-amber-400" />
          <h2 className="text-base font-semibold text-slate-100">
            Grading all {sections.length} sections...
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Your exam answers are already saved to Firestore. Gemini is evaluating every
            section and measuring your combined error rate.
          </p>
        </div>
      )}

      {/* ====================================================================
          FINAL REPORT SCREEN
         ==================================================================== */}
      {mockState.phase === 'report' && mockState.evaluation && (
        <MockReportView
          isFullRetest={isFullRetest}
          evaluation={mockState.evaluation}
          previousMock={previousMock}
          ownedVocabCount={ownedVocabCount}
          recentFillers={recentFillers}
          completingBlock={completingBlock}
          onComplete={() => void onCompleteMockBlock(mockState.savedMockId ?? submissionId)}
        />
      )}
    </div>
  );
}

function SectionTimerBanner({
  sectionLabel,
  totalSections,
  title,
  instruction,
  remainingSec,
}: {
  sectionLabel: string;
  totalSections: number;
  title: string;
  instruction: string;
  remainingSec: number;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 flex flex-wrap items-center justify-between gap-4">
      <div className="space-y-1 max-w-2xl">
        <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
          {sectionLabel} {totalSections} · Strictly Timed
        </p>
        <h2 className="text-base font-semibold text-slate-100">{title}</h2>
        <p className="text-xs text-slate-400">{instruction}</p>
      </div>
      <div className="flex items-center gap-2 font-mono text-xl font-semibold tabular-nums">
        <Clock
          className={`h-4 w-4 ${remainingSec <= 60 ? 'text-red-400' : 'text-amber-400'}`}
        />
        <span className={remainingSec <= 60 ? 'text-red-400' : 'text-amber-400'}>
          {formatTimerMMSS(remainingSec)}
        </span>
      </div>
    </div>
  );
}

function MockReportView({
  isFullRetest,
  evaluation,
  previousMock,
  ownedVocabCount,
  recentFillers,
  completingBlock,
  onComplete,
}: {
  isFullRetest: boolean;
  evaluation: NonNullable<MockSessionState['evaluation']>;
  previousMock: MockDoc | null;
  ownedVocabCount: number;
  recentFillers: number | null;
  completingBlock: boolean;
  onComplete: () => void;
}) {
  const baselineErrRate = seed.baseline.chatgptExam.metrics.essayErrorsPer100Words;
  const errDeltaFromBaseline =
    Math.round((evaluation.combinedErrorsPer100Words - baselineErrRate) * 10) / 10;
  const scoreDeltaFromPrev = previousMock
    ? evaluation.overallScore - previousMock.evaluation.overallScore
    : null;

  const day1VsDay30Rows = isFullRetest
    ? buildDay1VsDay30Rows({
        evaluation,
        ownedVocabCount,
        recentFillersPerMinute: recentFillers,
      })
    : [];

  return (
    <div className="space-y-6">
      {/* External Retest Reminder Banner on Day 30 */}
      {isFullRetest && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-5 flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-amber-200">
              Don&apos;t forget your two external Day 30 retests today
            </h2>
            <p className="text-xs text-slate-200 leading-relaxed">
              To verify your 30-day sprint against your exact Day 1 baseline (EF SET 66/100 B2
              &amp; ChatGPT Exam B1+ productive), retake both the{' '}
              <span className="font-semibold text-amber-300">EF SET 50-min test</span> and the{' '}
              <span className="font-semibold text-amber-300">ChatGPT diagnostic exam</span> today.
            </p>
          </div>
        </div>
      )}

      {/* Overall Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-4">
          <p className="font-mono text-[11px] uppercase text-slate-500">Overall Score</p>
          <p className="mt-1 font-mono text-3xl font-semibold text-amber-400 tabular-nums">
            {evaluation.overallScore}
            <span className="text-sm text-slate-500">/100</span>
          </p>
          {scoreDeltaFromPrev !== null && (
            <p
              className={`mt-1 inline-flex items-center gap-1 font-mono text-xs ${
                scoreDeltaFromPrev >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {scoreDeltaFromPrev >= 0 ? (
                <TrendingUp className="h-3.5 w-3.5" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5" />
              )}
              {scoreDeltaFromPrev >= 0 ? '+' : ''}
              {scoreDeltaFromPrev} vs previous mock
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#111824] p-4">
          <p className="font-mono text-[11px] uppercase text-slate-500">Errors / 100w</p>
          <p className="mt-1 font-mono text-3xl font-semibold text-slate-100 tabular-nums">
            {evaluation.combinedErrorsPer100Words}
          </p>
          <p
            className={`mt-1 font-mono text-xs ${
              errDeltaFromBaseline <= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {errDeltaFromBaseline <= 0 ? '' : '+'}
            {errDeltaFromBaseline} vs Day 1 ({baselineErrRate})
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#111824] p-4">
          <p className="font-mono text-[11px] uppercase text-slate-500">Error Correction</p>
          <p className="mt-1 font-mono text-3xl font-semibold text-slate-100 tabular-nums">
            {evaluation.errorCorrectionCorrectCount}/15
          </p>
          <p className="mt-1 font-mono text-xs text-slate-400">
            Baseline: {seed.baseline.chatgptExam.metrics.grammarErrorCorrection}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#111824] p-4">
          <p className="font-mono text-[11px] uppercase text-slate-500">Total Output</p>
          <p className="mt-1 font-mono text-3xl font-semibold text-slate-100 tabular-nums">
            {evaluation.totalWordsWritten}
            <span className="text-sm text-slate-500">w</span>
          </p>
          <p className="mt-1 font-mono text-xs text-slate-400">
            CX avg {evaluation.cxChatAvgReplySeconds}s · {evaluation.cxChatTimeouts} timeout
            {evaluation.cxChatTimeouts === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* Per-Section Scores & Notes */}
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-100">Section Breakdown</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SectionScoreRow
            label="1. Error Correction"
            score={evaluation.sectionScores.errorCorrection}
            note={evaluation.sectionNotes.errorCorrection}
          />
          <SectionScoreRow
            label="2. CX Live Chat (6 turns)"
            score={evaluation.sectionScores.cxChat}
            note={evaluation.sectionNotes.cxChat}
          />
          <SectionScoreRow
            label="3. Professional Email"
            score={evaluation.sectionScores.email}
            note={evaluation.sectionNotes.email}
          />
          <SectionScoreRow
            label="4. PEEL Argument Essay"
            score={evaluation.sectionScores.essay}
            note={evaluation.sectionNotes.essay}
          />
          {isFullRetest && evaluation.sectionScores.vocab !== null && (
            <SectionScoreRow
              label={`5. Productive Vocab (${evaluation.vocabPassedCount ?? 0}/10)`}
              score={evaluation.sectionScores.vocab ?? 0}
              note={evaluation.sectionNotes.vocab ?? ''}
            />
          )}
          {isFullRetest && evaluation.sectionScores.flow !== null && (
            <SectionScoreRow
              label={`6. Flow Mode (${evaluation.flowWpm ?? 0} WPM · ${evaluation.flowFreezes ?? 0} freezes)`}
              score={evaluation.sectionScores.flow ?? 0}
              note={evaluation.sectionNotes.flow ?? ''}
            />
          )}
        </div>
      </div>

      {/* Day 1 vs Day 30 Comparison Table (Full Retest Only) */}
      {isFullRetest && (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-4">
          <div className="space-y-1">
            <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
              30-Day Sprint Proof
            </p>
            <h3 className="text-base font-semibold text-slate-100">
              Day 1 vs Day 30 Comparison
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 font-mono text-[11px] uppercase text-slate-500">
                  <th className="py-2 pr-4">Metric</th>
                  <th className="py-2 pr-4">Day 1 Baseline</th>
                  <th className="py-2 pr-4">Day 30 Result</th>
                  <th className="py-2 pr-4">Day 30 Target</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {day1VsDay30Rows.map((row) => (
                  <tr key={row.metric}>
                    <td className="py-2.5 pr-4 font-medium text-slate-100">{row.metric}</td>
                    <td className="py-2.5 pr-4 font-mono text-slate-400">{row.day1Baseline}</td>
                    <td className="py-2.5 pr-4 font-mono font-semibold text-slate-100">
                      {row.day30Result}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-slate-400">{row.day30Target}</td>
                    <td className="py-2.5 font-mono">
                      {row.metTarget === true ? (
                        <span className="text-emerald-400 font-semibold">Met</span>
                      ) : row.metTarget === false ? (
                        <span className="text-amber-400">Keep pushing</span>
                      ) : (
                        <span className="text-slate-500">Pending</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CEFR Estimate Per Skill With Evidence (Full Retest Only) */}
      {isFullRetest && evaluation.cefrBySkill && evaluation.cefrBySkill.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-100">
            Estimated CEFR by Skill (Evidence-Backed)
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {evaluation.cefrBySkill.map((item) => (
              <div
                key={item.skill}
                className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">{item.skill}</span>
                  <span className="font-mono text-sm font-semibold text-amber-400">
                    {item.cefr}
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{item.evidence}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top 5 Error Patterns */}
      {evaluation.topErrorPatterns.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">Top 5 Error Patterns</h3>
          <div className="divide-y divide-slate-800/70">
            {evaluation.topErrorPatterns.map((pat, idx) => (
              <div
                key={`${pat.type}_${idx}`}
                className="py-2.5 flex items-baseline justify-between gap-4 text-xs"
              >
                <div className="space-y-0.5">
                  <span className="font-mono font-semibold text-amber-300 uppercase">
                    {pat.type.replace('_', ' ')}
                  </span>
                  <p className="text-slate-300">{pat.summary}</p>
                </div>
                <span className="font-mono text-slate-400 shrink-0">{pat.count}×</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Complete Mock Block CTA */}
      <div className="flex justify-end">
        <button
          type="button"
          disabled={completingBlock}
          onClick={onComplete}
          className="min-h-[48px] inline-flex items-center gap-2 rounded-md bg-emerald-500 px-6 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" />
          {completingBlock
            ? 'Saving completion...'
            : isFullRetest
              ? 'Complete Day 30 Full Retest'
              : 'Complete Weekly Mock'}
        </button>
      </div>
    </div>
  );
}

function SectionScoreRow({
  label,
  score,
  note,
}: {
  label: string;
  score: number;
  note: string;
}) {
  return (
    <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-100">{label}</span>
        <span
          className={`font-mono text-sm font-semibold tabular-nums ${
            score >= 80 ? 'text-emerald-400' : score >= 65 ? 'text-amber-400' : 'text-red-400'
          }`}
        >
          {score}/100
        </span>
      </div>
      <p className="text-xs text-slate-400 leading-relaxed">{note}</p>
    </div>
  );
}
