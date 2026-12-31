import { seed } from '../data/seed';
import type {
  DailyMetricDoc,
  ErrorLogDoc,
  MockDoc,
  SpeakingLogDoc,
  SubmissionDoc,
  UserStateDoc,
  VocabProgressDoc,
} from '../data/types';

import { diffDayKeys, getMilestoneDayKey, getSprintStartDate } from './day';

export interface DashboardKpis {
  programDay: number;
  programLengthDays: number;
  streak: number;
  longestStreak: number;
  missesThisAttempt: number;
  ownedVocab: number;
  ownedVocabTarget: number;
  openErrors: number;
  totalErrors: number;
  sprintStartDate: string | null;
  daysToIbexWalkIn: number | null; // null if not started or passed
  ibexWalkInDay: number;
  ibexWalkInDate: string | null;
  day30Date: string | null;
}

export interface ErrorsPer100Point {
  dayKey: string;
  label: string;
  writing: number | null;
  speaking: number | null;
}

export interface ErrorsByTypePoint {
  dayKey: string;
  label: string;
  articles: number;
  calques: number;
  prepositions: number;
  tense_aspect: number;
  other: number;
  l1Total: number;
  total: number;
}

export interface ArticleErrorsPoint {
  dayKey: string;
  label: string;
  articlePer100: number;
  articleCount: number;
}

export interface FlowPoint {
  dayKey: string;
  label: string;
  wpm: number;
  freezes: number;
}

export interface CxChatPoint {
  dayKey: string;
  label: string;
  score: number;
  avgReplySeconds: number;
  source: 'practice' | 'mock';
}

export interface SpeakingPoint {
  dayKey: string;
  label: string;
  aiMinutes: number;
  humanMinutes: number;
  totalMinutes: number;
  fillersPerMinute: number | null;
}

export interface VocabFunnelPoint {
  stage: 'new' | 'learning' | 'practicing' | 'owned';
  label: string;
  count: number;
}

export interface DashboardBundle {
  kpis: DashboardKpis;
  errorsPer100: ErrorsPer100Point[];
  errorsByType: ErrorsByTypePoint[];
  articleErrorsPer100: ArticleErrorsPoint[];
  flow: FlowPoint[];
  cxChat: CxChatPoint[];
  speaking: SpeakingPoint[];
  vocabFunnel: VocabFunnelPoint[];
  baselines: {
    errorsPer100Baseline: number;
    errorsPer100Target: number;
    articleBaseline: number | null;
    articleTarget: number;
    flowWpmBaseline: number;
    flowWpmTarget: number;
    fillersBaseline: number;
    fillersTarget: number;
    cxScoreTarget: number;
    cxReplyTargetSec: number;
    vocabOwnedBaseline: number;
    vocabOwnedTarget: number;
  };
}

export const OWNED_VOCAB_DAY30_TARGET = 60;
const IBEX_WALK_IN_DAY = 28;
const MAIN_WRITING_KINDS = new Set([
  'story_star',
  'email',
  'cx_email',
  'cx_chat',
  'tone_lab',
  'essay',
  'interview_answer',
]);

