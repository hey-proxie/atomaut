// @ts-check

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import { numberIn } from "../../lib/values/number-in.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { afterMergeChecksPath, changeChecks } from "../after-merge/store.ts";
import { recordWorkTickets } from "../after-merge/work.ts";
import { hasPlan } from "../board-view/view-types-and-filters.ts";
import { withoutBoardRecords } from "../decisions/board-records.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { isPublishRetryable, isWriterRetryable, retryIdOf, retryPublish, retryWriter } from "../outside-calls/failed-retry.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { forgetRun, isWriterAgentRunning, log, messageOf, publishPlace, update, writerPlace } from "../pool/pool-state.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import { QUESTION_CHARS } from "../pool-settle/pool-outcome.ts";
import { notQueued } from "../queue/queue-after-writing.ts";
import type { AfterWriting } from "../queue/queue-after-writing.types.ts";
import type { PublishRun, WriterRun, WriterTicket } from "../queue/queue-entries-and-outcomes.ts";
import { publishDone, publishFailed } from "../queue/queue-transitions.ts";
import { joined, writerEnded, writerFiled, writerOf, writerWaiting } from "../queue-store/queue.ts";
import { fileRunTickets, FILING_FILE } from "../run-filing/file.ts";
import { endNothingToFile } from "../run-filing/nothing-to-file.ts";
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import { DECISIONS_FILE, parseWriterOutcome } from "../run-filing/writer.ts";
import { CREATED_FILE, readCreatedKeys } from "../run-filing/writer/created-tickets.ts";
import { isInPickScope } from "../ticket-picking/pick-scope.ts";
import { sectionsNeeded, settledDescription } from "../ticket-source/open-decisions.ts";
import { noteFiled } from "../tracker-upkeep/sweep.ts";
import { ASKED_FILE, OUTCOME_FILE, PUBLISHED_FILE, STOP_ACTIVE_FILE, STOP_ACTIVE_MS, WAITING_FILE } from "../worker-files/worker-files.ts";
import type { AddTicketsRequest, AskPerson, EndWithTickets, FiledOf, FiledTickets, FoundTicket, GrillAnswers, GrillSettle, Made, MadeTicket, PublishResult, QueueAfterWritingRequest, QueueKeysRequest, WriterFinish, WriterOutcome } from "./pool-board-runs.types.ts";
import { readBack } from "./ticket-read-back.ts";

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
 * Each ticket the board filed counts against the tracker's limit at once (HEY-293), not only at the next count. A record that cannot be written is said in the board's log.
 * @param stateDirectory the board's state directory
 * @param keys the tickets filed
 */
function countFiled(stateDirectory: string, keys: readonly string[]): void {
  for (const key of keys) {
    const unrecorded = noteFiled(stateDirectory);
    if (unrecorded !== null) log(`board filing: ${key}: ${unrecorded}`);
  }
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
 * Record the tickets of a run on the After-merge checks that wait on its request (HEY-470), as it ends: a finished run can be dismissed before the next sweep reads it. A checks file that cannot be written is logged, and the sweep copies them.
 * @param context the pool
 * @param run the run that ended
 * @param tickets the tickets it made
 */
function noteWorkTickets(context: PoolContext, run: WriterRun, tickets: readonly WriterTicket[]): void {
  if (tickets.length === 0) return;
  const filed = new Map([[run.retryOf?.id ?? run.id, tickets.map(({ key }) => key)]]);
  const noted = attempt(() => changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => recordWorkTickets(file, filed)));
  if (!noted.ok) log(`the tickets of ${run.id} could not be recorded on the After-merge checks: ${messageOf(noted.error)}`);
}

/**
 * Queue the tickets a run filed, when its request asked for that (A11-420), all or nothing: a run that did not end cleanly, or filed a ticket the board could not read back, queues
 * none, and the record says why. The queue's refusal, or its throw, is recorded the same way, since the tickets are filed whatever happens here: the run still ends done. Undefined
 * for a run whose request did not ask, which keeps its tickets in the backlog, and for one stopped already, whose stop recorded it. `tickets` are in the order the run made them. A
 * stop that arrives while the tracker is read is asked again just before the add, so a stopped run queues none.
 * @param context the pool
 * @param ending the run that ended, the tickets it made and why it failed
 * @param ending.run the run that ended
 * @param ending.tickets the tickets it made, in the order it made them
 * @param ending.failure why the run failed, or an empty string when it did not
 */
