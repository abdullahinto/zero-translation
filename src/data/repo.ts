import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
  type CollectionReference,
  type DocumentReference,
} from 'firebase/firestore';
import { getFirebaseDb, getPersistenceMode } from '../firebase/app';
import { isFirebaseConfigured } from '../firebase/config';
import { seed } from './seed';
import type {
  DailyBlockId,
  DailyMetricDoc,
  ErrorLogDoc,
  ProgramDayDoc,
  SpeakingLogDoc,
  StoryDoc,
  SubmissionDoc,
  UserProfileDoc,
  UserStateDoc,
  VocabProgressDoc,
} from './types';
import {
  applyProgramDayCompleted,
  createInitialDayDoc,
  createInitialUserState,
  evaluateDayBoundary,
  isDoubleLoadActive,
  isProgramDayComplete,
  reconcileBlockStatuses,
} from '../engine/day';

export interface RepoScope {
  uid: string;
  testMode: boolean;
}

/**
 * Resolves a Firestore DocumentReference inside either:
 * - Real namespace: users/{uid}/{col}/{docId}
 * - Test namespace: users/{uid}/test/sandbox/{col}/{docId}
 * Note: Firestore requires alternating collection/document segments (even length for docs).
 */
function scopedDoc(scope: RepoScope, colName: string, docId: string): DocumentReference {
  const db = getFirebaseDb();
  if (scope.testMode) {
    return doc(db, 'users', scope.uid, 'test', 'sandbox', colName, docId);
  }
  return doc(db, 'users', scope.uid, colName, docId);
}

function scopedCol(scope: RepoScope, colName: string): CollectionReference {
  const db = getFirebaseDb();
  if (scope.testMode) {
    return collection(db, 'users', scope.uid, 'test', 'sandbox', colName);
  }
  return collection(db, 'users', scope.uid, colName);
}

export function getDayDocId(attempt: number, programDay: number): string {
  return `${attempt}_${programDay}`;
}

export interface BootstrappedData {
  profile: UserProfileDoc;
  state: UserStateDoc;
  activeDayDoc: ProgramDayDoc;
  attemptDays: Record<number, ProgramDayDoc>;
  errorCount: number;
}

/**
 * Seeds profile and stories on first sign-in (or first test-mode entry),
 * evaluates calendar day boundaries / miss rules, and returns current training state.
 * Static seed data (calqueBank, vocab definitions, frameworks, errorTypes) stays bundled
 * and is never duplicated into Firestore.
 */
export async function bootstrapUserSpace(
  scope: RepoScope,
  todayKey: string
): Promise<BootstrappedData> {
  const profileRef = scopedDoc(scope, 'meta', 'profile');
  const stateRef = scopedDoc(scope, 'meta', 'state');

  const [profileSnap, stateSnap] = await Promise.all([
    getDoc(profileRef),
    getDoc(stateRef),
  ]);

  let profile: UserProfileDoc;
  if (!profileSnap.exists()) {
    profile = {
      ...seed.profile,
      attempt: 1,
      createdAt: Date.now(),
    };
    const batch = writeBatch(getFirebaseDb());
    batch.set(profileRef, profile);

    // Copy seed stories into Firestore on first sign-in
    for (const story of seed.stories) {
      const storyDoc: StoryDoc = {
        ...story,
        drafts: [],
        finalText: '',
      };
      batch.set(scopedDoc(scope, 'stories', story.id), storyDoc);
    }

    await batch.commit();
  } else {
    profile = profileSnap.data() as UserProfileDoc;
  }

  let state: UserStateDoc;
  let shouldResetCurrentDayBlocks = false;

  if (!stateSnap.exists()) {
    state = createInitialUserState(todayKey);
    await setDoc(stateRef, state);
  } else {
    const loadedState = stateSnap.data() as UserStateDoc;
    const evaluation = evaluateDayBoundary(loadedState, todayKey);
    state = evaluation.nextState;
    shouldResetCurrentDayBlocks = evaluation.shouldResetCurrentDayBlocks;

    if (evaluation.changed) {
      await setDoc(stateRef, state);
      if (evaluation.didReset && profile.attempt !== state.attempt) {
        profile = { ...profile, attempt: state.attempt };
        await setDoc(profileRef, profile);
      }
    }
  }

  // Determine which program day to display on Today screen
  const displayProgramDay = getDisplayProgramDay(state, todayKey);
  const doubleLoad = isDoubleLoadActive(state);

  let activeDayDoc = await getOrCreateProgramDay(
    scope,
    state.attempt,
    displayProgramDay,
    doubleLoad,
    todayKey,
    shouldResetCurrentDayBlocks && state.dayQuotaCompletedOn !== todayKey
  );

  // Reconcile block statuses with enabledBlocks config
  const reconciled = reconcileBlockStatuses(activeDayDoc.programDay, activeDayDoc.blocks);
  if (JSON.stringify(reconciled) !== JSON.stringify(activeDayDoc.blocks)) {
    activeDayDoc = { ...activeDayDoc, blocks: reconciled };
    await saveProgramDay(scope, activeDayDoc);
  }

  const [attemptDays, errorCount] = await Promise.all([
    getAttemptDays(scope, state.attempt),
    getErrorCount(scope),
  ]);

  attemptDays[activeDayDoc.programDay] = activeDayDoc;

  return {
    profile,
    state,
    activeDayDoc,
    attemptDays,
    errorCount,
  };
}

