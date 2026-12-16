import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { getAllVocabProgress, type RepoScope } from '../data/repo';
import { seed } from '../data/seed';
import type { VocabItem, VocabProgressDoc } from '../data/types';
import {
  DAY_30_OWNED_VOCAB_TARGET,
  getVocabDisplayDetails,
  isPriorityOrCxVocab,
} from '../engine/vocab';

interface ForgeScreenProps {
  scope: RepoScope;
}

type StatusFilter = 'all' | 'owned' | 'practicing' | 'learning' | 'new' | 'priority_cx';

interface MergedVocabEntry {
  item: VocabItem;
  status: VocabProgressDoc['status'];
  progress: VocabProgressDoc | null;
  uniqueCorrectDays: number;
  hasUnpromptedCorrect: boolean;
  meaning: string;
  example: string;
}

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'owned', label: 'Owned' },
  { id: 'practicing', label: 'Practicing' },
  { id: 'learning', label: 'Learning' },
  { id: 'new', label: 'New' },
  { id: 'priority_cx', label: 'Priority & CX' },
];

const STATUS_COLORS: Record<VocabProgressDoc['status'], string> = {
  owned: 'text-emerald-400',
  practicing: 'text-amber-400',
  learning: 'text-sky-400',
  new: 'text-slate-500',
};

const PAGE_SIZE = 60;

