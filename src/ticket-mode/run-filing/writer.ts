// @ts-check
/**
 * Nothing here creates a ticket, and nothing here reads the tracker.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import { verifyOutcomeOf } from "../after-merge/verify.ts";
import { migrationOf } from "../after-merge/verify/migration-outcome.ts";
import { hereOutcomeOf } from "../check-here/outcome.ts";
import type { WriterMode } from "../queue/queue-entries-and-outcomes.ts";
import { writtenTicketsOf } from "./tickets.ts";
import type { CreatedTicket, FileRead, JsonValueBox, WriterOutcome } from "./writer.types.ts";
export type { Priority } from "../../plugins/contracts/tracker-records.ts";
export { PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
export { MAX_CREATED } from "./writer-limits.ts";


/**
 * The file beside a writer run's outcome where the PostToolUse hook records each ticket the run created, one JSON line each. Only the hook writes it. The board checks the outcome's keys against it, so the file holds what the run really made.
 */
export const CREATED_FILE = "created-issues.jsonl";
/** The file a Grill run writes its answers to, beside its outcome: the sections the board writes into the ticket. */
export const DECISIONS_FILE = "decisions.md";

/** A ticket's key, such as `A11-12`. */
export const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Properties of an answer that hold another ticket than the one created. */
const OTHER_TICKETS: ReadonlySet<string> = new Set(["parent", "relationships", "relations"]);

/**
 * The key {@link createdTicketOf} reads from `response` by the same `shape`, or null. PURE.
 * @param response the tool's result
 * @param shape the tracker plugin's `createdKey` description
 */
export const createdKeyOf = (response: unknown, shape: TrackerWriting["createdKey"]): string | null => createdTicketOf(response, shape)?.identifier ?? null;

/**
 * The ticket a creation's result names, from the `response` the tracker's tool returned: its JSON text, found in a content block or the result itself. `shape` is the tracker
 * plugin's `createdKey` (`TrackerWriting`): the ticket under its wrapper field when it names one, and the first of its fields that is a ticket key (`identifier`, or failing
 * that `id`, for Linear's own tools, which answered with the key as `id`). An answer of another shape is read for the shallowest object whose first such field is a key, and none when two share that depth. Null when the result names none. PURE.
 * @param response the tool's result, in any of the shapes {@link textsOf} reads
 * @param shape the tracker plugin's `createdKey` description
 */
export function createdTicketOf(response: unknown, shape: TrackerWriting["createdKey"]): CreatedTicket | null {
  for (const text of textsOf(response)) {
    const ticket = ticketIn(text, shape);
    if (ticket !== null) return ticket;
  }
  return null;
}

function ticketIn(text: string, shape: TrackerWriting["createdKey"]): CreatedTicket | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return declaredTicketOf(parsed, shape) ?? shallowestTicketOf(parsed, shape.fields[0]);
  } catch {
    return null;
  }
}

const isKey = (value: unknown): value is string => typeof value === "string" && TICKET_KEY.test(value) && !UUID.test(value);

const ticketAs = (identifier: string, id: unknown): CreatedTicket => (typeof id === "string" && UUID.test(id) ? { identifier, id } : { identifier });

function declaredTicketOf(parsed: unknown, shape: TrackerWriting["createdKey"]): CreatedTicket | null {
  const wrapped = shape.wrapper !== null && isObject(parsed) ? parsed[shape.wrapper] : undefined;
  const issue = isObject(wrapped) ? wrapped : parsed;
  if (!isObject(issue)) return null;
  const key = shape.fields.map((field) => issue[field]).find(isKey);
  return key === undefined ? null : ticketAs(key, issue.id);
}

function shallowestTicketOf(parsed: unknown, field: string): CreatedTicket | null {
  let level: unknown[] = [parsed];
  while (level.length > 0 && level.every((entry) => !doesNameTicket(entry, field))) level = level.flatMap(childrenOf);
  const [found, ...others] = level.filter((entry) => doesNameTicket(entry, field));
  return found === undefined || others.length > 0 ? null : ticketAs(found[field] as string, found.id);
}

