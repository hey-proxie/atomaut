// @ts-check
/**
 * A stop the board raised, named by the item of the escalation list it is, or as none.
 */
import { boardStopReason, itemAsked } from "../../decisions/escalation.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";

/**
 * `line`, a stop the board raised on the run `entry`, saying which item of the escalation list it is, or that it is on none. When the line is what the run itself asked, the item it named is the one. A talk
 * session's stays as written: it only says a person is waited for in its terminal. PURE.
 * @param entry the run's card entry
 * @param line the stop's words, as the run's card would say them
 */
export function namingItsStop(entry: ViewEntry, line: string): string {
  if (entry.talk === true) return line;
  return boardStopReason(line, itemAsked(entry.outcome, (asked) => asked === line));
}
