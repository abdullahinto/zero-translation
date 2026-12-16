import { callGemini } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import { seed } from '../data/seed';
import type {
  CalqueItem,
  ErrorLogDoc,
  ErrorTypeId,
  GymCheckResult,
  GymGenerateResult,
  GymItem,
} from '../data/types';
import { getDayKeyDueMs, getDayKeyStartMs, getSprintWeekForDay } from './day';

/**
 * Turns Abdullah's 12 diagnosed personal Urdu calques (seed.personalCalques)
 * into realistic wrong-sentence drills for Error Gym Round 2.
 */
export const PERSONAL_CALQUE_ITEMS: CalqueItem[] = [
  {
    id: 'pc01',
    wrong: 'I will take a start on my new automation project tomorrow morning.',
    right: "I'll get started on my new automation project tomorrow morning.",
    why: '"take a start" is a literal Urdu calque. Use "start" or "get started."',
  },
  {
    id: 'pc02',
    wrong: 'The small business was in the loss because they missed too many customer calls.',
    right: 'The small business was losing money because they missed too many customer calls.',
    why: '"in the loss" is an Urdu calque. Use "losing money" or "operating at a loss."',
  },
  {
    id: 'pc03',
    wrong: 'He was speaking lie about why the delivery arrived late.',
    right: 'He was telling a lie about why the delivery arrived late.',
    why: 'In English you "tell a lie" and "tell the truth," never "speak lie."',
  },
  {
    id: 'pc04',
    wrong: "I finished my today's work before 6 PM so I could practice English.",
    right: "I finished today's work before 6 PM so I could practice English.",
    why: 'Do not stack "my" before "today\'s." Use "my work today" or "today\'s work."',
  },
  {
    id: 'pc05',
    wrong: 'I have two mock interviews scheduled in this week.',
    right: 'I have two mock interviews scheduled this week.',
    why: 'Drop "in" before "this week," "next week," or "last week."',
  },
  {
    id: 'pc06',
    wrong: 'I built the entire 35-node n8n workflow all by alone.',
    right: 'I built the entire 35-node n8n workflow all by myself.',
    why: 'Use "all alone" or "all by myself," never "all by alone."',
  },
  {
    id: 'pc07',
    wrong: 'On nights of Sundays, I usually review my weekly error log.',
    right: 'On Sunday nights, I usually review my weekly error log.',
    why: 'Use "Sunday nights" instead of "nights of Sundays."',
  },
  {
    id: 'pc08',
    wrong: 'The customer joked that he almost got a heart stroke when he saw the duplicate charge.',
    right: 'The customer joked that he almost had a heart attack when he saw the duplicate charge.',
    why: 'English uses "have a heart attack" or "have a stroke," never "get a heart stroke."',
  },
  {
    id: 'pc09',
    wrong: 'From the past two years, I have been building workflow automations.',
    right: 'For the past two years, I have been building workflow automations.',
    why: 'Use "for" with durations like "the past two years," not "from."',
  },
  {
    id: 'pc10',
    wrong: "I'm in the very need of a quiet space before my interview starts.",
    right: 'I really need a quiet space before my interview starts.',
    why: '"in the very need of" is an Urdu transfer. Say "really need" or "in urgent need of."',
  },
  {
    id: 'pc11',
    wrong: 'This quick verification step is gonna not take more than two minutes.',
    right: 'This quick verification step is not going to take more than two minutes.',
    why: '"not" goes before "going to" ("is not going to take" / "isn\'t going to take").',
  },
  {
    id: 'pc12',
    wrong: 'Let us discuss about your billing issue so we can resolve it right away.',
    right: "Let's discuss your billing issue so we can resolve it right away.",
    why: '"discuss" takes a direct object with no "about."',
  },
];

export const ALL_CALQUE_ITEMS: CalqueItem[] = [
  ...PERSONAL_CALQUE_ITEMS,
  ...seed.calqueBank,
];

const ERROR_PRIORITY_MAP = new Map<string, number>(
  seed.errorTypes.map((e) => [e.id, e.priority])
);

export function getErrorTypePriority(type: string): number {
  return ERROR_PRIORITY_MAP.get(type) ?? 99;
}

/**
 * Checks whether a timestamp `nextDueAt` is due on `todayKey`.
 * Compares against `todayKey` UTC midnight (so Test Mode fake dates work cleanly)
 * and falls back to `nowMs` for any legacy real-clock timestamps from earlier sessions.
 */
