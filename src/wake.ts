#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: wake -- deliver work-gate's orders to the sessions that can take them. The other half of #912.
/**
 * No session may keep its own cron that wakes a model: a session that can wake itself will, and nothing in the repository would see it.
 */
import { homeHostConfig } from "./host/host-config.ts";
import { carriedKeys, digestDue, digestPathFrom, flushOrders, namesRedMain, readDigest, ridingDigest, routeOrders, settleRidden } from "./routes/triage-route.ts";
import { pathToFileURL } from "node:url";
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { haikuDefaultOn, type Routed } from "./routes/engineer-route.ts";
import { decisionLogPathFrom, decisionSwitchesPath } from "./decisions/decision-provider.ts";
import { JUDGMENT_CAUSES } from "./failures/cause-declaration.ts";
import { readReviewerRegistry } from "./work-gate/causes/org-health-reviewer-auth.ts";
import { REPO } from "./project/project-identity.ts";
import { roleBriefPath } from "./project/project-roles.ts";
import { serveOrdersByRun } from "./readings/serve-by-run.ts";
import type { AccountLimit } from "./accounts/account-limit.ts";
import { createOrchestratorOneShot } from "./sessions/orchestrator-one-shot.ts";
import { createCeoOneShot } from "./sessions/ceo-one-shot.ts";
import { spawnMemoryGate } from "./host/spawn-memory-floor.ts";
import { readAgents, firstLine } from "./agents/herdr-agents.ts";
import { drainNow, escalationMemory, exitCannotAsk, keptClaimsPath, memoised, performReleases, poolEligibility, poolEngineerReason, printCycles, pruneGoneKeptClaims, readKeptClaims, settleEndedOrders, withCiFailureClass, withReviewDepth, writeKeptClaims } from "./wake/ci-class-and-spares.ts";
import { MAX_DELIVERIES, registerSpawn, settleAbsentInstance } from "./wake/fyi-delivery-and-limits.ts";
import { claimOrdersIn, claimOrdersPath, deferralAges, escalateStuck, orderClockIn, readDeferralHistory, readHostLoad, readLedgerDeliveries, readTextOrNull, refusalReport, startBudgetDeferrals } from "./wake/merge-queue-wait.ts";
import { START_BUDGET_MS, reviewerAppOf, rosterFrom, type ReviewerEntry } from "./wake/pull-request-spawn-orders.ts";
import { EXIT, defaultGh, defaultRun, guardedGh, limitMenuTick, allowanceRefusal } from "./wake/exit-and-limits.ts";
import { HOME_SETTINGS } from "./project/project-config.ts";
import { HOST_REPOS, backlogReport, deliver, dropExpiredFyis, foldFyis, handoffBacklog, retireRiddenFyis, ridingGateOrders, staleReport, trackerRepositoryOf } from "./wake/fyi-queue.ts";
import { layoutUnder, readRowForTier, rebuildCheckOn, routesForStarts, sayClaimRefusal, sayToolchainRefusal, spawnClaimability, spawnClaimer, type RouteKey, withOneShotLanes, worktreeToolchainReason } from "./wake/release-line-and-seats.ts";
import { RESET, VOIDED, deliveryCounts, handoffQueuePath, isLeadSeat, ledgerPathFrom, nothingToDeliver, parseOrders, readHandoffs, undelivered } from "./wake/seat-reset.ts";
import { WAKE_TTL_MS, deliverHandoffs, dropUnknownHandoffs, endedRuns, holderOf, ledgerLine, readLedger, sparePathsFrom } from "./wake/session-endings.ts";
import { refreshLiveReviewerTokens, registerReviewer, reviewerPathsFrom, reviewerTokenMinter } from "./wake/reviewer-tokens-and-checkouts.ts";
import { claimOrdersText, escalatedRoutes, instanceRefused, performEscalations } from "./wake/haiku-escalation.ts";
import { orderStallOrdersNow, panePromptOrdersNow } from "./wake/org-health-tick-readings.ts";
export { escalatedRoutes, escalationsNow, instanceRefused, performEscalations } from "./wake/haiku-escalation.ts";
export type { EscalationDeps, HaikuDefaultEvidence } from "./wake/haiku-escalation.ts";
export { orderStallOrdersNow, panePromptOrdersNow, PROMPT_SCREENS, promptOnScreen, readPromptPanes } from "./wake/org-health-tick-readings.ts";

