import { seed } from '../data/seed';
import type {
  BlockState,
  DailyBlockDef,
  DailyBlockId,
  Milestone,
  PhaseDef,
  ProgramDayDoc,
  SprintWeekDef,
  UserStateDoc,
} from '../data/types';
import { isBlockNotBuilt } from './enabledBlocks';

const KARACHI_TZ = seed.profile.timezone || 'Asia/Karachi';
const DAY_BOUNDARY_HOUR = seed.profile.dayBoundaryHour ?? 5;
const MOCK_MILESTONE_DAYS = new Set([7, 14, 21, 30]);
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const MAIN_TASK_LABELS: Record<string, string> = {
  story_star: 'STAR Story Drill',
  email: 'Professional Email',
  tone_lab: 'Register & Tone Lab',
  cx_chat: 'CX Live Chat Simulation',
  cx_email: 'CX Customer Email',
  interview_answer: 'ibex Interview Answer',
  essay: 'PEEL / PREP Argument Essay',
  weekly_mock: 'Weekly Timed Mock',
  ibex_final_prep: 'ibex Walk-in Final Prep',
  full_retest: 'Day 30 Full Retest',
};

export const MILESTONE_LABELS: Record<Milestone['type'], string> = {
  weekly_mock: 'Weekly Mock',
  ibex_walk_in: 'ibex Walk-in',
  full_retest: 'Full Retest',
};

/**
 * Returns YYYY-MM-DD in Asia/Karachi after subtracting 5 hours (dayBoundaryHour),
 * so a training day runs from 05:00 PKT to 04:59 PKT the next morning.
 * Example: 02:00 on Dec 19 PKT -> "2026-12-18".
 */
export function getKarachiDayKey(
  date: Date = new Date(),
  dayBoundaryHour: number = DAY_BOUNDARY_HOUR
): string {
  const shiftedMs = date.getTime() - dayBoundaryHour * 60 * 60 * 1000;
  const shiftedDate = new Date(shiftedMs);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: KARACHI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(shiftedDate);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getEffectiveDayKey(
  testMode: boolean,
  fakeDayKey: string | null | undefined,
  now: Date = new Date()
): string {
  if (testMode && fakeDayKey && /^\d{4}-\d{2}-\d{2}$/.test(fakeDayKey.trim())) {
    return fakeDayKey.trim();
  }
  return getKarachiDayKey(now);
}

export function parseDayKeyToUtcMs(dayKey: string): number {
  const [y, m, d] = dayKey.split('-').map((v) => parseInt(v, 10));
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

/**
 * Reads the validated sprintStartDate dayKey from a UserStateDoc (or returns null if not started).
 */
export function getSprintStartDate(
  state: Pick<UserStateDoc, 'sprintStartDate'> | null | undefined
): string | null {
  const val = state?.sprintStartDate;
  if (typeof val === 'string' && DAY_KEY_RE.test(val.trim())) {
    return val.trim();
  }
  return null;
}

/**
 * True when the user has not yet pressed "Start Day 1" (sprintStartDate is null).
 */
export function isSprintNotStarted(
  sprintStartDate: string | null | undefined
): boolean {
  return !(typeof sprintStartDate === 'string' && DAY_KEY_RE.test(sprintStartDate.trim()));
}

/**
 * True when a sprint start date is set and todayKey is strictly before it.
 */
export function isPreSprint(
  todayKey: string,
  sprintStartDate: string | null | undefined
): boolean {
  if (isSprintNotStarted(sprintStartDate)) return false;
  return todayKey < (sprintStartDate as string).trim();
}

/**
 * Exact UTC timestamp for the given sprintStartDate at 05:00 Asia/Karachi (UTC+5):
 * e.g. 2026-12-30 05:00 PKT === 2026-12-30T00:00:00.000Z.
 */
export function getSprintStartUtcMs(sprintStartDate: string): number {
  const karachiOffsetHours = 5;
  return (
    parseDayKeyToUtcMs(sprintStartDate) +
    (DAY_BOUNDARY_HOUR - karachiOffsetHours) * 60 * 60 * 1000
  );
}

export function addDaysToDayKey(dayKey: string, deltaDays: number): string {
  const ms = parseDayKeyToUtcMs(dayKey) + deltaDays * 24 * 60 * 60 * 1000;
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDayKeys(fromDayKey: string, toDayKey: string): number {
  const diffMs = parseDayKeyToUtcMs(toDayKey) - parseDayKeyToUtcMs(fromDayKey);
  return Math.round(diffMs / (24 * 60 * 60 * 1000));
}

/**
 * DayKey-anchored UTC midnight ms used for spaced repetition due checks so
 * advancing fake dates in Test Mode advances due dates deterministically.
 */
export function getDayKeyStartMs(dayKey: string): number {
  return parseDayKeyToUtcMs(dayKey);
}

export function getDayKeyDueMs(todayKey: string, offsetDays: number): number {
  return parseDayKeyToUtcMs(addDaysToDayKey(todayKey, offsetDays));
}

export function formatDayKeyDisplay(dayKey: string): string {
  const ms = parseDayKeyToUtcMs(dayKey);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ms));
}

export function formatDayKeyShort(dayKey: string): string {
  const ms = parseDayKeyToUtcMs(dayKey);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ms));
}

