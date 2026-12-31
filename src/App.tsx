import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { BarChart3, BookOpen, CalendarDays, Grid3X3, Settings as SettingsIcon } from 'lucide-react';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ResetNoticeModal } from './components/ResetNoticeModal';
import {
  bootstrapUserSpace,
  completeBlock,
  dismissResetNotice,
  getDisplayProgramDay,
  startBlock,
  startSprint,
  subscribeToAttemptDays,
  subscribeToUserState,
  type RepoScope,
} from './data/repo';
import { loadSettings, saveSettings, type AppSettings } from './data/settings';
import type {
  DailyBlockDef,
  DailyBlockId,
  ProgramDayDoc,
  UserStateDoc,
} from './data/types';
import {
  diffDayKeys,
  getBlockSpecsForDay,
  getKarachiDayKey,
  getNextUnlockedBlockId,
  getSprintStartDate,
  isPreSprint,
  isSprintNotStarted,
} from './engine/day';
import { isBlockBuilt } from './engine/enabledBlocks';
import {
  signInWithGoogle,
  signOutUser,
  subscribeToAuth,
} from './firebase/app';
import { ALLOWED_EMAIL, isFirebaseConfigured } from './firebase/config';
import { CloseDayScreen } from './screens/CloseDayScreen';
import { CxChatScreen } from './screens/CxChatScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { ErrorGymScreen } from './screens/ErrorGymScreen';
import { FlowModeScreen } from './screens/FlowModeScreen';
import { ForgeScreen } from './screens/ForgeScreen';
import { IbexFinalPrepScreen } from './screens/IbexFinalPrepScreen';
import { MainTaskScreen } from './screens/MainTaskScreen';
import { MockExamScreen } from './screens/MockExamScreen';
import { ProgramMapScreen } from './screens/ProgramMapScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SignInScreen } from './screens/SignInScreen';
import { SpeakingImportScreen } from './screens/SpeakingImportScreen';
import { TodayScreen } from './screens/TodayScreen';
import { VocabForgeScreen } from './screens/VocabForgeScreen';

type NavTab = 'today' | 'dashboard' | 'forge' | 'map' | 'settings';

