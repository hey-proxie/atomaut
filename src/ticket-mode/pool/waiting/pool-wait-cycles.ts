// @ts-check
import { boardGuard } from "../../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../../missing-tickets/post.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cycleSentence, waitCycles } from "../../board-view/wait-cycles.ts";
import type { WaitEdge, WaitCycle } from "../../board-view/wait-cycles.types.ts";
import { waitersOn } from "../../board-view/waits-on.ts";
import { log, messageOf } from "../pool-state.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { POLL_EVERY_MS } from "../../wait-on/wait-watch.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { askPlanner, canAskPlanner } from "../standoff/pool-cycle.ts";
import { attempt, attemptAsync } from "../../../lib/attempt.ts";

/** The record's file in the state folder. */
const LEDGER_FILE = "wait-cycles.json";

/** A cycle that was told: when, and the key of the ticket the comment is on. */
type Told = Readonly<{ at: number; on: string }>;

/** A notice for the tracker: the cycle it is of, the ticket it is posted on, and its words. */
type Notice = Readonly<{ id: string; on: string; body: string }>;

/** A notice the tracker refused, kept to be posted again, at most once a minute, even if its cycle has cleared since: the tracker is awaited on the tick, and a slow one is not asked on every pass. */
type Refused = Readonly<{ notice: Notice; retryAt: number }>;

/**
 * What the board remembers of the cycles it told: the record on disk, the notices still to post, and the cycles it found while a release was unfinished (`awaiting`). A cycle can clear before its release is done: the
 * ticket a run waits on starts on the files the run still holds, and the cycle is gone, though the run is not.
 */
type Ledger = { told: Map<string, Told>; pending: Map<string, Refused>; awaiting: Map<string, WaitCycle>; refusedLogged: Set<string> };

const ledgers = new WeakMap<PoolContext, Ledger>();

const ledgerPath = (ctx: PoolContext): string => join(ctx.settings.stateDir, "tickets", LEDGER_FILE);

const ledgerOf = (ctx: PoolContext): Ledger => {
  const held = ledgers.get(ctx) ?? { told: new Map(Object.entries(readTold(ctx))), pending: new Map(), awaiting: new Map(), refusedLogged: new Set() };
  ledgers.set(ctx, held);
  return held;
};

/**
 * The record on disk, or an empty one when there is none or it cannot be read, which is said.
 * @param ctx the pool's context, whose state folder holds the record
 */
function readTold(ctx: PoolContext): Record<string, Told> {
  const path = ledgerPath(ctx);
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
  } catch (err) {
    log(`${path} could not be read (${messageOf(err)}), so the wait cycles it recorded may be told again`);
    return {};
  }
}

/**
 * Whether the pass has anything to do about wait cycles: one is found, one was told and may have cleared, or a notice is waiting to be posted.
 * @param ctx the pool's context
 * @param found the wait cycles the pass found
 */
export function waitCyclesDue(ctx: PoolContext, found: readonly WaitCycle[]): boolean {
  const ledger = ledgerOf(ctx);
  return found.length > 0 || ledger.told.size > 0 || ledger.pending.size > 0 || ledger.awaiting.size > 0;
}

/**
 * What the board did about a cycle by lifting the holds above: each holder that waits on the ticket it holds files against, and the ticket that starts on them.
 * @param lifted the holds the board lifted
 */
const liftedWords = (lifted: readonly WaitEdge[]): string =>
  `The board lifts ${lifted.map(({ from, to }) => `${to}'s hold on ${from}`).join(" and ")}, since ${lifted.length === 1 ? "that run waits" : "those runs wait"} on the ticket${lifted.length === 1 ? "" : "s"} held back, so ${lifted.map(({ from }) => from).join(" and ")} ${lifted.length === 1 ? "is" : "are"} not held by those files.`;

/** What the pass did about a cycle: the runs it released, and whether the cycle is still there after it. */
type Outcome = Readonly<{ released: ReadonlySet<string>; remains: boolean }>;