/**
 * Computes the calendar dayKey for a given programDay relative to sprintStartDate
 * (Day 1 = sprintStartDate, Day 28 = sprintStartDate + 27, Day 30 = sprintStartDate + 29).
 */
export function getMilestoneDayKey(
  sprintStartDate: string | null | undefined,
  programDay: number
): string | null {
  if (isSprintNotStarted(sprintStartDate)) return null;
  return addDaysToDayKey((sprintStartDate as string).trim(), Math.max(1, programDay) - 1);
}

export function getPhaseForDay(programDay: number): PhaseDef {
  const clamped = Math.max(1, Math.min(seed.profile.programLengthDays, programDay));
  const found = seed.curriculum.phases.find(
    (p) => clamped >= p.days[0] && clamped <= p.days[1]
  );
  return found ?? seed.curriculum.phases[0];
}

export function getSprintWeekForDay(programDay: number): SprintWeekDef | null {
  return (
    seed.curriculum.sprintWeeks.find(
      (w) => programDay >= w.days[0] && programDay <= w.days[1]
    ) ?? null
  );
}

export function getThemeForDay(programDay: number): string {
  const sprintWeek = getSprintWeekForDay(programDay);
  if (sprintWeek) return sprintWeek.theme;
  const phase = getPhaseForDay(programDay);
  if (phase.phase === 'Fluency Engine') {
    const ch = Math.min(19, 7 + Math.floor((programDay - 31) / 2.5));
    return `Fluency Engine · Chapter ${ch} themes & rapid production`;
  }
  const ch = Math.min(28, 20 + Math.floor((programDay - 61) / 3));
  return `Polish · Chapter ${ch} executive register & zero-slip output`;
}

export function getMilestoneForDay(programDay: number): Milestone | null {
  return seed.profile.milestones.find((m) => m.day === programDay) ?? null;
}

export function isMockMilestoneDay(programDay: number): boolean {
  return MOCK_MILESTONE_DAYS.has(programDay);
}

export function getMainTaskTypeForDay(programDay: number): string {
  const sprintWeek = getSprintWeekForDay(programDay);
  if (sprintWeek) {
    const idx = programDay - sprintWeek.days[0];
    return sprintWeek.mainTasks[idx] ?? sprintWeek.mainTasks[sprintWeek.mainTasks.length - 1];
  }
  const phase = getPhaseForDay(programDay);
  const rotation = phase.mainTaskRotation ?? ['essay'];
  const offset = Math.max(0, programDay - phase.days[0]);
  return rotation[offset % rotation.length];
}

/**
 * Flow Mode duration ramps across the 90-day program:
 * - Days 1-14: 5 min
 * - Days 15-21: 7 min
 * - Days 22+: 10 min
 */
export function getFlowDurationMinutes(programDay: number): number {
  if (programDay <= 14) return 5;
  if (programDay <= 21) return 7;
  return 10;
}

export function getBlockSpecsForDay(programDay: number): DailyBlockDef[] {
  const flowMinutes = getFlowDurationMinutes(programDay);

  if (isMockMilestoneDay(programDay)) {
    const flowBase = seed.curriculum.dailyBlocks.find((b) => b.id === 'flow') ?? {
      id: 'flow' as DailyBlockId,
      name: 'Flow Mode',
      minutes: flowMinutes,
    };
    const flow: DailyBlockDef = { ...flowBase, minutes: flowMinutes };
    const speakingImport = seed.curriculum.dailyBlocks.find(
      (b) => b.id === 'speaking_import'
    ) ?? {
      id: 'speaking_import' as DailyBlockId,
      name: 'Speaking Log Import',
      minutes: 10,
    };
    const close = seed.curriculum.dailyBlocks.find((b) => b.id === 'close') ?? {
      id: 'close' as DailyBlockId,
      name: 'Close the Day',
      minutes: 5,
    };
    const mockBlock: DailyBlockDef = {
      id: 'mock',
      name: programDay === 30 ? 'Full Retest' : 'Weekly Mock',
      minutes: programDay === 30 ? 90 : 75,
    };
    return [flow, mockBlock, speakingImport, close];
  }

  return seed.curriculum.dailyBlocks.map((b) =>
    b.id === 'flow' ? { ...b, minutes: flowMinutes } : b
  );
}

