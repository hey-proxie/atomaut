// @ts-check

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { numberIn } from "../../lib/values/number-in.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { isPublishRetryable, isWriterRetryable, retryIdOf, retryPublish, retryWriter } from "../outside-calls/failed-retry.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, isWriterAgentRunning, log, messageOf, publishPlace, update, writerPlace } from "../pool/pool-state.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import { QUESTION_CHARS } from "../pool-settle/pool-outcome.ts";
import { notQueued } from "../queue/queue-after-writing.ts";
import type { PublishRun, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { publishDone, publishFailed } from "../queue/queue-transitions.ts";
import { joined, writerEnded, writerFiled, writerOf, writerWaiting } from "../queue-store/queue.ts";
import { fileRunTickets,FILING_FILE } from "../run-filing/file.ts";
import { endNothingToFile } from "../run-filing/nothing-to-file.ts";
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import { DECISIONS_FILE, parseWriterOutcome } from "../run-filing/writer.ts";
import { sectionsNeeded } from "../ticket-source/open-decisions.ts";
import { ASKED_FILE, OUTCOME_FILE, PUBLISHED_FILE, STOP_ACTIVE_FILE, STOP_ACTIVE_MS, WAITING_FILE } from "../worker-files/worker-files.ts";
import type { AskPerson, EndWithTickets, FiledTickets, GrillSettle, PublishResult, WriterFinish, WriterOutcome } from "./pool-board-runs.types.ts";
import { closeWriter } from "./pool-board-runs/close-writer.ts";
import { countFiled, noteWorkTickets } from "./pool-board-runs/filed-records.ts";
import { endGrillSettled, readFreshTicket, writeGrillAnswers } from "./pool-board-runs/grill-answers.ts";
import { queueAfterWriting } from "./pool-board-runs/queue-after-writing.ts";
import { filedOf, ticketsMade } from "./pool-board-runs/tickets-made.ts";

/**
 * The run's outcome, read once its agent is idle (A11-135). The run filed its own tickets, so the outcome names the keys it made: each is checked against
 * the record the hook kept, read back from the tracker, and shown, and the run ends with them. A quick run's `needs-human` ends it failed, with its reason,
 * and keeps the tickets it made. A grill run's `needs-human` is its question, which it waits on (`askPerson`). A run whose request asked for it queues its tickets as it ends (A11-420).
 * Its caller does not wait, so it ends with what the register holds: a failure of it is still reported as unhandled.
 * @param context the pool
 * @param run the run whose agent went idle
 * @param given the run's folder and its other paths, and the outcome the run's agent wrote
 * @param given.place the run's folder and its other paths
 * @param given.text the outcome the run's agent wrote, as read
 */
export function finishWriter(context: PoolContext, run: WriterRun, given: WriterFinish): Promise<void> {
  return underWayStillReported(context, `the end of the new-ticket run ${run.id}`, finishOutcome(context, run, given));
}

async function finishOutcome(context: PoolContext, run: WriterRun, { place, text }: WriterFinish): Promise<void> {
  const { finishing } = context;
  finishing.add(run.id);
  await settleOutcome(context, { run, place, text });
}

/**
 * Settle a run whose outcome was read: a failure of the settling ends the run with its message, and the run is no longer finishing once it is settled.
 * @param context the pool
 * @param settling the run whose agent went idle, its folder and the outcome it wrote
 * @param settling.run the run whose agent went idle
 * @param settling.place the run's folder and its other paths
 * @param settling.text the outcome the run's agent wrote, as read
 */
async function settleOutcome(context: PoolContext, { run, place, text }: WriterOutcome): Promise<void> {
  try {
    await applyOutcome(context, { run, place, text });
  } catch (error) {
    endWriter(context, run, messageOf(error).split("\n", 1)[0]);
  } finally {
    context.finishing.delete(run.id);
  }
}

/**
 * Act on the outcome a run's agent wrote: end it, settle a Grill, wait for the person, file its tickets, or end it with the tickets it made.
 * @param context the pool
 * @param applying the run whose agent went idle, its folder and the outcome it wrote
 * @param applying.run the run whose agent went idle
 * @param applying.place the run's folder and its other paths
 * @param applying.text the outcome the run's agent wrote, as read
 */
async function applyOutcome(context: PoolContext, { run, place, text }: WriterOutcome): Promise<void> {
  const outcome = parseWriterOutcome(text);
  if (typeof outcome === "string") return endWriter(context, run, outcome);
  if (outcome.kind === "decided") return await settleGrill(context, { run, place, key: outcome.ticket });
  if (outcome.kind === "needs-human" && run.mode === "grill" && outcome.created.length === 0) return askPerson(context, { run, place, reason: outcome.reason });
  if (outcome.kind === "tickets") return await fileAndEnd(context, run, { dir: place.dir, tickets: outcome.tickets });
  if (outcome.kind === "nothing-to-file") return await endUnfiled(context, run, outcome);
  const made = await ticketsMade(context, place, outcome.created);
  const reason = outcome.kind === "needs-human" ? outcome.reason.slice(0, QUESTION_CHARS) : undefined;
  await endWithTickets(context, run, { made, reason });
}

/**
 * End a run that found nothing to file (HEY-555). A Grill of an existing ticket cannot end so, and nor can a run whose record holds tickets it made.
 * @param context the pool
 * @param run the run that found nothing to file
 * @param found why, and the existing tickets it named
 */
async function endUnfiled(context: PoolContext, run: WriterRun, found: NothingToFile): Promise<void> {
  if (run.ticket !== undefined) return endWriter(context, run, `it grills ${run.ticket}, and a grill of an existing ticket cannot end with nothing to file`);
  const made = filedOf(context, run);
  if (made.problem !== null || made.tickets.length > 0) return endWriter(context, run, made.problem ?? `it says there is nothing to file, but it created ${made.tickets.map(({ key }) => key).join(", ")}`);
  await endNothingToFile(context, { run, found, close: closeWriter });
}

/**
 * File the tickets a run wrote (HEY-285), and end the run with them. A Grill of an existing ticket files none. A run stopped while its tickets are filed files no more, and shows those it filed.
 * @param context the pool
 * @param run the run that ended on its tickets
 * @param written what the run wrote
 * @param written.dir its folder
 * @param written.tickets its tickets
 */
async function fileAndEnd(context: PoolContext, run: WriterRun, { dir: directory, tickets }: FiledTickets): Promise<void> {
  if (run.ticket !== undefined) return endWriter(context, run, `it grills ${run.ticket}, and a grill of an existing ticket files none`);
  const filed = await fileRunTickets({ source: context.source, dir: directory, tickets, team: run.team ?? null, stopped: () => !isWriterAgentRunning(context, run.id) });
  countFiled(context.settings.stateDir, filed.keys);
  if (!isWriterAgentRunning(context, run.id)) return update(context, (queue) => writerFiled(queue, run.id, filedOf(context, run).tickets));
  const made = await ticketsMade(context, { dir: directory }, filed.keys);
  await endWithTickets(context, run, { made, reason: filed.problem ?? undefined });
}

/**
 * End the run with the tickets it made: failed when it gave a reason or a ticket has a problem. The tickets are queued before the run is closed, so the run's record says how it went. A run stopped while its tickets are read queues none (`queueAfterWriting`).
 * @param context the pool
 * @param run the run to close
 * @param ending how it ended
 * @param ending.made the tickets as read back
 * @param ending.reason why the run failed, if it gave a reason
 */
async function endWithTickets(context: PoolContext, run: WriterRun, { made, reason }: EndWithTickets): Promise<void> {
  const failure = [reason, ...made.problems].filter((part): part is string => part !== undefined).join("; ");
  const afterWriting = await queueAfterWriting(context, { run, tickets: made.tickets, failure });
  if (!isWriterAgentRunning(context, run.id)) return;
  closeWriter(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: made.tickets, failure: failure === "" ? undefined : failure, afterWriting }, now: context.now() }));
  noteWorkTickets(context, run, made.tickets);
  retryWriterOnce(context, run.id, made.problems.length === 0 ? null : made.problems.join("; "));
}

