import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { ErrorLogView } from '../components/dashboard/ErrorLogView';
import { StoryBankView } from '../components/dashboard/StoryBankView';
import {
  getAllMetrics,
  getAllSubmissions,
  getAllVocabProgress,
  getErrorLogs,
  getMockDocs,
  getSpeakingLogs,
  getStories,
  type RepoScope,
} from '../data/repo';
import type {
  DailyMetricDoc,
  ErrorLogDoc,
  MockDoc,
  SpeakingLogDoc,
  StoryDoc,
  SubmissionDoc,
  UserStateDoc,
  VocabProgressDoc,
} from '../data/types';
import { seed } from '../data/seed';
import { buildDashboardBundle } from '../engine/dashboard';
import { formatDayKeyShort, getPhaseForDay } from '../engine/day';

interface DashboardScreenProps {
  scope: RepoScope;
  state: UserStateDoc;
  todayKey: string;
}

type DashboardSubTab = 'overview' | 'error_log' | 'story_bank';

const TOOLTIP_STYLE = {
  backgroundColor: '#0A0F19',
  border: '1px solid #1E293B',
  borderRadius: '6px',
  fontSize: '12px',
  color: '#E2E8F0',
};

const AXIS_TICK = { fill: '#94A3B8', fontSize: 11, fontFamily: 'ui-monospace, monospace' };
const GRID_STROKE = '#1E293B';

const VOCAB_STAGE_COLORS: Record<string, string> = {
  new: '#475569',
  learning: '#38BDF8',
  practicing: '#F59E0B',
  owned: '#10B981',
};