export function reconcileBlockStatuses(
  programDay: number,
  existingBlocks: Record<string, BlockState> = {}
): Record<string, BlockState> {
  const specs = getBlockSpecsForDay(programDay);
  const result: Record<string, BlockState> = {};
  let allPriorSatisfied = true;

  for (const spec of specs) {
    const prev = existingBlocks[spec.id];
    if (isBlockNotBuilt(spec.id)) {
      result[spec.id] = {
        status: 'not_built',
        startedAt: prev?.startedAt ?? null,
        completedAt: prev?.completedAt ?? null,
        resultRef: prev?.resultRef ?? null,
      };
      // not_built counts as done for unlocking subsequent blocks
      continue;
    }

    if (prev?.status === 'done') {
      result[spec.id] = { ...prev, status: 'done' };
      continue;
    }

    if (allPriorSatisfied) {
      if (prev?.status === 'in_progress') {
        result[spec.id] = { ...prev, status: 'in_progress' };
      } else {
        result[spec.id] = {
          status: 'ready',
          startedAt: prev?.startedAt ?? null,
          completedAt: null,
          resultRef: prev?.resultRef ?? null,
        };
      }
      allPriorSatisfied = false;
    } else {
      result[spec.id] = {
        status: 'locked',
        startedAt: null,
        completedAt: null,
        resultRef: null,
      };
    }
  }

  return result;
}

export function createInitialDayDoc(
  programDay: number,
  attempt: number,
  isDoubleLoad: boolean,
  startedDayKey: string | null
): ProgramDayDoc {
  const phase = getPhaseForDay(programDay);
  return {
    programDay,
    attempt,
    phase: phase.phase,
    mainTaskType: getMainTaskTypeForDay(programDay),
    isDoubleLoad,
    blocks: reconcileBlockStatuses(programDay, {}),
    startedDayKey,
    completedDayKey: null,
  };
}

export function isProgramDayComplete(dayDoc: ProgramDayDoc): boolean {
  const specs = getBlockSpecsForDay(dayDoc.programDay);
  return specs.every((spec) => {
    const st = dayDoc.blocks[spec.id]?.status;
    return st === 'done' || st === 'not_built' || isBlockNotBuilt(spec.id);
  });
}

export function getNextUnlockedBlockId(dayDoc: ProgramDayDoc): DailyBlockId | null {
  const specs = getBlockSpecsForDay(dayDoc.programDay);
  for (const spec of specs) {
    const status = dayDoc.blocks[spec.id]?.status;
    if (status === 'in_progress' || status === 'ready') {
      return spec.id;
    }
  }
  return null;
}

export function getRequiredDaysForNormalDay(programDay: number): number[] {
  return [Math.min(seed.profile.programLengthDays, Math.max(1, programDay))];
}

export function getDoubleLoadDays(programDay: number): number[] {
  const first = Math.min(seed.profile.programLengthDays, Math.max(1, programDay));
  if (first >= seed.profile.programLengthDays) {
    return [first];
  }
  // Capped strictly at 2 program days per calendar day
  return [first, first + 1];
}

export function createInitialUserState(
  todayKey: string,
  sprintStartDate: string | null = null
): UserStateDoc {
  return {
    sprintStartDate,
    currentProgramDay: 1,
    attempt: 1,
    streak: 0,
    longestStreak: 0,
    missesThisAttempt: 0,
    missLog: [],
    lastEvaluatedDayKey: sprintStartDate ?? todayKey,
    backlog: [],
    requiredToday: [1],
    completedToday: [],
    dayQuotaCompletedOn: null,
    pendingResetNotice: null,
  };
}

export function isDoubleLoadActive(state: UserStateDoc): boolean {
  if (state.dayQuotaCompletedOn === state.lastEvaluatedDayKey) {
    return false;
  }
  return state.requiredToday.length > 1 || state.backlog.length > 0;
}

