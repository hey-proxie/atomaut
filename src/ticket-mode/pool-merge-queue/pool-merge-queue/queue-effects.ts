// @ts-check
/** Makes what a step of the queue's machine names, and returns what the code host answered as its next event. */
import { attempt } from "../../../lib/attempt.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { QueueEvent } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { withFailedTests } from "../../queue-mends/read-tests.ts";
import { armBotRefusal, readRemovalFailure } from "../../queue-returns/asks.ts";
import type { QueueStepInput } from "../pool-merge-queue.types.ts";
import { holdRefusal, releaseUnlessHeld } from "./hold-label.ts";
import { jobsToAnswer, readFailed, readRuns } from "./merge-group-reads.ts";
import type { FlakesInput, ReadJobsStep, WithRunRead } from "./queue-effects.types.ts";

/**
 * Make what a step names, and return what the code host answered, as the machine's next event. A first removal for a failed job is rerun before a worker is asked, since a single failing test can be a flake.
 * @param context the pool's context, with its code host and clock
 * @param entry the finished run the pull request is in
 * @param request the address of the pull request, its removals and the step the machine names, which is not an answer
 * @param request.url the address of the pull request
 * @param request.removals the removals the machine counts, which a hold names the failed tests of
 * @param request.step the step the machine names, which is not an answer
 */
export async function performQueueStep(context: PoolContext, entry: Entry, { url, removals, step }: QueueStepInput): Promise<QueueEvent> {
  switch (step.do) {
    case "release": { return { on: "released", record: step.record, why: await releaseUnlessHeld(context, url) }; }
    case "read-runs": { return { on: "runs", known: step.known, runs: await readRuns(context, url, step.known.retry.runs), now: context.now() }; }
    case "read-failure": { return { on: "failure", seen: await readFailed(context, url, step) }; }
    case "read-jobs": { return await readJobsEvent(context, url, step); }
    case "rerun-jobs": { return { on: "rerun-jobs", seen: step.seen, runs: step.runs, refused: await context.codeHost.rerunFailedChecks(step.addresses), now: context.now() }; }
    case "record-flakes": { return flakesWritten(context, entry, { url, step }); }
    case "ask-arm-bot": { return { on: "armed", record: step.record, because: step.because, refused: await armBotRefusal(context, url), now: context.now() }; }
    case "hold": { return { on: "held", record: await withFailedTests(context, { url, removals, record: step.record }), count: step.count, followUp: step.followUp, why: await holdRefusal(context, url) }; }
  }
}

async function readJobsEvent(context: PoolContext, url: string, step: ReadJobsStep & WithRunRead): Promise<QueueEvent> {
  const failure = step.read === undefined ? await readRemovalFailure(context, url, step.removal) : step.read.failure;
  return { on: "jobs", known: step.known, count: step.count, names: failure === null ? null : jobsToAnswer(failure).map(({ name }) => name) };
}

function flakesWritten(context: PoolContext, entry: Entry, { url, step }: FlakesInput): QueueEvent {
  recordFlakes(context, entry, { url, step });
  return { on: "flakes-written", followUp: step.followUp };
}

/**
 * Write a passed rerun's tests to the flake log, with its run, the head and the pull request: a log that cannot be written is said and does not keep the pull request out of the queue.
 * @param context the pool's context, with its flake log and clock
 * @param entry the finished run the pull request is in
 * @param record the pull request and the record-flakes step
 * @param record.url the address of the pull request
 * @param record.step the step, with the head the rerun passed at and the tests that passed on the rerun
 */
function recordFlakes(context: PoolContext, entry: Entry, { url, step }: FlakesInput): void {
  const { head, candidates } = step;
  const at = context.now();
  const recorded = attempt(() => context.flakes.record(candidates.map((candidate) => ({ ...candidate, head, pull: url, at }))));
  if (!recorded.ok) log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(recorded.error)}`);
}
