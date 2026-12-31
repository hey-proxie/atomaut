// @ts-check
/**
 * The tickets of the runs that ended `checked` (HEY-273). An open ticket is never archived, and a tracker on a plan with a limit filled with tickets whose runs had found nothing left to do. A `checked` outcome now says whether its ticket is
 * finished, and at each tracker refresh the board closes a finished one with the run's reason, unless something is left of it: a plan step, an open pull request, an open sub-issue, a planning or review run, a description changed since the run read it, or a fact that cannot be read.
 * Each ticket it leaves open is one `needs-you` item (`detect.ts`), a ticket the tracker would not close included, and the runs that did not say are listed in one. A close or a read that fails is said and tried again at the next refresh.
 */
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { PullState, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { type CheckRecord } from "../after-merge/checks.ts";
import { recordsOfListed } from "../after-merge/checks/seeding.ts";
import { afterMergeChecksPath, loadChecks } from "../after-merge/store.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { currentStepOf } from "../board-view/steps/plan-steps.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { isSameApartFromRecords } from "../decisions/board-records.ts";
import { postUnlessArchived } from "../missing-tickets/archived.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, messageOf, update } from "../pool/pool-state.ts";
import { plannedStepsOf } from "../pool-ticket-text/pool-plan-steps.ts";
import { isLeftToAfterMerge } from "../queue/merge/queue-after-merge.ts";
import { find, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { shortReason } from "../queue/run-log.ts";
import { recordClosedByBoard } from "../queue-store/queue.ts";
import { checkedRuns, earlierItem, isCheckedRunSignal, itemOf } from "./detect.ts";
import type { CheckedRun } from "./detect.types.ts";
import type { ClosingPass, Completer, CompletingSource, Pass, Say, Standing } from "./sweep.types.ts";

/** Who acts on a ticket its worker called finished while the board sees something left of it. */
const SESSION = "the managing session";

/**
 * Close the finished tickets of `ctx`'s `checked` runs and write the items of those that stay open, each failure said through `say`. When the tracker cannot say where the tickets stand it THROWS, and the last items stay.
 * @param context the pool whose queue, settings and code host are used
 */
export async function syncCheckedRuns(context: PoolContext, say: Say): Promise<void> {
  const last = loadSignals(context.settings.stateDir).filter(isCheckedRunSignal);
  const runs = checkedRuns(context.store.get());
  if (runs.length === 0 && last.length === 0) return;
  const open = await stillOpen(context.source, runs);
  const items: BoardSignal[] = [];
  const finished = open.filter(({ outcome }) => outcome.finished !== undefined);
  for (const run of finished) items.push(...(await settle({ ctx: context, last, say }, run)));
  items.push(...earlierItem(open.filter(({ outcome }) => outcome.finished === undefined)));
  write(context.settings.stateDir, items);
}

/** The `runs` whose tickets `source` does not say are closed now. A source that cannot say leaves all of them. */
async function stillOpen(source: TicketSource, runs: readonly CheckedRun[]): Promise<CheckedRun[]> {
  if (source.stateTypes === undefined || runs.length === 0) return [...runs];
  const states = await source.stateTypes(runs.map(({ ticket }) => ticket.key));
  return runs.filter(({ ticket }) => !SETTLED.has(states.get(ticket.key) ?? ""));
}

/**
 * The items of `run`, whose worker said whether its ticket is finished: one that names what is left, or none for a ticket the board closes. `pass` holds the board (`ctx`), the items of the `last` pass, one of which a failed read keeps, and
 * where to `say` a failure.
 */
async function settle(pass: Pass, run: CheckedRun): Promise<BoardSignal[]> {
  return run.outcome.finished === false ? settleWorkLeft(pass, run) : closeUnlessLeft(pass, run);
}

/** The items of `run`, whose worker said work is left: what holds its ticket open, else it is closed as a finished one is. `pass` as in {@link settle}. */
async function settleWorkLeft(pass: Pass, run: CheckedRun): Promise<BoardSignal[]> {
  const held = attempt(() => heldByWorkLeft(pass.ctx, run));
  if (!held.ok) return keptItems(pass, run, held.error);
  return held.value ?? closeUnlessLeft(pass, run);
}

/** Close the ticket of `run` unless the board sees something left of it: the item that says what, or none once it is closed. `pass` as in {@link settle}. */
async function closeUnlessLeft(pass: Pass, run: CheckedRun): Promise<BoardSignal[]> {
  const read = await attemptAsync(() => leftOf(pass.ctx, run));
  if (!read.ok) return keptItems(pass, run, read.error);
  if ("left" in read.value) return [itemOf(run, { left: read.value.left, who: SESSION })];
  const unclosed = await closeOrSay({ ...pass, source: read.value.source }, run);
  return unclosed === null ? [] : [itemOf(run, { left: unclosed, who: SESSION })];
}

/**
 * The items of `run`, whose worker said work is left, while that keeps its ticket open: what the worker said, or, when it left only its After-merge lines and `context`'s board has listed them (HEY-385), the first of their
 * checks that did not let the ticket close. None while one is still to close, since the board runs it. Null once every check passed or a person superseded it, so the ticket can be closed.
 * @param context the pool whose checks are read
 * @param run the run that left work
 */
function heldByWorkLeft(context: PoolContext, run: CheckedRun): BoardSignal[] | null {
  const { outcome } = run;
  if (!isLeftToAfterMerge(run) || run.afterMerge === undefined) return [itemOf(run, { left: brief(outcome.left), who: brief(outcome.who) })];
  const checks = recordsOfListed(loadChecks(afterMergeChecksPath(context.settings.stateDir)), run);
  if (checks === null || checks.some(({ state }) => state === "open")) return [];
  const unmet = checks.find((check) => !doesLetClose(check));
  return unmet === undefined ? null : [itemOf(run, { left: `the After-merge check ${unmet.id} is ${unmet.state}: ${brief(unmet.result)}`, who: SESSION })];
}

/** Whether a closed check lets its ticket close: its `state` is passed, or it is superseded and `closedBy` a person. A failed one never does. PURE. */
const doesLetClose = ({ state, closedBy }: CheckRecord): boolean => state === "passed" || (state === "superseded" && closedBy === "person");

/** The item the `last` pass wrote for `run`, once the pass has the board's log (`say`) hold the read that failed with `error`. */
function keptItems({ last, say }: Pass, run: CheckedRun, error: unknown): BoardSignal[] {
  const { key } = run.ticket;
  say(`${key}: the board could not read whether its checked ticket can be closed: ${messageOf(error)}`);
  return last.filter((item) => item.key === key);
}

/**
 * Close `run`'s ticket for the board `context`: null once it needs no item, else why it is still open. A close that fails is said through `say`.
 * @param pass the state of one pass over the checked runs
 * @param pass.ctx the pool whose queue, settings and code host are used
 * @param pass.say where a close that fails is said
 * @param run the finished run
 */
async function closeOrSay(pass: ClosingPass, run: CheckedRun): Promise<string | null> {
  const { say } = pass;
  const closed = await attemptAsync(() => close(pass, run));
  if (closed.ok) return closed.value;
  const why = `the board could not close it, and tries again at the next refresh: ${messageOf(closed.error)}`;
  say(`${run.ticket.key}: ${why}`);
  return why;
}

/** The words of `text`, cut to one short line. */
const brief = (text = ""): string => shortReason(text) ?? text;

/**
 * What `ctx`'s board sees left of the ticket of the finished `run`, or, when nothing is, the tracker that can complete it. What the board knows itself is read first, and the tracker is asked only when that leaves nothing. THROWS when the tracker cannot give the ticket.
 * @param context the pool whose queue, settings and code host are used
 */
async function leftOf(context: PoolContext, run: CheckedRun): Promise<Standing> {
  const { source } = context;
  if (run.review !== undefined || isPlanning(context, run)) return { left: "it was a planning or review run, which closes no ticket" };
  if (!hasFeatures(source, "complete", "stateTypes")) return { left: "this tracker cannot complete a ticket for the board" };
  const left = (await planLeft(context, run)) ?? (await trackerLeft(source, run));
  return left === null ? { source } : { left };
}

/** What the tracker `source` shows left of the ticket of `run`, or null when nothing is. THROWS when it cannot give the ticket. */
async function trackerLeft(source: TicketSource, run: CheckedRun): Promise<string | null> {
  const ticket = await source.read(run.ticket.key);
  if (ticket === null) return "the tracker did not find the ticket";
  const found = [textChanged(run, ticket), await pullsLeft(source, run), childrenLeft(ticket)].filter((each) => each !== null);
  return found.length === 0 ? null : found.join("; ");
}

/** Whether `ticket`'s description is no longer the one the run's worker was briefed with (`briefedAgainst`), the board's own entries (`boardRecords`) aside: what it called finished may not be the ticket there is now. */
const textChanged = ({ briefedAgainst, boardRecords }: CheckedRun, ticket: Ticket): string | null =>
  (briefedAgainst === undefined || isSameApartFromRecords(briefedAgainst.description, ticket.description, boardRecords) ? null : "its description changed after the run read it");

/**
 * What is left of the plan of `run`'s ticket on `ctx`'s board: what its pull request declared partial, or the steps after the run's own. A plan that cannot be read is something left.
 * @param context the pool whose queue, settings and code host are used
 */
async function planLeft(context: PoolContext, run: CheckedRun): Promise<string | null> {
  if (run.partial !== undefined) return `its pull request declared it partial: ${brief(run.partial)}`;
  const read = await attemptAsync(() => stepsAfter(context, run));
  return read.ok ? read.value : `its plan could not be read (${messageOf(read.error)})`;
}

/**
 * The steps of the plan of `run`'s ticket after the run's own, as `ctx`'s board has them, or null when there is none. REJECTS when a plan file cannot be read.
 * @param context the pool whose queue, settings and code host are used
 */
async function stepsAfter(context: PoolContext, run: CheckedRun): Promise<string | null> {
  const onDisk = await plannedStepsOf(context, run.ticket.key);
  const planned = (onDisk.length > 0 ? onDisk : run.plannedSteps ?? []).map(({ n }) => n);
  const total = Math.max(...planned, ...(run.steps ?? []).map(({ of }) => of), run.planSteps ?? 0);
  const current = currentStepOf(run) ?? 1;
  return total > current ? `the plan steps after step ${current} of ${total}` : null;
}

/** The open pull requests of `run`'s ticket, as the tracker `source` says now and as the run recorded them. A read that fails is something left. */
async function pullsLeft(source: TicketSource, run: CheckedRun): Promise<string | null> {
  const linked = await attemptAsync(() => linkedPulls(source, run.ticket.key));
  if (!linked.ok) return `its pull requests could not be read (${messageOf(linked.error)})`;
  const own = ownPulls(run).map((url): [string, PullState] => [url, run.pullStates?.[url] ?? "open"]);
  const open = [...new Map([...own, ...Object.entries(linked.value)])].filter(([, state]) => state === "open").map(([url]) => url);
  return open.length === 0 ? null : `open pull requests: ${open.join(", ")}`;
}

/** The addresses of `run`'s own pull requests: its outcome's and the ones it opened, and the one of the step before it that it is stacked on, unless that step is recorded as merged. */
function ownPulls(run: CheckedRun): string[] {
  const merged = new Set((run.steps ?? []).filter(({ open }) => open !== true).flatMap(({ prs }) => prs));
  const below = run.stepBase === undefined || merged.has(run.stepBase.url) ? [] : [run.stepBase.url];
  return [...pullsOf(run).map(({ url }) => url), ...below];
}

/** The pull requests the tracker `source` links to `key`'s ticket, each with its state. THROWS when it cannot say. */
async function linkedPulls(source: TicketSource, key: string): Promise<Readonly<Record<string, PullState>>> {
  const pulls = await source.pullStates?.([key]);
  const linked = pulls?.get(key);
  if (linked === undefined) throw new Error("the tracker cannot say");
  return linked;
}

/** The open sub-issues of a ticket, its `children`. */
const childrenLeft = ({ children = [] }: Ticket): string | null => (children.length === 0 ? null : `open sub-issues: ${children.join(", ")}`);

/**
 * Complete `run`'s ticket with its reason on `ctx`'s board, record that the board did, and `say` so. The tracker is asked again where the ticket stands first, so one a person has just closed is left alone, as is a run that has left the queue
 * or started again. Answers null, or the tracker's words when it could not complete the ticket, which is then not recorded as closed. THROWS when a call fails.
 * @param pass the pass that closes the ticket
 * @param pass.ctx the pool whose queue is used
 * @param pass.source the tracker that completes the ticket
 * @param pass.say where the close is said
 * @param run the finished run
 */
async function close({ ctx: context, source, say }: ClosingPass, run: CheckedRun): Promise<string | null> {
  const { key } = run.ticket;
  const state = await stateOf(source, key);
  if (state === undefined || SETTLED.has(state) || find(context.store.get(), key)?.finishedAt !== run.finishedAt) return null;
  const refusal = await completeWithReason({ source, say }, run);
  if (refusal !== null) return refusal;
  update(context, (queue) => recordClosedByBoard(queue, key));
  say(`${key}: closed, as its run ended as checked with nothing left to do`);
  return null;
}

/** The state type of `key`'s ticket as the tracker `source` says it now, or undefined when it does not know the ticket. */
const stateOf = async (source: CompletingSource, key: string): Promise<string | undefined> => {
  const states = await source.stateTypes([key]);
  return states.get(key);
};

/**
 * Complete `run`'s ticket on the tracker `source` with the run's reason as the comment; answers the tracker's note when it could not. A tracker may move the ticket and then fail to comment, and `complete` leaves a finished ticket alone, so after
 * a failure that left it completed the reason is posted as a comment here. THROWS when the ticket is not completed, or the reason could not be posted.
 * A comment refused because the ticket is archived is said through `say`, and the ticket counts as closed (HEY-555).
 */
async function completeWithReason({ source, say }: Completer, run: CheckedRun): Promise<string | null> {
  const { ticket: { key }, outcome: { reason } } = run;
  const completed = await attemptAsync(() => source.complete(key, reason));
  if (completed.ok) return completed.value;
  if (source.comment === undefined || (await stateOf(source, key)) !== "completed") throw completed.error;
  await postUnlessArchived(key, async () => source.comment?.(key, reason), say);
  return null;
}

/**
 * Replace these items in `stateDir`'s tracker-upkeep signals with `items`, leaving the upkeep's own, unless they are the ones written already.
 * @param stateDirectory the board's state folder
 */
function write(stateDirectory: string, items: readonly BoardSignal[]): void {
  const signals = loadSignals(stateDirectory);
  if (JSON.stringify(signals.filter(isCheckedRunSignal)) === JSON.stringify(items)) return;
  setSignals(stateDirectory, "tracker-upkeep", [...signals.filter(({ kind }) => kind === "tracker-full"), ...items]);
}
