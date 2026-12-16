import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Loader2,
  Mic,
  Sparkles,
} from 'lucide-react';
import { GeminiConfigError, RateLimitError } from '../ai/gemini';
import {
  addErrorLogsBatch,
  addSpeakingLog,
  attachBlockSession,
  getDeterministicSpeakingLogId,
  getSpeakingLog,
  recordVocabUse,
  upsertDailyMetric,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type {
  ProgramDayDoc,
  SpeakingExtractResult,
  SpeakingTool,
} from '../data/types';
import { getDayKeyDueMs } from '../engine/day';
import {
  countTranscriptWords,
  extractLearnerSpokenText,
  hasSpeakerLabels,
  runSpeakingExtract,
  SPEAKING_MIN_WORDS,
  SPEAKING_TOOLS,
} from '../engine/speaking';
import {
  detectUsedVocabItems,
  getErrorTypeFullLabel,
  getErrorTypeStyle,
  splitSentencesFallback,
} from '../utils/textDiff';

interface SpeakingImportScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (nextDayDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteSpeakingBlock: (speakingLogId: string | null) => Promise<void>;
  completingBlock: boolean;
}

function formatAiError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return 'Gemini rate limit hit (429). Wait a moment and try extracting again.';
  }
  if (err instanceof GeminiConfigError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Unable to analyze speaking transcript.';
}

