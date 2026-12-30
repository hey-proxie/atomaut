// @ts-check
/**
 * The board files the tickets a new-ticket run wrote (HEY-285): every name checked before the first ticket, each ticket filed once across a restart, then its relations and files.
 *
 * CHECKED, THEN CREATED. A team, project, label or named ticket the tracker has none of files nothing. Before the first create each ticket's `ref` and a fresh UUID go to `filing.json`, and each is created under that
 * UUID, so a board that restarts and finds the run's agent still there repeats the same calls and each ticket is filed once. Each key also goes to the run's created record, which the board's checks and its retry rule already read.
 *
 * AN ARCHIVED TICKET IS NAMED, NOT RELATED (HEY-555). A relation the tracker refuses for one is written in the new ticket's description instead (`archived.ts`), and the filing goes on.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { RunFiling } from "../../plugins/contracts/tracker-records.types.ts";
import { isTicketArchived } from "../missing-tickets/archived.ts";
import { nameArchived, offering, relateOne, withArchivedSection } from "./archived.ts";
import type { RefusedByTicket } from "./archived.types.ts";
import type { Creation, Creator, Filed, FiledKeysByRef, Filing, FilingPlan, IdsByRef, KeyAndName, KeyedRelations, ReadyTicket, WithIds } from "./file.types.ts";
import { ATTACH_DIR, attachmentProblem, isExistingKey } from "./tickets.ts";
import type { WrittenTicket } from "./tickets.types.ts";
import { CREATED_FILE, createdLine, readCreatedKeys } from "./writer/created-tickets.ts";

/** The board's record of the ids it files a run's tickets under, beside the outcome. Only the board writes it. */
export const FILING_FILE = "filing.json";

/** The folder the attached files are copied to under the titles they are attached by. */
const FILED_DIR = "filed";/**
 * File the tickets through the tracker's {@link RunFiling}. Never throws: what went wrong is `problem`, naming what was filed and what was not.
 * @param filing what filing needs
 */
export async function fileRunTickets(filing: Filing): Promise<Filed> {
  const made: FiledKeysByRef = new Map();
  try {
    await fileAll(filing, made);
    return { keys: made.values().toArray(), problem: null };
  } catch (error) {
    return { keys: made.values().toArray(), problem: failureOf(error, filing.tickets, made) };
  }
}

/**
 * Create each ticket, parents first, then record the relations and attach the files. A run stopped part way files no more.
 * @param filing what filing needs
 * @param made the keys filed, by ref, kept for the caller when this throws
 */
async function fileAll(filing: Filing, made: FiledKeysByRef): Promise<void> {
  const { tickets, ids, filer } = await checked(filing);
  const chosen = withIds(filing.dir, ids, tickets.map(({ ticket }) => ticket.ref));
  for (const ready of tickets) {
    if (filing.stopped()) return;
    made.set(ready.ticket.ref, await filedOnce(filing, filer, { ...ready, ids: chosen }));
  }
  const refused = filing.stopped() ? new Map() : await relate(filing, made);
  if (!filing.stopped()) await attach(filing, made);
  if (!filing.stopped()) await nameArchived(filing.source, refused);
}

/**
 * The ids with one for every ref, those missing chosen and all recorded before the first create.
 * @param directory the run's folder
 * @param ids the ids recorded so far
 * @param refs the tickets' refs
 */
function withIds(directory: string, ids: IdsByRef, refs: readonly string[]): IdsByRef {
  const chosen = Object.fromEntries(refs.map((ref) => [ref, ids[ref] ?? randomUUID()]));
  writeIds(directory, chosen);
  return chosen;
}

/**
 * The words of a filing that failed: what was filed and what was not, when it got that far. PURE.
 * @param error what was thrown
 * @param tickets the run's tickets
 * @param made the keys filed, by ref
 */
function failureOf(error: unknown, tickets: readonly WrittenTicket[], made: FiledKeysByRef): string {
  const reason = `the board could not file its tickets: ${String((error as Error).message ?? error).split("\n", 1)[0]}`;
  if (made.size === 0) return reason;
  const left = tickets.filter(({ ref }) => !made.has(ref)).map(({ title }) => `"${title}"`);
  return `${reason}. Filed ${made.values().toArray().join(", ")}; ${left.length === 0 ? "each ticket is filed, and a relation or a file may be missing" : `not filed: ${left.join(", ")}`}`;
}

/**
 * The tickets parents first, each with every name it uses found, and the ids already chosen for them. THROWS before anything is created when a name, a file or an operation the tracker needs is not there.
 * @param filing what filing needs
 */
async function checked(filing: Filing): Promise<FilingPlan> {
  const { source, dir, tickets } = filing;
  const filer = source.runFiling;
  if (filer === undefined) throw new Error("this tracker cannot file a run's tickets");
  const missing = attachmentProblem(dir, tickets) ?? lackingOperation(source, tickets);
  if (missing !== null) throw new Error(missing);
  await namedTicketsExist(source, tickets);
  return { tickets: await resolvedInOrder(filer, parentsFirst(tickets), filing.team), ids: readIds(dir), filer };
}

