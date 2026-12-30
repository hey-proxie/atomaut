// @ts-check
/**
 * Nothing here reads a file: the caller reads the files and passes their text in.
 */
import { isTicketKey } from "../queue/rounds/queue-cap.ts";
import { doesBreakAnEdgeOf } from "../queue/waits/queue-cycle.ts";
import type { CycleDecision, CycleEdge } from "../queue/waits/queue-cycle.types.ts";
import type { CycleEdgesFields, CycleLinkFields } from "./cycle-decision.types.ts";

/**
 * The words that list a cycle's blocker relations, as the planner may name one: `NBF-2 blocks NBF-1; NBF-1 blocks NBF-2`. PURE.
 * @param edges the cycle's blocker relations
 */
export const relationsWords = (edges: readonly CycleEdge[]): string => edges.map(({ from, to }) => `${to} blocks ${from}`).join("; ");

/**
 * Whether a value is a ticket key, as text with nothing around it.
 * @param value the value to check
 */
const isKey = (value: unknown): value is string => typeof value === "string" && isTicketKey(value.trim());

/**
 * The decision in `text`, the content of `cycle-decision.json`, or the words that say why it is none: `from` and `blocker` must be ticket keys, the reason must be words, and the two keys must be one of the cycle's blocker
 * relations `edges` (`from` blocked by `blocker`). PURE.
 * @param text the content of the decision file
 * @param file the decision file's path, named in the words that refuse it
 * @param edges the cycle's blocker relations
 */
export function parseCycleDecision(text: string, file: string, edges: readonly CycleEdge[]): CycleDecision | string {
  const parsed = parseJsonOrUndefined<CycleLinkFields>(text);
  if (parsed === undefined) return `${file} cannot be read as JSON`;
  const { from, blocker, reason } = parsed ?? {};
  if (!isKey(from) || !isKey(blocker)) return `${file} needs from and blocker: the keys of the run that waits and of the blocker it stops waiting on, such as "A11-341"`;
  if (typeof reason !== "string" || reason.trim() === "") return `${file} needs a reason, in words`;
  const decision = { from: from.trim(), blocker: blocker.trim(), reason: reason.trim() };
  if (!doesBreakAnEdgeOf(edges, decision)) return `${file} names ${decision.blocker} blocking ${decision.from}, which is not a blocker relation of the cycle: name one of ${relationsWords(edges)}`;
  return decision;
}

/**
 * The cycle's blocker relations as the mark `cycle-planner-run` holds them, or the words that say why they cannot be read. PURE.
 * @param text the content of the mark file
 * @param file the mark file's path, named in the words that refuse it
 */
export function parseCycleMark(text: string, file: string): readonly CycleEdge[] | string {
  const parsed = parseJsonOrUndefined<CycleEdgesFields>(text);
  if (parsed === undefined) return `${file} cannot be read as JSON`;
  const edges = parsed?.edges;
  const isEdge = (edge: unknown): edge is CycleEdge => typeof edge === "object" && edge !== null && isKey((edge as CycleEdge).from) && isKey((edge as CycleEdge).to);
  return Array.isArray(edges) && edges.length > 0 && edges.every(isEdge) ? edges : `${file} lists no blocker relation of the cycle`;
}

function parseJsonOrUndefined<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}
