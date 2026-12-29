/**
 * When a limit of the ChatGPT plan counts as spent, and when the last hours' pace runs one out (HEY-397). PURE.
 */
import type { CodexLimits, LimitReading, LimitWindow } from "./codex-limits.types.ts";
import type { KeyedWindow, Pace, PaceGiven, SpentWindow, TimedWindow, WindowKey } from "./limit-rules.types.ts";

/** A window used above this has under 3% left, and counts as spent. */
const SPENT_ABOVE_PERCENT = 97;

/** How far back a pace looks. */
export const PACE_OVER_MS = 12 * 60 * 60_000;

/** A pace needs two readings at least this far apart. */
const PACE_APART_MS = 60 * 60_000;

/** Readings whose resets are this near are of one window: the recorded reset wobbles by a second or two. */
export const SAME_WINDOW_MS = 60_000;

const FULL_PERCENT = 100;

/** A reading older than this is old: reviews write one far more often, and another host may have spent the plan since. */
const OLD_AFTER_MS = 3 * 60 * 60_000;

export const WINDOW_NAMES: Readonly<Record<WindowKey, string>> = { fiveHour: "5-hour", week: "weekly" };

export const WINDOW_KEYS: readonly WindowKey[] = ["fiveHour", "week"];

/**
 * The spent windows of `limits` at `now`: each above the line and not yet reset. A reading that is missing or unreadable has none.
 * @param limits the newest reading
 * @param now the time asked about
 */
export function spentWindows(limits: CodexLimits, now: number): readonly SpentWindow[] {
  return limits.kind === "read" ? spentOf(limits, now) : [];
}

/**
 * The windows of `windows` that are spent at `now`; either window can be missing.
 * @param windows the windows read
 * @param now the time asked about
 */
export function spentOf(windows: Readonly<Partial<Record<WindowKey, LimitWindow>>>, now: number): readonly SpentWindow[] {
  return windowsRead(windows).filter(({ window }) => isSpent(window, now)).map(({ key, window }) => ({ name: WINDOW_NAMES[key], window }));
}

/**
 * The windows of `windows` that were read, the shorter first; either can be missing.
 * @param windows the windows, by which one each is
 */
export function windowsRead<Window extends LimitWindow>(windows: Readonly<Partial<Record<WindowKey, Window>>>): KeyedWindow<Window>[] {
  return WINDOW_KEYS.flatMap((key) => {
    const window = windows[key];
    return window === undefined ? [] : { key, window };
  });
}

const isSpent = ({ usedPercent, resetsAt }: LimitWindow, now: number): boolean => usedPercent > SPENT_ABOVE_PERCENT && resetsAt > now;

/** Whether a reading taken `at` is too old to say what is used `now`. */
export const isOldReading = (at: number, now: number): boolean => now - at > OLD_AFTER_MS;

/**
 * Whether the window `key` of `reading` says what is used at `now`: it has not reset, and the reading is not old, or the window is spent, since use falls only at a reset.
 * @param reading the newest reading
 * @param key the window asked about
 * @param now the time asked about
 */
export function windowCounts(reading: LimitReading, key: WindowKey, now: number): boolean {
  return isCurrentWindow({ ...reading[key], at: reading.at }, now);
}

/** Whether `window`, read at its `at`, says what is used at `now`, by the rule of {@link windowCounts}. */
export function isCurrentWindow(window: TimedWindow, now: number): boolean {
  return window.resetsAt > now && (!isOldReading(window.at, now) || isSpent(window, now));
}

/**
 * The pace of the window `key` of the reading `latest`, from the readings of the same window written in the {@link PACE_OVER_MS} before `now`.
 * @param latest the newest reading
 * @param key the window asked about
 * @param given the earlier readings and the time
 * @param given.history every reading read, in any order
 * @param given.now the time asked about
 */
export function paceOf(latest: LimitReading, key: WindowKey, { history, now }: PaceGiven): Pace {
  const window = latest[key];
  if (window.resetsAt <= now) return "lasts";
  const inWindow = history.filter((each) => each.at >= now - PACE_OVER_MS && Math.abs(each[key].resetsAt - window.resetsAt) <= SAME_WINDOW_MS);
  let first = latest;
  for (const each of inWindow) if (each.at < first.at) first = each;
  if (latest.at - first.at < PACE_APART_MS) return "unknown";
  const perMs = (window.usedPercent - first[key].usedPercent) / (latest.at - first.at);
  if (perMs <= 0) return "lasts";
  const runsOutAt = latest.at + (FULL_PERCENT - window.usedPercent) / perMs;
  return runsOutAt < window.resetsAt ? Math.max(runsOutAt, now) : "lasts";
}