/**
 * The tick is a script, not a model turn, so a model is woken only with its answer already in its prompt.
 * Only `idle` and `done` sessions take an order, because herdr types into a live terminal and a working one would interleave with its own output; herdr refuses a `blocked` one itself, and it is not to be routed around.
 * `unknown` is not wakeable: a pane with no detected agent in it is a bare shell, and waking it would type a prompt into that shell.
 * An order with nowhere to go exits ATTENTION and names its session, so a declined order is never silent.
 * Runtime state sits beside the ledger in one directory, and the linked worktrees live in the host's own directory unless a run names another, so a test can drive this entry through PATH stubs without the claim creating `role-<name>` beside the real checkout.
 * The prune runs before the quiet exit below, because the tick with nothing to deliver is the commonest and a record for a row nobody offers is only reached by a prune that runs on it; the prune reads no order and delivers nothing.
 * A queued order is work even when the gate found none, because a handoff's common case is a quiet gate, and exiting quiet on an empty stdin would leave the queue undelivered exactly when it matters most.
 * A held FYI is not work: it waits for a real order, so a queue of nothing else is a quiet tick, unless one has expired and still needs dropping.
 * The backlog is reported before the cannot-ask exit, since a tick that cannot reach herdr delivers nothing and is the one tick where a backlog most needs saying; `readAgents` comes first because a report that says whether a target exists needs the list of what does.
 * A Haiku start that has not coped is restarted on Sonnet before anything is delivered, and what it restarted is working now.
 * The account's pause is read before anything that could start a Claude seat, and is `null` with the flag off.
 * With no pause in force, a seat parked on the limit menu whose reset has passed is freed, so it can take work again.
 * An order that has waited on a busy session past the bound is told to `ceo` before this tick delivers, and rides `orders` like any gate order.
 * Authored orders go first: one has already been refused and has been waiting, while a derived cause is re-derived unchanged by the next tick if it loses the session to this one.
 * While the pause holds, a handoff to a Claude seat is refused as an out-of-allowance seat is, since a Codex reviewer is not a Claude seat.
 * A ready `lane:orchestrator` row becomes a one-shot run's order here, after the ledger's reads, when `workers.orchestratorOneShot` is on.
 * An order whose class the project set to `run` is served here, before `deliver`, because `deliver` is synchronous and a run is not.
 * A seat the first delivery found ended is ended for the second, so a tick says `agent_not_found` once per label rather than once per order.
 * A live reviewer's token is refreshed before it expires, so the `gh` wrapper in its sandbox never has to mint with the key; an outside reviewer has no app, so it gets none, and a failed refresh keeps the token until it runs out.
 * What the provider is told about an order beside its cause is asked of every gate order, not of the candidates, so a red main whose order went out minutes ago still reads red.
 * `stdin` reads the orders the gate printed.
 */
export async function main(stdin: () => string = () => readFileSync(0, "utf8")) {
  const paths = startTick(process.argv);
  const input = readTickInput(paths, stdin);
  const gate = performGateActions(paths, input);
  const queued = queuedWorkOf(input.handoffs, gate.agents, { roster: paths.roster, ledgerPath: paths.ledgerPath, queuePath: paths.queuePath, accountPause: gate.accountPause });
  const withStalls = withStallOrders(paths, gate, queued);
  const handoffs = deliverHandoffsNow({ paths, agents: gate.agents, queued, gate });
  const routed = await routeTick({ paths, digestFile: input.digestFile, fyis: queued.fyis, withStalls, ordersCount: gate.orders.length });
  const ready = await readyOrders({ paths, todo: routed.todo, accountPause: gate.accountPause });
  deliverAndFinish({ paths, gate, handoffs, routed, ready });
}

type TickPaths = ReturnType<typeof startTick>;
type GateTick = ReturnType<typeof performGateActions>;
type QueuedTick = ReturnType<typeof queuedWorkOf>;
type WithStalls = ReturnType<typeof withStallOrders>;
type HandoffsTick = ReturnType<typeof deliverHandoffsNow>;
type RoutedTick = Awaited<ReturnType<typeof routeTick>>;
type ReadyTick = Awaited<ReturnType<typeof readyOrders>>;
type ReviewerTick = ReturnType<typeof reviewerTokensOf>;
type EscalationSeams = { run: (args: string[]) => string; ask: NonNullable<Parameters<typeof escalateStuck>[2]>["ask"]; };
type DeliverOptions = NonNullable<Parameters<typeof deliver>[2]>;
type TickWiring = { paths: TickPaths; gate: GateTick; handoffs: HandoffsTick; routed: RoutedTick; ready: ReadyTick; reviewer: ReviewerTick; };

