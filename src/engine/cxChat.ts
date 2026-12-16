import { callGemini } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import { getRecentCxScenarioSummaries, type RepoScope } from '../data/repo';
import type {
  CxChatCustomerReply,
  CxChatDiagnosedError,
  CxChatEvaluation,
  CxChatRewriteItem,
  CxChatScenario,
  CxChatTurn,
  RewriteCheckResult,
} from '../data/types';

export const CX_TOTAL_TURNS = 8;
export const CX_LOOKUP_PENALTY_SEC = 10;

/**
 * Per-reply timer for CX Chat Simulator:
 * - Days 1-14: 90 seconds
 * - Days 15-21: 75 seconds
 * - Days 22+: 60 seconds
 */
export function getCxReplyLimitSec(programDay: number): number {
  if (programDay <= 14) return 90;
  if (programDay <= 21) return 75;
  return 60;
}

/**
 * Computes effective per-turn remaining limit after any "Look up" 10s penalty.
 */
export function getEffectiveTurnLimitSec(
  baseLimitSec: number,
  penaltySec: number
): number {
  return Math.max(0, baseLimitSec - Math.max(0, penaltySec));
}

/**
 * Local impatient follow-up when a reply timer runs out (0 Gemini calls).
 * Escalates to asking for a supervisor if ignored twice.
 */
export function getLocalTimeoutFollowUp(timeoutsCount: number): {
  message: string;
  moodNow: string;
  askedForSupervisor: boolean;
} {
  if (timeoutsCount >= 2) {
    return {
      message:
        "Hello? I've been sitting here with no response twice now. Can you please transfer me to a supervisor?",
      moodNow: 'escalated / demanding supervisor',
      askedForSupervisor: true,
    };
  }
  return {
    message: 'Hello? Are you still there? I really need help with this.',
    moodNow: 'impatient',
    askedForSupervisor: false,
  };
}

/**
 * ONE Gemini call (CX_SCENARIO) creating a fresh US support scenario.
 * Passes up to 10 recent scenario summaries so none repeat.
 */
export async function generateCxScenario(scope: RepoScope): Promise<CxChatScenario> {
  const recentScenarios = await getRecentCxScenarioSummaries(scope, 10);

  const userContent = JSON.stringify(
    {
      recentScenariosToAvoid: recentScenarios,
      targetRole: 'ibex US Customer Experience Specialist (live chat support)',
    },
    null,
    2
  );

  return callGemini<CxChatScenario>({
    task: PROMPTS.cxScenario.task,
    systemInstruction: PROMPTS.cxScenario.systemInstruction,
    userContent,
    responseSchema: PROMPTS.cxScenario.responseSchema,
    temperature: PROMPTS.cxScenario.temperature,
    validate: PROMPTS.cxScenario.validate,
  });
}

/**
 * ONE Gemini call (CX_CUSTOMER) for the next customer turn.
 * Sends a short rolling summary + ONLY the last 2 turns to save tokens.
 */
export async function generateCxCustomerReply(params: {
  scenario: CxChatScenario;
  rollingSummary: string;
  recentTurns: CxChatTurn[];
  nextTurnNumber: number;
  timeoutsSoFar: number;
  currentMood: string;
}): Promise<CxChatCustomerReply> {
  const lastTwoTurns = params.recentTurns.slice(-2).map((t) => ({
    turn: t.turnNumber,
    customer: t.customerMessage,
    agent: t.timedOut ? '[AGENT TIMED OUT - NO REPLY]' : t.agentReply,
  }));

  const userContent = JSON.stringify(
    {
      persona: {
        firstName: params.scenario.customerFirstName,
        usState: params.scenario.usState,
        companyName: params.scenario.companyName,
        companyType: params.scenario.companyType,
        issue: params.scenario.issue,
        initialMood: params.scenario.mood,
        currentMood: params.currentMood,
        idealResolution: params.scenario.idealResolution,
      },
      rollingSummarySoFar: params.rollingSummary || 'Chat just started with customer opening message.',
      lastTwoTurns,
      nextTurnNumber: params.nextTurnNumber,
      totalTurns: CX_TOTAL_TURNS,
      timeoutsSoFar: params.timeoutsSoFar,
    },
    null,
    2
  );

  return callGemini<CxChatCustomerReply>({
    task: PROMPTS.cxCustomer.task,
    systemInstruction: PROMPTS.cxCustomer.systemInstruction,
    userContent,
    responseSchema: PROMPTS.cxCustomer.responseSchema,
    temperature: PROMPTS.cxCustomer.temperature,
    validate: PROMPTS.cxCustomer.validate,
  });
}