/**
 * A Grill run's answers, written into the ticket it grilled (A11-134). The ticket is read again, and its description must still be the one the Grill started
 * from: otherwise nothing is written and the run fails with that reason. The answers go under the old text, with the marker of each section they answer, so the
 * ticket can then be queued. The run files no ticket, so it ends with none. Settled already, by an edit made while the Grill ran: nothing is left to write, and the run ends with none.
 * @param context the pool
 * @param grill the Grill run, its folder and the ticket it started from
 * @param grill.run the Grill run
 * @param grill.place the run's folder and its other paths
 * @param grill.key the ticket the Grill started from
 */
async function settleGrill(context: PoolContext, { run, place, key }: GrillSettle): Promise<void> {
  if (run.ticket !== key) return endWriter(context, run, `the outcome names ${key}, which is not the ticket this run grills (${run.ticket ?? "none"})`);
  const answersPath = join(place.dir, DECISIONS_FILE);
  const answers = existsSync(answersPath) ? readFileSync(answersPath, "utf8") : "";
  const fresh = await readFreshTicket(context, key);
  if (typeof fresh === "string") return endWriter(context, run, fresh);
  if (fresh === null) return endWriter(context, run, `${key} is not in the tracker`);
  const needed = sectionsNeeded(fresh);
  if (needed.length === 0) return endGrillSettled(context, run);
  return writeGrillAnswers(context, run, { key, fresh, needed, answers, end: endWriter });
}