function startTick(argv: string[]) {
  refuseUnknownTickFlags();
  const ledgerPath = ledgerPathFrom(argv);
  if (argv.includes("--cycles")) printCycles(ledgerPath);
  return {
    ledgerPath, emittedPath: `${dirname(ledgerPath)}/wake-emitted`, queuePath: handoffQueuePath(ledgerPath),
    roster: rosterFrom(argv), hostLayout: layoutUnder(flagValue(argv, "worktrees-dir") ?? HOST_REPOS),
  };
}

function refuseUnknownTickFlags(): void {
  refuseUnknownFlags(["--ledger", "--roster", "--cycles", "--worktrees-dir"], {
    entry: import.meta.url, command: "node packages/agent-org/src/wake.ts",
  });
}

function readTickInput({ ledgerPath, queuePath, hostLayout }: TickPaths, stdin: () => string) {
  for (const line of pruneGoneKeptClaims(keptClaimsPath(ledgerPath), { primary: hostLayout.primary })) process.stdout.write(`${line}\n`);
  const gateOrders = parseOrders(stdin());
  const handoffs = readHandoffs(queuePath);
  const early = foldFyis(handoffs);
  const digestFile = digestPathFrom(ledgerPath);
  exitIfNothingToDeliver(gateOrders, early, { ledgerPath, digestFile });
  return { gateOrders, handoffs, digestFile };
}

function performGateActions({ ledgerPath, hostLayout }: TickPaths, { gateOrders, handoffs }: ReturnType<typeof readTickInput>) {
  const agents = readAgents();
  if (agents === null) exitCannotAsk(gateOrders.length, handoffs);
  const { orders, failed: releasesNotDone, goneSeats: released } = performReleases(gateOrders, agents, { ledgerPath, hostLayout });
  const accountPause = limitMenuTick(agents);
  const escalated = performEscalations(agents.map((a) => a.label), { run: defaultRun, gh: defaultGh, post: guardedGh, ledgerPath, worktreesDir: hostLayout.worktreesDir, launch: hostLayout,
    haikuDefault: { on: haikuDefaultOn({ switchesPath: decisionSwitchesPath(HOME_SETTINGS) }), refused: (label) => instanceRefused(label) }, accountPause });
  for (const line of escalated.lines) process.stdout.write(`${line}\n`);
  return { agents, orders, releasesNotDone, released, accountPause, escalated };
}

function withStallOrders({ ledgerPath }: TickPaths, { orders }: GateTick, { backlog }: QueuedTick) {
  return [...orders, ...orderStallOrdersNow({ ledgerPath, emitted: new Set(orders.map((o) => o.causeKey)), backlog }), ...panePromptOrdersNow({ ledgerPath })];
}

function deliverHandoffsNow({ paths, agents, queued, gate }: { paths: TickPaths; agents: GateTick["agents"]; queued: QueuedTick; gate: GateTick; }) {
  const unavailable = memoised(allowanceRefusal(gate.accountPause));
  const clock = orderClockIn(join(dirname(paths.ledgerPath), "last-order"));
  const handed = deliverHandoffs(queued.waiting, { agents, roster: paths.roster }, { queuePath: paths.queuePath, unavailable, clock, goneSeats: gate.released });
  for (const line of staleReport(queued.waiting, handed.ids)) process.stderr.write(line);
  const free = agents.map((a) => (handed.busied.has(a.label) || gate.escalated.busied.includes(a.label) ? { ...a, status: "working" } : a));
  return { handed, free, unavailable, clock };
}

