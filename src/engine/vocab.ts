import { callGemini } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import { seed } from '../data/seed';
import type {
  VocabCheckResult,
  VocabForgeItemEntry,
  VocabItem,
  VocabProgressDoc,
  VocabUseEntry,
} from '../data/types';
import { getDayKeyDueMs } from './day';
import { isTimestampDueOnDay } from './gym';

export const DAY_30_OWNED_VOCAB_TARGET = 60;
export const MAX_DAILY_VOCAB_REVIEWS = 8;

/**
 * Curated American English meanings and example sentences for the 24 assessment priority words
 * (whose seed entries leave m/ex blank) so Vocab Forge and the Forge library always display complete cards.
 */
const PRIORITY_VOCAB_DETAILS: Record<string, { m: string; ex: string }> = {
  pw01: {
    m: 'evaluate or judge the quality, extent, or value of something',
    ex: 'Before automating a process, I assess which manual steps waste the most time.',
  },
  pw02: {
    m: 'clear and brief, using no unnecessary words',
    ex: 'US customers prefer concise replies that answer their question right away.',
  },
  pw03: {
    m: 'become or make worse over time',
    ex: 'Ignoring a billing error only worsens the customer’s frustration.',
  },
  pw04: {
    m: 'politely refuse, or decrease in amount or quality',
    ex: 'The card was declined twice, so I walked the caller through updating her payment method.',
  },
  pw05: {
    m: 'make a process simpler, faster, and more efficient',
    ex: 'We used n8n to streamline how incoming support tickets are routed.',
  },
  pw06: {
    m: 'make an existing problem or bad situation even worse',
    ex: 'Transferring a caller three times only exacerbates an already tense situation.',
  },
  pw07: {
    m: 'unclear or open to more than one interpretation',
    ex: 'The refund policy wording was ambiguous, so I clarified the exact deadline for him.',
  },
  pw08: {
    m: 'examine something very closely and carefully',
    ex: 'I scrutinize every webhook payload before sending an automated SMS to a client.',
  },
  pw09: {
    m: 'hesitant or unwilling to do something',
    ex: 'The customer was reluctant to share her account number until I explained why we needed it.',
  },
  pw10: {
    m: 'check back in after an earlier message, task, or meeting',
    ex: 'I will follow up with you tomorrow afternoon as soon as the billing team confirms the refund.',
  },
  pw11: {
    m: 'include someone else in an email thread or conversation',
    ex: 'Let me loop in our technical lead so she can check your server logs today.',
  },
  pw12: {
    m: 'withdraw from an agreement or commitment',
    ex: 'The vendor tried to back out of the agreement right before the launch date.',
  },
  pw13: {
    m: 'think of or produce an idea, plan, or solution',
    ex: 'We came up with a backup trigger so no missed call ever gets dropped.',
  },
  pw14: {
    m: 'very weak, slight, or poorly supported',
    ex: 'The link between those two metrics looked tenuous once we checked the raw data.',
  },
  pw15: {
    m: 'done quickly with little care, interest, or real effort',
    ex: 'A perfunctory apology feels robotic; customers can tell when you actually care.',
  },
  pw16: {
    m: 'calmly optimistic and confident, especially in a tough situation',
    ex: 'Even after the tough mock interview, I remained sanguine about improving my score.',
  },
  pw17: {
    m: 'make something clearer and easier to understand',
    ex: 'Could you clarify whether the duplicate charge appears on your March statement?',
  },
  pw18: {
    m: 'settle or find a satisfactory solution to a problem',
    ex: 'My goal on every chat is to resolve the issue on the first contact.',
  },
  pw19: {
    m: 'pass a serious issue up to a higher level of support or management',
    ex: 'Because the outage affected multiple accounts, I escalated the ticket to Tier 2 right away.',
  },
  pw20: {
    m: 'express formal, polite regret for trouble caused to a customer',
    ex: 'I apologize for the inconvenience—I have already issued a full credit to your account.',
  },
  pw21: {
    m: 'recognize and confirm that you received or understood something',
    ex: 'Always acknowledge the customer’s frustration before walking through troubleshooting steps.',
  },
  pw22: {
    m: 'treat something as more urgent or important than other tasks',
    ex: 'When five tickets arrive at once, I prioritize urgent billing and lockout cases first.',
  },
  pw23: {
    m: 'remove someone’s doubts or worries and make them feel confident',
    ex: 'I reassured the caller that her order was still on schedule for Friday delivery.',
  },
  pw24: {
    m: 'confirm that information or an identity is accurate and true',
    ex: 'Before updating the shipping address, I need to verify your email and order number.',
  },
};

export function getVocabDisplayDetails(item: VocabItem): {
  meaning: string;
  example: string;
} {
  const priorityFallback = PRIORITY_VOCAB_DETAILS[item.id];
  const meaning =
    item.m?.trim() ||
    priorityFallback?.m ||
    (item.th === 'Customer Experience'
      ? `US customer-service phrase (${item.cat ?? 'support'})`
      : item.th);

  const example =
    item.ex?.trim() ||
    priorityFallback?.ex ||
    (item.th === 'Customer Experience'
      ? `Use this ${item.cat ?? 'CX'} line naturally in a realistic US customer reply.`
      : `Write a natural American English sentence using "${item.p}".`);

  return { meaning, example };
}

