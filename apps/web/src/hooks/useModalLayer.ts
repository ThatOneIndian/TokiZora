import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  isTopLayer,
  registerLayer,
  setLayerCloser,
  subscribeLayers,
  topLayerSnapshot,
  unregisterLayer,
} from '../utils/modalStack';

export interface ModalLayer {
  /** True while this layer is the topmost open modal. */
  isTop: boolean;
  /** The same, asked at the moment of the call. */
  isTopNow: () => boolean;
  /** Wrap `onClose` for Modal.onRequestClose so Escape only closes the topmost layer. */
  guardClose: (onClose: () => void) => () => void;
}

export function useModalLayer(open: boolean): ModalLayer {
  const idRef = useRef<string | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!open) return;
    const trigger =
      typeof document !== 'undefined'
        ? (document.activeElement as HTMLElement | null)
        : null;
    const id = registerLayer();
    idRef.current = id;
    setLayerCloser(id, () => closeRef.current?.());
    return () => {
      unregisterLayer(id);
      if (idRef.current === id) idRef.current = null;
      // Return focus to whatever opened the layer (if it is still on the page).
      if (
        trigger &&
        trigger !== document.body &&
        typeof trigger.focus === 'function' &&
        document.contains(trigger)
      ) {
        setTimeout(() => trigger.focus(), 0);
      }
    };
  }, [open]);
  const top = useSyncExternalStore(subscribeLayers, topLayerSnapshot, () => '');
  const isTop = open && idRef.current !== null && top === idRef.current;
  const guardClose = useCallback((onClose: () => void) => {
    closeRef.current = onClose;
    return () => {
      const id = idRef.current;
      if (id !== null && isTopLayer(id)) onClose();
    };
  }, []);
  const isTopNow = useCallback(() => idRef.current !== null && isTopLayer(idRef.current), []);
  return { isTop, isTopNow, guardClose };
}