async function routeTick({ paths, digestFile, fyis, withStalls, ordersCount }: { paths: TickPaths; digestFile: string; fyis: QueuedTick["fyis"]; withStalls: WithStalls; ordersCount: number; }) {
  const delivered = readLedger(paths.ledgerPath, { read: readFileSync, now: Date.now(), judgment: new Set(JUDGMENT_CAUSES) });
  const voided = recentlyVoidedKeys(paths.ledgerPath, Date.now() - WAKE_TTL_MS);
  mkdirSync(dirname(paths.ledgerPath), { recursive: true });
  const routed = await routedTodo({
    candidates: undelivered(withStalls, delivered).map((o) => (voided.has(o.causeKey) ? { ...o, resume: true } : o)),
    own: new Set(withStalls.slice(ordersCount).map((o) => o.causeKey)), heldFyis: fyis.held, digestFile,
    facts: { mainRed: withStalls.some(namesRedMain), deliveries: readLedgerDeliveries(paths.ledgerPath) },
  });
  markEndedRuns(withStalls.map((o) => o.causeKey), paths.emittedPath, paths.ledgerPath);
  return { todo: routed.todo, record: deliveryRecorder({ ...paths, digestFile, rides: routed.rides, digestRides: routed.digestRides }) };
}

async function readyOrders({ paths, todo, accountPause }: { paths: TickPaths; todo: RoutedTick["todo"]; accountPause: GateTick["accountPause"]; }) {
  const { ledgerPath } = paths;
  const spares = sparePathsFrom(ledgerPath);
  const drained = drainNow(spares.cycles);
  const host = hostOrEmpty();
  const ready = withOneShotLanes(await withReviewDepth(await withCiFailureClass(todo, { host, ledgerPath }), { host, ledgerPath }));
  const routes = await routesForStarts(ready, { host, ledgerPath });
  const served = await servedOrdersOf({ paths, ready, host, accountPause });
  return { ready, routes, served, spares, drained };
}

async function servedOrdersOf({ paths, ready, host, accountPause }: { paths: TickPaths; ready: Parameters<typeof serveOrdersByRun>[0]; host: ReturnType<typeof hostOrEmpty>; accountPause: GateTick["accountPause"]; }) {
  return await serveOrdersByRun(ready, {
    ledgerPath: paths.ledgerPath, projectDir: HOME_SETTINGS, gh: guardedGh,
    scopeOf: (key) => (key === "" ? REPO : trackerRepositoryOf(key)),
    roleBrief: readRoleBrief,
    decisionDeps: { host, switchesPath: decisionSwitchesPath(HOME_SETTINGS), logPath: decisionLogPathFrom(paths.ledgerPath) }, accountPause,
  });
}

function deliverAndFinish(base: Omit<TickWiring, "reviewer">): void {
  const wiring: TickWiring = { ...base, reviewer: reviewerTokensOf(base.paths.ledgerPath) };
  const { sent, refused: gateRefused, stuck, outaged, settled, tokenFailures } = deliver(wiring.ready.ready, { agents: wiring.handoffs.free, roster: wiring.paths.roster }, {
    ...deliveryTools(wiring), ...deliverySpawning(wiring), ...deliveryRuntime(), ...deliveryClaims(wiring),
  });
  for (const why of tokenFailures) process.stderr.write(`wake: ${why}\n`);
  finishTick({ handed: wiring.handoffs.handed, sent, gateRefused: [...gateRefused, ...wiring.gate.releasesNotDone], stuck, outaged, ledgerPath: wiring.paths.ledgerPath, unavailable: wiring.handoffs.unavailable, settled });
}

function reviewerTokensOf(ledgerPath: string) {
  const reviewerMint = reviewerTokenMinter(reviewerAppOf());
  const reviewerRegistry: Record<string, ReviewerEntry> = readReviewerRegistry(reviewerPathsFrom(ledgerPath).registry);
  return { reviewerMint, reviewerRegistry };
}

function deliveryTools(wiring: TickWiring): Partial<DeliverOptions> {
  return {
    record: wiring.routed.record, unavailable: wiring.handoffs.unavailable, clock: wiring.handoffs.clock,
    relane: relaneFacts(wiring.paths.ledgerPath), reviewerToken: wiring.reviewer.reviewerMint,
    reviewerRefresh: (live) => refreshLiveReviewerTokens(live, wiring.reviewer.reviewerRegistry, { mint: wiring.reviewer.reviewerMint }),
    serve: (order) => wiring.ready.served.get(order.causeKey) ?? null, accountPause: wiring.gate.accountPause, goneSeats: wiring.handoffs.handed.goneSeats,
  };
}

