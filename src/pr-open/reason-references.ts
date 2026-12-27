/** The rows a pull request body's `Closes: none` reason or `Refs` line names. */
import type { RowReference } from "./reason-references.types.ts";

/** `owner/repo#7` or a bare `#7`: the shapes a `Closes: none` reason can name a row in. */
const NAMED_IN_REASON = /(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/g;

/**
 * Every row a reason or a line names, in the order it names them.
 * @param reason the text to read
 */
export function referencesInReason(reason: string): RowReference[] {
  return reason.matchAll(NAMED_IN_REASON).map((match) => ({ repo: match[1] ?? null, number: Number(match[2]) })).toArray();
}
