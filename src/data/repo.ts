import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type CollectionReference,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFirebaseDb, getPersistenceMode } from '../firebase/app';
import { isFirebaseConfigured } from '../firebase/config';
import { seed } from './seed';
import type {
  DailyBlockId,
  DailyMetricDoc,
  ErrorLogDoc,
  MockDoc,
  ProgramDayDoc,
  SpeakingLogDoc,
  StoryDoc,
  SubmissionDoc,
  UserProfileDoc,
  UserProgressDoc,
  UserStateDoc,
  VocabProgressDoc,
} from './types';
import {
  applyProgramDayCompleted,
  createInitialDayDoc,
  createInitialUserState,
  evaluateDayBoundary,
  getSprintStartDate,
  isDoubleLoadActive,
  isProgramDayComplete,
  isSprintNotStarted,
  reconcileBlockStatuses,
} from '../engine/day';
import { computeNextVocabState } from '../engine/vocab';

function isOfflineTransactionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('offline') ||
    msg.includes('network')
  );
}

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
  const db = getFirebaseDb();
  const profileRef = scopedDoc(scope, 'meta', 'profile');
  const stateRef = scopedDoc(scope, 'meta', 'state');

  const initialProfileSnap = await getDoc(profileRef);
  let profile: UserProfileDoc;

  if (!initialProfileSnap.exists()) {
    profile = {
      ...seed.profile,
      attempt: 1,
      createdAt: Date.now(),
    };
    const batch = writeBatch(db);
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
    profile = initialProfileSnap.data() as UserProfileDoc;
  }

  // One-time migration: legacy meta/state docs created before flexible start
  // have no `sprintStartDate` field. Clear meta/state and all docs in days/,
  // set sprintStartDate to null, and leave errors/, vocab/, stories/,
  // speakingLogs/, submissions/, metrics/, and mocks/ completely untouched.
  const initialStateSnap = await getDoc(stateRef);
  if (initialStateSnap.exists()) {
    const rawState = initialStateSnap.data() as Record<string, unknown>;
    if (!('sprintStartDate' in rawState)) {
      await clearStateAndDays(scope);
      const migratedState = createInitialUserState(todayKey, null);
      await setDoc(stateRef, migratedState);
      if (initialProfileSnap.exists()) {
        profile = { ...profile, attempt: 1, sprintStartDate: null };
        await setDoc(profileRef, { attempt: 1, sprintStartDate: null }, { merge: true });
      }
      const errorCount = await getErrorCount(scope);
      return {
        profile,
        state: migratedState,
        activeDayDoc: createInitialDayDoc(1, 1, false, null),
        attemptDays: {},
        errorCount,
      };
    }
  }

  let state: UserStateDoc;
  let shouldResetCurrentDayBlocks = false;
  const enforceSprintStart = true;

  try {
    const txResult = await runTransaction(db, async (tx) => {
      const [txProfileSnap, txStateSnap] = await Promise.all([
        tx.get(profileRef),
        tx.get(stateRef),
      ]);

      const txProfile: UserProfileDoc = txProfileSnap.exists()
        ? (txProfileSnap.data() as UserProfileDoc)
        : profile;

      if (!txStateSnap.exists()) {
        const freshState = createInitialUserState(todayKey, null);
        tx.set(stateRef, freshState);
        return {
          profile: txProfile,
          state: freshState,
          shouldResetCurrentDayBlocks: false,
        };
      }

      const loadedState = txStateSnap.data() as UserStateDoc;
      const evaluation = evaluateDayBoundary(loadedState, todayKey, {
        enforceSprintStart,
      });

      let nextProfile = txProfile;
      if (evaluation.changed) {
        tx.set(stateRef, evaluation.nextState);
        if (evaluation.didReset && txProfile.attempt !== evaluation.nextState.attempt) {
          nextProfile = { ...txProfile, attempt: evaluation.nextState.attempt };
          tx.set(profileRef, nextProfile);
        }
      }

      return {
        profile: nextProfile,
        state: evaluation.nextState,
        shouldResetCurrentDayBlocks: evaluation.shouldResetCurrentDayBlocks,
      };
    });

    profile = txResult.profile;
    state = txResult.state;
    shouldResetCurrentDayBlocks = txResult.shouldResetCurrentDayBlocks;
  } catch (err) {
    if (!isOfflineTransactionError(err)) {
      throw err;
    }
    // Offline fallback using Firestore local cache
    const stateSnap = await getDoc(stateRef);
    if (!stateSnap.exists()) {
      state = createInitialUserState(todayKey, null);
      await setDoc(stateRef, state);
    } else {
      const loadedState = stateSnap.data() as UserStateDoc;
      const evaluation = evaluateDayBoundary(loadedState, todayKey, {
        enforceSprintStart,
      });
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
  }

  // Not started yet: do not create any days/ docs until user presses "Start Day 1"
  if (isSprintNotStarted(getSprintStartDate(state))) {
    const errorCount = await getErrorCount(scope);
    return {
      profile,
      state,
      activeDayDoc: createInitialDayDoc(1, 1, false, null),
      attemptDays: {},
      errorCount,
    };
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

export function subscribeToUserState(
  scope: RepoScope,
  onChange: (state: UserStateDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    scopedDoc(scope, 'meta', 'state'),
    (snap) => {
      onChange(snap.exists() ? (snap.data() as UserStateDoc) : null);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToAttemptDays(
  scope: RepoScope,
  attempt: number,
  onChange: (days: Record<number, ProgramDayDoc>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(scopedCol(scope, 'days'), where('attempt', '==', attempt));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<number, ProgramDayDoc> = {};
      snap.forEach((d) => {
        const data = d.data() as ProgramDayDoc;
        map[data.programDay] = data;
      });
      onChange(map);
    },
    (err) => {
      onError?.(err);
    }
  );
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

export async function getUserProgress(scope: RepoScope): Promise<UserProgressDoc> {
  const snap = await getDoc(scopedDoc(scope, 'meta', 'progress'));
  if (!snap.exists()) {
    return { usedFlowTopicIds: [], seenCalqueIds: [] };
  }
  const data = snap.data() as Partial<UserProgressDoc>;
  return {
    usedFlowTopicIds: Array.isArray(data.usedFlowTopicIds) ? data.usedFlowTopicIds : [],
    seenCalqueIds: Array.isArray(data.seenCalqueIds) ? data.seenCalqueIds : [],
  };
}

export async function markFlowTopicUsed(
  scope: RepoScope,
  topicId: string
): Promise<void> {
  const progress = await getUserProgress(scope);
  if (progress.usedFlowTopicIds.includes(topicId)) return;
  const next: UserProgressDoc = {
    ...progress,
    usedFlowTopicIds: [...progress.usedFlowTopicIds, topicId],
  };
  await setDoc(scopedDoc(scope, 'meta', 'progress'), next, { merge: true });
}

export async function markCalquesSeen(
  scope: RepoScope,
  calqueIds: string[]
): Promise<void> {
  if (calqueIds.length === 0) return;
  const progress = await getUserProgress(scope);
  const merged = Array.from(new Set([...progress.seenCalqueIds, ...calqueIds]));
  if (merged.length === progress.seenCalqueIds.length) return;
  const next: UserProgressDoc = {
    ...progress,
    seenCalqueIds: merged,
  };
  await setDoc(scopedDoc(scope, 'meta', 'progress'), next, { merge: true });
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
  fallbackState: UserStateDoc,
  dayDoc: ProgramDayDoc,
  blockId: DailyBlockId,
  todayKey: string,
  resultRef: string | null = null
): Promise<CompleteBlockResult> {
  const db = getFirebaseDb();
  const stateRef = scopedDoc(scope, 'meta', 'state');
  const dayRef = scopedDoc(scope, 'days', getDayDocId(dayDoc.attempt, dayDoc.programDay));
  const candidateNextProgramDay = Math.min(
    seed.profile.programLengthDays,
    dayDoc.programDay + 1
  );
  const nextDayRef = scopedDoc(
    scope,
    'days',
    getDayDocId(dayDoc.attempt, candidateNextProgramDay)
  );
  const now = Date.now();

  const applyCompletion = (
    liveState: UserStateDoc,
    liveDayDoc: ProgramDayDoc,
    existingNextDayDoc: ProgramDayDoc | null
  ): {
    result: CompleteBlockResult;
    writeDay: boolean;
    writeState: boolean;
    writeNextDay: ProgramDayDoc | null;
  } => {
    // Reject stale-attempt writes if another tab already triggered a reset
    if (liveState.attempt !== liveDayDoc.attempt) {
      return {
        result: {
          updatedDayDoc: liveDayDoc,
          updatedState: liveState,
          nextActiveDayDoc: liveDayDoc,
          dayCompleted: Boolean(liveDayDoc.completedDayKey),
        },
        writeDay: false,
        writeState: false,
        writeNextDay: null,
      };
    }

    // Idempotent guard: if another tab already marked this block done, do not double-advance
    const existing = liveDayDoc.blocks[blockId];
    if (existing?.status === 'done') {
      const nextActive =
        liveState.currentProgramDay === candidateNextProgramDay && existingNextDayDoc
          ? existingNextDayDoc
          : liveDayDoc;
      return {
        result: {
          updatedDayDoc: liveDayDoc,
          updatedState: liveState,
          nextActiveDayDoc: nextActive,
          dayCompleted: Boolean(liveDayDoc.completedDayKey) || isProgramDayComplete(liveDayDoc),
        },
        writeDay: false,
        writeState: false,
        writeNextDay: null,
      };
    }

    const nextBlocks = reconcileBlockStatuses(liveDayDoc.programDay, {
      ...liveDayDoc.blocks,
      [blockId]: {
        status: 'done',
        startedAt: existing?.startedAt ?? now,
        completedAt: now,
        resultRef: resultRef ?? existing?.resultRef ?? null,
      },
    });

    let updatedDayDoc: ProgramDayDoc = {
      ...liveDayDoc,
      startedDayKey: liveDayDoc.startedDayKey ?? todayKey,
      blocks: nextBlocks,
    };

    const dayCompleted = isProgramDayComplete(updatedDayDoc);
    let updatedState = liveState;
    let nextActiveDayDoc = updatedDayDoc;
    let writeNextDay: ProgramDayDoc | null = null;

    if (dayCompleted) {
      updatedDayDoc = {
        ...updatedDayDoc,
        completedDayKey: todayKey,
      };
      updatedState = applyProgramDayCompleted(liveState, updatedDayDoc.programDay, todayKey);

      if (
        updatedState.dayQuotaCompletedOn !== todayKey &&
        updatedState.currentProgramDay !== updatedDayDoc.programDay
      ) {
        if (existingNextDayDoc && !existingNextDayDoc.completedDayKey) {
          const nextDoubleLoad = isDoubleLoadActive(updatedState);
          nextActiveDayDoc =
            existingNextDayDoc.isDoubleLoad !== nextDoubleLoad
              ? { ...existingNextDayDoc, isDoubleLoad: nextDoubleLoad }
              : existingNextDayDoc;
          if (existingNextDayDoc.isDoubleLoad !== nextDoubleLoad) {
            writeNextDay = nextActiveDayDoc;
          }
        } else if (existingNextDayDoc) {
          nextActiveDayDoc = existingNextDayDoc;
        } else {
          nextActiveDayDoc = createInitialDayDoc(
            updatedState.currentProgramDay,
            updatedState.attempt,
            isDoubleLoadActive(updatedState),
            todayKey
          );
          writeNextDay = nextActiveDayDoc;
        }
      }
    }

    return {
      result: {
        updatedDayDoc,
        updatedState,
        nextActiveDayDoc,
        dayCompleted,
      },
      writeDay: true,
      writeState: dayCompleted,
      writeNextDay,
    };
  };

  try {
    return await runTransaction(db, async (tx) => {
      // Firestore requires all reads before any writes inside a transaction
      const readPromises = [tx.get(stateRef), tx.get(dayRef)];
      if (candidateNextProgramDay !== dayDoc.programDay) {
        readPromises.push(tx.get(nextDayRef));
      }
      const [stateSnap, daySnap, nextDaySnap] = await Promise.all(readPromises);

      const liveState = stateSnap.exists()
        ? (stateSnap.data() as UserStateDoc)
        : fallbackState;
      const liveDayDoc = daySnap.exists()
        ? (daySnap.data() as ProgramDayDoc)
        : dayDoc;
      const existingNextDayDoc =
        nextDaySnap && nextDaySnap.exists()
          ? (nextDaySnap.data() as ProgramDayDoc)
          : null;

      const plan = applyCompletion(liveState, liveDayDoc, existingNextDayDoc);

      if (plan.writeDay) {
        tx.set(dayRef, plan.result.updatedDayDoc);
      }
      if (plan.writeState) {
        tx.set(stateRef, plan.result.updatedState);
      }
      if (plan.writeNextDay) {
        tx.set(nextDayRef, plan.writeNextDay);
      }

      return plan.result;
    });
  } catch (err) {
    if (!isOfflineTransactionError(err)) {
      throw err;
    }
    // Offline fallback: write to Firestore local cache so progress is never lost offline
    const [stateSnap, daySnap, nextDaySnap] = await Promise.all([
      getDoc(stateRef),
      getDoc(dayRef),
      candidateNextProgramDay !== dayDoc.programDay ? getDoc(nextDayRef) : Promise.resolve(null),
    ]);
    const liveState = stateSnap.exists()
      ? (stateSnap.data() as UserStateDoc)
      : fallbackState;
    const liveDayDoc = daySnap.exists()
      ? (daySnap.data() as ProgramDayDoc)
      : dayDoc;
    const existingNextDayDoc =
      nextDaySnap && nextDaySnap.exists()
        ? (nextDaySnap.data() as ProgramDayDoc)
        : null;

    const plan = applyCompletion(liveState, liveDayDoc, existingNextDayDoc);
    if (plan.writeDay) {
      await setDoc(dayRef, plan.result.updatedDayDoc);
    }
    if (plan.writeState) {
      await setDoc(stateRef, plan.result.updatedState);
    }
    if (plan.writeNextDay) {
      await setDoc(nextDayRef, plan.writeNextDay);
    }
    return plan.result;
  }
}

export async function attachBlockSession(
  scope: RepoScope,
  dayDoc: ProgramDayDoc,
  blockId: DailyBlockId,
  resultRef: string,
  startedAt: number,
  todayKey: string
): Promise<ProgramDayDoc> {
  const existing = dayDoc.blocks[blockId];
  const nextBlocks = reconcileBlockStatuses(dayDoc.programDay, {
    ...dayDoc.blocks,
    [blockId]: {
      status: 'in_progress',
      startedAt: existing?.startedAt ?? startedAt,
      completedAt: null,
      resultRef,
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

// ============================================================================
// Phase 2-5 Collection Repositories
// ============================================================================

/**
 * Recursively removes keys whose value is `undefined` because Firestore
 * rejects `undefined` anywhere inside document payloads.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function getDeterministicSubmissionId(
  attempt: number,
  programDay: number,
  dayKey: string | undefined,
  kind: string
): string {
  const safeKind = kind.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDayKey = (dayKey ?? 'nodate').replace(/[^0-9-]/g, '');
  return `sub_${attempt}_d${programDay}_${safeDayKey}_${safeKind}`;
}

export async function saveSubmission(
  scope: RepoScope,
  submission: Omit<SubmissionDoc, 'id'>,
  deterministicId?: string
): Promise<string> {
  const docId =
    deterministicId ??
    getDeterministicSubmissionId(
      submission.attempt,
      submission.programDay,
      submission.dayKey,
      submission.kind
    );
  const ref = scopedDoc(scope, 'submissions', docId);
  await setDoc(ref, stripUndefined(submission), { merge: true });
  return docId;
}

export async function getSubmission(
  scope: RepoScope,
  submissionId: string
): Promise<SubmissionDoc | null> {
  const snap = await getDoc(scopedDoc(scope, 'submissions', submissionId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<SubmissionDoc, 'id'>) };
}

export async function updateSubmission(
  scope: RepoScope,
  submissionId: string,
  patch: Partial<SubmissionDoc>
): Promise<void> {
  await setDoc(scopedDoc(scope, 'submissions', submissionId), stripUndefined(patch), {
    merge: true,
  });
}

export async function getRecentScenarioTitles(
  scope: RepoScope,
  maxCount: number = 10
): Promise<string[]> {
  const snap = await getDocs(scopedCol(scope, 'submissions'));
  const docs = snap.docs
    .map((d) => d.data() as SubmissionDoc)
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));

  const titles: string[] = [];
  for (const sub of docs) {
    const promptObj = sub.prompt as { title?: unknown } | undefined;
    if (promptObj && typeof promptObj.title === 'string' && promptObj.title.trim()) {
      titles.push(promptObj.title.trim());
    }
    if (titles.length >= maxCount) break;
  }
  return titles;
}

export async function getRecentCxScenarioSummaries(
  scope: RepoScope,
  maxCount: number = 10
): Promise<string[]> {
  const snap = await getDocs(scopedCol(scope, 'submissions'));
  const docs = snap.docs
    .map((d) => d.data() as SubmissionDoc)
    .filter((s) => s.kind === 'cx_chat')
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));

  const summaries: string[] = [];
  for (const sub of docs) {
    const scen = sub.cxChatState?.scenario;
    if (scen) {
      summaries.push(
        `${scen.title} (${scen.companyType}, ${scen.issue}, ${scen.mood}, ${scen.customerFirstName} from ${scen.usState})`
      );
    }
    if (summaries.length >= maxCount) break;
  }
  return summaries;
}

export async function getSubmissionsForProgramDay(
  scope: RepoScope,
  attempt: number,
  programDay: number
): Promise<SubmissionDoc[]> {
  const q = query(
    scopedCol(scope, 'submissions'),
    where('attempt', '==', attempt),
    where('programDay', '==', programDay)
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SubmissionDoc, 'id'>) }))
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

export async function getAllSubmissions(scope: RepoScope): Promise<SubmissionDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'submissions'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SubmissionDoc, 'id'>) }))
    .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
}

export async function addErrorLog(
  scope: RepoScope,
  entry: Omit<ErrorLogDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'errors'), stripUndefined(entry));
  return ref.id;
}

export async function addErrorLogsBatch(
  scope: RepoScope,
  entries: Omit<ErrorLogDoc, 'id'>[]
): Promise<string[]> {
  if (entries.length === 0) return [];
  const db = getFirebaseDb();
  const batch = writeBatch(db);
  const col = scopedCol(scope, 'errors');
  const ids: string[] = [];

  entries.forEach((entry, idx) => {
    const docRef = entry.submissionId
      ? scopedDoc(scope, 'errors', `err_${entry.submissionId}_${idx}`)
      : doc(col);
    batch.set(docRef, stripUndefined(entry), { merge: true });
    ids.push(docRef.id);
  });

  await batch.commit();
  return ids;
}

export async function getErrorLogs(scope: RepoScope): Promise<ErrorLogDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'errors'));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ErrorLogDoc, 'id'>) }));
}

export async function getErrorsForTodayReview(
  scope: RepoScope,
  dayKey: string,
  attempt: number,
  programDay: number
): Promise<ErrorLogDoc[]> {
  const all = await getErrorLogs(scope);
  return all
    .filter(
      (e) =>
        e.dayKey === dayKey ||
        (e.programDay === programDay && (e.attempt ?? attempt) === attempt)
    )
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

export async function getErrorCount(scope: RepoScope): Promise<number> {
  const snap = await getDocs(scopedCol(scope, 'errors'));
  return snap.size;
}

export async function updateErrorDoc(
  scope: RepoScope,
  errorId: string,
  patch: Partial<ErrorLogDoc>
): Promise<void> {
  await setDoc(scopedDoc(scope, 'errors', errorId), stripUndefined(patch), {
    merge: true,
  });
}

export async function getAllVocabProgress(
  scope: RepoScope
): Promise<Record<string, VocabProgressDoc>> {
  const snap = await getDocs(scopedCol(scope, 'vocab'));
  const map: Record<string, VocabProgressDoc> = {};
  snap.forEach((d) => {
    map[d.id] = d.data() as VocabProgressDoc;
  });
  return map;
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

export async function recordVocabUse(
  scope: RepoScope,
  vocabId: string,
  dayKey: string,
  sentence: string,
  prompted: boolean,
  correct: boolean
): Promise<VocabProgressDoc> {
  const ref = scopedDoc(scope, 'vocab', vocabId);
  const snap = await getDoc(ref);
  const existing = snap.exists() ? (snap.data() as VocabProgressDoc) : null;

  const nextDoc = computeNextVocabState(existing, {
    dayKey,
    sentence,
    prompted,
    correct,
  });

  await setDoc(ref, stripUndefined(nextDoc));
  return nextDoc;
}

export async function getStories(scope: RepoScope): Promise<StoryDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'stories'));
  return snap.docs.map((d) => d.data() as StoryDoc);
}

export async function saveStoryDraftAndFinal(
  scope: RepoScope,
  storyId: string,
  meta: {
    title: string;
    type: string;
    facts?: string[];
    star?: { S: string; T: string; A: string; R: string };
  },
  draft: { text: string; submissionId: string; score: number | null },
  finalText: string
): Promise<void> {
  const ref = scopedDoc(scope, 'stories', storyId);
  const snap = await getDoc(ref);

  if (snap.exists()) {
    const existing = snap.data() as StoryDoc;
    const drafts = [...(existing.drafts ?? []), draft];
    await setDoc(
      ref,
      stripUndefined({
        ...existing,
        drafts,
        finalText: finalText.trim() || existing.finalText,
      })
    );
  } else {
    const fresh: StoryDoc = {
      id: storyId,
      title: meta.title,
      type: meta.type,
      facts: meta.facts ?? [],
      star: meta.star ?? { S: '', T: '', A: '', R: '' },
      drafts: [draft],
      finalText: finalText.trim(),
    };
    await setDoc(ref, stripUndefined(fresh));
  }
}

export function getDeterministicSpeakingLogId(
  programDay: number | undefined,
  dayKey: string
): string {
  return `speak_d${programDay ?? 0}_${dayKey}`;
}

export async function addSpeakingLog(
  scope: RepoScope,
  entry: Omit<SpeakingLogDoc, 'id'>,
  deterministicId?: string
): Promise<string> {
  const docId =
    deterministicId ?? getDeterministicSpeakingLogId(entry.programDay, entry.dayKey);
  const ref = scopedDoc(scope, 'speakingLogs', docId);
  await setDoc(ref, stripUndefined(entry), { merge: true });
  return docId;
}

export async function getSpeakingLog(
  scope: RepoScope,
  docId: string
): Promise<SpeakingLogDoc | null> {
  const snap = await getDoc(scopedDoc(scope, 'speakingLogs', docId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<SpeakingLogDoc, 'id'>) };
}

export async function getSpeakingLogs(scope: RepoScope): Promise<SpeakingLogDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'speakingLogs'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SpeakingLogDoc, 'id'>) }))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

export async function saveDailyMetric(
  scope: RepoScope,
  metric: DailyMetricDoc
): Promise<void> {
  await setDoc(scopedDoc(scope, 'metrics', metric.dayKey), stripUndefined(metric), {
    merge: true,
  });
}

export async function getDailyMetric(
  scope: RepoScope,
  dayKey: string
): Promise<DailyMetricDoc | null> {
  const snap = await getDoc(scopedDoc(scope, 'metrics', dayKey));
  return snap.exists() ? (snap.data() as DailyMetricDoc) : null;
}

export async function getPreviousDailyMetric(
  scope: RepoScope,
  beforeDayKey: string
): Promise<DailyMetricDoc | null> {
  const snap = await getDocs(scopedCol(scope, 'metrics'));
  const prior = snap.docs
    .map((d) => d.data() as DailyMetricDoc)
    .filter((m) => m.dayKey && m.dayKey < beforeDayKey)
    .sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1));
  return prior[0] ?? null;
}

export async function getAllMetrics(scope: RepoScope): Promise<DailyMetricDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'metrics'));
  return snap.docs
    .map((d) => d.data() as DailyMetricDoc)
    .filter((m) => Boolean(m.dayKey))
    .sort((a, b) => (a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0));
}

export async function saveMockDoc(
  scope: RepoScope,
  mockDoc: Omit<MockDoc, 'id'>
): Promise<string> {
  const docId = `mock_a${mockDoc.attempt}_d${mockDoc.programDay}_${mockDoc.dayKey}`;
  const ref = scopedDoc(scope, 'mocks', docId);
  await setDoc(ref, stripUndefined(mockDoc), { merge: true });
  return docId;
}

export async function getMockDocs(scope: RepoScope): Promise<MockDoc[]> {
  const snap = await getDocs(scopedCol(scope, 'mocks'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<MockDoc, 'id'>) }))
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0));
}

export async function upsertDailyMetric(
  scope: RepoScope,
  dayKey: string,
  patch: Partial<DailyMetricDoc> & {
    addWords?: number;
    addErrors?: number;
    addSpeakingMinutes?: number;
    addHumanMinutes?: number;
    addAiMinutes?: number;
    completedProgramDay?: number;
  }
): Promise<DailyMetricDoc> {
  const ref = scopedDoc(scope, 'metrics', dayKey);
  const atomicPayload: Record<string, unknown> = { dayKey };

  if (patch.completedProgramDay !== undefined) {
    atomicPayload.programDaysCompleted = arrayUnion(patch.completedProgramDay);
  } else if (patch.programDaysCompleted !== undefined) {
    atomicPayload.programDaysCompleted = patch.programDaysCompleted;
  }

  if (patch.wordsWritten !== undefined) {
    atomicPayload.wordsWritten = patch.wordsWritten;
  } else if (patch.addWords !== undefined && patch.addWords !== 0) {
    atomicPayload.wordsWritten = increment(patch.addWords);
  }

  if (patch.errorsLogged !== undefined) {
    atomicPayload.errorsLogged = patch.errorsLogged;
  } else if (patch.addErrors !== undefined && patch.addErrors !== 0) {
    atomicPayload.errorsLogged = increment(patch.addErrors);
  }

  if (patch.speakingMinutes !== undefined) {
    atomicPayload.speakingMinutes = patch.speakingMinutes;
  } else if (patch.addSpeakingMinutes !== undefined && patch.addSpeakingMinutes !== 0) {
    atomicPayload.speakingMinutes = increment(patch.addSpeakingMinutes);
  }

  if (patch.humanMinutes !== undefined) {
    atomicPayload.humanMinutes = patch.humanMinutes;
  } else if (patch.addHumanMinutes !== undefined && patch.addHumanMinutes !== 0) {
    atomicPayload.humanMinutes = increment(patch.addHumanMinutes);
  }

  if (patch.aiMinutes !== undefined) {
    atomicPayload.aiMinutes = patch.aiMinutes;
  } else if (patch.addAiMinutes !== undefined && patch.addAiMinutes !== 0) {
    atomicPayload.aiMinutes = increment(patch.addAiMinutes);
  }

  const directFields = [
    'mainTaskScore',
    'errorsPer100Words',
    'mainTaskKind',
    'mainTaskSubmissionId',
    'flowWpm',
    'flowFreezes',
    'gymCorrect',
    'gymTotal',
    'vocabChecked',
    'vocabPassed',
    'fillersPerMinute',
    'writingMinutes',
  ] as const;

  for (const field of directFields) {
    if (patch[field] !== undefined) {
      atomicPayload[field] = patch[field];
    }
  }

  await setDoc(ref, atomicPayload, { merge: true });

  const latest = await getDailyMetric(scope, dayKey);
  return (
    latest ?? {
      dayKey,
      programDaysCompleted:
        patch.completedProgramDay !== undefined ? [patch.completedProgramDay] : [],
      wordsWritten: patch.wordsWritten ?? patch.addWords ?? 0,
      errorsLogged: patch.errorsLogged ?? patch.addErrors ?? 0,
      mainTaskScore: patch.mainTaskScore ?? null,
      errorsPer100Words: patch.errorsPer100Words ?? null,
      mainTaskKind: patch.mainTaskKind ?? null,
      mainTaskSubmissionId: patch.mainTaskSubmissionId ?? null,
      flowWpm: patch.flowWpm ?? null,
      flowFreezes: patch.flowFreezes ?? null,
      gymCorrect: patch.gymCorrect ?? null,
      gymTotal: patch.gymTotal ?? null,
      vocabChecked: patch.vocabChecked ?? null,
      vocabPassed: patch.vocabPassed ?? null,
      speakingMinutes: patch.speakingMinutes ?? patch.addSpeakingMinutes,
      humanMinutes: patch.humanMinutes ?? patch.addHumanMinutes,
      aiMinutes: patch.aiMinutes ?? patch.addAiMinutes,
      fillersPerMinute: patch.fillersPerMinute ?? null,
      writingMinutes: patch.writingMinutes,
    }
  );
}

/**
 * Deletes meta/state and every document in days/ for the given scope (real or test).
 * Strictly leaves errors/, vocab/, stories/, speakingLogs/, submissions/, metrics/, and mocks/ untouched.
 */
async function clearStateAndDays(scope: RepoScope): Promise<void> {
  const db = getFirebaseDb();
  const daysSnap = await getDocs(scopedCol(scope, 'days'));
  const refsToDelete: DocumentReference[] = [
    scopedDoc(scope, 'meta', 'state'),
    ...daysSnap.docs.map((d) => d.ref),
  ];

  // Commit in chunks of 400 to stay safely below Firestore's 500-op batch limit
  for (let i = 0; i < refsToDelete.length; i += 400) {
    const batch = writeBatch(db);
    for (const ref of refsToDelete.slice(i, i + 400)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

/**
 * Starts the sprint on `startDayKey` (Today or Tomorrow) in the active scope.
 * Clears any stale days/ docs, saves sprintStartDate, and creates a fresh Day 1
 * (attempt 1, streak 0, misses 0).
 */
export async function startSprint(
  scope: RepoScope,
  startDayKey: string
): Promise<{ state: UserStateDoc; activeDayDoc: ProgramDayDoc }> {
  await clearStateAndDays(scope);

  const db = getFirebaseDb();
  const freshState = createInitialUserState(startDayKey, startDayKey);
  const freshDay1 = createInitialDayDoc(1, 1, false, startDayKey);
  const profileRef = scopedDoc(scope, 'meta', 'profile');
  const profileSnap = await getDoc(profileRef);

  const batch = writeBatch(db);
  batch.set(scopedDoc(scope, 'meta', 'state'), freshState);
  batch.set(scopedDoc(scope, 'days', getDayDocId(1, 1)), freshDay1);
  if (profileSnap.exists()) {
    batch.set(profileRef, { attempt: 1, sprintStartDate: startDayKey }, { merge: true });
  }
  await batch.commit();

  return { state: freshState, activeDayDoc: freshDay1 };
}

/**
 * Returns true if Day 1 has already been completed in the given state / days map.
 */
export function isDay1Completed(
  state: UserStateDoc | null | undefined,
  attemptDays: Record<number, ProgramDayDoc>
): boolean {
  if (!state) return false;
  if (state.currentProgramDay > 1) return true;
  if (Array.isArray(state.completedToday) && state.completedToday.includes(1)) return true;
  const day1 = attemptDays[1];
  if (day1 && (Boolean(day1.completedDayKey) || isProgramDayComplete(day1))) {
    return true;
  }
  return false;
}

/**
 * Resets the active scope (real or test) back to the "not started" state (sprintStartDate: null).
 * Allowed strictly before Day 1 is completed.
 * Deletes meta/state and all docs in days/, preserves errors/, vocab/, stories/,
 * speakingLogs/, submissions/, metrics/, and mocks/.
 */
export async function resetToNotStarted(
  scope: RepoScope,
  todayKey: string
): Promise<UserStateDoc> {
  const db = getFirebaseDb();
  const stateRef = scopedDoc(scope, 'meta', 'state');
  const [stateSnap, daysSnap, profileSnap] = await Promise.all([
    getDoc(stateRef),
    getDocs(scopedCol(scope, 'days')),
    getDoc(scopedDoc(scope, 'meta', 'profile')),
  ]);

  if (stateSnap.exists()) {
    const liveState = stateSnap.data() as UserStateDoc;
    const daysMap: Record<number, ProgramDayDoc> = {};
    for (const d of daysSnap.docs) {
      const data = d.data() as ProgramDayDoc;
      if (data.attempt === liveState.attempt) {
        daysMap[data.programDay] = data;
      }
    }
    if (isDay1Completed(liveState, daysMap)) {
      throw new Error('Reset to not-started is only allowed before Day 1 is completed.');
    }
  }

  await clearStateAndDays(scope);

  const freshState = createInitialUserState(todayKey, null);
  const batch = writeBatch(db);
  batch.set(stateRef, freshState);
  if (profileSnap.exists()) {
    batch.set(scopedDoc(scope, 'meta', 'profile'), { attempt: 1, sprintStartDate: null }, { merge: true });
  }
  await batch.commit();

  return freshState;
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
    'mocks',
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