export function DashboardScreen({ scope, state, todayKey }: DashboardScreenProps) {
  const [subTab, setSubTab] = useState<DashboardSubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<DailyMetricDoc[]>([]);
  const [errors, setErrors] = useState<ErrorLogDoc[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionDoc[]>([]);
  const [speakingLogs, setSpeakingLogs] = useState<SpeakingLogDoc[]>([]);
  const [vocabProgress, setVocabProgress] = useState<Record<string, VocabProgressDoc>>({});
  const [stories, setStories] = useState<StoryDoc[]>([]);
  const [mocks, setMocks] = useState<MockDoc[]>([]);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [m, e, subs, sp, vp, st, mk] = await Promise.all([
        getAllMetrics(scope),
        getErrorLogs(scope),
        getAllSubmissions(scope),
        getSpeakingLogs(scope),
        getAllVocabProgress(scope),
        getStories(scope),
        getMockDocs(scope),
      ]);
      setMetrics(m);
      setErrors(e);
      setSubmissions(subs);
      setSpeakingLogs(sp);
      setVocabProgress(vp);
      setStories(st);
      setMocks(mk);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope.uid, scope.testMode]);

  const bundle = useMemo(
    () =>
      buildDashboardBundle({
        state,
        todayKey,
        metrics,
        errors,
        submissions,
        speakingLogs,
        vocabProgress,
        mocks,
      }),
    [state, todayKey, metrics, errors, submissions, speakingLogs, vocabProgress, mocks]
  );

  const phase = getPhaseForDay(state.currentProgramDay);

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Performance &amp; Logs
          </h1>
          <p className="text-xs text-slate-400">
            Measured production trends against Day 1 baseline and Day 30 targets.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-800 bg-[#0A0F19] p-1">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'error_log', label: `Error Log (${errors.length})` },
                { id: 'story_bank', label: 'Story Bank' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[38px] rounded px-3.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === tab.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            aria-label="Refresh dashboard data"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md border border-slate-800 bg-[#111824] text-slate-400 hover:text-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {loading && metrics.length === 0 && errors.length === 0 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse"
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-72 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse"
              />
            ))}
          </div>
        </div>
      ) : subTab === 'error_log' ? (
        <ErrorLogView errors={errors} />
      ) : subTab === 'story_bank' ? (
        <StoryBankView stories={stories} />
      ) : (
        <div className="space-y-6">
          {/* Top Row: 6 KPI Cards */}
          <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard
              label="Program Day"
              value={`${bundle.kpis.programDay} / ${bundle.kpis.programLengthDays}`}
              sub={phase.phase}
            />
            <KpiCard
              label="Streak"
              value={`${bundle.kpis.streak}d`}
              sub={`Best: ${bundle.kpis.longestStreak}d`}
              accent={bundle.kpis.streak > 0 ? 'emerald' : 'default'}
            />
            <KpiCard
              label="Misses"
              value={`${bundle.kpis.missesThisAttempt} / 3`}
              sub={`Attempt #${state.attempt}`}
              accent={bundle.kpis.missesThisAttempt > 0 ? 'red' : 'default'}
            />
            <KpiCard
              label="Owned Vocab"
              value={`${bundle.kpis.ownedVocab} / ${bundle.kpis.ownedVocabTarget}`}
              sub={
                bundle.kpis.day30Date
                  ? `Day 30 · ${formatDayKeyShort(bundle.kpis.day30Date)}`
                  : 'Day 30 target'
              }
              accent={
                bundle.kpis.ownedVocab >= bundle.kpis.ownedVocabTarget
                  ? 'emerald'
                  : 'amber'
              }
            />
            <KpiCard
              label="Open Errors"
              value={`${bundle.kpis.openErrors}`}
              sub={`${bundle.kpis.totalErrors} total logged`}
            />
            <KpiCard
              label="ibex Walk-in"
              value={
                !bundle.kpis.sprintStartDate
                  ? '—'
                  : bundle.kpis.daysToIbexWalkIn === null
                    ? 'Passed'
                    : bundle.kpis.daysToIbexWalkIn === 0
                      ? 'Today'
                      : `${bundle.kpis.daysToIbexWalkIn}d`
              }
              sub={
                bundle.kpis.ibexWalkInDate
                  ? `Day ${bundle.kpis.ibexWalkInDay} · ${formatDayKeyShort(bundle.kpis.ibexWalkInDate)}`
                  : `Day ${bundle.kpis.ibexWalkInDay} · Not started`
              }
              accent={
                bundle.kpis.daysToIbexWalkIn !== null && bundle.kpis.daysToIbexWalkIn <= 5
                  ? 'amber'
                  : 'default'
              }
            />
          </section>

          {/* 7 Recharts Charts Grid */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Chart 1: Errors per 100 words (Writing vs Speaking) */}
            <ChartCard
              title="1. Errors per 100 Words"
              subtitle={`Baseline ${bundle.baselines.errorsPer100Baseline} · Day 30 target ${bundle.baselines.errorsPer100Target}`}
              empty={bundle.errorsPer100.length === 0}
              emptyText="Complete a main writing task or speaking import to plot your error rate."
            >
              <ResponsiveContainer width="100%" height={250}>
                <LineChart
                  data={bundle.errorsPer100}
                  margin={{ top: 10, right: 16, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis tick={AXIS_TICK} stroke={GRID_STROKE} domain={[0, 'auto']} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine
                    y={bundle.baselines.errorsPer100Baseline}
                    stroke="#EF4444"
                    strokeDasharray="4 4"
                    label={{
                      value: `Base ${bundle.baselines.errorsPer100Baseline}`,
                      fill: '#FCA5A5',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <ReferenceLine
                    y={bundle.baselines.errorsPer100Target}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Target ${bundle.baselines.errorsPer100Target}`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideBottomRight',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="writing"
                    name="Writing"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="speaking"
                    name="Speaking"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 2: Errors by Type Over Time (Stacked per 100 words, 4 Urdu-transfer types highlighted) */}
            <ChartCard
              title="2. Errors by Type per 100 Words (Urdu L1 Highlighted)"
              subtitle={`Per 100 words · Baseline ${bundle.baselines.errorsPer100Baseline} · Day 30 target ${bundle.baselines.errorsPer100Target}`}
              empty={bundle.errorsByType.length === 0}
              emptyText="No logged errors with word counts across days yet."
            >
              <ResponsiveContainer width="100%" height={250}>
                <BarChart
                  data={bundle.errorsByType}
                  margin={{ top: 10, right: 16, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis tick={AXIS_TICK} stroke={GRID_STROKE} domain={[0, 'auto']} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine
                    y={bundle.baselines.errorsPer100Baseline}
                    stroke="#EF4444"
                    strokeDasharray="4 4"
                    label={{
                      value: `Base ${bundle.baselines.errorsPer100Baseline}/100w`,
                      fill: '#FCA5A5',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <ReferenceLine
                    y={bundle.baselines.errorsPer100Target}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Target ${bundle.baselines.errorsPer100Target}/100w`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideBottomRight',
                    }}
                  />
                  <Bar dataKey="articles" name="Articles (L1)" stackId="err" fill="#F59E0B" />
                  <Bar dataKey="calques" name="Calques (L1)" stackId="err" fill="#EF4444" />
                  <Bar
                    dataKey="prepositions"
                    name="Prepositions (L1)"
                    stackId="err"
                    fill="#FB923C"
                  />
                  <Bar
                    dataKey="tense_aspect"
                    name="Tense/Aspect (L1)"
                    stackId="err"
                    fill="#E879F9"
                  />
                  <Bar dataKey="other" name="Other" stackId="err" fill="#475569" />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 3: Article Errors per 100 Words */}
            <ChartCard
              title="3. Article Errors per 100 Words"
              subtitle={
                bundle.baselines.articleBaseline !== null
                  ? `Baseline ${bundle.baselines.articleBaseline} · Day 30 target ${bundle.baselines.articleTarget}`
                  : `Day 1 baseline not recorded · Day 30 target ${bundle.baselines.articleTarget} / 100 words`
              }
              empty={bundle.articleErrorsPer100.length === 0}
              emptyText="Complete writing or speaking tasks to measure article accuracy."
            >
              <ResponsiveContainer width="100%" height={250}>
                <LineChart
                  data={bundle.articleErrorsPer100}
                  margin={{ top: 10, right: 16, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis tick={AXIS_TICK} stroke={GRID_STROKE} domain={[0, 'auto']} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  {bundle.baselines.articleBaseline !== null && (
                    <ReferenceLine
                      y={bundle.baselines.articleBaseline}
                      stroke="#EF4444"
                      strokeDasharray="4 4"
                      label={{
                        value: `Base ${bundle.baselines.articleBaseline}`,
                        fill: '#FCA5A5',
                        fontSize: 10,
                        position: 'insideTopRight',
                      }}
                    />
                  )}
                  <ReferenceLine
                    y={bundle.baselines.articleTarget}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Target ${bundle.baselines.articleTarget}`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideBottomRight',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="articlePer100"
                    name="Articles / 100w"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 4: Flow WPM and Freezes */}
            <ChartCard
              title="4. Flow Mode WPM & Freezes"
              subtitle={`Baseline ${bundle.baselines.flowWpmBaseline} WPM · Day 30 target ${bundle.baselines.flowWpmTarget} WPM`}
              empty={bundle.flow.length === 0}
              emptyText="Complete a Flow Mode block to track direct-English typing speed and freezes."
            >
              <ResponsiveContainer width="100%" height={250}>
                <ComposedChart
                  data={bundle.flow}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis yAxisId="wpm" tick={AXIS_TICK} stroke={GRID_STROKE} domain={[0, 'auto']} />
                  <YAxis
                    yAxisId="freezes"
                    orientation="right"
                    tick={AXIS_TICK}
                    stroke={GRID_STROKE}
                    allowDecimals={false}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine
                    yAxisId="wpm"
                    y={bundle.baselines.flowWpmBaseline}
                    stroke="#94A3B8"
                    strokeDasharray="4 4"
                    label={{
                      value: `Base ${bundle.baselines.flowWpmBaseline}`,
                      fill: '#CBD5E1',
                      fontSize: 10,
                      position: 'insideBottomLeft',
                    }}
                  />
                  <ReferenceLine
                    yAxisId="wpm"
                    y={bundle.baselines.flowWpmTarget}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Target ${bundle.baselines.flowWpmTarget}`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <Bar
                    yAxisId="freezes"
                    dataKey="freezes"
                    name="Freezes"
                    fill="#EF4444"
                    fillOpacity={0.55}
                    maxBarSize={24}
                  />
                  <Line
                    yAxisId="wpm"
                    type="monotone"
                    dataKey="wpm"
                    name="Flow WPM"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 5: CX Chat Overall Score & Average Reply Seconds */}
            <ChartCard
              title="5. CX Chat Score & Avg Reply Speed"
              subtitle={`Target score ${bundle.baselines.cxScoreTarget}+ · Target reply <= ${bundle.baselines.cxReplyTargetSec}s`}
              empty={bundle.cxChat.length === 0}
              emptyText="Complete a CX Live Chat simulation or Weekly Mock to see CX performance."
            >
              <ResponsiveContainer width="100%" height={250}>
                <ComposedChart
                  data={bundle.cxChat}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis yAxisId="score" tick={AXIS_TICK} stroke={GRID_STROKE} domain={[0, 100]} />
                  <YAxis
                    yAxisId="sec"
                    orientation="right"
                    tick={AXIS_TICK}
                    stroke={GRID_STROKE}
                    domain={[0, 100]}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine
                    yAxisId="score"
                    y={bundle.baselines.cxScoreTarget}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Target ${bundle.baselines.cxScoreTarget}`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <ReferenceLine
                    yAxisId="sec"
                    y={bundle.baselines.cxReplyTargetSec}
                    stroke="#38BDF8"
                    strokeDasharray="4 4"
                  />
                  <Bar
                    yAxisId="sec"
                    dataKey="avgReplySeconds"
                    name="Avg Reply (s)"
                    fill="#38BDF8"
                    fillOpacity={0.5}
                    maxBarSize={24}
                  />
                  <Line
                    yAxisId="score"
                    type="monotone"
                    dataKey="score"
                    name="Overall Score"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 6: Speaking Minutes (AI vs Human) & Fillers per Minute */}
            <ChartCard
              title="6. Speaking Minutes & Fillers / Min"
              subtitle={`Baseline ${bundle.baselines.fillersBaseline} fillers/min · Day 30 target ${bundle.baselines.fillersTarget}`}
              empty={bundle.speaking.length === 0}
              emptyText="Import a speaking transcript to track AI vs human speaking minutes and fillers."
            >
              <ResponsiveContainer width="100%" height={250}>
                <ComposedChart
                  data={bundle.speaking}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis yAxisId="min" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis
                    yAxisId="fillers"
                    orientation="right"
                    tick={AXIS_TICK}
                    stroke={GRID_STROKE}
                    domain={[0, 'auto']}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine
                    yAxisId="fillers"
                    y={bundle.baselines.fillersBaseline}
                    stroke="#EF4444"
                    strokeDasharray="4 4"
                  />
                  <ReferenceLine
                    yAxisId="fillers"
                    y={bundle.baselines.fillersTarget}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                  />
                  <Bar
                    yAxisId="min"
                    dataKey="aiMinutes"
                    name="AI Min"
                    stackId="sp"
                    fill="#6366F1"
                    maxBarSize={26}
                  />
                  <Bar
                    yAxisId="min"
                    dataKey="humanMinutes"
                    name="Human Min"
                    stackId="sp"
                    fill="#10B981"
                    maxBarSize={26}
                  />
                  <Line
                    yAxisId="fillers"
                    type="monotone"
                    dataKey="fillersPerMinute"
                    name="Fillers / min"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartCard>

            {/* Chart 7: Vocab Status Funnel */}
            <ChartCard
              title="7. Vocabulary Status Funnel"
              subtitle={`${seed.vocab.length} total phrases · Day 1 Owned baseline: ${bundle.baselines.vocabOwnedBaseline} · Day 30 Owned target: ${bundle.baselines.vocabOwnedTarget}`}
              empty={false}
              emptyText=""
              className="lg:col-span-2"
            >
              <ResponsiveContainer width="100%" height={230}>
                <BarChart
                  data={bundle.vocabFunnel}
                  margin={{ top: 10, right: 20, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} stroke={GRID_STROKE} />
                  <YAxis tick={AXIS_TICK} stroke={GRID_STROKE} allowDecimals={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <ReferenceLine
                    y={bundle.baselines.vocabOwnedBaseline}
                    stroke="#94A3B8"
                    strokeDasharray="4 4"
                    label={{
                      value: `Day 1 Base (${bundle.baselines.vocabOwnedBaseline})`,
                      fill: '#CBD5E1',
                      fontSize: 10,
                      position: 'insideBottomRight',
                    }}
                  />
                  <ReferenceLine
                    y={bundle.baselines.vocabOwnedTarget}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: `Day 30 Owned Target (${bundle.baselines.vocabOwnedTarget})`,
                      fill: '#6EE7B7',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <Bar dataKey="count" name="Phrases" maxBarSize={64} radius={[4, 4, 0, 0]}>
                    {bundle.vocabFunnel.map((entry) => (
                      <Cell
                        key={entry.stage}
                        fill={VOCAB_STAGE_COLORS[entry.stage] ?? '#64748B'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </section>

          {/* Mock Exam History Table (if any mocks completed) */}
          {mocks.length > 0 && (
            <section className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-100">
                Completed Mocks &amp; Retests
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 font-mono text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-4">Exam</th>
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Overall</th>
                      <th className="py-2 pr-4">Err / 100w</th>
                      <th className="py-2 pr-4">EC</th>
                      <th className="py-2 pr-4">CX</th>
                      <th className="py-2 pr-4">Email</th>
                      <th className="py-2">Essay</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                    {mocks.map((mk) => (
                      <tr key={mk.id ?? mk.completedAt} className="text-slate-200">
                        <td className="py-2.5 pr-4 font-sans font-medium text-slate-100">
                          {mk.kind === 'full_retest'
                            ? 'Day 30 Full Retest'
                            : `Weekly Mock (Day ${mk.programDay})`}
                        </td>
                        <td className="py-2.5 pr-4 text-slate-400">{mk.dayKey}</td>
                        <td className="py-2.5 pr-4 text-amber-400 font-semibold">
                          {mk.evaluation.overallScore}
                        </td>
                        <td className="py-2.5 pr-4">
                          {mk.evaluation.combinedErrorsPer100Words}
                        </td>
                        <td className="py-2.5 pr-4">
                          {mk.evaluation.errorCorrectionCorrectCount}/15
                        </td>
                        <td className="py-2.5 pr-4">{mk.evaluation.sectionScores.cxChat}</td>
                        <td className="py-2.5 pr-4">{mk.evaluation.sectionScores.email}</td>
                        <td className="py-2.5">{mk.evaluation.sectionScores.essay}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  accent = 'default',
}: {
  label: string;
  value: string;
  sub: string;
  accent?: 'default' | 'amber' | 'emerald' | 'red';
}) {
  const valueColor =
    accent === 'emerald'
      ? 'text-emerald-400'
      : accent === 'amber'
        ? 'text-amber-400'
        : accent === 'red'
          ? 'text-red-400'
          : 'text-slate-100';

  return (
    <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-1">
      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className={`font-mono text-2xl font-semibold tabular-nums ${valueColor}`}>
        {value}
      </p>
      <p className="text-[11px] text-slate-400 truncate">{sub}</p>
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  empty,
  emptyText,
  className = '',
  children,
}: {
  title: string;
  subtitle: string;
  empty: boolean;
  emptyText: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-lg border border-slate-800 bg-[#111824] p-5 flex flex-col justify-between space-y-4 ${className}`}
    >
      <div className="space-y-0.5">
        <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
        <p className="text-xs text-slate-400">{subtitle}</p>
      </div>
      {empty ? (
        <div className="flex h-[230px] items-center justify-center rounded-md border border-dashed border-slate-800 bg-[#0A0F19]/60 px-6 text-center text-xs text-slate-500">
          {emptyText}
        </div>
      ) : (
        <div className="w-full min-w-0">{children}</div>
      )}
    </div>
  );
}
