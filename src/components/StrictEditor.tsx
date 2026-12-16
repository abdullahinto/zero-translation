import React, { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_SINGLE_INSERTION_CHARS = 15;
export const PASTE_BLOCKED_TOAST = 'Paste is disabled. Write it yourself.';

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

export interface StrictInputProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  maxLength?: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Computes the exact number of newly inserted characters between `prev` and `next`
 * by stripping their shared prefix and suffix. Catches both raw value-length jumps
 * and large replacements over selected text (e.g. Gboard clipboard chips / voice typing).
 */
export function computeInsertedChunkLength(prev: string, next: string): number {
  let prefix = 0;
  const minLen = Math.min(prev.length, next.length);
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    prev.charCodeAt(prev.length - 1 - suffix) ===
      next.charCodeAt(next.length - 1 - suffix)
  ) {
    suffix++;
  }
  return Math.max(0, next.length - prefix - suffix);
}

const INSERTION_INPUT_TYPES = new Set([
  'insertText',
  'insertCompositionText',
  'insertReplacementText',
]);

const PASTE_DROP_INPUT_TYPES = new Set([
  'insertFromPaste',
  'insertFromDrop',
  'insertFromYank',
]);

const FLOW_BLOCKED_INPUT_TYPES = new Set([
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
  'deleteHardLineBackward',
  'deleteHardLineForward',
  'deleteEntireSoftLine',
  'deleteByDrag',
  'deleteByCut',
  'historyUndo',
  'historyRedo',
]);

const FLOW_BLOCKED_NAV_KEYS = new Set([
  'ArrowLeft',
  'ArrowUp',
  'Home',
  'PageUp',
]);

/**
 * Shared writing surface for all timed drills and tasks.
 * Enforces:
 * - spellCheck/autoCorrect/autoCapitalize/autoComplete disabled
 * - paste, drag-drop, and any single insertion > 15 chars (insertText, insertCompositionText,
 *   insertReplacementText, or value-length jump) rejected with "Paste is disabled. Write it yourself."
 * - live tabular word count
 * - optional disableBackspace (forward-only: blocks Backspace, Delete, Cut, Undo/Redo,
 *   backward navigation, mid-text cursor placement, and text-selection overwriting)
 * - optional idleWarningSec + onIdleFreeze (Flow Mode freeze detection from second 0)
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

  // Track idle time immediately while editor is active (starts even at 0 characters)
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

  const forceCaretToEnd = useCallback(() => {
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
    showToast(PASTE_BLOCKED_TOAST);
  };

  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    showToast(PASTE_BLOCKED_TOAST);
  };

  const handleCut = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!disableBackspace) return;
    e.preventDefault();
    showToast('Editing backwards is disabled in Flow Mode.');
  };

  const handleCaretGuard = () => {
    if (!disableBackspace || readOnly || disabled) return;
    forceCaretToEnd();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      showToast(PASTE_BLOCKED_TOAST);
      return;
    }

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

      if (FLOW_BLOCKED_NAV_KEYS.has(e.key)) {
        e.preventDefault();
        forceCaretToEnd();
        return;
      }

      // Always keep caret pinned to the end before any typing in Flow Mode
      forceCaretToEnd();
    }
  };

  const handleBeforeInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) {
      e.preventDefault();
      return;
    }

    const native = e.nativeEvent as InputEvent;
    const inputType = native?.inputType ?? '';

    if (PASTE_DROP_INPUT_TYPES.has(inputType)) {
      e.preventDefault();
      showToast(PASTE_BLOCKED_TOAST);
      return;
    }

    if (INSERTION_INPUT_TYPES.has(inputType)) {
      const insertedData =
        native?.data ?? native?.dataTransfer?.getData('text/plain') ?? '';
      if (insertedData.length > MAX_SINGLE_INSERTION_CHARS) {
        e.preventDefault();
        showToast(PASTE_BLOCKED_TOAST);
        return;
      }
    }

    if (disableBackspace) {
      if (FLOW_BLOCKED_INPUT_TYPES.has(inputType)) {
        e.preventDefault();
        showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
        return;
      }

      const el = textareaRef.current;
      if (el) {
        const end = el.value.length;
        if (el.selectionStart !== el.selectionEnd) {
          e.preventDefault();
          forceCaretToEnd();
          showToast('Overwriting text is disabled in Flow Mode.');
          return;
        }
        if (el.selectionStart !== end) {
          forceCaretToEnd();
        }
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (readOnly || disabled) return;
    const nextVal = e.target.value;

    // Reject any single insertion > 15 chars (value-length jump or large replacement)
    const lengthJump = nextVal.length - value.length;
    const insertedChunkLen = computeInsertedChunkLength(value, nextVal);
    if (
      lengthJump > MAX_SINGLE_INSERTION_CHARS ||
      insertedChunkLen > MAX_SINGLE_INSERTION_CHARS
    ) {
      showToast(PASTE_BLOCKED_TOAST);
      if (disableBackspace) {
        window.requestAnimationFrame(forceCaretToEnd);
      }
      return;
    }

    // Strict forward-only invariant in Flow Mode: never shrink or alter earlier text
    if (disableBackspace) {
      if (nextVal.length < value.length) {
        showToast('Backspace is disabled in Flow Mode. Keep moving forward.');
        window.requestAnimationFrame(forceCaretToEnd);
        return;
      }
      if (!nextVal.startsWith(value)) {
        showToast('Editing earlier text is disabled in Flow Mode.');
        window.requestAnimationFrame(forceCaretToEnd);
        return;
      }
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
          onSelect={handleCaretGuard}
          onClick={handleCaretGuard}
          onMouseUp={handleCaretGuard}
          onTouchEnd={handleCaretGuard}
          onKeyUp={handleCaretGuard}
          onKeyDown={handleKeyDown}
          onBeforeInput={handleBeforeInput}
          onFocus={() => {
            if (disableBackspace) forceCaretToEnd();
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

/**
 * Single-line strict text input (e.g. essay titles) with identical anti-paste,
 * anti-drop, >15-char insertion rejection, and disabled spellcheck/autocorrect.
 */