export function getDisplayProgramDay(state: UserStateDoc, todayKey: string): number {
  if (
    state.dayQuotaCompletedOn === todayKey &&
    state.completedToday.length > 0
  ) {
    return state.completedToday[state.completedToday.length - 1];
  }
  return state.currentProgramDay;
}

export async function getUserState(scope: RepoScope): Promise<UserStateDoc | null> {
  const snap = await getDoc(scopedDoc(scope, 'meta', 'state'));
  return snap.exists() ? (snap.data() as UserStateDoc) : null;
}

export async function saveUserState(
  scope: RepoScope,
  state: UserStateDoc
): Promise<void> {
  await setDoc(scopedDoc(scope, 'meta', 'state'), state);
}

export async function dismissResetNotice(
  scope: RepoScope,
  state: UserStateDoc
): Promise<UserStateDoc> {
  const next: UserStateDoc = { ...state, pendingResetNotice: null };
  await saveUserState(scope, next);
  return next;
}

export async function getOrCreateProgramDay(
  scope: RepoScope,
  attempt: number,
  programDay: number,
  isDoubleLoad: boolean,
  todayKey: string,
  forceResetUnfinished: boolean = false
): Promise<ProgramDayDoc> {
  const ref = scopedDoc(scope, 'days', getDayDocId(attempt, programDay));
  const snap = await getDoc(ref);

  if (snap.exists() && !forceResetUnfinished) {
    const existing = snap.data() as ProgramDayDoc;
    if (existing.isDoubleLoad !== isDoubleLoad && !existing.completedDayKey) {
      const updated: ProgramDayDoc = { ...existing, isDoubleLoad };
      await setDoc(ref, updated);
      return updated;
    }
    return existing;
  }

  if (snap.exists() && forceResetUnfinished) {
    const existing = snap.data() as ProgramDayDoc;
    if (existing.completedDayKey) {
      return existing;
    }
  }

  const fresh = createInitialDayDoc(programDay, attempt, isDoubleLoad, todayKey);
  await setDoc(ref, fresh);
  return fresh;
}

export async function saveProgramDay(
  scope: RepoScope,
  dayDoc: ProgramDayDoc
): Promise<void> {
  const ref = scopedDoc(scope, 'days', getDayDocId(dayDoc.attempt, dayDoc.programDay));
  await setDoc(ref, dayDoc);
}

export async function getAttemptDays(
  scope: RepoScope,
  attempt: number
): Promise<Record<number, ProgramDayDoc>> {
  const q = query(scopedCol(scope, 'days'), where('attempt', '==', attempt));
  const snap = await getDocs(q);
  const map: Record<number, ProgramDayDoc> = {};
  snap.forEach((d) => {
    const data = d.data() as ProgramDayDoc;
    map[data.programDay] = data;
  });
  return map;
}

export async function startBlock(
  scope: RepoScope,
  dayDoc: ProgramDayDoc,
  blockId: DailyBlockId,
  todayKey: string
): Promise<ProgramDayDoc> {
  const existing = dayDoc.blocks[blockId];
  if (!existing || (existing.status !== 'ready' && existing.status !== 'in_progress')) {
    return dayDoc;
  }

  const startedAt = existing.startedAt ?? Date.now();
  const nextBlocks = reconcileBlockStatuses(dayDoc.programDay, {
    ...dayDoc.blocks,
    [blockId]: {
      ...existing,
      status: 'in_progress',
      startedAt,
    },
  });

  const updated: ProgramDayDoc = {
    ...dayDoc,
    startedDayKey: dayDoc.startedDayKey ?? todayKey,
    blocks: nextBlocks,
  };

  await saveProgramDay(scope, updated);
  return updated;
}

export interface CompleteBlockResult {
  updatedDayDoc: ProgramDayDoc;
  updatedState: UserStateDoc;
  nextActiveDayDoc: ProgramDayDoc;
  dayCompleted: boolean;
}

