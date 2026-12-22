import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeTopLayer,
  registerLayer,
  resetLayers,
  setLayerCloser,
  unregisterLayer,
} from '../utils/modalStack';

describe('modal stack Escape forwarding', () => {
  afterEach(() => resetLayers());

  it('closes only the topmost layer, even when the request came from a lower one', () => {
    const lower = registerLayer();
    const upper = registerLayer();
    const closeLower = vi.fn();
    const closeUpper = vi.fn();
    setLayerCloser(lower, closeLower);
    setLayerCloser(upper, closeUpper);

    expect(closeTopLayer()).toBe(true);
    expect(closeUpper).toHaveBeenCalledTimes(1);
    expect(closeLower).not.toHaveBeenCalled();

    unregisterLayer(upper);
    expect(closeTopLayer()).toBe(true);
    expect(closeLower).toHaveBeenCalledTimes(1);
  });

  it('ignores closers for unknown layers and does nothing when the stack is empty', () => {
    setLayerCloser('layer-unknown', vi.fn());
    expect(closeTopLayer()).toBe(false);
    const id = registerLayer();
    expect(closeTopLayer()).toBe(false); // registered but no closer yet
    unregisterLayer(id);
    expect(closeTopLayer()).toBe(false);
  });
});

describe('web Escape ownership', () => {
  afterEach(() => resetLayers());

  it('one capture-phase keyup listener closes exactly the top layer and stops the event', () => {
    const added: Array<{ type: string; fn: (e: KeyboardEvent) => void; capture: unknown }> = [];
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const previous = g.window;
    g.window = {
      addEventListener: (type: string, fn: (e: KeyboardEvent) => void, capture: unknown) =>
        added.push({ type, fn, capture }),
    };
    try {
      const lower = registerLayer();
      const upper = registerLayer();
      expect(added.map(({ type }) => type)).toEqual(['keyup', 'focus', 'keydown']); // installed once, not per layer
      expect(added[0]).toEqual(expect.objectContaining({ type: 'keyup', capture: true }));
      const closeLower = vi.fn();
      const closeUpper = vi.fn();
      setLayerCloser(lower, closeLower);
      setLayerCloser(upper, closeUpper);

      const makeEvent = (key: string) => ({
        key,
        defaultPrevented: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      const other = makeEvent('a');
      added[0].fn(other as unknown as KeyboardEvent);
      expect(closeUpper).not.toHaveBeenCalled();
      expect(other.stopPropagation).not.toHaveBeenCalled();

      const esc = makeEvent('Escape');
      added[0].fn(esc as unknown as KeyboardEvent);
      expect(closeUpper).toHaveBeenCalledTimes(1);
      expect(closeLower).not.toHaveBeenCalled();
      expect(esc.stopPropagation).toHaveBeenCalled();

      resetLayers();
      const idle = makeEvent('Escape');
      added[0].fn(idle as unknown as KeyboardEvent);
      expect(idle.stopPropagation).not.toHaveBeenCalled(); // no layers: leave Escape alone
    } finally {
      if (hadWindow) g.window = previous;
      else delete g.window;
    }
  });
});
