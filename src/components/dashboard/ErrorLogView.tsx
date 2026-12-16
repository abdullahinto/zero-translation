import React, { useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { seed } from '../../data/seed';
import type { ErrorLogDoc, ErrorTypeId } from '../../data/types';

interface ErrorLogViewProps {
  errors: ErrorLogDoc[];
}

const ERROR_LABEL_MAP = new Map<string, { label: string; l1Transfer: boolean }>(
  seed.errorTypes.map((t) => [t.id, { label: t.label, l1Transfer: t.l1Transfer }])
);

export function ErrorLogView({ errors }: ErrorLogViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');

  const distinctDates = useMemo(() => {
    const set = new Set<string>();
    for (const e of errors) {
      if (e.dayKey) set.add(e.dayKey);
    }
    return Array.from(set).sort().reverse();
  }, [errors]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...errors]
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .filter((err) => {
        if (typeFilter !== 'all' && err.type !== typeFilter) return false;
        if (sourceFilter !== 'all' && err.source !== sourceFilter) return false;
        if (statusFilter !== 'all' && err.status !== statusFilter) return false;
        if (dateFilter !== 'all' && err.dayKey !== dateFilter) return false;
        if (!q) return true;
        const typeLabel = ERROR_LABEL_MAP.get(err.type)?.label ?? err.type;
        return (
          err.original.toLowerCase().includes(q) ||
          err.corrected.toLowerCase().includes(q) ||
          err.explanation.toLowerCase().includes(q) ||
          (err.sentence ?? '').toLowerCase().includes(q) ||
          typeLabel.toLowerCase().includes(q)
        );
      });
  }, [errors, searchQuery, typeFilter, sourceFilter, statusFilter, dateFilter]);

  return (
    <div className="space-y-5">
      {/* Filter bar */}
      <div className="rounded-lg border border-slate-800 bg-[#111824] p-4 space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search original text, correction, or explanation..."
            className="w-full min-h-[44px] rounded-md border border-slate-800 bg-[#0A0F19] pl-10 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Type
            </span>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-md border border-slate-800 bg-[#0A0F19] px-2.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="all">All types ({errors.length})</option>
              {seed.errorTypes.map((et) => (
                <option key={et.id} value={et.id}>
                  {et.label}
                  {et.l1Transfer ? ' (L1)' : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Source
            </span>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-md border border-slate-800 bg-[#0A0F19] px-2.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="all">All sources</option>
              <option value="writing">Writing</option>
              <option value="speaking">Speaking</option>
              <option value="gym">Error Gym</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Status
            </span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-md border border-slate-800 bg-[#0A0F19] px-2.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="practicing">Practicing</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Date
            </span>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-md border border-slate-800 bg-[#0A0F19] px-2.5 font-mono text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="all">All dates</option>
              {distinctDates.map((dk) => (
                <option key={dk} value={dk}>
                  {dk}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
          <span className="font-mono tabular-nums">
            Showing {filtered.length} of {errors.length} logged errors
          </span>
          {(searchQuery ||
            typeFilter !== 'all' ||
            sourceFilter !== 'all' ||
            statusFilter !== 'all' ||
            dateFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setTypeFilter('all');
                setSourceFilter('all');
                setStatusFilter('all');
                setDateFilter('all');
              }}
              className="text-amber-400 hover:text-amber-300 font-medium"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Table / Rows */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#111824] p-8 text-center">
          <p className="text-sm text-slate-400">
            {errors.length === 0
              ? 'No errors logged yet. Complete a Flow Mode, Main Task, or Speaking Import block to populate your master error log.'
              : 'No errors match your active filters.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-800 bg-[#111824]">
          {/* Desktop table header */}
          <div className="hidden lg:grid lg:grid-cols-12 gap-4 border-b border-slate-800 bg-[#0A0F19] px-4 py-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            <div className="col-span-2">Type &amp; Source</div>
            <div className="col-span-5">Original → Corrected</div>
            <div className="col-span-3">Explanation</div>
            <div className="col-span-2 text-right">Status &amp; Date</div>
          </div>

          <div className="divide-y divide-slate-800/80">
            {filtered.map((err, idx) => {
              const typeMeta = ERROR_LABEL_MAP.get(err.type as ErrorTypeId);
              const statusColor =
                err.status === 'resolved'
                  ? 'text-emerald-400'
                  : err.status === 'practicing'
                    ? 'text-amber-400'
                    : 'text-red-400';

              return (
                <div
                  key={err.id ?? `${err.createdAt}_${idx}`}
                  className="grid grid-cols-1 gap-3 px-4 py-3.5 lg:grid-cols-12 lg:items-start lg:gap-4 hover:bg-slate-900/40 transition-colors"
                >
                  {/* Type & Source */}
                  <div className="lg:col-span-2 space-y-1">
                    <p className="text-xs font-semibold text-slate-100">
                      {typeMeta?.label ?? err.type}
                      {typeMeta?.l1Transfer && (
                        <span className="ml-1.5 font-mono text-[10px] text-amber-400">
                          L1
                        </span>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {err.source}
                      {err.flow ? ' · flow' : ''} · D{err.programDay}
                    </p>
                  </div>

                  {/* Original -> Corrected */}
                  <div className="lg:col-span-5 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-1.5 text-sm leading-relaxed">
                      <span className="text-red-300 line-through decoration-red-400/70">
                        {err.original}
                      </span>
                      <ArrowRight className="inline h-3.5 w-3.5 shrink-0 text-slate-500 self-center" />
                      <span className="font-medium text-emerald-300">{err.corrected}</span>
                    </div>
                    {err.sentence && err.sentence !== err.original && (
                      <p className="text-xs text-slate-400 leading-relaxed">
                        &ldquo;{err.sentence}&rdquo;
                      </p>
                    )}
                  </div>

                  {/* Explanation */}
                  <div className="lg:col-span-3">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {err.explanation}
                    </p>
                  </div>

                  {/* Status & Date */}
                  <div className="lg:col-span-2 flex items-center justify-between lg:flex-col lg:items-end lg:gap-1">
                    <span className={`font-mono text-xs font-medium capitalize ${statusColor}`}>
                      {err.status}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {err.dayKey ?? '—'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
