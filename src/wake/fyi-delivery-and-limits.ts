import { readFileSync, writeFileSync } from "node:fs";
import { herdrAgentName } from "../agents/herdr-agents.ts";
import { reviewerInstance } from "../review/review-attribution.ts";
import { reviewerDoorPath } from "../reviewer/reviewer-door-path.ts";
import { OUTSIDE, VERDICT_DELIVERY_FLAG, outsideVerdictBlock, postOutsideVerdicts } from "../review/review-trust.ts";
import type { DoorRun } from "../review/review-trust.types.ts";
import { recordWrittenVerdicts } from "../pulls/verdict-delivery.ts";
import { machineryFlagOn } from "../org-health/fleet-build-readings.ts";
import { readReenqueueState } from "../work-gate/causes/pr-ejected.ts";
import { REVIEWER_STATE_DIR } from "../work-gate/vocabulary.ts";
import { pauseRefusal, type AccountLimit } from "../accounts/account-limit.ts";
import { isOneShotOrder, standInClaimer } from "../sessions/orchestrator-one-shot.ts";
import { isCeoOneShotOrder } from "../sessions/ceo-one-shot.ts";
import { SPARE_FAMILIES, familyMember } from "../pulls/arm-pr.ts";
import { CONTINUATION_CAUSES, MAX_CONTINUATIONS } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { MAX_SPAWNS_PER_TICK, isPilotOrder, isPullRequestSpawnOrder, ownRowOnly, reviewerEnvironment, rowRefOfOrder, spawnWorker, startsFresh, type ClaimRefused, type ClaimedRow, type ReviewerEntry, type SpawnClaimer, type ToolchainGate } from "./pull-request-spawn-orders.ts";
import { isReviewerOrder, repointedForReviewer, reviewerMismatch, reviewerTarget, type ReviewerDeps } from "./reviewer-tokens-and-checkouts.ts";
import { relaneTarget, routeWithFallback, type SpareInstance, withSpareInstances } from "./exit-and-limits.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import type { CeoOneShot } from "../sessions/ceo-one-shot.types.ts";
import type { OrchestratorOneShot } from "../sessions/orchestrator-one-shot.types.ts";
export { type OrderClock, NO_CLOCK } from "../ticket-mode/seat-prompt/order-clock.ts";
export { COMPACT_THRESHOLD_TOKENS, CONTEXT_ACTION, KEEP_FILL_TOKENS, KEEP_WITHIN_MS, STATE_FILE_MAX_BYTES, TRANSCRIPT_READER, instanceCacheRead, isPerRowInstance, isPersistentRole, keepsContext, newestTranscriptRead, overThreshold, recentOrderAction, stateFileVerdict } from "../ticket-mode/seat-prompt/context-window.ts";
export { CLEAR_TIMEOUT_MS, SETTLE_TEST_CLOCK_ENV, settleWaitMs, sleepSync } from "../ticket-mode/seat-prompt/context-reset.ts";
export { type LaunchFacts } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { holdsAsFyi } from "../ticket-mode/seat-prompt/handoff-batch.ts";

/**
 * After this many deliveries of the same cause, stop offering it and say so.
 *
 * Six is three attempts an hour at a twenty-minute window, so a cause reaches this after roughly two
 * hours of being offered and ignored. That is long enough to survive an agent restart or a slow turn, and
 * short enough that a genuinely stuck row is named while someone is still awake to read it.
 */
export const MAX_DELIVERIES = 6;

/** The host's 1-minute load average and the cores it has, as read once by whoever asks ({@link hostLoadRefusal}). */
export type HostLoad = {load: number, cores: number};

