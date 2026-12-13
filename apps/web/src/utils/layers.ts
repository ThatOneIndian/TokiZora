import type {
  CalendarItem,
  Command,
  EnginePreferences,
  Layer,
  LayerMember,
  LayerRole,
  LayerSubscription,
  RecurrenceTzMode,
} from '../bridge';

/** Brand accent palette offered for layer colours and overrides (Hoshizora accents). */
export const LAYER_PALETTE = [
  { hex: '#E8C87A', label: 'Celestial Gold' },
  { hex: '#7C9EF8', label: 'Starlight Periwinkle' },
  { hex: '#64D2C5', label: 'Moonlit Teal' },
  { hex: '#E684A7', label: 'Sakura Rose' },
  { hex: '#F07178', label: 'Warm Coral' },
] as const;

export const OWNER_MEMBER_ID = 'me';
export const MY_DISPLAY_NAME = 'Me';

export const ROLE_OPTIONS: { role: LayerRole; label: string; hint: string }[] = [
  { role: 'editor', label: 'Editor', hint: 'Can add and change events' },
  { role: 'viewer', label: 'Viewer', hint: 'Sees every detail, read-only' },
  { role: 'free_busy', label: 'Free/busy', hint: 'Sees only busy blocks' },
];

export function roleLabel(role: LayerRole): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'editor':
      return 'Editor';
    case 'viewer':
      return 'Viewer';
    case 'free_busy':
      return 'Free/busy';
  }
}

export function canWriteRole(role: LayerRole): boolean {
  return role === 'owner' || role === 'editor';
}

/** My role on a layer; layers without sharing metadata are purely local and mine. */
export function myRoleOf(layer: Layer): LayerRole {
  return layer.sharing?.myRole ?? 'owner';
}

/** Only the owner can change the roster or invite people; editors just add events. */
export function canEditPeople(layer: Layer): boolean {
  return isSharedLayer(layer) && myRoleOf(layer) === 'owner';
}

export function isLayerReadOnly(layer: Layer): boolean {
  return !canWriteRole(myRoleOf(layer));
}

/** Calendar id new events land in when nothing else is chosen. */
export const DEFAULT_LOCAL_LAYER_ID = 'tokizora-local';
const DEFAULT_LOCAL_LAYER_IDS: readonly string[] = [DEFAULT_LOCAL_LAYER_ID, 'local'];

/** The built-in, on-device calendar that holds everything created without choosing a layer. */
export function isDefaultLocalLayer(layer: Pick<Layer, 'id' | 'sharing'>): boolean {
  return DEFAULT_LOCAL_LAYER_IDS.includes(layer.id) && !layer.sharing;
}

function titleCaseId(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : id;
}

/**
 * Friendly name for the UI. Implicit layers (no stored name) come back from the engine with
 * their raw id as name; the default local layer reads as "Personal".
 */
export function layerDisplayName(layer: Pick<Layer, 'id' | 'name' | 'sharing'>): string {
  const name = layer.name.trim();
  if (isDefaultLocalLayer(layer) && (name === '' || name === layer.id || name === 'Local')) {
    return 'Personal';
  }
  if (name === '' || name === layer.id) {
    return titleCaseId(layer.id);
  }
  return layer.name;
}

/** The default local calendar cannot be removed (it would wipe everything made on this device). */
export function canRemoveLayer(layer: Pick<Layer, 'id' | 'sharing'>): boolean {
  return !isDefaultLocalLayer(layer);
}

/**
 * Calendars an event can be created in: every writable layer, plus the default local calendar
 * even when it holds no events yet (so "Personal" is always a choice).
 */
export function calendarChoices(layers: Layer[]): Layer[] {
  const choices = writableLayers(layers);
  if (!choices.some((l) => l.id === DEFAULT_LOCAL_LAYER_ID)) {
    choices.unshift({
      id: DEFAULT_LOCAL_LAYER_ID,
      name: DEFAULT_LOCAL_LAYER_ID,
      colorHex: null,
      sharing: null,
      subscription: { showOnHome: true, colorOverride: null, muted: false },
    } as Layer);
  }
  return choices;
}

export function isSharedLayer(layer: Layer): boolean {
  return !!layer.sharing && layer.sharing.members.length > 0;
}

/** Number of people on the layer including me (members roster already lists the owner). */
export function memberCount(layer: Layer): number {
  if (!layer.sharing) {
    return 1;
  }
  const ids = new Set(layer.sharing.members.map((m) => m.memberId));
  ids.add(layer.sharing.ownerId);
  return ids.size;
}

/** Effective colour: my override, else the layer colour, else null (caller falls back to a token). */
export function layerEffectiveColor(layer: Layer): string | null {
  return layer.subscription.colorOverride ?? layer.colorHex ?? null;
}

