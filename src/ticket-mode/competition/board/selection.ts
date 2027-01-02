/**
 * Which runs compete: a plan's `**Strategy:** competitive` line, or two failed runs in a row, and only the first round of a work run that builds on nothing. PURE.
 */
import { stackedOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { repositoryOf } from "../../board-view/waits-on.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Choosing } from "./board.types.ts";

const STRATEGY_LINE = /^\*\*Strategy:\*\*[ \t]*competitive\b/m;
const FAILED: ReadonlySet<string> = new Set(["no-outcome", "crashed"]);
const FAILURES = 2;

/** Whether the `ticket`, by its `plan` and how its runs ended (`finals`), asks for two builds: the plan says so, or the last two both failed. */
export function isSelected(ticket: Choosing): boolean {
  const { plan, finals } = ticket;
  if (plan !== null && STRATEGY_LINE.test(plan)) return true;
  const last = finals.slice(-FAILURES);
  return last.length === FAILURES && last.every((final) => FAILED.has(final));
}

/** Whether `entry` starts the first round of a work run, which alone may compete: a planner, a review round and a talk session never do. */
export const isFirstWorkRound = (entry: Entry): boolean =>
  entry.plan === undefined && entry.review === undefined && entry.talk !== true && entry.session === undefined && entry.cycleRound === undefined;

/**
 * Why the selected run `entry` of `entries` takes the ordinary path all the same, or null when it may compete.
 * @param entry the run about to start
 * @param entries the board's runs
 */
export function ineligibility(entry: Entry, entries: readonly Entry[]): string | null {
  const repository = repositoryOf(entry);
  const named = new Set((entry.paths ?? []).map((path) => path.split(":", 1)[0]));
  if (repository === null || named.size > 1) return "its plan does not name one repository";
  if (openPulls(entry).length > 0) return "it has an open pull request";
  const isStacked = entry.stackBase !== undefined || entry.overlapStack !== undefined || entry.stepBase !== undefined || stackedOn(entry, entries).length > 0;
  return isStacked ? "it builds on an unmerged branch" : null;
}
