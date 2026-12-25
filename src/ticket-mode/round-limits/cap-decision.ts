// @ts-check
/** Pure apart from the read the caller makes. */
import { isTicketKey } from "../queue/queue-cap.ts";
import type { CapDecision } from "../queue/queue-cap.types.ts";

type CapFileFields = { decision?: unknown; reason?: unknown; ticket?: unknown };

/**
 * The decision in `text`, the content of `cap-decision.json`, or the words that say why it is none. PURE.
 * @param text the content of the file the planner wrote
 * @param file the file's path, named in the words that say why there is no decision
 */
export function parseCapDecision(text: string, file: string): CapDecision | string {
  const read = readCapJson(text);
  if (read === undefined) return `${file} cannot be read as JSON`;
  return capDecisionOf(read.value, file);
}

function readCapJson(text: string): { value: CapFileFields } | undefined {
  try {
    return { value: JSON.parse(text) as CapFileFields };
  } catch {
    return undefined;
  }
}

function capDecisionOf(parsed: CapFileFields, file: string): CapDecision | string {
  const { decision, reason, ticket } = parsed;
  if (decision !== "round" && decision !== "waiting") return `${file} needs decision: "round" or "waiting"`;
  if (typeof reason !== "string" || reason.trim() === "") return `${file} needs a reason, in words`;
  if (decision === "round") return { decision, reason: reason.trim() };
  if (typeof ticket !== "string" || !isTicketKey(ticket.trim())) return `${file} says waiting, and needs ticket: the key of the ticket to wait on, such as "A11-341"`;
  return { decision, ticket: ticket.trim(), reason: reason.trim() };
}
