import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface StrictEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  disabled?: boolean;
  disableBackspace?: boolean;
  idleWarningSec?: number;
  minRows?: number;
  ariaLabel?: string;
  className?: string;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Shared writing surface for all timed drills and tasks (Phases 2-5).
 * Enforces:
 * - spellCheck/autoCorrect/autoCapitalize/autoComplete disabled
 * - paste and drag-drop blocked with toast notice
 * - live tabular word count
 * - optional disableBackspace and idleWarningSec (Flow Mode)
 */
export const StrictEditor: React.FC<StrictEditorProps> = ({
  value,
  onChange,
  placeholder = 'Write directly in English...',
  readOnly = false,
  disabled = false,
  disableBackspace = false,
  idleWarningSec,
  minRows = 8,
  ariaLabel = 'Writing editor',
  className = '',
}) => {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(0);
  const [isFocused, setIsFocused] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Track idle time when idleWarningSec is configured and editor is active
  useEffect(() => {
    if (!idleWarningSec || readOnly || disabled || !isFocused) {
      setIdleSeconds(0);
      return;
    }

    lastActivityRef.current = Date.now();
    const interval = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      setIdleSeconds(elapsed);
    }, 500);

    return () => window.clearInterval(interval);
  }, [idleWarningSec, readOnly, disabled, isFocused]);

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    showToast('Paste is disabled. Write it yourself.');
  };

  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    showToast('Paste is disabled. Write it yourself.');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;

    if (disableBackspace && (e.key === 'Backspace' || e.key === 'Delete')) {
      e.preventDefault();
      showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
      return;
    }

    lastActivityRef.current = Date.now();
    setIdleSeconds(0);
  };

  const handleBeforeInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const native = e.nativeEvent as InputEvent;
    const inputType = native?.inputType;
    if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop') {
      e.preventDefault();
      showToast('Paste is disabled. Write it yourself.');
      return;
    }
    if (
      disableBackspace &&
      (inputType === 'deleteContentBackward' ||
        inputType === 'deleteContentForward' ||
        inputType === 'deleteWordBackward' ||
        inputType === 'deleteByCut')
    ) {
      e.preventDefault();
      showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;
    lastActivityRef.current = Date.now();
    setIdleSeconds(0);
    onChange(e.target.value);
  };

  const wordCount = countWords(value);
  const showIdleWarning = Boolean(
    idleWarningSec && isFocused && !readOnly && !disabled && idleSeconds >= idleWarningSec
  );

  return (
    <div className={`relative flex flex-col ${className}`}>
      <div className="relative">
        <textarea
          aria-label={ariaLabel}
          value={value}
          onChange={handleChange}
          onPaste={handlePaste}
          onDrop={handleDrop}
          onKeyDown={handleKeyDown}
          onBeforeInput={handleBeforeInput}
          onFocus={() => {
            setIsFocused(true);
            lastActivityRef.current = Date.now();
          }}
          onBlur={() => setIsFocused(false)}
          rows={minRows}
          readOnly={readOnly}
          disabled={disabled}
          placeholder={placeholder}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          className={`w-full rounded-lg border bg-[#0D131F] px-4 py-3.5 text-[15px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:outline-none transition-colors resize-y ${
            showIdleWarning
              ? 'border-red-500/80 focus:border-red-500'
              : readOnly || disabled
                ? 'border-slate-800 text-slate-400 cursor-not-allowed'
                : 'border-slate-800 focus:border-amber-500/70'
          }`}
        />

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute right-3 bottom-3 rounded-md border border-red-500/40 bg-[#140B0E]/95 px-3 py-1.5 text-xs font-medium text-red-300 shadow-lg"
          >
            {toastMessage}
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="font-mono tabular-nums text-slate-300">
            {wordCount} {wordCount === 1 ? 'word' : 'words'}
          </span>
          {disableBackspace && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-amber-400/90">Backspace locked</span>
            </>
          )}
          {readOnly && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-red-400">Time expired · Read-only</span>
            </>
          )}
        </div>

        {showIdleWarning && (
          <span className="font-mono tabular-nums text-red-400">
            Idle {idleSeconds}s — keep typing
          </span>
        )}
      </div>
    </div>
  );
};