export function sortLayers(layers: Layer[]): Layer[] {
  const rank = (l: Layer): number => (isSharedLayer(l) ? 0 : 1);
  return [...layers].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

export function layerItemCount(items: CalendarItem[], layerId: string): number {
  let n = 0;
  for (const item of items) {
    if (item.calendarId === layerId && !item.recurrenceMasterId) {
      n += 1;
    }
  }
  return n;
}

export function normalizeHex(raw: string): string | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(raw.trim());
  return m ? `#${m[1].toUpperCase()}` : null;
}

export function patchSubscription(
  current: LayerSubscription,
  patch: Partial<LayerSubscription>,
): LayerSubscription {
  const next = { ...current, ...patch };
  if (next.colorOverride) {
    next.colorOverride = normalizeHex(next.colorOverride) ?? null;
  }
  return next;
}

/** `setLayerSubscription` command (undoable, allowed for every role). */
export function subscriptionCommand(
  layer: Layer,
  patch: Partial<LayerSubscription>,
): Command {
  return {
    kind: 'setLayerSubscription',
    layerId: layer.id,
    subscription: patchSubscription(layer.subscription, patch),
  };
}

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9぀-ヿ一-鿿]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'calendar';
}

export function uniqueLayerId(name: string, takenIds: Iterable<string>): string {
  const taken = new Set(takenIds);
  const base = `shared-${slugify(name)}`;
  if (!taken.has(base)) {
    return base;
  }
  let n = 2;
  while (taken.has(`${base}-${n}`)) {
    n += 1;
  }
  return `${base}-${n}`;
}

export interface MemberDraft {
  /** Existing member id when editing; absent for newly added members. */
  memberId?: string;
  displayName: string;
  handle?: string;
  role: Exclude<LayerRole, 'owner'>;
}

export interface SharedLayerDraft {
  name: string;
  colorHex: string;
  members: MemberDraft[];
}

export const MAX_LAYER_NAME_LENGTH = 60;

export interface DraftValidation {
  ok: boolean;
  nameError: string | null;
  memberErrors: (string | null)[];
}

export function validateSharedLayerDraft(
  draft: SharedLayerDraft,
  existingNames: string[] = [],
  editingName?: string,
): DraftValidation {
  const trimmed = draft.name.trim();
  let nameError: string | null = null;
  if (!trimmed) {
    nameError = 'Give the calendar a name, for example "Japan Trip".';
  } else if (trimmed.length > MAX_LAYER_NAME_LENGTH) {
    nameError = `Keep the name under ${MAX_LAYER_NAME_LENGTH} characters.`;
  } else if (
    existingNames.some(
      (n) =>
        n.trim().toLowerCase() === trimmed.toLowerCase() &&
        n.trim().toLowerCase() !== (editingName ?? '').trim().toLowerCase(),
    )
  ) {
    nameError = 'You already have a calendar with that name.';
  }
  const seen = new Set<string>();
  const memberErrors = draft.members.map((m) => {
    if (!m.displayName.trim()) {
      return 'Add a name for this person.';
    }
    const key = (m.handle?.trim() || m.displayName.trim()).toLowerCase();
    if (seen.has(key)) {
      return 'Already on the list.';
    }
    seen.add(key);
    return null;
  });
  return {
    ok: nameError === null && memberErrors.every((e) => e === null),
    nameError,
    memberErrors,
  };
}

function memberIdFor(
  draft: MemberDraft,
  index: number,
  taken: Set<string>,
): string {
  if (draft.memberId && !taken.has(draft.memberId)) {
    taken.add(draft.memberId);
    return draft.memberId;
  }
  const base = `m-${slugify(draft.handle?.trim() || draft.displayName)}`;
  let id = base;
  let n = 2;
  while (taken.has(id) || id === OWNER_MEMBER_ID) {
    id = `${base}-${n}`;
    n += 1;
  }
  if (!id) {
    id = `m-${index}`;
  }
  taken.add(id);
  return id;
}

/** Members roster as stored: me first as owner, then the invited people. */
export function buildMembers(drafts: MemberDraft[]): LayerMember[] {
  const taken = new Set<string>([OWNER_MEMBER_ID]);
  const people = drafts.map((d, i): LayerMember => {
    const handle = d.handle?.trim();
    return {
      memberId: memberIdFor(d, i, taken),
      displayName: d.displayName.trim(),
      role: d.role,
      ...(handle ? { handle } : {}),
    };
  });
  return [
    {
      memberId: OWNER_MEMBER_ID,
      displayName: MY_DISPLAY_NAME,
      role: 'owner',
    },
    ...people,
  ];
}

