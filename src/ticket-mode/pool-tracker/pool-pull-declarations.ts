// @ts-check
import { DEFAULT_KEYWORDS, type Keywords } from "../ticket-source/source.ts";
import { declarationOf } from "../ticket-source/ticket-references.ts";
import { partOfStepOf } from "../board-view/plan-steps.ts";
import { declarationsDue, declare, mergedPullSet, mergedPullUrls, recordDeclared, runPullUrls, type ReadDeclaration } from "../queue/queue-declarations.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { isDeclarationUnread } from "../board-view/declaration-wait.ts";
import { DECLARATION_OVERDUE_MS, mergedSince, recordDeclarationUnread } from "../queue/queue-declaration-unread.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import type { MergedFindings } from "../../plugins/contracts/code-host.ts";

/**
 * Read the bodies of the merged pull requests of each finished run whose bodies are not yet read, and record what they declare, once per run. Run on every sweep after the pull requests' states are
 * read and before anything acts on a merge, so the same sweep acts on what the pull request said. A body the code host cannot read is asked again on the next sweep, and a run whose outcome has `partial` is not acted
 * on until then. A refusal is recorded at once as `declarationUnread`; a null answer says nothing until the read is overdue ({@link recordOverdueDeclarations}). A code host that cannot read a merged pull request at all records `none`, so the outcome stands.
 * The merged pull request's own body decides whether its ticket is complete, since the outcome's `partial` can be wrong.
 * @param ctx the pool's context: its code host, its source and its store
 */
export async function readPullDeclarations(ctx: PoolContext): Promise<void> {
  const keywords = ctx.source.keywords ?? DEFAULT_KEYWORDS;
  for (const entry of declarationsDue(ctx.store.get())) {
    await recordDeclarationOf(ctx, entry, keywords);
  }
}

/**
 * Record as unread each merged run whose declaration is still unread {@link DECLARATION_OVERDUE_MS} after its merge, unless a refusal already did. It reads nothing from the network, so it is run before anything that can hang.
 * @param ctx the pool's context: its clock and its store
 */
export function recordOverdueDeclarations(ctx: PoolContext): void {
  const now = ctx.now();
  const queue = ctx.store.get();
  for (const entry of queue.entries) {
    if (!isOverdue(queue, entry, now)) continue;
    update(ctx, (current) => recordDeclarationUnread(current, entry.ticket.key, { why: overdueWhy(entry), now }));
  }
}

/** Whether the declaration of `entry`, a run of `queue`, is unread, with no record of it yet, and overdue at `now`. PURE. */
function isOverdue(queue: Queue, entry: Entry, now: number): boolean {
  if (!isDeclarationUnread(entry) || entry.declarationUnread !== undefined) return false;
  return now - (mergedSince(queue, entry) ?? now) >= DECLARATION_OVERDUE_MS;
}

/** Why the overdue read of `entry` has not happened: a linked pull request still open holds it back ({@link declarationsDue}), or the code host has given no body. PURE. */
function overdueWhy(entry: Entry): string {
  const open = runPullUrls(entry).filter((url) => entry.pullStates?.[url] === "open");
  if (open.length > 0) return `${open.map(pullLabel).join(", ")}, which the tracker links to the ticket, is still open and holds the read back`;
  return `the code host has not given the merged body in ${DECLARATION_OVERDUE_MS / 60_000} minutes`;
}

async function recordDeclarationOf(ctx: PoolContext, entry: Entry, keywords: Keywords): Promise<void> {
  const { codeHost, store } = ctx;
  const key = entry.ticket.key;
  const onRefusal = (why: string): void => update(ctx, (queue) => recordDeclarationUnread(queue, key, { why, now: ctx.now() }));
  const read = codeHost.readMergedFindings === undefined ? [] : await readBodies(entry, { readFindings: codeHost.readMergedFindings.bind(codeHost), onRefusal });
  if (read === null) return;
  const declared = declare(read.map(({ url, body }): ReadDeclaration => ({ url, declaration: declarationOf(body, key, keywords), partOf: partOfStepOf(body) })), runPullUrls(entry).length, mergedPullSet(entry));
  update(ctx, (queue) => recordDeclared(queue, key, { declared, closing: keywords.closing }));
  const overruled = store.get().entries.find((e) => e.ticket.key === key)?.partialOverruled;
  if (overruled !== undefined) log(`${key}: ${overruled.urls.map(pullLabel).join(", ")} said ${overruled.pull}, but its outcome said ${overruled.outcome === null ? "nothing remains" : `Partial: ${overruled.outcome}`}; the board followed the pull request`);
}

/** How a body is read: the findings of a merged pull request by its web address, null when they cannot be read, and what is told of a read that was refused. */
type BodyReads = Readonly<{ readFindings: (url: string) => Promise<MergedFindings | null>; onRefusal: (why: string) => void }>;

/**
 * The body of each merged pull request of `entry`, or null when any could not be read, which is asked again on the next sweep.
 * @param entry the finished run whose merged pull requests are read
 * @param reads how a body is read
 */
async function readBodies(entry: Entry, reads: BodyReads): Promise<{ url: string; body: string }[] | null> {
  const read: { url: string; body: string }[] = [];
  for (const url of mergedPullUrls(entry)) {
    const body = await readBody({ entry, url, reads });
    if (body !== null) read.push(body);
    else return null;
  }
  return read;
}

async function readBody({ entry, url, reads }: { entry: Entry; url: string; reads: BodyReads }): Promise<{ url: string; body: string } | null> {
  try {
    return await bodyOfFindings(url, reads.readFindings);
  } catch (err) {
    sayRefused({ entry, url, reads }, err);
    return null;
  }
}

/** Says in the log that the read of `url` for `entry` was refused with `err`, and tells `reads` its first line. */
function sayRefused({ entry, url, reads }: { entry: Entry; url: string; reads: BodyReads }, err: unknown): void {
  const [why] = messageOf(err).split("\n");
  log(`${entry.ticket.key}: what ${url} declared could not be read, and is asked again at the next refresh: ${why}`);
  reads.onRefusal(why);
}

async function bodyOfFindings(url: string, readFindings: (url: string) => Promise<MergedFindings | null>): Promise<{ url: string; body: string } | null> {
  const found = await readFindings(url);
  if (found === null) return null;
  return { url, body: found.body };
}