const doesNameTicket = (value: unknown, field: string): value is Record<string, unknown> => isObject(value) && isKey(value[field]);

/**
 * Whether the answer's object `value` holds no new ticket: one with an `id` is an entity, so what it holds is another one, and an answer with an `error` made nothing.
 * @param value the answer's object
 */
const doesHoldNoCreation = (value: object): boolean => "id" in value || "error" in value;

function childrenOf(value: unknown): unknown[] {
  if (isObject(value) && doesHoldNoCreation(value)) return [];
  if (Array.isArray(value)) return value;
  return isObject(value) ? Object.entries(value).filter(([name]) => !OTHER_TICKETS.has(name)).map(([, child]) => child) : [];
}

/**
 * The text a tool's result carries, in whichever shape the hook is given: a string, content blocks, or an object.
 * @param response the tool's result
 */
function textsOf(response: unknown): string[] {
  if (typeof response === "string") return [response];
  if (Array.isArray(response)) return response.flatMap(textsOf);
  return isObject(response) ? textsInObject(response) : [];
}

function textsInObject(response: Record<string, unknown>): string[] {
  if (typeof response.text === "string") return [response.text];
  if ("content" in response) return textsOf(response.content);
  return [JSON.stringify(response)];
}

/**
 * The record's line for a created ticket: its key `identifier`, and its UUID `id` when one was read, as one JSON object on one line. PURE.
 * @param identifier the ticket's key
 * @param id the ticket's UUID, when one was read
 */
export const createdLine = (identifier: string, id?: string): string => `${JSON.stringify({ identifier, id })}\n`;

/** The record's line for a ticket that was created and whose key could not be read: it makes the record unreadable, so the run creates no more and is not retried. */
export const UNREAD_CREATION_LINE = `${JSON.stringify({ unread: true })}\n`;

/**
 * The keys a writer run's folder records as created: none when nothing was, or null when the record cannot be read.
 * @param directory the writer run's folder
 * @param read reads the record's file, `readFileSync` by default
 */
export function readCreatedKeys(directory: string, read: FileRead = (path) => readFileSync(path, "utf8")): string[] | null {
  return readCreated(directory, read)?.map(({ identifier }) => identifier) ?? null;
}

/**
 * The tickets the writer run's folder `dir` records as created, each file read through `read`, as {@link readCreatedKeys} reads their keys.
 * @param directory the writer run's folder
 * @param read reads the record's file
 */
export function readCreated(directory: string, read: FileRead = (path) => readFileSync(path, "utf8")): CreatedTicket[] | null {
  const file = join(directory, CREATED_FILE);
  return existsSync(file) ? readRecord(file, read) : [];
}

function readRecord(file: string, read: FileRead): CreatedTicket[] | null {
  try {
    return createdOf(read(file));
  } catch {
    return null;
  }
}

/**
 * The keys a writer run's record names, in the order it made them, or null when the record cannot be read: a record that is missing is no keys, and
 * one the board cannot read names none it can trust. PURE over the text it is given.
 * @param text the record's text
 */
export function createdKeysOf(text: string): string[] | null {
  return createdOf(text)?.map(({ identifier }) => identifier) ?? null;
}

function createdOf(text: string): CreatedTicket[] | null {
  const created = text.split("\n").filter((line) => line !== "").map(createdOfLine);
  return created.every((ticket) => ticket !== null) ? created : null;
}

function createdOfLine(line: string): CreatedTicket | null {
  try {
    const entry: unknown = JSON.parse(line);
    return isObject(entry) && typeof entry.identifier === "string" && TICKET_KEY.test(entry.identifier) ? ticketAs(entry.identifier, entry.id) : null;
  } catch {
    return null;
  }
}
