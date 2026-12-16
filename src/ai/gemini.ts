import { GoogleGenAI, type Schema } from '@google/genai';
import {
  DEFAULT_PRIMARY_MODEL,
  getStoredGeminiKey,
  incrementAiCallsToday,
  loadSettings,
} from '../data/settings';
import { getEffectiveDayKey } from '../engine/day';

export class RateLimitError extends Error {
  readonly code = 'RATE_LIMIT';
  constructor(message = 'Gemini free-tier limit hit, try again in a minute') {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class GeminiConfigError extends Error {
  readonly code = 'CONFIG_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigError';
  }
}

export class GeminiAuthError extends Error {
  readonly code = 'AUTH_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiAuthError';
  }
}

export class GeminiParseError extends Error {
  readonly code = 'PARSE_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiParseError';
  }
}

export interface CallGeminiParams<T> {
  task: string;
  systemInstruction: string;
  userContent: string;
  responseSchema: Schema;
  temperature?: number;
  validate?: (data: unknown) => data is T;
  overrideApiKey?: string;
  overridePrimaryModel?: string;
  overrideFallbackModel?: string;
}

const MIN_INTERVAL_MS = 2000;
const RATE_LIMIT_BACKOFF_MS = [4000, 8000, 16000];

let queueTail: Promise<void> = Promise.resolve();
let lastCallFinishedAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const result = queueTail.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_INTERVAL_MS - (now - lastCallFinishedAt));
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    try {
      return await fn();
    } finally {
      lastCallFinishedAt = Date.now();
    }
  });

  // Keep queueTail alive even if one request rejects
  queueTail = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}

function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (anyErr.status === 429 || anyErr.code === 429) return true;
  const msg = String(anyErr.message ?? err).toUpperCase();
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('RATE LIMIT') ||
    msg.includes('QUOTA')
  );
}

function isAuthOrKeyError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (anyErr.status === 401 || anyErr.status === 403) return true;
  const msg = String(anyErr.message ?? err).toUpperCase();
  return (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API KEY NOT VALID') ||
    msg.includes('INVALID API KEY') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('UNAUTHENTICATED')
  );
}

function parseJsonResponse<T>(
  rawText: string | undefined,
  validate?: (data: unknown) => data is T
): T {
  if (!rawText || !rawText.trim()) {
    throw new GeminiParseError('Gemini returned an empty response.');
  }

  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new GeminiParseError(
      `Failed to parse Gemini JSON: ${err instanceof Error ? err.message : 'invalid JSON'}`
    );
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new GeminiParseError('Gemini JSON response was not an object or array.');
  }

  if (validate && !validate(parsed)) {
    throw new GeminiParseError('Gemini JSON response did not match the expected schema.');
  }

  return parsed as T;
}

async function executeSingleModelCall<T>(
  ai: GoogleGenAI,
  model: string,
  params: CallGeminiParams<T>,
  dayKey: string,
  testMode: boolean
): Promise<T> {
  const attemptRequest = async (): Promise<T> => {
    incrementAiCallsToday(dayKey, testMode);
    const response = await ai.models.generateContent({
      model,
      contents: params.userContent,
      config: {
        systemInstruction: params.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
        temperature: params.temperature ?? 0.3,
      },
    });
    return parseJsonResponse<T>(response.text, params.validate);
  };

  try {
    return await attemptRequest();
  } catch (err) {
    // If parsing/validation failed, retry once with the exact same input
    if (err instanceof GeminiParseError) {
      await sleep(MIN_INTERVAL_MS);
      return await attemptRequest();
    }
    throw err;
  }
}

export async function callGemini<T>(params: CallGeminiParams<T>): Promise<T> {
  const settings = loadSettings();
  const apiKey = (params.overrideApiKey ?? getStoredGeminiKey()).trim();

  if (!apiKey) {
    throw new GeminiConfigError(
      'No Gemini API key configured. Paste your API key in Settings.'
    );
  }

  const primaryModel =
    (params.overridePrimaryModel ?? settings.primaryModel).trim() ||
    DEFAULT_PRIMARY_MODEL;
  const fallbackModel = (params.overrideFallbackModel ?? settings.fallbackModel).trim();
  const testMode = settings.testMode;
  const dayKey = getEffectiveDayKey(testMode, settings.fakeDayKey);

  return enqueue(async () => {
    const ai = new GoogleGenAI({ apiKey });

    // Primary model with 429 exponential backoff (4s, 8s, 16s)
    for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt++) {
      try {
        return await executeSingleModelCall<T>(ai, primaryModel, params, dayKey, testMode);
      } catch (err) {
        if (isAuthOrKeyError(err)) {
          throw new GeminiAuthError(
            'Invalid Gemini API key. Check your key in Settings and try again.'
          );
        }

        if (isRateLimitError(err)) {
          if (attempt < RATE_LIMIT_BACKOFF_MS.length) {
            await sleep(RATE_LIMIT_BACKOFF_MS[attempt]);
            continue;
          }
          // Exhausted primary backoff; break to try fallback model if configured
          break;
        }

        throw err;
      }
    }

    // Try fallback model once if configured and distinct
    if (fallbackModel && fallbackModel !== primaryModel) {
      try {
        await sleep(MIN_INTERVAL_MS);
        return await executeSingleModelCall<T>(ai, fallbackModel, params, dayKey, testMode);
      } catch (err) {
        if (isAuthOrKeyError(err)) {
          throw new GeminiAuthError(
            'Invalid Gemini API key. Check your key in Settings and try again.'
          );
        }
        if (isRateLimitError(err)) {
          throw new RateLimitError();
        }
        throw err;
      }
    }

    throw new RateLimitError();
  });
}
