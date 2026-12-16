import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { DiagnosisResult } from '../../data/types';
import {
  buildAnnotatedSegments,
  getErrorTypeFullLabel,
  getErrorTypeStyle,
} from '../../utils/textDiff';

interface DiagnosisViewProps {
  text: string;
  wpm: number;
  diagnosis: DiagnosisResult;
  majorSentenceCount: number;
  onProceedToRewrite: () => void;
}

export const DiagnosisView: React.FC<DiagnosisViewProps> = ({
  text,
  wpm,
  diagnosis,
  majorSentenceCount,
  onProceedToRewrite,
}) => {
  const { segments, matchedErrorIndices } = useMemo(
    () => buildAnnotatedSegments(text, diagnosis.errors, diagnosis.sentences),
    [text, diagnosis.errors, diagnosis.sentences]
  );

  const unmatchedErrors = useMemo(
    () =>
      diagnosis.errors
        .map((error, index) => ({ error, index }))
        .filter(({ index }) => !matchedErrorIndices.has(index)),
    [diagnosis.errors, matchedErrorIndices]
  );

  const firstMatchedIdx = useMemo(() => {
    const first = Array.from(matchedErrorIndices)[0];
    return first !== undefined ? first : diagnosis.errors.length > 0 ? 0 : null;
  }, [matchedErrorIndices, diagnosis.errors.length]);

  const [selectedErrorIdx, setSelectedErrorIdx] = useState<number | null>(
    firstMatchedIdx
  );

  const selectedError =
    selectedErrorIdx !== null ? diagnosis.errors[selectedErrorIdx] ?? null : null;

  const uniqueErrorTypesPresent = useMemo(() => {
    const set = new Set<string>();
    diagnosis.errors.forEach((e) => set.add(e.type));
    return Array.from(set);
  }, [diagnosis.errors]);

  return (
    <div className="space-y-6">
      {/* Top Numbers Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 rounded-lg border border-slate-800 bg-[#111824] p-5">
        <div>
          <p className="text-xs text-slate-400">Score</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-400">
            {diagnosis.score}
            <span className="text-sm font-normal text-slate-500"> / 100</span>
          </p>
        </div>

        <div>
          <p className="text-xs text-slate-400">Errors / 100 words</p>
          <p
            className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
              diagnosis.errorsPer100Words <= 3.5
                ? 'text-emerald-400'
                : diagnosis.errorsPer100Words >= 7
                  ? 'text-red-400'
                  : 'text-slate-100'
            }`}
          >
            {diagnosis.errorsPer100Words.toFixed(1)}
          </p>
        </div>

        <div>
          <p className="text-xs text-slate-400">CEFR · Errors</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-100">
            {diagnosis.cefrEstimate}
            <span className="ml-2 text-sm font-normal text-slate-400">
              · {diagnosis.errors.length} total
            </span>
          </p>
        </div>

        <div>
          <p className="text-xs text-slate-400">Volume · Pace</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-100">
            {diagnosis.wordCount}w
            <span className="ml-2 text-sm font-normal text-slate-400">
              · {wpm} wpm
            </span>
          </p>
        </div>
      </div>

      {/* Main 2-column split: Annotated text left, Inspector + Checks right */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <section className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#111824] p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Diagnosed Draft
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Tap any underline to see the error type and explanation. Corrections stay hidden until you rewrite.
              </p>
            </div>
          </div>

          {/* Annotated Text */}
          <div className="mt-5 whitespace-pre-wrap text-[15px] leading-8 text-slate-200">
            {segments.map((seg, idx) => {
              if (!seg.error || seg.errorIndex === undefined) {
                return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
              }
              const style = getErrorTypeStyle(seg.error.type);
              const isSelected = selectedErrorIdx === seg.errorIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedErrorIdx(seg.errorIndex!)}
                  className={`inline rounded-sm px-0.5 text-left underline decoration-2 underline-offset-4 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${style.underlineClass} ${
                    isSelected ? `${style.bgActiveClass} text-white` : 'hover:bg-slate-800/80'
                  }`}
                >
                  {seg.text}
                </button>
              );
            })}
          </div>

          {/* C3 Fallback List for Unmatched Errors (keeps corrections hidden until rewrite) */}
          {unmatchedErrors.length > 0 && (
            <div className="mt-5 rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  Additional Flagged Errors ({unmatchedErrors.length} not matched inline)
                </p>
                <span className="text-[11px] text-slate-500">
                  Tap any item to inspect
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {unmatchedErrors.map(({ error, index }) => {
                  const style = getErrorTypeStyle(error.type);
                  const isSelected = selectedErrorIdx === index;
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => setSelectedErrorIdx(index)}
                      className={`inline-flex max-w-full items-center gap-2 rounded border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        isSelected
                          ? `${style.borderClass} ${style.bgActiveClass} text-white`
                          : 'border-slate-800 bg-[#111824] text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className={`font-semibold shrink-0 ${style.textClass}`}>
                        {style.label}
                      </span>
                      <span className="truncate font-mono text-[11px] text-slate-300">
                        &ldquo;{error.original || 'Span'}&rdquo;
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Color Key for Error Types present */}
          {uniqueErrorTypesPresent.length > 0 && (
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800 pt-4 text-xs">
              {uniqueErrorTypesPresent.map((t) => {
                const st = getErrorTypeStyle(t);
                return (
                  <span
                    key={t}
                    className={`underline decoration-2 underline-offset-4 text-slate-300 ${st.underlineClass}`}
                  >
                    {st.label}
                  </span>
                );
              })}
            </div>
          )}

          {/* Selected Underline Inspector (NO correction shown!) */}
          <div className="mt-5 border-t border-slate-800 pt-5">
            {selectedError ? (
              <div
                className={`rounded-md border bg-[#0A0F19] p-4 ${
                  getErrorTypeStyle(selectedError.type).borderClass
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-semibold ${getErrorTypeStyle(selectedError.type).textClass}`}
                  >
                    {getErrorTypeFullLabel(selectedError.type)}
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                    <span
                      className={
                        selectedError.severity === 'major'
                          ? 'text-red-400'
                          : 'text-slate-400'
                      }
                    >
                      {selectedError.severity}
                    </span>
                    {selectedError.l1Transfer && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-400">Urdu L1 transfer</span>
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-2 font-mono text-xs text-slate-300">
                  &ldquo;{selectedError.original}&rdquo;
                </p>
                <p className="mt-2 text-sm leading-relaxed text-slate-200">
                  {selectedError.explanation}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Fix this yourself in the Rewrite step before seeing the correction.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                {diagnosis.errors.length === 0
                  ? 'No grammar or phrasing errors flagged in this submission.'
                  : 'Select an underlined phrase above to inspect the error explanation.'}
              </p>
            )}
          </div>
        </section>

        {/* Right: Framework check, Tone check, Strengths, Upgrades */}
        <aside className="lg:col-span-5 space-y-5">
          {/* Framework Check */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Framework Check — {diagnosis.frameworkCheck.framework}
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-slate-400">Present</p>
                <p className="mt-1 text-emerald-400 leading-relaxed">
                  {diagnosis.frameworkCheck.present.length > 0
                    ? diagnosis.frameworkCheck.present.join(' · ')
                    : 'None'}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Missing</p>
                <p className="mt-1 text-red-400 leading-relaxed">
                  {diagnosis.frameworkCheck.missing.length > 0
                    ? diagnosis.frameworkCheck.missing.join(' · ')
                    : 'None'}
                </p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              {diagnosis.frameworkCheck.note}
            </p>
          </div>

          {/* Tone Check */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">Tone Check</h3>
              <span
                className={`inline-flex items-center gap-1 font-mono text-xs ${
                  diagnosis.toneCheck.fits ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {diagnosis.toneCheck.fits ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {diagnosis.toneCheck.fits ? 'Fits audience' : 'Off-tone'}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              {diagnosis.toneCheck.note}
            </p>
          </div>

          {/* Evidence-Backed Strengths (max 2) */}
          {diagnosis.strengths.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-slate-100">
                Strengths (evidence-backed)
              </h3>
              <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
                {diagnosis.strengths.slice(0, 2).map((s, idx) => (
                  <li key={idx} className="border-t border-slate-800/70 pt-2 first:border-0 first:pt-0">
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Upgrades (max 3) */}
          {diagnosis.upgrades.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-slate-100">
                Phrase Upgrades
              </h3>
              <ul className="space-y-2.5 text-xs">
                {diagnosis.upgrades.slice(0, 3).map((u, idx) => (
                  <li
                    key={idx}
                    className="border-t border-slate-800/70 pt-2.5 first:border-0 first:pt-0"
                  >
                    <p className="text-slate-400 line-through">{u.plain}</p>
                    <p className="mt-0.5 font-medium text-emerald-400">{u.better}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {/* Action Footer */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-lg border border-slate-800 bg-[#111824] p-5">
        <p className="text-sm text-slate-300">
          {majorSentenceCount > 0
            ? `Next step: Rewrite ${majorSentenceCount} ${
                majorSentenceCount === 1 ? 'sentence' : 'sentences'
              } containing major errors yourself (10-minute timer) to unlock the native version.`
            : 'No sentences with major errors to rewrite. You can proceed straight to the native version.'}
        </p>

        <button
          type="button"
          onClick={onProceedToRewrite}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0"
        >
          <span>
            {majorSentenceCount > 0 ? 'Start Rewrite (10:00)' : 'Reveal Native Version'}
          </span>
          <ArrowRight className="h-4 w-4 shrink-0" />
        </button>
      </div>
    </div>
  );
};
