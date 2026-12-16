import React, { useMemo } from 'react';
import { Check } from 'lucide-react';
import type { DiagnosisResult } from '../../data/types';
import { computeWordDiff } from '../../utils/textDiff';

interface NativeComparisonViewProps {
  originalText: string;
  diagnosis: DiagnosisResult;
  savingLogs: boolean;
  savedErrorsCount: number;
  detectedVocabPhrases: string[];
  savedStoryLabel: string | null;
  completingBlock: boolean;
  onFinishMainBlock: () => Promise<void>;
}

export const NativeComparisonView: React.FC<NativeComparisonViewProps> = ({
  originalText,
  diagnosis,
  savingLogs,
  savedErrorsCount,
  detectedVocabPhrases,
  savedStoryLabel,
  completingBlock,
  onFinishMainBlock,
}) => {
  const { originalTokens, nativeTokens } = useMemo(
    () => computeWordDiff(originalText, diagnosis.nativeVersion),
    [originalText, diagnosis.nativeVersion]
  );

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-5">
        <p className="font-mono text-xs text-emerald-400">STEP 4 · NATIVE COMPARISON</p>
        <h2 className="mt-1 text-lg font-semibold text-slate-100">
          Your Draft vs. Native American English Version
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Study the highlighted shifts — articles, prepositions, phrasing, and cadence. Same ideas, direct English.
        </p>
      </div>

      {/* Side-by-side on laptop (lg:grid-cols-2), stacked on phone */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-stretch">
        <section className="rounded-lg border border-slate-800 bg-[#111824] p-6">
          <div className="flex items-baseline justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-slate-200">Your Original</h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {diagnosis.wordCount} words
            </span>
          </div>
          <div className="mt-4 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-300">
            {originalTokens.map((tok, idx) =>
              tok.kind === 'changed' ? (
                <span
                  key={idx}
                  className="rounded-xs bg-red-500/18 px-0.5 text-red-200"
                >
                  {tok.text}
                </span>
              ) : (
                <React.Fragment key={idx}>{tok.text}</React.Fragment>
              )
            )}
          </div>
        </section>

        <section className="rounded-lg border border-emerald-500/35 bg-[#111824] p-6">
          <div className="flex items-baseline justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-emerald-400">
              Native Version
            </h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {diagnosis.nativeVersion.trim()
                ? diagnosis.nativeVersion.trim().split(/\s+/).length
                : 0}{' '}
              words
            </span>
          </div>
          <div className="mt-4 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-100">
            {nativeTokens.map((tok, idx) =>
              tok.kind === 'changed' ? (
                <span
                  key={idx}
                  className="rounded-xs bg-emerald-500/18 px-0.5 text-emerald-200"
                >
                  {tok.text}
                </span>
              ) : (
                <React.Fragment key={idx}>{tok.text}</React.Fragment>
              )
            )}
          </div>
        </section>
      </div>

      {/* Step 5 Persistence Summary */}
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-medium text-slate-200">
              {savingLogs ? 'Saving results to training log...' : 'Saved to training log'}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
              <span className="font-mono tabular-nums text-slate-300">
                {savedErrorsCount} errors logged (writing)
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {detectedVocabPhrases.length > 0
                  ? `Vocab used naturally: ${detectedVocabPhrases.slice(0, 5).join(', ')}`
                  : 'Daily metrics updated'}
              </span>
              {savedStoryLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400">{savedStoryLabel}</span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={savingLogs || completingBlock}
            onClick={() => void onFinishMainBlock()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>
              {completingBlock ? 'Completing...' : 'Complete Main Task'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
