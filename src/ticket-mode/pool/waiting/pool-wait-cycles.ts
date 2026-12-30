// @ts-check

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt, attemptAsync } from "../../../lib/attempt.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { waitCycles } from "../../board-view/waits/wait-cycles.ts";
import type { WaitCycle } from "../../board-view/waits/wait-cycles.types.ts";
import { boardGuard } from "../../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../../missing-tickets/post.ts";
import { POLL_EVERY_MS } from "../../wait-on/wait-watch.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf } from "../pool-state.ts";
import type { DueCycle, Ledger, Notice, Pass, PassParts, RefusedNotice, ReleaseGiven, Told } from "./pool-wait-cycles.types.ts";
import { noticeOfCycle } from "./pool-wait-cycles/cycle-notice.ts";

/** The record's file in the state folder. */
const LEDGER_FILE = "wait-cycles.json";

const ledgers = new WeakMap<PoolContext, Ledger>();

const ledgerPath = (context: PoolContext): string => join(context.settings.stateDir, "tickets", LEDGER_FILE);

const ledgerOf = (context: PoolContext): Ledger => {
  const held = ledgers.get(context) ?? { told: new Map(Object.entries(readTold(context))), pending: new Map(), awaiting: new Map(), refusedLogged: new Set() };
  ledgers.set(context, held);
  return held;
};

/**
 * The record on disk, or an empty one when there is none or it cannot be read, which is said.
 * @param context the pool's context, whose state folder holds the record
 */
function readTold(context: PoolContext): Record<string, Told> {
  const path = ledgerPath(context);
  return existsSync(path) ? readRecord(path) : {};
}

/**
 * The record in the file, or an empty one when it cannot be read, which is said.
 * @param path the record's file
 */
function readRecord(path: string): Record<string, Told> {
  try {
    const told: unknown = JSON.parse(readFileSync(path, "utf8")).told;
    return typeof told === "object" && told !== null ? (told as Record<string, Told>) : {};
  } catch (error) {
    log(`${path} could not be read (${messageOf(error)}), so the wait cycles it recorded may be told again`);
    return {};
  }
}

/**
 * Whether the pass has anything to do about wait cycles: one is found, one was told and may have cleared, or a notice is waiting to be posted.
 * @param context the pool's context
 * @param found the wait cycles the pass found
 */
export function isWaitCyclesDue(context: PoolContext, found: readonly WaitCycle[]): boolean {
  const ledger = ledgerOf(context);
  return found.length > 0 || ledger.told.size > 0 || ledger.pending.size > 0 || ledger.awaiting.size > 0;
}

/**
 * Tell the chairman's session of the wait cycles one pass found, once each. `before` is what the pass found first, `released` the runs it let go, and `unfinished` the runs it meant to release and could not yet: a
 * cycle with one of them is told on a later pass, even if it has cleared by then, but only when the board released a run of it meanwhile. A cycle that is still there after the pass and is made of blocker relations alone goes to the
 * planner; any other that is still there, or one on a machine with no planner, says a person must break it. The comment is posted once the board has done what it can, so a workspace herdr would not close is told on the tick after it closes. The planner is asked before the comment is posted, so the comment says what the board did, and only once, since a round already under way is not started again.
 * Notices the tracker refused earlier are posted again first.
 * @param context the pool's context
 * @param before the wait cycles the pass found before it acted
 * @param given the keys of the runs the pass released and of the runs it meant to release and could not yet
 * @param given.released the keys of the runs the pass released
 * @param given.unfinished the keys of the runs it meant to release and could not yet
 */
export async function tellWaitCycles(context: PoolContext, before: readonly WaitCycle[], given: ReleaseGiven): Promise<void> {
  const { released, unfinished } = given;
  const ledger = ledgerOf(context);
  const after = waitCycles(context.store.get().entries);
  await repostRefused(context, ledger);
  await tellPassCycles(context, ledger, { before, released, unfinished, after });
  forgetCleared(context, ledger, new Set([...before, ...after, ...ledger.awaiting.values()].map(({ id }) => id)));
}

/**
 * Post again the notices the tracker refused, once their retry time has come.
 * @param context the pool's context
 * @param ledger what the board remembers of the cycles it told
 */
async function repostRefused(context: PoolContext, ledger: Ledger): Promise<void> {
  const pendingNow = ledger.pending.values().toArray();
  for (const { notice, retryAt } of pendingNow) if (context.now() >= retryAt) await post(context, ledger, notice);
}

/**
 * Tell each cycle the pass found, or carried from an earlier pass, in turn.
 * @param context the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param pass what the pass found and did
 * @param pass.before the wait cycles the pass found before it acted
 * @param pass.released the keys of the runs the pass released
 * @param pass.unfinished the keys of the runs it meant to release and could not yet
 * @param pass.after the wait cycles the pass found after it acted
 */