export const SpeakingImportScreen: React.FC<SpeakingImportScreenProps> = ({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteSpeakingBlock,
  completingBlock,
}) => {
  const [initializing, setInitializing] = useState(true);
  const [tool, setTool] = useState<SpeakingTool>('ChatGPT voice');
  const [partner, setPartner] = useState<'ai' | 'human'>('ai');
  const [minutesStr, setMinutesStr] = useState('30');
  const [transcript, setTranscript] = useState('');
  const [tutorFeedback, setTutorFeedback] = useState('');

  const [extracting, setExtracting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [labelWarning, setLabelWarning] = useState(false);
  const [extractResult, setExtractResult] = useState<SpeakingExtractResult | null>(null);
  const [savedLogId, setSavedLogId] = useState<string | null>(null);
  const [detectedVocabPhrases, setDetectedVocabPhrases] = useState<string[]>([]);

  // Resume already-extracted speaking log for this program day so refresh/Back never duplicates logs or metrics
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setInitializing(true);
      try {
        const lookupId =
          dayDoc.blocks.speaking_import?.resultRef ??
          getDeterministicSpeakingLogId(dayDoc.programDay, todayKey);
        const existing = await getSpeakingLog(scope, lookupId);
        if (!cancelled && existing) {
          const matchedTool = SPEAKING_TOOLS.includes(existing.tool as SpeakingTool)
            ? (existing.tool as SpeakingTool)
            : 'other';
          setTool(matchedTool);
          setPartner(existing.partner);
          setMinutesStr(String(existing.minutes));
          setTranscript(existing.transcript ?? '');
          setTutorFeedback(existing.tutorFeedback ?? '');
          setSavedLogId(existing.id ?? lookupId);
          setDetectedVocabPhrases(existing.detectedVocabPhrases ?? []);
          setExtractResult({
            needsSpeakerLabels: false,
            errors: existing.extractedErrors ?? [],
            fillerCount: existing.fillerCount ?? 0,
            fillersPerMinute: existing.fillersPerMinute ?? 0,
            topPatterns: existing.topPatterns ?? [],
            drillSentences: existing.drillSentences ?? [],
          });
        }
      } catch (err) {
        if (!cancelled) {
          setFormError(
            err instanceof Error ? err.message : 'Unable to load saved speaking log.'
          );
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [scope, dayDoc.programDay, dayDoc.blocks.speaking_import?.resultRef, todayKey]);

  const totalWordCount = useMemo(() => countTranscriptWords(transcript), [transcript]);
  const hasLearnerLabels = useMemo(() => hasSpeakerLabels(transcript), [transcript]);
  const learnerSpokenText = useMemo(
    () => extractLearnerSpokenText(transcript),
    [transcript]
  );
  const learnerWordCount = useMemo(
    () => countTranscriptWords(learnerSpokenText),
    [learnerSpokenText]
  );
  const minutesVal = Math.max(0, parseInt(minutesStr, 10) || 0);
  const validMinutes = minutesVal >= 1 && minutesVal <= 360;
  const meetsWordRule = hasLearnerLabels && learnerWordCount >= SPEAKING_MIN_WORDS;

  const baselineFillers = seed.baseline.chatgptExam.metrics.fillersPerMinute;
  const targetFillers = seed.baseline.day30Targets.fillersPerMinute;

  const handleToolChange = (nextTool: SpeakingTool) => {
    setTool(nextTool);
    if (nextTool === 'human partner') {
      setPartner('human');
    } else if (
      nextTool === 'ChatGPT voice' ||
      nextTool === 'Gemini Live' ||
      nextTool === 'Claude'
    ) {
      setPartner('ai');
    }
  };

  const handleExtractAndSave = async () => {
    if (extracting || savedLogId) return;
    setFormError(null);
    setLabelWarning(false);

    if (!hasLearnerLabels) {
      setLabelWarning(true);
      return;
    }

    if (learnerWordCount < SPEAKING_MIN_WORDS) {
      setFormError(
        `Your spoken lines ("Me:") must total at least ${SPEAKING_MIN_WORDS} words (currently ${learnerWordCount} of your words).`
      );
      return;
    }

    if (!validMinutes) {
      setFormError('Enter your total speaking minutes today (between 1 and 360 minutes).');
      return;
    }

    setExtracting(true);
    try {
      // ONE Gemini call (SPEAKING_EXTRACT)
      const result = await runSpeakingExtract({
        tool,
        partner,
        minutes: minutesVal,
        transcript: transcript.trim(),
        tutorFeedback: tutorFeedback.trim(),
      });

      if (result.needsSpeakerLabels) {
        setLabelWarning(true);
        return;
      }

      const now = Date.now();
      const tomorrowMs = getDayKeyDueMs(todayKey, 1);
      const deterministicLogId = getDeterministicSpeakingLogId(
        dayDoc.programDay,
        todayKey
      );

      // Save extracted errors into errors/ with source "speaking" so they enter Error Gym Round 1 tomorrow
      const errorEntries = result.errors.map((err) => ({
        type: err.type,
        original: err.original,
        sentence: err.sentence?.trim() || err.original,
        corrected: err.corrected,
        explanation: err.explanation,
        source: 'speaking' as const,
        submissionId: deterministicLogId,
        programDay: dayDoc.programDay,
        attempt: dayDoc.attempt,
        dayKey: todayKey,
        createdAt: now,
        status: 'open' as const,
        correctDays: [],
        lastDrilledAt: null,
        nextDueAt: tomorrowMs,
      }));

      const errorIds = await addErrorLogsBatch(scope, errorEntries);

      // Auto-detect unprompted vocab uses strictly in learner's spoken lines (excluding word_choice/collocations errors)
      const usedVocab = detectUsedVocabItems(
        learnerSpokenText,
        splitSentencesFallback(learnerSpokenText),
        result.errors
      );
      for (const item of usedVocab) {
        await recordVocabUse(
          scope,
          item.vocabId,
          todayKey,
          item.sentence,
          false,
          true
        );
      }
      const usedPhrases = usedVocab.map((u) => u.phrase);
      setDetectedVocabPhrases(usedPhrases);

      // Save speaking log document to speakingLogs/ (including extracted errors for refresh-safe resume)
      const logId = await addSpeakingLog(
        scope,
        {
          dayKey: todayKey,
          programDay: dayDoc.programDay,
          minutes: minutesVal,
          partner,
          tool,
          transcript: transcript.trim(),
          tutorFeedback: tutorFeedback.trim() || undefined,
          wordCount: totalWordCount,
          learnerWordCount,
          fillerCount: result.fillerCount,
          fillersPerMinute: result.fillersPerMinute,
          topPatterns: result.topPatterns,
          drillSentences: result.drillSentences,
          extractedErrors: result.errors,
          detectedVocabPhrases: usedPhrases,
          extractedErrorIds: errorIds,
          createdAt: now,
        },
        deterministicLogId
      );

      // Attach speaking log to dayDoc immediately so refresh/Back restores results without re-extracting
      const updatedDay = await attachBlockSession(
        scope,
        dayDoc,
        'speaking_import',
        logId,
        now,
        todayKey
      );
      onDayDocUpdated(updatedDay);

      // Update metrics/{todayKey}: speakingMinutes, humanMinutes, aiMinutes, fillersPerMinute
      await upsertDailyMetric(scope, todayKey, {
        addSpeakingMinutes: minutesVal,
        addHumanMinutes: partner === 'human' ? minutesVal : 0,
        addAiMinutes: partner === 'ai' ? minutesVal : 0,
        fillersPerMinute: result.fillersPerMinute,
        addErrors: errorIds.length,
      });

      setExtractResult(result);
      setSavedLogId(logId);
    } catch (err) {
      setFormError(formatAiError(err));
    } finally {
      setExtracting(false);
    }
  };

  if (initializing) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-40 rounded-md bg-slate-800/60 animate-pulse" />
        <div className="h-80 rounded-lg border border-slate-800 bg-[#111824]/60 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span>Back to Today</span>
        </button>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          Day {dayDoc.programDay} · Speaking Log Import · 10 min
        </span>
      </div>

      {formError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
          <span>{formError}</span>
        </div>
      )}

      {(labelWarning || (!extractResult && totalWordCount > 0 && !hasLearnerLabels)) && (
        <div
          role="alert"
          className="rounded-lg border border-amber-500/45 bg-amber-950/25 p-4 text-xs text-amber-200 space-y-1.5"
        >
          <p className="font-semibold text-amber-300">
            Your speaker labels (&ldquo;Me:&rdquo;) not detected — mark your lines first.
          </p>
          <p className="text-slate-300">
            So we only count YOUR spoken words and log YOUR mistakes (not the AI or partner&apos;s lines), prefix your turns with{' '}
            <code className="font-mono text-amber-300">Me:</code> (for example:{' '}
            <code className="font-mono text-slate-200">Me: I have been working from two years...</code>).
          </p>
        </div>
      )}

      {/* IMPORT FORM (until extracted) */}
      {!extractResult ? (
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 sm:p-8 space-y-6">
          <div className="border-b border-slate-800 pb-5">
            <p className="font-mono text-xs uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Mic className="h-3.5 w-3.5" />
              <span>Speaking Log Import</span>
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold text-slate-100">
              Bring today&apos;s spoken mistakes into your master error log.
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Paste your voice transcript (minimum 200 words). Paste is allowed here and only here.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            {/* Tool Selector */}
            <div className="space-y-1.5">
              <label
                htmlFor="speaking-tool"
                className="block text-xs font-medium text-slate-300"
              >
                Speaking Tool
              </label>
              <select
                id="speaking-tool"
                value={tool}
                onChange={(e) => handleToolChange(e.target.value as SpeakingTool)}
                className="w-full min-h-[44px] rounded-md border border-slate-700 bg-[#0A0F19] px-3 text-sm text-slate-100 focus:border-amber-500/60 focus:outline-none"
              >
                {SPEAKING_TOOLS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            {/* Partner Type */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">
                Partner Type
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPartner('ai')}
                  className={`min-h-[44px] rounded-md border text-xs font-semibold transition-colors ${
                    partner === 'ai'
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-slate-700 bg-[#0A0F19] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  AI Tutor
                </button>
                <button
                  type="button"
                  onClick={() => setPartner('human')}
                  className={`min-h-[44px] rounded-md border text-xs font-semibold transition-colors ${
                    partner === 'human'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-[#0A0F19] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Human Partner
                </button>
              </div>
            </div>

            {/* Speaking Minutes */}
            <div className="space-y-1.5">
              <label
                htmlFor="speaking-minutes"
                className="block text-xs font-medium text-slate-300"
              >
                Speaking Minutes Today
              </label>
              <input
                id="speaking-minutes"
                type="number"
                min={1}
                max={360}
                value={minutesStr}
                onChange={(e) => setMinutesStr(e.target.value)}
                className="w-full min-h-[44px] rounded-md border border-slate-700 bg-[#0A0F19] px-3 font-mono text-sm tabular-nums text-slate-100 focus:border-amber-500/60 focus:outline-none"
              />
            </div>
          </div>

          {/* Transcript Paste Box (PASTE ALLOWED HERE) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="speaking-transcript"
                className="text-xs font-medium text-slate-300"
              >
                Speaking Transcript (paste allowed · include speaker labels like &ldquo;Me:&rdquo;)
              </label>
              <span
                className={`font-mono text-xs font-semibold tabular-nums ${
                  meetsWordRule ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {learnerWordCount} / {SPEAKING_MIN_WORDS} your words min
                {totalWordCount > learnerWordCount ? ` (${totalWordCount} total)` : ''}
              </span>
            </div>
            <textarea
              id="speaking-transcript"
              rows={10}
              value={transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                if (labelWarning) setLabelWarning(false);
              }}
              placeholder={`Paste your voice session transcript here (at least 200 words).\nExample:\nMe: Yesterday I was working on my n8n workflow and...\nChatGPT: Nice! What problem were you trying to solve?`}
              className="w-full rounded-md border border-slate-700 bg-[#0A0F19] p-4 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
            />
          </div>

          {/* Optional AI Tutor Feedback Box */}
          <div className="space-y-2">
            <label
              htmlFor="tutor-feedback"
              className="block text-xs font-medium text-slate-400"
            >
              AI Tutor Feedback (optional — paste any notes ChatGPT/Gemini gave you)
            </label>
            <textarea
              id="tutor-feedback"
              rows={3}
              value={tutorFeedback}
              onChange={(e) => setTutorFeedback(e.target.value)}
              placeholder="Optional feedback notes from your speaking session..."
              className="w-full rounded-md border border-slate-800 bg-[#0A0F19] p-3.5 text-xs leading-relaxed text-slate-200 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
            <span className="text-xs text-slate-400">
              {!hasLearnerLabels
                ? 'Prefix your spoken turns with "Me:" so only your words are counted.'
                : meetsWordRule
                  ? 'Ready — 1 Gemini call extracts only your spoken errors into Error Gym.'
                  : `Add at least ${SPEAKING_MIN_WORDS - learnerWordCount} more of your own spoken words to unlock extraction.`}
            </span>

            <button
              type="button"
              disabled={!meetsWordRule || !validMinutes || extracting}
              onClick={() => void handleExtractAndSave()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {extracting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Extracting spoken errors...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Extract Speaking Errors</span>
                </>
              )}
            </button>
          </div>
        </section>
      ) : (
        /* EXTRACTION RESULTS */
        <section className="space-y-6">
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-emerald-400">
                  Speaking Log Saved
                </p>
                <h1 className="mt-1 text-xl font-semibold text-slate-100">
                  {tool} · {minutesVal} min ({partner === 'human' ? 'Human' : 'AI'})
                </h1>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {learnerWordCount > 0 ? learnerWordCount : totalWordCount} words · Queued for tomorrow&apos;s Error Gym
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-slate-400">Fillers / min</p>
                <p
                  className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                    extractResult.fillersPerMinute <= targetFillers
                      ? 'text-emerald-400'
                      : extractResult.fillersPerMinute >= baselineFillers
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }`}
                >
                  {extractResult.fillersPerMinute.toFixed(1)}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Base: {baselineFillers.toFixed(1)} · Target: {targetFillers.toFixed(1)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Errors Logged</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {extractResult.errors.length}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500">source: speaking</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Speaking Time</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-100">
                  {minutesVal}
                  <span className="text-sm font-normal text-slate-500"> min</span>
                </p>
              </div>
            </div>

            {detectedVocabPhrases.length > 0 && (
              <p className="text-xs text-emerald-400 border-t border-slate-800 pt-4">
                Unprompted vocab detected in your speech:{' '}
                <span className="font-mono text-slate-200">
                  {detectedVocabPhrases.join(', ')}
                </span>
              </p>
            )}
          </div>

          {/* Top 3 Patterns & 3 Rehearsal Drill Sentences */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
              <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
                Top 3 Spoken Patterns
              </h2>
              {extractResult.topPatterns.length === 0 ? (
                <p className="text-xs text-slate-400">No major recurring patterns flagged.</p>
              ) : (
                <ol className="space-y-2.5 text-sm text-slate-300">
                  {extractResult.topPatterns.map((pat, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="font-mono text-xs text-amber-400 mt-0.5">
                        0{i + 1}
                      </span>
                      <span>{pat}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-3">
              <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
                3 Out-Loud Drill Sentences
              </h2>
              <div className="space-y-3 text-xs">
                {extractResult.drillSentences.map((d, i) => (
                  <div
                    key={i}
                    className="rounded-md border border-slate-800 bg-[#0A0F19] p-3.5 space-y-1"
                  >
                    <p className="font-mono text-[11px] text-amber-400">{d.focus}</p>
                    <p className="text-red-300 line-through opacity-80">{d.broken}</p>
                    <p className="font-medium text-emerald-300">{d.target}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Extracted Errors List */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-100 border-b border-slate-800 pb-3">
              Spoken Errors Added to Error Gym ({extractResult.errors.length})
            </h2>

            {extractResult.errors.length === 0 ? (
              <p className="text-sm text-slate-400">No errors extracted from this transcript.</p>
            ) : (
              <ul className="divide-y divide-slate-800">
                {extractResult.errors.map((err, idx) => {
                  const style = getErrorTypeStyle(err.type);
                  return (
                    <li key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className={`font-semibold ${style.textClass}`}>
                          {getErrorTypeFullLabel(err.type)}
                        </span>
                        <span className="font-mono text-slate-500">
                          {err.severity}
                          {err.l1Transfer ? ' · L1 transfer' : ''}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-red-300">
                        &ldquo;{err.sentence || err.original}&rdquo;
                      </p>
                      <p className="font-mono text-xs text-emerald-300">
                        → {err.corrected}
                      </p>
                      <p className="text-xs text-slate-400">{err.explanation}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={completingBlock}
              onClick={() => void onCompleteSpeakingBlock(savedLogId)}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>
                {completingBlock
                  ? 'Completing...'
                  : 'Complete Speaking Import & Unlock Close Day'}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
