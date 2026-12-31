import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, RefreshCw, LogOut, FlaskConical, Trash2 } from 'lucide-react';
import {
  callGemini,
  GeminiAuthError,
  GeminiConfigError,
  RateLimitError,
} from '../ai/gemini';
import {
  PROMPTS,
  TEST_GEMINI_SAMPLE_INPUT,
  type GeminiTestResult,
} from '../ai/prompts';
import {
  addErrorLog,
  checkFirebaseStatus,
  isDay1Completed,
  resetTestNamespace,
  resetToNotStarted,
  type FirebaseStatusInfo,
  type RepoScope,
} from '../data/repo';
import {
  clearTestAiCalls,
  DEFAULT_PRIMARY_MODEL,
  getAiCallsToday,
  type AppSettings,
} from '../data/settings';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type { ProgramDayDoc, UserStateDoc } from '../data/types';
import {
  addDaysToDayKey,
  getKarachiDayKey,
  getSprintStartDate,
  isSprintNotStarted,
} from '../engine/day';

interface SettingsScreenProps {
  userEmail: string;
  scope: RepoScope;
  settings: AppSettings;
  state: UserStateDoc | null;
  attemptDays: Record<number, ProgramDayDoc>;
  todayKey: string;
  errorCount: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshState: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  userEmail,
  scope,
  settings,
  state,
  attemptDays,
  todayKey,
  errorCount,
  onUpdateSettings,
  onRefreshState,
  onSignOut,
}) => {
  const [geminiKeyInput, setGeminiKeyInput] = useState(settings.geminiKey);
  const [primaryModelInput, setPrimaryModelInput] = useState(settings.primaryModel);
  const [fallbackModelInput, setFallbackModelInput] = useState(settings.fallbackModel);
  const [showKey, setShowKey] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const [aiCallsToday, setAiCallsToday] = useState(() =>
    getAiCallsToday(todayKey, settings.testMode)
  );
  const [testingGemini, setTestingGemini] = useState(false);
  const [testResult, setTestResult] = useState<GeminiTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [fbStatus, setFbStatus] = useState<FirebaseStatusInfo | null>(null);
  const [checkingFb, setCheckingFb] = useState(false);
  const [testActionBusy, setTestActionBusy] = useState(false);
  const [testActionMsg, setTestActionMsg] = useState<string | null>(null);

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);

  const sprintStartDate = getSprintStartDate(state);
  const day1Done = isDay1Completed(state, attemptDays);
  const canResetToNotStarted =
    Boolean(state) && !isSprintNotStarted(sprintStartDate) && !day1Done;

  useEffect(() => {
    setAiCallsToday(getAiCallsToday(todayKey, settings.testMode));
  }, [todayKey, settings.testMode]);

  const loadFbStatus = async () => {
    setCheckingFb(true);
    try {
      const status = await checkFirebaseStatus(scope);
      setFbStatus(status);
    } finally {
      setCheckingFb(false);
    }
  };

  useEffect(() => {
    void loadFbStatus();
  }, [scope.uid, scope.testMode]);

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateSettings({
      geminiKey: geminiKeyInput.trim(),
      primaryModel: primaryModelInput.trim() || DEFAULT_PRIMARY_MODEL,
      fallbackModel: fallbackModelInput.trim(),
    });
    setSavedBanner('Gemini settings saved to localStorage.');
    window.setTimeout(() => setSavedBanner(null), 2500);
  };

  const handleTestGemini = async () => {
    setTestingGemini(true);
    setTestError(null);
    setTestResult(null);

    try {
      // Persist current inputs before testing so user doesn't have to click Save first
      await onUpdateSettings({
        geminiKey: geminiKeyInput.trim(),
        primaryModel: primaryModelInput.trim() || DEFAULT_PRIMARY_MODEL,
        fallbackModel: fallbackModelInput.trim(),
      });

      const parsed = await callGemini<GeminiTestResult>({
        task: PROMPTS.testConnection.task,
        systemInstruction: PROMPTS.testConnection.systemInstruction,
        userContent: TEST_GEMINI_SAMPLE_INPUT,
        responseSchema: PROMPTS.testConnection.responseSchema,
        temperature: PROMPTS.testConnection.temperature,
        validate: PROMPTS.testConnection.validate,
        overrideApiKey: geminiKeyInput.trim() || undefined,
        overridePrimaryModel: primaryModelInput.trim() || DEFAULT_PRIMARY_MODEL,
        overrideFallbackModel: fallbackModelInput.trim(),
      });

      setTestResult(parsed);
    } catch (err) {
      if (
        err instanceof RateLimitError ||
        err instanceof GeminiConfigError ||
        err instanceof GeminiAuthError
      ) {
        setTestError(err.message);
      } else {
        setTestError(
          err instanceof Error ? err.message : 'Gemini request failed.'
        );
      }
    } finally {
      setAiCallsToday(getAiCallsToday(todayKey, settings.testMode));
      setTestingGemini(false);
    }
  };

  const handleToggleTestMode = async () => {
    const nextTestMode = !settings.testMode;
    setTestActionMsg(null);
    await onUpdateSettings({
      testMode: nextTestMode,
      fakeDayKey: nextTestMode
        ? settings.fakeDayKey || getKarachiDayKey()
        : settings.fakeDayKey,
    });
  };

  const handleFakeDateChange = async (nextDate: string) => {
    setTestActionMsg(null);
    await onUpdateSettings({ fakeDayKey: nextDate });
  };

  const handleAdvanceOneDay = async () => {
    const current = settings.fakeDayKey || getKarachiDayKey();
    const next = addDaysToDayKey(current, 1);
    setTestActionMsg(null);
    await onUpdateSettings({ fakeDayKey: next });
  };

  const handleSeedSampleError = async () => {
    if (!settings.testMode) return;
    setTestActionBusy(true);
    setTestActionMsg(null);
    try {
      await addErrorLog(scope, {
        type: 'calques',
        original: 'I will take a start on the new workflow tomorrow.',
        corrected: "I'll get started on the new workflow tomorrow.",
        explanation: 'Direct Urdu calque of "shuru karna"; use "start" or "get started".',
        source: 'writing',
        submissionId: null,
        programDay: state?.currentProgramDay ?? 1,
        attempt: state?.attempt ?? 1,
        createdAt: Date.now(),
        status: 'open',
        correctDays: [],
        lastDrilledAt: null,
        nextDueAt: null,
      });
      await onRefreshState();
      setTestActionMsg('Sample error added to test error log.');
    } finally {
      setTestActionBusy(false);
    }
  };

  const handleResetTestNamespace = async () => {
    if (!settings.testMode) return;
    setTestActionBusy(true);
    setTestActionMsg(null);
    try {
      await resetTestNamespace(scope.uid);
      clearTestAiCalls();
      const resetDayKey = getKarachiDayKey();
      await onUpdateSettings({ fakeDayKey: resetDayKey });
      setAiCallsToday(getAiCallsToday(resetDayKey, true));
      await onRefreshState();
      setTestActionMsg('Test namespace wiped and re-seeded at Day 1.');
    } finally {
      setTestActionBusy(false);
    }
  };

  const handleResetToNotStarted = async () => {
    if (!canResetToNotStarted || resetBusy) return;
    setResetBusy(true);
    setResetMsg(null);
    setResetErr(null);
    try {
      await resetToNotStarted(scope, todayKey);
      await onRefreshState();
      setConfirmReset(false);
      setResetMsg(
        'State and day logs cleared. Sprint is now not started (errors, vocab, stories, and logs kept).'
      );
    } catch (err) {
      setResetErr(
        err instanceof Error ? err.message : 'Unable to reset sprint to not-started.'
      );
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Local AI credentials, test sandbox controls, and Firebase connection status.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Gemini Configuration */}
        <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111824] p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Gemini API
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Key is stored only in this browser&apos;s localStorage (
                <code className="font-mono text-slate-300">zt_gemini_key</code>).
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-300 whitespace-nowrap">
              AI calls today{settings.testMode ? ' (Test)' : ''}: {aiCallsToday}
            </span>
          </div>

          <form onSubmit={handleSaveAiConfig} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="gemini-api-key"
                className="block text-xs font-medium text-slate-300"
              >
                Gemini API Key
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="gemini-api-key"
                  type={showKey ? 'text' : 'password'}
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-[44px] w-full rounded-md border border-slate-800 bg-[#0A0F19] px-3.5 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-amber-500/70 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-slate-800 bg-[#0A0F19] text-slate-400 hover:text-slate-100 transition-colors"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="primary-model"
                  className="block text-xs font-medium text-slate-300"
                >
                  Primary Model ID
                </label>
                <input
                  id="primary-model"
                  type="text"
                  value={primaryModelInput}
                  onChange={(e) => setPrimaryModelInput(e.target.value)}
                  placeholder={DEFAULT_PRIMARY_MODEL}
                  spellCheck={false}
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-slate-800 bg-[#0A0F19] px-3.5 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-amber-500/70 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="fallback-model"
                  className="block text-xs font-medium text-slate-300"
                >
                  Fallback Model ID (optional)
                </label>
                <input
                  id="fallback-model"
                  type="text"
                  value={fallbackModelInput}
                  onChange={(e) => setFallbackModelInput(e.target.value)}
                  placeholder="Empty by default"
                  spellCheck={false}
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-slate-800 bg-[#0A0F19] px-3.5 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-amber-500/70 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                className="min-h-[44px] rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
              >
                Save Settings
              </button>

              <button
                type="button"
                disabled={testingGemini}
                onClick={handleTestGemini}
                className="min-h-[44px] rounded-md border border-slate-700 bg-[#0A0F19] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-50 whitespace-nowrap"
              >
                {testingGemini ? 'Testing Gemini...' : 'Test Gemini'}
              </button>

              {savedBanner && (
                <span className="text-xs text-emerald-400">{savedBanner}</span>
              )}
            </div>
          </form>

          {testError && (
            <div
              role="alert"
              className="mt-5 rounded-md border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
            >
              {testError}
            </div>
          )}

          {testResult && (
            <div className="mt-5 rounded-md border border-emerald-500/35 bg-[#0A0F19] p-4">
              <p className="font-mono text-xs text-emerald-400">
                Structured JSON parsed successfully
              </p>
              <pre className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed text-slate-200">
                {JSON.stringify(testResult, null, 2)}
              </pre>
            </div>
          )}
        </section>

        {/* Right: Test Mode + Firebase & Account */}
        <div className="lg:col-span-5 space-y-6">
          {/* Test Mode */}
          <section
            className={`rounded-lg border p-6 ${
              settings.testMode
                ? 'border-red-500/50 bg-[#150E12]'
                : 'border-slate-800 bg-[#111824]'
            }`}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Test Mode
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Routes all reads and writes to{' '}
                  <code className="font-mono text-slate-300">users/&#123;uid&#125;/test/...</code>.
                  Real training data is never modified.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.testMode}
                onClick={handleToggleTestMode}
                className={`min-h-[36px] min-w-[64px] shrink-0 rounded-md px-3 font-mono text-xs font-semibold transition-colors ${
                  settings.testMode
                    ? 'bg-red-500 text-white hover:bg-red-400'
                    : 'border border-slate-700 bg-[#0A0F19] text-slate-300 hover:border-slate-500'
                }`}
              >
                {settings.testMode ? 'ON' : 'OFF'}
              </button>
            </div>

            {settings.testMode && (
              <div className="mt-5 space-y-4 border-t border-red-500/25 pt-5">
                <div>
                  <label
                    htmlFor="fake-day-key"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Simulated Current dayKey (YYYY-MM-DD)
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      id="fake-day-key"
                      type="date"
                      value={settings.fakeDayKey || todayKey}
                      onChange={(e) => handleFakeDateChange(e.target.value)}
                      className="min-h-[44px] flex-1 rounded-md border border-slate-700 bg-[#0A0F19] px-3 py-2 font-mono text-sm text-slate-100 focus:border-red-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAdvanceOneDay}
                      className="min-h-[44px] rounded-md border border-red-500/40 bg-red-500/15 px-3.5 font-mono text-xs font-semibold text-red-200 hover:bg-red-500/25 whitespace-nowrap"
                    >
                      +1 day
                    </button>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-xs border-y border-red-500/20 py-3.5">
                  <div>
                    <dt className="text-slate-400">Active Day / Attempt</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {state ? `Day ${state.currentProgramDay} · #${state.attempt}` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Misses / Error Log</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {state ? `${state.missesThisAttempt}/3 · ${errorCount} errors` : '—'}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={testActionBusy}
                    onClick={handleSeedSampleError}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-slate-700 bg-[#0A0F19] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50 whitespace-nowrap"
                  >
                    <FlaskConical className="h-3.5 w-3.5 shrink-0" />
                    <span>Add sample error</span>
                  </button>

                  <button
                    type="button"
                    disabled={testActionBusy}
                    onClick={handleResetTestNamespace}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-red-500/35 bg-[#0A0F19] px-3 py-1.5 text-xs font-medium text-red-300 hover:border-red-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Reset test data</span>
                  </button>
                </div>

                {testActionMsg && (
                  <p className="text-xs text-slate-300">{testActionMsg}</p>
                )}
              </div>
            )}
          </section>

          {/* Firebase Connection & Account */}
          <section className="rounded-lg border border-slate-800 bg-[#111824] p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-100">
                Firebase &amp; Account
              </h2>
              <button
                type="button"
                disabled={checkingFb}
                onClick={loadFbStatus}
                aria-label="Refresh Firebase status"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md border border-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingFb ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-slate-400">Account</dt>
                <dd className="font-mono text-slate-200 truncate">{userEmail}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-slate-400">Firestore status</dt>
                <dd
                  className={`font-mono font-medium ${
                    fbStatus?.connected
                      ? 'text-emerald-400'
                      : fbStatus?.configured
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }`}
                >
                  {fbStatus
                    ? fbStatus.connected
                      ? 'Connected'
                      : fbStatus.configured
                        ? 'Unreachable'
                        : 'Not configured'
                    : 'Checking...'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-slate-400">Offline cache</dt>
                <dd className="font-mono text-slate-300">
                  {fbStatus?.persistence ?? '—'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-slate-400">Namespace</dt>
                <dd className="font-mono text-slate-400 truncate max-w-[200px]">
                  {fbStatus?.namespace ?? '—'}
                </dd>
              </div>
            </dl>

            {fbStatus?.error && (
              <p className="mt-3 text-xs text-red-400">{fbStatus.error}</p>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-5">
              <div>
                <p className="text-xs font-medium text-slate-200">Install on Phone / Laptop</p>
                <p className="text-[11px] text-slate-400">
                  Add to your home screen to launch full-screen.
                </p>
              </div>
              <PWAInstallButton />
            </div>

            {!day1Done && (
              <div className="mt-5 border-t border-slate-800 pt-5 space-y-3">
                <div>
                  <p className="text-xs font-medium text-amber-300">
                    Reset to not-started
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    Clears <code className="font-mono text-slate-300">meta/state</code> and{' '}
                    <code className="font-mono text-slate-300">days/</code> so you can pick a new Day 1
                    start date later. Allowed only before Day 1 is completed. All other logs are preserved.
                  </p>
                </div>

                {!canResetToNotStarted ? (
                  <p className="text-xs text-slate-500">
                    Sprint is currently not started.
                  </p>
                ) : !confirmReset ? (
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => {
                      setConfirmReset(true);
                      setResetMsg(null);
                      setResetErr(null);
                    }}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-md border border-amber-500/45 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Reset to not-started</span>
                  </button>
                ) : (
                  <div className="rounded-md border border-red-500/40 bg-red-950/25 p-3 space-y-2.5">
                    <p className="text-xs text-red-200">
                      Confirm clearing <code className="font-mono">meta/state</code> and{' '}
                      <code className="font-mono">days/</code> and returning to not-started?
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={resetBusy}
                        onClick={() => void handleResetToNotStarted()}
                        className="min-h-[38px] rounded-md bg-red-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-400 disabled:opacity-50 whitespace-nowrap"
                      >
                        {resetBusy ? 'Resetting...' : 'Confirm reset'}
                      </button>
                      <button
                        type="button"
                        disabled={resetBusy}
                        onClick={() => setConfirmReset(false)}
                        className="min-h-[38px] rounded-md border border-slate-700 bg-[#0A0F19] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {resetMsg && (
                  <p className="text-xs text-emerald-400">{resetMsg}</p>
                )}
                {resetErr && (
                  <p className="text-xs text-red-400">{resetErr}</p>
                )}
              </div>
            )}

            <div className="mt-5 border-t border-slate-800 pt-5">
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-[#0A0F19] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-red-500/50 hover:text-red-300 whitespace-nowrap"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>Sign out</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
