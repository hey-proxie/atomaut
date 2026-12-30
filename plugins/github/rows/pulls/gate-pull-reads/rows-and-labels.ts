import type { ListedRow } from "../../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import { presentedRows } from "../../present-row.ts";
import type { LabelPrefixRequest, OpenRowsRequest } from "./rows-and-labels.types.ts";

/**
 * The open rows, newest `limit`, with the JSON fields `fields` names. THROWS when the read is refused, and when the answer parses but is not a list (a refusal too, which said nothing for three ticks before it was
 * named).
 * @param request the open rows to read: how many, which fields, and the executor that asks
 * @param request.limit the most rows to list
 * @param request.fields the JSON fields to print for each row
 * @param request.run the executor that runs `gh`
 */
export function openRowsOf({ limit, fields, run }: OpenRowsRequest): ListedRow[] {
  const answer = run(["issue", "list", "--state", "open", "--limit", String(limit), "--json", fields]);
  const parsed = JSON.parse(answer);
  if (Array.isArray(parsed)) return presentedRows(parsed);
  throw new Error(`the answer was not a list: ${JSON.stringify(String(answer).slice(0, 120))}`);
}

/**
 * The names of the repository's labels that start with `prefix`, or `null` when the answer is not a list. `gh label list --json` prints ZERO BYTES, not `[]`, when nothing matches, which is no label. THROWS when the read is refused.
 * @param request the prefix to match and the executor that asks
 * @param request.prefix the start of the label names to keep
 * @param request.run the executor that runs `gh`
 */
export function labelNamesWithPrefix({ prefix, run }: LabelPrefixRequest): string[] | null {
  const text = run(["label", "list", "--search", prefix, "--limit", "100", "--json", "name"]);
  if (text.trim() === "") return [];
  const labels = JSON.parse(text);
  if (!Array.isArray(labels)) return null;
  return labels.map((label) => label?.name).filter((name) => typeof name === "string" && name.startsWith(prefix));
}
