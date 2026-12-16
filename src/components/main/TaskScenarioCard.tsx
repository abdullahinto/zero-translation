import React from 'react';
import type { TaskPromptScenario } from '../../data/types';

interface TaskScenarioCardProps {
  scenario: TaskPromptScenario;
  compact?: boolean;
}

export const TaskScenarioCard: React.FC<TaskScenarioCardProps> = ({
  scenario,
  compact = false,
}) => {
  return (
    <div className="space-y-4">
      <div>
        <h2 className={`${compact ? 'text-base' : 'text-lg sm:text-xl'} font-semibold text-slate-100`}>
          {scenario.title}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
          {scenario.instructions}
        </p>
      </div>

      {/* story_star reference */}
      {scenario.kind === 'story_star' && (
        <div className="space-y-4">
          {scenario.framingRule && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              <span className="font-semibold text-amber-300">Framing rule: </span>
              {scenario.framingRule}
            </div>
          )}

          {scenario.storyStar && (
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-2.5 text-xs">
              <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                STAR Skeleton
              </p>
              <dl className="space-y-2">
                {(['S', 'T', 'A', 'R'] as const).map((letter) => (
                  <div key={letter} className="grid grid-cols-[24px_1fr] gap-2">
                    <dt className="font-mono font-semibold text-amber-400">{letter}</dt>
                    <dd className="text-slate-300 leading-relaxed">
                      {scenario.storyStar?.[letter]}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {scenario.storyFacts && scenario.storyFacts.length > 0 && !compact && (
            <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                Project Facts (reference only — write in your own words)
              </p>
              <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-300 list-disc pl-4">
                {scenario.storyFacts.map((fact, idx) => (
                  <li key={idx}>{fact}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* email scenario */}
      {scenario.kind === 'email' && (
        <dl className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-2.5 text-xs">
          {scenario.recipientName && (
            <div className="grid grid-cols-[96px_1fr] gap-2">
              <dt className="text-slate-400">Recipient</dt>
              <dd className="text-slate-100 font-medium">{scenario.recipientName}</dd>
            </div>
          )}
          {scenario.relationship && (
            <div className="grid grid-cols-[96px_1fr] gap-2">
              <dt className="text-slate-400">Relationship</dt>
              <dd className="text-slate-200">{scenario.relationship}</dd>
            </div>
          )}
          {scenario.situation && (
            <div className="grid grid-cols-[96px_1fr] gap-2">
              <dt className="text-slate-400">Situation</dt>
              <dd className="text-slate-300 leading-relaxed">{scenario.situation}</dd>
            </div>
          )}
          {scenario.goal && (
            <div className="grid grid-cols-[96px_1fr] gap-2">
              <dt className="text-slate-400">Goal</dt>
              <dd className="text-amber-300 leading-relaxed">{scenario.goal}</dd>
            </div>
          )}
        </dl>
      )}

      {/* cx_email incoming US customer email */}
      {scenario.kind === 'cx_email' && (
        <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div className="text-slate-300">
              <span className="text-slate-500">From: </span>
              <span className="font-medium text-slate-100">
                {scenario.customerName ?? 'US Customer'}
              </span>
              {scenario.issueCategory && (
                <>
                  <span aria-hidden="true" className="mx-2 text-slate-700">·</span>
                  <span className="text-slate-400">{scenario.issueCategory}</span>
                </>
              )}
            </div>
            {scenario.customerTone && (
              <span
                className={`font-mono uppercase text-[11px] ${
                  scenario.customerTone === 'angry'
                    ? 'text-red-400'
                    : scenario.customerTone === 'confused'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              >
                Tone: {scenario.customerTone}
              </span>
            )}
          </div>
          {scenario.customerSubject && (
            <p className="font-medium text-slate-200">
              Subject: {scenario.customerSubject}
            </p>
          )}
          {scenario.customerEmail && (
            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-300">
              {scenario.customerEmail}
            </p>
          )}
        </div>
      )}

      {/* tone_lab base message */}
      {scenario.kind === 'tone_lab' && (
        <div className="space-y-3">
          <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Plain Base Message
            </p>
            <p className="mt-2 text-sm leading-relaxed text-slate-100">
              {scenario.baseMessage}
            </p>
          </div>
          {!compact && scenario.toneVersions && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              {scenario.toneVersions.map((v) => (
                <div
                  key={v.id}
                  className="rounded-md border border-slate-800 bg-[#0A0F19] p-3"
                >
                  <p className="font-medium text-amber-400">{v.label}</p>
                  <p className="mt-0.5 text-slate-400">{v.audience} · 5 min</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* essay topic */}
      {scenario.kind === 'essay' && (
        <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>Domain: {scenario.essayDomain ?? 'Abstract Argument'}</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400">Title required</span>
          </div>
          <p className="text-sm sm:text-base font-medium leading-relaxed text-slate-100">
            {scenario.essayTopic}
          </p>
        </div>
      )}

      {/* interview_answer */}
      {scenario.kind === 'interview_answer' && (
        <div className="space-y-3">
          <div className="rounded-md border border-slate-800 bg-[#0A0F19] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Interviewer Question
            </p>
            <p className="mt-2 text-base font-medium text-slate-100">
              &ldquo;{scenario.interviewQuestion}&rdquo;
            </p>
          </div>
          {scenario.framingRule && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              <span className="font-semibold text-amber-300">Framing rule: </span>
              {scenario.framingRule}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
