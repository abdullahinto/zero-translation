import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface StrictEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  disabled?: boolean;
  disableBackspace?: boolean;
  idleWarningSec?: number;
  onIdleFreeze?: () => void;
  minRows?: number;
  ariaLabel?: string;
  className?: string;
  showWordCount?: boolean;
  onFocus?: () => void;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Shared writing surface for all timed drills and tasks.
 * Enforces:
 * - spellCheck/autoCorrect/autoCapitalize/autoComplete disabled
 * - paste and drag-drop blocked with toast notice
 * - live tabular word count
 * - optional disableBackspace (blocks Backspace, Delete, Cut, Undo, and text-selection overwriting)
 * - optional idleWarningSec + onIdleFreeze (Flow Mode freeze detection)
 */
export const StrictEditor: React.FC<StrictEditorProps> = ({
  value,
  onChange,
  placeholder = 'Write directly in English...',
  readOnly = false,
  disabled = false,
  disableBackspace = false,
  idleWarningSec,
  onIdleFreeze,
  minRows = 8,
  ariaLabel = 'Writing editor',
  className = '',
  showWordCount = true,
  onFocus,
}) => {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const lastFreezeTriggerRef = useRef<number>(Date.now());
  const onIdleFreezeRef = useRef(onIdleFreeze);
  onIdleFreezeRef.current = onIdleFreeze;

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Track idle time while editor is active (not readOnly / disabled)
  useEffect(() => {
    if (!idleWarningSec || readOnly || disabled) {
      setIdleSeconds(0);
      return;
    }

    const now = Date.now();
    lastActivityRef.current = now;
    lastFreezeTriggerRef.current = now;

    const interval = window.setInterval(() => {
      const current = Date.now();
      const elapsedSec = Math.floor((current - lastActivityRef.current) / 1000);
      setIdleSeconds(elapsedSec);

      if (
        onIdleFreezeRef.current &&
        current - lastActivityRef.current >= idleWarningSec * 1000 &&
        current - lastFreezeTriggerRef.current >= idleWarningSec * 1000
      ) {
        lastFreezeTriggerRef.current = current;
        onIdleFreezeRef.current();
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [idleWarningSec, readOnly, disabled]);

  const collapseSelectionToEnd = useCallback(() => {
    if (!disableBackspace) return;
    const el = textareaRef.current;
    if (!el) return;
    const end = el.value.length;
    if (el.selectionStart !== end || el.selectionEnd !== end) {
      el.setSelectionRange(end, end);
    }
  }, [disableBackspace]);

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    showToast('Paste is disabled. Write it yourself.');
  };

  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    showToast('Paste is disabled. Write it yourself.');
  };

  const handleCut = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!disableBackspace) return;
    e.preventDefault();
    showToast('Editing backwards is disabled in Flow Mode.');
  };

  const handleSelect = () => {
    if (!disableBackspace || readOnly || disabled) return;
    const el = textareaRef.current;
    if (!el) return;
    if (el.selectionStart !== el.selectionEnd) {
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;

    if (disableBackspace) {
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
        return;
      }

      if ((e.metaKey || e.ctrlKey) && ['a', 'x', 'z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        showToast('Selection and undo are disabled in Flow Mode.');
        return;
      }

      // Prevent overwriting selected text by always forcing cursor to end before typing
      const el = textareaRef.current;
      if (el && el.selectionStart !== el.selectionEnd) {
        collapseSelectionToEnd();
      }
    }

    const now = Date.now();
    lastActivityRef.current = now;
    lastFreezeTriggerRef.current = now;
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
    if (disableBackspace) {
      if (
        inputType === 'deleteContentBackward' ||
        inputType === 'deleteContentForward' ||
        inputType === 'deleteWordBackward' ||
        inputType === 'deleteWordForward' ||
        inputType === 'deleteByCut' ||
        inputType === 'historyUndo' ||
        inputType === 'historyRedo'
      ) {
        e.preventDefault();
        showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
        return;
      }

      const el = textareaRef.current;
      if (el && el.selectionStart !== el.selectionEnd) {
        e.preventDefault();
        collapseSelectionToEnd();
        showToast('Overwriting text is disabled in Flow Mode.');
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;
    const nextVal = e.target.value;

    // Extra safety guard for mobile soft keyboards in Flow Mode: never allow shrinking text
    if (disableBackspace && nextVal.length < value.length) {
      showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
      window.requestAnimationFrame(collapseSelectionToEnd);
      return;
    }

    const now = Date.now();
    lastActivityRef.current = now;
    lastFreezeTriggerRef.current = now;
    setIdleSeconds(0);
    onChange(nextVal);
  };

  const wordCount = countWords(value);
  const showIdleWarning = Boolean(
    idleWarningSec && !readOnly && !disabled && idleSeconds >= idleWarningSec
  );

  return (
    <div className={`relative flex flex-col ${className}`}>
      <div className="relative">
        <textarea
          ref={textareaRef}
          aria-label={ariaLabel}
          value={value}
          onChange={handleChange}
          onPaste={handlePaste}
          onDrop={handleDrop}
          onCut={handleCut}
          onSelect={handleSelect}
          onMouseUp={handleSelect}
          onKeyDown={handleKeyDown}
          onBeforeInput={handleBeforeInput}
          onFocus={() => {
            if (disableBackspace) collapseSelectionToEnd();
            onFocus?.();
          }}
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

      {(showWordCount || disableBackspace || readOnly || showIdleWarning) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            {showWordCount && (
              <span className="font-mono tabular-nums text-slate-300">
                {wordCount} {wordCount === 1 ? 'word' : 'words'}
              </span>
            )}
            {disableBackspace && (
              <>
                {showWordCount && <span aria-hidden="true" className="text-slate-600">·</span>}
                <span className="text-amber-400/90">Forward-only · Backspace locked</span>
              </>
            )}
            {readOnly && (
              <>
                {(showWordCount || disableBackspace) && (
                  <span aria-hidden="true" className="text-slate-600">·</span>
                )}
                <span className="text-red-400">Read-only</span>
              </>
            )}
          </div>

          {showIdleWarning && (
            <span className="font-mono tabular-nums text-red-400">
              Idle {idleSeconds}s — keep typing
            </span>
          )}
        </div>
      )}
    </div>
  );
};
