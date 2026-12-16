import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { buildMergedStoryBank } from '../components/dashboard/StoryBankView';
import { StrictEditor } from '../components/StrictEditor';
import {
  attachBlockSession,
  getDeterministicSubmissionId,
  getStories,
  getSubmission,
  saveSubmission,
  updateSubmission,
  type RepoScope,
} from '../data/repo';
import { seed } from '../data/seed';
import type { IbexFinalPrepCard, ProgramDayDoc } from '../data/types';

interface IbexFinalPrepScreenProps {
  scope: RepoScope;
  dayDoc: ProgramDayDoc;
  todayKey: string;
  onDayDocUpdated: (nextDoc: ProgramDayDoc) => void;
  onBack: () => void;
  onCompleteMainBlock: (resultRef: string | null) => Promise<void>;
  completingBlock: boolean;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function IbexFinalPrepScreen({
  scope,
  dayDoc,
  todayKey,
  onDayDocUpdated,
  onBack,
  onCompleteMainBlock,
  completingBlock,
}: IbexFinalPrepScreenProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submissionId, setSubmissionId] = useState<string | null>(
    dayDoc.blocks.main?.resultRef ?? null
  );
  const [cards, setCards] = useState<IbexFinalPrepCard[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [writingFromMemory, setWritingFromMemory] = useState(false);
  const [savingCard, setSavingCard] = useState(false);

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoading(true);
      setError(null);
      try {
        const lookupRef =
          dayDoc.blocks.main?.resultRef ??
          getDeterministicSubmissionId(
            dayDoc.attempt,
            dayDoc.programDay,
            todayKey,
            'ibex_final_prep'
          );
        const sub = await getSubmission(scope, lookupRef);
        if (active && sub?.ibexPrepState?.cards?.length) {
          setSubmissionId(lookupRef);
          setCards(sub.ibexPrepState.cards);
          const firstIncomplete = sub.ibexPrepState.cards.findIndex((c) => !c.done);
          setActiveIndex(firstIncomplete === -1 ? 0 : firstIncomplete);
          setLoading(false);
          return;
        }

        const stories = await getStories(scope);
        if (!active) return;

        const merged = buildMergedStoryBank(stories);
        const initialCards: IbexFinalPrepCard[] = merged.map((item) => ({
          cardId: item.id,
          kind: item.kind,
          title: item.title,
          subtitle: item.subtitle,
          referenceText:
            item.bestText ||
            'No draft written yet — summarize your core 1-sentence answer from memory using PREP (Point, Reason, Example, Point).',
          keyPoint: '',
          done: false,
        }));

        const now = Date.now();
        const subId = await saveSubmission(scope, {
          kind: 'ibex_final_prep',
          programDay: dayDoc.programDay,
          attempt: dayDoc.attempt,
          dayKey: todayKey,
          prompt: { title: 'ibex Walk-in Final Prep' },
          text: '',
          startedAt: now,
          submittedAt: null,
          timeLimitSec: 30 * 60,
          wordCount: 0,
          wpm: 0,
          diagnosis: null,
          rewrite: null,
          nativeVersion: null,
          score: null,
          ibexPrepState: { cards: initialCards },
        });

        const updatedDay = await attachBlockSession(
          scope,
          dayDoc,
          'main',
          subId,
          now,
          todayKey
        );
        if (!active) return;
        onDayDocUpdated(updatedDay);
        setSubmissionId(subId);
        setCards(initialCards);
        setActiveIndex(0);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load ibex Final Prep.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, dayDoc.blocks.main?.resultRef]);

  const completedCount = cards.filter((c) => c.done).length;
  const allDone = cards.length > 0 && completedCount === cards.length;
  const currentCard = cards[activeIndex] ?? null;

  const handleDraftChange = (val: string) => {
    setWritingFromMemory(true);
    setCards((prev) =>
      prev.map((c, idx) => (idx === activeIndex ? { ...c, keyPoint: val } : c))
    );
  };

