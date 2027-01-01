/** The `findings` argument of `file_ticket` and `add_decision` (HEY-674), and what their answers say of it. */
import { ACTION_MAX } from "../ticket-mode/board-filing/route/named.ts";
import type { Arguments } from "./tool-arguments.types.ts";
import type { TakenAnswer } from "./tool-findings.types.ts";

export const FINDINGS_SCHEMA = { type: "array", items: { type: "string" }, minItems: 1, maxItems: ACTION_MAX,
  description: "ids of held filings as `filings` lists them, or prefixes of at least 12 characters: each one's whole group is taken. Their whole texts are added as parts, and they leave the queue naming the ticket, in one step; when that fails they stay held. A finding in an escalation item's area may be named: that is the person's yes to it" } as const;

/**
 * The findings the call names, or undefined when it names none. THROWS when it is not a list of 1 to {@link ACTION_MAX} ids.
 * @param toolArguments the call's arguments
 */
export function findingsArgument(toolArguments: Arguments): readonly string[] | undefined {
  const { findings } = toolArguments;
  if (findings === undefined) return undefined;
  const isList = Array.isArray(findings) && findings.length > 0 && findings.length <= ACTION_MAX && findings.every((id) => typeof id === "string" && id !== "");
  if (!isList) throw new Error(`findings must be a list of 1 to ${ACTION_MAX} held filings' ids`);
  return findings as string[];
}

/**
 * What an answer adds of the findings taken, or nothing. PURE.
 * @param answer the board's answer
 * @param answer.findings every id taken
 * @param answer.unmarked why they could not be marked
 */
export function takenWords({ findings, unmarked }: TakenAnswer): string {
  if (findings === undefined) return "";
  if (unmarked !== undefined) return `\nNOT FINISHED: ${unmarked}`;
  return `\ntaken from the queue (${findings.length}): ${findings.join(", ")}`;
}
