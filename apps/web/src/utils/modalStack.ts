/**
 * Tiny registry of open modal layers (sheets, inspector, quick add).
 *
 * react-native-web's Modal listens for Escape on `document` for *every* open modal, so with a
 * sheet stacked on another sheet one Esc would close both. Each layer asks `isTopLayer` before
 * honouring Escape / back, so only the topmost closes.
 */
let layers: string[] = [];
let counter = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of Array.from(listeners)) l();
}

export function registerLayer(): string {
  counter += 1;
  const id = `layer-${counter}`;
  layers = [...layers, id];
  emit();
  return id;
}

export function unregisterLayer(id: string): void {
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
  emit();
}
