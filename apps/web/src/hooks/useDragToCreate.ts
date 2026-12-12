import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuietHoursSummary } from '../bridge';
import { dragSpan, gridYToRawMinute, holdSpan } from '../utils/dates';

export interface DragSelection {
  dateStr: string;
  startMin: number;
  endMin: number;
}

interface Options {
  quietHours: QuietHoursSummary;
  pxPerHour: number;
  onSelect: (selection: DragSelection) => void;
}

/** A mouse press becomes a drag after this much movement; less is still a click. */
const MOUSE_SLOP_PX = 5;
/** Fingers hold first, so that swiping still scrolls the day. */
const HOLD_MS = 350;
const HOLD_SLOP_PX = 10;
const EDGE_PX = 36;
const EDGE_STEP_PX = 5;

function scrollParentOf(node: HTMLElement): HTMLElement | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
      return el;
    }
  }
  return null;
}

/**
 * Drag over empty time in a day column to choose when a new event starts and ends.
 * Give `onPointerDown` to the column; it only reacts on elements marked `data-empty-slot`.
 */
export function useDragToCreate(options: Options): {
  selection: DragSelection | null;
  onPointerDown: (e: React.PointerEvent<HTMLElement>, dateStr: string) => void;
} {
  const [selection, setSelection] = useState<DragSelection | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const stop = useRef<(() => void) | null>(null);
  const active = useRef(false);
  useEffect(() => {
    // Has to be in place before the finger lands: browsers ignore one that is added mid-touch, and
    // would take the drag over as a scroll.
    const holdPage = (ev: TouchEvent): void => {
      if (active.current && ev.cancelable) {
        ev.preventDefault();
      }
    };
    window.addEventListener('touchmove', holdPage, { passive: false });
    return () => {
      window.removeEventListener('touchmove', holdPage);
      stop.current?.();
    };
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>, dateStr: string) => {
    if (e.button !== 0 || !e.isPrimary || !(e.target as HTMLElement).closest('[data-empty-slot]')) {
      return;
    }
    stop.current?.();
    const column = e.currentTarget;
    const scroller = scrollParentOf(column);
    const { pointerId, clientX: downX, clientY: downY } = e;
    const isMouse = e.pointerType === 'mouse';
    const minuteAt = (clientY: number): number =>
      gridYToRawMinute(
        clientY - column.getBoundingClientRect().top,
        latest.current.quietHours,
        latest.current.pxPerHour,
      );
    const anchor = minuteAt(downY);
    let y = downY;
    let dragged = isMouse;
    let current: DragSelection | null = null;
    let frame = 0;

    const update = (): void => {
      dragged ||= Math.abs(y - downY) > HOLD_SLOP_PX;
      const quiet = latest.current.quietHours;
      current = {
        dateStr,
        ...(dragged ? dragSpan(anchor, minuteAt(y), quiet) : holdSpan(anchor, quiet)),
      };
      setSelection(current);
    };
    // Near the top or bottom edge the day keeps scrolling, to reach hours out of view.
    const scrollAtEdge = (): void => {
      frame = requestAnimationFrame(scrollAtEdge);
      if (!scroller) {
        return;
      }
      const box = scroller.getBoundingClientRect();
      // How far into the edge zone (negative: the top one); deeper scrolls faster.
      const depth = Math.min(0, y - box.top - EDGE_PX) + Math.max(0, y - box.bottom + EDGE_PX);
      const step = Math.round(Math.max(-1, Math.min(1, depth / EDGE_PX)) * EDGE_STEP_PX);
      // Not for a drag that merely began near the edge.
      if (step !== 0 && Math.sign(y - downY) === Math.sign(step)) {
        scroller.scrollTop += step;
        update();
      }
    };
    const begin = (): void => {
      active.current = true;
      update();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const hold = isMouse
      ? undefined
      : setTimeout(() => {
          navigator.vibrate?.(10);
          begin();
        }, HOLD_MS);

    const end = (): void => {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('selectstart', blockWhenActive);
      window.removeEventListener('contextmenu', blockWhenActive);
      stop.current = null;
      active.current = false;
      setSelection(null);
    };
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) {
        return;
      }
      y = ev.clientY;
      if (current) {
        update();
      } else {
        const moved = Math.hypot(ev.clientX - downX, ev.clientY - downY);
        if (isMouse && Math.abs(ev.clientY - downY) > MOUSE_SLOP_PX) {
          begin();
        } else if (!isMouse && moved > HOLD_SLOP_PX) {
          end(); // A swipe: let the page scroll.
        }
      }
    };
    const swallowClick = (): void => {
      const block = (ev: Event): void => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', block, true);
      setTimeout(() => window.removeEventListener('click', block, true), 0);
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) {
        return;
      }
      const chosen = current;
      end();
      if (chosen) {
        swallowClick();
        latest.current.onSelect(chosen);
      }
    };
    const cancel = (ev: PointerEvent): void => {
      if (ev.pointerId === pointerId) {
        end();
      }
    };
    const key = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape' && current) {
        ev.stopPropagation();
        ev.preventDefault();
        end();
        window.addEventListener('pointerup', swallowClick, { once: true });
      }
    };
    const blockWhenActive = (ev: Event): void => {
      if (current && ev.cancelable) {
        ev.preventDefault();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('selectstart', blockWhenActive);
    window.addEventListener('contextmenu', blockWhenActive);
    stop.current = end;
  }, []);

  return { selection, onPointerDown };
}