export function isTimestampDueOnDay(
  nextDueAt: number | null | undefined,
  todayKey: string,
  nowMs: number = Date.now()
): boolean {
  if (nextDueAt == null) return true;
  const dayStartMs = getDayKeyStartMs(todayKey);
  if (nextDueAt <= dayStartMs) return true;
  // Handle legacy Phase 2 timestamps that were stored as wall-clock ms inside today
  const nextDayStartMs = getDayKeyDueMs(todayKey, 1);
  if (nextDueAt < nextDayStartMs && nextDueAt <= nowMs) return true;
  return false;
}

/**
 * Round 1: My Mistakes (up to 6 items).
 * Filters open/practicing errors with nextDueAt <= today, ordered by error-type priority
 * (seed.errorTypes.priority asc) then by age (oldest createdAt first).
 */
export function selectRound1DueErrors(
  allErrors: ErrorLogDoc[],
  todayKey: string,
  maxItems: number = 6,
  nowMs: number = Date.now()
): GymItem[] {
  const due = allErrors
    .filter(
      (err) =>
        Boolean(err.id) &&
        (err.status === 'open' || err.status === 'practicing') &&
        isTimestampDueOnDay(err.nextDueAt, todayKey, nowMs)
    )
    .sort((a, b) => {
      const pa = getErrorTypePriority(a.type);
      const pb = getErrorTypePriority(b.type);
      if (pa !== pb) return pa - pb;
      return (a.createdAt ?? 0) - (b.createdAt ?? 0);
    })
    .slice(0, maxItems);

  return due.map((err, idx) => {
    const promptSentence =
      err.sentence && err.sentence.trim().length >= err.original.trim().length
        ? err.sentence.trim()
        : err.original.trim();
    return {
      itemId: `r1_${idx + 1}_${err.id}`,
      round: 1,
      errorType: err.type,
      format: 'fix_sentence',
      prompt: promptSentence,
      context: err.flow ? 'From your Flow Mode write' : 'From your error log',
      sourceErrorId: err.id,
      expectedAnswerHint: err.corrected,
    };
  });
}

/**
 * Round 2: Calque Bank (4 items).
 * Selects the next unseen items from personalCalques + seed.calqueBank.
 * Wraps smoothly once all items have been seen.
 */
export function selectRound2Calques(
  seenCalqueIds: string[],
  count: number = 4
): GymItem[] {
  const seenSet = new Set(seenCalqueIds);
  let unseen = ALL_CALQUE_ITEMS.filter((item) => !seenSet.has(item.id));

  if (unseen.length < count) {
    const remainder = ALL_CALQUE_ITEMS.filter((item) => seenSet.has(item.id));
    unseen = [...unseen, ...remainder];
  }

  const picked = unseen.slice(0, count);
  return picked.map((item, idx) => ({
    itemId: `r2_${idx + 1}_${item.id}`,
    round: 2,
    errorType: 'calques',
    format: 'fix_sentence',
    prompt: item.wrong,
    context: item.id.startsWith('pc')
      ? 'Your personal Urdu calque'
      : 'Urdu-to-English calque bank',
    calqueId: item.id,
    expectedAnswerHint: item.right,
  }));
}

export function getFocusErrorsForProgramDay(programDay: number): ErrorTypeId[] {
  const week = getSprintWeekForDay(programDay);
  if (week && week.focusErrors.length > 0 && !week.focusErrors.includes('all')) {
    return week.focusErrors as ErrorTypeId[];
  }
  return ['articles', 'calques', 'prepositions', 'tense_aspect'];
}

/**
 * Round 3: Focus Drills (5 items) via ONE Gemini call (GYM_GENERATE).
 */
