import { readFileSync } from "node:fs";
import { readBlockingRecord } from "../blast-tail.ts";
import type { BlockingRecord } from "../blocking-impact.ts";
import { armOf, tripsArmOf } from "../worker-profile.ts";
import type { ReviewTrust } from "../review/review-trust.ts";
import { stateEntryPath } from "../host-config.ts";
import type { ServedRecord } from "../serve-by-run.ts";
import type { AccountLimit } from "../account-limit.ts";
import type { OrchestratorOneShot } from "../orchestrator-one-shot.ts";
import type { CeoOneShot } from "../ceo-one-shot.ts";
import { firstLine, herdrAgentName, herdrReason, closedNote, ORG_SESSION } from "../herdr-agents.ts";
import { isAbsentReviewerSeat } from "../seat/seat-retire-reset.ts";
import { FYI_STALE_MS, HANDOFF_STALE_MS, dropHandoffs, staleHandoffs } from "./seat-reset.ts";
import { CONTEXT_ACTION, CONTINUATION_ESCALATE_TO, MAX_DELIVERIES, continuationOf, endedSeatLine, engineerStarts, escalatedContinuation, postOutsideVerdictsOf, recordCapped, sleepSync, targetFor, type ClaimOrders, type HostLoad, type LaunchFacts, type OrderClock, whyUnavailable } from "./fyi-delivery-and-limits.ts";
import { spawnEnvironment, startBudgetOf, type ClaimRefused, type ClaimedRow, type SpawnClaimer, type ToolchainGate } from "./pull-request-spawn-orders.ts";
import { type ReviewerDeps } from "./reviewer-tokens-and-checkouts.ts";
import { defaultRun } from "./exit-and-limits.ts";
import { waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { handoffBacklog, waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
export { CLEAR_SETTLE_MS, clearContext, compactContext, prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
import { addressed } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { CONTEXT_PLACEHOLDER, HOST_REPOS, PRIMARY_CHECKOUT, addressed, launchAdvice, spawnedPrompt, trackerRepositoryOf } from "../ticket-mode/seat-prompt/delivered-text.ts";
import { fitBatch } from "../ticket-mode/seat-prompt/handoff-batch.ts";
export { BATCH_WRAPPER_BYTES, fitBatch, foldFyis } from "../ticket-mode/seat-prompt/handoff-batch.ts";
import { AGENT_ABSENT, NO_CLEAR_NOTE, wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";
export { NO_CLEAR_NOTE, wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";

/**
 * DROP THE EXPIRED FYIs, SAYING SO. `dropHandoffs` appends a retirement and the text stays in the log, so a drop loses nothing a person cannot read back.
 * @param expired the FYIs past their age, to drop
 * @param queuePath the queue file the drops are written to
 * @param seams the seams a caller may replace
 * @param seams.drop retires the FYIs from the queue
 * @param seams.say writes each dropped FYI's line, on stderr by default
 * @param seams.now the time, in milliseconds
 */
export function dropExpiredFyis(expired: readonly { id: string; session: string; prompt: string; queuedAt?: number; }[], queuePath: string, { drop = dropHandoffs, say = (line) => { process.stderr.write(line); }, now = Date.now() }: { drop?: typeof dropHandoffs; say?: (line: string) => void; now?: number; } = {}) {
  if (expired.length === 0) return;
  drop(queuePath, expired.map((f) => f.id));
  for (const fyi of expired) say(expiredFyiLine(fyi, now));
}

/**
 * The line a tick prints for an FYI it dropped unread: which seat, how old, and the opening of what it said, so the author can put it on a row.
 * @param fyi the FYI that was dropped
 * @param fyi.id its id
 * @param fyi.session the seat it was written for
 * @param fyi.prompt its text
 * @param fyi.queuedAt when it was queued, in milliseconds
 * @param now the time the line is printed, in milliseconds
 */
export function expiredFyiLine(fyi: { id: string; session: string; prompt: string; queuedAt?: number; }, now: number = Date.now()) {
  const first = fyi.prompt.replace(/\s+/g, " ").slice(0, 100);
  return `DROPPED FYI ${fyi.id} to ${fyi.session}: queued ${waitedFor(now - Number(fyi.queuedAt ?? now))} ago and no real order reached the seat inside `
    + `${Math.round(FYI_STALE_MS / 3_600_000)}h, so it asked nothing and is now stale. It began: "${first}"\n`;
}

/**
 * RETIRE THE FYIs A GATE ORDER CARRIED, once `deliver` has recorded that order as sent. A recipient that is not the addressed seat (`record`'s second
 * argument, #3568's re-route) did not receive what was written to the addressed one, so those FYIs stay held.
 * @param ids the ids of the FYIs the order carried
 * @param recipient the seat the order reached, when it was not the addressed seat
 * @param queuePath the queue file the FYIs are retired from
 * @param drop retires the FYIs from the queue
 */
export function retireRiddenFyis(ids: readonly string[] | undefined, recipient: string | undefined, queuePath: string, drop: typeof dropHandoffs = dropHandoffs) {
  if (ids === undefined || recipient !== undefined) return;
  drop(queuePath, [...ids]);
}

/** How many bytes of held FYIs ride one gate order: well inside {@link HANDOFF_BATCH_BYTES}, which the order's own text also spends from. */
const FYI_RIDE_BYTES = 16 * 1024;

/**
 * LET THE HELD FYIs RIDE THE GATE'S OWN ORDERS (#3562): each order addressed to a seat that has some takes them, up to {@link FYI_RIDE_BYTES}, and the
 * ids come back keyed by the order's causeKey so the caller retires them only when `deliver` records that order as sent. An order that is refused,
 * deferred or re-routed to a different seat carries nothing away: its FYIs stay held for the next tick.
 * @param orders the gate's orders, as they are delivered
 * @param held the FYIs held for a later tick
 * @param now the time, in milliseconds
 */
export function ridingGateOrders<GateOrder extends {session: string, causeKey: string, prompt: string}, F extends {id: string, session: string, prompt: string, queuedAt?: number}>(orders: readonly GateOrder[], held: readonly F[], now: number = Date.now()): { orders: GateOrder[]; rides: Map<string, string[]>; } {
  const rides: Map<string, string[]> = new Map();
  const taken = new Set();
  const carrying = orders.map((order) => {
    const mine = held.filter((f) => f.session === order.session && !taken.has(f.session));
    if (mine.length === 0) return order;
    taken.add(order.session);
    const { take } = fitBatch(mine, FYI_RIDE_BYTES, now);
    rides.set(order.causeKey, take.map((f) => f.id));
    return { ...order, prompt: `${order.prompt}\n\n${fyiSection(take, now)}` };
  });
  return { orders: carrying, rides };
}

/**
 * THE HELD FYIs, AS A SECTION OF THE ORDER THEY RIDE IN. It says they ask nothing and are readings at the moment they were sent, because that is
 * what separates luggage from the order the seat was woken for.
 * @param fyis the FYIs riding the order
 * @param now the time, in milliseconds
 */
function fyiSection(fyis: readonly { prompt: string; queuedAt?: number; }[], now: number) {
  const items = fyis.map((f, i) => `FYI ${i + 1} (queued ${waitedFor(now - Number(f.queuedAt ?? now))} ago):\n${f.prompt}`);
  return `WAITING FOR YOUR NEXT ORDER, THIS ONE: ${fyis.length} FYI${fyis.length === 1 ? "" : "s"} that asked nothing of you and so did not wake you. `
    + `Each is a reading at the moment it was sent -- re-read anything it names.\n\n${items.join("\n\n")}`;
}

/**
 * The stale-order lines a tick prints -- OVER WHAT IS STILL WAITING, not over what it read.
 *
 * `retired` is what this tick's deliveries carried, and subtracting it is the whole function. `main` used
 * to build these lines from the PRE-delivery list, so an order handed over seconds earlier was announced
 * as *"still not delivered"* -- and with a batch retiring dozens of ids at once that is dozens of false
 * statements per tick, in the one output an operator is meant to trust. Extracted so the subtraction is
 * pinned rather than living in a `main` no test can call.
 * @param handoffs the queued orders
 * @param retired the ids this tick's deliveries carried
 * @param now the time, in milliseconds
 */
export function staleReport(handoffs: readonly { id: string; session: string; queuedAt?: number; }[], retired: readonly string[], now: number = Date.now()): string[] {
  const gone = new Set(retired);
  return staleHandoffs(handoffs.filter((h) => !gone.has(h.id)), now)
    .map((h) => `STALE QUEUED ORDER ${h.id} -- written for "${h.session}" over `
      + `${Math.round(HANDOFF_STALE_MS / 3_600_000)}h ago and still not delivered. Nothing drops it; `
      + "check that session exists and is reachable.\n");
}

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
 * @param backlog the backlog of each session, the worst first
 * @param agents the live agents, or null when herdr did not answer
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

/**
 * THE ONE THING A COUNT DOES NOT SAY. Delivery is gated on the TARGET being between tasks, so a target
 * that is never between tasks holds its inbox for ever and no amount of ticking changes that. Nothing
 * here is dropped and nothing here is forced -- #1966's measurement is that forcing a delivery into a
 * working session wipes what it was doing -- so the only thing that clears a stalled inbox is that
 * session finishing a turn, or somebody noticing it never does.
 * @param worst the session whose inbox has held an order the longest
 * @param worst.session the session
 * @param worst.oldestMs how long its oldest order has waited, in milliseconds
 */
function stalledInboxAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: "${worst.session}" has held an order for ${waitedFor(worst.oldestMs)}. `
    + "An authored order is delivered only when the gate judges its target BETWEEN TASKS, so a session "
    + "that is never idle never receives one, and nothing here overrides that -- forcing a delivery into "
    + "a working session wipes what it was mid-way through (#1966). If this repeats, that session's "
    + "inbox is not being read: route around it, or stop sending it reports it does not need.\n";
}

/**
 * WHAT IS TRUE OF A SESSION THAT IS NOT THERE: it has no inbox, so nobody is failing to read one. And the order is
 * KEPT, because absent is not ended -- see {@link targetState}.
 * @param worst the session that is not there, and its order
 * @param worst.session the session
 * @param worst.oldestMs how long its order has waited, in milliseconds
 */
function absentAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: no session is labelled "${worst.session}", so its order (waiting ${waitedFor(worst.oldestMs)}) `
    + "has no addressee -- this is NOT a busy session's unread inbox. It is KEPT rather than dropped, because "
    + "the tick has no record that this session ended: it may be an instance the gate has not started yet "
    + "(a reviewer is started AFTER an order for it can already be queued), or one that was closed without "
    + "a teardown. If it is neither, re-send the order to whoever holds the row it names.\n";
}

/**
 * The session that wrote an order, from the line `prompt-session` puts in front of every prompt
 * ({@link attributed} in that file), or `null` when the order names nobody.
 * @param prompt the order's text, as the gate sent it
 */
export function authorOf(prompt: string): string | null {
  const found = /^Sent to you by `([^`]+)`/.exec(prompt);
  return found === null ? null : found[1];
}

/**
 * The reviewer instances' endings, from `reviewer-endings`: one JSON line per instance {@link endFinishedReviewers}
 * closed. A missing file is no endings. A LINE THAT CANNOT BE PARSED IS SKIPPED, the opposite of the spare ledger's
 * rule and for the opposite reason: that file counts failures, so an unreadable line must count against it; this
 * one is EVIDENCE OF AN ENDING, and an unreadable line cannot establish one -- an order is only ever dropped on
 * evidence that was read.
 * @param path the file of endings
 * @param read reads the file, `readFileSync` by default
 */
export function readReviewerEndings(path: string, read: typeof readFileSync = readFileSync): { session: string; at: string; }[] {
  let text;
  try {
    text = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return [];
    throw err;
  }
  return text.split("\n").filter((line) => line.trim() !== "").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

export function isAbsent(session: string, agents: readonly { label: string; }[]): boolean {
  return session !== "engineers" && !agents.some((a) => a.label === session);
}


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

/** `deliver`'s options: the seams a caller may replace, on top of the reviewer's own (`Partial<ReviewerDeps>`). */
type DeliverDeps = {
  run?: (args: string[]) => string; record?: (key: string, recipient?: string, options?: { noClear?: boolean; }, at?: number) => void;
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
} & Partial<ReviewerDeps>;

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
 * @param agents the live agents, each with its label and status
 * @param roster the sessions a pool order may be routed to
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
export function deliver(orders: readonly GateOrder[], agents: { label: string; status: string; }[], roster: string[],
  { run = defaultRun, record, counts, ineligibleReason, env, registerSpawn, drained, claimable, claimer, memory, hostLoad, claimRefused, oneShot, ceoOneShot,
    launch, reviewerEnv, reviewerToken, registerReviewer, checkout, registry, unavailable, sleep, contextRoot, codexConfig, clock, relane, goneSeats, claimOrders, toolchain,
    reviewerRefresh, now = Date.now, serve, accountPause, endRun, session }: DeliverDeps = {}): { sent: string[]; refused: string[]; stuck: string[]; outaged: string[]; settled: string[]; goneSeats: Map<string, string>; tokenFailures: string[]; } {
  const sent: string[] = [];
  const refused: string[] = [];
  const settled: string[] = [];
  const gone = new Map(goneSeats ?? []);
  const stuck: string[] = [];
  const outaged: string[] = [];
  const live = agents.filter((a) => !gone.has(a.label)).map((a) => ({ ...a }));
  const tokenFailures = reviewerRefresh?.(agents) ?? [];
  const starts = startBudgetOf(now);
  const spawnRun = starts.timed(run);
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
  if (continuation !== null) {
    claimOrders.counts.set(continuation.claim, continuation.number);
    claimOrders.append({ kind: "continuation", at, claim: continuation.claim, cause: gateOrder.cause, continuation: continuation.number,
      session: gateOrder.session, to: target.label, causeKey: gateOrder.causeKey });
  }
  if (target.profile !== undefined && target.claimed !== undefined) {
    claimOrders.append({ kind: "arm", at, session: target.label, row: target.claimed.row, ...(target.claimed.key ? { key: target.claimed.key } : {}), arm: armOf(target.claimed.row),
      tripsArm: tripsArmOf(target.claimed.row), model: target.profile.model });
  }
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
 * Type the order into `target` and, for a process this tick STARTED, make sure it was TAKEN (#3546).
 *
 * A STARTED AGENT IS PROMPTED ONLY ONCE herdr reports it interactive-ready ({@link notReadyWhy}), and the prompt is CONFIRMED by the agent
 * leaving `idle` ({@link untakenWhy}), with one Enter if it did not. Either failure ABANDONS the start ({@link abandonedStart}): the order
 * is UNDELIVERED with the reason, never STARTED. A refused prompt keeps the old behaviour -- the process is left running for the next tick's
 * `route` -- because nothing was typed into it. A standing session or a live instance is prompted exactly as before: it is not new, and its
 * prompt is not the first thing its terminal has been asked.
 * A started process is left running when its prompt is refused, and the causeKey is not recorded, because the next tick's `route` offers it the same order; closing it would throw away a working engineer.
 * A ONE-SHOT order names its brief, which is absent on every other order, and `addressed`'s default is then the engineer's, byte for byte.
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
          briefRole: order.briefRole })]);
  } catch (err) {
    return `herdr refused the prompt to "${target.label}" (${firstLine(err)})`;
  }
  const untaken = started ? untakenWhy(run, target.label, sleep) : null;
  return untaken === null ? null : `${untaken}${abandonedStart(target, { run, claimer, env })}`;
}

/**
 * The order as it is TYPED: a reviewer's carries the sentence naming its verified checkout ({@link withReviewCheckout}).
 * @param order the gate order being typed
 * @param order.session the session the order addresses
 * @param order.prompt the order's text
 * @param target the seat it is typed into, with the text it carries
 * @param target.order the text the seat carries over the order's own prompt
 * @param target.order.prompt the carried text itself
 */
function carriedOrder(order: { session: string; prompt: string; }, target: { order?: { prompt: string; }; }) {
  return target.order === undefined ? order : { ...order, ...target.order };
}

/**
 * Has this STARTED agent reached the point where a prompt will be submitted, or why not (#3546, done-when 1)? `agent start` returning is
 * not it: a prompt sent before herdr reports `interactive_ready` can be typed and never submitted. Nothing is typed until it does.
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the started seat
 * @param sleep waits ms between polls of herdr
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
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the seat
 * @param watch what to wait for, and for how long
 * @param watch.met whether herdr's reading is the one waited for
 * @param watch.boundMs how long to wait, in milliseconds
 * @param watch.sleep waits ms between polls of herdr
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
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the agent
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
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the seat
 * @param sleep waits ms between polls of herdr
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

/**
 * Undo a start whose first prompt did not land: close the workspace this tick opened, and release the row it claimed for the
 * role, so the gate offers the order again as an ORDER (the row reads unclaimed, a fresh process is started) and not as a second copy typed
 * on top of the text already in this one's box. The same two undos {@link spawnWorker} makes when the start itself fails.
 *
 *
 * @param target the seat whose start is undone, with its workspace and claimed row
 * @param target.label the roster label of the seat
 * @param target.workspace the workspace opened for the process, when there is one
 * @param target.claimed the row the start claimed, when there is one
 * @param seams the run, the claimer and the environment the undo is made with
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.claimer releases the row the start claimed
 * @param seams.env the environment the claimed row is released under
 * @returns a clause to append to the refusal being reported
 */
function abandonedStart(target: { label: string; workspace?: string; claimed?: ClaimedRow; }, { run, claimer, env }: { run: (args: string[]) => string; claimer?: SpawnClaimer; env?: Record<string, string>; }): string {
  const closed = target.workspace === undefined ? "" : closedNote(run, target.workspace);
  const released = target.claimed !== undefined && claimer !== undefined
    ? claimer.release(target.claimed, target.label, env ?? spawnEnvironment()) : "";
  return `${closed}${released}`;
}

/**
 * IS THIS ORDER A FOLLOW-UP, whose session already holds the first-contact preamble (#2538)? Only a target that was neither
 * started this tick (`profile`) nor cleared before the order does. A resume is kept too, but a process this tick STARTED for one is
 * new and knows nothing, so it is briefed however it was ordered.
 * @param target the target whose profile makes the order a follow-up
 * @param target.profile the profile of a process this tick STARTED; one started for a resume is new and knows nothing
 * @param context a {@link CONTEXT_ACTION} value
 */
function isFollowUp(target: { profile?: object; }, context: string) {
  return context !== CONTEXT_ACTION.CLEARED && target.profile === undefined;
}

/**
 * WHAT HAPPENS TO THE WINDOW BEFORE THIS ORDER (see {@link prepareContext}): `action` is a {@link CONTEXT_ACTION} value, `note` the
 * refusal of the context command when one was refused and the order still goes, and `undelivered` the refusal that stops it.
 * A process this tick STARTED has nothing to clear, so it is `cleared` without a command; a RESUME (#2470) is `kept` without one,
 * because its whole point is the context the session still has and a clear would wipe exactly what the interrupted turn had built.
 *
 * A REFUSED `/clear` OR `/compact` IS NOT A DELIVERY, AND IS NOT "DELIVERED ANYWAY" EITHER (#3546). The order goes after a refusal
 * that left the session reachable -- a window left big costs more than one cleared, which beats an order not sent -- but the word for
 * that was filed under `refused`, which the tick prints as UNDELIVERED, so one line said both. Now the order has ONE status: the
 * refusal rides on the DELIVERED line as `note`, and the prompt that follows is the real check, whose own refusal is UNDELIVERED. A refusal
 * that says the agent is gone (`agent_not_found`) is the one case where the order cannot land, and it stops here with herdr's words.
 *
 * @param order the order whose window is judged: its cause key and whether it is a resume
 * @param order.causeKey the order's cause key
 * @param order.resume whether the order is a RESUME (#2470), whose context is kept, never cleared
 * @param seams the run and sleep the context commands are typed with, the transcript root and clock they read, and the target and session they are sent to
 * @param seams.run runs a herdr command and returns what it printed
 * @param seams.sleep waits ms between polls of herdr
 * @param seams.contextRoot `contextRoot` is {@link instanceCacheRead}'s transcript root (#2688)
 * @param seams.clock records the time an order landed, which the next order's keep-or-clear reads
 * @param seams.target the target seat whose window is cleared, compacted or kept
 * @param seams.target.label the roster label of the target seat
 * @param seams.target.profile the profile of a process this tick STARTED, absent on a standing session or live instance
 * @param seams.session the herdr session the context commands are sent to
 */
function contextBefore(order: { causeKey: string; resume?: boolean; }, { run, sleep, contextRoot, clock, target, session }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock; session?: string;
        target: { label: string; profile?: object; };
    }): { action: string; note: string | null; } | { undelivered: string; } {
  if (order.resume === true) return { action: CONTEXT_ACTION.KEPT, note: null };
  if (target.profile) return { action: CONTEXT_ACTION.CLEARED, note: null };
  const { action, refusal, stateRefusal } = prepareContext(run, target.label, { sleep, contextRoot, clock, session });
  if (refusal === null) return { action, note: stateRefusal ?? null };
  return AGENT_ABSENT.test(refusal) ? { undelivered: refusal } : { action, note: refusal };
}

/**
 * #1311: THE OUTSIDE VERDICTS THIS TICK POSTS, or the one line that says they could not be read. The read is `registry`'s, so a throw from it is caught here too.
 * A verdict that cannot be read is posted on a later tick, since the block stays in the pane.
 * @param registry reads the reviewers this tick has started
 * @param run runs a herdr command and returns what it printed
 */
function outsideVerdictLines(registry: ReviewerDeps["registry"], run: (args: string[]) => string): string[] {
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
 * @param live the live seats, which the seat leaves
 * @param gone the seats that ended, with the reason, which the seat joins
 * @param label the roster label of the seat that ended
 * @param refusal herdr's words for the refusal
 */
function noteGoneSeat(live: { label: string; status: string; }[], gone: Map<string, string>, label: string, refusal: string) {
  if (!AGENT_ABSENT.test(refusal)) return;
  gone.set(label, firstLine(refusal));
  const at = live.findIndex((a) => a.label === label);
  if (at >= 0) live.splice(at, 1);
}
