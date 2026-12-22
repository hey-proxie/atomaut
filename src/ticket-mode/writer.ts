// @ts-check
// module: a new-ticket run's outcome, and the record of the tickets it created -- read and checked strictly
//
// THE BOARD FILES WHAT THE WRITER WRITES (HEY-285), with a tracker that has `runFiling`: the run ends on its tickets, and `run-filing/` files them. With one that has none, the writer files its own (A11-135): the create-ticket skill runs inside the writer run, creates each ticket with the tracker's create tool
// and attaches its plan with the attachment tools. `hook.ts` allows exactly those calls and refuses any update. Each creation's key is written to the
// record beside the outcome file by the PostToolUse hook, as the creation returns, so the board can check the outcome's keys against what the run
// really made. Nothing here creates a ticket, and nothing here reads the tracker.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import type { WriterMode } from "./queue/queue-entries-and-outcomes.ts";
import { writtenTicketsOf, type WrittenTicket } from "./run-filing/tickets.ts";
import { migrationOf, verifyOutcomeOf, type MigrationEntry, type VerifyOutcome } from "./after-merge/verify.ts";

export { PRIORITIES, type Priority } from "../plugins/contracts/tracker.ts";

/** The file beside a writer run's outcome where the PostToolUse hook records each ticket the run created, one JSON line each. Only the hook writes it. */
export const CREATED_FILE = "created-issues.jsonl";
/** The file a Grill run writes its answers to, beside its outcome: the sections the board writes into the ticket (A11-134). */
export const DECISIONS_FILE = "decisions.md";
export { MAX_CREATED } from "./writer-limits.ts";

/** A ticket's key, such as `A11-12`. */
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
/** The longest reason a run's outcome may give. */
const REASON_CHARS = 2000;

/** How a writer run's outcome file says it ended: the keys it created, for a run that cannot finish why, or, for a Grill run, the ticket it answered (A11-134). */
export type WriterOutcome = Readonly<{ kind: "created"; created: readonly string[] }
  /** The tickets the run wrote for the board to file (HEY-285). */
  | { kind: "tickets"; tickets: readonly WrittenTicket[]; created: readonly string[] }
  | { kind: "needs-human"; reason: string; created: readonly string[] }
  | { kind: "decided"; ticket: string; created: readonly string[] }
  /** A verifier run's result for its After-merge check (A11-302). */
  | { kind: "verified"; verdict: VerifyOutcome; created: readonly string[] }
  /** A migration pass's answers for the After-merge checks it re-read (A11-302). */
  | { kind: "migrated"; entries: readonly MigrationEntry[]; created: readonly string[] }>;

/**
 * A writer run's outcome, from its file's text: `created` with the keys it made, or `needs-human` with the reason and any keys it made before it stopped.
 * Anything else, or text that is not JSON, is the failure the caller shows, named. PURE.
 */
export function parseWriterOutcome(text: string, mode: WriterMode = "quick"): WriterOutcome | string {
  let outcome: unknown;
  try {
    outcome = JSON.parse(text);
  } catch {
    return "its outcome is not valid JSON";
  }
  if (!isObject(outcome) || typeof outcome.kind !== "string") return "its outcome names no kind";
  return outcomeOf(outcome, mode);
}

/**
 * The outcome's kind, as the mode allows it: a verifier or migration pass ends on its own kind unless the outcome is `needs-human`, and every
 * run's `created`, `needs-human` and `decided` are checked for the keys and fields they name. PURE.
 * @param outcome the outcome file's parsed text
 * @param mode the run's mode
 */
