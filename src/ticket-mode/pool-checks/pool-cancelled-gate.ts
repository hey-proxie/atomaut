// @ts-check
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { reviewAtHead } from "../pool-settle/pool-settle.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { holdsCancelledRuns, overrunAt } from "../overrun/overrun-step.ts";
import { log, update } from "../pool/pool-state.ts";
import { replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf, shortReason, type RunEvent } from "../queue/run-log.ts";
import { MAX_CANCELLED_RUNS, cancelledRerunWords } from "../board-view/cancelled-rerun-words.ts";
import type { CancelledRerun, CancelledStop } from "../board-view/cancelled-rerun-words.types.ts";
import { cancelledStep, MAX_REFUSALS, type CancelledTries } from "../pr-state-machine/pr-state-machine.ts";

export { MAX_CANCELLED_RUNS, MAX_REFUSALS };

/** An open pull request and what the board read of it. */
type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** The cancelled runs to rerun, and the head they block. */
type CancelledPlan = Readonly<{ runs: readonly string[]; head: string }>;

/** A `cancelled-rerun` event of the log. */
type RerunEvent = Extract<RunEvent, { kind: "cancelled-rerun" }>;

/**
 * Whether the pull request is open at a head, approved there, armed and BLOCKED: the state the cancelled run holds it in. PURE.
 * @param read what the board read of the pull request
 */
const isBlockedAndArmed = (read: PullFeedback): boolean => read.state === "open" && read.head !== null && reviewAtHead(read) === "approved" && read.armed === true && read.blocked === true;

/** The names of the checks whose cancelled runs block `read`, each once. PURE. */
export const checksOf = (read: PullFeedback): string[] => [...new Set((read.cancelledRequired ?? []).map(({ name }) => name))];

/**
 * `queue` with the run's stop lines set to `stops`, kept apart from other entries' and set only on a finished run. PURE.
 * @param queue the board's queue
 * @param key the ticket key of the run whose stop lines are set
 * @param stops the stop lines to set, by the pull request's address
 */
export const recordCancelledStops = (queue: Queue, key: string, stops: Readonly<Record<string, CancelledStop>>): Queue =>
  replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "cancelledRerunStopped");
    return Object.keys(stops).length === 0 ? rest : { ...rest, cancelledRerunStopped: stops };
  });

/**
 * What the board does about one open pull request of a finished run that sits BLOCKED behind cancelled runs of its required checks: it asks the code host to rerun the first one, on a head where no run of that workflow is in progress, and logs it. It does nothing for a
 * host that cannot rerun a whole run (`rerunRuns` absent), or at a head where the board cancelled the run itself for a check that ran too long, whose one rerun is not made here, while it is stopping that check or the check is still cancelled or running. At most `MAX_CANCELLED_RERUNS` (`pr-state-machine.ts`) reruns are taken for a head: when the cancelled runs block it past them, the board logs the stop once and the card says so. A refusal is logged with its reason, and the
 * next watch asks again until {@link MAX_REFUSALS}.
 * A cancelled required run can hold an approved, armed pull request BLOCKED while its other run is green, and GitHub never queues it, so the board reruns the cancelled run.
 * @param ctx the pool's context
 * @param entry the finished run whose pull request it is
 * @param pull the open pull request and what the board read of it
 */
export async function rerunCancelledGate(ctx: PoolContext, entry: Entry, pull: OpenPull): Promise<void> {
  if (ctx.codeHost.rerunRuns === undefined) return;
  const key = entry.ticket.key;
  const runs = cancelledGateRuns(pull.read);
  const { head } = pull.read;
  const isStoppedForOverrun = holdsCancelledRuns(overrunAt(entry.checkHeads?.[pull.url], head), pull.read);
  if (runs.length > 0 && head !== null && !isStoppedForOverrun) await actOn(ctx, { key, pull, plan: { runs, head } });
  showStop(ctx, entry, pull);
}

/** The addresses of the cancelled runs that block `read`, or none when it is not the case: not open, no head, not approved there, not armed, not BLOCKED, or blocked on something other than cancelled runs. PURE. */
export function cancelledGateRuns(read: PullFeedback): readonly string[] {
  if (!isBlockedAndArmed(read)) return [];
  return (read.cancelledRequired ?? []).flatMap(({ detailsUrl }) => (detailsUrl === null ? [] : [detailsUrl]));
}

/**
 * Sets the run's card line to what the log says of `pull`, written only when it changed.
 * @param ctx the pool's context
 * @param entry the run whose card line is set
 * @param pull the open pull request the line is about
 */
function showStop(ctx: PoolContext, entry: Entry, pull: OpenPull): void {
  const key = entry.ticket.key;
  const held = ctx.store.get().entries.find((candidate) => candidate.ticket.key === key)?.cancelledRerunStopped ?? {};
  const others = withoutKeys(held, pull.url);
  const stop = stopFor(ctx, key, pull);
  const next = stop === null ? others : { ...others, [pull.url]: stop };
  if (JSON.stringify(next) !== JSON.stringify(held)) update(ctx, (queue) => recordCancelledStops(queue, key, next));
}

/**
 * The line the card shows for `url` while the board has stopped rerunning, from its log, or none.
 * @param ctx the pool's context
 * @param key the ticket key of the run
 * @param pull the open pull request the line is for
 * @param pull.url the pull request's address
 * @param pull.read what the board read of the pull request
 */
function stopFor(ctx: PoolContext, key: string, { url, read }: OpenPull): CancelledStop | null {
  const { head } = read;
  if (head === null || cancelledGateRuns(read).length === 0 || !triesAt(ctx, key, { url, head }).stopped) return null;
  return { head, note: cancelledRerunWords({ url, head, checks: checksOf(read), stopped: true }) };
}