export function getDailyNewVocabLimit(programDay: number): number {
  return programDay <= 30 ? 5 : 4;
}

export function isPriorityOrCxVocab(item: VocabItem): boolean {
  return Boolean(item.priority) || item.th === 'Customer Experience';
}

/**
 * Selects today's Vocab Forge items:
 * - New items: 5 (Days 1-30) or 4 (Days 31-90), never > 5.
 *   Order: priority words + Customer Experience phrases mixed 2:3 with book items (ch > 0, ch ascending).
 * - Due review items: existing non-owned items where nextDueAt <= today, capped at 8 reviews/day.
 */
export function selectVocabForgeSessionItems(
  existingProgressMap: Record<string, VocabProgressDoc>,
  programDay: number,
  todayKey: string,
  nowMs: number = Date.now()
): VocabForgeItemEntry[] {
  const newLimit = Math.min(5, getDailyNewVocabLimit(programDay));

  // Unseen items = not yet in Firestore vocab/ (or still status === 'new' with 0 uses)
  const isUnseen = (v: VocabItem) => {
    const prog = existingProgressMap[v.id];
    return !prog || (prog.status === 'new' && (prog.uses?.length ?? 0) === 0);
  };

  // Pool A: priority words first, then Customer Experience phrases
  const poolA = seed.vocab
    .filter((v) => isUnseen(v) && isPriorityOrCxVocab(v))
    .sort((a, b) => {
      const pa = a.priority ? 0 : 1;
      const pb = b.priority ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.id.localeCompare(b.id);
    });

  // Pool B: book chapters (ch > 0) in chapter order (ascending)
  const poolB = seed.vocab
    .filter((v) => isUnseen(v) && !isPriorityOrCxVocab(v) && v.ch > 0)
    .sort((a, b) => a.ch - b.ch);

  // Target 2:3 ratio (2 from Pool A, 3 from Pool B for limit=5; 2 from A, 2 from B for limit=4)
  const targetA = newLimit === 5 ? 2 : Math.round((newLimit * 2) / 5);
  const targetB = newLimit - targetA;

  const pickedA = poolA.slice(0, targetA);
  const pickedB = poolB.slice(0, targetB);
  const selectedNew: VocabItem[] = [...pickedA, ...pickedB];

  // Top up from whichever pool still has unseen items if one pool is exhausted
  if (selectedNew.length < newLimit) {
    const remainingNeeded = newLimit - selectedNew.length;
    const leftoverB = poolB.slice(pickedB.length, pickedB.length + remainingNeeded);
    selectedNew.push(...leftoverB);
  }
  if (selectedNew.length < newLimit) {
    const remainingNeeded = newLimit - selectedNew.length;
    const leftoverA = poolA.slice(pickedA.length, pickedA.length + remainingNeeded);
    selectedNew.push(...leftoverA);
  }

  const newIds = new Set(selectedNew.map((v) => v.id));

  // Due review items (max 8/day)
  const vocabById = new Map(seed.vocab.map((v) => [v.id, v]));
  const dueReviews: VocabItem[] = Object.entries(existingProgressMap)
    .filter(([vocabId, prog]) => {
      if (newIds.has(vocabId)) return false;
      if (prog.status === 'owned' || prog.status === 'new') return false;
      if (!vocabById.has(vocabId)) return false;
      return isTimestampDueOnDay(prog.nextDueAt, todayKey, nowMs);
    })
    .sort((a, b) => (a[1].nextDueAt ?? 0) - (b[1].nextDueAt ?? 0))
    .slice(0, MAX_DAILY_VOCAB_REVIEWS)
    .map(([vocabId]) => vocabById.get(vocabId)!);

  const toEntry = (item: VocabItem, isNew: boolean): VocabForgeItemEntry => {
    const { meaning, example } = getVocabDisplayDetails(item);
    return {
      vocabId: item.id,
      isNew,
      phrase: item.p,
      register: item.r,
      meaning,
      example,
      chapter: item.ch,
      theme: item.th,
    };
  };

  return [
    ...selectedNew.map((v) => toEntry(v, true)),
    ...dueReviews.map((v) => toEntry(v, false)),
  ];
}

export const VOCAB_COPY_JACCARD_THRESHOLD = 0.7;

function tokenizeForJaccard(text: string): Set<string> {
  const tokens = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  return new Set(tokens);
}

/**
 * Computes word-set Jaccard similarity (|A ∩ B| / |A ∪ B|) between two sentences.
 */