const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isOwner(uid) {
      return request.auth != null
        && request.auth.uid == uid
        && request.auth.token.email == '${ALLOWED_EMAIL}';
    }

    match /users/{uid}/{document=**} {
      allow read, write: if isOwner(uid);
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<NavTab>('today');
  const [activeBlockId, setActiveBlockId] = useState<DailyBlockId | null>(null);

  const [loadingSpace, setLoadingSpace] = useState(false);
  const [spaceError, setSpaceError] = useState<string | null>(null);
  const [userState, setUserState] = useState<UserStateDoc | null>(null);
  const [activeDayDoc, setActiveDayDoc] = useState<ProgramDayDoc | null>(null);
  const [attemptDays, setAttemptDays] = useState<Record<number, ProgramDayDoc>>({});
  const [errorCount, setErrorCount] = useState(0);

  const [startingBlockId, setStartingBlockId] = useState<DailyBlockId | null>(null);
  const [startingSprint, setStartingSprint] = useState(false);
  const [completingBlock, setCompletingBlock] = useState(false);
  const [acknowledgingReset, setAcknowledgingReset] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);

  // Live Asia/Karachi training dayKey (05:00 PKT boundary) kept in sync with clock & other tabs
  const [liveRealDayKey, setLiveRealDayKey] = useState<string>(() => getKarachiDayKey());

  const todayKey = useMemo(() => {
    if (
      settings.testMode &&
      settings.fakeDayKey &&
      /^\d{4}-\d{2}-\d{2}$/.test(settings.fakeDayKey.trim())
    ) {
      return settings.fakeDayKey.trim();
    }
    return liveRealDayKey;
  }, [settings.testMode, settings.fakeDayKey, liveRealDayKey]);

  const scope: RepoScope | null = useMemo(() => {
    if (!user) return null;
    return { uid: user.uid, testMode: settings.testMode };
  }, [user, settings.testMode]);

  const todayKeyRef = useRef(todayKey);
  todayKeyRef.current = todayKey;

  const userStateRef = useRef<UserStateDoc | null>(null);
  userStateRef.current = userState;

  const completingBlockRef = useRef(false);

  // Subscribe to Firebase Auth & enforce strict single-user allowlist
  useEffect(() => {
    const unsubscribe = subscribeToAuth(async (nextUser) => {
      if (nextUser) {
        const email = (nextUser.email ?? '').toLowerCase();
        if (email !== ALLOWED_EMAIL) {
          setUser(null);
          setAuthError('This is a personal app');
          try {
            await signOutUser();
          } catch {
            // ignore
          }
        } else {
          setUser(nextUser);
          setAuthError(null);
        }
      } else {
        setUser(null);
      }
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  const syncTrainingState = useCallback(
    async (targetScope: RepoScope, targetDayKey: string) => {
      setLoadingSpace(true);
      setSpaceError(null);
      try {
        const data = await bootstrapUserSpace(targetScope, targetDayKey);
        setUserState(data.state);
        setActiveDayDoc(data.activeDayDoc);
        setAttemptDays(data.attemptDays);
        setErrorCount(data.errorCount);
      } catch (err) {
        setSpaceError(
          err instanceof Error ? err.message : 'Failed to load training data.'
        );
      } finally {
        setLoadingSpace(false);
      }
    },
    []
  );

  // Initial load & re-sync whenever scope (testMode) or live todayKey changes
  useEffect(() => {
    if (!scope) {
      setUserState(null);
      setActiveDayDoc(null);
      setAttemptDays({});
      setActiveBlockId(null);
      return;
    }
    void syncTrainingState(scope, todayKey);
  }, [scope, todayKey, syncTrainingState]);

  // Clear active block if dayKey rolls over (e.g. past 05:00 PKT)
  const prevTodayKeyRef = useRef<string>(todayKey);
  useEffect(() => {
    if (prevTodayKeyRef.current !== todayKey) {
      prevTodayKeyRef.current = todayKey;
      setActiveBlockId(null);
    }
  }, [todayKey]);

  // Live day-boundary watcher: focus, visibilitychange, and 30s interval
  useEffect(() => {
    if (!scope) return;

    const checkRollover = (forceResync: boolean) => {
      if (document.visibilityState === 'hidden') return;
      const freshRealKey = getKarachiDayKey();
      const currentSettings = loadSettings();

      if (!currentSettings.testMode) {
        if (freshRealKey !== todayKeyRef.current) {
          setLiveRealDayKey(freshRealKey);
          setActiveBlockId(null);
          return; // todayKey state change triggers syncTrainingState automatically
        }
        if (forceResync) {
          void syncTrainingState(
            { uid: scope.uid, testMode: false },
            freshRealKey
          );
        }
      } else if (forceResync) {
        const fakeKey =
          currentSettings.fakeDayKey &&
          /^\d{4}-\d{2}-\d{2}$/.test(currentSettings.fakeDayKey.trim())
            ? currentSettings.fakeDayKey.trim()
            : freshRealKey;
        void syncTrainingState({ uid: scope.uid, testMode: true }, fakeKey);
      }
    };

    const handleFocusOrVisibility = () => checkRollover(true);
    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);
    const intervalId = window.setInterval(() => checkRollover(false), 30_000);

    return () => {
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
      window.clearInterval(intervalId);
    };
  }, [scope, syncTrainingState]);

  // Real-time Firestore onSnapshot for meta/state (cross-tab sync & live rollover propagation)
  useEffect(() => {
    if (!scope) return;
    let isFirstSnapshot = true;

    const unsub = subscribeToUserState(
      scope,
      (remoteState) => {
        if (!remoteState || !('sprintStartDate' in remoteState)) {
          // Another tab reset to not-started, wiped test namespace, or a legacy doc needs migration
          if (!isFirstSnapshot) {
            setActiveBlockId(null);
            void syncTrainingState(scope, todayKeyRef.current);
          }
          isFirstSnapshot = false;
          return;
        }
        isFirstSnapshot = false;

        const prev = userStateRef.current;
        const remoteDayKey = remoteState.lastEvaluatedDayKey;

        // If another tab detected a 05:00 PKT rollover first, advance liveRealDayKey immediately
        if (!scope.testMode && remoteDayKey && remoteDayKey > todayKeyRef.current) {
          const clockKey = getKarachiDayKey();
          const syncedKey = clockKey > remoteDayKey ? clockKey : remoteDayKey;
          setLiveRealDayKey(syncedKey);
          setActiveBlockId(null);
        } else if (
          prev &&
          (prev.attempt !== remoteState.attempt ||
            prev.currentProgramDay !== remoteState.currentProgramDay ||
            prev.lastEvaluatedDayKey !== remoteState.lastEvaluatedDayKey)
        ) {
          // Another tab advanced the program day, triggered a reset, or rolled over
          setActiveBlockId(null);
        }

        setUserState(remoteState);
      },
      (err) => {
        setSpaceError(err.message);
      }
    );

    return () => unsub();
  }, [scope, syncTrainingState]);

  // Real-time Firestore onSnapshot for active attempt's days/ collection
  const currentAttempt = userState?.attempt ?? null;
  useEffect(() => {
    if (!scope || currentAttempt === null) return;

    const unsub = subscribeToAttemptDays(
      scope,
      currentAttempt,
      (remoteDays) => {
        setAttemptDays(remoteDays);
      },
      (err) => {
        setSpaceError(err.message);
      }
    );

    return () => unsub();
  }, [scope, currentAttempt]);

  // Keep activeDayDoc synchronized with live userState + live attemptDays + live todayKey
  const missingDaySyncKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!userState) return;
    // When not started, no days/ docs exist yet in Firestore — keep in-memory Day 1 doc
    if (isSprintNotStarted(getSprintStartDate(userState))) return;
    const displayDay = getDisplayProgramDay(userState, todayKey);
    const liveDay = attemptDays[displayDay];
    const syncKey = `${scope?.testMode ? 'test' : 'real'}_${userState.attempt}_${displayDay}_${todayKey}`;
    if (liveDay) {
      missingDaySyncKeyRef.current = null;
      setActiveDayDoc(liveDay);
    } else if (
      scope &&
      !loadingSpace &&
      !spaceError &&
      missingDaySyncKeyRef.current !== syncKey
    ) {
      missingDaySyncKeyRef.current = syncKey;
      // Another tab rolled over or unlocked a new program day whose doc hasn't arrived yet
      void syncTrainingState(scope, todayKey);
    }
  }, [userState, attemptDays, todayKey, scope, loadingSpace, spaceError, syncTrainingState]);

  const handleSignIn = async () => {
    setAuthError(null);
    if (!isFirebaseConfigured()) {
      setAuthError(
        'Firebase config is not set yet. Paste your real Firebase web config into src/firebase/config.ts.'
      );
      return;
    }
    setAuthLoading(true);
    try {
      const signedInUser = await signInWithGoogle();
      const email = (signedInUser.email ?? '').toLowerCase();
      if (email !== ALLOWED_EMAIL) {
        await signOutUser();
        setUser(null);
        setAuthError('This is a personal app');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setUser(null);
    setActiveBlockId(null);
    setActiveTab('today');
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const next = saveSettings(patch);
    setSettings(next);
    if (patch.testMode !== undefined || patch.fakeDayKey !== undefined) {
      setActiveBlockId(null);
    }
  };

  const handleStartSprint = async (startDayKey: string) => {
    if (!scope || startingSprint) return;
    setStartingSprint(true);
    try {
      const result = await startSprint(scope, startDayKey);
      setActiveBlockId(null);
      setUserState(result.state);
      setActiveDayDoc(result.activeDayDoc);
      setAttemptDays({ [result.activeDayDoc.programDay]: result.activeDayDoc });
    } finally {
      setStartingSprint(false);
    }
  };

  const handleStartBlock = async (blockSpec: DailyBlockDef) => {
    if (!scope || !activeDayDoc || !userState) return;
    const startKey = getSprintStartDate(userState);
    if (isSprintNotStarted(startKey) || isPreSprint(todayKey, startKey)) return;
    if (userState.dayQuotaCompletedOn === todayKey) return;
    if (blockSpec.id !== getNextUnlockedBlockId(activeDayDoc)) return;

    // Built modules manage their own start timing (e.g., Main Task starts timer only on "Start writing")
    if (isBlockBuilt(blockSpec.id)) {
      setActiveBlockId(blockSpec.id);
      return;
    }

    setStartingBlockId(blockSpec.id);
    try {
      const updated = await startBlock(scope, activeDayDoc, blockSpec.id, todayKey);
      setActiveDayDoc(updated);
      setAttemptDays((prev) => ({ ...prev, [updated.programDay]: updated }));
      setActiveBlockId(blockSpec.id);
    } finally {
      setStartingBlockId(null);
    }
  };

  const handleMarkBlockDone = async (resultRef: string | null = null) => {
    if (!scope || !userState || !activeDayDoc || !activeBlockId || completingBlockRef.current) {
      return;
    }
    completingBlockRef.current = true;
    setCompletingBlock(true);
    try {
      const result = await completeBlock(
        scope,
        userState,
        activeDayDoc,
        activeBlockId,
        todayKey,
        resultRef
      );
      setUserState(result.updatedState);
      setActiveDayDoc(result.nextActiveDayDoc);
      setAttemptDays((prev) => ({
        ...prev,
        [result.updatedDayDoc.programDay]: result.updatedDayDoc,
        [result.nextActiveDayDoc.programDay]: result.nextActiveDayDoc,
      }));
      setActiveBlockId(null);
    } finally {
      completingBlockRef.current = false;
      setCompletingBlock(false);
    }
  };

  const handleAcknowledgeReset = async () => {
    if (!scope || !userState) return;
    setAcknowledgingReset(true);
    try {
      const nextState = await dismissResetNotice(scope, userState);
      setUserState(nextState);
    } finally {
      setAcknowledgingReset(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#090D14]">
        <p className="font-mono text-xs text-slate-500">Loading Zero Translation...</p>
      </div>
    );
  }

  if (!user || !scope) {
    return (
      <SignInScreen
        onSignIn={handleSignIn}
        loading={authLoading}
        error={authError}
      />
    );
  }

  const activeBlockSpec =
    activeBlockId && activeDayDoc
      ? getBlockSpecsForDay(activeDayDoc.programDay).find(
          (b) => b.id === activeBlockId
        ) ?? null
      : null;

  return (
    <div className="min-h-dvh flex flex-col bg-[#090D14] text-slate-100">
      {/* Persistent Red Test Mode Banner */}
      {settings.testMode && (
        <div
          role="status"
          className="sticky top-0 z-40 flex items-center justify-between gap-4 border-b border-red-400/50 bg-red-600 px-4 py-1.5 text-xs font-mono font-semibold text-white"
        >
          <span className="truncate">
            TEST MODE · Simulated date: {todayKey} (real data untouched)
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('settings');
            }}
            className="underline underline-offset-2 hover:text-red-100 whitespace-nowrap shrink-0"
          >
            Settings
          </button>
        </div>
      )}

      {/* Desktop 3-Zone Top Bar & Mobile Compact Header */}
      <header
        className={`sticky ${
          settings.testMode ? 'top-[29px]' : 'top-0'
        } z-30 border-b border-slate-800/90 bg-[#090D14]/95 backdrop-blur-sm`}
      >
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Brand wordmark (single text element) */}
          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('today');
            }}
            className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Zero Translation
          </button>

          {/* Zone 2: Desktop Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => {
                setActiveBlockId(null);
                setActiveTab('today');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'today'
                  ? 'text-amber-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveBlockId(null);
                setActiveTab('dashboard');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'dashboard'
                  ? 'text-amber-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Dashboard
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveBlockId(null);
                setActiveTab('forge');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'forge'
                  ? 'text-amber-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Forge
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveBlockId(null);
                setActiveTab('map');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'map'
                  ? 'text-amber-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Map
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveBlockId(null);
                setActiveTab('settings');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'settings'
                  ? 'text-amber-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Settings
            </button>
          </nav>

          {/* Zone 3: Optional Install button + crisp Day indicator */}
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton compact />
            <span className="font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
              {!userState
                ? todayKey
                : isSprintNotStarted(getSprintStartDate(userState))
                  ? 'Not started'
                  : isPreSprint(todayKey, getSprintStartDate(userState))
                    ? diffDayKeys(todayKey, getSprintStartDate(userState)!) === 1
                      ? 'Starts tomorrow'
                      : `Starts ${getSprintStartDate(userState)}`
                    : `Day ${userState.currentProgramDay} / 90`}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 pt-6 pb-24 md:pb-12">
        {spaceError && (
          <div
            role="alert"
            className="mb-6 rounded-lg border border-red-500/40 bg-red-950/30 p-5 text-sm text-red-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-medium text-red-300">{spaceError}</p>
              <button
                type="button"
                disabled={loadingSpace}
                onClick={() => void syncTrainingState(scope, todayKey)}
                className="min-h-[36px] rounded-md border border-red-400/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-100 hover:bg-red-500/25 disabled:opacity-50 whitespace-nowrap"
              >
                {loadingSpace ? 'Retrying...' : 'Retry connection'}
              </button>
            </div>

            {spaceError.toLowerCase().includes('permission') && (
              <div className="mt-4 border-t border-red-500/25 pt-4 text-xs text-slate-300 space-y-3">
                <p>
                  Your Firebase project&apos;s Firestore security rules are blocking access. Open{' '}
                  <span className="text-slate-100 font-medium">
                    Firebase Console → Firestore Database → Rules
                  </span>
                  , paste the rules below, click <span className="text-slate-100 font-medium">Publish</span>, then click Retry.
                </p>
                <div className="relative">
                  <pre className="overflow-x-auto rounded-md border border-slate-800 bg-[#0A0F19] p-3.5 font-mono text-[11px] leading-relaxed text-slate-200">
                    {FIRESTORE_RULES_SNIPPET}
                  </pre>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
                        setCopiedRules(true);
                        window.setTimeout(() => setCopiedRules(false), 2000);
                      } catch {
                        // ignore clipboard errors
                      }
                    }}
                    className="mt-2 min-h-[36px] rounded-md border border-slate-700 bg-[#111824] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-500/60 hover:text-amber-300"
                  >
                    {copiedRules ? 'Copied rules' : 'Copy Firestore rules'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'settings' && !activeBlockSpec ? (
          <SettingsScreen
            userEmail={user.email ?? ALLOWED_EMAIL}
            scope={scope}
            settings={settings}
            state={userState}
            attemptDays={attemptDays}
            todayKey={todayKey}
            errorCount={errorCount}
            onUpdateSettings={handleUpdateSettings}
            onRefreshState={() => syncTrainingState(scope, todayKey)}
            onSignOut={handleSignOut}
          />
        ) : loadingSpace && !userState ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5 h-72 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse" />
            <div className="lg:col-span-7 h-96 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse" />
          </div>
        ) : userState && activeDayDoc ? (
          activeBlockSpec ? (
            activeBlockSpec.id === 'flow' ? (
              <FlowModeScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onDayDocUpdated={(nextDoc) => {
                  setActiveDayDoc(nextDoc);
                  setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                }}
                onBack={() => setActiveBlockId(null)}
                onCompleteFlowBlock={(refId) => handleMarkBlockDone(refId)}
                completingBlock={completingBlock}
              />
            ) : activeBlockSpec.id === 'gym' ? (
              <ErrorGymScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onDayDocUpdated={(nextDoc) => {
                  setActiveDayDoc(nextDoc);
                  setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                }}
                onBack={() => setActiveBlockId(null)}
                onCompleteGymBlock={(refId) => handleMarkBlockDone(refId)}
                completingBlock={completingBlock}
              />
            ) : activeBlockSpec.id === 'vocab' ? (
              <VocabForgeScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onDayDocUpdated={(nextDoc) => {
                  setActiveDayDoc(nextDoc);
                  setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                }}
                onBack={() => setActiveBlockId(null)}
                onCompleteVocabBlock={(refId) => handleMarkBlockDone(refId)}
                completingBlock={completingBlock}
              />
            ) : activeBlockSpec.id === 'main' ? (
              activeDayDoc.mainTaskType === 'cx_chat' ? (
                <CxChatScreen
                  scope={scope}
                  dayDoc={activeDayDoc}
                  todayKey={todayKey}
                  onDayDocUpdated={(nextDoc) => {
                    setActiveDayDoc(nextDoc);
                    setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                  }}
                  onBack={() => setActiveBlockId(null)}
                  onCompleteMainBlock={(refId) => handleMarkBlockDone(refId)}
                  completingBlock={completingBlock}
                />
              ) : activeDayDoc.mainTaskType === 'ibex_final_prep' ? (
                <IbexFinalPrepScreen
                  scope={scope}
                  dayDoc={activeDayDoc}
                  todayKey={todayKey}
                  onDayDocUpdated={(nextDoc) => {
                    setActiveDayDoc(nextDoc);
                    setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                  }}
                  onBack={() => setActiveBlockId(null)}
                  onCompleteMainBlock={(refId) => handleMarkBlockDone(refId)}
                  completingBlock={completingBlock}
                />
              ) : (
                <MainTaskScreen
                  scope={scope}
                  dayDoc={activeDayDoc}
                  todayKey={todayKey}
                  onDayDocUpdated={(nextDoc) => {
                    setActiveDayDoc(nextDoc);
                    setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                  }}
                  onBack={() => setActiveBlockId(null)}
                  onCompleteMainBlock={(refId) => handleMarkBlockDone(refId)}
                  completingBlock={completingBlock}
                />
              )
            ) : activeBlockSpec.id === 'mock' ? (
              <MockExamScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onDayDocUpdated={(nextDoc) => {
                  setActiveDayDoc(nextDoc);
                  setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                }}
                onBack={() => setActiveBlockId(null)}
                onCompleteMockBlock={(refId) => handleMarkBlockDone(refId)}
                completingBlock={completingBlock}
              />
            ) : activeBlockSpec.id === 'speaking_import' ? (
              <SpeakingImportScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onDayDocUpdated={(nextDoc) => {
                  setActiveDayDoc(nextDoc);
                  setAttemptDays((prev) => ({ ...prev, [nextDoc.programDay]: nextDoc }));
                }}
                onBack={() => setActiveBlockId(null)}
                onCompleteSpeakingBlock={(refId) => handleMarkBlockDone(refId)}
                completingBlock={completingBlock}
              />
            ) : (
              <CloseDayScreen
                scope={scope}
                dayDoc={activeDayDoc}
                todayKey={todayKey}
                onBack={() => setActiveBlockId(null)}
                onCloseDay={() => handleMarkBlockDone(null)}
                closing={completingBlock}
              />
            )
          ) : activeTab === 'today' ? (
            <TodayScreen
              scope={scope}
              state={userState}
              dayDoc={activeDayDoc}
              todayKey={todayKey}
              startingBlockId={startingBlockId}
              startingSprint={startingSprint}
              onStartSprint={handleStartSprint}
              onStartBlock={handleStartBlock}
            />
          ) : activeTab === 'dashboard' ? (
            <DashboardScreen scope={scope} state={userState} todayKey={todayKey} />
          ) : activeTab === 'forge' ? (
            <ForgeScreen scope={scope} />
          ) : (
            <ProgramMapScreen
              state={userState}
              attemptDays={attemptDays}
              todayKey={todayKey}
            />
          )
        ) : null}
      </main>

      {/* Mobile Bottom Tab Bar (< 768px) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 bg-[#090D14]/95 backdrop-blur-md md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('today');
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'today' ? 'text-amber-400' : 'text-slate-400'
            }`}
          >
            <CalendarDays className="h-5 w-5" />
            <span className="text-[11px] font-medium">Today</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('dashboard');
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'dashboard' ? 'text-amber-400' : 'text-slate-400'
            }`}
          >
            <BarChart3 className="h-5 w-5" />
            <span className="text-[11px] font-medium">Stats</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('forge');
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'forge' ? 'text-amber-400' : 'text-slate-400'
            }`}
          >
            <BookOpen className="h-5 w-5" />
            <span className="text-[11px] font-medium">Forge</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('map');
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'map' ? 'text-amber-400' : 'text-slate-400'
            }`}
          >
            <Grid3X3 className="h-5 w-5" />
            <span className="text-[11px] font-medium">Map</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveBlockId(null);
              setActiveTab('settings');
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'settings' ? 'text-amber-400' : 'text-slate-400'
            }`}
          >
            <SettingsIcon className="h-5 w-5" />
            <span className="text-[11px] font-medium">Settings</span>
          </button>
        </div>
      </nav>

      {/* Full-Screen Sprint / Phase Reset Notice */}
      {userState?.pendingResetNotice && (
        <ResetNoticeModal
          notice={userState.pendingResetNotice}
          onAcknowledge={handleAcknowledgeReset}
          acknowledging={acknowledgingReset}
        />
      )}
    </div>
  );
}
