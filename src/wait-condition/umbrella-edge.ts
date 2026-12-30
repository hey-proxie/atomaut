// @ts-check
/** A blocked-by edge onto a row of several done-whens, and which of them the holder says it waits on. Relative imports only: `work-gate.ts` imports this file before any build. */
import type { NamedDoneWhen, UmbrellaEdge, UmbrellaInput } from "../holds/wait-condition.types.ts";
import { linesOutsideFences, parseWaits } from "./waiting-for-parsing.ts";

const DONE_WHEN_HEADING = /^[ \t]*#{1,6}[ \t]*done[- ]when\b/i;
const ANY_HEADING = /^[ \t]*#{1,6}[ \t]/;
const NUMBERED_CLAUSE = /^ {0,3}\d+[.)][ \t]/;
const WAITS_ON_DONE_WHEN = /^[ \t]*#{0,6}[ \t]*Waits-on-done-when:[ \t]*#?(\d+)\.(\d+)[ \t]*$/;

/**
 * IS THIS EDGE AN UMBRELLA EDGE? An edge onto a row of MORE THAN ONE done-when that names neither WHICH one it waits on (`Waits-on-done-when: <row>.<k>` with `k` a
 * clause the blocker has) nor a readable `Waiting-for:` condition in its place. A native edge clears when the blocker CLOSES, and says nothing about which of the
 * blocker's done-whens the holder needs: the rest of them are waited for too.
 * @param input the holder's body and the row it is blocked by
 * @param input.holderBody the body of the row that waits
 * @param input.blocker the row it is blocked by
 * @param input.blocker.number the row's number
 * @param input.blocker.body the row's body
 * @returns the blocker's done-when count when the edge is an umbrella one
 */
export function umbrellaEdge(input: UmbrellaInput): UmbrellaEdge | null {
  const { holderBody, blocker } = input;
  const doneWhens = doneWhenCount(blocker.body);
  if ((doneWhens < 2) || parseWaits(holderBody).some((w) => w.state !== "unreadable" && w.state !== "manual")) return null;
  const isNames = namedDoneWhens(holderBody).some((n) => n.row === blocker.number && n.clause >= 1 && n.clause <= doneWhens);
  return isNames ? null : { doneWhens };
}

/**
 * THE DONE-WHENS A HOLDER SAYS IT WAITS ON: `Waits-on-done-when: <row>.<k>` lines (a line at the start of the body, outside a fence, like `Waiting-for:`). It is the
 * spelling an edge added later with `gh issue edit --add-blocked-by` can carry, since a native edge names a row and nothing finer.
 * @param body the holder's body
 * @returns the done-whens it names, as row and clause numbers
 */
export function namedDoneWhens(body: string = ""): NamedDoneWhen[] {
  return linesOutsideFences(body).flatMap((line) => {
    const match = WAITS_ON_DONE_WHEN.exec(line);
    return match ? { row: Number(match[1]), clause: Number(match[2]) } : [];
  });
}

/**
 * HOW MANY DONE-WHENS A ROW HAS: the numbered clauses under its `## Done-when` heading, `0` for a row with no such section. `0` is not "one":
 * a row that does not say is not an umbrella, and absence is not proof (a row of one done-when has nothing to choose between).
 * @param body the row's body
 * @returns the number of done-whens, `0` when there is no section
 */
export function doneWhenCount(body: string): number {
  let isInSection = false;
  let count = 0;
  for (const line of linesOutsideFences(body)) {
    if (DONE_WHEN_HEADING.test(line)) isInSection = true;
    else if (ANY_HEADING.test(line)) isInSection = false;
    else if (isInSection && NUMBERED_CLAUSE.test(line)) count += 1;
  }
  return count;
}
