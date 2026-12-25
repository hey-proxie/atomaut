/**
 * Delivering a tick's orders in turn: each order is routed past the caps and continuations, served by a run or placed on a seat, recorded and said.
 */
import type { ServedRecord } from "../../readings/serve-by-run.types.ts";
import type { AccountLimit } from "../../accounts/account-limit.ts";
import type { OrchestratorOneShot } from "../../sessions/orchestrator-one-shot.ts";
import type { CeoOneShot } from "../../sessions/ceo-one-shot.ts";
import { armOf, tripsArmOf } from "../../worker-profile.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import { isAbsentReviewerSeat } from "../../seat/seat-retire-reset.ts";
import { CONTEXT_ACTION, CONTINUATION_ESCALATE_TO, MAX_DELIVERIES, continuationOf, endedSeatLine, engineerStarts, escalatedContinuation, postOutsideVerdictsOf, recordCapped, targetFor, whyUnavailable, type LaunchFacts, type OrderClock } from "../fyi-delivery-and-limits.ts";
import type { ClaimOrders, HostLoad } from "../fyi-delivery-and-limits.types.ts";
import { startBudgetOf, type ClaimRefused, type ClaimedRow, type SpawnClaimer, type ToolchainGate } from "../pull-request-spawn-orders.ts";
import type { ReviewerDependencies } from "../reviewer-tokens-and-checkouts.types.ts";
import { defaultRun } from "../exit-and-limits.ts";
import { AGENT_ABSENT, NO_CLEAR_NOTE, wakeIdOf } from "../../ticket-mode/seat-prompt/seat-delivery.ts";
import { contextBefore, promptTarget } from "./prompt-delivery.ts";

/** `deliver`'s options: the seams a caller may replace, on top of the reviewer's own (`Partial<ReviewerDependencies>`). */
type DeliverDeps = {
  run?: (args: string[]) => string; record?: (key: string, delivery?: { recipient?: string; noClear?: boolean; at?: number; }) => void;
  /** agent-org#1392: writes the RESET that ends a capped cause's run when its absent seat is started again (see `isAbsentReviewerSeat`). */
  endRun?: (causeKey: string, at: number) => void;
  /** agent-org#1307: the account's pause for this tick; while it holds, no Claude seat is started, claimed for or prompted, and no `claude -p` run is served. */
  accountPause?: AccountLimit | null;
  serve?: (order: { causeKey: string; }) => ServedRecord | null;
  counts?: Map<string, number>; ineligibleReason?: (label: string) => string | null;
  env?: Record<string, string>; registerSpawn?: (role: string) => void; drained?: readonly string[];
  claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; claimer?: SpawnClaimer; claimRefused?: ClaimRefused; oneShot?: OrchestratorOneShot; ceoOneShot?: CeoOneShot;
  memory?: () => string | null; hostLoad?: () => HostLoad; launch?: LaunchFacts; unavailable?: (label: string) => string | null;
  /** HEY-103: the herdr session a STANDING seat is cleared and prompted in, `org` by default. A process this call starts is started, and polled, in `org`. */
  session?: string;
  sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock;
  relane?: { deferredSince: Map<string, number>; now: number; }; goneSeats?: ReadonlyMap<string, string>; now?: () => number;
  claimOrders?: ClaimOrders; toolchain?: ToolchainGate;
  /** agent-org#1348: keeps each live reviewer's token past its margin, every tick; returns the reason each refresh failed, labelled. */
  reviewerRefresh?: (live: { label: string; status: string; }[]) => string[];
} & Partial<ReviewerDependencies>;