/**
 * A grill run's `needs-human` is its question, not a failure (A11-129): the run waits for the person to answer in its terminal, with the reason as the
 * question. The question is written beside the outcome and the outcome moved aside, so the answer is not met by the same outcome read again. The move
 * waits while a stop hook reads the outcome (A11-152), and the next pass asks again.
 * @param context the pool
 * @param asked the grill run that asked, its folder and its `needs-human` reason
 * @param asked.run the grill run that asked
 * @param asked.place the run's folder and its other paths
 * @param asked.reason the run's `needs-human` reason, which is the question
 */
function askPerson(context: PoolContext, { run, place, reason }: AskPerson): void {
  const { now } = context;
  if (!isWriterAgentRunning(context, run.id) || isStopHookRunning(place.dir, now())) return;
  const question = reason.slice(0, QUESTION_CHARS);
  writeFileSync(join(place.dir, WAITING_FILE), `${JSON.stringify({ question, at: now() })}\n`);
  renameSync(join(place.dir, OUTCOME_FILE), join(place.dir, ASKED_FILE));
  update(context, (queue) => writerWaiting(queue, run.id, { question, now: now() }));
}

/**
 * Whether a stop hook is reading the outcome beside `directory` now: its `stop-active` mark holds the time the stop began. A mark older than
 * {@link STOP_ACTIVE_MS} is a hook that crashed before it removed it, and the board does not wait for it (A11-152). A mark that is there but cannot be
 * read, or holds no time, is not known to be old, so it holds the move as a fresh one does; no mark at all is no hook.
 * @param directory the run's folder, where the mark is
 * @param now the time now, in milliseconds
 */
function isStopHookRunning(directory: string, now: number): boolean {
  const began = stopMarkTime(directory);
  if (began === undefined) return false;
  return !Number.isFinite(began) || now - began < STOP_ACTIVE_MS;
}

/**
 * The time the stop mark beside `directory` holds: NaN when the mark is there but cannot be read or holds no time, undefined when there is no mark.
 * @param directory the run's folder, where the mark is
 */
function stopMarkTime(directory: string): number | undefined {
  try {
    return numberIn(readFileSync(join(directory, STOP_ACTIVE_FILE), "utf8"));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : NaN;
  }
}

/**
 * Close a new-ticket run's workspace and record why it failed. The tickets it filed before it failed stay, and are shown, unqueued (A11-420).
 * @param context the pool
 * @param run the run that failed
 * @param failure why it failed, in words
 */