function outcomeOf(outcome: Record<string, unknown>, mode: WriterMode): WriterOutcome | string {
  if (mode === "verify" && outcome.kind !== "needs-human") return verifiedOutcomeOf(outcome);
  if (mode === "migrate" && outcome.kind !== "needs-human") return migratedOutcomeOf(outcome);
  if (outcome.kind === "tickets") return ticketsOutcomeOf(outcome);
  const keys = keysIn(outcome.created);
  if (typeof keys === "string") return keys;
  if (outcome.kind === "created") return createdOutcomeOf(keys);
  if (outcome.kind === "needs-human") return needsHumanOutcomeOf(outcome, keys);
  if (outcome.kind === "decided") return decidedOutcomeOf(outcome, keys);
  return `it wrote the outcome ${JSON.stringify(outcome.kind)}, which a new-ticket run cannot end on`;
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
 * A Grill run's decided outcome: the ticket key it answered, or the reason it names no ticket key. PURE.
 * @param outcome the outcome file's parsed text
 * @param keys the ticket keys the outcome names
 */
function decidedOutcomeOf(outcome: Record<string, unknown>, keys: string[]): WriterOutcome | string {
  return typeof outcome.ticket === "string" && TICKET_KEY.test(outcome.ticket) ? { kind: "decided", ticket: outcome.ticket, created: keys }
    : "its decided outcome names no ticket key, such as A11-12";
}

/** The keys an outcome names, each a ticket key, or the reason it is not one. PURE. */
function keysIn(value: unknown): string[] | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return "its created list is not a list of ticket keys";
  const bad = value.find((key) => typeof key !== "string" || !TICKET_KEY.test(key));
  return bad === undefined ? [...value] : `its created list names ${JSON.stringify(bad)}, which is not a ticket key such as A11-12`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A ticket a creation made: its key, and the UUID the answer gave it, which the renamed attach tools name a ticket by (HEY-285). */
export type CreatedTicket = Readonly<{ identifier: string; id?: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Properties of an answer that hold another ticket than the one created. */
const OTHER_TICKETS: ReadonlySet<string> = new Set(["parent", "relationships", "relations"]);

/** The key {@link createdTicketOf} reads from `response` by the same `shape`, or null. PURE. */
export const createdKeyOf = (response: unknown, shape: TrackerWriting["createdKey"]): string | null => createdTicketOf(response, shape)?.identifier ?? null;

/**
 * The ticket a creation's result names, from the `response` the tracker's tool returned: its JSON text, found in a content block or the result itself. `shape` is the tracker
 * plugin's `createdKey` (`TrackerWriting`): the ticket under its wrapper field when it names one, and the first of its fields that is a ticket key (`identifier`, or failing
 * that `id`, for Linear's own tools, which answered with the key as `id`). An answer of another shape is read for the shallowest object whose first such field is a key
 * (HEY-285: `CreateIssue`'s answer was not seen when this was written), and none when two share that depth. Null when the result names none. PURE.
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
  while (level.length > 0 && !level.some((entry) => namesTicket(entry, field))) level = level.flatMap(childrenOf);
  const [found, ...others] = level.filter((entry) => namesTicket(entry, field));
  return found === undefined || others.length > 0 ? null : ticketAs(found[field] as string, found.id);
}

const namesTicket = (value: unknown, field: string): value is Record<string, unknown> => isObject(value) && isKey(value[field]);

/** Whether the answer's object `value` holds no new ticket: one with an `id` is an entity, so what it holds is another one, and an answer with an `error` made nothing. */
const holdsNoCreation = (value: object): boolean => "id" in value || "error" in value;

function childrenOf(value: unknown): unknown[] {
  if (isObject(value) && holdsNoCreation(value)) return [];
  if (Array.isArray(value)) return value;
  return isObject(value) ? Object.entries(value).filter(([name]) => !OTHER_TICKETS.has(name)).map(([, child]) => child) : [];
}

/** The text a tool's result carries, in whichever shape the hook is given: a string, content blocks, or an object. */
function textsOf(response: unknown): string[] {
  if (typeof response === "string") return [response];
  if (Array.isArray(response)) return response.flatMap(textsOf);
  if (isObject(response)) {
    if (typeof response.text === "string") return [response.text];
    if ("content" in response) return textsOf(response.content);
    return [JSON.stringify(response)];
  }
  return [];
}

/** The record's line for a created ticket: its key `identifier`, and its UUID `id` when one was read, as one JSON object on one line. PURE. */
export const createdLine = (identifier: string, id?: string): string => `${JSON.stringify({ identifier, id })}\n`;

/** The record's line for a ticket that was created and whose key could not be read: it makes the record unreadable, so the run creates no more and is not retried (HEY-285). */
export const UNREAD_CREATION_LINE = `${JSON.stringify({ unread: true })}\n`;

/** The keys a writer run's folder records as created: none when nothing was, or null when the record cannot be read. */
export function readCreatedKeys(dir: string, read: (path: string) => string = (path) => readFileSync(path, "utf8")): string[] | null {
  return readCreated(dir, read)?.map(({ identifier }) => identifier) ?? null;
}

/** The tickets the writer run's folder `dir` records as created, each file read through `read`, as {@link readCreatedKeys} reads their keys. */
export function readCreated(dir: string, read: (path: string) => string = (path) => readFileSync(path, "utf8")): CreatedTicket[] | null {
  const file = join(dir, CREATED_FILE);
  if (!existsSync(file)) return [];
  try {
    return createdOf(read(file));
  } catch {
    return null;
  }
}

/**
 * The keys a writer run's record names, in the order it made them, or null when the record cannot be read: a record that is missing is no keys, and
 * one the board cannot read names none it can trust. PURE over the text it is given.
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