export function computeCxObjectiveMetrics(turns: CxChatTurn[]): {
  timeouts: number;
  avgReplySeconds: number;
  wpm: number;
  totalWords: number;
} {
  const timeouts = turns.filter((t) => t.timedOut).length;
  const repliedTurns = turns.filter((t) => !t.timedOut);
  const totalWords = repliedTurns.reduce((sum, t) => sum + (t.wordCount ?? 0), 0);
  const totalReplySeconds = repliedTurns.reduce(
    (sum, t) => sum + Math.max(1, t.replySeconds ?? 0),
    0
  );

  const avgReplySeconds =
    repliedTurns.length > 0
      ? Math.round((totalReplySeconds / repliedTurns.length) * 10) / 10
      : 0;

  const wpm =
    totalReplySeconds > 0
      ? Math.round((totalWords / (totalReplySeconds / 60)) * 10) / 10
      : 0;

  return { timeouts, avgReplySeconds, wpm, totalWords };
}

/**
 * Guarantees 2 distinct weakest agent reply turns for the mandatory rewrite step.
 */
export function buildCxRewriteItems(
  turns: CxChatTurn[],
  evaluation: CxChatEvaluation
): CxChatRewriteItem[] {
  const pickedIndices: number[] = [];
  const items: CxChatRewriteItem[] = [];

  const addCandidate = (
    turnIndex: number,
    whyWeak: string,
    betterVersion: string
  ) => {
    if (items.length >= 2) return;
    const clampedIdx = Math.max(0, Math.min(turns.length - 1, turnIndex));
    if (pickedIndices.includes(clampedIdx)) return;
    const turn = turns[clampedIdx];
    if (!turn) return;

    pickedIndices.push(clampedIdx);
    items.push({
      turnIndex: clampedIdx,
      customerPrompt: turn.customerMessage,
      originalReply: turn.timedOut
        ? '(Timed out — no reply sent)'
        : turn.agentReply,
      whyWeak,
      betterVersion,
      draft: '',
      attemptsUsed: 0,
      fixed: false,
      revealed: false,
      lastNote: null,
    });
  };

  // First honor evaluation.weakestReplies
  for (const w of evaluation.weakestReplies ?? []) {
    addCandidate(w.turnIndex, w.why, w.betterVersion);
  }

  // Ensure worstReply is included
  if (evaluation.worstReply) {
    addCandidate(
      evaluation.worstReply.turnIndex,
      evaluation.worstReply.why,
      evaluation.worstReply.betterVersion
    );
  }

  // Fallback: fill up to 2 turns from turns with most errors or timeouts
  if (items.length < 2 && turns.length > 0) {
    const errorCounts = new Map<number, number>();
    for (const err of evaluation.errors) {
      errorCounts.set(err.turnIndex, (errorCounts.get(err.turnIndex) ?? 0) + 1);
    }
    const sortedFallback = turns
      .map((t, idx) => ({
        idx,
        weight: (t.timedOut ? 10 : 0) + (errorCounts.get(idx) ?? 0),
      }))
      .sort((a, b) => b.weight - a.weight);

    for (const cand of sortedFallback) {
      if (items.length >= 2) break;
      const turn = turns[cand.idx];
      addCandidate(
        cand.idx,
        turn.timedOut
          ? 'This turn timed out — write the reply you should have sent.'
          : 'Strengthen empathy, ownership, and natural American phrasing.',
        evaluation.worstReply?.betterVersion ||
          'I completely understand your frustration, and I am taking care of this for you right now.'
      );
    }
  }

  return items;
}

