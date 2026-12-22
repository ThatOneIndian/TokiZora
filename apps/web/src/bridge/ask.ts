import type {
  CalendarItem,
  CloudApplied,
  CloudPush,
  CloudStatus,
  Countdown,
  EngineMutationResult,
  EngineRequest,
  Insights,
  ItemTemplate,
  LifeLog,
  RunLate,
  SkyCity,
  SkyDay,
  TaskBuckets,
  TrashLine,
  UnreadableItem,
  YearPlan,
} from '../wasm/tokizora_wasm';

/** One alert of `upcomingAlerts`, as in `tokizora_core::alerts`. */
export interface UpcomingAlert {
  key: string;
  occurrenceId: string;
  title: string;
  leadText?: string | null;
  location: string;
  startsAt: string;
  isUrgent?: boolean;
  isFloating: boolean;
  fireAtMs: number;
  startMs: number;
}

/** What each request of `ask` answers with. A new request of the core needs only a line here. */
export interface EngineAnswers {
  formatSlots: string;
  countdowns: Countdown[];
  listCities: SkyCity[];
  sky: SkyDay[];
  skyLight: Array<{ min: number; light: number }>;
  listTemplates: ItemTemplate[];
  templateFromItem: ItemTemplate;
  duplicateTo: CalendarItem;
  tripText: { fileName: string; text: string };
  runLate: RunLate;
  taskBuckets: TaskBuckets;
  searchLog: LifeLog;
  listUnreadable: UnreadableItem[];
  listTrash: TrashLine[];
  purgeTrash: number;
  projectYear: YearPlan;
  insights: Insights;
  upcomingAlerts: UpcomingAlert[];
  cloudStatus: CloudStatus;
  cloudLink: CloudStatus;
  cloudUnlink: null;
  cloudApply: CloudApplied;
  cloudPush: CloudPush;
  cloudPushed: null;
  /** Null when the other version stays: nothing to undo. */
  cloudResolve: EngineMutationResult | null;
}

/** These change what this device has in common with the server, or the calendar itself. */
const CLOUD_WRITES = new Set<string>(['cloudLink', 'cloudUnlink', 'cloudApply', 'cloudPushed', 'cloudResolve']);

export type AskMethod = keyof EngineAnswers;

export type AskRequest<M extends AskMethod = AskMethod> = Extract<EngineRequest, { method: M }>;

/**
 * True when the answered request changed what is stored, so the browser has to save (the Mac host sees it itself).
 * A purge that removed nothing must not save: it runs at every start, also over saved data that could not be read.
 */
export function askChangedData(request: AskRequest, answer: unknown): boolean {
  return (
    (request.method === 'runLate' && !request.preview) ||
    (request.method === 'purgeTrash' && answer !== 0) ||
    CLOUD_WRITES.has(request.method)
  );
}