/** One order a tick delivers: the session and cause it names, the prompt typed to the seat, and what a resume, an outage or a fresh start carries with it. */
type GateOrder = { session: string; causeKey: string; prompt: string; cause?: string; title?: string; replaces?: { branch: string; }[]; resume?: boolean; outageNow?: boolean; startFresh?: boolean; briefRole?: string; trust?: ReviewTrust; };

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
 * A seat that ended, by release or by herdr's refusal, is left out of `live`, so no order is routed to it and herdr is not called about it again.
 * Reviewer tokens are refreshed at the top of every tick, not only when an order is delivered, so a reviewer running through a quiet stretch does not reach its expiry.
 * Only `agent start` is timed, and only the spawn paths use the timed run; the context and prompt calls keep the caller's.
 * The outside verdicts are posted first, so a verdict is not held behind this tick's other orders.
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
 * @param orders the orders this tick delivers
 * @param targets the live agents, and the sessions a pool order may be routed to
 * @param targets.agents the live agents, each with its label and status
 * @param targets.roster the sessions a pool order may be routed to
 * @param seams the seams a caller may replace, on top of the reviewer's own
 * @param seams.run runs a herdr command and returns what it printed, `defaultRun` by default
 * @param seams.record records an order as sent under its cause key, with the recipient and the time
 * @param seams.counts how many times each cause was delivered, so a cap can be applied
 * @param seams.ineligibleReason says why a label may not be started, or null
 * @param seams.env the environment a started process runs under
 * @param seams.registerSpawn is told of every process this tick starts
 * @param seams.drained the roles the drain holds back, which a spawn must not start into
 * @param seams.claimable the spawn's precheck, for whether a row can be claimed
 * @param seams.claimer claims the row for a spawn before its pane opens
 * @param seams.memory the hold for a host short of memory, or null
 * @param seams.hostLoad reads the host's load for the spawn decision
 * @param seams.claimRefused the refusal of a claim, for a spawn
 * @param seams.oneShot runs a ONE-SHOT orchestrator order
 * @param seams.ceoOneShot runs a ONE-SHOT CEO order
 * @param seams.launch the launch facts a standing session's worktree is judged by
 * @param seams.reviewerEnv the environment of a reviewer's process
 * @param seams.reviewerToken mints a reviewer's token for its checkout
 * @param seams.registerReviewer is told of every reviewer instance this tick starts
 * @param seams.checkout the reviewer checkout's git and filesystem seams
 * @param seams.registry reads the reviewers this tick has started
 * @param seams.unavailable says why a session cannot answer now, or null
 * @param seams.sleep waits ms between polls of herdr, injected only by a test
 * @param seams.contextRoot the transcript root the context is read from
 * @param seams.codexConfig reads the reviewer's codex config
 * @param seams.clock the standing seats' last-order record and the time
 * @param seams.relane the clock and deferral record for re-laning a finishing order
 * @param seams.goneSeats the seats the tick has found ended, by label, with the reason
 * @param seams.claimOrders the claim-orders record
 * @param seams.toolchain the toolchain gate for a spawn
 * @param seams.reviewerRefresh keeps each live reviewer's token past its margin, and returns the failures, labelled
 * @param seams.now the clock that mints each delivery's order id
 * @param seams.serve serves an order by a run when one holds it, or null
 * @param seams.accountPause the account's pause for this tick
 * @param seams.endRun writes the reset that ends a capped cause's run
 * @param seams.session the herdr session a standing seat is cleared and prompted in
 */
export function deliver(orders: readonly GateOrder[], { agents, roster }: { agents: { label: string; status: string; }[]; roster: string[]; }, seams: DeliverDeps = {}): { sent: string[]; refused: string[]; stuck: string[]; outaged: string[]; settled: string[]; goneSeats: Map<string, string>; tokenFailures: string[]; } {
  const tokenFailures = seams.reviewerRefresh?.(agents) ?? [];
  const state = deliveryStateOf(seams, agents, roster);
  state.settled.push(...outsideVerdictLines(state.registry, state.run));
  for (const gateOrder of orders) {
    const placed = deliverOneOrder(gateOrder, state);
    if (placed !== null) state.spawned += engineerStarts(placed);
  }
  return { sent: state.sent, refused: state.refused, stuck: state.stuck, outaged: state.outaged, settled: state.settled, goneSeats: state.gone, tokenFailures };
}

