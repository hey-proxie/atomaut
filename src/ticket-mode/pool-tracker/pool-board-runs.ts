// @ts-check

import { withoutBoardRecords } from "../decisions/board-records.ts";
import { type PublishRun, type WriterRun, type WriterTicket } from "../queue/queue-entries-and-outcomes.ts";
import { notQueued, type AfterWriting, type QueueAfter } from "../queue/queue-after-writing.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { CREATED_FILE, DECISIONS_FILE, parseWriterOutcome, readCreatedKeys } from "../run-filing/writer.ts";
import { fileRunTickets, FILING_FILE } from "../run-filing/file.ts";
import { type WrittenTicket } from "../run-filing/tickets.ts";
import { sectionsNeeded, settledDescription } from "../ticket-source/open-decisions.ts";
import { type Ticket } from "../ticket-source/source.ts";
import { inPickScope } from "../ticket-picking/pick-scope.ts";
import { joined, writerOf } from "../queue-store/queue.ts";
import { forgetRun, log, messageOf, publishPlace, update, writerPlace, writerAgentRunning } from "../pool/pool-state.ts";
import { writerEnded, writerFiled, writerWaiting } from "../queue-store/queue.ts";
import { QUESTION_CHARS } from "../pool-settle/pool-outcome.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { publishDone, publishFailed } from "../queue/queue-transitions.ts";
import { type PoolContext, type PoolDeps } from "../pool/pool-context.ts";
import { hasPlan } from "../board-view/view-types-and-filters.ts";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ASKED_FILE, OUTCOME_FILE, PUBLISHED_FILE, STOP_ACTIVE_FILE, STOP_ACTIVE_MS, WAITING_FILE } from "../worker-files/worker-files.ts";
import { publishRetryable, retryIdOf, retryPublish, retryWriter, writerRetryable } from "../outside-calls/failed-retry.ts";
import { noteFiled } from "../tracker-upkeep/sweep.ts";
import { errorLine } from "../failure-alerts/error-line.ts";

/**
 * The run's outcome, read once its agent is idle (A11-135). The run filed its own tickets, so the outcome names the keys it made: each is checked against
 * the record the hook kept, read back from the tracker, and shown, and the run ends with them. A quick run's `needs-human` ends it failed, with its reason,
 * and keeps the tickets it made. A grill run's `needs-human` is its question, which it waits on (`askPerson`). A run whose request asked for it queues its tickets as it ends (A11-420).
 * @param ctx the pool
 * @param run the run whose agent went idle
 * @param given the run's folder and its other paths, and the outcome the run's agent wrote
 * @param given.place the run's folder and its other paths
 * @param given.text the outcome the run's agent wrote, as read
 */
export async function finishWriter(ctx: PoolContext, run: WriterRun, given: Readonly<{ place: RunPlace; text: string }>): Promise<void> {
  const { place, text } = given;
  const { finishing } = ctx;
  finishing.add(run.id);
  await settleOutcome(ctx, { run, place, text });
}

/**
 * Settle a run whose outcome was read: a failure of the settling ends the run with its message, and the run is no longer finishing once it is settled.
 * @param ctx the pool
 * @param settling the run whose agent went idle, its folder and the outcome it wrote
 * @param settling.run the run whose agent went idle
 * @param settling.place the run's folder and its other paths
 * @param settling.text the outcome the run's agent wrote, as read
 */
async function settleOutcome(ctx: PoolContext, { run, place, text }: Readonly<{ run: WriterRun; place: RunPlace; text: string }>): Promise<void> {
  try {
    await applyOutcome(ctx, { run, place, text });
  } catch (err) {
    endWriter(ctx, run, messageOf(err).split("\n")[0]);
  } finally {
    ctx.finishing.delete(run.id);
  }
}