/** What one pass found and did: the runs it released and could not yet, the cycles it found before it acted and the cycles after. */
type Pass = Readonly<{ released: ReadonlySet<string>; unfinished: ReadonlySet<string>; found: ReadonlySet<string>; after: readonly WaitCycle[] }>;

/** What is left of a cycle the pass did not break: none, a loop the planner may break because it is made of blocker relations alone (A11-497), or a loop a person must break. */
type Left = "none" | "planner" | "person";

/** What the comment says of a cycle of blockers alone that went to the planner (A11-497), in a round on `seat`. */
const plannerAsked = (seat: string): string =>
  `The board asked the planner to break it: a planner round on ${seat} names the one blocker relation the board stops waiting on, and the run it frees starts.`;

/**
 * Tell the chairman's session of the wait cycles one pass found, once each. `before` is what the pass found first, `released` the runs it let go, and `unfinished` the runs it meant to release and could not yet: a
 * cycle with one of them is told on a later pass, even if it has cleared by then, but only when the board released a run of it meanwhile. A cycle that is still there after the pass and is made of blocker relations alone goes to the
 * planner; any other that is still there, or one on a machine with no planner, says a person must break it. The comment is posted once the board has done what it can, so a workspace herdr would not close is told on the tick after it closes. The planner is asked before the comment is posted, so the comment says what the board did, and only once, since a round already under way is not started again.
 * Notices the tracker refused earlier are posted again first.
 * @param ctx the pool's context
 * @param before the wait cycles the pass found before it acted
 * @param given the keys of the runs the pass released and of the runs it meant to release and could not yet
 * @param given.released the keys of the runs the pass released
 * @param given.unfinished the keys of the runs it meant to release and could not yet
 */
export async function tellWaitCycles(ctx: PoolContext, before: readonly WaitCycle[], given: { released: ReadonlySet<string>; unfinished: ReadonlySet<string> }): Promise<void> {
  const { released, unfinished } = given;
  const ledger = ledgerOf(ctx);
  const after = waitCycles(ctx.store.get().entries);
  await repostRefused(ctx, ledger);
  await tellPassCycles(ctx, ledger, { before, released, unfinished, after });
  forgetCleared(ctx, ledger, new Set([...before, ...after, ...ledger.awaiting.values()].map(({ id }) => id)));
}

/**
 * Post again the notices the tracker refused, once their retry time has come.
 * @param ctx the pool's context
 * @param ledger what the board remembers of the cycles it told
 */
async function repostRefused(ctx: PoolContext, ledger: Ledger): Promise<void> {
  for (const { notice, retryAt } of [...ledger.pending.values()]) if (ctx.now() >= retryAt) await post(ctx, ledger, notice);
}

/**
 * Tell each cycle the pass found, or carried from an earlier pass, in turn.
 * @param ctx the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param pass what the pass found and did
 * @param pass.before the wait cycles the pass found before it acted
 * @param pass.released the keys of the runs the pass released
 * @param pass.unfinished the keys of the runs it meant to release and could not yet
 * @param pass.after the wait cycles the pass found after it acted
 */
async function tellPassCycles(ctx: PoolContext, ledger: Ledger, pass: Readonly<{ before: readonly WaitCycle[]; released: ReadonlySet<string>; unfinished: ReadonlySet<string>; after: readonly WaitCycle[] }>): Promise<void> {
  const found = new Set(pass.before.map(({ id }) => id));
  const earlier = [...ledger.awaiting.values()].filter(({ id }) => !found.has(id));
  const judged: Pass = { released: pass.released, unfinished: pass.unfinished, found, after: pass.after };
  for (const cycle of [...pass.before, ...earlier]) {
    const notice = noticeDue(ctx, { ledger, cycle, pass: judged });
    if (notice !== null) await post(ctx, ledger, notice);
  }
}

/**
 * The notice a cycle is due, or null when it waits on a release still unfinished (it is kept in the awaiting set), or was told already, or cleared by itself.
 * @param ctx the pool's context
 * @param due the wait cycle to judge, with the ledger and what the pass found and did
 * @param due.ledger what the board remembers of the cycles it told
 * @param due.cycle the wait cycle to judge
 * @param due.pass what the pass found and did
 */