/**
 * Who takes this order: a session that is already free, or a process started for a role that has none.
 *
 * While the Claude allowance is spent no Claude seat is started, claimed for or prompted. A reviewer is a Codex seat, so it is asked before this check.
 * A ready row is offered only to its own spare or to a fresh worker, never to another row's idle instance.
 * A fallback owner is typed the fallback prompt, which says the fix is theirs.
 * Only a declared finishing order over the bound is re-laned; nothing else is a candidate for it.
 *
 * THE SPAWN IS THE REFUSAL PATH AND NOTHING ELSE. `route` is asked first and unchanged, so every order
 * that a standing session can take still goes to one -- this only runs where `deliver` used to write
 * `UNDELIVERED` and move on. That is what "beside the standing path, never in place of it" means in code.
 *
 * BOTH REASONS ARE REPORTED WHEN BOTH FAIL. A refusal that said only "no engineer is idle" would hide the
 * fact that a spawn was attempted and why it did not happen, which is precisely the question a pilot exists
 * to answer.
 *
 * @param order `fallbackPrompt` is the `prompt` typed INSTEAD when `fallback` is who receives it
 *
 *
 *
 *   (`memory`, from {@link ReviewerDeps}, is the memory hold both spawn paths ask -- {@link spawnMemoryGate}; `hostLoad` is the load reading
 *   the engineer spawn alone asks -- {@link hostLoadRefusal});
 *   `spawned` is how many ENGINEER processes this tick has already started -- see `MAX_SPAWNS_PER_TICK`, which a
 *   reviewer start never spends (#2401); `ineligibleReason` is {@link route}'s; `env` is the spawn's environment
 *   ({@link spawnEnvironment}); `relane` is {@link relaneTarget}'s clock and deferral record (#3465)
 * @param order.session the session the order names
 * @param order.causeKey the cause's dedupe key
 * @param order.prompt the prompt typed to the receiving session
 * @param order.cause the cause that raised the order, when named
 * @param order.title the row's title, passed on to the claim
 * @param order.fallback the label the order is routed to as a fallback
 * @param order.fallbackPrompt the `prompt` typed INSTEAD when `fallback` is who receives it
 * @param order.startFresh whether the order asks for a fresh engineer above the pilot's pace limits (#4524)
 * @param live the seats running now, each with its label and status
 * @param options the roles that may be spawned, and the tick's seams
 * @param options.roster the roles that may be spawned
 * @param options.deps the tick's seams, as {@link TargetDeps} describes them
 */
export function targetFor(order: SpawnOrder, live: { label: string; status: string; }[], { roster, deps }: { roster: string[]; deps: TargetDeps; }): TargetOutcome {
  if (isReviewerOrder(order)) return reviewerTarget(order, live, deps);
  if (deps.accountPause) return { refusal: pauseRefusal(deps.accountPause) };
  const routed = routeWithFallback(order, live, { roster: withSpareInstances(roster, live), ineligibleReason: ownRowOnly(order, deps.ineligibleReason) });
  if (!("refusal" in routed)) return labelTarget(order, routed.label, deps);
  const relaned = relaneTarget(order, { deferredSince: undefined, now: Date.now(), ...deps.relane, live, roster, ineligibleReason: deps.ineligibleReason, goneSeats: deps.goneSeats });
  if (relaned !== null) return "label" in relaned ? relaned : { refusal: `${routed.refusal}; not re-laned: ${relaned.refusal}` };
  const gates = spawnGatesRefuse(order, routed.refusal, deps);
  if (gates !== null) return gates;
  return spawnFor({ order, refusal: routed.refusal, live, roster, deps });
}

function labelTarget(order: SpawnOrder, label: string, deps: TargetDeps) {
  if (label === order.fallback && typeof order.fallbackPrompt === "string") {
    return { label, order: { prompt: order.fallbackPrompt } };
  }
  const wrong = reviewerMismatch(order, label);
  if (wrong !== null) return { refusal: wrong };
  return reviewerInstance(label) === null ? { label }
    : { label, order: repointedForReviewer({ session: label, prompt: order.prompt }, deps.checkout) };
}

/** The order a target is placed for: the session and cause it names, the prompt typed to the receiver, and where a fallback routes it. */
type SpawnOrder = { session: string; causeKey: string; prompt: string; cause?: string; title?: string; fallback?: string; fallbackPrompt?: string; startFresh?: boolean; };

/**
 * The tick's seams a target is placed through: the run and the environment, what it has already started, the claimer and the one-shots, and the holds a spawn asks.
 * `memory`, from {@link ReviewerDeps}, is the memory hold both spawn paths ask -- {@link spawnMemoryGate}; `hostLoad` is the load reading the engineer spawn alone asks -- {@link hostLoadRefusal};
 * `spawned` is how many ENGINEER processes this tick has already started -- see `MAX_SPAWNS_PER_TICK`, which a reviewer start never spends (#2401); `ineligibleReason` is {@link route}'s;
 * `relane` is {@link relaneTarget}'s clock and deferral record (#3465).
 */
