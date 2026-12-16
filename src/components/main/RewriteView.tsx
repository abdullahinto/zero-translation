import React from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { StrictEditor } from '../StrictEditor';
import type { DiagnosedError, RewriteSentenceState } from '../../data/types';
import { usePersistentTimer } from '../../engine/timer';
import { getErrorTypeFullLabel, getErrorTypeStyle } from '../../utils/textDiff';

const REWRITE_LIMIT_SEC = 10 * 60;

interface RewriteViewProps {
  rewriteStartedAt: number;
  items: RewriteSentenceState[];
  errorsBySentence: Map<number, DiagnosedError[]>;
  checking: boolean;
  errorMessage: string | null;
  onDraftChange: (sentenceIndex: number, nextDraft: string) => void;
  onCheckRewrites: () => Promise<void>;
  onTimerExpire: () => void;
  onContinueToNative: () => void;
}

function buildRevealedSentence(
  originalSentence: string,
  errors: DiagnosedError[]
): string {
  let result = originalSentence;
  for (const err of errors) {
    if (err.original && result.includes(err.original)) {
      result = result.replace(err.original, err.corrected);
    }
  }
  return result;
}

export const RewriteView: React.FC<RewriteViewProps> = ({
  rewriteStartedAt,
  items,
  errorsBySentence,
  checking,
  errorMessage,
  onDraftChange,
  onCheckRewrites,
  onTimerExpire,
  onContinueToNative,
}) => {
  const allComplete = items.every((item) => item.fixed || item.revealed);
  const timer = usePersistentTimer({
    startedAtMs: rewriteStartedAt,
    limitSeconds: REWRITE_LIMIT_SEC,
    active: !allComplete,
    onExpire: onTimerExpire,
  });

  const pendingItems = items.filter((item) => !item.fixed && !item.revealed);
  const canCheck =
    !checking &&
    !timer.isExpired &&
    pendingItems.length > 0 &&
    pendingItems.every((item) => item.draft.trim().length > 0);

  return (
    <div className="space-y-6">
      {/* Header + 10-min Persisted Timer */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-lg border border-slate-800 bg-[#111824] p-5">
        <div>
          <p className="font-mono text-xs text-amber-400">STEP 3 · SELF-REWRITE</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-100">
            Fix Your Major-Error Sentences
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Rewrite each sentence cleanly in American English. You get 2 attempts per sentence before the correction is revealed.
          </p>
        </div>

        <div className="text-left sm:text-right shrink-0">
          <p className="text-xs text-slate-500">Rewrite timer (10 min)</p>
          <p
            className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
              allComplete
                ? 'text-emerald-400'
                : timer.isExpired || timer.isLowTime
                  ? 'text-red-400'
                  : 'text-amber-400'
            }`}
          >
            {allComplete ? 'DONE' : timer.formatted}
          </p>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {/* Sentence Rewrite Cards */}
      <div className="space-y-5">
        {items.map((item, idx) => {
          const sentenceErrors = errorsBySentence.get(item.sentenceIndex) ?? [];
          const isLocked = item.fixed || item.revealed || timer.isExpired;
          const showAttempt2Hint = !item.fixed && !item.revealed && item.attemptsUsed === 1;
          const revealedCorrection = buildRevealedSentence(
            item.originalSentence,
            sentenceErrors
          );

          return (
            <section
              key={item.sentenceIndex}
              className={`rounded-lg border bg-[#111824] p-5 sm:p-6 space-y-4 ${
                item.fixed
                  ? 'border-emerald-500/40'
                  : item.revealed
                    ? 'border-amber-500/40'
                    : 'border-slate-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  Sentence {idx + 1} of {items.length} · Attempt {Math.min(item.attemptsUsed + (isLocked ? 0 : 1), 2)} / 2
                </span>

                {item.fixed ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Fixed
                  </span>
                ) : item.revealed ? (
                  <span className="font-mono text-xs font-semibold text-amber-400">
                    Correction revealed
                  </span>
                ) : showAttempt2Hint ? (
                  <span className="font-mono text-xs font-semibold text-red-400">
                    Try once more with hint
                  </span>
                ) : (
                  <span className="font-mono text-xs text-slate-400">
                    {sentenceErrors.length}{' '}
                    {sentenceErrors.length === 1 ? 'error' : 'errors'} to fix
                  </span>
                )}
              </div>

              {/* Original sentence */}
              <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4">
                <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                  Your original sentence
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-200">
                  {item.originalSentence}
                </p>
              </div>

              {/* Attempt 2 Hint: error type + explanation, STILL NOT the answer */}
              {showAttempt2Hint && (
                <div className="rounded-md border border-amber-500/35 bg-amber-500/10 p-4 space-y-2">
                  <p className="font-mono text-xs font-semibold text-amber-300">
                    Hint for Attempt 2 (fix without seeing the answer):
                  </p>
                  {item.lastNote && (
                    <p className="text-xs text-slate-200">{item.lastNote}</p>
                  )}
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {sentenceErrors.map((err, eIdx) => (
                      <li key={eIdx}>
                        <span className={`font-semibold ${getErrorTypeStyle(err.type).textClass}`}>
                          {getErrorTypeFullLabel(err.type)}:
                        </span>{' '}
                        {err.explanation}
                      </li>
                    ))}
                    {item.lastNewErrors.map((ne, neIdx) => (
                      <li key={`new-${neIdx}`} className="text-red-300">
                        <span className="font-semibold">New error introduced:</span>{' '}
                        {ne.explanation}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* StrictEditor for learner rewrite */}
              <StrictEditor
                ariaLabel={`Rewrite sentence ${idx + 1}`}
                value={item.draft}
                onChange={(val) => onDraftChange(item.sentenceIndex, val)}
                readOnly={isLocked}
                minRows={3}
                placeholder="Write a clean, natural American English version of this sentence..."
              />

              {/* Fixed feedback note */}
              {item.fixed && item.lastNote && (
                <p className="text-xs text-emerald-400">{item.lastNote}</p>
              )}

              {/* Revealed correction (only after 2nd failed attempt or timer expiry) */}
              {item.revealed && (
                <div className="rounded-md border border-emerald-500/35 bg-emerald-950/20 p-4 space-y-2.5">
                  <p className="font-mono text-xs font-semibold text-emerald-400">
                    Correct Version
                  </p>
                  <p className="text-sm leading-relaxed text-slate-100">
                    {revealedCorrection}
                  </p>
                  <ul className="space-y-1 border-t border-emerald-500/20 pt-2.5 text-xs text-slate-300">
                    {sentenceErrors.map((err, eIdx) => (
                      <li key={eIdx}>
                        <span className="font-mono text-red-300 line-through">
                          {err.original}
                        </span>{' '}
                        →{' '}
                        <span className="font-mono text-emerald-300">
                          {err.corrected}
                        </span>{' '}
                        <span className="text-slate-400">({err.explanation})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-[#111824] p-5">
        {allComplete ? (
          <>
            <p className="text-sm text-emerald-400">
              Rewrite step complete. The native-speaker version is now unlocked.
            </p>
            <button
              type="button"
              onClick={onContinueToNative}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
            >
              <span>Reveal Native Version</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
          </>
        ) : (
          <>
            <p className="text-xs text-slate-400">
              {pendingItems.length}{' '}
              {pendingItems.length === 1 ? 'sentence' : 'sentences'} remaining.
              Native version stays locked until all sentences are finished.
            </p>
            <button
              type="button"
              disabled={!canCheck}
              onClick={() => void onCheckRewrites()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-45 whitespace-nowrap"
            >
              <span>{checking ? 'Checking Rewrites...' : 'Check Rewrites'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