export interface DayEvaluationResult {
  nextState: UserStateDoc;
  changed: boolean;
  missedDaysAdded: number;
  didReset: boolean;
  shouldResetCurrentDayBlocks: boolean;
}

/**
 * Evaluates calendar day transitions between state.lastEvaluatedDayKey and todayKey.
 * Enforces:
 * 1. Every fully elapsed calendar day without completing required program days = 1 miss.
 * 2. Miss -> streak = 0, missesThisAttempt += 1, log miss, redo current day, next day = DOUBLE LOAD (cap 2).
 * 3. Sprint (Days 1-30): 3rd miss -> RESET SPRINT (attempt += 1, day = 1, streak = 0, misses = 0, backlog cleared).
 * 4. Fluency Engine (31-60) / Polish (61-90): 3rd miss -> restart that phase (Day 31 or Day 61).
 */
export interface EvaluateDayBoundaryOptions {
  enforceSprintStart?: boolean;
}

export function evaluateDayBoundary(
  state: UserStateDoc,
  todayKey: string,
  options: EvaluateDayBoundaryOptions = {}
): DayEvaluationResult {
  const enforceSprintStart = options.enforceSprintStart ?? true;
  const sprintStartDate = getSprintStartDate(state);

  // Normalize older/partial documents gracefully
  const baseRequired =
    state.requiredToday && state.requiredToday.length > 0
      ? state.requiredToday
      : state.backlog && state.backlog.length > 0
        ? state.backlog.slice(0, 2)
        : getRequiredDaysForNormalDay(state.currentProgramDay);

  const working: UserStateDoc = {
    ...state,
    sprintStartDate,
    missLog: [...(state.missLog ?? [])],
    backlog: [...(state.backlog ?? [])],
    requiredToday: [...baseRequired],
    completedToday: [...(state.completedToday ?? [])],
    dayQuotaCompletedOn: state.dayQuotaCompletedOn ?? null,
    pendingResetNotice: state.pendingResetNotice ?? null,
  };

  // Not-started guard: never evaluate misses, advance days, or change streak while sprintStartDate is null
  if (!sprintStartDate) {
    return {
      nextState: working,
      changed: false,
      missedDaysAdded: 0,
      didReset: false,
      shouldResetCurrentDayBlocks: false,
    };
  }

  // Pre-sprint guard: never count misses or advance days before sprintStartDate
  if (enforceSprintStart && todayKey < sprintStartDate) {
    const changed = working.lastEvaluatedDayKey !== todayKey;
    working.lastEvaluatedDayKey = todayKey;
    return {
      nextState: working,
      changed,
      missedDaysAdded: 0,
      didReset: false,
      shouldResetCurrentDayBlocks: false,
    };
  }

  if (!working.lastEvaluatedDayKey) {
    working.lastEvaluatedDayKey = sprintStartDate;
    return {
      nextState: working,
      changed: true,
      missedDaysAdded: 0,
      didReset: false,
      shouldResetCurrentDayBlocks: false,
    };
  }

  // If the account was touched prior to sprint start, clamp baseline to sprintStartDate
  // so pre-sprint days never count as misses once Day 1 arrives.
  if (enforceSprintStart && working.lastEvaluatedDayKey < sprintStartDate) {
    working.lastEvaluatedDayKey = sprintStartDate;
    if (todayKey === sprintStartDate) {
      return {
        nextState: working,
        changed: state.lastEvaluatedDayKey !== sprintStartDate,
        missedDaysAdded: 0,
        didReset: false,
        shouldResetCurrentDayBlocks: false,
      };
    }
  }

  const daysElapsed = diffDayKeys(working.lastEvaluatedDayKey, todayKey);
  if (daysElapsed <= 0) {
    return {
      nextState: working,
      changed: false,
      missedDaysAdded: 0,
      didReset: false,
      shouldResetCurrentDayBlocks: false,
    };
  }

  let missedDaysAdded = 0;
  let didReset = false;
  let shouldResetCurrentDayBlocks = false;

  // Walk each calendar day that ended before todayKey
  for (let step = 0; step < daysElapsed; step++) {
    const evaluatingKey = addDaysToDayKey(working.lastEvaluatedDayKey, step);
    const wasDayCompleted =
      step === 0 && working.dayQuotaCompletedOn === evaluatingKey;

    if (wasDayCompleted) {
      // That calendar day met its full requirement; clear yesterday's daily counters
      working.completedToday = [];
      working.backlog = [];
      working.requiredToday = getRequiredDaysForNormalDay(working.currentProgramDay);
      continue;
    }

    // Program finished (Day 90 already done)? Stop penalizing.
    if (
      working.currentProgramDay > seed.profile.programLengthDays ||
      (working.currentProgramDay === seed.profile.programLengthDays &&
        working.dayQuotaCompletedOn !== null &&
        working.completedToday.includes(seed.profile.programLengthDays))
    ) {
      break;
    }

    // This calendar day ended without completing its required program day(s) -> MISS
    missedDaysAdded += 1;
    working.streak = 0;
    working.missesThisAttempt += 1;
    working.missLog.push({
      dayKey: evaluatingKey,
      programDay: working.currentProgramDay,
    });
    working.completedToday = [];
    working.dayQuotaCompletedOn = null;
    shouldResetCurrentDayBlocks = true;

    const phase = getPhaseForDay(working.currentProgramDay);
    if (working.missesThisAttempt >= 3) {
      didReset = true;
      working.attempt += 1;
      working.streak = 0;
      working.missesThisAttempt = 0;
      working.backlog = [];

      if (phase.phase === 'Sprint') {
        working.currentProgramDay = 1;
        working.requiredToday = [1];
        working.pendingResetNotice = {
          kind: 'sprint',
          phaseName: 'Sprint',
          attempt: working.attempt,
          restartDay: 1,
          misses: 3,
          triggeredOnDayKey: todayKey,
        };
      } else {
        const restartDay = phase.days[0]; // 31 or 61
        working.currentProgramDay = restartDay;
        working.requiredToday = [restartDay];
        working.pendingResetNotice = {
          kind: 'phase',
          phaseName: phase.phase,
          attempt: working.attempt,
          restartDay,
          misses: 3,
          triggeredOnDayKey: todayKey,
        };
      }
      // New attempt starts fresh on todayKey
      break;
    } else {
      // Uncompleted program day stays current; next calendar day is DOUBLE LOAD (capped at 2)
      const doubleLoad = getDoubleLoadDays(working.currentProgramDay);
      working.backlog = doubleLoad;
      working.requiredToday = doubleLoad;
    }
  }

  working.lastEvaluatedDayKey = todayKey;

  return {
    nextState: working,
    changed: true,
    missedDaysAdded,
    didReset,
    shouldResetCurrentDayBlocks,
  };
}