type TargetDeps = {
  run: (args: string[]) => string; spawned: number; ineligibleReason?: (label: string) => string | null;
  relane?: { deferredSince: Map<string, number>; now: number; }; goneSeats?: ReadonlyMap<string, string>;
  env?: Record<string, string>; registerSpawn?: (role: string) => void; drained?: readonly string[];
  claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; claimer?: SpawnClaimer; hostLoad?: () => HostLoad;
  claimRefused?: ClaimRefused; oneShot?: OrchestratorOneShot; ceoOneShot?: CeoOneShot; toolchain?: ToolchainGate;
  accountPause?: AccountLimit | null;
} & ReviewerDeps;

/** A placed target: the label it takes, the profile it runs under, the row it claimed, and the workspace it works in. */
type PlacedTarget = { label: string; profile?: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow; workspace?: string; };

type TargetOutcome = {
  label: string; profile?: { kind: string; model: string; effort: string; }; claimed?: ClaimedRow;
  workspace?: string; reviewer?: true; order?: { prompt: string; };
} | { refusal: string; };

/** The pieces a spawn needs: the order, the routed refusal its own refusal is appended to, the live seats, the roster, and the tick's seams. */
type SpawnForArgs = { order: SpawnOrder; refusal: string; live: { label: string; status: string; }[]; roster: string[]; deps: TargetDeps; };

/**
 * The engineer pilot's holds before a spawn: the order must be a pilot's, the tick's start allowance and the host's load must have room, and the start budget must not be spent.
 * #4524: A CHAIRMAN ROW'S START IS NOT HELD BY THE TICK'S ALLOWANCE OR THE HOST'S LOAD; the memory floor, the claim's own checks (B4) and the address still are.
 * agent-org#1025: THE START BUDGET HOLDS A CHAIRMAN ROW TOO, since the starts it exists for are exactly the ones `startsFresh` lets past the pace limits. It is asked BEFORE the claim,
 * so a deferred start does not claim a row (a `node` startup of 9 to 14 s) only to release it.
 * @param order the order being placed
 * @param refusal the routed refusal the spawn's own refusal is appended to
 * @param deps the tick's seams: what it has started, the host's load, and the start budget
 * @returns the refusal the order ends with, or `null` when every hold is clear
 */
function spawnGatesRefuse(order: SpawnOrder, refusal: string, deps: TargetDeps): { refusal: string; } | null {
  if (!isPilotOrder(order)) return { refusal };
  const fresh = startsFresh(order);
  if (!fresh && deps.spawned >= MAX_SPAWNS_PER_TICK) return { refusal: `${refusal}, and this tick has already started ${deps.spawned} ` + `(MAX_SPAWNS_PER_TICK is ${MAX_SPAWNS_PER_TICK})` };
  const overloaded = fresh ? null : hostLoadRefusal(deps.hostLoad?.());
  if (overloaded !== null) return { refusal: `${refusal}; ${overloaded}` };
  const startsSpent = deps.startHold?.() ?? null;
  if (startsSpent !== null) return { refusal: `${refusal}; ${startsSpent}` };
  return null;
}

/**
 * The spawn itself: the claimer a one-shot run's claim is held by, the worker spawned for the order, and the spawn registered before its prompt is typed.
 * #832: A ONE-SHOT ORCHESTRATOR RUN'S CLAIM IS HELD, AND ITS RECORD OF A SPAWN WRITTEN, INSIDE THE CLAIMER (`standInClaimer`): the spawn's own order of checks is unchanged, and an order
 * with no guard or no claimer handed in is never spawned, so the hardware rule does not depend on a caller remembering it. #914: the ceo's one-shot run is guarded by its own `ceoOneShot`,
 * the same way, and never by the orchestrator's. agent-org#1520: A RED PULL REQUEST HAS NO ROW, so it is given NO claimer and NO claim check: there is no row to claim, and `spawnClaimability`
 * reads only a row key. The spawn is REGISTERED BEFORE THE PROMPT, because a refused prompt leaves the process running (see `deliver`).
 * @param spawn the order, the routed refusal, the live seats, the roster, and the tick's seams
 * @param spawn.order the order being placed
 * @param spawn.refusal the routed refusal the spawn's own refusal is appended to
 * @param spawn.live the live seats the worker is spawned beside
 * @param spawn.roster the roles that may be spawned
 * @param spawn.deps the tick's seams: the claimer, the one-shots, and the memory both spawn paths ask
 * @returns the placed target, or the refusal the spawn ends with
 */
