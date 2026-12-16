import { callGemini } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import { FLOW_TOPICS } from '../data/flowTopics';
import { seed } from '../data/seed';
import type {
  ErrorLogDoc,
  ErrorTypeId,
  MockDoc,
  MockErrorCorrectionGenerateResult,
  MockErrorCorrectionItem,
  MockEvaluationResult,
  MockPhase,
  MockSessionState,
  MockVocabTestItem,
  VocabProgressDoc,
} from '../data/types';
import { computeCxObjectiveMetrics } from './cxChat';
import { isCopiedFromExample } from './vocab';

export const MOCK_EC_LIMIT_SEC = 10 * 60;
export const MOCK_CX_TOTAL_TURNS = 6;
export const MOCK_EMAIL_LIMIT_SEC = 10 * 60;
export const MOCK_ESSAY_LIMIT_SEC = 20 * 60;
export const MOCK_VOCAB_LIMIT_SEC = 10 * 60;
export const MOCK_FLOW_LIMIT_SEC = 5 * 60;

export interface MockSectionMeta {
  id: Exclude<MockPhase, 'brief' | 'evaluating' | 'report'>;
  number: number;
  title: string;
  minutesLabel: string;
  description: string;
}

export function getMockSectionOrder(isFullRetest: boolean): MockSectionMeta[] {
  const base: MockSectionMeta[] = [
    {
      id: 'error_correction',
      number: 1,
      title: 'Error Correction',
      minutesLabel: '10 min',
      description: '15 sentences weighted to your top errors (some already correct).',
    },
    {
      id: 'cx_chat',
      number: 2,
      title: 'CX Live Chat',
      minutesLabel: '6 turns',
      description: 'US customer support chat under strict per-reply timers + Look up (-10s).',
    },
    {
      id: 'email',
      number: 3,
      title: 'Professional Email',
      minutesLabel: '10 min',
      description: 'Clear, natural American workplace email under strict time pressure.',
    },
    {
      id: 'essay',
      number: 4,
      title: 'PEEL Argument Essay',
      minutesLabel: '20 min',
      description: 'Debatable abstract topic, PEEL structure, 200–300 words, title required.',
    },
  ];

  if (!isFullRetest) return base;

  return [
    ...base,
    {
      id: 'vocab',
      number: 5,
      title: 'Productive Vocab Test',
      minutesLabel: '10 min',
      description: '10 items from your owned & practicing vocabulary used in original sentences.',
    },
    {
      id: 'flow',
      number: 6,
      title: '5-Minute Flow Mode',
      minutesLabel: '5 min',
      description: 'No backspace, no delete, 3-second freeze detection, WPM measured live.',
    },
  ];
}

export function createInitialMockSessionState(isFullRetest: boolean): MockSessionState {
  return {
    phase: 'brief',
    isFullRetest,
    examStartedAt: null,
    ecItems: [],
    ecAnswers: {},
    ecStartedAt: null,
    ecCompletedAt: null,
    cxScenario: null,
    cxTurns: [],
    cxCurrentTurnNumber: 1,
    cxCurrentCustomerMessage: '',
    cxCurrentCustomerMood: '',
    cxCurrentTurnStartedAt: null,
    cxCurrentTurnPenaltySec: 0,
    cxLookupRevealed: false,
    cxRollingSummary: '',
    cxTimeoutsCount: 0,
    cxAskedForSupervisor: false,
    cxCompletedAt: null,
    emailScenario: null,
    emailText: '',
    emailStartedAt: null,
    emailCompletedAt: null,
    essayScenario: null,
    essayTitle: '',
    essayText: '',
    essayStartedAt: null,
    essayCompletedAt: null,
    vocabItems: [],
    vocabSentences: {},
    vocabStartedAt: null,
    vocabCompletedAt: null,
    flowTopicId: null,
    flowTopicPrompt: null,
    flowText: '',
    flowFreezes: 0,
    flowWpm: null,
    flowStartedAt: null,
    flowCompletedAt: null,
    evaluation: null,
    savedMockId: null,
    savedToLogs: false,
  };
}

/**
 * Generates 15 error-correction sentences weighted to the user's top error types from errors/
 * and personal calque profile (1 Gemini call).
 */