/**
 * Act on the outcome a run's agent wrote: end it, settle a Grill, wait for the person, file its tickets, or end it with the tickets it made.
 * @param ctx the pool
 * @param applying the run whose agent went idle, its folder and the outcome it wrote
 * @param applying.run the run whose agent went idle
 * @param applying.place the run's folder and its other paths
 * @param applying.text the outcome the run's agent wrote, as read
 */
async function applyOutcome(ctx: PoolContext, { run, place, text }: Readonly<{ run: WriterRun; place: RunPlace; text: string }>): Promise<void> {
  const outcome = parseWriterOutcome(text);
  if (typeof outcome === "string") return endWriter(ctx, run, outcome);
  if (outcome.kind === "decided") return await settleGrill(ctx, { run, place, key: outcome.ticket });
  if (outcome.kind === "needs-human" && run.mode === "grill" && outcome.created.length === 0) return askPerson(ctx, { run, place, reason: outcome.reason });
  if (outcome.kind === "tickets") return await fileAndEnd(ctx, run, { dir: place.dir, tickets: outcome.tickets });
  const made = await ticketsMade(ctx, place, outcome.created);
  const reason = outcome.kind === "needs-human" ? outcome.reason.slice(0, QUESTION_CHARS) : undefined;
  await endWithTickets(ctx, run, { made, reason });
}

/**
 * File the tickets a run wrote (HEY-285), and end the run with them. A Grill of an existing ticket files none. A run stopped while its tickets are filed files no more, and shows those it filed.
 * @param ctx the pool
 * @param run the run that ended on its tickets
 * @param written what the run wrote
 * @param written.dir its folder
 * @param written.tickets its tickets
 */
async function fileAndEnd(ctx: PoolContext, run: WriterRun, { dir, tickets }: Readonly<{ dir: string; tickets: readonly WrittenTicket[] }>): Promise<void> {
  if (run.ticket !== undefined) return endWriter(ctx, run, `it grills ${run.ticket}, and a grill of an existing ticket files none`);
  const filed = await fileRunTickets({ source: ctx.source, dir, tickets, team: run.team ?? null, stopped: () => !writerAgentRunning(ctx, run.id) });
  countFiled(ctx.settings.stateDir, filed.keys);
  if (!writerAgentRunning(ctx, run.id)) return update(ctx, (queue) => writerFiled(queue, run.id, filedOf(ctx, run).tickets));
  const made = await ticketsMade(ctx, { dir }, filed.keys);
  await endWithTickets(ctx, run, { made, reason: filed.problem ?? undefined });
}

/**
 * Each ticket the board filed counts against the tracker's limit at once (HEY-293), not only at the next count. A record that cannot be written is said in the board's log.
 * @param stateDir the board's state directory
 * @param keys the tickets filed
 */
function countFiled(stateDir: string, keys: readonly string[]): void {
  for (const key of keys) {
    const unrecorded = noteFiled(stateDir);
    if (unrecorded !== null) log(`board filing: ${key}: ${unrecorded}`);
  }
}

/**
 * End the run with the tickets it made: failed when it gave a reason or a ticket has a problem. The tickets are queued before the run is closed, so the run's record says how it went. A run stopped while its tickets are read queues none (`queueAfterWriting`).
 * @param ctx the pool
 * @param run the run to close
 * @param ending how it ended
 * @param ending.made the tickets as read back
 * @param ending.reason why the run failed, if it gave a reason
 */
async function endWithTickets(ctx: PoolContext, run: WriterRun, { made, reason }: Readonly<{ made: Made; reason: string | undefined }>): Promise<void> {
  const failure = [reason, ...made.problems].filter((part): part is string => part !== undefined).join("; ");
  const afterWriting = await queueAfterWriting(ctx, { run, tickets: made.tickets, failure });
  if (!writerAgentRunning(ctx, run.id)) return;
  closeWriter(ctx, run);
  update(ctx, (queue) => writerEnded(queue, run.id, { ended: { tickets: made.tickets, failure: failure === "" ? undefined : failure, afterWriting }, now: ctx.now() }));
  retryWriterOnce(ctx, run.id, made.problems.length === 0 ? null : made.problems.join("; "));
}

