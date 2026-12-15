const KEYS = {
  GEMINI_KEY: 'zt_gemini_key',
  PRIMARY_MODEL: 'zt_primary_model',
  FALLBACK_MODEL: 'zt_fallback_model',
  TEST_MODE: 'zt_test_mode',
  FAKE_DAY_KEY: 'zt_fake_day_key',
  AI_CALLS_PREFIX: 'zt_ai_calls_',
} as const;

export const DEFAULT_PRIMARY_MODEL = 'gemini-flash-latest';

export interface AppSettings {
  geminiKey: string;
  primaryModel: string;
  fallbackModel: string;
  testMode: boolean;
  fakeDayKey: string;
}

export function loadSettings(): AppSettings {
  try {
    return {
      geminiKey: localStorage.getItem(KEYS.GEMINI_KEY) ?? '',
      primaryModel: localStorage.getItem(KEYS.PRIMARY_MODEL) || DEFAULT_PRIMARY_MODEL,
      fallbackModel: localStorage.getItem(KEYS.FALLBACK_MODEL) ?? '',
      testMode: localStorage.getItem(KEYS.TEST_MODE) === 'true',
      fakeDayKey: localStorage.getItem(KEYS.FAKE_DAY_KEY) ?? '',
    };
  } catch {
    return {
      geminiKey: '',
      primaryModel: DEFAULT_PRIMARY_MODEL,
      fallbackModel: '',
      testMode: false,
      fakeDayKey: '',
    };
  }
}

export function saveSettings(next: Partial<AppSettings>): AppSettings {
  const current = loadSettings();
  const merged: AppSettings = { ...current, ...next };
  try {
    if (next.geminiKey !== undefined) {
      if (next.geminiKey.trim()) {
        localStorage.setItem(KEYS.GEMINI_KEY, next.geminiKey.trim());
      } else {
        localStorage.removeItem(KEYS.GEMINI_KEY);
      }
    }
    if (next.primaryModel !== undefined) {
      localStorage.setItem(
        KEYS.PRIMARY_MODEL,
        next.primaryModel.trim() || DEFAULT_PRIMARY_MODEL
      );
    }
    if (next.fallbackModel !== undefined) {
      localStorage.setItem(KEYS.FALLBACK_MODEL, next.fallbackModel.trim());
    }
    if (next.testMode !== undefined) {
      localStorage.setItem(KEYS.TEST_MODE, String(next.testMode));
    }
    if (next.fakeDayKey !== undefined) {
      if (next.fakeDayKey.trim()) {
        localStorage.setItem(KEYS.FAKE_DAY_KEY, next.fakeDayKey.trim());
      } else {
        localStorage.removeItem(KEYS.FAKE_DAY_KEY);
      }
    }
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}

export function getStoredGeminiKey(): string {
  try {
    const stored = localStorage.getItem(KEYS.GEMINI_KEY)?.trim();
    if (stored) return stored;
  } catch {
    // ignore
  }
  // Fallback for AI Studio preview environment only
  const envApiKey =
    (typeof process !== 'undefined' && process.env?.API_KEY) ||
    (typeof process !== 'undefined' && process.env?.GEMINI_API_KEY) ||
    '';
  return envApiKey.trim();
}

export function hasPreviewFallbackKey(): boolean {
  const envApiKey =
    (typeof process !== 'undefined' && process.env?.API_KEY) ||
    (typeof process !== 'undefined' && process.env?.GEMINI_API_KEY) ||
    '';
  return Boolean(envApiKey.trim());
}

export function getAiCallsToday(dayKey: string): number {
  try {
    const raw = localStorage.getItem(`${KEYS.AI_CALLS_PREFIX}${dayKey}`);
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function incrementAiCallsToday(dayKey: string): number {
  const next = getAiCallsToday(dayKey) + 1;
  try {
    localStorage.setItem(`${KEYS.AI_CALLS_PREFIX}${dayKey}`, String(next));
  } catch {
    // ignore
  }
  return next;
}