export async function generateMockErrorCorrectionItems(
  allErrors: ErrorLogDoc[]
): Promise<MockErrorCorrectionItem[]> {
  const counts = new Map<ErrorTypeId, number>();
  for (const err of allErrors) {
    if (err.type === 'disfluency') continue;
    counts.set(err.type, (counts.get(err.type) ?? 0) + 1);
  }

  const topTypes = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([type, count]) => ({ type, count }));

  const fallbackTypes: { type: ErrorTypeId; count: number }[] = [
    { type: 'articles', count: 20 },
    { type: 'word_choice', count: 14 },
    { type: 'calques', count: 11 },
    { type: 'prepositions', count: 10 },
    { type: 'tense_aspect', count: 9 },
  ];

  const sampleCalques = seed.calqueBank.slice(0, 10).map((c) => ({
    wrong: c.wrong,
    right: c.right,
  }));

  const userContent = JSON.stringify(
    {
      weightedTopErrorTypes: topTypes.length > 0 ? topTypes : fallbackTypes,
      referenceUrduCalques: sampleCalques,
      requiredCount: 15,
      alreadyCorrectSentenceCount: '3 or 4',
    },
    null,
    2
  );

  const res = await callGemini<MockErrorCorrectionGenerateResult>({
    task: PROMPTS.mockErrorCorrectionGenerate.task,
    systemInstruction: PROMPTS.mockErrorCorrectionGenerate.systemInstruction,
    userContent,
    responseSchema: PROMPTS.mockErrorCorrectionGenerate.responseSchema,
    temperature: PROMPTS.mockErrorCorrectionGenerate.temperature,
    validate: PROMPTS.mockErrorCorrectionGenerate.validate,
  });

  return res.items.slice(0, 15).map((item, idx) => ({
    ...item,
    id: item.id || `ec_${idx + 1}`,
  }));
}

/**
 * Picks 10 productive vocabulary test items for Day 30 Full Retest from
 * owned and practicing items first, falling back to learning / priority if fewer than 10 exist.
 */
export function selectRetestVocabItems(
  vocabProgress: Record<string, VocabProgressDoc>,
  count: number = 10
): MockVocabTestItem[] {
  const owned: MockVocabTestItem[] = [];
  const practicing: MockVocabTestItem[] = [];
  const learning: MockVocabTestItem[] = [];
  const priorityFallback: MockVocabTestItem[] = [];

  for (const v of seed.vocab) {
    const entry: MockVocabTestItem = {
      vocabId: v.id,
      phrase: v.p,
      register: v.r,
      meaning: v.m,
      example: v.ex,
    };
    const st = vocabProgress[v.id]?.status ?? 'new';
    if (st === 'owned') owned.push(entry);
    else if (st === 'practicing') practicing.push(entry);
    else if (st === 'learning') learning.push(entry);
    else if (v.priority || v.ch === 0) priorityFallback.push(entry);
  }

  const combined = [...owned, ...practicing, ...learning, ...priorityFallback];
  const deduped: MockVocabTestItem[] = [];
  const seen = new Set<string>();
  for (const item of combined) {
    if (seen.has(item.vocabId)) continue;
    seen.add(item.vocabId);
    deduped.push(item);
    if (deduped.length >= count) break;
  }
  return deduped;
}

