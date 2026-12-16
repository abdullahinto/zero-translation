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
    return localStorage.getItem(KEYS.GEMINI_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function getAiCallsStorageKey(dayKey: string, testMode?: boolean): string {
  const isTest = testMode !== undefined ? testMode : loadSettings().testMode;
  return `${KEYS.AI_CALLS_PREFIX}${isTest ? 'test' : 'real'}_${dayKey}`;
}

export function getAiCallsToday(dayKey: string, testMode?: boolean): number {
  const isTest = testMode !== undefined ? testMode : loadSettings().testMode;
  try {
    const primaryKey = getAiCallsStorageKey(dayKey, isTest);
    let raw = localStorage.getItem(primaryKey);
    // Read fallback for pre-namespace real-mode key
    if (raw === null && !isTest) {
      raw = localStorage.getItem(`${KEYS.AI_CALLS_PREFIX}${dayKey}`);
    }
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function incrementAiCallsToday(dayKey: string, testMode?: boolean): number {
  const isTest = testMode !== undefined ? testMode : loadSettings().testMode;
  const next = getAiCallsToday(dayKey, isTest) + 1;
  try {
    localStorage.setItem(getAiCallsStorageKey(dayKey, isTest), String(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearTestAiCalls(): void {
  try {
    const testPrefix = `${KEYS.AI_CALLS_PREFIX}test_`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(testPrefix)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}