/**
 * Queue the tickets a run filed, when its request asked for that (A11-420), all or nothing: a run that did not end cleanly, or filed a ticket the board could not read back, queues
 * none, and the record says why. The queue's refusal, or its throw, is recorded the same way, since the tickets are filed whatever happens here: the run still ends done. Undefined
 * for a run whose request did not ask, which keeps its tickets in the backlog, and for one stopped already, whose stop recorded it. `tickets` are in the order the run made them. A
 * stop that arrives while the tracker is read is asked again just before the add, so a stopped run queues none.
 * @param ctx the pool
 * @param ending the run that ended, the tickets it made and why it failed
 * @param ending.run the run that ended
 * @param ending.tickets the tickets it made, in the order it made them
 * @param ending.failure why the run failed, or an empty string when it did not
 */
async function queueAfterWriting(ctx: PoolContext, { run, tickets, failure }: Readonly<{ run: WriterRun; tickets: readonly WriterTicket[]; failure: string }>): Promise<AfterWriting | undefined> {
  const after = run.queueAfter;
  if (after === undefined) return undefined;
  if (failure !== "") return notQueued(`the run ended with a problem (${failure})`);
  const unread = tickets.find(({ url }) => url === null);
  if (unread !== undefined) return notQueued(`${unread.key} could not be read back from the tracker`);
  if (tickets.length === 0) return { queued: 0 };
  return addTickets(ctx, { run, keys: tickets.map(({ key }) => key), after });
}

/**
 * Add the keys of a run's tickets to the queue, when the run is still running and the board can queue them.
 * @param ctx the pool
 * @param adding the run, the ticket keys and the queueing it asks for
 * @param adding.run the run that ended
 * @param adding.keys the keys of its tickets, in the order it made them
 * @param adding.after how the tickets are queued
 */
async function addTickets(ctx: PoolContext, { run, keys, after }: Readonly<{ run: WriterRun; keys: readonly string[]; after: QueueAfter }>): Promise<AfterWriting | undefined> {
  const { queueWritten } = ctx.deps;
  if (queueWritten === undefined) return notQueued("this board cannot queue a request's tickets");
  const stillRunning = (): boolean => writerAgentRunning(ctx, run.id);
  if (!stillRunning()) return undefined;
  return queueKeys(queueWritten, { keys, after, stillRunning });
}

/**
 * The queue's answer to the add of `keys`: how many it queued, or why it did not. A throw is said the same way.
 * @param queueWritten the board's way to queue written tickets
 * @param adding the keys, the queueing and the check that the run is still running
 * @param adding.keys the keys of the tickets to queue
 * @param adding.after how the tickets are queued
 * @param adding.stillRunning asked again by the queue before it adds them
 */
async function queueKeys(queueWritten: NonNullable<PoolDeps["queueWritten"]>, { keys, after, stillRunning }: Readonly<{ keys: readonly string[]; after: QueueAfter; stillRunning: () => boolean }>): Promise<AfterWriting> {
  try {
    const result = await queueWritten(keys, after, stillRunning);
    return "refused" in result ? notQueued(result.refused) : { queued: result.queued };
  } catch (err) {
    return notQueued(`could not add them to the queue: ${messageOf(err).split("\n")[0]}`);
  }
}

/** The tickets a run made, as read back, and what is wrong with them. */
type Made = Readonly<{ tickets: WriterTicket[]; problems: string[] }>;

/**
 * The tickets a new-ticket run made, as the board shows them (A11-135). The run's record names each ticket the hook saw it create, and each is read back
 * from the tracker for its address, title, priority and project. When `tickets.plan` is set, each must have a plan attached. A key the outcome names that the record does not hold is
 * a problem, and is not shown: the run named a ticket it did not create. A record that cannot be read shows nothing and is the problem.
 * @param ctx the pool
 * @param place the run's folder
 * @param named the ticket keys the run's outcome names
 */