function noticeDue(ctx: PoolContext, due: Readonly<{ ledger: Ledger; cycle: WaitCycle; pass: Pass }>): Notice | null {
  const { ledger, cycle, pass } = due;
  if (cycle.keys.some((key) => pass.unfinished.has(key))) {
    ledger.awaiting.set(cycle.id, cycle);
    return null;
  }
  ledger.awaiting.delete(cycle.id);
  const clearedByItself = !pass.found.has(cycle.id) && !cycle.keys.some((key) => pass.released.has(key));
  if (clearedByItself || ledger.told.has(cycle.id) || ledger.pending.has(cycle.id)) return null;
  return noticeOfCycle(ctx, cycle, pass);
}

/**
 * The notice for a cycle the pass judged: what it released, what it lifted, and what is left of it.
 * @param ctx the pool's context
 * @param cycle the wait cycle
 * @param pass what the pass found and did
 */
function noticeOfCycle(ctx: PoolContext, cycle: WaitCycle, pass: Pass): Notice {
  const outcome: Outcome = { released: pass.released, remains: pass.after.some(({ id }) => id === cycle.id) };
  const lifted = liftedHolds(ctx, cycle);
  const left = leftOf(ctx, { cycle, outcome, lifted });
  const seat = left === "planner" ? askPlanner(ctx, cycle, cycleSentence(cycle)) : null;
  return noticeOf(ctx, { cycle, outcome, left, lifted, seat });
}

/**
 * Drop from the record the cycles that neither pass found: when one forms again it is told again.
 * @param ctx the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param alive the ids of the cycles the passes still find
 */
function forgetCleared(ctx: PoolContext, ledger: Ledger, alive: ReadonlySet<string>): void {
  const cleared = [...ledger.told.keys()].filter((id) => !alive.has(id));
  if (cleared.length === 0) return;
  for (const id of cleared) ledger.told.delete(id);
  writeTold(ctx, ledger.told);
}

/**
 * Write the record whole, saying so when it cannot be written: the cycles it holds are then told again after a restart.
 * @param ctx the pool's context
 * @param told the cycles told, by id
 */