async function queueAfterWriting(context: PoolContext, { run, tickets, failure }: QueueAfterWritingRequest): Promise<AfterWriting | undefined> {
  const after = run.queueAfter;
  if (after === undefined) return undefined;
  if (failure !== "") return notQueued(`the run ended with a problem (${failure})`);
  const unread = tickets.find(({ url }) => url === null);
  if (unread !== undefined) return notQueued(`${unread.key} could not be read back from the tracker`);
  if (tickets.length === 0) return { queued: 0 };
  return addTickets(context, { run, keys: tickets.map(({ key }) => key), after });
}

/**
 * Add the keys of a run's tickets to the queue, when the run is still running and the board can queue them.
 * @param context the pool
 * @param adding the run, the ticket keys and the queueing it asks for
 * @param adding.run the run that ended
 * @param adding.keys the keys of its tickets, in the order it made them
 * @param adding.after how the tickets are queued
 */
async function addTickets(context: PoolContext, { run, keys, after }: AddTicketsRequest): Promise<AfterWriting | undefined> {
  const { queueWritten } = context.deps;
  if (queueWritten === undefined) return notQueued("this board cannot queue a request's tickets");
  const isStillRunning = (): boolean => isWriterAgentRunning(context, run.id);
  if (!isStillRunning()) return undefined;
  return queueKeys(queueWritten, { keys, after, isStillRunning });
}

/**
 * The queue's answer to the add of `keys`: how many it queued, or why it did not. A throw is said the same way.
 * @param queueWritten the board's way to queue written tickets
 * @param adding the keys, the queueing and the check that the run is still running
 * @param adding.keys the keys of the tickets to queue
 * @param adding.after how the tickets are queued
 * @param adding.isStillRunning asked again by the queue before it adds them
 */
async function queueKeys(queueWritten: NonNullable<PoolDependencies["queueWritten"]>, { keys, after, isStillRunning }: QueueKeysRequest): Promise<AfterWriting> {
  try {
    const result = await queueWritten(keys, after, isStillRunning);
    return "refused" in result ? notQueued(result.refused) : { queued: result.queued };
  } catch (error) {
    return notQueued(`could not add them to the queue: ${messageOf(error).split("\n", 1)[0]}`);
  }
}

/** The tickets a run made, as read back, and what is wrong with them. */

/**
 * The tickets a new-ticket run made, as the board shows them (A11-135). The run's record names each ticket the hook saw it create, and each is read back
 * from the tracker for its address, title, priority and project. When `tickets.plan` is set, each must have a plan attached. A key the outcome names that the record does not hold is
 * a problem, and is not shown: the run named a ticket it did not create. A record that cannot be read shows nothing and is the problem.
 * @param context the pool
 * @param place the run's folder
 * @param named the ticket keys the run's outcome names
 */
async function ticketsMade(context: PoolContext, place: Pick<RunPlace, "dir">, named: readonly string[]): Promise<Made> {
  const recorded = readCreatedKeys(place.dir);
  if (recorded === null) return { tickets: [], problems: [`${CREATED_FILE} cannot be read, so the tickets it made cannot be checked`] };
  const unrecorded = named.filter((key) => !recorded.includes(key)).map((key) => `it names ${key}, a ticket it did not create`);
  const checked = await Promise.all([...new Set(recorded)].map((key) => madeTicket(context, key)));
  return { tickets: checked.map(({ ticket }) => ticket), problems: [...unrecorded, ...checked.flatMap(({ problem }) => (problem === null ? [] : [problem]))] };
}

/**
 * One ticket the run made, read back from the tracker, and the problem with it, if it has one. A ticket the run filed is filed whether or not it can be read back (A11-359, A11-361): when every try of the read-back fails the ticket is shown by
 * its key alone and is no problem, so its card reads Done naming the key the writer reported. A tracker that answers it holds no such ticket, or one with no plan, is a problem.
 * @param context the pool
 * @param key the ticket's key
 */
async function madeTicket(context: PoolContext, key: string): Promise<MadeTicket> {
  const { settings } = context;
  const unread: WriterTicket = { key, url: null, inPick: false };
  const read = await readBackLogged(context, key);
  if (read === null) return { ticket: unread, problem: null };
  if (read.found === null) return { ticket: unread, problem: `${key} is not in the tracker` };
  const found = read.found;
  const ticket: WriterTicket = { key, url: found.url, inPick: isInPickScope(settings.pick, found), title: found.title, priority: found.priority, project: found.project ?? undefined };
  if (settings.plan !== null && !hasPlan(found, new RegExp(settings.plan))) return { ticket, problem: `${key} has no plan attached` };
  return { ticket, problem: null };
}

