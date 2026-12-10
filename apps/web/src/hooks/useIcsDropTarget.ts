import { useEffect, useRef, useState } from 'react';
import { isIcsFile, pickIcsFile, type IcsFileLike } from '../utils/icsImport';

interface DragLikeEvent {
  dataTransfer?: {
    types?: ArrayLike<string> | readonly string[];
    files?: ArrayLike<File>;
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

/**
 * Window-level drag-and-drop for `.ics` files. Only file drags are intercepted, so the existing
 * HTML5 drag of TBD items onto the grid is untouched. Non-.ics drops call `onRejected`.
 */
export function useIcsDropTarget(
  onFile: (file: IcsFileLike) => void,
  onRejected: (fileName: string) => void,
  enabled: boolean = true,
): IcsDropTarget {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const onFileRef = useRef(onFile);
  const onRejectedRef = useRef(onRejected);
  onFileRef.current = onFile;
  onRejectedRef.current = onRejected;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }
    const onEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      setDragging(true);
    };
    const onOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };
    const onLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) {
        setDragging(false);
      }
    };
    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = e.dataTransfer?.files;
      const ics = pickIcsFile(files ? Array.from(files) : []);
      if (ics) {
        onFileRef.current(ics);
      } else if (files && files.length > 0) {
        onRejectedRef.current(files[0].name);
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      depth.current = 0;
    };
  }, [enabled]);

  return { dragging };
}

export { isIcsFile };
