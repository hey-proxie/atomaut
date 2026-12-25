/** Nothing here deletes a branch. */
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, isGone, postOnTicket } from "../missing-tickets/post.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log, messageOf } from "../pool/pool-state.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { CLOSED_PULLS_DIR, closedWorkMarkdown, commentOf, isClosedWorkRecord, recordName, recordOf } from "../brief-text/closed-work.ts";
import type { ClosedWork } from "../../plugins/contracts/code-host.types.ts";
import { SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PullState } from "../ticket-source/source.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import type { ClosedWorkRecord } from "../brief-text/closed-work.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** The most closed pull requests one refresh reads and posts: each is a read of the code host and a comment, so a long backlog is worked through over several refreshes. */
const MAX_PER_REFRESH = 10;

/**
 * The `.json` and the `.md` of the pull request at `url` on ticket `key`. The next run's brief reads these two files from the ticket's folder.
 * @param ctx the pool's context, whose settings give the ticket's folder
 * @param key the ticket's key
 * @param url the pull request's address
 */
const filesOf = (ctx: PoolContext, key: string, url: string): { json: string; md: string } => {
  const base = join(ticketDir(ctx.settings, key), CLOSED_PULLS_DIR, recordName(url));
  return { json: `${base}.json`, md: `${base}.md` };
};

/** A pull request a run holds that has no posted record yet, with its ticket's key and the record it has, if any. */
type Held = Readonly<{ key: string; url: string; record: ClosedWorkRecord | null; known: PullState | undefined }>;

/**
 * Whether the run's own record of a pull request's state says it merged, or its ticket is finished in the tracker (no next run is made for it): there is nothing left to notice. PURE.
 * @param entry the run that holds the pull request
 * @param url the pull request's address
 */
const settled = (entry: Entry, url: string): boolean => entry.pullStates?.[url] === "merged" || SETTLED.has(entry.trackerState ?? "");

/** The pull requests whose unreadable work the pool has already said so of, so a pull request that stays unreadable (a base branch that was deleted) is said once and not at every refresh. */
const unreadable = new WeakMap<PoolContext, Set<string>>();

/** The pools whose sweep is running now: two refreshes that overlap must not both post a pull request's comment. */
const sweeping = new WeakSet<PoolContext>();

/**
 * List, keep and post the work of each pull request the board holds that was closed without merging. A record whose comment did not post gets the comment again, with no tracker read and no second record. A code host
 * that reads no closed work lists nothing. Never throws: a refresh goes on past it. It covers every run that holds a pull request in any phase, since a pull request can be closed while its run is still running.
 * @param ctx the pool's context, which gives the code host, the store and the board's state folder
 */
export async function recordClosedWork(ctx: PoolContext): Promise<void> {
  if (ctx.codeHost.readClosedWork === undefined || sweeping.has(ctx)) return;
  sweeping.add(ctx);
  const swept = await attemptAsync(() => sweepHeldPulls(ctx));
  if (!swept.ok) log(`closed pull requests could not be listed, and are asked about again at the next refresh: ${messageOf(swept.error)}`);
  sweeping.delete(ctx);
}

/**
 * Post the comments still owed for held pull requests, then keep the work of the closed ones.
 * @param ctx the pool's context, whose store, settings and code host the sweep reads
 */
async function sweepHeldPulls(ctx: PoolContext): Promise<void> {
  const held = heldPulls(ctx);
  const guard = boardGuard(ctx.settings.stateDir, ctx.now);
  const unposted = held.filter(({ key, record: kept }) => kept !== null && !isGone(guard, key)).slice(0, MAX_PER_REFRESH);
  for (const pull of unposted) await post(ctx, pull, pull.record!);
  const closed = await closedAmong(ctx, held.filter(({ record: kept }) => kept === null));
  for (const pull of closed.slice(0, MAX_PER_REFRESH)) await keepClosedWork(ctx, pull);
}

/**
 * Which of `held` are closed. A run's own record of its pull requests' states, which this refresh's ordinary read made for the finished runs, is used as it stands; only the pull requests it holds no state for (a run
 * that is still running) are asked of the tracker, for all their tickets in one request. A tracker that cannot be asked says none of those.
 * @param ctx the pool's context, which gives the tracker to ask
 * @param held the pull requests the sweep holds that have no posted record
 */
async function closedAmong(ctx: PoolContext, held: readonly Held[]): Promise<Held[]> {
  const unknown = held.filter(({ known }) => known === undefined);
  let states: ReadonlyMap<string, Readonly<Record<string, PullState>>> = new Map();
  if (unknown.length > 0 && ctx.source.pullStates !== undefined) {
    try {
      states = await ctx.source.pullStates([...new Set(unknown.map(({ key }) => key))]);
    } catch (err) {
      void err;
    }
  }
  return held.filter(({ key, url, known }) => (known ?? states.get(key)?.[url]) === "closed");
}

/**
 * Post a record's comment, and mark the record posted once it is. A refusal is said, and the comment is posted again at the next refresh.
 * The comment posts after the record is written, and the record is marked posted last, so a comment that fails never makes a second record.
 * @param ctx the pool's context, which gives the code host and the ticket's comment
 * @param held the pull request, with its ticket's key
 * @param record the record whose comment is posted
 */