/**
 * ONE Gemini call (CX_EVALUATE) grading all 6 CX dimensions, grammar errors, best/worst/2-weakest replies, and CX framework steps.
 */
export async function evaluateCxChat(
  scenario: CxChatScenario,
  turns: CxChatTurn[]
): Promise<CxChatEvaluation> {
  const objective = computeCxObjectiveMetrics(turns);

  const transcript = turns.map((t, idx) => ({
    turnIndex: idx,
    turnNumber: t.turnNumber,
    customerMessage: t.customerMessage,
    agentReply: t.timedOut ? '[TIMED OUT - NO REPLY SENT]' : t.agentReply,
    timedOut: t.timedOut,
    replySeconds: t.replySeconds,
    lookupUsedOnTurn: t.lookupUsedOnTurn,
  }));

  const userContent = JSON.stringify(
    {
      scenario,
      measuredMetrics: objective,
      transcript,
    },
    null,
    2
  );

  const raw = await callGemini<CxChatEvaluation>({
    task: PROMPTS.cxEvaluate.task,
    systemInstruction: PROMPTS.cxEvaluate.systemInstruction,
    userContent,
    responseSchema: PROMPTS.cxEvaluate.responseSchema,
    temperature: PROMPTS.cxEvaluate.temperature,
    validate: PROMPTS.cxEvaluate.validate,
  });

  const clamp10 = (v: number) => Math.max(0, Math.min(10, Math.round(v * 10) / 10));

  return {
    ...raw,
    scores: {
      empathy: clamp10(raw.scores.empathy),
      ownership: clamp10(raw.scores.ownership),
      clarity: clamp10(raw.scores.clarity),
      accuracy: clamp10(raw.scores.accuracy),
      resolution: clamp10(raw.scores.resolution),
      tone: clamp10(raw.scores.tone),
    },
    overall: Math.max(0, Math.min(100, Math.round(raw.overall))),
    // Enforce objectively measured numbers
    timeouts: objective.timeouts,
    avgReplySeconds: objective.avgReplySeconds,
    wpm: objective.wpm,
  };
}

/**
 * ONE Gemini call (REWRITE_CHECK) grading the 2 weakest CX chat replies together.
 */
export async function checkCxWeakestRewrites(
  rewriteItems: CxChatRewriteItem[],
  allErrors: CxChatDiagnosedError[]
): Promise<RewriteCheckResult> {
  const payload = rewriteItems.map((item) => {
    const turnErrors = allErrors
      .filter((e) => e.turnIndex === item.turnIndex)
      .map((e) => ({
        original: e.original,
        corrected: e.corrected,
        type: e.type,
        explanation: e.explanation,
      }));

    if (turnErrors.length === 0) {
      turnErrors.push({
        original: item.originalReply,
        corrected: item.betterVersion,
        type: 'register_tone',
        explanation: item.whyWeak,
      });
    }

    return {
      sentenceIndex: item.turnIndex,
      originalSentence: `Customer said: "${item.customerPrompt}" | Agent originally wrote: "${item.originalReply}"`,
      errorsFound: turnErrors,
      userRewrite: item.draft.trim(),
    };
  });

  return callGemini<RewriteCheckResult>({
    task: PROMPTS.rewriteCheck.task,
    systemInstruction: PROMPTS.rewriteCheck.systemInstruction,
    userContent: JSON.stringify({ items: payload }, null, 2),
    responseSchema: PROMPTS.rewriteCheck.responseSchema,
    temperature: PROMPTS.rewriteCheck.temperature,
    validate: PROMPTS.rewriteCheck.validate,
  });
}