function deliveryStateOf(seams: DeliverDeps, agents: { label: string; status: string; }[], roster: string[]): DeliveryState {
  const gone = new Map(seams.goneSeats);
  const run = seams.run === undefined ? defaultRun : seams.run;
  const now = seams.now === undefined ? Date.now : seams.now;
  const starts = startBudgetOf(now);
  const spawnRun = starts.timed(run);
  return { ...seams, sent: [], refused: [], settled: [], stuck: [], outaged: [], gone,
    live: agents.filter((a) => !gone.has(a.label)).map((a) => ({ ...a })), spawned: 0, roster, agents, spawnRun, starts, run, now };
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
  const continuation = continuationOf(gateOrder, state.live, { roster: state.roster, claimOrders: state.claimOrders });
  const order = continuation?.escalated ? escalatedContinuation(gateOrder, continuation) : gateOrder;
  const already = state.counts?.get(order.causeKey) ?? 0;
  const restart = already >= MAX_DELIVERIES && isAbsentReviewerSeat(order.session, { registry: state.registry?.() ?? {}, agents: state.agents });
  if (already >= MAX_DELIVERIES && !restart) {
    recordCapped({ stuck: state.stuck, outaged: state.outaged }, order, already);
    return null;
  }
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
  state.record?.(order.causeKey, { at: state.now() });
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
  const target = targetFor(order, state.live, { roster: state.roster, deps: { run: state.spawnRun, spawned: state.spawned, ineligibleReason: state.ineligibleReason, env: state.env, registerSpawn: state.registerSpawn, drained: state.drained, startHold: state.starts.hold, claimable: state.claimable, claimer: state.claimer, memory: state.memory, hostLoad: state.hostLoad, claimRefused: state.claimRefused, oneShot: state.oneShot, ceoOneShot: state.ceoOneShot, reviewerEnv: state.reviewerEnv, reviewerToken: state.reviewerToken, registerReviewer: state.registerReviewer, checkout: state.checkout, registry: state.registry, codexConfig: state.codexConfig, relane: state.relane, goneSeats: state.gone, toolchain: state.toolchain, accountPause: state.accountPause } });
  if ("refusal" in target) {
    settleRefusal(order, target.refusal, state);
    return null;
  }
  const why = whyUnavailable(target, state.unavailable);
  if (why === null) return target;
  state.refused.push(`${order.causeKey}: ${why}`);
  return null;
}

function settleRefusal(order: GateOrder, refusal: string, state: DeliveryState): void {
  const left = endedSeatLine(order, state.gone);
  if (left === null) state.refused.push(`${order.causeKey}: ${refusal}`);
  else state.settled.push(left);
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
    refuseSeat({ order, label: target.label, refusal: before.undelivered, state });
    return null;
  }
  return { action: before.action, note: before.note, noClear: before.action !== CONTEXT_ACTION.CLEARED };
}