  const handleSaveCard = async () => {
    if (!currentCard || !submissionId) return;
    const trimmed = currentCard.keyPoint.trim();
    if (countWords(trimmed) < 5) {
      setError('Write at least one full sentence (5+ words) capturing your key point.');
      return;
    }

    setError(null);
    setSavingCard(true);
    try {
      const nextCards = cards.map((c, idx) =>
        idx === activeIndex ? { ...c, keyPoint: trimmed, done: true } : c
      );
      const totalWords = nextCards.reduce((sum, c) => sum + countWords(c.keyPoint), 0);
      await updateSubmission(scope, submissionId, {
        ibexPrepState: { cards: nextCards },
        wordCount: totalWords,
        text: nextCards.map((c) => `${c.title}: ${c.keyPoint}`).join('\n'),
      });
      setCards(nextCards);
      setWritingFromMemory(false);

      const nextIncomplete = nextCards.findIndex((c, idx) => idx > activeIndex && !c.done);
      if (nextIncomplete !== -1) {
        setActiveIndex(nextIncomplete);
      } else {
        const anyIncomplete = nextCards.findIndex((c) => !c.done);
        if (anyIncomplete !== -1) {
          setActiveIndex(anyIncomplete);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save card.');
    } finally {
      setSavingCard(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-8 text-center">
        <p className="font-mono text-xs text-slate-400">
          Loading your STAR stories &amp; ibex interview cards...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#111824] px-3 text-xs font-medium text-slate-300 hover:text-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <div>
            <h1 className="text-lg font-semibold text-slate-100">
              ibex Walk-in Final Prep
            </h1>
            <p className="font-mono text-xs text-slate-400">
              Read each story/answer aloud · Hide text · Write 1-sentence key point from memory (0 AI calls)
            </p>
          </div>
        </div>

        <div className="font-mono text-xs tabular-nums">
          <span className={allDone ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
            {completedCount} / {cards.length} cards done
          </span>
        </div>
      </div>

      {/* Framing rule */}
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-4">
        <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400 mb-1">
          Interview Framing Rule
        </p>
        <p className="text-xs text-slate-200 leading-relaxed">{seed.storyFramingRule}</p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 p-3.5 text-xs text-red-200"
        >
          {error}
        </div>
      )}

      {/* Card selector strip */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-4 space-y-2 max-h-[540px] overflow-y-auto pr-1">
          {cards.map((card, idx) => (
            <button
              key={card.cardId}
              type="button"
              onClick={() => {
                setActiveIndex(idx);
                setWritingFromMemory(false);
                setError(null);
              }}
              className={`w-full text-left rounded-md border p-3 transition-colors flex items-start justify-between gap-2 ${
                idx === activeIndex
                  ? 'border-amber-500/60 bg-amber-500/10'
                  : card.done
                    ? 'border-emerald-500/25 bg-[#111824] hover:border-slate-700'
                    : 'border-slate-800 bg-[#111824] hover:border-slate-700'
              }`}
            >
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase text-slate-500">
                  {idx + 1}. {card.kind === 'story' ? 'STAR Story' : 'Interview Q'}
                </p>
                <p className="text-xs font-medium text-slate-200 line-clamp-2 mt-0.5">
                  {card.title}
                </p>
              </div>
              {card.done && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
              )}
            </button>
          ))}
        </aside>

        {/* Active Card Rehearsal & Memory Recall Panel */}
        <section className="lg:col-span-8 space-y-5">
          {currentCard && (
            <div className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
                <div className="space-y-1">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
                    Card {activeIndex + 1} of {cards.length} · {currentCard.subtitle}
                  </p>
                  <h2 className="text-lg font-semibold text-slate-100">
                    {currentCard.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setWritingFromMemory((v) => !v)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#0A0F19] px-3.5 text-xs font-medium text-slate-200 hover:border-amber-500/60 hover:text-amber-300"
                >
                  {writingFromMemory ? (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      Show text again
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      Hide &amp; write from memory
                    </>
                  )}
                </button>
              </div>

              {!writingFromMemory ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">
                    Step 1: Read your best version out loud once clearly, then click{' '}
                    <span className="text-amber-300 font-medium">
                      Hide &amp; write from memory
                    </span>
                    .
                  </p>
                  <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-5 text-base leading-relaxed text-slate-100 whitespace-pre-line">
                    {currentCard.referenceText}
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-slate-700 bg-[#0A0F19]/60 p-4 text-xs text-slate-400">
                  Reference hidden. Write your 1-sentence anchor key point from memory below.
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <label className="block text-xs font-medium text-slate-200">
                  Step 2: 1-Sentence Key Point (from memory, no paste)
                </label>
                <StrictEditor
                  value={currentCard.keyPoint}
                  onChange={handleDraftChange}
                  onFocus={() => setWritingFromMemory(true)}
                  placeholder="Write one sharp, confident sentence you want the interviewer to remember..."
                  minRows={3}
                  showWordCount
                />

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="font-mono text-xs text-slate-500">
                    {currentCard.done ? 'Saved — you can edit anytime.' : 'Not saved yet'}
                  </span>
                  <button
                    type="button"
                    disabled={savingCard}
                    onClick={() => void handleSaveCard()}
                    className="min-h-[44px] rounded-md bg-amber-500 px-5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {savingCard
                      ? 'Saving...'
                      : currentCard.done
                        ? 'Update Key Point'
                        : 'Save Key Point & Next'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Complete Block Banner when all cards done */}
          <div className="rounded-lg border border-slate-800 bg-[#111824] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-100">
                {allDone
                  ? 'All interview & STAR cards locked in!'
                  : `${cards.length - completedCount} card${cards.length - completedCount === 1 ? '' : 's'} remaining`}
              </p>
              <p className="text-xs text-slate-400">
                Complete every card to finish today&apos;s ibex Final Prep block.
              </p>
            </div>
            <button
              type="button"
              disabled={!allDone || completingBlock}
              onClick={() => void onCompleteMainBlock(submissionId)}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-md bg-emerald-500 px-5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" />
              {completingBlock ? 'Completing...' : 'Complete ibex Final Prep'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