export function pickRetestFlowTopic(usedTopicIds: string[]): {
  id: string;
  prompt: string;
} {
  const used = new Set(usedTopicIds);
  const fresh = FLOW_TOPICS.find((t) => !used.has(t.id));
  const chosen = fresh ?? FLOW_TOPICS[FLOW_TOPICS.length - 1];
  return { id: chosen.id, prompt: chosen.prompt };
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Grades the entire Weekly Mock (4 sections) or Day 30 Full Retest (6 sections) in ONE Gemini call
 * while enforcing objectively measured word counts, WPM, freezes, timeouts, and CX reply seconds.
 */
export async function evaluateMockSession(
  state: MockSessionState
): Promise<MockEvaluationResult> {
  const cxObjective = computeCxObjectiveMetrics(state.cxTurns);
  const emailWords = countWords(state.emailText);
  const essayWords = countWords(state.essayText);
  const flowWords = state.isFullRetest ? countWords(state.flowText) : 0;
  const totalWordsWritten = cxObjective.totalWords + emailWords + essayWords + flowWords;

  const ecPayload = state.ecItems.map((item) => {
    const ans = state.ecAnswers[item.id];
    return {
      id: item.id,
      sentence: item.sentence,
      isActuallyCorrect: item.isCorrect,
      referenceCorrection: item.corrected,
      errorType: item.errorType,
      learnerMarkedAlreadyCorrect: ans?.markedCorrect ?? false,
      learnerRewrite: ans?.rewrite?.trim() ?? '',
    };
  });

  const cxPayload = {
    scenario: state.cxScenario,
    measuredMetrics: cxObjective,
    turns: state.cxTurns.map((t) => ({
      turnNumber: t.turnNumber,
      customer: t.customerMessage,
      agent: t.timedOut ? '[TIMED OUT - NO REPLY]' : t.agentReply,
      timedOut: t.timedOut,
      replySeconds: t.replySeconds,
      lookupUsed: t.lookupUsedOnTurn,
    })),
  };

  const payload: Record<string, unknown> = {
    isFullRetest: state.isFullRetest,
    totalWordsWritten,
    section1_errorCorrection: ecPayload,
    section2_cxChat: cxPayload,
    section3_email: {
      scenario: state.emailScenario,
      wordCount: emailWords,
      learnerEmail: state.emailText,
    },
    section4_essay: {
      scenario: state.essayScenario,
      title: state.essayTitle,
      wordCount: essayWords,
      targetWords: '200-300',
      learnerEssay: state.essayText,
    },
  };

  let maxEligibleVocabCount = state.vocabItems.length;
  if (state.isFullRetest) {
    let eligible = 0;
    payload.section5_vocabTest = state.vocabItems.map((v) => {
      const learnerSentence = (state.vocabSentences[v.vocabId] ?? '').trim();
      const localCopyDetected = isCopiedFromExample(learnerSentence, v.example);
      if (learnerSentence.length > 0 && !localCopyDetected) {
        eligible += 1;
      }
      return {
        vocabId: v.vocabId,
        targetPhrase: v.phrase,
        meaning: v.meaning,
        bookExample: v.example,
        learnerSentence,
        localCopyDetected,
      };
    });
    maxEligibleVocabCount = eligible;
    payload.section6_flowMode = {
      topic: state.flowTopicPrompt,
      wordCount: flowWords,
      measuredWpm: state.flowWpm ?? Math.round((flowWords / 5) * 10) / 10,
      measuredFreezes: state.flowFreezes,
      learnerText: state.flowText,
    };
  }

  const raw = await callGemini<MockEvaluationResult>({
    task: PROMPTS.mockEvaluate.task,
    systemInstruction: PROMPTS.mockEvaluate.systemInstruction,
    userContent: JSON.stringify(payload, null, 2),
    responseSchema: PROMPTS.mockEvaluate.responseSchema,
    temperature: PROMPTS.mockEvaluate.temperature,
    validate: PROMPTS.mockEvaluate.validate,
  });

  const clamp100 = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

  const measuredFlowWpm = state.isFullRetest
    ? state.flowWpm ?? Math.round((flowWords / 5) * 10) / 10
    : null;

  const cappedVocabPassedCount =
    state.isFullRetest && typeof raw.vocabPassedCount === 'number'
      ? Math.max(0, Math.min(maxEligibleVocabCount, Math.round(raw.vocabPassedCount)))
      : null;
  const maxVocabScore =
    state.isFullRetest && state.vocabItems.length > 0
      ? Math.round((maxEligibleVocabCount / state.vocabItems.length) * 100)
      : 100;

  return {
    ...raw,
    sectionScores: {
      errorCorrection: clamp100(raw.sectionScores.errorCorrection),
      cxChat: clamp100(raw.sectionScores.cxChat),
      email: clamp100(raw.sectionScores.email),
      essay: clamp100(raw.sectionScores.essay),
      vocab:
        state.isFullRetest && typeof raw.sectionScores.vocab === 'number'
          ? Math.min(maxVocabScore, clamp100(raw.sectionScores.vocab))
          : null,
      flow:
        state.isFullRetest && typeof raw.sectionScores.flow === 'number'
          ? clamp100(raw.sectionScores.flow)
          : null,
    },
    overallScore: clamp100(raw.overallScore),
    combinedErrorsPer100Words: Math.round(raw.combinedErrorsPer100Words * 10) / 10,
    articleErrorsPer100Words: Math.round((raw.articleErrorsPer100Words ?? 0) * 10) / 10,
    errorCorrectionCorrectCount: Math.max(
      0,
      Math.min(15, Math.round(raw.errorCorrectionCorrectCount))
    ),
    cxChatAvgReplySeconds: cxObjective.avgReplySeconds,
    cxChatTimeouts: cxObjective.timeouts,
    flowWpm: measuredFlowWpm,
    flowFreezes: state.isFullRetest ? state.flowFreezes : null,
    vocabPassedCount: cappedVocabPassedCount,
    totalWordsWritten,
    topErrorPatterns: (raw.topErrorPatterns ?? []).slice(0, 5),
    cefrBySkill: state.isFullRetest ? raw.cefrBySkill ?? [] : undefined,
  };
}

export interface Day1VsDay30Row {
  metric: string;
  day1Baseline: string;
  day30Result: string;
  day30Target: string;
  metTarget: boolean | null;
}

export function buildDay1VsDay30Rows(params: {
  evaluation: MockEvaluationResult;
  ownedVocabCount: number;
  recentFillersPerMinute: number | null;
}): Day1VsDay30Row[] {
  const { evaluation, ownedVocabCount, recentFillersPerMinute } = params;
  const base = seed.baseline.chatgptExam.metrics;
  const targets = seed.baseline.day30Targets;

  const flowWpm = evaluation.flowWpm ?? 0;
  const errRate = evaluation.combinedErrorsPer100Words;
  const artRate = evaluation.articleErrorsPer100Words;
  const vocabPassed = evaluation.vocabPassedCount ?? 0;

  return [
    {
      metric: 'Rapid-Write Flow Speed',
      day1Baseline: `${base.rapidWriteWpm} WPM`,
      day30Result: `${flowWpm} WPM (${evaluation.flowFreezes ?? 0} freezes)`,
      day30Target: `>= ${targets.rapidWriteWpm} WPM`,
      metTarget: flowWpm >= targets.rapidWriteWpm,
    },
    {
      metric: 'Errors per 100 Words',
      day1Baseline: `${base.essayErrorsPer100Words} / 100w`,
      day30Result: `${errRate} / 100w`,
      day30Target: `<= ${targets.errorsPer100Words} / 100w`,
      metTarget: errRate <= targets.errorsPer100Words,
    },
    {
      metric: 'Article Errors per 100 Words',
      day1Baseline: '~2.5 / 100w (20+ baseline errors)',
      day30Result: `${artRate} / 100w`,
      day30Target: `<= ${targets.articleErrorsPer100Words} / 100w`,
      metTarget: artRate <= targets.articleErrorsPer100Words,
    },
    {
      metric: 'Grammar Error Correction',
      day1Baseline: base.grammarErrorCorrection,
      day30Result: `${evaluation.errorCorrectionCorrectCount}/15 (${evaluation.sectionScores.errorCorrection}%)`,
      day30Target: '>= 12/15 (80%)',
      metTarget: evaluation.errorCorrectionCorrectCount >= 12,
    },
    {
      metric: 'Productive Vocabulary Test',
      day1Baseline: base.productiveVocab,
      day30Result: `${vocabPassed}/10 (${evaluation.sectionScores.vocab ?? 0}%)`,
      day30Target: '>= 8/10 (80%)',
      metTarget: vocabPassed >= 8,
    },
    {
      metric: 'Owned Vocabulary Bank',
      day1Baseline: '0 owned',
      day30Result: `${ownedVocabCount} owned`,
      day30Target: '>= 60 owned',
      metTarget: ownedVocabCount >= 60,
    },
    {
      metric: 'Speaking Fillers per Minute',
      day1Baseline: `${base.fillersPerMinute} / min`,
      day30Result:
        recentFillersPerMinute !== null ? `${recentFillersPerMinute} / min` : 'Log speaking today',
      day30Target: `<= ${targets.fillersPerMinute} / min`,
      metTarget:
        recentFillersPerMinute !== null
          ? recentFillersPerMinute <= targets.fillersPerMinute
          : null,
    },
    {
      metric: 'CX Live Chat Readiness',
      day1Baseline: 'B1+ Register (7/10)',
      day30Result: `${evaluation.sectionScores.cxChat}/100 (${evaluation.cxChatAvgReplySeconds}s avg)`,
      day30Target: '>= 80/100 & <= 60s avg',
      metTarget:
        evaluation.sectionScores.cxChat >= 80 && evaluation.cxChatAvgReplySeconds <= 60,
    },
  ];
}

export function findPreviousMock(mocks: MockDoc[], currentMockId: string | null): MockDoc | null {
  const prior = mocks.filter((m) => m.id !== currentMockId);
  return prior.length > 0 ? prior[prior.length - 1] : null;
}