function spawnFor({ order, refusal, live, roster, deps }: SpawnForArgs): PlacedTarget | { refusal: string; } {
  const pullRequest = isPullRequestSpawnOrder(order);
  const claimer = pullRequest ? undefined : isOneShotOrder(order) ? standInClaimer(deps.claimer, deps.oneShot, { rowOf: rowRefOfOrder, live }) : isCeoOneShotOrder(order) ? standInClaimer(deps.claimer, deps.ceoOneShot, { rowOf: rowRefOfOrder, live }) : deps.claimer;
  if (claimer !== undefined && "refusal" in claimer) return { refusal: `${refusal}; no spawn: ${claimer.refusal}` };
  const spawn = spawnWorker(order, { agents: live, roster: roster, run: deps.run, env: deps.env, drained: deps.drained, claimable: pullRequest ? undefined : deps.claimable, claimer, memory: deps.memory, claimRefused: deps.claimRefused, toolchain: deps.toolchain });
  if ("refusal" in spawn) return { refusal: `${refusal}; ${spawn.refusal}` };
  deps.registerSpawn?.(spawn.label);
  return { label: spawn.label, profile: spawn.profile, claimed: spawn.claimed, workspace: spawn.workspace };
}

/**
 * Why a NEW engineer must not start while the host is over its core count, or `null` (#3560, chairman via `ceo`, 2026-10-04).
 *
 * THE PAUSE IS DERIVED, NOT SET: no state file and no label, so nothing can be left on. The next tick reads the load again.
 * EXACTLY EQUAL DOES NOT REFUSE.
 *
 * THE THRESHOLD IS THE CORE COUNT THE CHAIRMAN NAMED, NOT A MEASURED OPTIMUM. It lowers nothing a running suite makes.
 * A reading that is absent (no seam, a test) is no refusal, as `memory` and `claimable` are.
 * @param reading the host's load and its cores, or undefined when none was read
 */
export function hostLoadRefusal(reading: HostLoad | undefined): string | null {
  if (reading === undefined || !(reading.load > reading.cores)) return null;
  return `host load ${Number(reading.load.toFixed(2))} is over its ${reading.cores} cores: no new engineer is started`;
}

/**
 * What a placed target costs the ENGINEER pilot's per-tick allowance: one for a process started for an engineer, none
 * for anything else -- a reviewer start never spends it, so `MAX_SPAWNS_PER_TICK` reads as it always did.
 * @param target the placed target
 * @param target.profile the profile the process runs under, when one was placed
 * @param target.reviewer whether the target is a reviewer's
 */
export function engineerStarts(target: { profile?: object; reviewer?: true; }): number {
  return target.profile !== undefined && target.reviewer !== true ? 1 : 0;
}

/**
 * Why this target cannot answer now, or `null`. A process this tick STARTED has a fresh allowance question no
 * transcript can answer yet, so it is not asked.
 * @param target the placed target
 * @param target.label the label of the seat it takes
 * @param target.profile the profile the process runs under, when one was placed
 * @param unavailable the reader of why a target cannot answer, by its label
 */
export function whyUnavailable(target: { label: string; profile?: object; }, unavailable: ((label: string) => string | null) | undefined): string | null {
  return target.profile ? null : (unavailable?.(target.label) ?? null);
}

/**
 * A capped cause: work-gate marked it `outageNow` when this run shares its reason with every other
 * one marked the same way -- GitHub itself refusing reads, not this row's own trouble -- so it is named
 * separately from `stuck`, which `finishTick` hands to `escalateStuck` one row at a time. Handing an
 * outage-marked cause to `escalateStuck` too would label as many rows `answer:ceo` as there are causes.
 * @param given the causes that are stuck and the ones named as an outage
 * @param given.stuck the causes still true after the most deliveries, named one row at a time
 * @param given.outaged the causes marked as an outage, named separately
 * @param order the cause's order
 * @param order.causeKey the cause's dedupe key
 * @param order.outageNow whether the cause is marked as an outage now
 * @param already how many times the cause was delivered
 */
export function recordCapped({ stuck, outaged }: { stuck: string[]; outaged: string[]; }, order: { causeKey: string; outageNow?: boolean; }, already: number) {
  if (order.outageNow) outaged.push(order.causeKey);
  else stuck.push(`${order.causeKey}: delivered ${already} times and the cause is still true`);
}

