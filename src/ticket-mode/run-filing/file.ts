// @ts-check
/**
 * The board files the tickets a new-ticket run wrote (HEY-285): every name checked before the first ticket, each ticket filed once across a restart, then its relations and files.
 *
 * CHECKED, THEN CREATED. A team, project, label or named ticket the tracker has none of files nothing. Before each create the ticket's `ref` and a fresh UUID go to `filing.json`, and the ticket is created under that
 * UUID, so a board that restarts part way repeats the same calls and each ticket is filed once. Each key also goes to the run's created record, which the board's checks and its retry rule already read.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedRunTicket, RunFiling, TicketSource } from "../../plugins/contracts/tracker.ts";
import { CREATED_FILE, createdLine, readCreatedKeys } from "../writer.ts";
import { ATTACH_DIR, attachmentProblem, isExistingKey, type WrittenTicket } from "./tickets.ts";

/** The board's record of the ids it files a run's tickets under, beside the outcome. Only the board writes it. */
export const FILING_FILE = "filing.json";

/** The folder the attached files are copied to under the titles they are attached by. */
const FILED_DIR = "filed";

/** What filing needs: the tracker, the run's folder, its tickets, the team its request set (or null), and whether the run was stopped. */
export type Filing = Readonly<{ source: TicketSource; dir: string; tickets: readonly WrittenTicket[]; team: string | null; stopped: () => boolean }>;

/**
 * How filing ended: the keys it filed, by ref in the order filed, why it did not finish (null when it did), and whether a create was asked of the tracker, after which the run is never asked again since a ticket may be there.
 */
export type Filed = Readonly<{ keys: readonly string[]; problem: string | null }>;

type Ids = Readonly<Record<string, string>>;
type Made = Map<string, string>;
type Ready = Readonly<{ ticket: WrittenTicket; resolved: ResolvedRunTicket }>;
type Checked = Readonly<{ tickets: readonly Ready[]; ids: Ids; filer: RunFiling }>;

/**
 * File the tickets through the tracker's {@link RunFiling}. Never throws: what went wrong is `problem`, naming what was filed and what was not.
 * @param filing what filing needs
 */
export async function fileRunTickets(filing: Filing): Promise<Filed> {
  const made: Made = new Map();
  try {
    await fileAll(filing, made);
    return { keys: [...made.values()], problem: null };
  } catch (err) {
    return { keys: [...made.values()], problem: failureOf(err, filing.tickets, made) };
  }
}

/**
 * Create each ticket, parents first, then record the relations and attach the files. A run stopped part way files no more.
 * @param filing what filing needs
 * @param made the keys filed, by ref, kept for the caller when this throws
 */
async function fileAll(filing: Filing, made: Made): Promise<void> {
  const { tickets, ids, filer } = await checked(filing);
  const chosen = { ...ids };
  for (const ready of tickets) {
    if (filing.stopped()) return;
    made.set(ready.ticket.ref, await filedOnce(filing.dir, filer, { ...ready, ids: Object.assign(chosen, withId(filing.dir, chosen, ready.ticket.ref)) }));
  }
  if (!filing.stopped()) await relate(filing, made);
  if (!filing.stopped()) await attach(filing, made);
}

/**
 * The ids with one for `ref`, chosen and recorded first when it has none.
 * @param dir the run's folder
 * @param ids the ids chosen so far
 * @param ref the ticket's ref
 */
function withId(dir: string, ids: Ids, ref: string): Ids {
  if (ids[ref] !== undefined) return ids;
  const chosen = { ...ids, [ref]: randomUUID() };
  writeIds(dir, chosen);
  return chosen;
}

/**
 * The words of a filing that failed: what was filed and what was not, when it got that far. PURE.
 * @param err what was thrown
 * @param tickets the run's tickets
 * @param made the keys filed, by ref
 */
function failureOf(err: unknown, tickets: readonly WrittenTicket[], made: Made): string {
  const reason = `the board could not file its tickets: ${String((err as Error).message ?? err).split("\n")[0]}`;
  if (made.size === 0) return reason;
  const left = tickets.filter(({ ref }) => !made.has(ref)).map(({ title }) => `"${title}"`);
  return `${reason}. Filed ${[...made.values()].join(", ")}; ${left.length === 0 ? "each ticket is filed, and a relation or a file may be missing" : `not filed: ${left.join(", ")}`}`;
}

/**
 * The tickets parents first, each with every name it uses found, and the ids already chosen for them. THROWS before anything is created when a name, a file or an operation the tracker needs is not there.
 * @param filing what filing needs
 */