async function ticketsMade(ctx: PoolContext, place: Pick<RunPlace, "dir">, named: readonly string[]): Promise<Made> {
  const recorded = readCreatedKeys(place.dir);
  if (recorded === null) return { tickets: [], problems: [`${CREATED_FILE} cannot be read, so the tickets it made cannot be checked`] };
  const unrecorded = named.filter((key) => !recorded.includes(key)).map((key) => `it names ${key}, a ticket it did not create`);
  const checked = await Promise.all([...new Set(recorded)].map((key) => madeTicket(ctx, key)));
  return { tickets: checked.map(({ ticket }) => ticket), problems: [...unrecorded, ...checked.flatMap(({ problem }) => (problem === null ? [] : [problem]))] };
}

/** How long the read-back waits before each new try when the tracker cannot be read (A11-361): four reads in all, the last 20 seconds after the first. */
export const READ_BACK_BACKOFF_MS: readonly number[] = [1_000, 4_000, 15_000];

/**
 * One ticket the run made, read back from the tracker, and the problem with it, if it has one. A ticket the run filed is filed whether or not it can be read back (A11-359, A11-361): when every try of the read-back fails the ticket is shown by
 * its key alone and is no problem, so its card reads Done naming the key the writer reported. A tracker that answers it holds no such ticket, or one with no plan, is a problem.
 * @param ctx the pool
 * @param key the ticket's key
 */
async function madeTicket(ctx: PoolContext, key: string): Promise<Readonly<{ ticket: WriterTicket; problem: string | null }>> {
  const { settings } = ctx;
  const unread: WriterTicket = { key, url: null, inPick: false };
  const read = await readBackLogged(ctx, key);
  if (read === null) return { ticket: unread, problem: null };
  if (read.found === null) return { ticket: unread, problem: `${key} is not in the tracker` };
  const found = read.found;
  const ticket: WriterTicket = { key, url: found.url, inPick: inPickScope(settings.pick, found), title: found.title, priority: found.priority, project: found.project };
  if (settings.plan !== null && !hasPlan(found, new RegExp(settings.plan))) return { ticket, problem: `${key} has no plan attached` };
  return { ticket, problem: null };
}

/**
 * The ticket read back by {@link readBack}, or null when every try threw: that is logged, and the ticket's card shows the key alone.
 * @param ctx the pool
 * @param key the ticket's key
 */
async function readBackLogged(ctx: PoolContext, key: string): Promise<Readonly<{ found: Ticket | null }> | null> {
  try {
    return { found: await readBack(ctx, key) };
  } catch (err) {
    log(`${key}: the writer reported it filed, and it could not be read back from the tracker, so its card shows the key alone: ${messageOf(err).split("\n")[0]}`);
    return null;
  }
}

/**
 * The ticket `key` read from the tracker, tried again after each of {@link READ_BACK_BACKOFF_MS} when the read throws (a fetch that failed says nothing about the ticket). Null when the tracker does not hold it. THROWS the last
 * error when every try failed.
 * @param given the pool's source and its wait
 * @param given.source the tracker the ticket is read from
 * @param given.wait a function that waits the given number of milliseconds
 * @param key the ticket's key
 */
async function readBack({ source, wait }: PoolContext, key: string): Promise<Ticket | null> {
  for (const delay of READ_BACK_BACKOFF_MS) {
    try {
      return await source.read(key);
    } catch {
      await wait(delay);
    }
  }
  return source.read(key);
}

