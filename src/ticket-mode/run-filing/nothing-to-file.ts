// @ts-check
/**
 * How a new-ticket request ends when its writer found nothing to file (HEY-555): finished with no failure, so it is neither retried nor listed in Needs you, with the reason on its record, in the log of the ticket whose run
 * asked and in one comment on that ticket, and recorded on the After-merge checks that wait on it.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { endNeedWithNothingToFile } from "../after-merge/capability.ts";
import type { ChecksFile } from "../after-merge/checks.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../after-merge/store.ts";
import { endWorkWithNothingToFile } from "../after-merge/work.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { postOnTicket } from "../missing-tickets/post.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isWriterAgentRunning, log, update } from "../pool/pool-state.ts";
import type { Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { writerEnded } from "../queue-store/queue.ts";
import { OUTCOME_FILE } from "../ticket-source/outcome.ts";
import type { Ended, NothingEnding, NothingToFile, Telling } from "./nothing-to-file.types.ts";
import { parseWriterOutcome } from "./writer.ts";

/**
 * What the run whose folder is `directory` found, when its outcome says there is nothing to file, or null: how a run cleared off the board before the dependency sweep read it is still told from one that is lost.
 * @param directory the run's folder
 */
export async function nothingFoundIn(directory: string): Promise<NothingToFile | null> {
  const read = await attemptAsync(async () => parseWriterOutcome(await readFile(join(directory, OUTCOME_FILE), "utf8")));
  return read.ok && typeof read.value !== "string" && read.value.kind === "nothing-to-file" ? { reason: read.value.reason, tickets: read.value.tickets } : null;
}

/** The `agent` of a request a ticket's run made is that ticket's key; `mcp` and `board` are not keys. */
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/**
 * End `run` as one that filed nothing, and tell whoever asked for it. A run stopped while its named tickets are read is left as the stop left it.
 * @param context the pool
 * @param ending the run, what it found and how its workspace is closed
 * @param ending.run the run that found nothing to file
 * @param ending.found why, and the existing tickets it named
 * @param ending.close closes the run's workspace
 */
export async function endNothingToFile(context: PoolContext, { run, found: said, close }: NothingEnding): Promise<void> {
  const found = { reason: said.reason, tickets: await heldTickets(context, run, said.tickets) };
  if (!isWriterAgentRunning(context, run.id)) return;
  close(context, run);
  const askers = askersOf(context, run);
  update(context, (queue) => endedQueue(queue, { run, found }, { askers, now: context.now() }));
  log(levelLine(`new-ticket run ${run.id} filed nothing: ${found.reason.split("\n", 1)[0]}`, "info"));
  noteOnChecks(context, { run, found });
  for (const key of askers) await commentOnAsker(context, key, { run, found });
}

/**
 * The keys of `named` the tracker does not say it lacks: a key it does not hold is left out and said, and one it cannot be asked about is kept.
 * @param context the pool
 * @param run the run that named them
 * @param named the ticket keys the run named
 */
async function heldTickets(context: PoolContext, run: WriterRun, named: readonly string[]): Promise<readonly string[]> {
  const held = await Promise.all(named.map(async (key) => ((await isLacking(context, key)) ? null : key)));
  const lacking = named.filter((key) => !held.includes(key));
  if (lacking.length > 0) log(`new-ticket run ${run.id} names ${lacking.join(", ")}, which the tracker does not hold, so it is left out`);
  return held.filter((key) => key !== null);
}

async function isLacking(context: PoolContext, key: string): Promise<boolean> {
  const read = await attemptAsync(() => context.source.read(key));
  return read.ok && read.value === null;
}

/**
 * The tickets whose runs asked for `run`: the ticket its `agent` names, or, for a request the board made, the tickets of the After-merge checks that hold its id or the id it retries. A person's request and `mcp`'s have none.
 * A checks file that cannot be read is said, and tells nobody.
 * @param context the pool
 * @param run the request's run
 */