/**
 * The reruns the run's log records for the pull request at `head`: those the host took, those it refused, and whether the board stopped. The log, not memory, holds the bound, so it outlives a restart of the board.
 * @param ctx the pool's context
 * @param key the ticket key of the run
 * @param at the pull request and head whose reruns are counted
 * @param at.url the pull request's address
 * @param at.head the head the reruns are counted at
 */
function triesAt(ctx: PoolContext, key: string, { url, head }: Readonly<{ url: string; head: string }>): CancelledTries {
  const events = logOf(ctx.store.get(), key).filter((event): event is RerunEvent => event.kind === "cancelled-rerun" && event.url === url && event.head === head);
  return {
    taken: events.filter(({ refused, stopped }) => refused === undefined && stopped === undefined).length,
    refused: events.filter(({ refused }) => refused !== undefined).length,
    stopped: events.some(({ stopped }) => stopped === true),
  };
}

/**
 * What the board does about cancelled runs it has not stopped on, once the head is quiet, as {@link cancelledStep} decides: it logs the stop when `MAX_CANCELLED_RERUNS` (`pr-state-machine.ts`) reruns were taken and the runs still block it, and else reruns one. It waits while a run of
 * the workflow is in progress, which is also what keeps it from reading the rerun it just made, still shown as cancelled, as another cancelled run. A refusal is asked again at the next watch, up to {@link MAX_REFUSALS} times for a head, so a refusal that cannot change does not become a call at every watch.
 * @param ctx the pool's context
 * @param acting the ticket key of the run, the open pull request and the cancelled runs to rerun
 * @param acting.key the ticket key of the run
 * @param acting.pull the open pull request
 * @param acting.plan the cancelled runs to rerun and the head they block
 */
async function actOn(ctx: PoolContext, { key, pull, plan }: Readonly<{ key: string; pull: OpenPull; plan: CancelledPlan }>): Promise<void> {
  const { url, read } = pull;
  const { runs, head } = plan;
  const tries = triesAt(ctx, key, { url, head });
  if (cancelledStep(tries, "unread").do === "leave") return;
  const step = cancelledStep(tries, await headIsBusy(ctx, runs, head));
  if (step.do === "stop") recordRerun(ctx, key, { url, head, checks: checksOf(read), stopped: true });
  else if (step.do === "rerun") await rerunOne(ctx, { key, pull, plan });
}

/**
 * Whether the code host says a run of the cancelled runs' workflow has not completed at `head`; the ticketless-pulls sweep asks it for a pull request no ticket holds. A host that cannot tell is read as a quiet head, as the board reran before it could ask; a read that failed (null) or rejected is not a quiet head, and the next watch asks again.
 * A rerun cancels a sibling run of the same workflow that is still running, and the check rollup cannot tell, since a `gate` that `needs` other jobs has no check run until they finish, so the board asks the host first.
 * @param ctx the pool's context
 * @param runs the cancelled runs whose workflow is asked about
 * @param head the head the runs are at
 */
export async function headIsBusy(ctx: PoolContext, runs: readonly string[], head: string): Promise<boolean> {
  const { runsInProgress } = ctx.codeHost;
  if (runsInProgress === undefined) return false;
  return askRunsInProgress({ codeHost: ctx.codeHost, runsInProgress, runs, head });
}

/**
 * The code host's answer on whether a run of the workflow is in progress at `head`, read as busy when the host cannot answer.
 * @param asked the host, its `runsInProgress` and the runs and head asked about
 * @param asked.codeHost the code host the answer is asked of
 * @param asked.runsInProgress the code host's `runsInProgress`
 * @param asked.runs the cancelled runs whose workflow is asked about
 * @param asked.head the head the runs are at
 */
async function askRunsInProgress({ codeHost, runsInProgress, runs, head }: Readonly<{ codeHost: PoolContext["codeHost"]; runsInProgress: NonNullable<PoolContext["codeHost"]["runsInProgress"]>; runs: readonly string[]; head: string }>): Promise<boolean> {
  try {
    return (await runsInProgress.call(codeHost, runs, head)) !== false;
  } catch {
    return true;
  }
}

/**
 * Logs one `cancelled-rerun` event, in the board's own log and in the run's.
 * @param ctx the pool's context
 * @param key the ticket key of the run
 * @param rerun the rerun, its head and the checks it is for
 */
function recordRerun(ctx: PoolContext, key: string, rerun: CancelledRerun): void {
  log(`${key}: ${cancelledRerunWords(rerun)}`);
  update(ctx, (queue) => logEvent(queue, key, { at: ctx.now(), body: { kind: "cancelled-rerun", ...rerun } }));
}

/**
 * Reruns the first of the cancelled `runs` and logs it. The host takes one run per call because two reruns of one workflow cancel each other.
 * @param ctx the pool's context
 * @param rerun the ticket key of the run, the open pull request and the cancelled runs to rerun
 * @param rerun.key the ticket key of the run
 * @param rerun.pull the open pull request, with its address and what the board read of it
 * @param rerun.plan the cancelled runs to rerun and the head they block
 */
async function rerunOne(ctx: PoolContext, { key, pull, plan }: Readonly<{ key: string; pull: OpenPull; plan: CancelledPlan }>): Promise<void> {
  const { url, read } = pull;
  const { runs, head } = plan;
  const { rerunRuns } = ctx.codeHost;
  if (rerunRuns === undefined) return;
  const refused = await rerunRuns.call(ctx.codeHost, [runs[0]]);
  const why = refused === null ? undefined : (shortReason(refused) ?? "no reason given");
  recordRerun(ctx, key, { url, head, checks: checksOf(read), ...(why === undefined ? {} : { refused: why }) });
}