/** The session an order goes to instead of the worker once its claim has been sent {@link MAX_CONTINUATIONS} gate orders. */
export const CONTINUATION_ESCALATE_TO = "orchestrator";

/** gate orders sent so far per claim, and the writer of the next line */
export type ClaimOrders = {counts: Map<string, number>, append: (entry: Record<string, unknown>) => void};

/**
 * The order `orchestrator` receives in place of the worker's nth: the same cause and key, a new addressee, and the sentence that says why it is not the
 * worker's. The dead-owner fallback and `resume` are the worker's own routing and are dropped with it.
 * @param order the order the worker would receive
 * @param order.session the seat the order is addressed to
 * @param order.prompt the prompt typed to the worker
 * @param order.cause the cause that raised the order
 * @param order.causeKey the cause's dedupe key
 * @param order.fallback the label the order is routed to as a fallback
 * @param order.fallbackPrompt the prompt typed instead when the fallback receives it
 * @param order.fallbackOnlyIfAbsent whether the fallback applies only when the seat is absent
 * @param order.resume whether the order resumes the worker's session
 * @param given the claim the order is on, and the number of this gate order
 * @param given.claim the claim's name
 * @param given.number the nth gate order sent to the claim
 */
export function escalatedContinuation(order: { session: string; prompt: string; cause?: string; causeKey: string; fallback?: string; fallbackPrompt?: string; fallbackOnlyIfAbsent?: boolean; resume?: boolean; }, { claim, number }: { claim: string; number: number; }) {
  return { ...withoutKeys(order, "fallback", "fallbackPrompt", "fallbackOnlyIfAbsent", "resume"), session: CONTINUATION_ESCALATE_TO,
    prompt: `\`${order.session}\` HAS NOW BEEN SENT ${number - 1} GATE ORDERS ON ONE CLAIM (\`${claim}\`; the cap is ${MAX_CONTINUATIONS}, #4070), so the ${number}th comes to you `
      + "and not to it again: a third copy of a reminder the worker has not acted on costs it another full-context turn and has not moved it twice. Read the row and "
      + "its pull request, find what stops it, and either unblock it, release the claim or say on the row why it waits.\n\n"
      + `The order, as the worker would have received it (cause \`${order.cause}\`, key \`${order.causeKey}\`):\n\n${order.prompt}` };
}

/**
 * The number of this order on its claim, or `null` when it is not a repeat order to a live worker's claim or no record is kept: `number` is the nth gate
 * order to the claim (the record's count plus this one) and `escalated` is whether it is at or past {@link MAX_CONTINUATIONS}. Counted from what was
 * DELIVERED, so an order a refusal sends back is the same number on the next tick.
 * @param order the gate order, with the session it is addressed to and its cause
 * @param order.session the session the order is addressed to
 * @param order.cause the cause that raised the order
 * @param order.subject the row or subject the order concerns
 * @param live the seats running now
 * @param options the roles that may be spawned, and the gate orders sent per claim
 * @param options.roster the roles that may be spawned
 * @param options.claimOrders the gate orders sent per claim, or undefined when none is kept
 */
export function continuationOf(order: { session: string; cause?: string; subject?: string; }, live: { label: string; }[], { roster, claimOrders }: { roster: string[]; claimOrders: ClaimOrders | undefined; }): { claim: string; number: number; escalated: boolean; } | null {
  const claim = claimOrders === undefined ? null : claimOfOrder(order, live, roster);
  if (claim === null || claimOrders === undefined) return null;
  const number = (claimOrders.counts.get(claim) ?? 0) + 1;
  return { claim, number, escalated: number >= MAX_CONTINUATIONS };
}

/**
 * THE CLAIM A GATE ORDER BELONGS TO, or `null` when it is not a repeat order to a LIVE worker on one (#4070). Asked of the order's addressee before it is
 * routed: a spare instance holds exactly one row and is named for it (`worker-<row>`), so its claim IS the row; a standing engineer seat holds
 * successive claims, so its claim is the seat and the order's subject. Counting by the SESSION would charge one claim's orders to the next row the same
 * seat takes, and counting by the cause would give each cause its own allowance; neither is the claim.
 * @param order the gate order, with the session it is addressed to and its cause
 * @param order.session the session the order is addressed to
 * @param order.cause the cause that raised the order
 * @param order.subject the row or subject the order concerns
 * @param live the seats running now
 * @param roster the roles that may be spawned
 */