export async function completeBlock(
  scope: RepoScope,
  state: UserStateDoc,
  dayDoc: ProgramDayDoc,
  blockId: DailyBlockId,
  todayKey: string,
  resultRef: string | null = null
): Promise<CompleteBlockResult> {
  const existing = dayDoc.blocks[blockId];
  const now = Date.now();

  const nextBlocks = reconcileBlockStatuses(dayDoc.programDay, {
    ...dayDoc.blocks,
    [blockId]: {
      status: 'done',
      startedAt: existing?.startedAt ?? now,
      completedAt: now,
      resultRef: resultRef ?? existing?.resultRef ?? null,
    },
  });

  let updatedDayDoc: ProgramDayDoc = {
    ...dayDoc,
    startedDayKey: dayDoc.startedDayKey ?? todayKey,
    blocks: nextBlocks,
  };

  const dayCompleted = isProgramDayComplete(updatedDayDoc);
  let updatedState = state;
  let nextActiveDayDoc = updatedDayDoc;

  if (dayCompleted) {
    updatedDayDoc = {
      ...updatedDayDoc,
      completedDayKey: todayKey,
    };
    await saveProgramDay(scope, updatedDayDoc);

    updatedState = applyProgramDayCompleted(state, updatedDayDoc.programDay, todayKey);
    await saveUserState(scope, updatedState);

    // If Double Load still has a second required day today, create & load it immediately
    if (
      updatedState.dayQuotaCompletedOn !== todayKey &&
      updatedState.currentProgramDay !== updatedDayDoc.programDay
    ) {
      nextActiveDayDoc = await getOrCreateProgramDay(
        scope,
        updatedState.attempt,
        updatedState.currentProgramDay,
        isDoubleLoadActive(updatedState),
        todayKey
      );
    }
  } else {
    await saveProgramDay(scope, updatedDayDoc);
  }

  return {
    updatedDayDoc,
    updatedState,
    nextActiveDayDoc,
    dayCompleted,
  };
}

// ============================================================================
// Phase 2-5 Collection Repositories (ready for future phases + Phase 1 tests)
// ============================================================================

export async function saveSubmission(
  scope: RepoScope,
  submission: Omit<SubmissionDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'submissions'), submission);
  return ref.id;
}

export async function updateSubmission(
  scope: RepoScope,
  submissionId: string,
  patch: Partial<SubmissionDoc>
): Promise<void> {
  await setDoc(scopedDoc(scope, 'submissions', submissionId), patch, { merge: true });
}

export async function addErrorLog(
  scope: RepoScope,
  entry: Omit<ErrorLogDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'errors'), entry);
  return ref.id;
}

export async function getErrorLogs(scope: RepoScope): Promise<ErrorLogDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'errors'));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ErrorLogDoc, 'id'>) }));
}

export async function getErrorCount(scope: RepoScope): Promise<number> {
  const snap = await getDocs(scopedCol(scope, 'errors'));
  return snap.size;
}

/**
 * Lazily creates vocab/{vocabId} only when an item is first introduced.
 */
export async function touchVocabItem(
  scope: RepoScope,
  vocabId: string,
  todayKey: string
): Promise<VocabProgressDoc> {
  const ref = scopedDoc(scope, 'vocab', vocabId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    return snap.data() as VocabProgressDoc;
  }
  const initial: VocabProgressDoc = {
    status: 'learning',
    uses: [],
    nextDueAt: null,
    introducedDayKey: todayKey,
  };
  await setDoc(ref, initial);
  return initial;
}

export async function getStories(scope: RepoScope): Promise<StoryDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'stories'));
  return snap.docs.map((d) => d.data() as StoryDoc);
}

export async function addSpeakingLog(
  scope: RepoScope,
  entry: Omit<SpeakingLogDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'speakingLogs'), entry);
  return ref.id;
}

export async function saveDailyMetric(
  scope: RepoScope,
  metric: DailyMetricDoc
): Promise<void> {
  await setDoc(scopedDoc(scope, 'metrics', metric.dayKey), metric, { merge: true });
}

/**
 * Clears ONLY the test namespace (users/{uid}/test/sandbox/*).
 * Never touches real user data.
 */
export async function resetTestNamespace(uid: string): Promise<void> {
  const testScope: RepoScope = { uid, testMode: true };
  const collectionsToClear = [
    'meta',
    'days',
    'submissions',
    'errors',
    'vocab',
    'stories',
    'speakingLogs',
    'metrics',
  ];

  for (const colName of collectionsToClear) {
    const snap = await getDocs(scopedCol(testScope, colName));
    for (const d of snap.docs) {
      await deleteDoc(d.ref);
    }
  }
}

export interface FirebaseStatusInfo {
  configured: boolean;
  connected: boolean;
  persistence: string;
  namespace: string;
  error: string | null;
}

export async function checkFirebaseStatus(
  scope: RepoScope | null
): Promise<FirebaseStatusInfo> {
  if (!isFirebaseConfigured()) {
    return {
      configured: false,
      connected: false,
      persistence: 'unconfigured',
      namespace: 'not connected',
      error: 'Placeholder config in src/firebase/config.ts',
    };
  }

  if (!scope) {
    return {
      configured: true,
      connected: false,
      persistence: getPersistenceMode(),
      namespace: 'signed out',
      error: null,
    };
  }

  try {
    await getDoc(scopedDoc(scope, 'meta', 'state'));
    return {
      configured: true,
      connected: true,
      persistence: getPersistenceMode(),
      namespace: scope.testMode
        ? `users/${scope.uid}/test/sandbox`
        : `users/${scope.uid}`,
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      persistence: getPersistenceMode(),
      namespace: scope.testMode
        ? `users/${scope.uid}/test/sandbox`
        : `users/${scope.uid}`,
      error: err instanceof Error ? err.message : 'Unable to reach Firestore',
    };
  }
}
