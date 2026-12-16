import React, { useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Volume2, X } from 'lucide-react';
import { seed } from '../../data/seed';
import type { StoryDoc } from '../../data/types';

interface StoryBankViewProps {
  stories: StoryDoc[];
}

export interface MergedStoryBankItem {
  id: string;
  kind: 'story' | 'interview';
  title: string;
  subtitle: string;
  hasFinal: boolean;
  draftCount: number;
  bestText: string;
  wordCount: number;
  facts?: string[];
  star?: { S: string; T: string; A: string; R: string };
}

export function buildMergedStoryBank(stories: StoryDoc[]): MergedStoryBankItem[] {
  const byId = new Map(stories.map((s) => [s.id, s]));
  const items: MergedStoryBankItem[] = [];

  for (const s of seed.stories) {
    const doc = byId.get(s.id);
    const latestDraft =
      doc?.drafts && doc.drafts.length > 0
        ? doc.drafts[doc.drafts.length - 1].text
        : '';
    const bestText =
      doc?.finalText?.trim() ||
      latestDraft.trim() ||
      `Situation: ${s.star.S}\nTask: ${s.star.T}\nAction: ${s.star.A}\nResult: ${s.star.R}`;
    const wc = bestText.trim() ? bestText.trim().split(/\s+/).length : 0;

    items.push({
      id: s.id,
      kind: 'story',
      title: s.title,
      subtitle: `${s.type.toUpperCase()} · STAR Project Story`,
      hasFinal: Boolean(doc?.finalText?.trim()),
      draftCount: doc?.drafts?.length ?? 0,
      bestText,
      wordCount: wc,
      facts: s.facts,
      star: s.star,
    });
  }

  seed.ibexQuestions.forEach((question, idx) => {
    const id = `interview_${idx}`;
    const doc = byId.get(id);
    const latestDraft =
      doc?.drafts && doc.drafts.length > 0
        ? doc.drafts[doc.drafts.length - 1].text
        : '';
    const bestText = doc?.finalText?.trim() || latestDraft.trim() || '';
    const wc = bestText ? bestText.split(/\s+/).length : 0;

    items.push({
      id,
      kind: 'interview',
      title: `Q${idx + 1}. ${question}`,
      subtitle: 'ibex Walk-in Interview Answer',
      hasFinal: Boolean(doc?.finalText?.trim()),
      draftCount: doc?.drafts?.length ?? 0,
      bestText,
      wordCount: wc,
    });
  });

  return items;
}

export function StoryBankView({ stories }: StoryBankViewProps) {
  const [filterKind, setFilterKind] = useState<'all' | 'story' | 'interview'>('all');
  const [readAloudItem, setReadAloudItem] = useState<MergedStoryBankItem | null>(null);

  const items = useMemo(() => buildMergedStoryBank(stories), [stories]);

  const filtered = useMemo(() => {
    if (filterKind === 'all') return items;
    return items.filter((item) => item.kind === filterKind);
  }, [items, filterKind]);

  const polishedStories = items.filter((i) => i.kind === 'story' && i.hasFinal).length;
  const polishedInterviews = items.filter((i) => i.kind === 'interview' && i.hasFinal).length;

  return (
    <div className="space-y-5">
      {/* Framing rule & summary bar */}
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-amber-400">
            Framing Rule for Speaking &amp; Interviews
          </p>
          <p className="text-sm text-slate-200 leading-relaxed max-w-2xl">
            {seed.storyFramingRule}
          </p>
        </div>
        <div className="flex shrink-0 gap-5 font-mono text-xs tabular-nums">
          <div>
            <p className="text-slate-500">STAR Stories</p>
            <p className="text-sm font-semibold text-slate-100">
              {polishedStories} / {seed.stories.length} polished
            </p>
          </div>
          <div>
            <p className="text-slate-500">ibex Answers</p>
            <p className="text-sm font-semibold text-slate-100">
              {polishedInterviews} / {seed.ibexQuestions.length} polished
            </p>
          </div>
        </div>
      </div>

      {/* Category switch */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'all', label: `All (${items.length})` },
            { id: 'story', label: `STAR Stories (${seed.stories.length})` },
            { id: 'interview', label: `ibex Answers (${seed.ibexQuestions.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterKind(tab.id)}
            className={`min-h-[40px] rounded-md px-3.5 text-xs font-medium transition-colors ${
              filterKind === tab.id
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                : 'border border-slate-800 bg-[#111824] text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Cards grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filtered.map((item) => (
          <article
            key={item.id}
            className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-4"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                    {item.subtitle}
                  </p>
                  <h3 className="text-base font-semibold text-slate-100 leading-snug">
                    {item.title}
                  </h3>
                </div>
                {item.hasFinal ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400 shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Polished
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {item.kind === 'story' ? 'STAR outline' : 'Not drafted'}
                  </span>
                )}
              </div>

              {item.bestText ? (
                <div className="rounded-md border border-slate-800/80 bg-[#0A0F19] p-3.5 text-sm leading-relaxed text-slate-200 whitespace-pre-line">
                  {item.bestText}
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-slate-800 bg-[#0A0F19]/60 p-3.5 text-xs text-slate-500">
                  No written answer yet. This question will unlock during your Interview Answer main tasks.
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-800/70 pt-3">
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {item.wordCount > 0
                  ? `${item.wordCount} words · ${item.draftCount} draft${item.draftCount === 1 ? '' : 's'}`
                  : 'Waiting for first draft'}
              </span>

              {item.bestText && (
                <button
                  type="button"
                  onClick={() => setReadAloudItem(item)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-slate-700 bg-[#0A0F19] px-3 text-xs font-medium text-slate-200 hover:border-amber-500/60 hover:text-amber-300 transition-colors"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  Read aloud
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {/* Distraction-free Read-Aloud Modal */}
      {readAloudItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-lg border border-slate-700 bg-[#0E1522] p-6 sm:p-8 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="space-y-1">
                <p className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-amber-400">
                  <BookOpen className="h-3.5 w-3.5" />
                  Read-Aloud Rehearsal
                </p>
                <h2 className="text-lg font-semibold text-slate-100">
                  {readAloudItem.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setReadAloudItem(null)}
                aria-label="Close read-aloud view"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md border border-slate-800 text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="text-lg sm:text-xl leading-relaxed text-slate-100 whitespace-pre-line font-normal tracking-[0.01em]">
              {readAloudItem.bestText}
            </div>

            {readAloudItem.facts && readAloudItem.facts.length > 0 && (
              <div className="rounded-md border border-slate-800 bg-[#090D14] p-4 space-y-2">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                  Anchor facts (do not invent numbers)
                </p>
                <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                  {readAloudItem.facts.map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-800 pt-4 text-xs text-slate-400">
              <span className="font-mono tabular-nums">
                {readAloudItem.wordCount} words · ~
                {Math.max(15, Math.round((readAloudItem.wordCount / 145) * 60))}s spoken pace
              </span>
              <button
                type="button"
                onClick={() => setReadAloudItem(null)}
                className="min-h-[40px] rounded-md bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Done rehearsing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
