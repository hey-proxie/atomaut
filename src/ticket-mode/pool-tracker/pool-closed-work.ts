/** Nothing here deletes a branch. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { ClosedWork } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { CLOSED_PULLS_DIR, closedWorkMarkdown, commentOf, isClosedWorkRecord, recordName, recordOf } from "../brief-text/closed-work.ts";
import type { ClosedWorkRecord } from "../brief-text/closed-work.types.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, isGone, postOnTicket } from "../missing-tickets/post.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { ClosedFiles, ClosedWorkContext, CodeHostAnswer, CommentingContext, Held, RecordedPull } from "./pool-closed-work.types.ts";

/** The most closed pull requests one refresh reads and posts: each is a read of the code host and a comment, so a long backlog is worked through over several refreshes. */
const MAX_PER_REFRESH = 10;

/**
 * The `.json` and the `.md` of the pull request at `url` on ticket `key`. The next run's brief reads these two files from the ticket's folder.
 * @param context the pool's context, whose settings give the ticket's folder
 * @param key the ticket's key
 * @param url the pull request's address
 */
const filesOf = (context: PoolContext, key: string, url: string): ClosedFiles => {
  const base = join(ticketDirectory(context.settings, key), CLOSED_PULLS_DIR, recordName(url));
  return { json: `${base}.json`, md: `${base}.md` };
};

/**
 * Whether the run's own record of a pull request's state says it merged, or its ticket is finished in the tracker (no next run is made for it): there is nothing left to notice. PURE.
 * @param entry the run that holds the pull request
 * @param url the pull request's address
 */
const isSettled = (entry: Entry, url: string): boolean => entry.pullStates?.[url] === "merged" || SETTLED.has(entry.trackerState ?? "");

/** Whether the code host of `context` reads what a closed pull request held. */
const canReadClosedWork = (context: PoolContext): context is ClosedWorkContext => hasFeatures(context.codeHost, "readClosedWork");

/** Whether the tracker of `context` can post a comment. */
const canComment = (context: PoolContext): context is CommentingContext => hasFeatures(context.source, "comment");

/** Whether the work of the held pull request `pull` is on record. PURE. */
const isRecorded = (pull: Held): pull is RecordedPull => pull.record !== null;

/** The pools whose sweep is running now: two refreshes that overlap must not both post a pull request's comment. */
const sweeping = new WeakSet<PoolContext>();

/**
 * List, keep and post the work of each pull request the board holds that was closed without merging. A record whose comment did not post gets the comment again, with no tracker read and no second record. A code host
 * that reads no closed work lists nothing. Never throws: a refresh goes on past it. It covers every run that holds a pull request in any phase, since a pull request can be closed while its run is still running.
 * @param context the pool's context, which gives the code host, the store and the board's state folder
 */
export async function recordClosedWork(context: PoolContext): Promise<void> {
  if (!canReadClosedWork(context) || sweeping.has(context)) return;
  sweeping.add(context);
  const swept = await attemptAsync(() => sweepHeldPulls(context));
  if (swept.ok) readAnswered(context, "closed-work");
  else readMissed(context, { key: "closed-work", service: "github", words: `closed pull requests could not be listed, and are asked about again at the next refresh: ${messageOf(swept.error)}`, undone: "the work of closed pull requests is not kept" });
  sweeping.delete(context);
}

/**
 * Post the comments still owed for held pull requests, then keep the work of the closed ones.
 * @param context the pool's context, whose store, settings and code host the sweep reads
 */
async function sweepHeldPulls(context: ClosedWorkContext): Promise<void> {
  const held = heldPulls(context);
  const guard = boardGuard(context.settings.stateDir, context.now);
  const unposted = held.filter(isRecorded).filter(({ key }) => !isGone(guard, key)).slice(0, MAX_PER_REFRESH);
  for (const pull of unposted) await post(context, pull, pull.record);
  const closed = await closedAmong(context, held.filter(({ record: kept }) => kept === null));
  for (const pull of closed.slice(0, MAX_PER_REFRESH)) await keepClosedWork(context, pull);
}

/**
 * Which of `held` are closed. A run's own record of its pull requests' states, which this refresh's ordinary read made for the finished runs, is used as it stands; only the pull requests it holds no state for (a run
 * that is still running) are asked of the tracker, for all their tickets in one request. A tracker that cannot be asked says none of those.
 * @param context the pool's context, which gives the tracker to ask
 * @param held the pull requests the sweep holds that have no posted record
 */
async function closedAmong(context: PoolContext, held: readonly Held[]): Promise<Held[]> {
  const unknown = held.filter(({ known }) => known === undefined);
  let states: ReadonlyMap<string, Readonly<Record<string, PullState>>> = new Map();
  if (unknown.length > 0 && context.source.pullStates !== undefined) {
    try {
      states = await context.source.pullStates([...new Set(unknown.map(({ key }) => key))]);
    } catch (error) {
      void error;
    }
  }
  return held.filter(({ key, url, known }) => (known ?? states.get(key)?.[url]) === "closed");
}

