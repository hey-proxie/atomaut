// @ts-check
import type { HealthFigures } from "../instance-health/health-figures.types.ts";
import { breaches, FIGURE_NAMES, readFigure, sayReading, saySpec } from "./figures.ts";
import { owesReopen, type Watch } from "./watch.ts";

/** One row of the list: the ticket, what it says, and the fix for a warning. A warning sets doctor's exit code, as every board row's warning does. */
export type ReliabilityRow = Readonly<{ name: string; detail: string; warning: boolean; fix: string | null }>;

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * Whether a watch is listed: not held, and not a backfilled ticket this board has never seen closed (another board's tickets are not on this one's tracker).
 * @param watch the watch to list or not
 */
const listed = (watch: Watch): boolean => watch.state !== "held" && !(watch.origin === "backfill" && watch.closedAt === undefined && watch.reopens === 0);

/**
 * The rows for the reliability tickets not yet held, and each one's current reading from `figures` (null when the board serves none). PURE.
 * @param watches the watches of the reliability tickets
 * @param figures the health figures the board serves, or null when it serves none
 */
export function reliabilityRows(watches: readonly Watch[], figures: HealthFigures | null): readonly ReliabilityRow[] {
  return watches.filter(listed).sort((a, b) => a.key.localeCompare(b.key)).map((watch): ReliabilityRow => rowOf(watch, figures));
}

function rowOf(watch: Watch, figures: HealthFigures | null): ReliabilityRow {
  const name = `reliability ${watch.key}`;
  if (watch.spec === null) {
    return { name, detail: `labelled board-reliability, and ${watch.why ?? "names no figure"}`, warning: true, fix: `add a line such as \`Figure: synchronous holds under 10 an hour, for 7d\` to its ## Done-when; the figures are ${FIGURE_NAMES.join(", ")}` };
  }
  const reading = figures === null ? null : readFigure(watch.spec.figure, figures);
  const now = reading === null ? "no reading now" : `${sayReading(watch.spec.figure, reading)} now`;
  const over = reading !== null && breaches(reading, watch.spec);
  const owed = owesReopen(watch);
  return { name, detail: `${watch.title}: ${saySpec(watch.spec)}; ${now}; ${standing(watch)}`, warning: over || owed,
    fix: over || owed ? "the board reopens a closed ticket whose figure does not hold; `GET /api/health` names the calls that hold the loop and the failing service" : null };
}

/**
 * Where a watch stands, in words.
 * @param watch the watch whose standing is said
 */
function standing(watch: Watch): string {
  const end = watch.spec !== null && watch.began !== undefined ? `, the window ends ${iso(watch.began + watch.spec.windowMs)}` : "";
  switch (watch.state) {
    case "open": return openStanding(watch);
    case "watching": return watch.began === undefined ? "closed, waiting for its fix to be installed on this host" : `watched since ${iso(watch.began)}${end}`;
    case "breached": return `breached at ${iso(watch.breach?.reading.at ?? 0)}, to be reopened by the board`;
    case "reopened": return `reopened by the board at ${iso(watch.reopenedAt ?? 0)}, ${watch.commented === true && watch.queued === true ? "readings posted and queued" : "its comment or its place on the queue is still to do"}`;
    case "held": return "held";
  }
}

/**
 * Where an OPEN watch stands: how many times the board reopened it, in words, or that it was never closed.
 * @param watch the open watch whose standing is said
 */
function openStanding(watch: Watch): string {
  return watch.reopens > 0 ? `reopened by the board ${watch.reopens === 1 ? "once" : `${watch.reopens} times`}, at work again` : "not closed yet";
}
