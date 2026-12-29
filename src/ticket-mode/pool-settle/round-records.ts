// @ts-check

/** The record of a run's round end: its outcome log entries, the tokens it spent, and the report of a transcript that could not be read. */
import { appendOutcomeSaying } from "../outcomes/append-record.ts";
import { roundEndsOf } from "../outcomes/round-end.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import { readTurns, skippedWarning } from "../outcomes/round-tokens.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { findTranscript } from "../pool/pool-transcripts.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "../queue/run-log.ts";
import type { RecordedEnd, RecordedRound, RoundEndsOptions, UnreadReport } from "./round-records.types.ts";

/**
 * Record the round of the running `entry`, whose agent the board is replacing with a fresh one (A11-490), as any round's end is recorded: its turns go in the outcome log, and the run carries the round, so the fresh
 * agent's round counts only its own turns. `context` is the pool's. Called before the run is queued again, while herdr's session of its workspace is still known.
 * @param context the pool the run is on
 * @param entry the running run whose agent is replaced
 */
export function recordReplacedRound(context: PoolContext, entry: Entry): void {
  const key = entry.ticket.key;
  const ends = roundEndsAt(context, entry, { members: [entry], outcomeOf: () => "replaced" });
  update(context, (queue) => replace(reportedUnread(queue, { ends, key, at: context.now() }), key, (each) => ({ ...each, ...recordedRound(ends, key) })));
  appendOutcomes(context, ends);
}

/**
 * What the end of this round records for each ticket of the run (A11-430): its transcript is read once, by the session herdr reported for its workspace. A run that never had an agent has no round to
 * record, and none is.
 * The run's tokens are split across every ticket it planned or asked about, so the shares add up to what it spent.
 * @param context the pool the run is on
 * @param entry the run that ended
 * @param options the tickets the run holds, how it ended and its pull requests
 * @param options.members the tickets the run holds
 * @param options.outcomeOf how the run ended, by ticket key
 * @param options.pulls the URLs of the pull requests the run ends with
 */
export function roundEndsAt(context: PoolContext, entry: Entry, options: RoundEndsOptions): Map<string, RoundEnd> {
  const { members, outcomeOf, pulls = [] } = options;
  if (entry.workspace === undefined) return new Map();
  const id = context.claudeSessions.get(entry.workspace);
  const read = id === undefined ? { unreadable: `herdr reported no Claude session for its workspace ${entry.workspace}` } : readTurns(findTranscript(context.transcripts, id));
  return roundEndsOf({ members, watched: entry, read, outcomeOf, pulls, ...(id !== undefined && { session: id }), now: context.now() });
}

/**
 * The run of `key` with this round added, for the queue: its tokens and its outcome record so far (A11-430). Nothing when the round recorded nothing. PURE.
 * @param ends the round ends, by ticket key
 * @param key the ticket's key
 */
export const recordedRound = (ends: ReadonlyMap<string, RoundEnd>, key: string): RecordedRound => {
  const roundEnd = ends.get(key);
  return roundEnd === undefined ? {} : { outcomeRun: roundEnd.outcomeRun, ...(roundEnd.tokens !== undefined && { tokens: roundEnd.tokens }) };
};

/**
 * `queue` with the board's report on `key`'s run when its round's transcript could not be read, so no outcome record was written (A11-430). PURE.
 * @param queue the queue the change is made on
 * @param options the round ends, the ticket and the time of the report
 * @param options.ends the round ends, by ticket key
 * @param options.key the ticket's key
 * @param options.at when the report is made, in milliseconds
 */
export function reportedUnread(queue: Queue, options: UnreadReport): Queue {
  const { ends, key, at } = options;
  const roundEnd = ends.get(key);
  return roundEnd !== undefined && "unread" in roundEnd ? logEvent(queue, key, { at, body: { kind: "outcome-unread", reason: shortReason(roundEnd.unread) ?? roundEnd.unread } }) : queue;
}

/**
 * Append each record the round's end made to the outcome log, and say on the board's log each round that made none, because its transcript could not be read. A log that cannot be written is said
 * there too: the run's end, which the queue already holds, is not undone for it.
 * @param context the pool the run is on
 * @param ends the round ends, by ticket key
 */
export function appendOutcomes(context: PoolContext, ends: ReadonlyMap<string, RoundEnd>): void {
  for (const [key, roundEnd] of ends) {
    if ("unread" in roundEnd) log(`${key}: no outcome record was written for this round, because its tokens could not be read: ${roundEnd.unread}`);
    else appendRound(context, key, roundEnd);
  }
}

/** Appends the `record` of `key`'s round to the log of `context`, warning first of the lines in `cut`, those its transcript had to be read without. */
function appendRound(context: PoolContext, key: string, { record, cut }: RecordedEnd): void {
  const warning = skippedWarning(key, cut);
  if (warning !== null) log(warning);
  appendOutcomeSaying(context.settings.stateDir, record);
}