/**
 * Builds the `upsertLayer` command for a new shared calendar. Local-only: `remoteId` stays
 * unset until Hoshizora sync exists (docs/SYNC.md 8-10), and the local user is the owner.
 */
export function buildSharedLayer(
  draft: SharedLayerDraft,
  takenIds: Iterable<string>,
  existing?: Layer,
): Layer {
  const id = existing?.id ?? uniqueLayerId(draft.name, takenIds);
  return {
    id,
    name: draft.name.trim(),
    colorHex: normalizeHex(draft.colorHex) ?? LAYER_PALETTE[0].hex,
    sharing: {
      ownerId: existing?.sharing?.ownerId ?? OWNER_MEMBER_ID,
      ownerDisplayName: existing?.sharing?.ownerDisplayName ?? MY_DISPLAY_NAME,
      myRole: existing?.sharing?.myRole ?? 'owner',
      members: buildMembers(draft.members),
      remoteId: existing?.sharing?.remoteId ?? null,
    },
    subscription: existing?.subscription ?? {
      showOnHome: true,
      colorOverride: null,
      muted: false,
    },
  };
}

export function draftFromLayer(layer: Layer): SharedLayerDraft {
  return {
    name: layer.name,
    colorHex: layer.colorHex ?? LAYER_PALETTE[0].hex,
    members: (layer.sharing?.members ?? [])
      .filter((m) => m.role !== 'owner')
      .map((m) => ({
        memberId: m.memberId,
        displayName: m.displayName,
        handle: m.handle ?? '',
        role: m.role as Exclude<LayerRole, 'owner'>,
      })),
  };
}

export function upsertLayerCommand(layer: Layer): Command {
  return { kind: 'upsertLayer', layer };
}

export function deleteLayerCommand(layerId: string, itemCount: number): Command {
  return { kind: 'deleteLayer', layerId, cascade: itemCount > 0 };
}

/** Copy for the confirm dialog before removing / leaving a layer. */
export function describeLayerRemoval(
  layer: Layer,
  itemCount: number,
): { title: string; body: string; confirmLabel: string } {
  const readOnly = isLayerReadOnly(layer);
  const verb = readOnly || !isSharedLayer(layer) ? 'Remove' : 'Delete';
  const copy =
    itemCount > 0
      ? `${itemCount} ${itemCount === 1 ? 'event' : 'events'} from this calendar will be removed from this device.`
      : 'This calendar has no events.';
  return {
    title: `${verb} "${layerDisplayName(layer)}"?`,
    body: `${copy} You can undo this right after. Sync is not live yet, so nothing is removed for other people.`,
    confirmLabel: verb,
  };
}

/** Layers writable by me: choices for "which calendar does this event go in?". */
export function writableLayers(layers: Layer[]): Layer[] {
  return layers.filter((l) => !isLayerReadOnly(l));
}

/** Placeholder shown on the invite screen; deliberately not a real URL. */
export function invitePlaceholder(layer: Layer): string {
  return `invite-${layer.id}`;
}

export const INVITE_SYNC_NOTICE =
  'Sync coming soon — invites are saved locally and will send once Hoshizora sync is live.';

// ---- engine preference helpers ------------------------------------------------------------

export function setPreferencesCommand(
  current: EnginePreferences,
  patch: Partial<EnginePreferences>,
): Command {
  return { kind: 'setPreferences', preferences: { ...current, ...patch } };
}

/** Absent and null both mean "not set"; a list is the same list in the same order. */
function samePreference(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const [x, y] = [a, b].map((v) => (Array.isArray(v) ? v : []));
    return x.length === y.length && x.every((value, i) => value === y[i]);
  }
  return (a ?? null) === (b ?? null);
}

/** True when applying `patch` would leave the preferences unchanged. */
export function isNoopPreferencePatch(
  current: EnginePreferences,
  patch: Partial<EnginePreferences>,
): boolean {
  return (Object.keys(patch) as (keyof EnginePreferences)[]).every(
    (k) => patch[k] === undefined || samePreference(patch[k], current[k]),
  );
}

export function recurrenceModeLabel(mode: RecurrenceTzMode): string {
  return mode === 'followCurrent' ? 'Current location' : 'Origin timezone';
}

/**
 * Engine undo labels quote the layer's stored name, which for implicit layers is the raw id
 * (e.g. `"tokizora-local"`). Replace such quoted ids with the friendly display name.
 */
export function friendlyUndoLabel(
  label: string,
  layers: ReadonlyArray<Pick<Layer, 'id' | 'name' | 'sharing'>>,
): string {
  let out = label;
  for (const layer of layers) {
    const friendly = layerDisplayName(layer);
    if (friendly === layer.name) continue;
    out = out.split(`"${layer.name}"`).join(`"${friendly}"`);
  }
  return out;
}