/**
 * Each ticket with its names found. A ticket under a parent the run files takes that parent's team, when the request set none.
 * @param filer the tracker's filing
 * @param ordered the tickets, parents first
 * @param team the request's team, or null
 */
async function resolvedInOrder(filer: RunFiling, ordered: readonly WrittenTicket[], team: string | null): Promise<ReadyTicket[]> {
  const ready = new Map<string, ReadyTicket>();
  for (const ticket of ordered) {
    const parentTeam = ready.get(ticket.parent ?? "")?.resolved.team;
    ready.set(ticket.ref, { ticket, resolved: await filer.resolve(asked(ticket, team ?? parentTeam ?? null)) });
  }
  return ready.values().toArray();
}

/**
 * What a ticket asks the tracker to find. A parent the run files is linked at create, so only an existing one is named. PURE.
 * @param ticket the ticket as the run wrote it
 * @param team the team it is filed in, or null for the tracker's own order
 */
const asked = (ticket: WrittenTicket, team: string | null): Parameters<RunFiling["resolve"]>[0] => {
  const { title, description, priority, project, labels, parent } = ticket;
  return { title, description, priority, project, labels, team, parent: parent !== null && isExistingKey(parent) ? parent : null };
};

/**
 * The relation or file operation the tickets need and the tracker lacks, or null. PURE.
 * @param source the tracker
 * @param tickets the run's tickets
 */
function lackingOperation(source: TicketSource, tickets: readonly WrittenTicket[]): string | null {
  if (source.addBlockers === undefined && tickets.some(({ blockedBy }) => blockedBy.length > 0)) return "this tracker records no blocker";
  if (source.link === undefined && tickets.some(({ relatedTo }) => relatedTo.length > 0)) return "this tracker relates no tickets";
  return source.attachPlan === undefined && tickets.some(({ attach: names }) => names.length > 0) ? "this tracker takes no files" : null;
}

/**
 * THROWS for the first existing ticket a `blockedBy` or `relatedTo` names that the tracker does not hold. A parent is found by `resolve`.
 * @param source the tracker
 * @param tickets the run's tickets
 */
async function namedTicketsExist(source: TicketSource, tickets: readonly WrittenTicket[]): Promise<void> {
  const keys = new Set(tickets.flatMap(({ blockedBy, relatedTo }) => [...blockedBy, ...relatedTo]).filter(isExistingKey));
  for (const key of keys) {
    if ((await source.read(key)) === null) throw new Error(`the tracker has no ticket ${key}`);
  }
}

/**
 * The tickets with every one after the parent the run files for it. The parents hold no ring (`writtenTicketsOf`). PURE.
 * @param tickets the run's tickets
 */
function parentsFirst(tickets: readonly WrittenTicket[]): WrittenTicket[] {
  const byRef = new Map(tickets.map((ticket) => [ticket.ref, ticket]));
  const depth = ({ parent }: WrittenTicket): number => {
    const above = parent === null ? undefined : byRef.get(parent);
    return above === undefined ? 0 : depth(above) + 1;
  };
  return [...tickets].toSorted((a, b) => depth(a) - depth(b));
}

/**
 * File one ticket under its recorded id, and add its key to the run's created record.
 * @param filing what filing needs
 * @param filing.source the tracker
 * @param filing.dir the run's folder
 * @param filer the tracker's filing
 * @param next what to file
 * @param next.ticket the ticket as the run wrote it
 * @param next.resolved the ticket with its names found
 * @param next.ids the ids chosen so far, by ref
 */
async function filedOnce({ source, dir: directory }: Filing, filer: RunFiling, { ticket, resolved, ids }: ReadyTicket & WithIds): Promise<string> {
  const id = ids[ticket.ref];
  const parentId = ticket.parent === null || isExistingKey(ticket.parent) ? null : ids[ticket.parent];
  const { key } = await createdUnder({ source, filer }, { ticket, resolved, at: { id, parentId } });
  const recorded = readCreatedKeys(directory);
  if (recorded === null) throw new Error(`${key} was filed, and ${CREATED_FILE} cannot be read`);
  if (!recorded.includes(key)) appendFileSync(join(directory, CREATED_FILE), createdLine(key, id));
  return key;
}

/**
 * The ticket created, or what {@link createdWithoutParent} creates for one refused because its existing parent is archived.
 * @param tracker the tracker and its filing
 * @param tracker.source the tracker
 * @param tracker.filer its filing
 * @param create what to create, and under which ids
 */
async function createdUnder({ source, filer }: Creator, create: Creation): ReturnType<RunFiling["create"]> {
  try {
    return await filer.create(create.resolved, create.at);
  } catch (error) {
    return createdWithoutParent({ source, filer }, create, error);
  }
}