/**
 * A Grill run's answers, written into the ticket it grilled (A11-134). The ticket is read again, and its description must still be the one the Grill started
 * from: otherwise nothing is written and the run fails with that reason. The answers go under the old text, with the marker of each section they answer, so the
 * ticket can then be queued. The run files no ticket, so it ends with none. Settled already, by an edit made while the Grill ran: nothing is left to write, and the run ends with none.
 * @param ctx the pool
 * @param grill the Grill run, its folder and the ticket it started from
 * @param grill.run the Grill run
 * @param grill.place the run's folder and its other paths
 * @param grill.key the ticket the Grill started from
 */
async function settleGrill(ctx: PoolContext, { run, place, key }: Readonly<{ run: WriterRun; place: RunPlace; key: string }>): Promise<void> {
  if (run.ticket !== key) return endWriter(ctx, run, `the outcome names ${key}, which is not the ticket this run grills (${run.ticket ?? "none"})`);
  const answersPath = join(place.dir, DECISIONS_FILE);
  const answers = existsSync(answersPath) ? readFileSync(answersPath, "utf8") : "";
  const fresh = await readFreshTicket(ctx, key);
  if (typeof fresh === "string") return endWriter(ctx, run, fresh);
  if (fresh === null) return endWriter(ctx, run, `${key} is not in the tracker`);
  const needed = sectionsNeeded(fresh);
  if (needed.length === 0) return endGrillSettled(ctx, run);
  return writeGrillAnswers(ctx, run, { key, fresh, needed, answers });
}

/**
 * The ticket as the tracker holds it now: its value, null when it does not hold it, or the sentence that says why it cannot be read.
 * @param ctx the pool
 * @param key the ticket's key
 */
async function readFreshTicket(ctx: PoolContext, key: string): Promise<Ticket | string | null> {
  try {
    return await ctx.source.read(key);
  } catch (err) {
    return `${key} could not be read from the tracker: ${messageOf(err).split("\n")[0]}`;
  }
}

/**
 * Ends a Grill whose ticket needs no answer: the run ends with no tickets, and nothing is written.
 * @param ctx the pool
 * @param run the Grill run
 */
