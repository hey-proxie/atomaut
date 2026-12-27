import { writeFileSync, existsSync } from "node:fs";
import { classifyCiFailure, classLine, classNote, readCiFailure, doesNoteTheOrder } from "../ci/ci-failure-class.ts";
import { CI_RERUN_ON_5XX } from "../ci/ci-rerun-on-5xx.ts";
import { depthLine, readDepthState, reviewDepth } from "../review/review-depth.ts";
import type { Depth } from "../review/review-depth.ts";
import { firstLine } from "../agents/herdr-agents.ts";
import { EXIT, defaultGh, engineerEligibility, guardedGh, redPullRequestOf } from "./exit-and-limits.ts";
import { ENRICH_AHEAD, enrichDecisionDependencies, refailNote, rerunRedOnServerError } from "./release-line-and-seats/enrich-and-rerun.ts";
import { activeDrain, cyclesReport, drainedRoles } from "./release-line-and-seats/drain-and-cycle-count.ts";
import { defaultExec } from "./release-line-and-seats/claim-spawner.ts";
import { settleGoneKept } from "./release-line-and-seats/kept-trees-and-claim-target.ts";
import type { EnrichDependencies } from "./release-line-and-seats/enrich-and-rerun.types.ts";
import { orderPullRequestRef } from "./reviewer-tokens-and-checkouts.ts";
import { PRIMARY_CHECKOUT } from "../ticket-mode/seat-prompt/delivered-text.ts";
import { backlogReport, isAbsent } from "./fyi-queue/backlog-reports.ts";
import { handoffBacklog, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { spawnEnvironment } from "./pull-request-spawn-orders/spawn-environment.ts";
import { ESCALATED } from "./seat-reset.ts";
import { isSpareRole } from "./merge-queue-wait/spare-instances.ts";
import { sessionStateOf } from "./merge-queue-wait/row-label-reask.ts";
import { isPersistentRole } from "../ticket-mode/seat-prompt/context-window.ts";
import { readSpareRegistry } from "./fyi-delivery-and-limits.ts";
import { endedSessionsAt, holderOf, readSpareCycles, resolveEndedHandoffs, sparePathsFrom } from "./session-endings.ts";
import { escalatedKeys } from "./delivery-ledger.ts";
import { rows } from "../plugins/rows.ts";
import { isReviewerOrder } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
import { readKeptClaims, writeKeptClaims } from "./ci-class-and-spares/claim-releases.ts";
import type { AgentRows, CiEnrichSeams, ClassifiedNote, ClassifyInto, ClassifyLeading, ClassifyOrder, DepthOrder, DepthSeams, LabelReason, LedgerPaths, PruneOptions, ReadBeyondCap, ReviewDepthed, SettleArguments, SpareRegistryRef } from "./ci-class-and-spares.types.ts";
import type { Enrichable, SpareInstance } from "./exit-and-limits.types.ts";
export type { Escalation } from "./ci-class-and-spares.types.ts";
export { workspaceIdOf } from "./ci-class-and-spares/workspace-id.ts";
export { readKeptClaims, writeKeptClaims, performReleases, performClaimReleases, keptClaimsPath, performRelease } from "./ci-class-and-spares/claim-releases.ts";
export type { ReleaseDependencies, ReleaseRequest } from "./ci-class-and-spares/claim-releases.types.ts";


/**
 * `ci-failure-class` for each settled-red order. The class and the route go in the journal line whoever chose; the ORDER's text gains them only when the PROVIDER chose, or when a rule
 * names a route a rerun cannot clear (`doesNoteTheOrder`), so otherwise with no provider the order is the gate's, byte for byte.
 * A re-fail beyond the cap is still told what failed: reading one log is not a provider call, and classifying costs one.
 * A same-head re-fail is told what failed whoever chose the class, since an order that exists because a rerun did not clear it is half an order without the assertion.
 * @param orders the orders the gate wrote
 * @param dependencies the enrichment dependencies; `read` and `classify` are seams for a test
 */
export async function withCiFailureClass<T extends Enrichable>(orders: readonly T[], dependencies: EnrichDependencies & CiEnrichSeams): Promise<T[]> {
  const { gh = defaultGh, read = readCiFailure, classify = classifyCiFailure, now = Date.now(), rerunFlags = CI_RERUN_ON_5XX } = dependencies;
  const notes = new Map<string, string>();
  const reds = orders.filter((o) => redPullRequestOf(o) !== null);
  await readBeyondCapInto({ notes, reds, gh, read, now });
  await classifyLeadingInto({ notes, reds, dependencies, gh, now, read, classify, rerunFlags });
  return orders.map((o) => (notes.has(o.causeKey) ? { ...o, prompt: `${o.prompt}\n\n${notes.get(o.causeKey)}` } : o));
}

/**
 * The notes of the settled-red orders past the cap whose head failed again: the assertion that failed, read from the log, and nothing asked of a provider.
 * @param given the settled-red orders, the notes they write into, and the seams
 * @param given.notes the notes of this tick, keyed by cause
 * @param given.reds the settled-red orders
 * @param given.gh the runner of GitHub's commands
 * @param given.read reads the failure of a pull request's required check
 * @param given.now the clock
 */
async function readBeyondCapInto({ notes, reds, gh, read, now }: ReadBeyondCap): Promise<void> {
  const beyondCap = reds.slice(ENRICH_AHEAD).filter((o) => redPullRequestOf(o)!.refail);
  await Promise.all(beyondCap.map(async (order) => {
    try {
      const named = refailNote(read(redPullRequestOf(order)!, gh, { now })?.errorLines ?? []);
      if (named !== null) notes.set(order.causeKey, named);
    } catch (error) {
      process.stderr.write(`wake: could not read the log of ${order.causeKey} (${firstLine(error)}) -- the order as the gate wrote it.\n`);
    }
  }));
}

/**
 * Classifies the settled-red orders inside the cap, one at a time per order, all at once across orders.
 * @param given the settled-red orders, the notes they write into, and the enrichment seams
 * @param given.notes the notes of this tick, keyed by cause
 * @param given.reds the settled-red orders
 * @param given.dependencies the enrichment dependencies
 * @param given.gh the runner of GitHub's commands
 * @param given.now the clock
 * @param given.read reads the failure of a pull request's required check
 * @param given.classify asks the provider for the failure's class
 * @param given.rerunFlags the rerun's switch
 */
async function classifyLeadingInto({ notes, reds, dependencies, gh, now, read, classify, rerunFlags }: ClassifyLeading): Promise<void> {
  await Promise.all(reds.slice(0, ENRICH_AHEAD).map(async (order) => {
    try {
      await classifyOrderInto({ notes, order, dependencies, gh, now, read, classify, rerunFlags });
    } catch (error) {
      process.stderr.write(`wake: could not classify ${order.causeKey} (${firstLine(error)}) -- the order as the gate wrote it.\n`);
    }
  }));
}

/**
 * Reads one settled-red order's failure, reruns it when the rerun rule says so, and otherwise asks the provider for its class and writes the note the order gains.
 * @param given the order, the notes it writes into, and the enrichment seams
 * @param given.notes the notes of this tick, keyed by cause
 * @param given.order the settled-red order
 * @param given.dependencies the enrichment dependencies
 * @param given.gh the runner of GitHub's commands
 * @param given.now the clock
 * @param given.read reads the failure of a pull request's required check
 * @param given.classify asks the provider for the failure's class
 * @param given.rerunFlags the rerun's switch
 */
async function classifyOrderInto({ notes, order, dependencies, gh, now, read, classify, rerunFlags }: ClassifyOrder): Promise<void> {
  const red = redPullRequestOf(order)!;
  const failure = read(red, gh, { now });
  if (failure === null) return;
  const rerunning = rerunRedOnServerError(red, failure, { gh, flags: rerunFlags, ledgerPath: dependencies.ledgerPath, now });
  if (rerunning?.rerun) {
    notes.set(order.causeKey, rerunning.note);
    return;
  }
  await classifyInto({ notes, order, dependencies, classify, red, failure, rerunNote: rerunning?.note ?? null });
}

/**
 * Asks the provider for a failure's class, says it, and writes the note the order gains when there is one.
 * @param given the order, the notes it writes into, the failure and its required check, and the enrichment seams
 * @param given.notes the notes of this tick, keyed by cause
 * @param given.order the settled-red order
 * @param given.dependencies the enrichment dependencies
 * @param given.classify asks the provider for the failure's class
 * @param given.red the required check that is red
 * @param given.failure the check's failure
 * @param given.rerunNote the note of a rerun that did not clear it, or `null`
 */
async function classifyInto({ notes, order, dependencies, classify, red, failure, rerunNote }: ClassifyInto): Promise<void> {
  const decision = await classify(failure, enrichDecisionDependencies(dependencies, order.causeKey));
  process.stderr.write(`wake: ${order.causeKey} ${classLine(decision)}\n`);
  const note = classifiedNote({ rerunNote, decision, red, failure });
  if (note !== "") notes.set(order.causeKey, note);
}

/**
 * The note a classified failure adds to its order: the rerun's note, the class's note when the rule says the order needs it, and the failing assertion of a re-fail.
 * @param given the rerun's note, the class, the required check and its failure
 * @param given.rerunNote the note of a rerun that did not clear it, or `null`
 * @param given.decision the provider's class
 * @param given.red the required check that is red
 * @param given.failure the check's failure
 */
function classifiedNote({ rerunNote, decision, red, failure }: ClassifiedNote): string {
  const parts = [rerunNote, doesNoteTheOrder(decision) ? classNote(decision) : null, red.refail ? refailNote(failure.errorLines) : null];
  return parts.filter((part): part is string => part !== null).join("\n\n");
}

/**
 * `review-depth` for each reviewer order. A depth CODE chose (`full`: a workflow, an auth or security path, a gate-bearing Region) needs no provider and is applied whatever
 * the host declares; one the provider chose is applied too; `normal` by fallback is the order as it was. The depth rides the order as `reviewDepth`, which sets the effort the instance is
 * STARTED with ({@link spawnReviewer}), and its line rides the prompt, where the reviewer may raise it and never lower it.
 * @param orders the orders the gate wrote
 * @param dependencies the enrichment dependencies; `read` and `depth` are seams for a test
 */
export async function withReviewDepth<T extends Enrichable>(orders: readonly T[], dependencies: EnrichDependencies & DepthSeams): Promise<(T & ReviewDepthed)[]> {
  const { gh = defaultGh, read = readDepthState, depth = reviewDepth } = dependencies;
  const applied = new Map<string, Depth>();
  await Promise.all(orders.filter((o) => isReviewerOrder(o)).slice(0, ENRICH_AHEAD).map(async (order) => {
    try {
      await depthOrderInto({ applied, order, dependencies, gh, read, depth });
    } catch (error) {
      process.stderr.write(`wake: could not read the depth for ${order.session} (${firstLine(error)}) -- the order as the gate wrote it.\n`);
    }
  }));
  return orders.map((order) => withAppliedDepth(order, applied));
}

/**
 * Asks for one reviewer order's depth and records it in `applied` when a rule or the provider chose one.
 * @param given the reviewer order, the depths applied so far, and the enrichment seams
 * @param given.applied the depths applied this tick, keyed by cause
 * @param given.order the reviewer order
 * @param given.dependencies the enrichment dependencies
 * @param given.gh the runner of GitHub's commands
 * @param given.read reads the state of a pull request's diff
 * @param given.depth chooses the depth of a reviewer
 */
async function depthOrderInto<T extends Enrichable>({ applied, order, dependencies, gh, read, depth }: DepthOrder<T>): Promise<void> {
  const ref = orderPullRequestRef(order);
  const repository = ref === null ? null : codeRepositoryOf(ref.key);
  const state = ref === null || repository === null ? null : read({ repo: repository, number: ref.number }, gh);
  if (state === null) return;
  const answer = await depth(state, enrichDecisionDependencies(dependencies, order.causeKey));
  process.stderr.write(`wake: ${order.session} review depth ${answer.depth} by ${answer.by} (${answer.reason}).\n`);
  if (answer.by !== "none") applied.set(order.causeKey, answer.depth);
}

/**
 * The order with the depth applied to it, when one was: its prompt gains the depth's line and it names the depth.
 * @param order the reviewer order that may gain a depth
 * @param applied the depths applied this tick, keyed by cause
 */
function withAppliedDepth<T extends Enrichable>(order: T, applied: ReadonlyMap<string, Depth>): T & ReviewDepthed {
  const chosen = applied.get(order.causeKey);
  return chosen === undefined ? order : { ...order, prompt: `${order.prompt}\n\n${depthLine(chosen)}`, reviewDepth: chosen };
}

/**
 * Every kept record whose tree is gone, dropped: the claim only reads the record of the row it is claiming, so a record for a row nobody
 * offers would stay for ever, and the file's own claim -- every record names a tree that exists -- would stay false. A record whose tree exists is
 * never touched. One line per record dropped, so the tick says it ONCE (the record is gone after it).
 * @param keptPath the file that holds the kept claims
 * @param given the seams for reading each tree
 * @param given.exists tells whether a tree path is still there
 * @param given.exec runs a command for the tree check
 * @param given.primary the primary checkout the trees are compared against
 * @param given.env the environment the commands run in
 */
export function pruneGoneKeptClaims(keptPath: string, { exists = existsSync, exec = defaultExec, primary = PRIMARY_CHECKOUT, env: environment = spawnEnvironment() }: PruneOptions = {}): string[] {
  const lines = [];
  const kept = Object.entries(readKeptClaims(keptPath));
  for (const [row, record] of kept) {
    const { note } = settleGoneKept(record, { exists, exec, primary, env: environment, forget: () => forgetKeptClaim(keptPath, row) });
    if (note !== null) lines.push(`${note} (#${row})`);
  }
  return lines;
}



/**
 * The roles the drain holds back this tick. A ledger or roster that cannot be READ lifts the drain and says so:
 * an unreadable file is not a clean bill, and the alternative -- routing on a guess -- is what a drain that could
 * strand every new row would do.
 * @param cyclesPath the spare cycles ledger the drain is read from
 */
export function drainNow(cyclesPath: string): string[] {
  try {
    return activeDrain({ cycles: cyclesPath });
  } catch (error) {
    process.stderr.write(`wake: could not read the drain (${firstLine(error)}) -- treating it as LIFTED this tick.\n`);
    return [];
  }
}

/**
 * The tick's pool eligibility: B2, the drain, and "one instance, one row" -- the last read from the registry the
 * teardown keeps and the roster's `spare` mark.
 * @param spares the spare registry the tick reads
 * @param spares.registry the spare registry file's path
 * @param drained the roles the drain holds back this tick
 */
export function poolEligibility(spares: SpareRegistryRef, drained: readonly string[]) {
  return engineerEligibility({ drained, spare: (label) => isSpareRole(label), persistent: (label) => isPersistentRole(label),
    instances: instancesNow(spares.registry) });
}

/**
 * The registry the router reads this tick. One that cannot be READ is treated as empty and SAID -- the labels are still
 * asked, so a spare holding a row is still skipped -- rather than stopping every delivery on a file.
 * @param registryPath the spare registry file
 */
function instancesNow(registryPath: string): Record<string, SpareInstance> {
  try {
    return readSpareRegistry(registryPath);
  } catch (error) {
    process.stderr.write(`wake: could not read the spare registry (${firstLine(error)}) -- routing on the row labels alone.\n`);
    return {};
  }
}

/**
 * `pnpm run spawn:cycles`: print the current clean run and the ledger's last line, from the same ledger the
 * teardown writes. Kept out of `main` so a `--cycles` call never reads the tick's stdin.
 * @param ledgerPath the delivery ledger
 */
export function printCycles(ledgerPath: string) {
  const report = cyclesReport(readSpareCycles(sparePathsFrom(ledgerPath).cycles), drainedRoles());
  process.stdout.write(report.stdout);
  process.stderr.write(report.stderr);
  process.exit(report.exit);
}

/**
 * The tick's queue, AFTER every order to an ended session has been re-addressed or dropped, and what was
 * said about each. THE EVIDENCE IS READ FOR A QUEUE THAT NAMES A TARGET NOT IN HERDR'S LIST ONLY -- the common tick
 * pays no file read -- and an evidence file that cannot be read settles nothing, says so, and leaves the queue as
 * it found it: an order is dropped only on a reading that was made. The queue is RE-READ after a settlement, so an
 * order re-addressed this tick is delivered this tick and the log, not this function, says what is waiting.
 * @param handoffs the queued orders
 * @param agents the workspace's agents, by label and status
 * @param given the ledger and queue paths
 * @param given.queuePath the handoff queue
 * @param given.ledgerPath the delivery ledger, where the ended sessions are read
 */
export function settleEndedOrders(handoffs: ReturnType<typeof readHandoffs>, agents: AgentRows, { queuePath, ledgerPath }: LedgerPaths): ReturnType<typeof readHandoffs> {
  return handoffs.some((h) => isAbsent(h.session, agents)) ? settleAbsentHandoffs({ handoffs, agents, queuePath, ledgerPath }) : handoffs;
}

/**
 * The queue after the ended sessions' orders were settled, or the queue as it was when that read failed, which is said.
 * @param given the queued orders, the agents, and the ledger and queue paths
 * @param given.handoffs the queued orders
 * @param given.agents the workspace's agents, by label and status
 * @param given.queuePath the handoff queue
 * @param given.ledgerPath the delivery ledger, where the ended sessions are read
 */
function settleAbsentHandoffs({ handoffs, agents, queuePath, ledgerPath }: SettleArguments): ReturnType<typeof readHandoffs> {
  try {
    return settledQueue({ handoffs, agents, queuePath, ledgerPath });
  } catch (error) {
    process.stderr.write(`ENDED-SESSION CHECK FAILED (${firstLine(error)}): no order was re-addressed or dropped this tick.\n`);
    return handoffs;
  }
}

/**
 * Settles the orders of the ended sessions and says each settlement, then re-reads the queue when one changed it.
 * @param given the queued orders, the agents, and the ledger and queue paths
 * @param given.handoffs the queued orders
 * @param given.agents the workspace's agents, by label and status
 * @param given.queuePath the handoff queue
 * @param given.ledgerPath the delivery ledger, where the ended sessions are read
 */
function settledQueue({ handoffs, agents, queuePath, ledgerPath }: SettleArguments): ReturnType<typeof readHandoffs> {
  const ended = endedSessionsAt(ledgerPath);
  const { settled, lines } = resolveEndedHandoffs(handoffs, { agents, ended, holder: holderOf, queuePath });
  for (const line of lines) process.stderr.write(line);
  return settled.length === 0 ? handoffs : readHandoffs(queuePath);
}

/**
 * The tick's exit when herdr does not answer: the backlog, unclassified (nothing is known about any target), then
 * `CANNOT ASK`. THIS IS BEFORE ANY ORDER IS RESOLVED: a blip read as every session having
 * ended would drop the whole queue, so a tick that cannot ask classifies nothing and drops nothing.
 * @param gateOrders how many orders the gate gave this tick
 * @param handoffs the queued orders
 */
export function exitCannotAsk(gateOrders: number, handoffs: ReturnType<typeof readHandoffs>): never {
  const report = backlogReport(handoffBacklog(handoffs));
  for (const line of report) process.stderr.write(line);
  process.stderr.write(`CANNOT ASK: herdr did not answer, so the ${gateOrders} order(s) on stdin and `
    + `${handoffs.length} queued order(s) were NOT delivered and NOTHING was woken. This is not a quiet `
    + "org.\n");
  process.exit(EXIT.CANNOT_ASK);
}

/**
 * A lookup asked once per label for the length of a tick. `agent get` plus a transcript read is cheap, but a session
 * is asked about by the router, the delivery and the escalation, and the three must not disagree within one tick.
 * @param ask the lookup to remember the answers of
 */
export function memoised(ask: LabelReason): LabelReason {
  const answers: Map<string, string | null> = new Map();
  return (label) => {
    if (!answers.has(label)) answers.set(label, ask(label));
    return answers.get(label) ?? null;
  };
}

/**
 * The pool router's reason to skip an engineer: the eligibility rule's first, then being out of allowance. Without the
 * second a pool order (`engineers`) picked the first idle seat, was refused for it, and never reached the next one.
 * @param eligibility the eligibility rule's reason to skip a label, or `null`
 * @param unavailable the reason a label is out of allowance, or `null`
 */
export function poolEngineerReason(eligibility: LabelReason, unavailable: LabelReason): LabelReason {
  return (label) => eligibility(label) ?? unavailable(label);
}

/**
 * What `escalateStuck` remembers between ticks: which keys it already labelled this run, and how to add one. Read AFTER the
 * `RESET` lines of this tick are written, so a cause that went away and came back escalates again.
 * @param ledgerPath the delivery ledger
 * @param unavailable the reason a label is out of allowance, or `null`
 */
export function escalationMemory(ledgerPath: string, unavailable: LabelReason) {
  return { escalated: escalatedKeys(ledgerPath), unavailable,
    ask: { post: (row: number, body: string) => { rows().commentOnRow({ number: row, body, run: guardedGh }); },
      stateOf: sessionStateOf, now: Date.now },
    record: (key: string) => writeFileSync(ledgerPath, `${Date.now()}\t${ESCALATED}\t${key}\n`, { flag: "a" }) };
}




/**
 * Drops the kept claim of `row` from the file at `keptPath`.
 * @param keptPath the file that holds the kept claims
 * @param row the row whose claim is dropped
 */
function forgetKeptClaim(keptPath: string, row: string): void {
  const all = readKeptClaims(keptPath);
  delete all[row];
  writeKeptClaims(keptPath, all);
}