export function deliverySpawning(wiring: {
  paths: Pick<TickPaths, "ledgerPath">; ready: Pick<ReadyTick, "spares" | "drained">; handoffs: Pick<HandoffsTick, "unavailable">;
}): Partial<DeliverOptions> {
  return {
    claimOrders: claimOrdersIn(claimOrdersPath(wiring.paths.ledgerPath)), counts: deliveryCounts(wiring.paths.ledgerPath),
    ineligibleReason: poolEngineerReason(poolEligibility(wiring.ready.spares, wiring.ready.drained), wiring.handoffs.unavailable),
    registerSpawn: (role) => registerSpawn(wiring.ready.spares, role), drained: wiring.ready.drained,
    claimable: spawnClaimability(), claimRefused: sayClaimRefusal(),
  };
}

function deliveryRuntime(): Partial<DeliverOptions> {
  return {
    toolchain: rebuildCheckOn() ? { reason: (tree, install) => worktreeToolchainReason(tree, { install }), refused: sayToolchainRefusal() } : undefined,
    oneShot: createOrchestratorOneShot({ readRow: readRowForTier }), ceoOneShot: createCeoOneShot({ readRow: readRowForTier }),
    memory: spawnMemoryGate(), hostLoad: readHostLoad,
  };
}

function deliveryClaims(wiring: TickWiring): Partial<DeliverOptions> {
  const { ledgerPath, hostLayout } = wiring.paths;
  return {
    claimer: claimerFor({ spares: wiring.ready.spares, ledgerPath, hostLayout, routes: escalatedRoutes(claimOrdersText(ledgerPath), wiring.ready.routes) }),
    launch: hostLayout, registerReviewer: (session, trust) => registerReviewer(reviewerPathsFrom(ledgerPath), session, { now: Date.now(), trust }),
    registry: () => readReviewerRegistry(reviewerPathsFrom(ledgerPath).registry),
    endRun: (causeKey, at) => writeFileSync(ledgerPath, `${at}\t${RESET}\t${causeKey}\n`, { flag: "a" }),
  };
}

/**
 * The `record` a delivery writes through: its ledger line, the FYIs it rides retired, and a held digest item settled when the order carrying it is
 * delivered to the seat it was held for.
 * A delivery is stamped with the instant `deliver` named in the order's header, or with now.
 * A held order is delivered only when the order that carried it is, and only to the seat it was held for: a re-route carries nothing away.
 * @param given the ledger, queue and digest paths, and the orders each delivery rides
 * @param given.ledgerPath the delivery ledger's path
 * @param given.queuePath the handoff queue's path
 * @param given.digestFile the held digest's path
 * @param given.rides the FYIs each order carries
 * @param given.digestRides the held digest items each order carries
 */
function deliveryRecorder({ ledgerPath, queuePath, digestFile, rides, digestRides }: {
  ledgerPath: string; queuePath: string; digestFile: string;
  rides: Awaited<ReturnType<typeof routedTodo>>["rides"]; digestRides: Awaited<ReturnType<typeof routedTodo>>["digestRides"];
}) {
  return (key: string, { recipient, noClear = false, at = Date.now() }: { recipient?: string; noClear?: boolean; at?: number; } = {}) => {
    writeFileSync(ledgerPath, ledgerLine(at, key, { recipient, noClear }), { flag: "a" });
    retireRiddenFyis(rides.get(key), recipient, { queuePath });
    if (recipient === undefined) {
      settleRidden(key, digestRides.get(key), { digestPath: digestFile, ledgerAppend: (causeKey) => writeFileSync(ledgerPath, ledgerLine(at, causeKey), { flag: "a" }) });
    }
  };
}

/**
 * The handoffs still waiting to be delivered: the ones for a seat that has ended or is unknown are settled and dropped first, and the FYIs held
 * or expired are sorted out. The backlog is said here, before this tick delivers anything.
 * An order for a session the org has not known for a bound is dropped here, before it reaches the backlog, the stale report or the delivery, where it would be named `UNDELIVERED` on every tick. Never while the account is paused: a paused seat is waiting, not unknown.
 * An FYI never wakes a lead seat: it is held until the seat's next real order and rides in it, and one past the bound is dropped here, before the backlog, since an order that waits by design is not a stalled one.
 * @param handoffs the queued handoffs, as read from the queue
 * @param agents the live agents
 * @param given the roster, the ledger and queue paths, and the account's pause
 * @param given.roster the sessions the org knows
 * @param given.ledgerPath the delivery ledger's path
 * @param given.queuePath the handoff queue's path
 * @param given.accountPause the account's pause, or null when none holds
 */