/**
 * A ticket refused because its existing parent is archived (HEY-555), created under the same id without the parent, in the team already found, with the parent named in its description: the refused create filed nothing. THROWS `error` for any other refusal.
 * @param tracker the tracker and its filing
 * @param tracker.source the tracker
 * @param tracker.filer its filing
 * @param create what to create, and under which ids
 * @param create.ticket the ticket as the run wrote it
 * @param create.resolved the ticket with its names found
 * @param create.at the ids to file it under
 * @param error what the create threw
 */
async function createdWithoutParent({ source, filer }: Creator, { ticket, resolved, at }: Creation, error: unknown): ReturnType<RunFiling["create"]> {
  const { parent } = ticket;
  if (parent === null || !isExistingKey(parent) || !isTicketArchived(error)) throw error;
  const description = await withArchivedSection(source, ticket.description, [{ label: "Part of", key: parent }]);
  return filer.create(await filer.resolve(asked({ ...ticket, description, parent: null }, resolved.team)), at);
}

/**
 * The ids recorded for this run's tickets, none before the first create. THROWS when the record is there and is not one: filing again could file a ticket twice.
 * @param directory the run's folder
 */
function readIds(directory: string): IdsByRef {
  const path = join(directory, FILING_FILE);
  if (!existsSync(path)) return {};
  const ids: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof ids !== "object" || ids === null || Array.isArray(ids)) throw new Error(`${FILING_FILE} is not the record of the ids`);
  return ids as IdsByRef;
}

/**
 * Write the record whole, so a board that stops here leaves the old one or the new one. The temporary file is made new: a link a run left there is removed, not followed.
 * @param directory the run's folder
 * @param ids the ids by ref
 */
function writeIds(directory: string, ids: IdsByRef): void {
  const temporary = join(directory, `${FILING_FILE}.tmp`);
  rmSync(temporary, { force: true });
  writeFileSync(temporary, `${JSON.stringify(ids)}\n`, { flag: "wx" });
  renameSync(temporary, join(directory, FILING_FILE));
}

/**
 * The keys that names stand for: their own, or the key filed for the ref. PURE.
 * @param names ticket keys and refs
 * @param made the keys filed, by ref
 */
const keysFor = (names: readonly string[], made: FiledKeysByRef): string[] => names.map((name) => (isExistingKey(name) ? name : present(made.get(name), "the key filed for the ref")));

/**
 * Record each ticket's blockers and related tickets, and answer those refused because a ticket is archived, by the new ticket's key. Both writes add nothing the tracker already has.
 * @param filing what filing needs
 * @param filing.source the tracker
 * @param filing.tickets the run's tickets
 * @param made the keys filed, by ref
 */
async function relate({ source, tickets }: Filing, made: FiledKeysByRef): Promise<RefusedByTicket> {
  const refused: RefusedByTicket = new Map();
  for (const ticket of tickets) await relateInto(refused, source, { key: present(made.get(ticket.ref), "the key filed for the ticket"), blockers: keysFor(ticket.blockedBy, made), related: keysFor(ticket.relatedTo, made) });
  return refused;
}

/**
 * Record one ticket's relations, and put those refused into `refused`.
 * @param refused the refused relations, by the new ticket's key
 * @param source the tracker
 * @param ticket the new ticket's key, and what it is related to
 * @param ticket.key its key
 */
async function relateInto(refused: RefusedByTicket, source: TicketSource, { key, ...names }: KeyedRelations): Promise<void> {
  const archived = await relateOne(source, key, names);
  if (archived.length > 0) refused.set(key, archived);
}

/**
 * Attach each ticket's files. No state moves.
 * @param filing what filing needs
 * @param filing.source the tracker
 * @param filing.dir the run's folder
 * @param filing.tickets the run's tickets
 * @param made the keys filed, by ref
 */
async function attach({ source, dir, tickets }: Filing, made: FiledKeysByRef): Promise<void> {
  const folder = join(dir, FILED_DIR);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  const withAttachments = tickets.filter((ticket) => ticket.attach.length > 0);
  for (const { ref, attach: names } of withAttachments) {
    const key = present(made.get(ref), "the key filed for the ticket");
    await offering(source, "attachPlan").attachPlan(key, names.map((name) => titledCopy(dir, { key, name })), null);
  }
}

/**
 * A copy of an attached file named `<KEY>-<name>`, since the tracker takes the title from the file's name and `tickets.plan` matches on it.
 * @param directory the run's folder
 * @param file the ticket's key and the file's name
 * @param file.key the ticket's key
 * @param file.name the file's name
 */
function titledCopy(directory: string, { key, name }: KeyAndName): string {
  const titled = join(directory, FILED_DIR, `${key}-${name}`);
  copyFileSync(join(directory, ATTACH_DIR, name), titled, constants.COPYFILE_EXCL);
  return titled;
}
