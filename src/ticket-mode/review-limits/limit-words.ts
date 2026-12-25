/**
 * What `check_in`, `board_status` and `doctor` say of Codex's limits (HEY-397), in the same words. PURE.
 */
import { agoWords } from "../../lib/ago-words.ts";
import type { CodexLimits, LimitReading } from "./codex-limits.ts";
import { type Pace, spentWindows, WINDOW_KEYS, WINDOW_NAMES, type WindowKey } from "./limit-rules.ts";

/** A reading older than this is called old: reviews write one far more often, and another host may have spent the plan since. */
export const OLD_AFTER_MS = 3 * 60 * 60_000;

/** What is reported of the limits: the newest reading, the pace of each window, and whether Claude Code is set to review while Codex is spent. */
export type ReviewLimits = Readonly<{ limits: CodexLimits; pace: Readonly<Record<WindowKey, Pace>>; fallback: boolean }>;

/** The line, and what it amounts to: `short` when a limit is spent or runs out before its reset, `unknown` when no current reading says, else `read`. */
export type LimitsSaid = Readonly<{ line: string; state: "read" | "unknown" | "short" }>;

/** What decides what follows a limit that is spent or runs short. */
type Following = Pick<ReviewLimits, "fallback">;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The line that says `report` as at `now`.
 * @param report the reading, the pace and the setting
 * @param now the time it is said
 */
export function limitsSaid(report: ReviewLimits, now: number): LimitsSaid {
  const { limits } = report;
  if (limits.kind === "missing") return { line: "Codex limits: not known: no session has been read yet", state: "unknown" };
  if (limits.kind === "unreadable") return { line: `Codex limits: not known: ${limits.why.split("\n")[0]}`, state: "unknown" };
  const spent = spentLine(limits, report, now);
  if (spent !== null) return { line: spent, state: "short" };
  const figures = figureWords(limits, now);
  if (now - limits.at > OLD_AFTER_MS) return { line: `Codex limits: not known now. Last read ${agoWords(limits.at, now)} ago: ${figures}`, state: "unknown" };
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
  const until = Math.max(...spent.map(({ window }) => window.resetsAt));
  const what = `the ${spent.map(({ name }) => name).join(" and ")} ${spent.length === 1 ? "limit is" : "limits are"}`;
  return `Codex: ${what} spent until ${timeWords(until, now)}: ${whatFollows(report)}. Read ${agoWords(reading.at, now)} ago: ${figureWords(reading, now)}`;
}

/** What the pace of `report` adds as at `now`: each window that runs out before its reset, and each whose pace is not known. */
function paceWords(report: ReviewLimits, now: number): string {
  const short = WINDOW_KEYS.flatMap((key) => {
    const runsOutAt = report.pace[key];
    return typeof runsOutAt === "number" ? [`; at this pace the ${WINDOW_NAMES[key]} limit runs out about ${timeWords(runsOutAt, now)}, before it resets: ${whatFollows(report)}`] : [];
  });
  const unknown = WINDOW_KEYS.filter((key) => report.pace[key] === "unknown").map((key) => WINDOW_NAMES[key]);
  const notKnown = unknown.length === 0 ? [] : [`; the pace of the ${unknown.join(" and ")} ${unknown.length === 1 ? "limit" : "limits"} is not known`];
  return [...short, ...notKnown].join("");
}

const whatFollows = ({ fallback }: Following): string => (fallback ? "reviews go on with Claude Code" : "no review starts until the reset");

/** Both windows of `reading` as at `now`: how much is used and when each resets. A reset that has passed is said, with no figure for what follows it. */
function figureWords(reading: LimitReading, now: number): string {
  return WINDOW_KEYS.map((key) => {
    const { usedPercent, resetsAt } = reading[key];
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
