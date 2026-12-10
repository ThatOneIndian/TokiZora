import { useEffect, useRef, useState } from 'react';
import { isIcsFile, pickIcsFile, type IcsFileLike } from '../utils/icsImport';

interface DragLikeEvent {
  dataTransfer?: {
    types?: ArrayLike<string> | readonly string[];
    files?: ArrayLike<File>;
    dropEffect?: string;
  } | null;
  preventDefault: () => void;
}

function hasFiles(event: DragLikeEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) {
    return false;
  }
  return Array.from(types as ArrayLike<string>).includes('Files');
}

export interface IcsDropTarget {
  /** A file is being dragged over the window (show the calm drop overlay). */
  dragging: boolean;
}

/** Milliseconds without a dragover heartbeat before the overlay assumes the drag was cancelled. */
export const DRAG_STALE_MS = 1200;

export interface IcsDropHandlers {
  onFile: (file: IcsFileLike) => void;
  onRejected: (fileName: string) => void;
  onDragging: (dragging: boolean) => void;
}

interface ListenerTarget {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener: (type: string, listener: (e: any) => void) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeEventListener: (type: string, listener: (e: any) => void) => void;
}

/**
 * Wires window-level file-drag listeners. Only file drags are intercepted, so the existing
 * HTML5 drag of TBD items onto the grid is untouched. The overlay clears on dragleave, drop,
 * dragend, Escape, window blur, and when dragover heartbeats stop (a drag cancelled outside the
 * window fires no event). Returns the detach function.
 */
export function attachIcsDropListeners(
  target: ListenerTarget,
  handlers: IcsDropHandlers,
): () => void {
  let depth = 0;
  let staleTimer: ReturnType<typeof setTimeout> | null = null;
  const reset = (): void => {
    depth = 0;
    if (staleTimer !== null) {
      clearTimeout(staleTimer);
      staleTimer = null;
    }
    handlers.onDragging(false);
  };
  const armStale = (): void => {
    if (staleTimer !== null) {
      clearTimeout(staleTimer);
    }
    staleTimer = setTimeout(reset, DRAG_STALE_MS);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      reset();
    }
  };
  const onEnter = (e: DragLikeEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth += 1;
    handlers.onDragging(true);
    armStale();
  };
  const onOver = (e: DragLikeEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    armStale();
  };
  const onLeave = (e: DragLikeEvent): void => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) {
      reset();
    }
  };
  const onDrop = (e: DragLikeEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    reset();
    const files = e.dataTransfer?.files;
    const list = files ? Array.from(files) : [];
    const ics = pickIcsFile(list);
    if (ics) {
      handlers.onFile(ics);
    } else if (list.length > 0) {
      handlers.onRejected(list[0].name);
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bindings: [string, (e: any) => void][] = [
    ['dragenter', onEnter],
    ['dragover', onOver],
    ['dragleave', onLeave],
    ['drop', onDrop],
    ['dragend', reset],
    ['keydown', onKey],
    ['blur', reset],
  ];
  for (const [type, fn] of bindings) {
    target.addEventListener(type, fn);
  }
  return () => {
    for (const [type, fn] of bindings) {
      target.removeEventListener(type, fn);
    }
    reset();
  };
}

/** Window-level drag-and-drop for `.ics` files. Non-.ics drops call `onRejected`. */
export function useIcsDropTarget(
  onFile: (file: IcsFileLike) => void,
  onRejected: (fileName: string) => void,
  enabled: boolean = true,
): IcsDropTarget {
  const [dragging, setDragging] = useState(false);
  const onFileRef = useRef(onFile);
  const onRejectedRef = useRef(onRejected);
  onFileRef.current = onFile;
  onRejectedRef.current = onRejected;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }
    return attachIcsDropListeners(window, {
      onFile: (f) => onFileRef.current(f),
      onRejected: (n) => onRejectedRef.current(n),
      onDragging: setDragging,
    });
  }, [enabled]);

  return { dragging };
}

export { isIcsFile };