export const ForgeScreen: React.FC<ForgeScreenProps> = ({ scope }) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progressMap, setProgressMap] = useState<Record<string, VocabProgressDoc>>({});
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const map = await getAllVocabProgress(scope);
        if (!cancelled) setProgressMap(map);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load Forge library.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [scope]);

  const mergedItems = useMemo<MergedVocabEntry[]>(() => {
    return seed.vocab.map((item) => {
      const prog = progressMap[item.id] ?? null;
      const status: VocabProgressDoc['status'] = prog?.status ?? 'new';
      const uses = prog?.uses ?? [];
      const uniqueCorrectDays = new Set(
        uses.filter((u) => u.correct).map((u) => u.dayKey)
      ).size;
      const hasUnpromptedCorrect = uses.some((u) => !u.prompted && u.correct);
      const { meaning, example } = getVocabDisplayDetails(item);
      return {
        item,
        status,
        progress: prog,
        uniqueCorrectDays,
        hasUnpromptedCorrect,
        meaning,
        example,
      };
    });
  }, [progressMap]);

  const counts = useMemo(() => {
    let owned = 0;
    let practicing = 0;
    let learning = 0;
    let fresh = 0;
    let priorityCx = 0;
    for (const entry of mergedItems) {
      if (entry.status === 'owned') owned += 1;
      else if (entry.status === 'practicing') practicing += 1;
      else if (entry.status === 'learning') learning += 1;
      else fresh += 1;
      if (isPriorityOrCxVocab(entry.item)) priorityCx += 1;
    }
    return {
      all: mergedItems.length,
      owned,
      practicing,
      learning,
      new: fresh,
      priority_cx: priorityCx,
    };
  }, [mergedItems]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mergedItems.filter((entry) => {
      if (filter === 'priority_cx') {
        if (!isPriorityOrCxVocab(entry.item)) return false;
      } else if (filter !== 'all') {
        if (entry.status !== filter) return false;
      }

      if (!q) return true;
      return (
        entry.item.p.toLowerCase().includes(q) ||
        entry.meaning.toLowerCase().includes(q) ||
        entry.item.th.toLowerCase().includes(q) ||
        entry.item.r.toLowerCase().includes(q)
      );
    });
  }, [mergedItems, filter, query]);

  const visibleItems = filteredItems.slice(0, visibleLimit);
  const ownedPct = Math.min(
    100,
    Math.round((counts.owned / DAY_30_OWNED_VOCAB_TARGET) * 100)
  );

  return (
    <div className="space-y-6">
      {/* Header & Day 30 Owned Target */}
      <section className="rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-100">Vocab Forge Library</h1>
            <p className="mt-1 text-xs text-slate-400">
              All {seed.vocab.length} target phrases from your assessment priority list, US Customer Experience bank, and 28-chapter curriculum.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            Owned requires 3 different days + 1 unprompted use
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 border-t border-slate-800 pt-5">
          <div>
            <p className="text-xs text-slate-400">Owned (Day 30 Target)</p>
            <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-400">
              {counts.owned}
              <span className="text-sm font-normal text-slate-500">
                {' '}
                / {DAY_30_OWNED_VOCAB_TARGET}
              </span>
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${ownedPct}%` }}
              />
            </div>
          </div>

          <div>
            <p className="text-xs text-slate-400">Practicing</p>
            <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-400">
              {counts.practicing}
            </p>
            <p className="mt-1 text-xs text-slate-500">2+ days or awaiting unprompted</p>
          </div>

          <div>
            <p className="text-xs text-slate-400">Learning</p>
            <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-sky-400">
              {counts.learning}
            </p>
            <p className="mt-1 text-xs text-slate-500">Introduced in Forge</p>
          </div>

          <div>
            <p className="text-xs text-slate-400">Unseen / New</p>
            <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-300">
              {counts.new}
            </p>
            <p className="mt-1 text-xs text-slate-500">Queued for future days</p>
          </div>
        </div>
      </section>

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
        >
          {loadError}
        </div>
      )}

      {/* Filter Bar + Search */}
      <section className="rounded-lg border border-slate-800 bg-[#111824] p-5 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="group"
            aria-label="Filter vocabulary by status"
            className="flex flex-wrap gap-1.5"
          >
            {STATUS_FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  className={`min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-slate-800 bg-[#0A0F19] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {f.label}{' '}
                  <span className="font-mono tabular-nums opacity-75">
                    ({counts[f.id]})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              placeholder="Search phrase, meaning, theme..."
              aria-label="Search vocabulary"
              className="w-full min-h-[40px] rounded-md border border-slate-800 bg-[#0A0F19] pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500/60 focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <div className="h-64 rounded-md bg-slate-800/40 animate-pulse" />
        ) : visibleItems.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            No vocabulary items match this filter.
          </p>
        ) : (
          <div className="divide-y divide-slate-800 border-t border-slate-800">
            {visibleItems.map((entry) => {
              const isExpanded = expandedId === entry.item.id;
              return (
                <div key={entry.item.id} className="py-3">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpandedId(isExpanded ? null : entry.item.id)
                    }
                    className="w-full text-left flex items-start justify-between gap-4 py-1 hover:text-slate-50"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-sm font-semibold text-slate-100">
                          {entry.item.p}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {entry.item.r}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {entry.item.ch > 0
                            ? `Ch. ${entry.item.ch}`
                            : entry.item.priority
                              ? 'Priority'
                              : 'CX'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 truncate">
                        {entry.meaning}
                      </p>
                    </div>

                    <div className="flex items-center gap-4 shrink-0 pt-0.5">
                      <div className="text-right font-mono text-xs tabular-nums">
                        <p className={`font-semibold capitalize ${STATUS_COLORS[entry.status]}`}>
                          {entry.status}
                        </p>
                        {entry.status !== 'new' && (
                          <p className="text-[11px] text-slate-500">
                            {entry.uniqueCorrectDays}/3d
                            {entry.hasUnpromptedCorrect ? ' · auto ✓' : ''}
                          </p>
                        )}
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-slate-500" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="mt-3 rounded-md border border-slate-800 bg-[#0A0F19] p-4 text-xs space-y-2.5">
                      <p className="text-slate-200">
                        <span className="text-slate-500">Meaning: </span>
                        {entry.meaning}
                      </p>
                      <p className="text-slate-300">
                        <span className="text-slate-500">Example: </span>
                        &ldquo;{entry.example}&rdquo;
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Theme: {entry.item.th}
                        {entry.progress?.introducedDayKey
                          ? ` · Introduced: ${entry.progress.introducedDayKey}`
                          : ''}
                      </p>

                      {entry.progress && entry.progress.uses.length > 0 && (
                        <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
                          <p className="font-mono text-[11px] text-slate-400">
                            YOUR RECORDED USES ({entry.progress.uses.length})
                          </p>
                          <ul className="space-y-1.5">
                            {entry.progress.uses.slice(-5).map((u, idx) => (
                              <li
                                key={idx}
                                className="flex items-start justify-between gap-3 text-slate-300"
                              >
                                <span className="min-w-0">
                                  &ldquo;{u.sentence}&rdquo;
                                </span>
                                <span className="shrink-0 font-mono text-[11px] flex items-center gap-1.5 text-slate-500">
                                  <span>{u.dayKey}</span>
                                  <span>·</span>
                                  <span
                                    className={
                                      !u.prompted ? 'text-emerald-400' : 'text-slate-400'
                                    }
                                  >
                                    {u.prompted ? 'forge' : 'unprompted'}
                                  </span>
                                  {u.correct && (
                                    <Check className="h-3 w-3 text-emerald-400" />
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {filteredItems.length > visibleLimit && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
              className="min-h-[42px] rounded-md border border-slate-700 bg-[#0A0F19] px-5 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/60 hover:text-amber-300"
            >
              Show more ({filteredItems.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
