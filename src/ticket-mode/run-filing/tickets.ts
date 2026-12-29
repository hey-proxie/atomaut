// @ts-check
/**
 * The tickets a new-ticket run writes for the board to file (HEY-285), read and checked strictly: the shape the Stop hook and the board both judge.
 *
 * THE RUN WRITES, THE BOARD FILES. A run used to file its own tickets with the tracker's MCP tools, and a rename of those tools stopped every request. It now ends on
 * `{ "kind": "tickets", "tickets": [...] }`, and `file.ts` files them through the tracker source. The file is a run's, so every field is checked and an unknown one refused: a misspelt `parent` must not be dropped in silence.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";

import type { Priority } from "../../plugins/contracts/tracker-records.ts";
import { PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
import type { ListsAsRead, NextTickets, TicketLists, WrittenTicket } from "./tickets.types.ts";
import { MAX_CREATED } from "./writer-limits.ts";

/** The folder in a run's folder that holds the markdown files its tickets name under `attach`. */
export const ATTACH_DIR = "attach";

/** The largest file a ticket may attach, in bytes. */
const MAX_ATTACHMENT_BYTES = 1_000_000;

/** The longest title the tracker takes. */
const MAX_TITLE_CHARS = 255;

const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const REF = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** A plain markdown file's name: no folder, and no leading dot. */
const ATTACHMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

const FIELDS: ReadonlySet<string> = new Set(["ref", "title", "description", "priority", "project", "labels", "parent", "blockedBy", "relatedTo", "attach"]);
/** Whether `name`, a `parent`, `blockedBy` or `relatedTo` entry, is an existing ticket's key and not a `ref` of the file. PURE. */
export const isExistingKey = (name: string): boolean => TICKET_KEY.test(name);

/**
 * The tickets of an outcome's `tickets` value, or the sentence that says what is wrong with it. PURE.
 * @param value the outcome's `tickets`
 */
export function writtenTicketsOf(value: unknown): readonly WrittenTicket[] | string {
  if (!Array.isArray(value) || value.length === 0) return "its tickets are not a list of at least one ticket: a run that files none ends needs-human, with its reason";
  if (value.length > MAX_CREATED) return `it writes ${value.length} tickets, and a new-ticket run files at most ${MAX_CREATED}`;
  const read = value.map(ticketOf);
  const wrong = read.find((ticket) => typeof ticket === "string");
  if (wrong !== undefined) return wrong as string;
  const tickets = read as WrittenTicket[];
  return namingProblem(tickets) ?? tickets;
}

/**
 * The ticket `entry` holds, or what is wrong with it. PURE.
 * @param entry one element of the list
 * @param index its place in the list
 */
function ticketOf(entry: unknown, index: number): WrittenTicket | string {
  const at = `ticket ${index + 1}`;
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return `${at} is not an object`;
  const given = entry as Record<string, unknown>;
  const unknown = Object.keys(given).find((name) => !FIELDS.has(name));
  if (unknown !== undefined) return `${at} has the field ${JSON.stringify(unknown)}, which no ticket takes: the fields are ${[...FIELDS].join(", ")}`;
  return textProblem(given, at) ?? listedTicket(given, at);
}

/**
 * What is wrong with the ref, title, description or priority of `given`, or null. PURE.
 * @param given the ticket's fields
 * @param given.ref its ref
 * @param given.title its title
 * @param given.description its description
 * @param given.priority its priority
 * @param at how the ticket is named in the sentence
 */
function textProblem({ ref, title, description, priority }: Record<string, unknown>, at: string): string | null {
  if (typeof ref !== "string" || !REF.test(ref) || isExistingKey(ref)) return `${at} has no ref: a short name such as "epic" or "child_a", which is not a ticket key`;
  if (!isText(title) || title.length > MAX_TITLE_CHARS) return `${at} has no title of 1 to ${MAX_TITLE_CHARS} characters`;
  if (!isText(description)) return `${at} has no description`;
  if (!PRIORITIES.includes(priority as Priority)) return `${at} has the priority ${JSON.stringify(priority)}, which is not one of ${PRIORITIES.join(", ")}`;
  return null;
}

/**
 * `given` as a ticket once its names and lists are read, or what is wrong with them. PURE.
 * @param given the ticket's fields
 * @param at how the ticket is named in the sentence
 */
