import { tabbableAfter } from './tabbable';

/**
 * Tiny registry of open modal layers (sheets, inspector, quick add).
 *
 * react-native-web's Modal listens for Escape on `document` for *every* open modal, so with a
 * sheet stacked on another sheet one Esc would close both. Each layer asks `isTopLayer` before
 * honouring Escape / back, so only the topmost closes.
 *
 * react-native-web only marks a Modal "active" after its fade-in finishes, so right after a
 * sheet opens (especially on top of another) its Escape handling is unreliable: the key can
 * reach the layer underneath or nobody at all. On web we therefore own Escape: one
 * capture-phase listener closes the top layer's registered closer and stops the event, so
 * RN-web's per-modal handler never races it. Native back still uses `onRequestClose`.
 */
let layers: string[] = [];
const closers = new Map<string, () => void>();
let counter = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of Array.from(listeners)) l();
}

let listenersInstalled = false;

function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (closeTopLayer()) {
    event.preventDefault();
    event.stopPropagation();
  }
}

/**
 * The focus trap of the dialog underneath stays on until the new one has faded in, and takes the focus back from its
 * first field. What is typed in that third of a second would be lost, so the trap is not told about that focus.
 * (React listens for `focusin`, which is left alone.)
 */
function keepFocusInOpeningLayer(event: FocusEvent): void {
  if (event.target instanceof Element && event.target.closest('[data-opening]')) {
    event.stopPropagation();
  }
}

/**
 * react-native-web only keeps Tab inside a dialog once it has faded in. Until then Tab walked off into the page behind.
 */
function keepTabInOpeningLayer(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const dialog = Array.from(document.querySelectorAll('[data-opening]')).at(-1);
  if (dialog) {
    event.preventDefault();
    tabbableAfter(dialog, event.shiftKey)?.focus();
  }
}

function ensureListeners(): void {
  if (listenersInstalled || typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('keyup', handleEscape, true);
  window.addEventListener('focus', keepFocusInOpeningLayer, true);
  window.addEventListener('keydown', keepTabInOpeningLayer, true);
  listenersInstalled = true;
}

export function registerLayer(): string {
  ensureListeners();
  counter += 1;
  const id = `layer-${counter}`;
  layers = [...layers, id];
  emit();
  return id;
}

export function setLayerCloser(id: string, close: () => void): void {
  if (layers.includes(id)) closers.set(id, close);
}

/** Closes the topmost layer, if it registered a closer. Returns true when one ran. */
export function closeTopLayer(): boolean {
  const top = layers[layers.length - 1];
  const close = top ? closers.get(top) : undefined;
  if (!close) return false;
  close();
  return true;
}

export function unregisterLayer(id: string): void {
  closers.delete(id);
  if (!layers.includes(id)) return;
  layers = layers.filter((l) => l !== id);
  emit();
}

export function isTopLayer(id: string): boolean {
  return layers.length > 0 && layers[layers.length - 1] === id;
}

export function layerCount(): number {
  return layers.length;
}

export function subscribeLayers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function topLayerSnapshot(): string {
  return layers.length ? layers[layers.length - 1] : '';
}

/** Test helper. */
export function resetLayers(): void {
  layers = [];
  closers.clear();
  emit();
}
