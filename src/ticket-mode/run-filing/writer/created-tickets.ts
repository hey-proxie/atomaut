// @ts-check
/** The tickets a writer run created: read from the tracker tool's answer, written to the run's record a line each, and read back from it. */

import { existsSync,readFileSync } from "node:fs";
import { join } from "node:path";

import type { TrackerWriting } from "../../../plugins/contracts/tracker-records.types.ts";
import type { CreatedTicket } from "../writer.types.ts";
import type { FileRead } from "./created-tickets.types.ts";
import { isObject,TICKET_KEY } from "./ticket-key.ts";

/**
 * The file beside a writer run's outcome where the PostToolUse hook records each ticket the run created, one JSON line each. Only the hook writes it. The board checks the outcome's keys against it, so the file holds what the run really made.
 */
export const CREATED_FILE = "created-issues.jsonl";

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
