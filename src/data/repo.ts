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
  isDoubleLoadActive,
  isProgramDayComplete,
  reconcileBlockStatuses,
} from '../engine/day';
import { computeNextVocabState } from '../engine/vocab';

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

export async function saveSubmission(
  scope: RepoScope,
  submission: Omit<SubmissionDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'submissions'), stripUndefined(submission));
  return ref.id;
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

  for (const entry of entries) {
    const docRef = doc(col);
    batch.set(docRef, stripUndefined(entry));
    ids.push(docRef.id);
  }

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

export async function addSpeakingLog(
  scope: RepoScope,
  entry: Omit<SpeakingLogDoc, 'id'>
): Promise<string> {
  const ref = await addDoc(scopedCol(scope, 'speakingLogs'), stripUndefined(entry));
  return ref.id;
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
  const ref = await addDoc(scopedCol(scope, 'mocks'), stripUndefined(mockDoc));
  return ref.id;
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
  const existing = await getDailyMetric(scope, dayKey);
  const completedDays = new Set<number>(existing?.programDaysCompleted ?? []);
  if (patch.completedProgramDay !== undefined) {
    completedDays.add(patch.completedProgramDay);
  }

  const nextSpeakingMinutes =
    patch.speakingMinutes !== undefined
      ? patch.speakingMinutes
      : patch.addSpeakingMinutes !== undefined
        ? (existing?.speakingMinutes ?? 0) + patch.addSpeakingMinutes
        : existing?.speakingMinutes;

  const nextHumanMinutes =
    patch.humanMinutes !== undefined
      ? patch.humanMinutes
      : patch.addHumanMinutes !== undefined
        ? (existing?.humanMinutes ?? 0) + patch.addHumanMinutes
        : existing?.humanMinutes;

  const nextAiMinutes =
    patch.aiMinutes !== undefined
      ? patch.aiMinutes
      : patch.addAiMinutes !== undefined
        ? (existing?.aiMinutes ?? 0) + patch.addAiMinutes
        : existing?.aiMinutes;

  const merged = stripUndefined<DailyMetricDoc>({
    dayKey,
    programDaysCompleted: Array.from(completedDays).sort((a, b) => a - b),
    wordsWritten: (existing?.wordsWritten ?? 0) + (patch.addWords ?? 0),
    errorsLogged: (existing?.errorsLogged ?? 0) + (patch.addErrors ?? 0),
    mainTaskScore:
      patch.mainTaskScore !== undefined
        ? patch.mainTaskScore
        : (existing?.mainTaskScore ?? null),
    errorsPer100Words:
      patch.errorsPer100Words !== undefined
        ? patch.errorsPer100Words
        : (existing?.errorsPer100Words ?? null),
    mainTaskKind:
      patch.mainTaskKind !== undefined
        ? patch.mainTaskKind
        : (existing?.mainTaskKind ?? null),
    mainTaskSubmissionId:
      patch.mainTaskSubmissionId !== undefined
        ? patch.mainTaskSubmissionId
        : (existing?.mainTaskSubmissionId ?? null),
    flowWpm:
      patch.flowWpm !== undefined
        ? patch.flowWpm
        : (existing?.flowWpm ?? null),
    flowFreezes:
      patch.flowFreezes !== undefined
        ? patch.flowFreezes
        : (existing?.flowFreezes ?? null),
    gymCorrect:
      patch.gymCorrect !== undefined
        ? patch.gymCorrect
        : (existing?.gymCorrect ?? null),
    gymTotal:
      patch.gymTotal !== undefined
        ? patch.gymTotal
        : (existing?.gymTotal ?? null),
    vocabChecked:
      patch.vocabChecked !== undefined
        ? patch.vocabChecked
        : (existing?.vocabChecked ?? null),
    vocabPassed:
      patch.vocabPassed !== undefined
        ? patch.vocabPassed
        : (existing?.vocabPassed ?? null),
    speakingMinutes: nextSpeakingMinutes,
    humanMinutes: nextHumanMinutes,
    aiMinutes: nextAiMinutes,
    fillersPerMinute:
      patch.fillersPerMinute !== undefined
        ? patch.fillersPerMinute
        : (existing?.fillersPerMinute ?? null),
    writingMinutes:
      patch.writingMinutes !== undefined
        ? patch.writingMinutes
        : existing?.writingMinutes,
  });

  await setDoc(scopedDoc(scope, 'metrics', dayKey), merged, { merge: true });
  return merged;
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
