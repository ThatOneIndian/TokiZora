/** What Tab can reach inside `root`, in order. */
export function tabbableIn(root: Element): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('a[href], button, input, textarea, select, [tabindex]'),
  ).filter((el) => el.tabIndex >= 0 && !el.hasAttribute('disabled') && el.getClientRects().length > 0);
}

/** The next one from the focused element, going round at the ends; from outside, the first or last. */
export function tabbableAfter(root: Element, backward: boolean): HTMLElement | undefined {
  const all = tabbableIn(root);
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return backward ? all.at(-1) : all[0];
  return all[(at + (backward ? -1 : 1) + all.length) % all.length];
}
