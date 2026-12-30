// @ts-check
/**
 * A writer run's outcome, read and checked against what the run's mode may end on. What the run really created is in `writer/created-tickets.ts`.
 *
 * Nothing here creates a ticket, and nothing here reads the tracker.
 */

import { verifyOutcomeOf } from "../after-merge/verify.ts";
import { migrationOf } from "../after-merge/verify/migration-outcome.ts";
import { hereOutcomeOf } from "../check-here/outcome.ts";
import type { WriterMode } from "../queue/queue-entries-and-outcomes.ts";
import { writtenTicketsOf } from "./tickets.ts";
import type { JsonValueBox,WriterOutcome } from "./writer.types.ts";
import { isObject, TICKET_KEY } from "./writer/ticket-key.ts";

export type { Priority } from "../../plugins/contracts/tracker-records.ts";
export { PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
export { MAX_CREATED } from "./writer-limits.ts";

/** The file a Grill run writes its answers to, beside its outcome: the sections the board writes into the ticket. */
export const DECISIONS_FILE = "decisions.md";

/** The longest reason a run's outcome may give. */
const REASON_CHARS = 2000;

/**
 * A writer run's outcome, from its file's text: `created` with the keys it made, `needs-human` with the reason and any keys it made before it stopped, or `nothing-to-file` with why there is no ticket to write.
 * Anything else, or text that is not JSON, is the failure the caller shows, named. PURE.
 * @param text the outcome file's text
 * @param mode the run's mode, `quick` when absent
 */
export function parseWriterOutcome(text: string, mode: WriterMode = "quick"): WriterOutcome | string {
  const read = jsonOf(text);
  if (read === null) return "its outcome is not valid JSON";
  const outcome = read.value;
  if (!isObject(outcome) || typeof outcome.kind !== "string") return "its outcome names no kind";
  return outcomeOf(outcome, mode);
}

/**
 * The text parsed as JSON, boxed so that a text of `null` is told from a text that is not JSON. PURE.
 * @param text the outcome file's text
 */
function jsonOf(text: string): JsonValueBox | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

/**
 * The outcome's kind, as the mode allows it: a verifier or migration pass ends on its own kind unless the outcome is `needs-human`, and every
 * run's `created`, `needs-human` and `decided` are checked for the keys and fields they name. PURE.
 * @param outcome the outcome file's parsed text
 * @param mode the run's mode
 */
function outcomeOf(outcome: Record<string, unknown>, mode: WriterMode): WriterOutcome | string {
  if (mode === "here") return checkedHereOutcomeOf(outcome);
  if (isDecidedByCheckRun(outcome, mode)) return mode === "verify" ? verifiedOutcomeOf(outcome) : migratedOutcomeOf(outcome);
  if (outcome.kind === "tickets") return ticketsOutcomeOf(outcome);
  const keys = keysIn(outcome.created);
  if (typeof keys === "string") return keys;
  if (outcome.kind === "created") return createdOutcomeOf(keys);
  if (outcome.kind === "needs-human") return needsHumanOutcomeOf(outcome, keys);
  if (outcome.kind === "decided") return decidedOutcomeOf(outcome, keys);
  if (outcome.kind === "nothing-to-file") return nothingOutcomeOf(outcome, keys);
  return `it wrote the outcome ${JSON.stringify(outcome.kind)}, which a new-ticket run cannot end on`;
}

/** Whether the `outcome` of a run of `mode` is a check run's own verdict, which is every one but its `needs-human`. PURE. */
function isDecidedByCheckRun(outcome: Record<string, unknown>, mode: WriterMode): boolean {
  return (mode === "verify" || mode === "migrate") && outcome.kind !== "needs-human";
}

/**
 * The outcome of a run of a check for another ticket, or the reason it is not one. PURE.
 * @param outcome the outcome file's parsed text
 */
function checkedHereOutcomeOf(outcome: Record<string, unknown>): WriterOutcome | string {
  const read = hereOutcomeOf(outcome);
  return typeof read === "string" ? read : { kind: "here", outcome: read, created: [] };
}

/**
 * The outcome of a run that wrote its tickets for the board to file: the tickets, or what is wrong with them. PURE.
 * @param outcome the outcome file's parsed text
 */
function ticketsOutcomeOf(outcome: Record<string, unknown>): WriterOutcome | string {
  const tickets = writtenTicketsOf(outcome.tickets);
  return typeof tickets === "string" ? tickets : { kind: "tickets", tickets, created: [] };
}

/**
 * A verifier run's verified outcome: the verdict, or the reason the verdict is not one. PURE.
 * @param outcome the outcome file's parsed text
 */
function verifiedOutcomeOf(outcome: Record<string, unknown>): WriterOutcome | string {
  const verdict = verifyOutcomeOf(outcome);
  return typeof verdict === "string" ? verdict : { kind: "verified", verdict, created: [] };
}

/**
 * A migration pass's migrated outcome: the entries, or the reason the pass did not end on `migrated`, or its entries are not readable. PURE.
 * @param outcome the outcome file's parsed text
 */
function migratedOutcomeOf(outcome: Record<string, unknown>): WriterOutcome | string {
  if (outcome.kind !== "migrated") return `a migration pass ends on "migrated", not ${JSON.stringify(outcome.kind)}`;
  const entries = migrationOf(outcome);
  return typeof entries === "string" ? entries : { kind: "migrated", entries, created: [] };
}

/**
 * A run that made tickets' created outcome: the keys, or the reason a run that made none ends needs-human with its reason instead. PURE.
 * @param keys the ticket keys the outcome names
 */
function createdOutcomeOf(keys: string[]): WriterOutcome | string {
  return keys.length === 0 ? "its created outcome names no ticket: a run that made none ends needs-human, with its reason" : { kind: "created", created: keys };
}

/**
 * A run's needs-human outcome: its reason, cut to the longest the outcome may give, or the reason it gives none. PURE.
 * @param outcome the outcome file's parsed text
 * @param keys the ticket keys the outcome names
 */
function needsHumanOutcomeOf(outcome: Record<string, unknown>, keys: string[]): WriterOutcome | string {
  if (typeof outcome.reason !== "string" || outcome.reason.trim() === "") return "its needs-human outcome gives no reason";
  return { kind: "needs-human", reason: outcome.reason.slice(0, REASON_CHARS), created: keys };
}

/**
 * A run that found nothing to file: its reason, cut as a needs-human reason is, and the existing tickets it names, or what is wrong with them. PURE.
 * @param outcome the outcome file's parsed text
 * @param keys the ticket keys the outcome names as created
 */
function nothingOutcomeOf(outcome: Record<string, unknown>, keys: string[]): WriterOutcome | string {
  const { reason, tickets = [] } = outcome;
  if (typeof reason !== "string" || reason.trim() === "") return "its nothing-to-file outcome gives no reason";
  if (keys.length > 0) return "its nothing-to-file outcome names tickets it created: a run that made one ends created";
  if (!Array.isArray(tickets) || tickets.some((key) => typeof key !== "string" || !TICKET_KEY.test(key))) return "its nothing-to-file outcome's tickets are not a list of ticket keys such as A11-12";
  return { kind: "nothing-to-file", reason: reason.slice(0, REASON_CHARS), tickets: [...new Set<string>(tickets)], created: [] };
}

/**
 * A Grill run's decided outcome: the ticket key it answered, or the reason it names no ticket key. PURE.
 * @param outcome the outcome file's parsed text
 * @param keys the ticket keys the outcome names
 */
function decidedOutcomeOf(outcome: Record<string, unknown>, keys: string[]): WriterOutcome | string {
  return typeof outcome.ticket === "string" && TICKET_KEY.test(outcome.ticket) ? { kind: "decided", ticket: outcome.ticket, created: keys }
    : "its decided outcome names no ticket key, such as A11-12";
}

/**
 * The keys an outcome names, each a ticket key, or the reason it is not one. PURE.
 * @param value the outcome's created list, as parsed
 */
function keysIn(value: unknown): string[] | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return "its created list is not a list of ticket keys";
  const bad = value.find((key) => typeof key !== "string" || !TICKET_KEY.test(key));
  return bad === undefined ? [...value] : `its created list names ${JSON.stringify(bad)}, which is not a ticket key such as A11-12`;
}