export async function generateRound3FocusDrills(
  programDay: number
): Promise<GymItem[]> {
  const focusErrors = getFocusErrorsForProgramDay(programDay);
  const focusDetails = focusErrors.map((id) => {
    const def = seed.errorTypes.find((e) => e.id === id);
    return {
      id,
      label: def?.label ?? id,
      description: def?.description ?? '',
    };
  });

  const userContent = JSON.stringify(
    {
      programDay,
      count: 5,
      focusErrors: focusDetails,
      requiredMix: [
        'fill_gap (articles, prepositions, or for/since/from)',
        'choose_explain (present perfect vs past simple or similar)',
        'transform (direct -> indirect question, or casual/blunt -> polite CX/workplace)',
        'fix_sentence (realistic sentence with a subtle focus error)',
      ],
      learnerContexts: [
        'US customer support at ibex (billing, orders, refunds, account access)',
        'Building n8n & Python AI workflows (Missed Call Rescue, Automation Digest)',
        'Job interviews with American hiring managers',
        'Daily study and life in Lahore',
      ],
    },
    null,
    2
  );

  const generated = await callGemini<GymGenerateResult>({
    task: PROMPTS.gymGenerate.task,
    systemInstruction: PROMPTS.gymGenerate.systemInstruction,
    userContent,
    responseSchema: PROMPTS.gymGenerate.responseSchema,
    temperature: PROMPTS.gymGenerate.temperature,
    validate: PROMPTS.gymGenerate.validate,
  });

  return generated.drills.slice(0, 5).map((d, idx) => ({
    itemId: `r3_${idx + 1}`,
    round: 3,
    errorType: d.errorType,
    format: d.format,
    prompt: d.prompt,
    context: d.context,
    expectedAnswerHint: d.modelAnswer,
  }));
}

/**
 * Grades an entire Error Gym round in ONE Gemini call (GYM_CHECK).
 */
export async function checkGymRound(
  items: GymItem[],
  answers: Record<string, string>
): Promise<GymCheckResult> {
  if (items.length === 0) {
    return { results: [] };
  }

  const payload = items.map((item) => ({
    itemId: item.itemId,
    round: item.round,
    format: item.format,
    targetErrorType: item.errorType,
    prompt: item.prompt,
    referenceCorrection: item.expectedAnswerHint ?? '',
    learnerAnswer: (answers[item.itemId] ?? '').trim(),
  }));

  const raw = await callGemini<GymCheckResult>({
    task: PROMPTS.gymCheck.task,
    systemInstruction: PROMPTS.gymCheck.systemInstruction,
    userContent: JSON.stringify({ items: payload }, null, 2),
    responseSchema: PROMPTS.gymCheck.responseSchema,
    temperature: PROMPTS.gymCheck.temperature,
    validate: PROMPTS.gymCheck.validate,
  });

  // Guarantee one result per itemId even if Gemini omitted a blank item
  const byId = new Map(raw.results.map((r) => [r.itemId, r]));
  const normalized = items.map((item) => {
    const found = byId.get(item.itemId);
    const learnerAns = (answers[item.itemId] ?? '').trim();
    if (!learnerAns) {
      return {
        itemId: item.itemId,
        correct: false,
        explanation: 'No answer submitted.',
        modelAnswer: found?.modelAnswer || item.expectedAnswerHint || '',
      };
    }
    if (found) return found;
    return {
      itemId: item.itemId,
      correct: false,
      explanation: 'Could not verify this answer; review the model sentence.',
      modelAnswer: item.expectedAnswerHint || '',
    };
  });

  return { results: normalized };
}

/**
 * Pure spaced-repetition transition for an ErrorLogDoc after being drilled in Round 1.
 * - Correct: add todayKey to correctDays (deduplicated).
 *   - 1st unique day -> status 'practicing', nextDueAt = +1 day
 *   - 2nd unique day -> status 'practicing', nextDueAt = +3 days
 *   - 3rd+ unique day -> status 'resolved', nextDueAt = +7 days
 * - Wrong: clear correctDays = [], status = 'open', nextDueAt = +1 day (tomorrow).
 */
export function computeNextErrorState(
  error: Pick<ErrorLogDoc, 'status' | 'correctDays' | 'lastDrilledAt' | 'nextDueAt'>,
  correct: boolean,
  todayKey: string,
  nowMs: number = Date.now()
): Pick<ErrorLogDoc, 'status' | 'correctDays' | 'lastDrilledAt' | 'nextDueAt'> {
  if (!correct) {
    return {
      status: 'open',
      correctDays: [],
      lastDrilledAt: nowMs,
      nextDueAt: getDayKeyDueMs(todayKey, 1),
    };
  }

  const prevDays = Array.isArray(error.correctDays) ? error.correctDays : [];
  const uniqueDays = prevDays.includes(todayKey)
    ? [...prevDays]
    : [...prevDays, todayKey];

  const count = uniqueDays.length;
  const offsetDays = count === 1 ? 1 : count === 2 ? 3 : 7;
  const nextStatus: ErrorLogDoc['status'] = count >= 3 ? 'resolved' : 'practicing';

  return {
    status: nextStatus,
    correctDays: uniqueDays,
    lastDrilledAt: nowMs,
    nextDueAt: getDayKeyDueMs(todayKey, offsetDays),
  };
}