/**
 * The ticket read back by {@link readBack}, or null when every try threw: that is logged, and the ticket's card shows the key alone.
 * @param context the pool
 * @param key the ticket's key
 */
async function readBackLogged(context: PoolContext, key: string): Promise<FoundTicket | null> {
  try {
    return { found: await readBack(context, key) };
  } catch (error) {
    log(`${key}: the writer reported it filed, and it could not be read back from the tracker, so its card shows the key alone: ${messageOf(error).split("\n", 1)[0]}`);
    return null;
  }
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
  return writeGrillAnswers(context, run, { key, fresh, needed, answers });
}

/**
 * The ticket as the tracker holds it now: its value, null when it does not hold it, or the sentence that says why it cannot be read.
 * @param context the pool
 * @param key the ticket's key
 */
async function readFreshTicket(context: PoolContext, key: string): Promise<Ticket | string | null> {
  try {
    return await context.source.read(key);
  } catch (error) {
    return `${key} could not be read from the tracker: ${messageOf(error).split("\n", 1)[0]}`;
  }
}

/**
 * Ends a Grill whose ticket needs no answer: the run ends with no tickets, and nothing is written.
 * @param context the pool
 * @param run the Grill run
 */
function endGrillSettled(context: PoolContext, run: WriterRun): void {
  const { now } = context;
  if (!isWriterAgentRunning(context, run.id)) return;
  closeWriter(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/**
 * Writes the Grill's answers under the ticket's old text, once the answers and the ticket are checked, and ends the run with no tickets.
 * @param context the pool
 * @param run the Grill run
 * @param writing the ticket, what it still needs and the answers written
 * @param writing.key the ticket the Grill started from
 * @param writing.fresh the ticket as the tracker holds it now
 * @param writing.needed the sections the ticket still needs
 * @param writing.answers the Grill's answers, as read
 */
async function writeGrillAnswers(context: PoolContext, run: WriterRun, { key, fresh, needed, answers }: GrillAnswers): Promise<void> {
  const { now, source } = context;
  const missing = needed.filter((section) => !new RegExp(String.raw`^## ${section}\s*$`, "m").test(answers));
  if (missing.length > 0) return endWriter(context, run, `${DECISIONS_FILE} has no ${missing.map((section) => `## ${section}`).join(" or ")} section, which ${key} still needs`);
  if (!isStillGrilledText(context, run.id, fresh.description)) return endWriter(context, run, `${key} changed while it was grilled, so nothing was written: Grill it again`);
  if (source.updateTicketText === undefined) return endWriter(context, run, `this tracker cannot edit ${key}'s text`);
  if (!isWriterAgentRunning(context, run.id)) return;
  await source.updateTicketText(key, { description: settledDescription(fresh.description, answers) });
  closeWriter(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/** Whether `description` is still the text the Grill `id` started from, the board's own entries aside. `context` is the pool: its record is read now, since one may have been written while the ticket was read. */
function isStillGrilledText(context: PoolContext, id: string, description: string): boolean {
  const run = context.store.get().writers?.find((writer) => writer.id === id);
  return run?.startedFrom !== undefined && withoutBoardRecords(description, run.boardRecords) === withoutBoardRecords(run.startedFrom, run.boardRecords);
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
 * Close a new-ticket run's workspace, and forget its run.
 * @param context the pool
 * @param run the run to close
 */
function closeWriter(context: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(context, run);
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, name);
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
 * The tickets a run's record holds, for a run that ends without its outcome read (A11-135): the agent filed them before it ended, so they are shown as
 * made. No tracker call is made on this path, so each is shown by key, without its address, and without a Pick claim (`inPick` is null). A record that
 * cannot be read is named as the problem, since the tickets it made cannot then be shown.
 * @param context the pool
 * @param run the ended writer run
 */
export function filedOf(context: PoolContext, run: WriterRun): FiledOf {
  const keys = readCreatedKeys(writerPlace(context, run).dir);
  if (keys === null) return { tickets: [], problem: `${CREATED_FILE} cannot be read, so the tickets it filed cannot be shown` };
  return { tickets: keys.map((key) => ({ key, url: null, inPick: null })), problem: null };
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
