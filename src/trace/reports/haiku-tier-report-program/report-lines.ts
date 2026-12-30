/**
 * The whole report as lines, over the window that opens at the first Haiku worker's first turn.
 */

import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { HAIKU_MODEL_ID, HAIKU_TIER_LABEL } from "../../../worker-profile.ts";
import type { TraceEvent } from "../../store.ts";
import { repriceEvents } from "../../store/spend/reprice.ts";
import type { ClosedRow,ReportInput, Verdict, WindowedMeasures } from "../haiku-tier-report.types.ts";
import { closersOf, effortLines,groupLines } from "./arm-lines.ts";
import { measuresOf } from "./row-measures.ts";
import { stopRule } from "./stop-rule.ts";
import { summarise } from "./summary.ts";

const verdictText = (v: Verdict): string => `${v.tripped === null ? "UNREADABLE" : (v.tripped ? "STOP" : "ok")}  ${v.line}`;

/** The earliest turn the store holds that a Haiku model took. The report's window opens at the first turn of a `tier:haiku` ROW (`firstHaikuStart`), which is this or later, so reading
 * from here reads every row the window needs and, at worst, a few more that `reportLines` then leaves out. `null` where no Haiku turn is held: the clock is not running.
 * @param events the store's events, of every kind
 */
export function windowStartOf(events: TraceEvent[]): number | null {
  const starts = events.filter((event) => event.kind === "turn" && event.model?.startsWith(HAIKU_MODEL_ID)).map((event) => event.at);
  return starts.length === 0 ? null : Math.min(...starts);
}

/** The whole report as lines.
 * @param options what the report reads
 * @param options.closed every closed row in the window
 * @param options.events the store, repriced here
 * @param options.now the time the report is taken, in milliseconds
 */
export function reportLines({ closed, events, now }: ReportInput): string[] {
  const { started, inWindow, haiku, other } = windowedMeasuresOf({ closed, events, now });
  const closers = { haiku: closersOf(inWindow.filter((row) => row.haiku)), other: closersOf(inWindow.filter((row) => !row.haiku)) };
  const verdicts = stopRule({ haiku, other, closedInWindow: haiku.length, started, now });
  return [`${HAIKU_TIER_LABEL} trial report (${homeProjectDeclaration().tracker[0].repo}#4382), window from ${started === null ? "no Haiku worker yet" : new Date(started).toISOString()} to ${new Date(now).toISOString()}`,
    `${HAIKU_TIER_LABEL} rows:`, ...groupLines(summarise(haiku), closers.haiku), ...effortLines(haiku),
    "other rows closed in the same window:", ...groupLines(summarise(other), closers.other), ...effortLines(other),
    "stop rule (STOP: set enabled to false in src/haiku-tier.json; UNREADABLE decides nothing):", ...verdicts.map(verdictText)];
}

function windowedMeasuresOf({ closed, events, now }: ReportInput): WindowedMeasures {
  const priced = repriceEvents(events);
  const started = firstHaikuStart(closed.filter((row) => row.haiku), priced);
  const inWindow = closed.filter((row) => started !== null && row.closedAt >= started && row.closedAt <= now);
  const measured = inWindow.map((row) => measuresOf(row, priced));
  return { started, inWindow, haiku: measured.filter((row) => row.haiku), other: measured.filter((row) => !row.haiku) };
}

/** The earliest time a `tier:haiku` row's Haiku worker took a turn: the clock the 72 hours runs from.
 * @param haikuRows the closed rows labelled `tier:haiku`
 * @param events the store's events, of every kind
 */
export function firstHaikuStart(haikuRows: ClosedRow[], events: TraceEvent[]): number | null {
  const numbers = new Set(haikuRows.map((row) => row.number));
  const starts = events.filter((event) => event.kind === "turn" && event.row !== null && numbers.has(event.row) && event.model?.startsWith(HAIKU_MODEL_ID)).map((event) => event.at);
  return starts.length === 0 ? null : Math.min(...starts);
}
