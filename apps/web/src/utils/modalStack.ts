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

let escapeListenerInstalled = false;

function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (closeTopLayer()) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function ensureEscapeListener(): void {
  if (escapeListenerInstalled || typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('keyup', handleEscape, true);
  escapeListenerInstalled = true;
}

export function registerLayer(): string {
  ensureEscapeListener();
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