async function post(ctx: PoolContext, held: Held, record: ClosedWorkRecord): Promise<void> {
  if (ctx.source.comment === undefined) return;
  if (await postComment(ctx, held, record)) writeRecord(ctx, held, { ...record, posted: true });
}

/**
 * Whether the record's comment is on the ticket. A refusal is logged, and false is returned.
 * @param ctx the pool's context, which gives the code host and the ticket's comment
 * @param held the pull request, with its ticket's key
 * @param record the record whose comment is posted
 */
async function postComment(ctx: PoolContext, held: Held, record: ClosedWorkRecord): Promise<boolean> {
  try {
    const posted = await postOnTicket(boardGuard(ctx.settings.stateDir, ctx.now), held.key, () => ctx.source.comment!(held.key, commentOf(record)));
    return posted !== GONE;
  } catch (err) {
    log(errorLine(`${held.key}: the work of closed pull request #${record.number} could not be posted as a comment, and is posted again at the next refresh: ${messageOf(err)}`, { code: "tracker-comment-failed", ticket: held.key }));
    return false;
  }
}

/**
 * Write a record and its list: the list first, so a record is never there without the list a brief names.
 * @param ctx the pool's context, whose settings give the ticket's folder
 * @param pull the pull request held, with its ticket
 * @param pull.key the ticket's key
 * @param pull.url the pull request's address
 * @param record the record to write
 */
function writeRecord(ctx: PoolContext, { key, url }: Held, record: ClosedWorkRecord): void {
  const { json, md } = filesOf(ctx, key, url);
  mkdirSync(join(ticketDir(ctx.settings, key), CLOSED_PULLS_DIR), { recursive: true });
  writeFileSync(md, closedWorkMarkdown(record));
  writeFileSync(json, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Read what a closed pull request held, keep it, and post it. A read the code host cannot make writes nothing.
 * @param ctx the pool's context, which gives the code host and the ticket's folder
 * @param held the closed pull request, with its ticket's key
 */
async function keepClosedWork(ctx: PoolContext, held: Held): Promise<void> {
  const { key, url } = held;
  const work = await readWork(ctx, key, url);
  if (work === null) return;
  const made = recordOf(work);
  writeRecord(ctx, held, made);
  log(`${key}: ${url} closed without merging; ${made.kind === "unique" ? `${made.commits.length} commit(s) are not on ${made.base}` : `everything it held is on ${made.base}`}`);
  if (ctx.source.comment === undefined) log(`${key}: this tracker cannot post a comment, so the closed pull request's work is in ${filesOf(ctx, key, url).md} alone`);
  await post(ctx, held, made);
}

/**
 * What the code host reads of a closed pull request, or null for "could not ask": said once for each pull request, and asked again at the next refresh.
 * @param ctx the pool's context, which gives the code host
 * @param key the ticket's key, for the log line
 * @param url the closed pull request's address
 */
async function readWork(ctx: PoolContext, key: string, url: string): Promise<ClosedWork | null> {
  const { work, why } = await askCodeHost(ctx, url);
  const said = unreadable.get(ctx) ?? new Set<string>();
  unreadable.set(ctx, said);
  if (work !== null) said.delete(url);
  else if (!said.has(url)) {
    said.add(url);
    log(`${key}: what closed pull request ${url} held could not be read, and is asked again at the next refresh: ${why}`);
  }
  return work;
}

/**
 * The code host's read of a closed pull request, with the reason it gave when it threw.
 * @param ctx the pool's context, which gives the code host
 * @param url the closed pull request's address
 */
async function askCodeHost(ctx: PoolContext, url: string): Promise<{ work: ClosedWork | null; why: string }> {
  try {
    return { work: await ctx.codeHost.readClosedWork!(url), why: "the code host did not answer" };
  } catch (err) {
    return { work: null, why: messageOf(err) };
  }
}

/**
 * The pull requests the queue holds that the sweep still has to deal with: each once, though two runs of a ticket may name it.
 * @param ctx the pool's context, whose store lists the runs
 */
function heldPulls(ctx: PoolContext): Held[] {
  const seen = new Set<string>();
  return ctx.store.get().entries.flatMap((entry) => pullsOf(entry).flatMap(({ url }): Held[] => {
    const key = entry.ticket.key;
    const id = `${key} ${url}`;
    if (seen.has(id) || settled(entry, url)) return [];
    seen.add(id);
    const record = readRecord(filesOf(ctx, key, url).json);
    return record?.posted === true ? [] : [{ key, url, record, known: entry.pullStates?.[url] }];
  }));
}

/**
 * The record at `path`, or null when none is there or it cannot be read: an unreadable record is asked about again, as one that was never written, and is rewritten from the code host's own read.
 * @param path the record's `.json` file
 */
function readRecord(path: string): ClosedWorkRecord | null {
  try {
    const found = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
    return isClosedWorkRecord(found) ? found : null;
  } catch (error) {
    void error;
    return null;
  }
}