function writeTold(ctx: PoolContext, told: ReadonlyMap<string, Told>): void {
  const path = ledgerPath(ctx);
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ told: Object.fromEntries(told) })}\n`);
  });
  if (!written.ok) log(`${path} could not be written (${messageOf(written.error)}), so a restart tells these wait cycles again`);
}

/**
 * Post a notice on its ticket and record it told, or say once that the tracker refused it and keep it for the next tick. A tracker with no `comment` gets the log line only, and the cycle is marked told.
 * The record of what was told, `tickets/wait-cycles.json`, is written whole after the tracker accepts the comment, so a refused one is tried again on the next tick.
 * @param ctx the pool's context
 * @param ledger what the board remembers of the cycles it told
 * @param notice the notice to post
 */
async function post(ctx: PoolContext, ledger: Ledger, notice: Notice): Promise<void> {
  const posted = await attemptAsync(() => postComment(ctx, notice));
  if (!posted.ok) {
    refuseNotice(ctx, { ledger, notice, error: posted.error });
    return;
  }
  log(`${notice.on}: ${notice.body}${posted.value}`);
  ledger.pending.delete(notice.id);
  ledger.refusedLogged.delete(notice.id);
  ledger.told.set(notice.id, { at: ctx.now(), on: notice.on });
  writeTold(ctx, ledger.told);
}

/**
 * Keep a notice the tracker refused to post again on the next tick, and say once why it was refused.
 * @param ctx the pool's context
 * @param refusal the notice, the ledger it is kept in, and why the tracker refused it
 * @param refusal.ledger what the board remembers of the cycles it told
 * @param refusal.notice the notice the tracker refused
 * @param refusal.error what the tracker threw
 */
function refuseNotice(ctx: PoolContext, refusal: Readonly<{ ledger: Ledger; notice: Notice; error: unknown }>): void {
  const { ledger, notice, error } = refusal;
  ledger.pending.set(notice.id, { notice, retryAt: ctx.now() + POLL_EVERY_MS });
  if (!ledger.refusedLogged.has(notice.id)) log(`${notice.on}: the tracker refused the wait cycle comment (${messageOf(error)}), so the board asks again on every pass`);
  ledger.refusedLogged.add(notice.id);
}

/**
 * Send the notice to the tracker's comment on its ticket. Returns what the log adds to the notice: why it is not said on the tracker, or nothing.
 * @param ctx the pool's context
 * @param notice the notice to post
 */
async function postComment(ctx: PoolContext, notice: Notice): Promise<string> {
  const { now, source } = ctx;
  let unsaid = source.comment === undefined ? " (this tracker cannot post comments, so the board's log is all that says it)" : "";
  const comment = () => source.comment!(notice.on, notice.body);
  if (source.comment !== undefined && (await postOnTicket(boardGuard(ctx.settings.stateDir, now), notice.on, comment)) === GONE) unsaid = " (the tracker has no such ticket, so the board's log is all that says it)";
  return unsaid;
}

/**
 * The comment for a cycle: its sentence, then what the board did, what it asked the planner, or what a person must.
 * @param ctx the pool's context
 * @param parts what the comment is of
 * @param parts.cycle the wait cycle the comment is for
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.released the keys of the runs it released
 * @param parts.left whether nothing, a planner's round or a person is left to break the cycle
 * @param parts.lifted the holds the board lifted
 * @param parts.seat the seat of the planner's round, or null when none was asked
 */
function noticeOf(ctx: PoolContext, parts: Readonly<{ cycle: WaitCycle; outcome: Outcome; left: Left; lifted: readonly WaitEdge[]; seat: string | null }>): Notice {
  const { cycle, outcome: { released }, left, lifted, seat } = parts;
  const did = releasedWords(ctx, new Set(cycle.keys.filter((key) => released.has(key))));
  const unbroken = left === "planner" && seat !== null ? plannerAsked(seat) : left === "none" ? null : personMust(cycle);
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
 * @param ctx the pool's context
 * @param released the keys of the released runs of the cycle
 */
function releasedWords(ctx: PoolContext, released: ReadonlySet<string>): string[] {
  return [...released].sort().map((key) => {
    const behind = find(ctx.store.get(), key)?.stoppedForBlocker?.keys ?? [];
    return `released ${key}'s run and queued it behind ${behind.join(", ")}; it resumes its own session once ${behind.length === 1 ? "that ticket is" : "those tickets are"} done`;
  });
}

/**
 * What is left of `cycle` after the pass, once the holds the overlap exemption lifts (`lifted`) are dropped from it.
 * @param ctx the pool's context
 * @param parts what is judged
 * @param parts.cycle the wait cycle
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.remains whether the cycle is still there after the pass
 * @param parts.lifted the holds the overlap exemption lifts
 */
function leftOf(ctx: PoolContext, parts: Readonly<{ cycle: WaitCycle; outcome: Outcome; lifted: readonly WaitEdge[] }>): Left {
  const { cycle, outcome: { remains }, lifted } = parts;
  const left = cycle.edges.filter((edge) => !lifted.includes(edge));
  if (!remains || !loops(left)) return "none";
  return left.every(({ kind }) => kind === "blocked-by") && canAskPlanner(ctx) ? "planner" : "person";
}

/** Whether `edges` still make a loop: no wait among them ends where nothing waits, or starts where nothing is waited for. Edges are dropped from the ends inward until none is left, or only a loop. */
function loops(edges: readonly WaitEdge[]): boolean {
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
 * @param ctx the pool's context
 * @param cycle the wait cycle whose edges are read
 */
function liftedHolds(ctx: PoolContext, cycle: WaitCycle): WaitEdge[] {
  const entries = ctx.store.get().entries;
  return cycle.edges.filter(({ kind, from, to }) => kind === "files" && waitersOn(from, entries).has(to));
}