function refuseSeat({ order, label, refusal, state }: { order: GateOrder; label: string; refusal: string; state: DeliveryState; }): void {
  state.refused.push(`${order.causeKey}: ${refusal}`);
  noteGoneSeat({ live: state.live, gone: state.gone, label, refusal });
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
  refuseSeat({ order, label: target.label, refusal: failure, state });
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
  if (state.record) state.record(order.causeKey, { recipient: target.label !== gateOrder.session ? target.label : undefined, noClear: cleared.noClear, at });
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

/**
 * WHAT A LANDED DELIVERY WRITES TO THE CLAIM-ORDERS RECORD (#4070): one `continuation` line for a numbered repeat order (claim, cause, number, and who
 * got it), and one `arm` line for a worker this delivery STARTED -- written at the spawn, once, so a report groups by arm without recomputing it. The line carries BOTH
 * arms (`arm`, the calm A/B's, and `tripsArm`, the round-trips A/B's, #4182), so the 2 by 2 is read from one record.
 * The model is what the worker started on, so the escalation reads it from this record and never from the row's label, which a restart does not change.
 * @param claimOrders the claim-orders record, when one is kept
 * @param landed the delivery that landed
 * @param landed.gateOrder the order as the gate held it
 * @param landed.gateOrder.session the seat the order was addressed to
 * @param landed.gateOrder.cause what the order is about
 * @param landed.gateOrder.causeKey the order's cause key
 * @param landed.target the seat the order landed on
 * @param landed.target.label the seat's label
 * @param landed.target.profile the profile of a process this delivery STARTED
 * @param landed.target.profile.model the model the process started on
 * @param landed.target.claimed the row the process claimed
 * @param landed.continuation the numbered repeat order, or null
 * @param landed.at the ledger line's own timestamp
 */
function noteClaimOrders(claimOrders: ClaimOrders | undefined, { gateOrder, target, continuation, at }: {
        gateOrder: { session: string; cause?: string; causeKey: string; }; target: { label: string; profile?: { model?: string; }; claimed?: ClaimedRow; };
        continuation: { claim: string; number: number; } | null; at: number;
    }) {
  if (claimOrders === undefined) return;
  if (continuation !== null) noteContinuation({ claimOrders, gateOrder, label: target.label, continuation, at });
  if (target.profile !== undefined && target.claimed !== undefined) noteArm({ claimOrders, label: target.label, claimed: target.claimed, model: target.profile.model, at });
}

function noteContinuation({ claimOrders, gateOrder, label, continuation, at }: { claimOrders: ClaimOrders; gateOrder: { session: string; cause?: string; causeKey: string; }; label: string; continuation: { claim: string; number: number; }; at: number; }): void {
  claimOrders.counts.set(continuation.claim, continuation.number);
  claimOrders.append({ kind: "continuation", at, claim: continuation.claim, cause: gateOrder.cause, continuation: continuation.number,
    session: gateOrder.session, to: label, causeKey: gateOrder.causeKey });
}

function noteArm({ claimOrders, label, claimed, model, at }: { claimOrders: ClaimOrders; label: string; claimed: ClaimedRow; model?: string; at: number; }): void {
  claimOrders.append({ kind: "arm", at, session: label, row: claimed.row, ...(claimed.key ? { key: claimed.key } : {}), arm: armOf(claimed.row),
    tripsArm: tripsArmOf(claimed.row), model });
}

/**
 * The tick-log suffix of a numbered repeat order.
 * @param continuation the numbered repeat order, or null
 * @param continuation.number the number of the repeat order
 * @param continuation.escalated whether the repeat order is sent on to the escalation seat
 */
function continuationNote(continuation: { number: number; escalated: boolean; } | null) {
  if (continuation === null) return "";
  return ` [continuation ${continuation.number}${continuation.escalated ? ` -> ${CONTINUATION_ESCALATE_TO}` : ""}]`;
}

/**
 * #1311: THE OUTSIDE VERDICTS THIS TICK POSTS, or the one line that says they could not be read. The read is `registry`'s, so a throw from it is caught here too.
 * A verdict that cannot be read is posted on a later tick, since the block stays in the pane.
 * @param registry reads the reviewers this tick has started
 * @param run runs a herdr command and returns what it printed
 */
function outsideVerdictLines(registry: ReviewerDependencies["registry"], run: (args: string[]) => string): string[] {
  try {
    return postOutsideVerdictsOf(registry?.() ?? {}, run);
  } catch (err) {
    return [`outside verdicts not read this tick: ${firstLine(err)}`];
  }
}

/**
 * A seat this tick woke is working NOW: it is set to `working` in `live`, or added to it when this tick started it.
 * @param live the live seats, changed in place
 * @param label the roster label of the seat that was woken
 */
function markWorking(live: { label: string; status: string; }[], label: string) {
  const entry = live.find((a) => a.label === label);
  if (entry) entry.status = "working";
  else live.push({ label, status: "working" });
}

/**
 * #3568: A SEAT HERDR SAYS IS GONE IS LEFT OUT OF EVERY LATER ORDER OF THE TICK. `refusal` is herdr's own words, and only `agent_not_found` ({@link AGENT_ABSENT}) is
 * "gone": a busy or blocked seat still exists and keeps its place. One call that found the seat missing is the whole cost -- the tick of 2026-10-04T21:49Z asked herdr
 * about `worker-2702` seven times and every answer was the first one. A seat that DIES BETWEEN the roster read and the prompt still costs that one refusal, and says so.
 * @param given the live seats the seat leaves, the seats that ended joined by it, its roster label, and herdr's words for the refusal
 * @param given.live the live seats, which the seat leaves
 * @param given.gone the seats that ended, with the reason, which the seat joins
 * @param given.label the roster label of the seat that ended
 * @param given.refusal herdr's words for the refusal
 */
function noteGoneSeat({ live, gone, label, refusal }: { live: { label: string; status: string; }[]; gone: Map<string, string>; label: string; refusal: string; }) {
  if (!AGENT_ABSENT.test(refusal)) return;
  gone.set(label, firstLine(refusal));
  const at = live.findIndex((a) => a.label === label);
  if (at !== -1) live.splice(at, 1);
}