function listedTicket(given: Record<string, unknown>, at: string): WrittenTicket | string {
  const { ref, title, description, priority, project = null, parent = null } = given as Record<string, unknown> & WrittenTicket;
  if (project !== null && !isText(project)) return `${at}'s project is not a project's name`;
  if (parent !== null && !isText(parent)) return `${at}'s parent is not a ticket key or a ref`;
  const lists = { labels: textsOf(given.labels), blockedBy: textsOf(given.blockedBy), relatedTo: textsOf(given.relatedTo), attach: textsOf(given.attach) };
  if (!isEveryListRead(lists)) return `${at}'s ${unreadLists(lists)[0]} is not a list of texts`;
  const unplain = lists.attach.find((name) => !ATTACHMENT.test(name));
  if (unplain !== undefined) return `${at} attaches ${JSON.stringify(unplain)}, which is not the name of a .md file in ${ATTACH_DIR}/`;
  return { ref, title, description, priority, project, parent, ...lists, attach: [...new Set(lists.attach)] };
}

/** Whether each of a ticket's `lists` was read as a list of texts. PURE. */
const isEveryListRead = (lists: ListsAsRead): lists is TicketLists => unreadLists(lists).length === 0;

/** The names of the `lists` that are no list of texts, in their order. PURE. */
const unreadLists = (lists: ListsAsRead): string[] => Object.entries(lists).flatMap(([name, list]) => (list === null ? [name] : []));

/**
 * What is wrong with how the tickets name one another: a repeated ref, a name that is no ticket, or a ring of parents or of blockers. PURE.
 * @param tickets the tickets read
 */
function namingProblem(tickets: readonly WrittenTicket[]): string | null {
  const refs = tickets.map(({ ref }) => ref);
  const repeated = refs.find((ref, index) => refs.indexOf(ref) !== index);
  if (repeated !== undefined) return `two tickets have the ref ${repeated}`;
  for (const { ref, parent, blockedBy, relatedTo } of tickets) {
    const unknown = [parent, ...blockedBy, ...relatedTo].find((name) => name !== null && !isExistingKey(name) && (name === ref || !refs.includes(name)));
    if (unknown !== undefined) return `${ref} names ${JSON.stringify(unknown)}, which is neither a ticket key nor the ref of another ticket`;
  }
  if (hasRing(tickets, ({ parent }) => (parent === null ? [] : [parent]))) return "its tickets are each other's parent in a ring";
  return hasRing(tickets, ({ blockedBy }) => blockedBy) ? "its tickets block each other in a ring" : null;
}

/**
 * Whether following `next` from ticket to ticket by ref comes back round. PURE.
 * @param tickets the tickets read
 * @param next the refs a ticket leads to
 */
function hasRing(tickets: readonly WrittenTicket[], next: NextTickets): boolean {
  const byRef = new Map(tickets.map((ticket) => [ticket.ref, ticket]));
  const doesReach = (ref: string, seen: readonly string[]): boolean => {
    const ticket = byRef.get(ref);
    return ticket !== undefined && (seen.includes(ref) || next(ticket).some((name) => doesReach(name, [...seen, ref])));
  };
  return tickets.some(({ ref }) => doesReach(ref, []));
}

/**
 * Why a file the tickets attach cannot be, in the run's folder `dir`, or null when each is a plain file of at most 1 MB.
 * @param directory the run's folder
 * @param tickets the tickets read
 */
export function attachmentProblem(directory: string, tickets: readonly WrittenTicket[]): string | null {
  const names = [...new Set(tickets.flatMap(({ attach }) => attach))];
  if (names.length === 0) return null;
  if (statOf(join(directory, ATTACH_DIR))?.isDirectory() !== true) return `its tickets attach files, and ${join(directory, ATTACH_DIR)} is not a folder`;
  return names.map((name) => fileProblem(directory, name)).find((problem) => problem !== null) ?? null;
}

/**
 * What is wrong with the attached file `name`, or null.
 * @param directory the run's folder
 * @param name the file's name
 */
function fileProblem(directory: string, name: string): string | null {
  const stat = statOf(join(directory, ATTACH_DIR, name));
  if (stat?.isFile() !== true) return `${ATTACH_DIR}/${name} is not there as a plain file`;
  return stat.size > MAX_ATTACHMENT_BYTES ? `${ATTACH_DIR}/${name} is over 1 MB` : null;
}

/** What is at `path` itself, a link not followed, or null when nothing is. */
function statOf(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** `value` as a list of texts, empty when it is left out, or null when it is neither. PURE. */
function textsOf(value: unknown): readonly string[] | null {
  if (value === undefined) return [];
  return Array.isArray(value) && value.every(isText) ? value : null;
}