async function checked(filing: Filing): Promise<Checked> {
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
async function resolvedInOrder(filer: RunFiling, ordered: readonly WrittenTicket[], team: string | null): Promise<Ready[]> {
  const resolved = new Map<string, ResolvedRunTicket>();
  for (const ticket of ordered) resolved.set(ticket.ref, await filer.resolve(asked(ticket, team ?? resolved.get(ticket.parent ?? "")?.team ?? null)));
  return ordered.map((ticket) => ({ ticket, resolved: resolved.get(ticket.ref)! }));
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
    const above = byRef.get(parent ?? "");
    return above === undefined ? 0 : depth(above) + 1;
  };
  return [...tickets].sort((a, b) => depth(a) - depth(b));
}

/**
 * File one ticket under its recorded id, and add its key to the run's created record.
 * @param dir the run's folder
 * @param filer the tracker's filing
 * @param next what to file
 * @param next.ticket the ticket as the run wrote it
 * @param next.resolved the ticket with its names found
 * @param next.ids the ids chosen so far, by ref
 */
async function filedOnce(dir: string, filer: RunFiling, { ticket, resolved, ids }: Ready & Readonly<{ ids: Ids }>): Promise<string> {
  const id = ids[ticket.ref];
  const parentId = ticket.parent === null || isExistingKey(ticket.parent) ? null : ids[ticket.parent];
  const { key } = await filer.create(resolved, { id, parentId });
  const recorded = readCreatedKeys(dir);
  if (recorded === null) throw new Error(`${key} was filed, and ${CREATED_FILE} cannot be read`);
  if (!recorded.includes(key)) appendFileSync(join(dir, CREATED_FILE), createdLine(key, id));
  return key;
}

/**
 * The ids recorded for this run's tickets, none before the first create. THROWS when the record is there and is not one: filing again could file a ticket twice.
 * @param dir the run's folder
 */
function readIds(dir: string): Ids {
  const path = join(dir, FILING_FILE);
  if (!existsSync(path)) return {};
  const ids: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof ids !== "object" || ids === null || Array.isArray(ids)) throw new Error(`${FILING_FILE} is not the record of the ids`);
  return ids as Ids;
}

/**
 * Write the record whole, so a board that stops here leaves the old one or the new one. The temporary file is made new: a link a run left there is removed, not followed.
 * @param dir the run's folder
 * @param ids the ids by ref
 */
function writeIds(dir: string, ids: Ids): void {
  const temporary = join(dir, `${FILING_FILE}.tmp`);
  rmSync(temporary, { force: true });
  writeFileSync(temporary, `${JSON.stringify(ids)}\n`, { flag: "wx" });
  renameSync(temporary, join(dir, FILING_FILE));
}

/**
 * The keys that names stand for: their own, or the key filed for the ref. PURE.
 * @param names ticket keys and refs
 * @param made the keys filed, by ref
 */
const keysFor = (names: readonly string[], made: Made): string[] => names.map((name) => (isExistingKey(name) ? name : made.get(name)!));

/**
 * Record each ticket's blockers and related tickets. Both writes add nothing the tracker already has.
 * @param filing what filing needs
 * @param filing.source the tracker
 * @param filing.tickets the run's tickets
 * @param made the keys filed, by ref
 */
async function relate({ source, tickets }: Filing, made: Made): Promise<void> {
  for (const ticket of tickets) await relateOne(source, made.get(ticket.ref)!, { blockers: keysFor(ticket.blockedBy, made), related: keysFor(ticket.relatedTo, made) });
}

/**
 * Record one ticket's blockers and related tickets.
 * @param source the tracker
 * @param key the ticket
 * @param names what it is related to
 * @param names.blockers the keys that block it
 * @param names.related the keys it is related to
 */
async function relateOne(source: TicketSource, key: string, { blockers, related }: Readonly<{ blockers: readonly string[]; related: readonly string[] }>): Promise<void> {
  if (blockers.length > 0) await source.addBlockers!(key, blockers);
  for (const other of related) await source.link!(key, other, "related");
}

/**
 * Attach each ticket's files. No state moves.
 * @param filing what filing needs
 * @param filing.source the tracker
 * @param filing.dir the run's folder
 * @param filing.tickets the run's tickets
 * @param made the keys filed, by ref
 */
async function attach({ source, dir, tickets }: Filing, made: Made): Promise<void> {
  const folder = join(dir, FILED_DIR);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  for (const { ref, attach: names } of tickets.filter((ticket) => ticket.attach.length > 0)) {
    const key = made.get(ref)!;
    await source.attachPlan!(key, names.map((name) => titledCopy(dir, { key, name })), null);
  }
}

/**
 * A copy of an attached file named `<KEY>-<name>`, since the tracker takes the title from the file's name and `tickets.plan` matches on it.
 * @param dir the run's folder
 * @param file the ticket's key and the file's name
 * @param file.key the ticket's key
 * @param file.name the file's name
 */
function titledCopy(dir: string, { key, name }: Readonly<{ key: string; name: string }>): string {
  const titled = join(dir, FILED_DIR, `${key}-${name}`);
  copyFileSync(join(dir, ATTACH_DIR, name), titled, constants.COPYFILE_EXCL);
  return titled;
}
