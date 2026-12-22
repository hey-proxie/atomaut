// @ts-check
// module: the board files the tickets a new-ticket run wrote (HEY-285): every name checked before the first ticket, each ticket filed once across a restart, then its relations and files
//
// CHECKED, THEN CREATED. A team, project, label or named ticket the tracker has none of files nothing. Before each create the ticket's `ref` and a fresh UUID go to `filing.json`, and the ticket is created under that
// UUID, so a board that restarts part way repeats the same calls and each ticket is filed once. Each key also goes to the run's created record, which the board's checks and its retry rule already read.
import { randomUUID } from "node:crypto";
import { appendFileSync, constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
export type Filed = Readonly<{ keys: readonly string[]; problem: string | null; attempted: boolean }>;

type Ids = Record<string, string>;
type Made = Map<string, string>;

/** File the tickets of `filing` through the tracker's {@link RunFiling}. Never throws: what went wrong is `problem`, naming what was filed and what was not. */
export async function fileRunTickets(filing: Filing): Promise<Filed> {
  const made: Made = new Map();
  let attempted = false;
  try {
    const ready = await checked(filing);
    for (const { ticket, resolved } of ready.tickets) {
      if (filing.stopped()) return { keys: [...made.values()], problem: null, attempted };
      attempted = true;
      made.set(ticket.ref, await filedOnce(filing, { ticket, resolved, ids: ready.ids, filer: ready.filer }));
    }
    await relate(filing, made);
    await attach(filing, made);
    return { keys: [...made.values()], problem: null, attempted };
  } catch (err) {
    return { keys: [...made.values()], problem: failureOf(err, filing.tickets, made), attempted };
  }
}

/** The words of a filing that failed on `err`: what was filed and what was not, when it got that far. PURE. */
function failureOf(err: unknown, tickets: readonly WrittenTicket[], made: Made): string {
  const reason = `the board could not file its tickets: ${String((err as Error).message ?? err).split("\n")[0]}`;
  if (made.size === 0) return reason;
  const left = tickets.filter(({ ref }) => !made.has(ref)).map(({ title }) => `"${title}"`);
  return `${reason}. Filed ${[...made.values()].join(", ")}; ${left.length === 0 ? "each ticket is filed, and a relation or a file may be missing" : `not filed: ${left.join(", ")}`}`;
}

/** The tickets parents first, each with every name it uses found, and the ids already chosen for them. THROWS before anything is created when a name, a file or an operation the tracker needs is not there. */
async function checked(filing: Filing): Promise<Readonly<{ tickets: readonly Readonly<{ ticket: WrittenTicket; resolved: ResolvedRunTicket }>[]; ids: Ids; filer: RunFiling }>> {
  const { source, dir, tickets } = filing;
  const filer = source.runFiling;
  if (filer === undefined) throw new Error("this tracker cannot file a run's tickets");
  const missing = attachmentProblem(dir, tickets) ?? lackingOperation(source, tickets);
  if (missing !== null) throw new Error(missing);
  await namedTicketsExist(source, tickets);
  const resolved = new Map<string, ResolvedRunTicket>();
  const ordered = parentsFirst(tickets);
  for (const ticket of ordered) resolved.set(ticket.ref, await filer.resolve(asked(ticket, filing.team ?? (ticket.parent === null ? null : resolved.get(ticket.parent)?.team ?? null))));
  return { tickets: ordered.map((ticket) => ({ ticket, resolved: resolved.get(ticket.ref)! })), ids: readIds(dir), filer };
}

/** What `ticket` asks the tracker to find, filed in `team`. A parent the run files is linked at create, so only an existing one is named. PURE. */
const asked = ({ title, description, priority, project, labels, parent }: WrittenTicket, team: string | null): Parameters<RunFiling["resolve"]>[0] =>
  ({ title, description, priority, project, labels, team, parent: parent !== null && isExistingKey(parent) ? parent : null });

/** The relation or file operation the tickets need and `source` lacks, or null. PURE. */
function lackingOperation(source: TicketSource, tickets: readonly WrittenTicket[]): string | null {
  if (source.addBlockers === undefined && tickets.some(({ blockedBy }) => blockedBy.length > 0)) return "this tracker records no blocker";
  if (source.link === undefined && tickets.some(({ relatedTo }) => relatedTo.length > 0)) return "this tracker relates no tickets";
  return source.attachPlan === undefined && tickets.some(({ attach }) => attach.length > 0) ? "this tracker takes no files" : null;
}

/** THROWS for the first existing ticket a `blockedBy` or `relatedTo` names that the tracker does not hold. A parent is found by `resolve`. */
async function namedTicketsExist(source: TicketSource, tickets: readonly WrittenTicket[]): Promise<void> {
  const keys = new Set(tickets.flatMap(({ blockedBy, relatedTo }) => [...blockedBy, ...relatedTo]).filter(isExistingKey));
  for (const key of keys) {
    if ((await source.read(key)) === null) throw new Error(`the tracker has no ticket ${key}`);
  }
}

/** `tickets` with every ticket after the parent the run files for it. The parents hold no ring (`writtenTicketsOf`). PURE. */
function parentsFirst(tickets: readonly WrittenTicket[]): WrittenTicket[] {
  const byRef = new Map(tickets.map((ticket) => [ticket.ref, ticket]));
  const depth = ({ parent }: WrittenTicket): number => {
    const above = parent === null ? undefined : byRef.get(parent);
    return above === undefined ? 0 : depth(above) + 1;
  };
  return [...tickets].sort((a, b) => depth(a) - depth(b));
}

/** File one ticket under its recorded id, choosing and recording one first, and add its key to the run's created record. */
async function filedOnce({ dir }: Filing, { ticket, resolved, ids, filer }: Readonly<{ ticket: WrittenTicket; resolved: ResolvedRunTicket; ids: Ids; filer: RunFiling }>): Promise<string> {
  const id = ids[ticket.ref] ??= randomUUID();
  writeIds(dir, ids);
  const parentId = ticket.parent === null || isExistingKey(ticket.parent) ? null : ids[ticket.parent];
  const { key } = await filer.create(resolved, { id, parentId });
  const recorded = readCreatedKeys(dir);
  if (recorded === null) throw new Error(`${key} was filed, and ${CREATED_FILE} cannot be read`);
  if (!recorded.includes(key)) appendFileSync(join(dir, CREATED_FILE), createdLine(key, id));
  return key;
}

/** The ids recorded for this run's tickets, none before the first create. THROWS when the record is there and is not one: filing again could file a ticket twice. */
function readIds(dir: string): Ids {
  let text: string;
  try {
    text = readFileSync(join(dir, FILING_FILE), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  const ids: unknown = JSON.parse(text);
  if (typeof ids !== "object" || ids === null || Array.isArray(ids)) throw new Error(`${FILING_FILE} is not the record of the ids`);
  return ids as Ids;
}

/** Write the record whole, so a board that stops here leaves the old one or the new one. The temporary file is made new: a link a run left there is removed, not followed. */
function writeIds(dir: string, ids: Ids): void {
  const temporary = join(dir, `${FILING_FILE}.tmp`);
  rmSync(temporary, { force: true });
  writeFileSync(temporary, `${JSON.stringify(ids)}\n`, { flag: "wx" });
  renameSync(temporary, join(dir, FILING_FILE));
}

/** The keys a ticket's `names` stand for: its own, or the key filed for the ref. PURE. */
const keysFor = (names: readonly string[], made: Made): string[] => names.map((name) => (isExistingKey(name) ? name : made.get(name)!));

/** Record each ticket's blockers and related tickets. Both writes add nothing the tracker already has. */
async function relate({ source, tickets }: Filing, made: Made): Promise<void> {
  for (const { ref, blockedBy, relatedTo } of tickets) {
    const key = made.get(ref)!;
    if (blockedBy.length > 0) await source.addBlockers!(key, keysFor(blockedBy, made));
    for (const other of keysFor(relatedTo, made)) await source.link!(key, other, "related");
  }
}

/** Attach each ticket's files, each copied to `<KEY>-<name>` first, since the tracker takes the title from the file's name and `tickets.plan` matches on it. No state moves. */
async function attach({ source, dir, tickets }: Filing, made: Made): Promise<void> {
  const folder = join(dir, FILED_DIR);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  for (const { ref, attach: names } of tickets) {
    if (names.length === 0) continue;
    const key = made.get(ref)!;
    const files = names.map((name) => {
      const titled = join(folder, `${key}-${name}`);
      copyFileSync(join(dir, ATTACH_DIR, name), titled, constants.COPYFILE_EXCL);
      return titled;
    });
    await source.attachPlan!(key, files, null);
  }
}
