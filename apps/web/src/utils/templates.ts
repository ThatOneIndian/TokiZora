import type { ItemTemplate } from '../bridge';

/** One space between words and no slash in front: how the core keeps a template's name. */
export function tidyTemplateName(name: string): string {
  return name.replace(/^[/\s]+/, '').split(/\s+/).filter(Boolean).join(' ');
}

/** What Quick Add gets for a template. The core takes `/team-sync` as one word for "Team sync", whatever follows. */
export function templateToken(name: string): string {
  return `/${tidyTemplateName(name).replace(/ /g, '-')} `;
}

export const MAX_TEMPLATE_CHIPS = 8;

/** Templates to offer under the Quick Add field: it is empty or starts with a slash, and what follows narrows them down. */
export function templatesForInput(templates: readonly ItemTemplate[], input: string): ItemTemplate[] {
  const text = input.trimStart();
  if (text !== '' && !text.startsWith('/')) {
    return [];
  }
  const typed = text.slice(1).toLowerCase().replace(/\s+/g, '-').replace(/-+$/, '');
  return templates
    .filter((t) => tidyTemplateName(t.name).toLowerCase().replace(/ /g, '-').startsWith(typed))
    .slice(0, MAX_TEMPLATE_CHIPS);
}

/** The template that already has this name, apart from `ownId`: saving under it replaces it, editing refuses it. */
export function templateNamed(templates: readonly ItemTemplate[], name: string, ownId?: string): ItemTemplate | undefined {
  const wanted = tidyTemplateName(name).toLowerCase();
  return templates.find((t) => t.id !== ownId && tidyTemplateName(t.name).toLowerCase() === wanted);
}