export function formatShortDayLabel(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length !== 3) return dayKey;
  const monthNames = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const mIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  const dayNum = parseInt(parts[2], 10);
  return `${monthNames[mIdx]} ${dayNum}`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function buildDashboardBundle(params: {
  state: UserStateDoc;
  todayKey: string;
  metrics: DailyMetricDoc[];
  errors: ErrorLogDoc[];
  submissions: SubmissionDoc[];
  speakingLogs: SpeakingLogDoc[];
  vocabProgress: Record<string, VocabProgressDoc>;
  mocks: MockDoc[];
}): DashboardBundle {
  const { state, todayKey, metrics, errors, submissions, speakingLogs, vocabProgress, mocks } = params;

  // 1. Vocab funnel counts across all bundled seed.vocab items
  let vocabNew = 0;
  let vocabLearning = 0;
  let vocabPracticing = 0;
  let vocabOwned = 0;
  for (const item of seed.vocab) {
    const status = vocabProgress[item.id]?.status ?? 'new';
    if (status === 'owned') vocabOwned += 1;
    else if (status === 'practicing') vocabPracticing += 1;
    else if (status === 'learning') vocabLearning += 1;
    else vocabNew += 1;
  }

  const vocabFunnel: VocabFunnelPoint[] = [
    { stage: 'new', label: 'New', count: vocabNew },
    { stage: 'learning', label: 'Learning', count: vocabLearning },
    { stage: 'practicing', label: 'Practicing', count: vocabPracticing },
    { stage: 'owned', label: 'Owned', count: vocabOwned },
  ];

  // 2. KPI cards
  const openErrors = errors.filter((e) => e.status !== 'resolved').length;
  const sprintStartDate = getSprintStartDate(state);
  const ibexWalkInDate = getMilestoneDayKey(sprintStartDate, IBEX_WALK_IN_DAY);
  const day30Date = getMilestoneDayKey(sprintStartDate, 30);
  const rawDaysToIbex = ibexWalkInDate ? diffDayKeys(todayKey, ibexWalkInDate) : null;
  const daysToIbexWalkIn = rawDaysToIbex !== null && rawDaysToIbex >= 0 ? rawDaysToIbex : null;

  const kpis: DashboardKpis = {
    programDay: state.currentProgramDay,
    programLengthDays: seed.profile.programLengthDays,
    streak: state.streak,
    longestStreak: state.longestStreak,
    missesThisAttempt: state.missesThisAttempt,
    ownedVocab: vocabOwned,
    ownedVocabTarget: OWNED_VOCAB_DAY30_TARGET,
    openErrors,
    totalErrors: errors.length,
    sprintStartDate,
    daysToIbexWalkIn,
    ibexWalkInDay: IBEX_WALK_IN_DAY,
    ibexWalkInDate,
    day30Date,
  };

  // Collect all known dayKeys chronologically
  const dayKeySet = new Set<string>();
  for (const m of metrics) if (m.dayKey) dayKeySet.add(m.dayKey);
  for (const e of errors) if (e.dayKey) dayKeySet.add(e.dayKey);
  for (const s of submissions) if (s.dayKey) dayKeySet.add(s.dayKey);
  for (const sl of speakingLogs) if (sl.dayKey) dayKeySet.add(sl.dayKey);
  for (const mk of mocks) if (mk.dayKey) dayKeySet.add(mk.dayKey);
  const allDayKeys = Array.from(dayKeySet).sort();

  const metricsByDay = new Map<string, DailyMetricDoc>();
  for (const m of metrics) {
    metricsByDay.set(m.dayKey, m);
  }

  // Group errors by dayKey
  const errorsByDay = new Map<string, ErrorLogDoc[]>();
  for (const e of errors) {
    if (!e.dayKey) continue;
    const list = errorsByDay.get(e.dayKey) ?? [];
    list.push(e);
    errorsByDay.set(e.dayKey, list);
  }

  // Group speaking logs by dayKey
  const speakingByDay = new Map<string, SpeakingLogDoc[]>();
  for (const sl of speakingLogs) {
    if (!sl.dayKey) continue;
    const list = speakingByDay.get(sl.dayKey) ?? [];
    list.push(sl);
    speakingByDay.set(sl.dayKey, list);
  }

  // Group main-task submissions by dayKey
  const mainSubsByDay = new Map<string, SubmissionDoc[]>();
  for (const sub of submissions) {
    if (!sub.dayKey) continue;
    if (MAIN_WRITING_KINDS.has(sub.kind)) {
      const list = mainSubsByDay.get(sub.dayKey) ?? [];
      list.push(sub);
      mainSubsByDay.set(sub.dayKey, list);
    }
  }

  // Chart 1: Errors per 100 words over time (writing vs speaking)
  const errorsPer100: ErrorsPer100Point[] = [];
  for (const dayKey of allDayKeys) {
    const metric = metricsByDay.get(dayKey);
    const dayErrors = errorsByDay.get(dayKey) ?? [];
    const daySubs = mainSubsByDay.get(dayKey) ?? [];
    const daySpeaking = speakingByDay.get(dayKey) ?? [];

    // Writing rate: prefer main-task diagnosed errors/100w or metric.errorsPer100Words
    let writingRate: number | null = null;
    const mainRates: number[] = [];
    for (const s of daySubs) {
      if (typeof s.errorsPer100Words === 'number' && s.wordCount > 0) {
        mainRates.push(s.errorsPer100Words);
      } else if (s.diagnosis && s.diagnosis.wordCount > 0) {
        mainRates.push(s.diagnosis.errorsPer100Words);
      } else if (s.cxChatState?.evaluation && s.wordCount > 0) {
        mainRates.push(
          round1((s.cxChatState.evaluation.errors.length / s.wordCount) * 100)
        );
      }
    }
    if (mainRates.length > 0) {
      writingRate = round1(mainRates.reduce((a, b) => a + b, 0) / mainRates.length);
    } else if (typeof metric?.errorsPer100Words === 'number') {
      writingRate = round1(metric.errorsPer100Words);
    } else {
      const writingErrs = dayErrors.filter((e) => e.source === 'writing' && !e.flow);
      const words = metric?.wordsWritten ?? 0;
      if (writingErrs.length > 0 && words > 0) {
        writingRate = round1((writingErrs.length / words) * 100);
      }
    }

    // Speaking rate: speaking errors / speaking transcript words * 100
    let speakingRate: number | null = null;
    const speakingErrs = dayErrors.filter((e) => e.source === 'speaking');
    const speakingWords = daySpeaking.reduce((sum, sl) => {
      if (typeof sl.wordCount === 'number' && sl.wordCount > 0) return sum + sl.wordCount;
      const wc = sl.transcript?.trim() ? sl.transcript.trim().split(/\s+/).length : 0;
      return sum + wc;
    }, 0);
    if (speakingWords > 0) {
      speakingRate = round1((speakingErrs.length / speakingWords) * 100);
    }

    if (writingRate !== null || speakingRate !== null) {
      errorsPer100.push({
        dayKey,
        label: formatShortDayLabel(dayKey),
        writing: writingRate,
        speaking: speakingRate,
      });
    }
  }

  // Chart 2: Errors by type over time in errors per 100 words (stacked, 4 Urdu-transfer types highlighted)
  // Matches the Baseline (7/100w) and Day 30 Target (3.5/100w) ReferenceLine units apples-to-apples.
  const errorsByType: ErrorsByTypePoint[] = [];
  for (const dayKey of allDayKeys) {
    const metric = metricsByDay.get(dayKey);
    const dayErrors = errorsByDay.get(dayKey) ?? [];
    if (dayErrors.length === 0) continue;

    const daySubs = submissions.filter((s) => s.dayKey === dayKey);
    const daySpeaking = speakingByDay.get(dayKey) ?? [];
    const dayMocks = mocks.filter((mk) => mk.dayKey === dayKey);

    const subWords = daySubs.reduce((sum, s) => sum + (s.wordCount ?? 0), 0);
    const mockWords = dayMocks.reduce(
      (sum, mk) => sum + (mk.evaluation.totalWordsWritten ?? 0),
      0
    );
    const speakingWords = daySpeaking.reduce((sum, sl) => {
      if (typeof sl.wordCount === 'number' && sl.wordCount > 0) return sum + sl.wordCount;
      const wc = sl.transcript?.trim() ? sl.transcript.trim().split(/\s+/).length : 0;
      return sum + wc;
    }, 0);
    const totalWords =
      Math.max(metric?.wordsWritten ?? 0, subWords, mockWords) + speakingWords;
    if (totalWords <= 0) continue;

    let articlesCount = 0;
    let calquesCount = 0;
    let prepositionsCount = 0;
    let tenseCount = 0;
    let otherCount = 0;
    for (const e of dayErrors) {
      if (e.type === 'articles') articlesCount += 1;
      else if (e.type === 'calques') calquesCount += 1;
      else if (e.type === 'prepositions') prepositionsCount += 1;
      else if (e.type === 'tense_aspect') tenseCount += 1;
      else otherCount += 1;
    }

    const per100 = (n: number) => round1((n / totalWords) * 100);
    const articles = per100(articlesCount);
    const calques = per100(calquesCount);
    const prepositions = per100(prepositionsCount);
    const tense_aspect = per100(tenseCount);
    const other = per100(otherCount);
    const l1Total = round1(articles + calques + prepositions + tense_aspect);
    const total = round1((dayErrors.length / totalWords) * 100);

    errorsByType.push({
      dayKey,
      label: formatShortDayLabel(dayKey),
      articles,
      calques,
      prepositions,
      tense_aspect,
      other,
      l1Total,
      total,
    });
  }

  // Chart 3: Article errors per 100 words
  const articleErrorsPer100: ArticleErrorsPoint[] = [];
  for (const dayKey of allDayKeys) {
    const metric = metricsByDay.get(dayKey);
    const dayErrors = errorsByDay.get(dayKey) ?? [];
    const daySubs = mainSubsByDay.get(dayKey) ?? [];
    const daySpeaking = speakingByDay.get(dayKey) ?? [];
    const dayMocks = mocks.filter((mk) => mk.dayKey === dayKey);

    const subWords = daySubs.reduce((sum, s) => sum + (s.wordCount ?? 0), 0);
    const speakingWords = daySpeaking.reduce((sum, sl) => sum + (sl.wordCount ?? 0), 0);
    const totalWords = Math.max(metric?.wordsWritten ?? 0, subWords) + speakingWords;

    const articleCount = dayErrors.filter((e) => e.type === 'articles').length;

    if (totalWords > 0) {
      articleErrorsPer100.push({
        dayKey,
        label: formatShortDayLabel(dayKey),
        articlePer100: round1((articleCount / totalWords) * 100),
        articleCount,
      });
    } else if (dayMocks.length > 0) {
      const latestMock = dayMocks[dayMocks.length - 1];
      articleErrorsPer100.push({
        dayKey,
        label: formatShortDayLabel(dayKey),
        articlePer100: round1(latestMock.evaluation.articleErrorsPer100Words ?? 0),
        articleCount,
      });
    }
  }

  // Chart 4: Flow WPM and freezes
  const flow: FlowPoint[] = [];
  for (const dayKey of allDayKeys) {
    const metric = metricsByDay.get(dayKey);
    if (typeof metric?.flowWpm === 'number' && metric.flowWpm > 0) {
      flow.push({
        dayKey,
        label: formatShortDayLabel(dayKey),
        wpm: round1(metric.flowWpm),
        freezes: metric.flowFreezes ?? 0,
      });
    } else {
      const flowSub = submissions.find(
        (s) => s.dayKey === dayKey && s.kind === 'flow' && s.wpm > 0
      );
      if (flowSub) {
        flow.push({
          dayKey,
          label: formatShortDayLabel(dayKey),
          wpm: round1(flowSub.wpm),
          freezes: flowSub.flowFreezes ?? 0,
        });
      }
    }
  }

  // Chart 5: CX chat overall score and average reply seconds
  const cxChat: CxChatPoint[] = [];
  for (const sub of submissions) {
    if (sub.kind === 'cx_chat' && sub.cxChatState?.evaluation && sub.dayKey) {
      cxChat.push({
        dayKey: sub.dayKey,
        label: formatShortDayLabel(sub.dayKey),
        score: Math.round(sub.cxChatState.evaluation.overall),
        avgReplySeconds: round1(sub.cxChatState.evaluation.avgReplySeconds),
        source: 'practice',
      });
    }
  }
  for (const mk of mocks) {
    if (mk.dayKey && mk.evaluation) {
      cxChat.push({
        dayKey: mk.dayKey,
        label: `${formatShortDayLabel(mk.dayKey)} (M)`,
        score: Math.round(mk.evaluation.sectionScores.cxChat),
        avgReplySeconds: round1(mk.evaluation.cxChatAvgReplySeconds),
        source: 'mock',
      });
    }
  }
  cxChat.sort((a, b) => (a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0));

  // Chart 6: Speaking minutes per day (AI vs human) and fillers per minute
  const speaking: SpeakingPoint[] = [];
  for (const dayKey of allDayKeys) {
    const metric = metricsByDay.get(dayKey);
    const logs = speakingByDay.get(dayKey) ?? [];

    let aiMin = metric?.aiMinutes ?? 0;
    let humanMin = metric?.humanMinutes ?? 0;
    if (aiMin === 0 && humanMin === 0 && logs.length > 0) {
      for (const sl of logs) {
        if (sl.partner === 'human') humanMin += sl.minutes ?? 0;
        else aiMin += sl.minutes ?? 0;
      }
    }

    let fillers: number | null =
      typeof metric?.fillersPerMinute === 'number' ? round1(metric.fillersPerMinute) : null;
    if (fillers === null && logs.length > 0) {
      const fVals = logs
        .map((sl) => sl.fillersPerMinute)
        .filter((v): v is number => typeof v === 'number');
      if (fVals.length > 0) {
        fillers = round1(fVals.reduce((a, b) => a + b, 0) / fVals.length);
      }
    }

    if (aiMin > 0 || humanMin > 0 || fillers !== null) {
      speaking.push({
        dayKey,
        label: formatShortDayLabel(dayKey),
        aiMinutes: aiMin,
        humanMinutes: humanMin,
        totalMinutes: aiMin + humanMin,
        fillersPerMinute: fillers,
      });
    }
  }

  return {
    kpis,
    errorsPer100,
    errorsByType,
    articleErrorsPer100,
    flow,
    cxChat,
    speaking,
    vocabFunnel,
    baselines: {
      errorsPer100Baseline: seed.baseline.chatgptExam.metrics.essayErrorsPer100Words,
      errorsPer100Target: seed.baseline.day30Targets.errorsPer100Words,
      articleBaseline: null,
      articleTarget: seed.baseline.day30Targets.articleErrorsPer100Words,
      flowWpmBaseline: seed.baseline.chatgptExam.metrics.rapidWriteWpm,
      flowWpmTarget: seed.baseline.day30Targets.rapidWriteWpm,
      fillersBaseline: seed.baseline.chatgptExam.metrics.fillersPerMinute,
      fillersTarget: seed.baseline.day30Targets.fillersPerMinute,
      cxScoreTarget: 80,
      cxReplyTargetSec: 60,
      vocabOwnedBaseline: 0,
      vocabOwnedTarget: OWNED_VOCAB_DAY30_TARGET,
    },
  };
}