function queuedWorkOf(handoffs: ReturnType<typeof readHandoffs>, agents: NonNullable<ReturnType<typeof readAgents>>,
  { roster, ledgerPath, queuePath, accountPause }: { roster: string[]; ledgerPath: string; queuePath: string; accountPause: AccountLimit | null; }) {
  const endedSettled = settleEndedOrders(handoffs, agents, { queuePath, ledgerPath });
  const unknownDropped = dropUnknownHandoffs(endedSettled, { agents, roster, isLead: isLeadSeat, holder: holderOf, post: guardedGh, queuePath, paused: accountPause !== null });
  for (const line of unknownDropped.lines) process.stderr.write(line);
  const fyis = foldFyis(unknownDropped.kept);
  dropExpiredFyis(fyis.expired, queuePath);
  const waiting = fyis.deliver;
  const backlog = handoffBacklog(waiting);
  for (const line of backlogReport(backlog, agents)) process.stderr.write(line);
  return { waiting, fyis, backlog };
}

/**
 * A quiet tick ends here, with nothing to deliver and no digest item an hour old; otherwise this returns.
 * The gate's tick is what flushes a held digest, and there is no other timer.
 * The quiet tick is where a deferral that went away ends, because `finishTick` is never reached from here: without this the span is logged by a later tick with its clock, and `wake-deferred` keeps a key nobody defers, which would give a re-deferral months on the old start. Nothing is deferred when nothing is offered.
 * @param gateOrders the orders the gate emitted this tick
 * @param early the queued handoffs, already folded into delivered and expired FYIs
 * @param paths the ledger and digest paths
 * @param paths.ledgerPath the delivery ledger's path
 * @param paths.digestFile the held digest's path
 */
function exitIfNothingToDeliver(gateOrders: ReturnType<typeof parseOrders>, early: ReturnType<typeof foldFyis>, { ledgerPath, digestFile }: { ledgerPath: string; digestFile: string; }) {
  if (nothingToDeliver(gateOrders, [...early.deliver, ...early.expired]) && !digestDue(readDigest(digestFile), Date.now())) {
    deferralAges(`${dirname(ledgerPath)}/wake-deferred`, { keys: [], now: Date.now() }, { ledgerPath });
    process.exit(EXIT.QUIET);
  }
}

/**
 * Each run that ended is marked as a reset in the ledger, before the counts are read (see the caller).
 * A cause that went away and came back is offered again, rather than held at a cap it earned under conditions that no longer hold.
 * @param causeKeys the cause keys this tick emitted
 * @param emittedPath the record of the causes emitted before
 * @param ledgerPath the delivery ledger's path
 */
function markEndedRuns(causeKeys: string[], emittedPath: string, ledgerPath: string) {
  for (const key of endedRuns(causeKeys, emittedPath)) {
    writeFileSync(ledgerPath, `${Date.now()}\t${RESET}\t${key}\n`, { flag: "a" });
  }
}

/**
 * A session's role brief, or `null` when it has none on disk.
 * @param session the session's name
 */
function readRoleBrief(session: string): string | null {
  try {
    return readFileSync(roleBriefPath(`${session}.md`).absolute, "utf8");
  } catch {
    return null;
  }
}

/**
 * The tick's report and exit, after everything was delivered: the breaker's alarm for a cause offered `MAX_DELIVERIES` times and still true,
 * and the list of orders that had nowhere to go. THE BREAKER'S ALARM: printing `STUCK` and stopping is what let two of `ceo`'s causes go silent for
 * over half an hour with every session idle -- see `escalateStuck`.
 * An order for a seat that ended this tick is said, and is not "nowhere to go": the exit is not touched by it.
 * An outage is reported once and never handed to `escalateStuck`, which would label as many rows `answer:ceo` as there are causes, blaming each one for GitHub's reads failing this run. It is not retried either: the run ends, and the causes are offered fresh once they stop being emitted or the reads succeed.
 * A seat mid-turn is deferred, not undelivered: only what has no way to arrive makes the tick exit ATTENTION, and the summary counts only that.
 * The count of starts the budget pushed to the next tick is printed, so a slow tick says why it started fewer than it was offered.
 * @param tick the tick's deliveries, stuck causes and outages, and the ledger it writes to
 * @param tick.handed the handoffs this tick delivered and refused
 * @param tick.sent the orders delivered this tick
 * @param tick.gateRefused the gate's orders that had nowhere to go
 * @param tick.stuck the causes offered the maximum number of times and still true
 * @param tick.outaged the causes that reached the cap while the reads were refused
 * @param tick.ledgerPath the delivery ledger's path
 * @param tick.unavailable the reason a label cannot take an order, or null
 * @param tick.settled the orders settled as their seat ended
 * @param tick.seams how an escalation reaches `gh` and asks the session; the real ones when not given
 */