export const StrictInput: React.FC<StrictInputProps> = ({
  id,
  value,
  onChange,
  placeholder,
  readOnly = false,
  disabled = false,
  ariaLabel,
  className = '',
  maxLength,
}) => {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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

  const handleBeforeInput = (e: React.FormEvent<HTMLInputElement>) => {
    if (readOnly || disabled) {
      e.preventDefault();
      return;
    }
    const native = e.nativeEvent as InputEvent;
    const inputType = native?.inputType ?? '';
    if (PASTE_DROP_INPUT_TYPES.has(inputType)) {
      e.preventDefault();
      showToast(PASTE_BLOCKED_TOAST);
      return;
    }
    if (INSERTION_INPUT_TYPES.has(inputType)) {
      const insertedData =
        native?.data ?? native?.dataTransfer?.getData('text/plain') ?? '';
      if (insertedData.length > MAX_SINGLE_INSERTION_CHARS) {
        e.preventDefault();
        showToast(PASTE_BLOCKED_TOAST);
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnly || disabled) return;
    const nextVal = e.target.value;
    const lengthJump = nextVal.length - value.length;
    const insertedChunkLen = computeInsertedChunkLength(value, nextVal);
    if (
      lengthJump > MAX_SINGLE_INSERTION_CHARS ||
      insertedChunkLen > MAX_SINGLE_INSERTION_CHARS
    ) {
      showToast(PASTE_BLOCKED_TOAST);
      return;
    }
    onChange(nextVal);
  };

  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        aria-label={ariaLabel}
        value={value}
        onChange={handleChange}
        onPaste={(e) => {
          e.preventDefault();
          showToast(PASTE_BLOCKED_TOAST);
        }}
        onDrop={(e) => {
          e.preventDefault();
          showToast(PASTE_BLOCKED_TOAST);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
            e.preventDefault();
            showToast(PASTE_BLOCKED_TOAST);
          }
        }}
        onBeforeInput={handleBeforeInput}
        readOnly={readOnly}
        disabled={disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        className={
          className ||
          `min-h-[44px] w-full rounded-md border bg-[#0D131F] px-3.5 py-2 text-sm font-medium text-slate-100 placeholder:text-slate-600 focus:outline-none ${
            readOnly || disabled
              ? 'border-slate-800 text-slate-400 cursor-not-allowed'
              : 'border-slate-800 focus:border-amber-500/70'
          }`
        }
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-red-500/40 bg-[#140B0E]/95 px-2.5 py-1 text-[11px] font-medium text-red-300 shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
