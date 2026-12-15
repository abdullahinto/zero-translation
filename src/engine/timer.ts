import { useEffect, useRef, useState } from 'react';

export function computeRemainingSeconds(
  startedAtMs: number | null,
  limitSeconds: number,
  nowMs: number = Date.now()
): number {
  if (!startedAtMs) return limitSeconds;
  const elapsedSec = (nowMs - startedAtMs) / 1000;
  return Math.max(0, Math.ceil(limitSeconds - elapsedSec));
}

export function formatTimerMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface UsePersistentTimerOptions {
  startedAtMs: number | null;
  limitSeconds: number;
  active: boolean;
  onExpire?: () => void;
}

/**
 * Wall-clock countdown backed by Firestore `startedAt`.
 * Refreshing, closing the tab, or switching devices never pauses or resets it.
 * There are no extensions and no pause controls.
 */
export function usePersistentTimer({
  startedAtMs,
  limitSeconds,
  active,
  onExpire,
}: UsePersistentTimerOptions): {
  remainingSec: number;
  isExpired: boolean;
  isLowTime: boolean;
  formatted: string;
} {
  const [remainingSec, setRemainingSec] = useState<number>(() =>
    computeRemainingSeconds(startedAtMs, limitSeconds)
  );
  const expiredFiredRef = useRef(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    expiredFiredRef.current = false;
    setRemainingSec(computeRemainingSeconds(startedAtMs, limitSeconds));
  }, [startedAtMs, limitSeconds]);

  useEffect(() => {
    if (!active || !startedAtMs) return;

    const tick = () => {
      const next = computeRemainingSeconds(startedAtMs, limitSeconds);
      setRemainingSec(next);
      if (next <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        onExpireRef.current?.();
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 250);
    return () => window.clearInterval(intervalId);
  }, [active, startedAtMs, limitSeconds]);

  const isExpired = active && Boolean(startedAtMs) && remainingSec <= 0;
  const isLowTime = active && remainingSec > 0 && remainingSec <= 60;

  return {
    remainingSec,
    isExpired,
    isLowTime,
    formatted: formatTimerMMSS(remainingSec),
  };
}
