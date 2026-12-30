/**
 * Whether the wait an item names is already data on the row, so the gate holds it and the engineer never does.
 */
import { parseWaits } from "../../holds/wait-condition.ts";
import { notBeforeDate } from "../../holds/waiting-condition.ts";
import { ANSWER_PREFIX, NEEDS_CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { namedDoneWhens } from "../../wait-condition/umbrella-edge.ts";
import type { UnfinishableItem } from "../unsplit-done-when.types.ts";
import type { AlreadyDataInput } from "./already-data.types.ts";

/** A verify row says what it follows (`Verifies: #N`, which `verify-row.ts` writes): the act in it IS the split, and its blocked-by edge is on the issue, not in the body. */
const VERIFIES_LINE = /^[ \t]*Verifies:[ \t]*(?:[\w.-]+\/[\w.-]+)?#\d+\b/m;

/**
 * Is the wait this item names ALREADY DATA on the row, so the gate holds it and the engineer never does? The gate holds that wait, so the engineer does not have to.
 * A post-merge act that already follows something is this row, the verify row.
 * @param found the kind and evidence of the item
 * @param options the row's body and what it declares
 * @param options.body the row's body
 * @param options.declared the blocked-by edges and labels the filing was given
 */
export function isAlreadyData(found: Omit<UnfinishableItem, "text">, { body, declared }: AlreadyDataInput): boolean {
  const readable = parseWaits(body).filter((wait) => wait.state !== "unreadable");
  if (found.kind === "future-time") return notBeforeDate(body) !== null || readable.length > 0;
  if (found.kind === "seat-act") {
    const labels = (declared.labels ?? []).map((label) => label.toLowerCase());
    return readable.length > 0 || labels.some((label) => label.startsWith(ANSWER_PREFIX) || label === NEEDS_CHAIRMAN_LABEL);
  }
  if (found.kind === "post-merge-act") return (declared.blockedBy ?? []).length > 0 || namedDoneWhens(body).length > 0 || readable.length > 0 || VERIFIES_LINE.test(body);
  const edges = new Set([...(declared.blockedBy ?? []), ...namedDoneWhens(body).map((named) => named.row)]);
  const waited = new Set(readable.flatMap((wait) => wait.text.matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray()));
  return found.rows.every((row) => edges.has(row) || waited.has(row));
}
