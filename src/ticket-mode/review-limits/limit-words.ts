/**
 * What `check_in`, `board_status` and `doctor` say of Codex's limits (HEY-397), in the same words, and what the first two say of Claude's (HEY-497). PURE.
 */
import { agoWords } from "../../lib/text/ago-words.ts";
import type { ReadWindows } from "../claude-limits/reading.types.ts";
import type { LimitReading } from "./codex-limits.types.ts";
import type { SpentWindow } from "./limit-rules.types.ts";
import { isOldReading, spentOf, spentWindows, WINDOW_KEYS, WINDOW_NAMES } from "./limit-rules.ts";
import type { Following, LimitsSaid, ReviewLimits, SaidAt, Windows } from "./limit-words.types.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The line that says `report` as at `now`.
 * @param report the reading, the pace and the setting
 * @param now the time it is said
 */
export function limitsSaid(report: ReviewLimits, now: number): LimitsSaid {
  const { limits } = report;
  if (limits.kind === "missing") return { line: "Codex limits: not known: no session has been read yet", state: "unknown" };
  if (limits.kind === "unreadable") return { line: `Codex limits: not known: ${limits.why.split("\n", 1)[0]}`, state: "unknown" };
  const spent = spentLine(limits, report, now);
  if (spent !== null) return { line: spent, state: "short" };
  const figures = figureWords(limits, now);
  if (isOldReading(limits.at, now)) return { line: `Codex limits: not known now. Last read ${agoWords(limits.at, now)} ago: ${figures}`, state: "unknown" };
  const runsShort = WINDOW_KEYS.some((key) => typeof report.pace[key] === "number");
  return { line: `Codex: ${figures}, read ${agoWords(limits.at, now)} ago${paceWords(report, now)}`, state: runsShort ? "short" : "read" };
}

/**
 * The line of a reading with a spent window, or null. It counts however old the reading is: use only falls at a reset.
 * @param reading the newest reading
 * @param report what follows a spent limit, by whether `fallback` is set
 * @param now the time it is said
 */
function spentLine(reading: LimitReading, report: Following, now: number): string | null {
  const spent = spentWindows({ kind: "read", ...reading }, now);
  if (spent.length === 0) return null;
  return `Codex: ${spentWords(spent, now)}: ${whatFollows(report)}. Read ${agoWords(reading.at, now)} ago: ${figureWords(reading, now)}`;
}

/** Which of the `spent` windows are spent, and until when, as said at `now`. */
function spentWords(spent: readonly SpentWindow[], now: number): string {
  const until = Math.max(...spent.map(({ window }) => window.resetsAt));
  const what = `the ${spent.map(({ name }) => name).join(" and ")} ${spent.length === 1 ? "limit is" : "limits are"}`;
  return `${what} spent until ${timeWords(until, now)}`;
}

/**
 * What is said of the Claude allowance `windows` as at `now`, by the rules of Codex's line: one line, or one for each time the windows were read at. No consequence is said of a spent one: the board holds its
 * runs on the limit message a run shows, not on this figure.
 * @param windows the windows the runs' status lines say
 * @param now the time it is said
 */
export function claudeSaid(windows: ReadWindows, now: number): string {
  const byTime = Map.groupBy(WINDOW_KEYS.filter((key) => windows[key] !== undefined), (key) => windows[key]!.at);
  return byTime.entries().map(([at, keys]) => claudeLine(Object.fromEntries(keys.map((key) => [key, windows[key]!])), { at, now })).toArray().join("\n");
}

/** The line of the Claude `windows` read `at`, as said at `now`. */
function claudeLine(windows: Windows, { at, now }: SaidAt): string {
  const [spent, figures, ago] = [spentOf(windows, now), figureWords(windows, now), agoWords(at, now)];
  if (spent.length > 0) return `Claude: ${spentWords(spent, now)}. Read ${ago} ago: ${figures}`;
  if (isOldReading(at, now)) return `Claude limits: not known now. Last read ${ago} ago: ${figures}`;
  return `Claude: ${figures}, read ${ago} ago`;
}

/** What the pace of `report` adds as at `now`: each window that runs out before its reset, and each whose pace is not known. */
function paceWords(report: ReviewLimits, now: number): string {
  const short: string[] = [];
  for (const key of WINDOW_KEYS) {
    const runsOutAt = report.pace[key];
    if (typeof runsOutAt === "number") short.push(`; at this pace the ${WINDOW_NAMES[key]} limit runs out about ${timeWords(runsOutAt, now)}, before it resets: ${whatFollows(report)}`);
  }
  const unknown = WINDOW_KEYS.filter((key) => report.pace[key] === "unknown").map((key) => WINDOW_NAMES[key]);
  const notKnown = unknown.length === 0 ? [] : [`; the pace of the ${unknown.join(" and ")} ${unknown.length === 1 ? "limit" : "limits"} is not known`];
  return [...short, ...notKnown].join("");
}

const whatFollows = ({ fallback }: Following): string => (fallback ? "reviews go on with Claude Code" : "no review starts until the reset");

/** Each window of `windows` as at `now`: how much is used and when it resets. A reset that has passed is said, with no figure for what follows it. */
function figureWords(windows: Windows, now: number): string {
  return WINDOW_KEYS.filter((key) => windows[key] !== undefined).map((key) => {
    const { usedPercent, resetsAt } = windows[key]!;
    if (resetsAt <= now) return `the ${WINDOW_NAMES[key]} limit reset at ${timeWords(resetsAt, now)}, with no use read since`;
    return `${Math.round(usedPercent)}% of the ${WINDOW_NAMES[key]} limit used (resets ${timeWords(resetsAt, now)})`;
  }).join(", ");
}

/** `at` as `09:44Z`, with the day (`26 Dec 22:02Z`) when it is not the day of `now`. */
function timeWords(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)];
  const clock = `${then.toISOString().slice(11, 16)}Z`;
  return then.toISOString().slice(0, 10) === today.toISOString().slice(0, 10) ? clock : `${then.getUTCDate()} ${MONTHS[then.getUTCMonth()]} ${clock}`;
}
