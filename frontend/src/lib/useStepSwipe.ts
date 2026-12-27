import { useCallback, useRef } from "react";
import type { TouchEvent } from "react";

interface SwipeGesture {
  startX: number;
  startY: number;
  startedAt: number;
  dx: number;
  horizontal: boolean;
}

interface UseStepSwipeOptions {
  canNext: boolean;
  canPrev: boolean;
  onNext: () => void;
  onPrev: () => void;
}

const MIN_DISTANCE = 56;
const MAX_DURATION_MS = 700;
const IGNORE_SELECTOR =
  "a, input, textarea, select, option, [contenteditable='true'], [data-swipe-ignore], .no-scrollbar";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Horizontal swipe between Add item steps with live, rAF-driven visual
 * feedback. Vertical gestures, form controls and horizontal scrollers keep
 * their native behaviour; the CSS variables avoid a React render per move.
 */
export function useStepSwipe({
  canNext,
  canPrev,
  onNext,
  onPrev,
}: UseStepSwipeOptions) {
  const ref = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<SwipeGesture | null>(null);
  const frame = useRef<number | null>(null);

  const clearVisual = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    const node = ref.current;
    if (!node) return;
    node.dataset.swiping = "false";
    node.style.setProperty("--swipe-x", "0px");
    node.style.setProperty("--swipe-opacity", "1");
  }, []);

  const paint = useCallback(
    (dx: number) => {
      const node = ref.current;
      if (!node || prefersReducedMotion()) return;
      const allowed = dx < 0 ? canNext : canPrev;
      const offset = Math.max(-28, Math.min(28, dx * (allowed ? 0.28 : 0.08)));
      node.style.setProperty("--swipe-x", `${offset}px`);
      node.style.setProperty("--swipe-opacity", String(1 - Math.min(0.12, Math.abs(offset) / 240)));
    },
    [canNext, canPrev],
  );

  const onTouchStart = useCallback((event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) {
      gesture.current = null;
      return;
    }
    const target = event.target as Element | null;
    if (target?.closest(IGNORE_SELECTOR)) {
      gesture.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    gesture.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startedAt: performance.now(),
      dx: 0,
      horizontal: false,
    };
  }, []);

  const onTouchMove = useCallback(
    (event: TouchEvent<HTMLDivElement>) => {
      const current = gesture.current;
      const touch = event.touches[0];
      if (!current || !touch) return;
      const dx = touch.clientX - current.startX;
      const dy = touch.clientY - current.startY;
      if (!current.horizontal) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // Vertical intent wins; hand the gesture back to page scrolling.
        if (Math.abs(dy) * 1.25 >= Math.abs(dx)) {
          gesture.current = null;
          clearVisual();
          return;
        }
        current.horizontal = true;
        if (ref.current) ref.current.dataset.swiping = "true";
      }
      current.dx = dx;
      if (frame.current === null) {
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          if (gesture.current) paint(gesture.current.dx);
        });
      }
    },
    [clearVisual, paint],
  );

  const finish = useCallback(
    (event: TouchEvent<HTMLDivElement>, cancelled: boolean) => {
      const current = gesture.current;
      gesture.current = null;
      if (!current) return;
      clearVisual();
      if (!current.horizontal || cancelled) return;
      const touch = event.changedTouches[0];
      const dx = touch ? touch.clientX - current.startX : current.dx;
      const duration = performance.now() - current.startedAt;
      if (duration > MAX_DURATION_MS) return;
      if (dx <= -MIN_DISTANCE && canNext) onNext();
      else if (dx >= MIN_DISTANCE && canPrev) onPrev();
    },
    [canNext, canPrev, clearVisual, onNext, onPrev],
  );

  return {
    ref,
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd: (event: TouchEvent<HTMLDivElement>) => finish(event, false),
      onTouchCancel: (event: TouchEvent<HTMLDivElement>) => finish(event, true),
    },
  };
}
