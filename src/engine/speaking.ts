import { callGemini } from '../ai/gemini';
import { PROMPTS } from '../ai/prompts';
import type {
  SpeakingExtractResult,
  SpeakingLogDoc,
  SpeakingTool,
} from '../data/types';
import { diffDayKeys } from './day';

export const SPEAKING_MIN_WORDS = 200;
export const WEEKLY_HUMAN_CONVERSATION_TARGET = 3;

export const SPEAKING_TOOLS: SpeakingTool[] = [
  'ChatGPT voice',
  'Gemini Live',
  'Claude',
  'human partner',
  'other',
];

const SPEAKER_LABEL_REGEX =
  /^\s*(me|user|you|abdullah|speaker\s*\d+|chatgpt|gemini|claude|assistant|ai|tutor|partner|interviewer|host|friend)\s*:/im;

const USER_LINE_REGEX = /^\s*(me|user|you|abdullah)\s*:\s*(.*)$/i;

export function countTranscriptWords(transcript: string): number {
  const trimmed = transcript.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Detects whether the pasted transcript explicitly labels the learner's own turns
 * (e.g. "Me:", "User:", "You:", "Abdullah:") so AI/partner speech is never counted
 * or analyzed as the learner's English.
 */
export function hasSpeakerLabels(transcript: string): boolean {
  const lines = transcript.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return false;
  return lines.some((line) => USER_LINE_REGEX.test(line));
}

/**
 * Extracts ONLY the learner's labeled lines (returns '' if no learner labels exist).
 * Never falls back to AI/partner lines so word-count checks and unprompted vocab
 * detection cannot be padded by the AI tutor's speech.
 */
export function extractLearnerSpokenText(transcript: string): string {
  const lines = transcript.split(/\r?\n/);
  const userLines: string[] = [];
  let inUserTurn = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const userMatch = trimmed.match(USER_LINE_REGEX);
    if (userMatch) {
      inUserTurn = true;
      if (userMatch[2]?.trim()) userLines.push(userMatch[2].trim());
      continue;
    }

    if (SPEAKER_LABEL_REGEX.test(trimmed)) {
      inUserTurn = false;
      continue;
    }

    if (inUserTurn) {
      userLines.push(trimmed);
    }
  }

  return userLines.join(' ');
}

/**
 * ONE Gemini call (SPEAKING_EXTRACT) analyzing ONLY the learner's spoken lines.
 */
export async function runSpeakingExtract(params: {
  tool: SpeakingTool;
  partner: 'ai' | 'human';
  minutes: number;
  transcript: string;
  tutorFeedback?: string;
}): Promise<SpeakingExtractResult> {
  const userContent = JSON.stringify(
    {
      tool: params.tool,
      partnerType: params.partner,
      speakingMinutes: params.minutes,
      transcript: params.transcript,
      aiTutorFeedbackOptional: params.tutorFeedback?.trim() || null,
    },
    null,
    2
  );

  const raw = await callGemini<SpeakingExtractResult>({
    task: PROMPTS.speakingExtract.task,
    systemInstruction: PROMPTS.speakingExtract.systemInstruction,
    userContent,
    responseSchema: PROMPTS.speakingExtract.responseSchema,
    temperature: PROMPTS.speakingExtract.temperature,
    validate: PROMPTS.speakingExtract.validate,
  });

  // Compute objective fillersPerMinute from fillerCount and minutes
  const safeMinutes = Math.max(1, params.minutes);
  const measuredFillersPerMin =
    Math.round((Math.max(0, raw.fillerCount) / safeMinutes) * 10) / 10;

  return {
    ...raw,
    fillersPerMinute:
      raw.fillerCount > 0 ? measuredFillersPerMin : Math.max(0, raw.fillersPerMinute),
    topPatterns: raw.topPatterns.slice(0, 3),
    drillSentences: raw.drillSentences.slice(0, 3),
  };
}

export interface WeeklyHumanConversationStats {
  showTarget: boolean;
  humanConversationsCount: number;
  target: number;
  humanMinutesThisWeek: number;
  totalSpeakingMinutesThisWeek: number;
}

/**
 * Counts human speaking conversations logged in the last 7 days (inclusive of todayKey).
 * Weekly target (>= 3 human conversations) activates from Week 2 on (programDay >= 8).
 */
export function computeWeeklyHumanConversations(
  logs: SpeakingLogDoc[],
  todayKey: string,
  programDay: number
): WeeklyHumanConversationStats {
  let humanConversationsCount = 0;
  let humanMinutesThisWeek = 0;
  let totalSpeakingMinutesThisWeek = 0;

  for (const log of logs) {
    if (!log.dayKey) continue;
    const delta = diffDayKeys(log.dayKey, todayKey);
    // Within [todayKey - 6 days, todayKey]
    if (delta >= 0 && delta <= 6) {
      const mins = Math.max(0, log.minutes || 0);
      totalSpeakingMinutesThisWeek += mins;
      if (log.partner === 'human') {
        humanConversationsCount += 1;
        humanMinutesThisWeek += mins;
      }
    }
  }

  return {
    showTarget: programDay >= 8,
    humanConversationsCount,
    target: WEEKLY_HUMAN_CONVERSATION_TARGET,
    humanMinutesThisWeek,
    totalSpeakingMinutesThisWeek,
  };
}
