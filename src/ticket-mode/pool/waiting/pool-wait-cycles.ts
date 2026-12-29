// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt, attemptAsync } from "../../../lib/attempt.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { cycleSentence, waitCycles } from "../../board-view/wait-cycles.ts";
import type { WaitCycle, WaitEdge } from "../../board-view/wait-cycles.types.ts";
import { waitersOn } from "../../board-view/waits-on.ts";
import { boardGuard } from "../../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../../missing-tickets/post.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { POLL_EVERY_MS } from "../../wait-on/wait-watch.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf } from "../pool-state.ts";
import { askPlanner, canAskPlanner } from "../standoff/pool-cycle.ts";
import type { DueCycle, Ledger, Left, LeftParts, Notice, NoticeParts, Outcome, Pass, PassParts, RefusedNotice, ReleaseGiven, Told } from "./pool-wait-cycles.types.ts";
import { awaitedWords } from "./wait-relations.ts";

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
 * What the board did about a cycle by lifting the holds above: each holder that waits on the ticket it holds files against, and the ticket that starts on them.
 * @param lifted the holds the board lifted
 */
const liftedWords = (lifted: readonly WaitEdge[]): string =>
  `The board lifts ${lifted.map(({ from, to }) => `${to}'s hold on ${from}`).join(" and ")}, since ${lifted.length === 1 ? "that run waits" : "those runs wait"} on the ticket${lifted.length === 1 ? "" : "s"} held back, so ${lifted.map(({ from }) => from).join(" and ")} ${lifted.length === 1 ? "is" : "are"} not held by those files.`;

/** What the pass did about a cycle: the runs it released, and whether the cycle is still there after it. */

/** What one pass found and did: the runs it released and could not yet, the cycles it found before it acted and the cycles after. */

/** What is left of a cycle the pass did not break: none, a loop the planner may break because it is made of blocker relations alone (A11-497), or a loop a person must break. */

/** What the comment says of a cycle of blockers alone that went to the planner (A11-497), in a round on `seat`. */
const plannerAsked = (seat: string): string =>
  `The board asked the planner to break it: a planner round on ${seat} names the one blocker relation the board stops waiting on, and the run it frees starts.`;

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
 * The notice for a cycle the pass judged: what it released, what it lifted, and what is left of it.
 * @param context the pool's context
 * @param cycle the wait cycle
 * @param pass what the pass found and did
 */
function noticeOfCycle(context: PoolContext, cycle: WaitCycle, pass: Pass): Notice {
  const outcome: Outcome = { released: pass.released, remains: pass.after.some(({ id }) => id === cycle.id) };
  const lifted = liftedHolds(context, cycle);
  const left = leftOf(context, { cycle, outcome, lifted });
  const seat = left === "planner" ? askPlanner(context, cycle, cycleSentence(cycle)) : null;
  return noticeOf(context, { cycle, outcome, left, lifted, seat });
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

/**
 * The comment for a cycle: its sentence, then what the board did, what it asked the planner, or what a person must.
 * @param context the pool's context
 * @param parts what the comment is of
 * @param parts.cycle the wait cycle the comment is for
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.released the keys of the runs it released
 * @param parts.left whether nothing, a planner's round or a person is left to break the cycle
 * @param parts.lifted the holds the board lifted
 * @param parts.seat the seat of the planner's round, or null when none was asked
 */
function noticeOf(context: PoolContext, parts: NoticeParts): Notice {
  const { cycle, outcome: { released }, left, lifted, seat } = parts;
  const did = releasedWords(context, new Set(cycle.keys.filter((key) => released.has(key))));
  const unbroken = left === "planner" && seat !== null ? plannerAsked(seat) : (left === "none" ? null : personMust(cycle));
  const tail = [did.length === 0 ? null : `The board ${did.join(", and ")}.`, lifted.length === 0 ? null : liftedWords(lifted), unbroken].filter((part) => part !== null);
  return { id: cycle.id, on: cycle.keys[0], body: [cycleSentence(cycle), ...tail].join(" ") };
}

/**
 * What a person must do about a cycle the board cannot break: remove a blocker relation where the cycle has one (only on a machine with no planner to ask), else end one of its waits or narrow a plan.
 * @param cycle the cycle the board cannot break
 */
function personMust(cycle: WaitCycle): string {
  const blockers = cycle.edges.filter(({ kind }) => kind === "blocked-by");
  if (blockers.length > 0) return `The board cannot break it: a person must remove one blocker relation in the tracker (${blockers.map(({ from, to }) => `${to} blocks ${from}`).join("; ")}).`;
  return "The board cannot break it: a person must end one of these waits or narrow one of the plans so their files do not overlap.";
}

/**
 * What the board did about the members of a cycle, as the comment says it: each run it released and the tickets it was queued behind.
 * @param context the pool's context
 * @param released the keys of the released runs of the cycle
 */
function releasedWords(context: PoolContext, released: ReadonlySet<string>): string[] {
  return [...released].toSorted((a, b) => (a < b ? -1 : Number(a > b))).map((key) => {
    const stopped = find(context.store.get(), key)?.stoppedForBlocker;
    const behind = stopped?.keys ?? [];
    const done = stopped?.pullWaits === undefined ? `${behind.length === 1 ? "that ticket is" : "those tickets are"} done` : awaitedWords(stopped);
    return `released ${key}'s run and queued it behind ${behind.join(", ")}; it resumes its own session once ${done}`;
  });
}

/**
 * What is left of `cycle` after the pass, once the holds the overlap exemption lifts (`lifted`) are dropped from it.
 * @param context the pool's context
 * @param parts what is judged
 * @param parts.cycle the wait cycle
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.remains whether the cycle is still there after the pass
 * @param parts.lifted the holds the overlap exemption lifts
 */
function leftOf(context: PoolContext, parts: LeftParts): Left {
  const { cycle, outcome: { remains }, lifted } = parts;
  const left = cycle.edges.filter((edge) => !lifted.includes(edge));
  if (!remains || !isLooping(left)) return "none";
  return left.every(({ kind }) => kind === "blocked-by") && canAskPlanner(context) ? "planner" : "person";
}

/** Whether `edges` still make a loop: no wait among them ends where nothing waits, or starts where nothing is waited for. Edges are dropped from the ends inward until none is left, or only a loop. */
function isLooping(edges: readonly WaitEdge[]): boolean {
  let left = edges;
  for (let before = -1; before !== left.length;) {
    before = left.length;
    left = left.filter(({ from, to }) => left.some((edge) => edge.from === to) && left.some((edge) => edge.to === from));
  }
  return left.length > 0;
}

/**
 * The files edges of a cycle that the overlap hold already lifts: the run that holds the files waits on the ticket it holds them against, directly or through the tickets in between, so that ticket starts on them and
 * the cycle is broken by the queue itself.
 * @param context the pool's context
 * @param cycle the wait cycle whose edges are read
 */
function liftedHolds(context: PoolContext, cycle: WaitCycle): WaitEdge[] {
  const entries = context.store.get().entries;
  return cycle.edges.filter(({ kind, from, to }) => kind === "files" && waitersOn(from, entries).has(to));
}