export function endWriter(context: PoolContext, run: WriterRun, failure: string): void {
  const { now } = context;
  if (!isWriterAgentRunning(context, run.id)) return;
  const filed = filedOf(context, run);
  closeWriter(context, run);
  const afterWriting = run.queueAfter === undefined ? undefined : notQueued(`the run failed (${failure})`);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: filed.tickets, failure: joined(failure, filed.problem), afterWriting }, now: now() }));
  retryWriterOnce(context, run.id, filed.problem);
}

/**
 * Queue the finished writer run `id` of the pool `context` again once, as `<id>-retry`, when it failed and {@link isWriterRetryable} holds (A11-494): the board's one automatic retry, whatever the cause. `filedProblem` is why
 * the record of the tickets it made could not be read, or null. The failed run keeps its record, and the log says why it failed, or why the retry was refused.
 * A run the board began filing for is never queued again (HEY-285): it records an id before each create, so the ticket may be at the tracker, whatever the record of keys holds and however the run ended.
 */
export function retryWriterOnce(context: PoolContext, id: string, filedProblem: string | null): void {
  const run = writerOf(context.store.get(), id);
  if (run === undefined) return;
  const refusal = notTriedAgain(context, run, filedProblem);
  const words = refusal === null ? queueAgain(context, run) : `new-ticket run ${id} failed (${run.failure})${refusal}`;
  if (run.failure !== undefined) log(errorLine(words, { code: "new-ticket-run-failed", run: id }));
}

/** Why the ended writer `run` of the pool `context` is not queued again, as its log line ends, or null when it is. `filedProblem` is why the record of its tickets could not be read, or null. */
function notTriedAgain(context: PoolContext, run: WriterRun, filedProblem: string | null): string | null {
  if (filedProblem !== null || !isWriterRetryable(run)) return ": not queued again";
  return existsSync(join(writerPlace(context, run).dir, FILING_FILE)) ? " after the board began filing its tickets: not queued again" : null;
}

/** Queue the failed writer `run` of the pool `context` again, and say what came of it. */
function queueAgain(context: PoolContext, run: WriterRun): string {
  let refused: string | undefined;
  update(context, (queue) => {
    const retried = retryWriter(queue, run.id, context.now());
    refused = retried.refused;
    return retried.queue;
  });
  const outcome = refused === undefined ? `: queued again once as ${retryIdOf(run.id)}` : `, and was not queued again: ${refused}`;
  return `new-ticket run ${run.id} failed (${run.failure})${outcome}`;
}

/**
 * Close the publish run's workspace and record how it ended: each of its runs Published, or why it failed.
 * @param context the pool
 * @param publish the publish run that ended
 * @param result its links when it published, or its failure
 */
export function endPublish(context: PoolContext, publish: PublishRun, result: PublishResult): void {
  const { now } = context;
  const { name } = publishPlace(context, publish);
  if (publish.workspace) closeWorkspaceLater(context, publish.workspace);
  forgetRun(context, name);
  if ("links" in result) update(context, (queue) => publishDone(queue, result.links, now()));
  else recordPublishFailure(context, result.failure);
  retryPublishOnce(context);
}

/** Record that the publish run of the pool `context` failed for `failure`, and say it in the board's log: every way it fails comes through here, so each is said and counted. */
export function recordPublishFailure(context: PoolContext, failure: string): void {
  update(context, (queue) => publishFailed(queue, failure, context.now()));
  const run = context.store.get().publish?.id;
  log(errorLine(`the publish run failed (${failure})`, { code: "publish-run-failed", run }));
}

/**
 * Start the failed publish run of the pool `context` again once, when {@link isPublishRetryable} holds (A11-494): it was never seen working and wrote no links file, so it posted nothing. The run records why it failed, and the
 * log says it.
 */
export function retryPublishOnce(context: PoolContext): void {
  const { publish } = context.store.get();
  if (publish === undefined || !isPublishRetryable(publish) || existsSync(join(publishPlace(context, publish).dir, PUBLISHED_FILE))) return;
  update(context, (queue) => retryPublish(queue, context.now()));
  log("the publish run is started again once");
}