/**
 * Called when all blocks of `completedProgramDay` (including close) are done on `todayKey`.
 */
export function applyProgramDayCompleted(
  state: UserStateDoc,
  completedProgramDay: number,
  todayKey: string
): UserStateDoc {
  const prevPhase = getPhaseForDay(completedProgramDay).phase;
  const completedToday = state.completedToday.includes(completedProgramDay)
    ? [...state.completedToday]
    : [...state.completedToday, completedProgramDay];

  const requiredToday =
    state.requiredToday && state.requiredToday.length > 0
      ? [...state.requiredToday]
      : getRequiredDaysForNormalDay(completedProgramDay);

  const remainingBacklog = requiredToday.filter((d) => !completedToday.includes(d));
  const allRequiredDone = remainingBacklog.length === 0;

  const nextProgramDay = Math.min(
    seed.profile.programLengthDays,
    completedProgramDay + 1
  );
  const nextPhase = getPhaseForDay(nextProgramDay).phase;

  // Reset phase miss counter when graduating into a new phase (Day 30 -> 31 or 60 -> 61)
  const nextMisses =
    completedProgramDay < seed.profile.programLengthDays && nextPhase !== prevPhase
      ? 0
      : state.missesThisAttempt;

  if (allRequiredDone) {
    const alreadyCountedToday = state.dayQuotaCompletedOn === todayKey;
    const nextStreak = alreadyCountedToday ? state.streak : state.streak + 1;
    return {
      ...state,
      currentProgramDay: nextProgramDay,
      streak: nextStreak,
      longestStreak: Math.max(state.longestStreak, nextStreak),
      missesThisAttempt: nextMisses,
      backlog: [],
      requiredToday,
      completedToday,
      dayQuotaCompletedOn: todayKey,
      lastEvaluatedDayKey: todayKey,
    };
  }

  // Double-load day: first required day is done, second required day unlocks immediately today
  return {
    ...state,
    currentProgramDay: remainingBacklog[0],
    missesThisAttempt: nextMisses,
    backlog: remainingBacklog,
    requiredToday,
    completedToday,
    dayQuotaCompletedOn: null,
    lastEvaluatedDayKey: todayKey,
  };
}