export function computeWordJaccardSimilarity(a: string, b: string): number {
  const setA = tokenizeForJaccard(a);
  const setB = tokenizeForJaccard(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Local anti-copy guard (D6): returns true if learnerSentence shares >70% word Jaccard
 * similarity with the book example sentence.
 */
export function isCopiedFromExample(
  learnerSentence: string,
  bookExample: string,
  threshold: number = VOCAB_COPY_JACCARD_THRESHOLD
): boolean {
  if (!learnerSentence.trim() || !bookExample.trim()) return false;
  return computeWordJaccardSimilarity(learnerSentence, bookExample) > threshold;
}

/**
 * Checks ALL Vocab Forge sentences in ONE Gemini call (VOCAB_CHECK),
 * then enforces a deterministic local Jaccard >70% copy check against the book example.
 */
export async function checkVocabSentences(
  items: VocabForgeItemEntry[],
  sentences: Record<string, string>
): Promise<VocabCheckResult> {
  if (items.length === 0) {
    return { results: [] };
  }

  const payload = items.map((item) => ({
    vocabId: item.vocabId,
    targetPhrase: item.phrase,
    register: item.register,
    meaning: item.meaning,
    bookExample: item.example,
    learnerSentence: (sentences[item.vocabId] ?? '').trim(),
  }));

  const raw = await callGemini<VocabCheckResult>({
    task: PROMPTS.vocabCheck.task,
    systemInstruction: PROMPTS.vocabCheck.systemInstruction,
    userContent: JSON.stringify({ items: payload }, null, 2),
    responseSchema: PROMPTS.vocabCheck.responseSchema,
    temperature: PROMPTS.vocabCheck.temperature,
    validate: PROMPTS.vocabCheck.validate,
  });

  const byId = new Map(raw.results.map((r) => [r.vocabId, r]));
  const normalized = items.map((item) => {
    const sentence = (sentences[item.vocabId] ?? '').trim();
    const found = byId.get(item.vocabId);
    if (!sentence) {
      return {
        vocabId: item.vocabId,
        correctUsage: false,
        natural: false,
        copiedExample: false,
        note: 'No sentence written.',
        betterSentence: found?.betterSentence || item.example,
      };
    }

    const copiedLocally = isCopiedFromExample(sentence, item.example);
    if (copiedLocally) {
      return {
        vocabId: item.vocabId,
        correctUsage: false,
        natural: false,
        copiedExample: true,
        note: 'Too close to the book example (>70% word overlap). Write your own original sentence.',
        betterSentence: found?.betterSentence || item.example,
      };
    }

    if (found) return found;
    return {
      vocabId: item.vocabId,
      correctUsage: false,
      natural: false,
      copiedExample: false,
      note: 'Could not verify this sentence; review the model sentence.',
      betterSentence: item.example,
    };
  });

  return { results: normalized };
}

export function isVocabCheckPassed(result: {
  correctUsage: boolean;
  natural: boolean;
  copiedExample: boolean;
}): boolean {
  return result.correctUsage && result.natural && !result.copiedExample;
}

/**
 * Pure Vocab Forge spaced-repetition & mastery state transition.
 * Levels: new -> learning -> practicing -> owned.
 * - "owned" strictly requires correct uses on >= 3 DIFFERENT dayKeys AND >= 1 unprompted correct use.
 * - Wrong use: steps back one level (owned -> practicing, practicing -> learning, learning/new -> learning),
 *   due tomorrow (+1 day).
 * - Correct use: spacing +1, +3, +7, +14 days based on unique correct days count.
 */
export function computeNextVocabState(
  existing: VocabProgressDoc | null,
  entry: VocabUseEntry
): VocabProgressDoc {
  const prevStatus: VocabProgressDoc['status'] = existing?.status ?? 'new';
  const prevUses = existing?.uses ?? [];
  const nextUses: VocabUseEntry[] = [...prevUses, entry];
  const introducedDayKey = existing?.introducedDayKey || entry.dayKey;

  if (!entry.correct) {
    const steppedBack: VocabProgressDoc['status'] =
      prevStatus === 'owned'
        ? 'practicing'
        : prevStatus === 'practicing'
          ? 'learning'
          : 'learning';

    return {
      status: steppedBack,
      uses: nextUses,
      nextDueAt: getDayKeyDueMs(entry.dayKey, 1),
      introducedDayKey,
    };
  }

  const uniqueCorrectDays = new Set(
    nextUses.filter((u) => u.correct).map((u) => u.dayKey)
  );
  const hasUnpromptedCorrect = nextUses.some((u) => !u.prompted && u.correct);
  const correctDayCount = uniqueCorrectDays.size;

  let nextStatus: VocabProgressDoc['status'];
  if (correctDayCount >= 3 && hasUnpromptedCorrect) {
    nextStatus = 'owned';
  } else if (correctDayCount >= 2 || prevStatus === 'practicing' || prevStatus === 'owned') {
    nextStatus = 'practicing';
  } else {
    nextStatus = 'learning';
  }

  const spacingDays =
    correctDayCount <= 1 ? 1 : correctDayCount === 2 ? 3 : correctDayCount === 3 ? 7 : 14;

  return {
    status: nextStatus,
    uses: nextUses,
    nextDueAt: getDayKeyDueMs(entry.dayKey, spacingDays),
    introducedDayKey,
  };
}