/**
 * Post a record's comment, and mark the record posted once it is. A refusal is said, and the comment is posted again at the next refresh.
 * The comment posts after the record is written, and the record is marked posted last, so a comment that fails never makes a second record.
 * @param context the pool's context, which gives the code host and the ticket's comment
 * @param held the pull request, with its ticket's key
 * @param record the record whose comment is posted
 */
async function post(context: PoolContext, held: Held, record: ClosedWorkRecord): Promise<void> {
  if (!canComment(context)) return;
  if (await isCommentPosted(context, held, record)) writeRecord(context, held, { ...record, posted: true });
}

/**
 * Whether the record's comment is on the ticket. A refusal is logged, and false is returned.
 * @param context the pool's context, which gives the code host and the ticket's comment
 * @param held the pull request, with its ticket's key
 * @param record the record whose comment is posted
 */
async function isCommentPosted(context: CommentingContext, held: Held, record: ClosedWorkRecord): Promise<boolean> {
  try {
    const posted = await postOnTicket(boardGuard(context.settings.stateDir, context.now), held.key, () => context.source.comment(held.key, commentOf(record)));
    return posted !== GONE;
  } catch (error) {
    log(errorLine(`${held.key}: the work of closed pull request #${record.number} could not be posted as a comment, and is posted again at the next refresh: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: held.key }));
    return false;
  }
}

/**
 * Write a record and its list: the list first, so a record is never there without the list a brief names.
 * @param context the pool's context, whose settings give the ticket's folder
 * @param pull the pull request held, with its ticket
 * @param pull.key the ticket's key
 * @param pull.url the pull request's address
 * @param record the record to write
 */
function writeRecord(context: PoolContext, { key, url }: Held, record: ClosedWorkRecord): void {
  const { json, md } = filesOf(context, key, url);
  mkdirSync(join(ticketDirectory(context.settings, key), CLOSED_PULLS_DIR), { recursive: true });
  writeFileSync(md, closedWorkMarkdown(record));
  writeFileSync(json, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Read what a closed pull request held, keep it, and post it. A read the code host cannot make writes nothing.
 * @param context the pool's context, which gives the code host and the ticket's folder
 * @param held the closed pull request, with its ticket's key
 */
async function keepClosedWork(context: ClosedWorkContext, held: Held): Promise<void> {
  const { key, url } = held;
  const work = await readWork(context, key, url);
  if (work === null) return;
  const made = recordOf(work);
  writeRecord(context, held, made);
  log(`${key}: ${url} closed without merging; ${made.kind === "unique" ? `${made.commits.length} commit(s) are not on ${made.base}` : `everything it held is on ${made.base}`}`);
  if (!canComment(context)) log(`${key}: this tracker cannot post a comment, so the closed pull request's work is in ${filesOf(context, key, url).md} alone`);
  await post(context, held, made);
}

/**
 * What the code host reads of a closed pull request, or null for "could not ask": told to the rule of repeated reads, and asked again at the next refresh.
 * @param context the pool's context, which gives the code host
 * @param key the ticket's key, for the log line
 * @param url the closed pull request's address
 */
async function readWork(context: ClosedWorkContext, key: string, url: string): Promise<ClosedWork | null> {
  const { work, why } = await askCodeHost(context, url);
  const read = `closed-work ${url}`;
  if (work === null) readMissed(context, { key: read, service: "github", words: `${key}: what closed pull request ${url} held could not be read, and is asked again at the next refresh: ${why}`, undone: "the work of closed pull requests is not kept" });
  else readAnswered(context, read);
  return work;
}

/**
 * The code host's read of a closed pull request, with the reason it gave when it threw.
 * @param context the pool's context, which gives the code host
 * @param url the closed pull request's address
 */
async function askCodeHost(context: ClosedWorkContext, url: string): Promise<CodeHostAnswer> {
  try {
    return { work: await context.codeHost.readClosedWork(url), why: "the code host did not answer" };
  } catch (error) {
    return { work: null, why: messageOf(error) };
  }
}

/**
 * The pull requests the queue holds that the sweep still has to deal with: each once, though two runs of a ticket may name it.
 * @param context the pool's context, whose store lists the runs
 */
function heldPulls(context: PoolContext): Held[] {
  const seen = new Set<string>();
  return context.store.get().entries.flatMap((entry) => pullsOf(entry).flatMap(({ url }): Held[] => {
    const key = entry.ticket.key;
    const id = `${key} ${url}`;
    if (seen.has(id) || isSettled(entry, url)) return [];
    seen.add(id);
    const record = readRecord(filesOf(context, key, url).json);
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