async function tellPassCycles(context: PoolContext, ledger: Ledger, pass: PassParts): Promise<void> {
  const found = new Set(pass.before.map(({ id }) => id));
  const earlier = ledger.awaiting.values().filter(({ id }) => !found.has(id)).toArray();
  const judged: Pass = { released: pass.released, unfinished: pass.unfinished, found, after: pass.after };
  for (const cycle of [...pass.before, ...earlier]) {
    const notice = noticeDue(context, { ledger, cycle, pass: judged });
    if (notice !== null) await post(context, ledger, notice);
  }
}

/**
 * The notice a cycle is due, or null when it waits on a release still unfinished (it is kept in the awaiting set), or was told already, or cleared by itself.
 * @param context the pool's context
 * @param due the wait cycle to judge, with the ledger and what the pass found and did
 * @param due.ledger what the board remembers of the cycles it told
 * @param due.cycle the wait cycle to judge
 * @param due.pass what the pass found and did
 */
function noticeDue(context: PoolContext, due: DueCycle): Notice | null {
  const { ledger, cycle, pass } = due;
  if (cycle.keys.some((key) => pass.unfinished.has(key))) {
    ledger.awaiting.set(cycle.id, cycle);
    return null;
  }
  ledger.awaiting.delete(cycle.id);
  const isClearedByItself = !pass.found.has(cycle.id) && cycle.keys.every((key) => !pass.released.has(key));
  if (isClearedByItself || ledger.told.has(cycle.id) || ledger.pending.has(cycle.id)) return null;
  return noticeOfCycle(context, cycle, pass);
}

/**
 * Drop from the record the cycles that neither pass found: when one forms again it is told again.
 * @param context the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param alive the ids of the cycles the passes still find
 */
function forgetCleared(context: PoolContext, ledger: Ledger, alive: ReadonlySet<string>): void {
  const cleared = ledger.told.keys().filter((id) => !alive.has(id)).toArray();
  if (cleared.length === 0) return;
  for (const id of cleared) ledger.told.delete(id);
  writeTold(context, ledger.told);
}

/**
 * Write the record whole, saying so when it cannot be written: the cycles it holds are then told again after a restart.
 * @param context the pool's context
 * @param told the cycles told, by id
 */
function writeTold(context: PoolContext, told: ReadonlyMap<string, Told>): void {
  const path = ledgerPath(context);
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ told: Object.fromEntries(told) })}\n`);
  });
  if (!written.ok) log(`${path} could not be written (${messageOf(written.error)}), so a restart tells these wait cycles again`);
}

/**
 * Post a notice on its ticket and record it told, or say once that the tracker refused it and keep it for the next tick. A tracker with no `comment` gets the log line only, and the cycle is marked told.
 * The record of what was told, `tickets/wait-cycles.json`, is written whole after the tracker accepts the comment, so a refused one is tried again on the next tick.
 * @param context the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param notice the notice to post
 */
async function post(context: PoolContext, ledger: Ledger, notice: Notice): Promise<void> {
  const posted = await attemptAsync(() => postComment(context, notice));
  if (!posted.ok) {
    refuseNotice(context, { ledger, notice, error: posted.error });
    return;
  }
  log(`${notice.on}: ${notice.body}${posted.value}`);
  ledger.pending.delete(notice.id);
  ledger.refusedLogged.delete(notice.id);
  ledger.told.set(notice.id, { at: context.now(), on: notice.on });
  writeTold(context, ledger.told);
}

/**
 * Keep a notice the tracker refused to post again on the next tick, and say once why it was refused.
 * @param context the pool's context
 * @param refusal the notice, the ledger it is kept in, and why the tracker refused it
 * @param refusal.ledger what the board remembers of the cycles it told
 * @param refusal.notice the notice the tracker refused
 * @param refusal.error what the tracker threw
 */
function refuseNotice(context: PoolContext, refusal: RefusedNotice): void {
  const { ledger, notice, error } = refusal;
  ledger.pending.set(notice.id, { notice, retryAt: context.now() + POLL_EVERY_MS });
  if (!ledger.refusedLogged.has(notice.id)) log(`${notice.on}: the tracker refused the wait cycle comment (${messageOf(error)}), so the board asks again on every pass`);
  ledger.refusedLogged.add(notice.id);
}

/**
 * Send the notice to the tracker's comment on its ticket. Returns what the log adds to the notice: why it is not said on the tracker, or nothing.
 * @param context the pool's context
 * @param notice the notice to post
 */
async function postComment(context: PoolContext, notice: Notice): Promise<string> {
  const { now, source } = context;
  if (!hasFeatures(source, "comment")) return " (this tracker cannot post comments, so the board's log is all that says it)";
  const comment = () => source.comment(notice.on, notice.body);
  const posted = await postOnTicket(boardGuard(context.settings.stateDir, now), notice.on, comment);
  return posted === GONE ? " (the tracker has no such ticket, or it is archived, so the board's log is all that says it)" : "";
}
