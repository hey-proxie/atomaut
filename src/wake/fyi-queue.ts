import { readBlockingRecord } from "../blast-tail.ts";
import type { BlockingRecord } from "../blocking-impact.ts";
import { stateEntryPath } from "../host-config.ts";
import { firstLine, herdrAgentName, herdrReason, ORG_SESSION } from "../herdr-agents.ts";
import { isAbsentReviewerSeat } from "../seat-retire-reset.ts";
import { HANDOFF_STALE_MS } from "./seat-reset.ts";
import {
  CONTEXT_ACTION, CONTINUATION_ESCALATE_TO, MAX_DELIVERIES, continuationOf, endedSeatLine,
  engineerStarts, escalatedContinuation, recordCapped, sleepSync, targetFor, type LaunchFacts,
  whyUnavailable,
} from "./fyi-delivery-and-limits.ts";
import { startBudgetOf, type ClaimedRow, type SpawnClaimer } from "./pull-request-spawn-orders.ts";
import { defaultRun } from "./exit-and-limits.ts";
import { waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { handoffBacklog, waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { CLEAR_SETTLE_MS, clearContext, compactContext, prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
import { addressed } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { CONTEXT_PLACEHOLDER, HOST_REPOS, PRIMARY_CHECKOUT, addressed, launchAdvice, spawnedPrompt, trackerRepositoryOf } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { BATCH_WRAPPER_BYTES, fitBatch, foldFyis } from "../ticket-mode/seat-prompt/handoff-batch.ts";
import { NO_CLEAR_NOTE, wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import { abandonedStart, absentAdvice, contextBefore, isFollowUp, noteClaimOrders, noteGoneSeat, outsideVerdictLines, stalledInboxAdvice } from "./fyi-queue-reading.ts";
import type { DeliverDeps, GateOrder } from "./fyi-queue-reading.ts";
export { dropExpiredFyis, expiredFyiLine, readReviewerEndings, retireRiddenFyis, ridingGateOrders, staleReport } from "./fyi-queue-reading.ts";
export { NO_CLEAR_NOTE, wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";

/**
 * The backlog as the tick says it. EMPTY FOR AN EMPTY QUEUE, which is half of what this is for.
 *
 * A REPORTER THAT ALWAYS PRINTS IS A REPORTER NOBODY READS, and it is also unfalsifiable: the row's own
 * Acceptance asks for the count and the oldest age AND for the control that a quiet queue says nothing,
 * because an emptiness assertion on its own passes against a function that never reports at all (this
 * repo's Assertions rule -- the positive control is `handoffBacklog`'s own non-empty case, pinned beside
 * it).
 *
 * A TARGET THAT DOES NOT EXIST IS NOT A TARGET THAT IS NEVER IDLE (#2459). Given the live `agents`, a row whose
 * session has no workspace says so, and the stalled-inbox warning -- true only of a session that EXISTS -- is
 * replaced by what is true of one that does not. Without `agents` (herdr did not answer) nothing is known
 * about any target, and the report reads as it always did.
 */
export function backlogReport(backlog: readonly {
        session: string; waiting: number; oldestMs: number; stale: number;
        decisions?: number;
    }[], agents: readonly { label: string; }[] | null = null): string[] {
  if (backlog.length === 0) return [];
  const lines = backlog.map((sessionBacklog) => `QUEUE BACKLOG ${sessionBacklog.session}: ${sessionBacklog.waiting} authored order(s) waiting, `
    + `oldest ${waitedFor(sessionBacklog.oldestMs)}`
    + (sessionBacklog.stale > 0 ? `, ${sessionBacklog.stale} over ${Math.round(HANDOFF_STALE_MS / 3_600_000)}h` : "")
    + (sessionBacklog.decisions ? `, ${sessionBacklog.decisions} declared as asking for a decision` : "")
    + (agents !== null && isAbsent(sessionBacklog.session, agents) ? `, NO workspace is labelled "${sessionBacklog.session}"` : "")
    + "\n");
  const worst = backlog[0];
  if (worst.stale === 0) return lines;
  lines.push(agents !== null && isAbsent(worst.session, agents) ? absentAdvice(worst) : stalledInboxAdvice(worst));
  return lines;
}

// --- #2459: AN ORDER TO A SESSION THAT HAS ENDED HAS NO ADDRESSEE, AND THE QUEUE USED TO KEEP IT FOR EVER ---
//
// Measured 2026-09-25 (#2459): an order for `worker-12` sat 7.1h and the tick said, every time, that a busy
// session's inbox was not being read. `worker-12` had been TORN DOWN -- engineer instances are one per row
// (#2323) -- so there was no inbox, and `route` refused it with `no workspace labelled` on every tick. Keeping
// an order for a session that is busy is right (#1966: forcing a delivery wipes the work it interrupts); a
// session that does not exist has nothing to wipe, and the same rule had been applied to it anyway.
//
// THREE TARGETS, THREE OUTCOMES ({@link targetState}): a session that exists is delivered to when it is between
// tasks, as before; one that ENDED is re-addressed or dropped, with a record, on the first tick that sees it gone;
// and one that is merely ABSENT stays queued, because absent is not ended.

/**
 * The session that wrote an order, from the line `prompt-session` puts in front of every prompt
 * ({@link attributed} in that file), or `null` when the order names nobody.
 */
export function authorOf(prompt: string): string | null {
  const found = /^Sent to you by `([^`]+)`/.exec(prompt);
  return found === null ? null : found[1];
}

export function isAbsent(session: string, agents: readonly { label: string; }[]): boolean {
  return session !== "engineers" && !agents.some((a) => a.label === session);
}

// --- #3546: A STARTED AGENT'S FIRST PROMPT IS CONFIRMED SUBMITTED, NOT ASSUMED ---

/**
 * How long a process this tick STARTED may take to report `interactive_ready` before its order is held back, and how long after the
 * prompt it may take to leave `idle` before ONE Enter is sent. Both are 30 s, the chairman's suggestion, and MEASURED against it: on the
 * live org, 2026-10-04, `agent start` returned with `interactive_ready: true` and the prompt took the agent to `working` 0.9 s later
 * (one sample, then the live run recorded on #3546), so 30 s is about thirty times the reading, not a reading itself.
 */
export const READY_BOUND_MS = 30_000;
export const SUBMIT_BOUND_MS = 30_000;

/** After the Enter this gate sent, how long the agent has to leave `idle` before the order is UNDELIVERED. */
export const ENTER_BOUND_MS = 10_000;

/** How often a started agent is re-read while the gate waits on it. */
const START_POLL_MS = 500;

/**
 * THE STATES THAT SAY A PROMPT WAS TAKEN. A prompt typed into the box and never submitted leaves herdr reading `idle` with
 * `state_change_seq` unmoved (measured: typed text, 0.5 s later `idle`, same seq), so "not `idle`" is the observable. A turn that was
 * taken and has already ended reads `done`, which counts: a fast reply must not be mistaken for a lost one.
 */
const PROMPT_TAKEN = new Set(["working", "blocked", "done"]);

/** A placed target: the label it takes, the profile a started process runs under, the row it claimed, and the workspace, reviewer or order it carries. */
type RoutedTarget = { label: string; profile?: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; workspace?: string; reviewer?: true; order?: { prompt: string; }; };

/** What a standing seat's context reads before its prompt: the action taken, the note it carries, and whether the order is typed without a clear. */
type ClearedContext = { action: string; note: string | null; noClear: boolean; };

/** One order as the gate's caps and the tick's continuations leave it: the order to route, its numbered continuation, and whether its absent seat restarts it. */
type RoutedOrder = { order: GateOrder; continuation: { claim: string; number: number; escalated: boolean; } | null; restart: boolean; };

/** Everything one tick's deliveries share: the buckets each outcome is said in, the seats and the spawned count as the tick moves them, and the seams the delivery is typed through. */
type DeliveryState = {
  sent: string[]; refused: string[]; settled: string[]; stuck: string[]; outaged: string[];
  gone: Map<string, string>; live: { label: string; status: string; }[]; spawned: number;
  roster: string[]; agents: { label: string; status: string; }[]; spawnRun: (args: string[]) => string; starts: ReturnType<typeof startBudgetOf>;
  run: (args: string[]) => string; now: () => number;
} & DeliverDeps;

/** The pieces one order's delivery needs: the order and the gate order it came from, the target, the continuation, the restart, the cleared context, and the tick. */
type DeliveryTail = { order: GateOrder; gateOrder: GateOrder; target: RoutedTarget; continuation: { claim: string; number: number; escalated: boolean; } | null; restart: boolean; cleared: ClearedContext; state: DeliveryState; };

/**
 * Deliver each order, and say what happened to every one of them.
 *
 * REPORTS BEFORE IT RECORDS. An order is written to the ledger only once herdr has accepted it, so a crash
 * between the two re-wakes rather than losing the wake. Re-waking is visible and costs one turn; losing one
 * is invisible and costs however long until someone notices -- the 2026-09-08 shape.
 *
 *
 *   `resume` (#2470) sends the prompt WITHOUT the `/clear` a standing seat is otherwise given first; `outageNow`
 *   (#2685) is `work-gate.ts`'s reading that GitHub itself refused several of THIS TICK's own reads together
 *
 *
 *
 *   `session` (HEY-103) is the herdr session a standing seat is cleared and prompted in, `org` by default;
 *   `relane` (#3465) is {@link relaneTarget}'s clock and the deferral record: a declared finishing order over the bound goes to a free engineer. Absent, none is re-laned.
 *   `clock` is the standing seats' last-order record and the time ({@link OrderClock}, #3440); absent, no seat's window is kept for
 *   being recent. `sleep` is the clear's settle ({@link clearContext}): real by default, injected only by a test that is not about the delay (#2546);
 *   `contextRoot` is {@link instanceCacheRead}'s transcript root (#2688), real `~/.claude/projects` by default, injected only by a test;
 *   `unavailable` says why a session cannot ANSWER now (`unavailableReason`), and an order to one is refused with that
 *   reason and neither sent nor recorded (#2256); `registerReviewer` is told of every reviewer instance this tick starts (#2401), for the auth detector;
 *   `checkout` and `registry` are the reviewer path's seams (its git, its filesystem, what it has started);
 *   `registerSpawn` is told of every process this tick STARTS, so the teardown can tell an instance that has
 *   not claimed yet from one that finished ({@link endFinishedSpares}); `drained` is the roles the drain holds
 *   back now, which a spawn must not start into; `claimable` is the spawn's precheck ({@link spawnClaimability});
 *   `claimer` claims the row for a spawn before its pane opens ({@link spawnClaimer}); `memory` is the hold
 *   for a host short of memory, asked before either kind of NEW process (#2508); `launch` is what `addressed`
 *   asks about a standing session's worktree; `codexConfig` reads the reviewer's codex config for a keyed reviewer's trust note (#3264);
 *   `now` is the clock that mints each delivery's order id, which `record` receives as `at` (#4068);
 *   `claimOrders` (#4070) is {@link claimOrdersIn}'s record: the arm of every worker this call STARTS is written to it, and the nth repeat order to a live
 *   worker's claim is numbered, logged and, from the {@link MAX_CONTINUATIONS}th on, sent to {@link CONTINUATION_ESCALATE_TO}. Absent, no order is counted or capped
 *
 *   `settled` (#3568) is one line per order addressed to a seat that ended this tick -- DROPPED (derived) or LEFT QUEUED (authored) -- and is not a refusal;
 *   `goneSeats` is every seat the tick found ended, label to the reason, for the next delivery of the same tick
 *   `outaged` (#2685) is `stuck`'s OWN shape -- capped at `MAX_DELIVERIES`, not retried -- for a causeKey work-gate
 *   marked `outageNow`: several of THIS TICK's own reads were refused together, so several causes reaching the cap
 *   in the same run share ONE reason and must not each reach `escalateStuck` as if they were N unrelated stuck rows.
 */
export function deliver(orders: readonly GateOrder[], agents: { label: string; status: string; }[], roster: string[],
  { run = defaultRun, record, counts, ineligibleReason, env, registerSpawn, drained, claimable, claimer, memory, hostLoad, claimRefused, oneShot, ceoOneShot,
    launch, reviewerEnv, reviewerToken, registerReviewer, checkout, registry, unavailable, sleep, contextRoot, codexConfig, clock, relane, goneSeats, claimOrders, toolchain,
    reviewerRefresh, now = Date.now, serve, accountPause, endRun, session }: DeliverDeps = {}): { sent: string[]; refused: string[]; stuck: string[]; outaged: string[]; settled: string[]; goneSeats: Map<string, string>; tokenFailures: string[]; } {
  const sent: string[] = [];
  const refused: string[] = [];
  const settled: string[] = [];
  // #3568: A SEAT THAT ENDED -- released earlier in this tick, or refused with `agent_not_found` by herdr -- IS NOT IN `live`, so no order is routed to it and
  // herdr is not called about it again. Its pool orders go to a free engineer, and what is addressed to it BY NAME is settled by {@link endedSeatLine}.
  const gone = new Map(goneSeats ?? []);
  const stuck: string[] = [];
  const outaged: string[] = [];
  const live = agents.filter((a) => !gone.has(a.label)).map((a) => ({ ...a }));
  // agent-org#1348: THE TICK KEEPS EACH LIVE REVIEWER'S TOKEN PAST ITS MARGIN, here at the top of every tick and not only when an order is delivered, so a
  // reviewer that is running through a quiet stretch does not reach its expiry with nothing refreshing it.
  const tokenFailures = reviewerRefresh?.(agents) ?? [];
  // agent-org#1025: ONLY `agent start` IS TIMED, and only the spawn paths below use this `run`; the context and prompt calls keep the caller's.
  const starts = startBudgetOf(now);
  const spawnRun = starts.timed(run);
  // #1311: THE OUTSIDE VERDICTS ARE POSTED FIRST, from the panes their reviewers wrote, so a verdict is not held behind this tick's other orders. A
  // failure to read them is one line, not a stopped tick: the verdict is posted on a later tick, since the block stays in the pane.
  settled.push(...outsideVerdictLines(registry, run));
  const state: DeliveryState = { sent, refused, settled, stuck, outaged, gone, live, spawned: 0, roster, agents, spawnRun, starts,
    run, record, counts, ineligibleReason, env, registerSpawn, drained, claimable, claimer, memory, hostLoad, claimRefused, oneShot, ceoOneShot,
    launch, reviewerEnv, reviewerToken, registerReviewer, checkout, registry, unavailable, sleep, contextRoot, codexConfig, clock, relane, goneSeats, claimOrders, toolchain,
    reviewerRefresh, now, serve, accountPause, endRun, session };
  for (const gateOrder of orders) {
    const placed = deliverOneOrder(gateOrder, state);
    if (placed !== null) state.spawned += engineerStarts(placed);
  }
  return { sent, refused, stuck, outaged, settled, goneSeats: gone, tokenFailures };
}

/**
 * One order, delivered: it is routed past the cap and the continuations, served by a run if one holds it, placed on a target, cleared, prompted, and recorded and said.
 * @param gateOrder the order as the gate held it
 * @param state the tick's buckets, seats and seams
 * @returns the placed target when the order reached one (what the tick's start allowance counts), or `null` when it did not
 */
function deliverOneOrder(gateOrder: GateOrder, state: DeliveryState): RoutedTarget | null {
  const routed = routedOrderOf(gateOrder, state);
  if (routed === null) return null;
  const { order, continuation, restart } = routed;
  if (serveByRunOrSay(order, state)) return null;
  const target = placedTargetOrSay(order, state);
  if (target === null) return null;
  const cleared = contextForDelivery(order, target, state);
  if (cleared === null) return target;
  promptAndRecord({ order, gateOrder, target, continuation, restart, cleared, state });
  return target;
}

/**
 * The order as the gate's caps and the tick's continuations leave it: a numbered repeat order to a live worker's claim is escalated before it is routed (#4070),
 * and a cause at the cap that is not restarting an absent seat is named and stopped, never offered a seventh time.
 * @param gateOrder the order as the gate held it
 * @param state the tick's buckets, seats and seams
 * @returns the order to route, its continuation and restart, or `null` when the cause is capped and recorded
 */
function routedOrderOf(gateOrder: GateOrder, state: DeliveryState): RoutedOrder | null {
  const continuation = continuationOf(gateOrder, state.live, state.roster, state.claimOrders);
  const order = continuation?.escalated ? escalatedContinuation(gateOrder, continuation) : gateOrder;
  const already = state.counts?.get(order.causeKey) ?? 0;
  const restart = already >= MAX_DELIVERIES && isAbsentReviewerSeat(order.session, { registry: state.registry?.() ?? {}, agents: state.agents });
  if (already >= MAX_DELIVERIES && !restart) { recordCapped({ stuck: state.stuck, outaged: state.outaged }, order, already); return null; }
  return { order, continuation, restart };
}

/**
 * An order a run served this tick is not prompted to its seat (#904): the delivery is recorded like any other and said, and the order ends here.
 * @param order the order to route
 * @param state the tick's buckets, seats and seams
 * @returns whether the order was served by a run and ends here
 */
function serveByRunOrSay(order: GateOrder, state: DeliveryState): boolean {
  const served = state.accountPause ? null : (state.serve?.(order) ?? null);
  if (served === null) return false;
  state.record?.(order.causeKey, undefined, undefined, state.now());
  state.sent.push(`${order.session} <- ${order.causeKey} (SERVED BY RUN ${served.runId} at ${served.tier})`);
  return true;
}

/**
 * The order placed on a target, or `null` when it is refused: a refusal of a seat that ended is settled as one of this tick's ended-seat lines, and a session
 * out of allowance (#2256) is refused for the reason a `blocked` one is not.
 * @param order the order to route
 * @param state the tick's buckets, seats and seams
 * @returns the placed target, or `null` when the order is refused and said
 */
function placedTargetOrSay(order: GateOrder, state: DeliveryState): RoutedTarget | null {
  const target = targetFor(order, state.live, state.roster, { run: state.spawnRun, spawned: state.spawned, ineligibleReason: state.ineligibleReason, env: state.env, registerSpawn: state.registerSpawn, drained: state.drained, startHold: state.starts.hold, claimable: state.claimable, claimer: state.claimer, memory: state.memory, hostLoad: state.hostLoad, claimRefused: state.claimRefused, oneShot: state.oneShot, ceoOneShot: state.ceoOneShot, reviewerEnv: state.reviewerEnv, reviewerToken: state.reviewerToken, registerReviewer: state.registerReviewer, checkout: state.checkout, registry: state.registry, codexConfig: state.codexConfig, relane: state.relane, goneSeats: state.gone, toolchain: state.toolchain, accountPause: state.accountPause });
  if ("refusal" in target) {
    const left = endedSeatLine(order, state.gone);
    if (left === null) state.refused.push(`${order.causeKey}: ${target.refusal}`); else state.settled.push(left);
    return null;
  }
  const why = whyUnavailable(target, state.unavailable);
  if (why === null) return target;
  state.refused.push(`${order.causeKey}: ${why}`);
  return null;
}

/**
 * What a standing seat's context reads before its prompt, or `null` when the order is undelivered: an absent seat is refused and noted, and a process that has
 * existed for two seconds has nothing to clear (`CLEAR_SETTLE_MS` is not free). A resume is never preceded by a clear (#2470).
 * @param order the order to route
 * @param target the placed target
 * @param state the tick's buckets, seats and seams
 * @returns the action taken, its note and whether the order is typed without a clear, or `null` when undelivered
 */
function contextForDelivery(order: GateOrder, target: RoutedTarget, state: DeliveryState): ClearedContext | null {
  const before = contextBefore(order, { run: state.run, sleep: state.sleep, contextRoot: state.contextRoot, clock: state.clock, target, session: state.session });
  if ("undelivered" in before) {
    state.refused.push(`${order.causeKey}: ${before.undelivered}`);
    noteGoneSeat(state.live, state.gone, target.label, before.undelivered);
    return null;
  }
  return { action: before.action, note: before.note, noClear: before.action !== CONTEXT_ACTION.CLEARED };
}

/**
 * The order's prompt typed and the delivery recorded and said: the order id is the ledger line's own timestamp (#4068), a woken agent is marked working so a
 * second order in this tick does not go to the same one, the restart's reset comes before its delivery line (#1392), and a pool order's recipient is recorded (#2226).
 * @param tail the order, its target, its cleared context, and the tick
 */
function promptAndRecord(tail: DeliveryTail): void {
  const { order, target, cleared, state } = tail;
  const at = state.now();
  const failure = promptTarget(order, target, { run: state.run, sleep: state.sleep, launch: state.launch, context: cleared.action, claimer: state.claimer, env: state.env, orderId: wakeIdOf(target.label, at), session: state.session });
  if (failure === null) return landOrder(tail, at);
  state.refused.push(`${order.causeKey}: ${failure}`);
  noteGoneSeat(state.live, state.gone, target.label, failure);
}

/**
 * A delivered order's landing: the time it landed is what the next order's keep-or-clear reads (#3440), the claim-orders record is written (#4070), and the
 * tick line says whether a clear was sent (#2483).
 * @param tail the order, its target, its cleared context, and the tick
 * @param at the ledger line's own timestamp, minted before the prompt
 */
function landOrder(tail: DeliveryTail, at: number): void {
  const { order, gateOrder, target, continuation, restart, cleared, state } = tail;
  markWorking(state.live, target.label);
  if (!target.profile) state.clock?.recordOrder(target.label);
  if (restart) state.endRun?.(order.causeKey, at);
  if (state.record) state.record(order.causeKey, target.label !== gateOrder.session ? target.label : undefined, { noClear: cleared.noClear }, at);
  noteClaimOrders(state.claimOrders, { gateOrder, target, continuation, at });
  state.sent.push(sentLineOf(tail));
}

/**
 * The tick line of a delivered order: a STARTED line for a process this tick spawned, and a standing seat's line with the clear, note and continuation it carries.
 * @param tail the order, its target, its cleared context, and the tick
 * @returns the line
 */
function sentLineOf(tail: DeliveryTail): string {
  return tail.target.profile
    ? `${tail.target.label} <- ${tail.order.causeKey} (STARTED ${tail.target.profile.model}/${tail.target.profile.effort})`
    : `${tail.target.label} <- ${tail.order.causeKey}${tail.cleared.noClear ? NO_CLEAR_NOTE : ""}${tail.cleared.note === null ? "" : ` [${tail.cleared.note}]`}${continuationNote(tail.continuation)}`;
}

/** The tick-log suffix of a numbered repeat order. */
function continuationNote(continuation: { number: number; escalated: boolean; } | null) {
  if (continuation === null) return "";
  return ` [continuation ${continuation.number}${continuation.escalated ? ` -> ${CONTINUATION_ESCALATE_TO}` : ""}]`;
}

/**
 * Type the order into `target` and, for a process this tick STARTED, make sure it was TAKEN (#3546).
 *
 * A STARTED AGENT IS PROMPTED ONLY ONCE herdr reports it interactive-ready ({@link notReadyWhy}), and the prompt is CONFIRMED by the agent
 * leaving `idle` ({@link untakenWhy}), with one Enter if it did not. Either failure ABANDONS the start ({@link abandonedStart}): the order
 * is UNDELIVERED with the reason, never STARTED. A refused prompt keeps the old behaviour -- the process is left running for the next tick's
 * `route` -- because nothing was typed into it. A standing session or a live instance is prompted exactly as before: it is not new, and its
 * prompt is not the first thing its terminal has been asked.
 *
 *
 *
 * @param order the gate order to type: its cause key, the session it addresses, its text and the brief a ONE-SHOT names
 * @param order.causeKey the order's cause key, naming its cause and, for a pool order, `engineers`
 * @param order.session the session the gate order addresses
 * @param order.prompt the order's text
 * @param order.briefRole the brief a ONE-SHOT order names; absent on every other order
 * @param target the herdr target to type into: its label, what this tick started for it, and the text it carries over the order's
 * @param target.label the roster label of the target seat
 * @param target.profile the profile of a process this tick STARTED, absent on a standing session or live instance
 * @param target.claimed the row this tick claimed for the role when it started the process
 * @param target.workspace the workspace this tick opened for the process
 * @param target.order text the target carries over the order's own prompt (a reviewer's verified-checkout sentence)
 * @param target.order.prompt the carried text itself
 * @param seams the run and sleep the prompt is typed with, the launch facts and context its text is addressed with, and the claim, env, id, blocking and session around it
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.sleep waits ms between polls of herdr
 * @param seams.launch the launch facts the prompt's launch advice reads
 * @param seams.context the context action this order's window ended under
 * @param seams.claimer releases the row claimed for a process this tick started when the start is abandoned
 * @param seams.env the environment the claimed row is released under
 * @param seams.orderId `orderId` is the wake id the follow-up header names (#4068)
 * @param seams.blocking reads the gate's last count of shelved rows the prompt's claim-blocks line reads
 * @param seams.session the herdr session the prompt is sent to
 * @returns why the order is UNDELIVERED, or `null` when it landed
 */
export function promptTarget(order: { causeKey: string; session: string; prompt: string; briefRole?: string; }, target: { label: string; profile?: object; claimed?: ClaimedRow; workspace?: string; order?: { prompt: string; }; }, { run, sleep = sleepSync, launch, context, claimer, env, orderId, blocking = () => readBlockingRecord(stateEntryPath("")), session = ORG_SESSION }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; launch?: LaunchFacts; context: string; session?: string;
        claimer?: SpawnClaimer; env?: Record<string, string>; orderId?: string; blocking?: () => BlockingRecord | null;
    }): string | null {
  const started = target.profile !== undefined;
  const notReady = started ? notReadyWhy(run, target.label, sleep) : null;
  if (notReady !== null) return `${notReady}${abandonedStart(target, { run, claimer, env })}`;
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(target.label),
      addressed(carriedOrder(order, target), target.label,
        { ...launch, spawned: target.claimed, followUp: isFollowUp(target, context), context, orderId, blocking: blocking(), model: (target.profile as { model?: string } | undefined)?.model,
          // #832: the brief a ONE-SHOT order names; absent on every other order, and `addressed`'s default is then the engineer's, byte for byte.
          briefRole: order.briefRole })]);
  } catch (err) {
    // A STARTED PROCESS IS LEFT RUNNING HERE, and the causeKey is NOT recorded. It is a healthy, idle
    // session under a roster label, so the next tick's `route` offers it this same order by the ordinary
    // path; closing it would throw away a working engineer to tidy up a failed prompt.
    return `herdr refused the prompt to "${target.label}" (${firstLine(err)})`;
  }
  const untaken = started ? untakenWhy(run, target.label, sleep) : null;
  return untaken === null ? null : `${untaken}${abandonedStart(target, { run, claimer, env })}`;
}

/**
 * The order as it is TYPED: a reviewer's carries the sentence naming its verified checkout ({@link withReviewCheckout}).
 */
function carriedOrder(order: { session: string; prompt: string; }, target: { order?: { prompt: string; }; }) {
  return target.order === undefined ? order : { ...order, ...target.order };
}

/**
 * Has this STARTED agent reached the point where a prompt will be submitted, or why not (#3546, done-when 1)? `agent start` returning is
 * not it: a prompt sent before herdr reports `interactive_ready` can be typed and never submitted. Nothing is typed until it does.
 *
 * @returns why the order is held back, or `null` when the agent is ready
 */
function notReadyWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
  const ready = pollAgent(run, label, { met: (f) => f.ready && f.status === "idle", boundMs: READY_BOUND_MS, sleep });
  return ready.met ? null : `"${label}" started but herdr never reported it interactive-ready within ${READY_BOUND_MS / 1000}s `
    + `(${ready.last}); nothing was typed`;
}

/**
 * Re-read `label` every {@link START_POLL_MS} until `met` holds of what herdr says, or `boundMs` has gone by. The bound is the SUM OF
 * THE WAITS, injected like {@link clearContext}'s settle, so a test does not pay it and a real call is bounded to a little over it.
 *
 *
 * @returns `last` is the final reading, or why there was none
 */
function pollAgent(run: (args: string[]) => string, label: string, { met, boundMs, sleep }: { met: (facts: { status: string; ready: boolean; }) => boolean; boundMs: number; sleep: (ms: number) => void; }): { met: true; } | { met: false; last: string; } {
  let last = "herdr never answered";
  for (let waited = 0; ; waited += START_POLL_MS) {
    let facts: { status: string; ready: boolean; } | null = null;
    try {
      facts = readAgent(run, label);
      last = `${facts.status}, interactive_ready=${facts.ready}`;
    } catch (err) {
      last = `unreadable: ${herdrReason(err)}`;
    }
    if (facts !== null && met(facts)) return { met: true };
    if (waited >= boundMs) return { met: false, last };
    sleep(START_POLL_MS);
  }
}

/**
 * Read one agent: `{status, ready}`. THROWS when herdr cannot answer, and the caller says what that cost.
 */
export function readAgent(run: (args: string[]) => string, label: string): { status: string; ready: boolean; } {
  const agent = JSON.parse(run(["--session", "org", "agent", "get", herdrAgentName(label)]))?.result?.agent;
  if (agent === undefined) throw new Error("herdr's answer named no agent");
  return { status: String(agent.agent_status), ready: agent.interactive_ready === true };
}

/**
 * Did the agent TAKE the prompt just sent (#3546, done-when 2)? Waits {@link SUBMIT_BOUND_MS} for it to leave `idle`; if it has not, the text
 * is in the box unsubmitted (a newline landed where the submit should have), so the gate sends ONE Enter and waits {@link ENTER_BOUND_MS}.
 * The Enter is sent only on that evidence: an agent that went `working` is never sent one, or it would submit an empty line into its first turn.
 *
 * @returns why the order is UNDELIVERED, or `null` when the agent took it
 */
function untakenWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
  const taken = (f: { status: string; }) => PROMPT_TAKEN.has(f.status);
  if (pollAgent(run, label, { met: taken, boundMs: SUBMIT_BOUND_MS, sleep }).met) return null;
  try {
    run(["--session", "org", "agent", "send-keys", herdrAgentName(label), "enter"]);
  } catch (err) {
    return `"${label}" stayed idle ${SUBMIT_BOUND_MS / 1000}s after its prompt and the Enter was refused (${herdrReason(err)})`;
  }
  const after = pollAgent(run, label, { met: taken, boundMs: ENTER_BOUND_MS, sleep });
  return after.met ? null : `"${label}" never started a turn: still ${after.last} ${ENTER_BOUND_MS / 1000}s after one Enter, `
    + `${SUBMIT_BOUND_MS / 1000}s after its prompt`;
}

/** A seat this tick woke is working NOW: it is set to `working` in `live`, or added to it when this tick started it. */
function markWorking(live: { label: string; status: string; }[], label: string) {
  const entry = live.find((a) => a.label === label);
  if (entry) entry.status = "working";
  else live.push({ label, status: "working" });
}

// --- #2405: A SPAWNED ENGINEER STARTS IN ITS ROW'S WORKTREE, BECAUSE THE SPAWNER CLAIMED THE ROW FIRST ---
//
// Measured by the chairman watching `worker-6` on 2026-09-24 and re-read at `a7a91408a`: the pane opened in the
// primary checkout, which `launchGate` refuses, and its order named `role-worker-6`, which did not exist (six of
// the eight engineer addresses have no such directory). The order also offered whichever linked worktree `git
// worktree list` named, which makes a spawned engineer BORROW one -- possibly `role-worker-5` while `worker-5` works in it, two agents' git
// commands in one tree. `ceo` accepted the pre-claim on the chairman's message: this section is the claim, run
// by the spawner as the address it is about to start, from a linked worktree that address owns.