function endGrillSettled(ctx: PoolContext, run: WriterRun): void {
  const { now } = ctx;
  if (!writerAgentRunning(ctx, run.id)) return;
  closeWriter(ctx, run);
  update(ctx, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/**
 * Writes the Grill's answers under the ticket's old text, once the answers and the ticket are checked, and ends the run with no tickets.
 * @param ctx the pool
 * @param run the Grill run
 * @param writing the ticket, what it still needs and the answers written
 * @param writing.key the ticket the Grill started from
 * @param writing.fresh the ticket as the tracker holds it now
 * @param writing.needed the sections the ticket still needs
 * @param writing.answers the Grill's answers, as read
 */
async function writeGrillAnswers(ctx: PoolContext, run: WriterRun, { key, fresh, needed, answers }: Readonly<{ key: string; fresh: Ticket; needed: readonly string[]; answers: string }>): Promise<void> {
  const { now, source } = ctx;
  const missing = needed.filter((section) => !new RegExp(`^## ${section}\\s*$`, "m").test(answers));
  if (missing.length > 0) return endWriter(ctx, run, `${DECISIONS_FILE} has no ${missing.map((section) => `## ${section}`).join(" or ")} section, which ${key} still needs`);
  if (!isStillGrilledText(ctx, run.id, fresh.description)) return endWriter(ctx, run, `${key} changed while it was grilled, so nothing was written: Grill it again`);
  if (source.updateTicketText === undefined) return endWriter(ctx, run, `this tracker cannot edit ${key}'s text`);
  if (!writerAgentRunning(ctx, run.id)) return;
  await source.updateTicketText(key, { description: settledDescription(fresh.description, answers) });
  closeWriter(ctx, run);
  update(ctx, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/** Whether `description` is still the text the Grill `id` started from, the board's own entries aside. `ctx` is the pool: its record is read now, since one may have been written while the ticket was read. */
function isStillGrilledText(ctx: PoolContext, id: string, description: string): boolean {
  const run = ctx.store.get().writers?.find((writer) => writer.id === id);
  return run?.startedFrom !== undefined && withoutBoardRecords(description, run.boardRecords) === withoutBoardRecords(run.startedFrom, run.boardRecords);
}

/**
 * A grill run's `needs-human` is its question, not a failure (A11-129): the run waits for the person to answer in its terminal, with the reason as the
 * question. The question is written beside the outcome and the outcome moved aside, so the answer is not met by the same outcome read again. The move
 * waits while a stop hook reads the outcome (A11-152), and the next pass asks again.
 * @param ctx the pool
 * @param asked the grill run that asked, its folder and its `needs-human` reason
 * @param asked.run the grill run that asked
 * @param asked.place the run's folder and its other paths
 * @param asked.reason the run's `needs-human` reason, which is the question
 */
function askPerson(ctx: PoolContext, { run, place, reason }: Readonly<{ run: WriterRun; place: RunPlace; reason: string }>): void {
  const { now } = ctx;
  if (!writerAgentRunning(ctx, run.id)) return;
  if (stopHookRunning(place.dir, now())) return;
  const question = reason.slice(0, QUESTION_CHARS);
  writeFileSync(join(place.dir, WAITING_FILE), `${JSON.stringify({ question, at: now() })}\n`);
  renameSync(join(place.dir, OUTCOME_FILE), join(place.dir, ASKED_FILE));
  update(ctx, (queue) => writerWaiting(queue, run.id, { question, now: now() }));
}

/**
 * Whether a stop hook is reading the outcome beside `dir` now: its `stop-active` mark holds the time the stop began. A mark older than
 * {@link STOP_ACTIVE_MS} is a hook that crashed before it removed it, and the board does not wait for it (A11-152). A mark that is there but cannot be
 * read, or holds no time, is not known to be old, so it holds the move as a fresh one does; no mark at all is no hook.
 * @param dir the run's folder, where the mark is
 * @param now the time now, in milliseconds
 */
function stopHookRunning(dir: string, now: number): boolean {
  const began = stopMarkTime(dir);
  if (began === undefined) return false;
  return !Number.isFinite(began) || now - began < STOP_ACTIVE_MS;
}

/**
 * The time the stop mark beside `dir` holds: NaN when the mark is there but cannot be read or holds no time, undefined when there is no mark.
 * @param dir the run's folder, where the mark is
 */
function stopMarkTime(dir: string): number | undefined {
  try {
    return Number.parseFloat(readFileSync(join(dir, STOP_ACTIVE_FILE), "utf8"));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? undefined : Number.NaN;
  }
}

/**
 * Close a new-ticket run's workspace, and forget its run.
 * @param ctx the pool
 * @param run the run to close
 */
function closeWriter(ctx: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(ctx, run);
  if (run.workspace) closeWorkspaceLater(ctx, run.workspace);
  forgetRun(ctx, name);
}

/**
 * Close a new-ticket run's workspace and record why it failed. The tickets it filed before it failed stay, and are shown, unqueued (A11-420).
 * @param ctx the pool
 * @param run the run that failed
 * @param failure why it failed, in words
 */
export function endWriter(ctx: PoolContext, run: WriterRun, failure: string): void {
  const { now } = ctx;
  if (!writerAgentRunning(ctx, run.id)) return;
  const filed = filedOf(ctx, run);
  closeWriter(ctx, run);
  const afterWriting = run.queueAfter === undefined ? undefined : notQueued(`the run failed (${failure})`);
  update(ctx, (queue) => writerEnded(queue, run.id, { ended: { tickets: filed.tickets, failure: joined(failure, filed.problem), afterWriting }, now: now() }));
  retryWriterOnce(ctx, run.id, filed.problem);
}

/**
 * Queue the finished writer run `id` of the pool `ctx` again once, as `<id>-retry`, when it failed and {@link writerRetryable} holds (A11-494): the board's one automatic retry, whatever the cause. `filedProblem` is why
 * the record of the tickets it made could not be read, or null. The failed run keeps its record, and the log says why it failed, or why the retry was refused.
 * A run the board began filing for is never queued again (HEY-285): it records an id before each create, so the ticket may be at the tracker, whatever the record of keys holds and however the run ended.
 */
export function retryWriterOnce(ctx: PoolContext, id: string, filedProblem: string | null): void {
  const run = writerOf(ctx.store.get(), id);
  if (run === undefined) return;
  const refusal = notTriedAgain(ctx, run, filedProblem);
  const words = refusal === null ? queueAgain(ctx, run) : `new-ticket run ${id} failed (${run.failure})${refusal}`;
  if (run.failure !== undefined) log(errorLine(words, { code: "new-ticket-run-failed", run: id }));
}

/** Why the ended writer `run` of the pool `ctx` is not queued again, as its log line ends, or null when it is. `filedProblem` is why the record of its tickets could not be read, or null. */
function notTriedAgain(ctx: PoolContext, run: WriterRun, filedProblem: string | null): string | null {
  if (filedProblem !== null || !writerRetryable(run)) return ": not queued again";
  return existsSync(join(writerPlace(ctx, run).dir, FILING_FILE)) ? " after the board began filing its tickets: not queued again" : null;
}

/** Queue the failed writer `run` of the pool `ctx` again, and say what came of it. */
function queueAgain(ctx: PoolContext, run: WriterRun): string {
  let refused: string | undefined;
  update(ctx, (queue) => {
    const retried = retryWriter(queue, run.id, ctx.now());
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
 * @param ctx the pool
 * @param run the ended writer run
 */
export function filedOf(ctx: PoolContext, run: WriterRun): Readonly<{ tickets: WriterTicket[]; problem: string | null }> {
  const keys = readCreatedKeys(writerPlace(ctx, run).dir);
  if (keys === null) return { tickets: [], problem: `${CREATED_FILE} cannot be read, so the tickets it filed cannot be shown` };
  return { tickets: keys.map((key) => ({ key, url: null, inPick: null })), problem: null };
}

/**
 * Close the publish run's workspace and record how it ended: each of its runs Published, or why it failed.
 * @param ctx the pool
 * @param publish the publish run that ended
 * @param result its links when it published, or its failure
 */
export function endPublish(ctx: PoolContext, publish: PublishRun, result: Readonly<{ links: readonly string[] } | { failure: string }>): void {
  const { now } = ctx;
  const { name } = publishPlace(ctx, publish);
  if (publish.workspace) closeWorkspaceLater(ctx, publish.workspace);
  forgetRun(ctx, name);
  if ("links" in result) update(ctx, (queue) => publishDone(queue, result.links, now()));
  else recordPublishFailure(ctx, result.failure);
  retryPublishOnce(ctx);
}

/** Record that the publish run of the pool `ctx` failed for `failure`, and say it in the board's log: every way it fails comes through here, so each is said and counted. */
export function recordPublishFailure(ctx: PoolContext, failure: string): void {
  update(ctx, (queue) => publishFailed(queue, failure, ctx.now()));
  const run = ctx.store.get().publish?.id;
  log(errorLine(`the publish run failed (${failure})`, { code: "publish-run-failed", run }));
}

/**
 * Start the failed publish run of the pool `ctx` again once, when {@link publishRetryable} holds (A11-494): it was never seen working and wrote no links file, so it posted nothing. The run records why it failed, and the
 * log says it.
 */
export function retryPublishOnce(ctx: PoolContext): void {
  const { publish } = ctx.store.get();
  if (publish === undefined || !publishRetryable(publish) || existsSync(join(publishPlace(ctx, publish).dir, PUBLISHED_FILE))) return;
  update(ctx, (queue) => retryPublish(queue, ctx.now()));
  log("the publish run is started again once");
}