function askersOf(context: PoolContext, run: WriterRun): readonly string[] {
  const { agent } = run;
  if (agent === undefined || agent !== "board") return agent !== undefined && TICKET_KEY.test(agent) ? [agent] : [];
  const read = attempt(() => loadChecks(afterMergeChecksPath(context.settings.stateDir)));
  if (read.ok) return checkTicketsOf(read.value, run);
  log(`the tickets that asked for ${run.id} could not be read from the After-merge checks: ${messageOf(read.error)}`);
  return [];
}

function checkTicketsOf(file: ChecksFile, run: WriterRun): readonly string[] {
  const ids = new Set([run.id, run.retryOf?.id ?? run.id]);
  const asked = Object.values(file.checks).filter((check) => [check.work?.request, check.needs?.request, check.followUp].some((request) => request !== undefined && ids.has(request)));
  return [...new Set(asked.map(({ key }) => key))];
}

/**
 * The queue with a run finished with no failure and marked, and its end in the log of each asking ticket, all in one write.
 * @param queue the queue the run is on
 * @param ended the run and what it found
 * @param ended.run the run that ended
 * @param ended.found what it found
 * @param told who is told, and when
 * @param told.askers the tickets whose runs asked
 * @param told.now the time
 */
function endedQueue(queue: Queue, { run, found }: Ended, { askers, now }: Telling): Queue {
  const finished = writerEnded(queue, run.id, { ended: { tickets: [], ...(run.queueAfter !== undefined && { afterWriting: { queued: 0 } }) }, now });
  let next: Queue = { ...finished, writers: (finished.writers ?? []).map((writer) => (writer.id === run.id ? { ...writer, nothingToFile: found } : writer)) };
  for (const key of askers) next = logEvent(next, key, { at: now, body: { kind: "request-ended", request: run.id, reason: found.reason, tickets: found.tickets } });
  return next;
}

/**
 * Record the end on the After-merge checks that wait on the request, as it ends: a finished run can be dismissed before the next sweep reads it. One that cannot be written is logged.
 * @param context the pool
 * @param ended the run and what it found
 * @param ended.run the run that ended
 * @param ended.found what it found
 */
function noteOnChecks(context: PoolContext, { run, found }: Ended): void {
  const ended = new Map([run.id, run.retryOf?.id ?? run.id].map((id) => [id, found]));
  const noted = attempt(() => changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => endNeedWithNothingToFile(endWorkWithNothingToFile(file, ended), ended)));
  if (!noted.ok) log(`the end of ${run.id} could not be recorded on the After-merge checks: ${messageOf(noted.error)}`);
}

/**
 * The one comment on the ticket whose run asked. One that cannot be posted is logged and not tried again: the run log has the reason, and a second try could post it twice.
 * @param context the pool
 * @param key the asking ticket's key
 * @param ended the run and what it found
 */
async function commentOnAsker(context: PoolContext, key: string, ended: Ended): Promise<void> {
  const { source } = context;
  if (!hasFeatures(source, "comment")) return log(`${key}: this tracker cannot post a comment, so only the run log says that ${ended.run.id} found nothing to file`);
  const posted = await attemptAsync(() => postOnTicket(boardGuard(context.settings.stateDir, context.now), key, () => source.comment(key, commentOf(ended))));
  if (!posted.ok) log(`${key}: the comment that ${ended.run.id} found nothing to file could not be posted: ${messageOf(posted.error)}`);
}

/**
 * The comment's text. PURE.
 * @param ended the run and what it found
 * @param ended.run the run that ended
 * @param ended.found what it found
 */
function commentOf({ run, found }: Ended): string {
  return ["The ticket this run asked for was not filed: there is nothing to file.", "", found.reason, ...existingLine(found), "", `The request: ${run.request.split("\n", 1)[0]}`].join("\n");
}

const existingLine = ({ tickets }: NothingToFile): string[] => (tickets.length === 0 ? [] : ["", `Existing: ${tickets.join(", ")}`]);