export function finishTick({ handed, sent, gateRefused, stuck, outaged, ledgerPath, unavailable, settled = [], seams }: {
        handed: ReturnType<typeof deliverHandoffs>; sent: string[]; gateRefused: string[]; stuck: string[];
        outaged: string[]; ledgerPath: string; unavailable: (label: string) => string | null; settled?: string[]; seams?: EscalationSeams;
    }): never {
  reportWoken(handed, sent, settled);
  escalateStuckCauses(stuck, { ledgerPath, unavailable, seams });
  exitIfStuck(stuck);
  exitIfOutaged(outaged);
  exitWithRefusals([...handed.refused, ...gateRefused], ledgerPath);
}

function reportWoken(handed: ReturnType<typeof deliverHandoffs>, sent: string[], settled: string[]): void {
  for (const line of [...handed.sent, ...sent]) process.stdout.write(`WOKE ${line}\n`);
  for (const line of [...(handed.settled ?? []), ...settled]) process.stderr.write(`${line}\n`);
}

function escalateStuckCauses(stuck: string[], { ledgerPath, unavailable, seams }: { ledgerPath: string; unavailable: (label: string) => string | null; seams?: EscalationSeams }): void {
  for (const line of stuck) process.stderr.write(`STUCK ${line}\n`);
  escalateStuck(stuck, seams?.run, { ...escalationMemory(ledgerPath, unavailable), ...(seams && { ask: seams.ask }) });
}

function exitIfStuck(stuck: string[]): void {
  if (stuck.length > 0) {
    process.stderr.write(`${stuck.length} cause(s) have been offered ${MAX_DELIVERIES}+ times and are `
      + "still true. They are NOT being retried: something about the row, the prompt or the session is "
      + "wrong, and another delivery would only make the log busier.\n");
    process.exit(EXIT.ATTENTION);
  }
}

function exitIfOutaged(outaged: string[]): void {
  if (outaged.length > 0) {
    process.stderr.write(`OUTAGE: ${outaged.length} cause(s) reached the delivery cap while this tick's `
      + `own GitHub reads were refused -- ONE shared outage, not ${outaged.length} stuck rows: `
      + `${outaged.join(", ")}.\n`);
    process.exit(EXIT.ATTENTION);
  }
}

function exitWithRefusals(refused: string[], ledgerPath: string): never {
  const report = reportRefusals(refused, ledgerPath);
  if (report.summary !== null) {
    process.stderr.write(report.summary);
    process.exit(EXIT.ATTENTION);
  }
  process.exit(EXIT.QUIET);
}

function reportRefusals(refused: string[], ledgerPath: string) {
  const report = refusalReport(refused, (keys) => deferralAges(`${dirname(ledgerPath)}/wake-deferred`, { keys, now: Date.now() }, { ledgerPath }));
  for (const line of report.deferred) process.stderr.write(`DEFERRED ${line}\n`);
  const startsDeferred = startBudgetDeferrals(refused);
  if (startsDeferred > 0) process.stderr.write(`START BUDGET: ${startsDeferred} start(s) deferred to the next tick, the ${START_BUDGET_MS / 1000} s budget for \`herdr agent start\` being spent.\n`);
  for (const line of report.undelivered) process.stderr.write(`UNDELIVERED ${line}\n`);
  return report;
}

/**
 * #3465: THE DEFERRAL RECORD AND THE CLOCK {@link relaneTarget} READS, or `undefined` when the record cannot be read. An unreadable record says so on stderr and
 * re-lanes nothing (`orderStallOrdersNow`'s rule): a wrong age would hand an order to an engineer that its owner was about to take.
 * @param ledgerPath the delivery ledger's path
 * @param log writes the line that says the record is unreadable
 */
export function relaneFacts(ledgerPath: string, log: (line: string) => void = (line) => process.stderr.write(line)): { deferredSince: Map<string, number>; now: number; } | undefined {
  try {
    return { deferredSince: readDeferralHistory(`${dirname(ledgerPath)}/wake-deferred`), now: Date.now() };
  } catch (err) {
    log(`wake: re-laning UNKNOWN -- ${String((err as any)?.message ?? err).split("\n")[0].slice(0, 160)}; nothing is re-laned this tick.\n`);
    return undefined;
  }
}

