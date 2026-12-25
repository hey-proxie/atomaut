/**
 * When a limit of the ChatGPT plan counts as spent, and when the last hours' pace runs one out (HEY-397). PURE.
 */
import type { CodexLimits, LimitReading } from "./codex-limits.types.ts";
import type { PaceGiven, Pace, SpentWindow, WindowKey } from "./limit-rules.types.ts";

/** A window used above this has under 3% left, and counts as spent. */
const SPENT_ABOVE_PERCENT = 97;

/** How far back a pace looks. */
export const PACE_OVER_MS = 12 * 60 * 60_000;

/** A pace needs two readings at least this far apart. */
const PACE_APART_MS = 60 * 60_000;

/** Readings whose resets are this near are of one window: the recorded reset wobbles by a second or two. */
const SAME_WINDOW_MS = 60_000;

const FULL_PERCENT = 100;

export const WINDOW_NAMES: Readonly<Record<WindowKey, string>> = { fiveHour: "5-hour", week: "weekly" };

export const WINDOW_KEYS: readonly WindowKey[] = ["fiveHour", "week"];

/**
 * The spent windows of `limits` at `now`: each above the line and not yet reset. A reading that is missing or unreadable has none.
 * @param limits the newest reading
 * @param now the time asked about
 */
export function spentWindows(limits: CodexLimits, now: number): readonly SpentWindow[] {
  if (limits.kind !== "read") return [];
  return WINDOW_KEYS.map((key) => ({ name: WINDOW_NAMES[key], window: limits[key] })).filter(({ window }) => window.usedPercent > SPENT_ABOVE_PERCENT && window.resetsAt > now);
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
