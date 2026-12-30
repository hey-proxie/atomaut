// @ts-check
/**
 * Like the rest of `board-view/`, it is sent to the browser as one script with its relative imports dropped.
 */
import type { ViewEntry } from "../view-types-and-filters.ts";
import { doesWaitEndIn } from "../waits-on.ts";
import { cycleSentence, waitCycles } from "./wait-cycles.ts";

/**
 * Whether a ticket's work is over on the board: the tracker completed it, canceled it or marked it a duplicate ({@link doesWaitEndIn}), so a wait on it ends at the board's next wake, not at a release.
 * @param entries the board's entries
 * @param key the ticket's key
 */
const isOver = (entries: readonly ViewEntry[], key: string): boolean => entries.some(({ ticket, trackerState }) => ticket.key === key && trackerState !== undefined && doesWaitEndIn(trackerState));

/**
 * What is wrong with the waits among `entries`, one sentence each; empty when nothing is. A queued ticket held by a run that does not wait on it is the ordinary overlap hold, and a run parked on a fleet job or a CI run still holds its files against tickets it does not wait for, by design. PURE.
 * @param entries the board's entries
 */
export const waitStateProblems = (entries: readonly ViewEntry[]): string[] => [...parkedRuns(entries), ...waitCycles(entries).map(cycleSentence)];

/**
 * Each ticket a run is running and idle in a declared wait on, as the sentence that names it: the board should have queued it behind that ticket. A batch's run is shared by its tickets and the board never releases
 * it, and a wait on a ticket that is over is woken, not released, so neither is a problem.
 * @param entries the board's entries
 */
function parkedRuns(entries: readonly ViewEntry[]): string[] {
  return entries.flatMap(({ ticket, phase, batch, working }) => {
    const waits = phase === "running" && batch === undefined && working?.waiting === true ? (working.waits ?? []) : [];
    const lines: string[] = [];
    for (const wait of waits) {
      if (wait.kind === "ticket" && !isOver(entries, wait.key)) lines.push(`${ticket.key} is running and waits on ticket ${wait.key}: the board should have queued it behind ${wait.key}${wait.until === "opened" || wait.until === "merged" ? `, and does once the tracker says which pull requests ${wait.key} links` : ""}`);
    }
    return lines;
  });
}