/**
 * The spawner's claim, wired to the host: a worktree a release KEPT for the row is adopted, not refused, and forgotten once claimed.
 * @param given the spare worktree paths, the ledger, the host's layout and the route each row starts on
 * @param given.spares the spare worktree paths
 * @param given.ledgerPath the delivery ledger's path
 * @param given.hostLayout where the host keeps its worktrees and checkout
 * @param given.routes the route each row starts on
 * @param given.exec how the claim runs `git` and `row-claim`; the real one when not given
 */
export function claimerFor({ spares, ledgerPath, hostLayout, routes, exec }: { spares: ReturnType<typeof sparePathsFrom>; ledgerPath: string; hostLayout: TickPaths["hostLayout"]; routes: ReadonlyMap<RouteKey, Routed>; exec?: NonNullable<Parameters<typeof spawnClaimer>[0]>["exec"]; }) {
  const keptPath = keptClaimsPath(ledgerPath);
  return spawnClaimer({ ...hostLayout, routes, ...(exec && { exec }), settle: (role) => { settleAbsentInstance(spares, role); },
    kept: (row) => readKeptClaims(keptPath)[row] ?? null,
    forget: (row) => { const all = readKeptClaims(keptPath); delete all[row]; writeKeptClaims(keptPath, all); } });
}

/**
 * The cause keys a restart or an interruption VOIDED in the last wake window: their re-send is a RESUME (a plain prompt, no `/clear`), because
 * the session still has the context the clear would wipe. Read from the ledger, where the VOIDED line is the record.
 * @param ledgerPath the delivery ledger's path
 * @param since the start of the wake window, in milliseconds
 */
export function recentlyVoidedKeys(ledgerPath: string, since: number): Set<string> {
  const raw = readTextOrNull(ledgerPath, readFileSync) ?? "";
  const keys = new Set<string>();
  for (const line of raw.split("\n")) {
    const fields = line.trim().split("\t");
    if (fields[1] === VOIDED && Number(fields[0]) >= since) keys.add(fields[2]);
  }
  return keys;
}

/** The host declaration, or an empty one that declares no provider: a host that cannot be read asks nobody, and every order and every start goes as before. */
function hostOrEmpty(): Parameters<typeof routeOrders>[1]["host"] {
  try {
    return homeHostConfig();
  } catch (err) {
    process.stderr.write(`triage: the host declaration could not be read, so no provider is asked and every order is delivered as before (${firstLine(err)})\n`);
    return {};
  }
}

/**
 * #4385: WHICH OF THE TICK'S ORDERS ARE DELIVERED, once the triage provider has been asked about a manager's. The held FYIs ride first and the held digest after, and a seat that
 * held an hour of digest with no order reaching it gets one of its own. A host that declares no provider, or one that cannot be read, reaches the old behaviour: nothing is asked,
 * nothing is held, and an order held under an earlier setting still rides or flushes.
 * @param given the candidate orders, the tick's own orders, the held FYIs, the digest's path and the facts the provider is told
 * @param given.candidates the orders that may be delivered this tick
 * @param given.own the cause keys this tick wrote itself
 * @param given.heldFyis the FYIs held for a seat
 * @param given.digestFile the held digest's path
 * @param given.facts what the provider is told about each order
 */
async function routedTodo({ candidates, own, heldFyis, digestFile, facts }: {
  candidates: { session: string; causeKey: string; prompt: string; resume?: boolean }[]; own: ReadonlySet<string>; heldFyis: Parameters<typeof ridingGateOrders>[1]; digestFile: string;
  facts: Parameters<typeof routeOrders>[1]["facts"];
}) {
  const routed = await routeOrders(candidates, { host: hostOrEmpty(), digestPath: digestFile, exclude: own, facts });
  const { orders, rides } = ridingGateOrders(routed.deliver, heldFyis);
  const now = Date.now();
  const pending = readDigest(digestFile);
  const riding = ridingDigest(orders, pending, now);
  const flushed = flushOrders(pending, carriedKeys(riding.rides), now);
  return { todo: [...riding.orders, ...flushed.orders], rides, digestRides: new Map([...riding.rides, ...flushed.rides]) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