function claimOfOrder(order: { session: string; cause?: string; subject?: string; }, live: { label: string; }[], roster: string[]): string | null {
  if (!CONTINUATION_CAUSES.includes(String(order.cause)) || !live.some((a) => a.label === order.session)) return null;
  const member = familyMember(order.session, SPARE_FAMILIES);
  if (member !== null) return `row-${member.key === "" ? "" : `${member.key}#`}${member.number}`;
  return roster.includes(order.session) ? `${order.session}/${order.subject ?? order.cause}` : null;
}

/**
 * #3568: WHAT BECOMES OF AN ORDER ADDRESSED TO A SEAT THAT ENDED THIS TICK, none of it "nowhere to go" -- or `null` when the order is not about such a seat.
 * AN AUTHORED ORDER (a queued handoff, which carries `ids`) STAYS IN THE QUEUE: nothing was delivered, so nothing is retired, and the next tick's
 * {@link settleEndedOrders} re-addresses it to whoever holds what it names or drops it with its prompt kept. A DERIVED CAUSE IS DROPPED, because the gate
 * derives it again from the row on the next tick and an order written to the ledger now would suppress that for the whole wake window.
 *
 * @param order the order, with its cause key, the seat it is addressed to and its ids when it is authored
 * @param order.causeKey the cause's dedupe key
 * @param order.session the seat the order is addressed to
 * @param order.ids the ids of a queued handoff, present only when it is authored
 * @param gone the seats that ended this tick, each with why
 * @returns the line for the tick log
 */
export function endedSeatLine(order: { causeKey: string; session: string; ids?: string[]; }, gone: ReadonlyMap<string, string>): string | null {
  const why = gone.get(order.session);
  if (why === undefined) return null;
  return order.ids === undefined
    ? `DROPPED ${order.causeKey}: "${order.session}" ended this tick (${why}); the next tick derives it again from the row.`
    : `LEFT QUEUED ${order.causeKey}: "${order.session}" ended this tick (${why}); the queue keeps it for the next tick.`;
}
/**
 * `rows` is EVERY row the instance held, oldest first (#2407), and its ABSENCE is what marks a legacy line: one written before the field existed, which {@link consecutiveClean} counts for nothing. `released` (#2470, #2747) marks a line the GATE wrote when it took a claim back from a stalled, blocked, merged or gone holder: see {@link isReleaseLine}
 */
export type SpareCycle = { role: string, row: number | null, at: number, clean: boolean, why: string, rows?: number[], released?: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait" };

/**
 * Note that a process was STARTED for `role`. A registry entry already there means the previous instance left
 * without the teardown -- closed by hand, crashed -- and THAT is a failed cycle, written now because this is the
 * one moment the role is known to have been absent rather than merely missing from a partial list.
 * @param paths the registry file and the cycles file
 * @param paths.registry the file the registry is kept in
 * @param paths.cycles the file the failed cycles are appended to
 * @param role the role a process is started for
 * @param now the clock, in epoch ms
 */
export function registerSpawn(paths: { registry: string; cycles: string; }, role: string, now: number = Date.now()) {
  const registry = settleAbsentInstance(paths, role, now);
  registry[role] = { spawnedAt: now, rows: [] };
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
}

/**
 * A registry entry for a role that holds NO process is an instance that left without the teardown (closed by hand,
 * crashed): a FAILED cycle, written here and the entry dropped, because this is the one moment the role is known to
 * have been absent rather than merely missing from a partial list. Returns the registry without it.
 *
 * ASKED BEFORE A SPAWN'S CLAIM AS WELL AS AFTER IT (#2407): the claim runs as the new instance, and `row-claim`
 * refuses a spare a second row on the strength of this very registry, so a leftover entry would refuse the first
 * claim of the next instance to take that address -- and the lowest free address is chosen every tick, so nothing
 * would ever spawn again. Idempotent: the second call finds nothing.
 * @param paths the registry file and the cycles file
 * @param paths.registry the file the registry is kept in
 * @param paths.cycles the file the failed cycles are appended to
 * @param role the role whose entry is checked
 * @param now the clock, in epoch ms
 */
export function settleAbsentInstance(paths: { registry: string; cycles: string; }, role: string, now: number = Date.now()): Record<string, SpareInstance> {
  const registry = readSpareRegistry(paths.registry);
  if (registry[role] === undefined) return registry;
  appendSpareCycle(paths.cycles, absentInstanceCycle(role, registry[role], now));
  delete registry[role];
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
  return registry;
}

export function readSpareRegistry(path: string, read: typeof readFileSync = readFileSync): Record<string, SpareInstance> {
  try {
    return JSON.parse(String(read(path, "utf8")));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return {};
    throw err;
  }
}

/**
 * The failed cycle for an instance that left without the teardown, shared by {@link settleAbsentInstance} (a spawn
 * finds the leftover) and {@link settleGoneInstances} (the tick finds it, #2860).
 * @param role the role the instance was started for
 * @param instance the registry entry of the instance that left
 * @param now the clock, in epoch ms
 */
export function absentInstanceCycle(role: string, instance: SpareInstance, now: number): SpareCycle {
  const { rows } = instance;
  return { role, row: rows.length > 0 ? rows[rows.length - 1] : null, at: now, clean: false, rows,
    why: "the previous instance left without the teardown (closed by hand or crashed)" };
}

export function appendSpareCycle(path: string, cycle: SpareCycle) {
  writeFileSync(path, `${JSON.stringify(cycle)}\n`, { flag: "a" });
}

/**
 * #1311: THE GATE POSTS EACH OUTSIDE REVIEWER'S VERDICT, outside the sandbox, from the pane the reviewer wrote it in. It reads the registry for
 * the outside entries, and only those: an inside reviewer posts its own verdict through the door as it always did. The door runs with the
 * reviewer's identity (`reviewerEnvironment`), which the sandboxed reviewer never had.
 * Each pane is read once a tick, and recording a verdict starts the signal's clock when it is first seen.
 * @param registry the reviewers' registry, by session
 * @param run runs a command and returns what it printed
 * @param options the door's runner, a seam for a test, and the reviewers' state directory
 * @param options.doorRun the door's runner, a seam for a test
 * @param options.dir the reviewers' state directory
 */
export function postOutsideVerdictsOf(registry: Record<string, ReviewerEntry>, run: (args: string[]) => string, { doorRun, dir = REVIEWER_STATE_DIR }: { doorRun?: DoorRun; dir?: string; } = {}): string[] {
  const outside = outsideReviewersOf(registry);
  if (outside.length === 0) return [];
  const read = memoizedPaneReader(run);
  const delivery = machineryFlagOn(readReenqueueState(dir), VERDICT_DELIVERY_FLAG);
  const written = delivery ? writtenVerdicts(outside, read) : [];
  const recorded = delivery ? recordWrittenVerdicts({ dir, written, now: Date.now() }) : null;
  const lines = postOutsideVerdicts({ outside, read, env: (session) => reviewerEnvironment(session), door: reviewerDoorPath(), run: doorRun, delivery });
  return recorded === null ? lines : [recorded, ...lines];
}

function outsideReviewersOf(registry: Record<string, ReviewerEntry>) {
  return Object.entries(registry).flatMap(([session, entry]) => {
    if (entry.trust !== OUTSIDE) return [];
    const pr = reviewerInstance(session)?.number ?? null;
    return pr === null ? [] : [{ session, pr }];
  });
}

function writtenVerdicts(outside: ReturnType<typeof outsideReviewersOf>, read: (session: string) => string | null) {
  return outside.flatMap(({ session, pr }) => {
    const verdict = outsideVerdictBlock(read(session), pr, { bulleted: true });
    return verdict === null ? [] : [{ session, pr, head: verdict.head, verdict: verdict.verdict }];
  });
}

function memoizedPaneReader(run: (args: string[]) => string): (session: string) => string | null {
  const panes = new Map<string, string | null>();
  return (session) => {
    if (!panes.has(session)) panes.set(session, outsidePaneReader(run)(session));
    return panes.get(session) ?? null;
  };
}

/**
 * THE OUTSIDE REVIEWER'S PANE, read FAR deeper than {@link paneReader}'s forty lines: its verdict block is written at the end of a long review,
 * and the block is what the gate posts (#1311). The gate reads it once a tick, so the cost is one herdr call per outside reviewer.
 * @param run runs a command and returns what it printed
 */
export function outsidePaneReader(run: (args: string[]) => string): (label: string) => string | null {
  return (label) => {
    try {
      return run(["--session", "org", "agent", "read", herdrAgentName(label), "--source", "recent", "--lines", "400"]);
    } catch {
      return null;
    }
  };
}
