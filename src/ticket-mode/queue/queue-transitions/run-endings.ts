/**
 * The ends of a run: it finishes with its outcome and its workspace gone, or it is parked with its workspace and pane kept for a person to answer its agent.
 */
import { withoutKeys } from "../../../lib/without-keys.ts";
import { logEvent, logHas, shortReason } from "../run-log.ts";
import { find, replace, type Entry, type Outcome, type Queue } from "../queue-entries-and-outcomes.ts";

/**
 * The terminal a run's agent was in, once the run has ended and its workspace and pane are cleared: a link to it then says the run ended, rather than
 * spinning. Empty when the run held no terminal.
 * @param given the run's workspace and pane
 * @param given.workspace the workspace the run's agent was in, when it was in one
 * @param given.pane the pane the run's agent was in, when it was in one
 */
export const lastTerminalOf = ({ workspace, pane }: Readonly<{ workspace?: string; pane?: string }>): Readonly<{ lastTerminal?: { workspace: string; pane: string } }> =>
  workspace === undefined || pane === undefined ? {} : { lastTerminal: { workspace, pane } };

/** What the pool learned of a run as it ended: the tokens it spent, the Claude session it ran in, and its outcome record with this round added. */
export type RunRecord = Readonly<{ tokens?: Entry["tokens"]; session?: string; outcomeRun?: Entry["outcomeRun"] }>;

/**
 * The run has ended and its workspace is gone.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given how the run ended, when it ended, and what the pool learned of it
 * @param given.outcome how the run ended
 * @param given.now the time it ended
 * @param given.record what the pool learned of the run as it ended
 */
export function finish(queue: Queue, key: string, given: Readonly<{ outcome: Outcome; now: number; record?: RunRecord }>): Queue {
  const { outcome, now, record = {} } = given;
  const finished = replace(queue, key, (entry) => ({ ...ended({ entry, outcome, now, record }), ...lastTerminalOf(entry), workspace: undefined, pane: undefined }));
  return loggedEnd({ before: queue, finished, key, outcome, now });
}

/**
 * A run that ended. Its session is the one it ran in. Where the pool did not learn it, a review run keeps the session it resumed, and any
 * other run has none, so an earlier worker's session is never taken for this one's.
 * @param given the run that ended, with what the pool learned of it
 * @param given.entry the run that ended
 * @param given.outcome how the run ended
 * @param given.now the time it ended
 * @param given.record what the pool learned of the run as it ended
 * @param given.record.tokens the tokens the run spent
 * @param given.record.session the Claude session the run ran in, where the pool learned it
 * @param given.record.outcomeRun the run's outcome record, with this round added
 */
function ended(given: Readonly<{ entry: Entry; outcome: Outcome; now: number; record: RunRecord }>): Entry {
  const { entry, outcome, now, record } = given;
  const { tokens, session, outcomeRun } = record;
  const ranIn = ranInOf(entry, session);
  const rest = endedRestOf(entry, outcome);
  const partial = partialOf(outcome, entry);
  const resets = outcome.kind === "draft-pr" || outcome.kind === "ready-pr" || outcome.kind === "done";
  const fresh = withoutKeys(rest, "declared", "partialOverruled");
  return { ...(resets ? fresh : rest), phase: "finished", outcome, finishedAt: now, waiting: false, ...(tokens ? { tokens } : {}), ...(outcomeRun ? { outcomeRun } : {}), ...(ranIn ? { session: ranIn } : {}),
    ...(partial !== undefined ? { partial } : {}) };
}

/**
 * The session a run that ended ran in: the one the pool learned of it. Where the pool did not learn it, a review run keeps the session it resumed, and any
 * other run has none, so an earlier worker's session is never taken for this one's.
 * @param entry the run that ended
 * @param session the session the pool learned of it, where it learned one
 */
function ranInOf(entry: Entry, session: string | undefined): string | undefined {
  return session ?? (entry.review || entry.talk ? entry.session : undefined);
}

/**
 * The entry as its end leaves it, before the fields its outcome decides:
 *
 * A working note is a running run's: the outcome it ended on replaces it. A pull request outcome says whether the run is partial, a `done` says nothing
 * remains to build and drops the declaration, and any other keeps what the run had: a review round's `reviewed` says nothing of it.
 * The heads of its pull requests belong to the outcome it replaces: the end of this run records its own.
 * The idle clock and the board's resume prompt are a running run's too.
 * So is a hold on the spent allowance: a run that ended is not waiting on it.
 *
 * A talk session that ends on a pull request outcome is that run again, not a review round: the list it borrowed to keep them linked goes.
 * A stand-off round that ends on anything but `reviewed` (a stop that names an item of the list, a crash) has ended its route: the stand-off is done, so a later conflict or check round of the run is no stand-off round.
 * @param entry the run that ended
 * @param outcome how the run ended
 */
function endedRestOf(entry: Entry, outcome: Outcome) {
  const kept = withoutKeys(entry, "session", "working", "declined", "prompt", "partial", "talk", "talkFrom", "outcomeHeads", "outcomeBlocks", "pullHeads", "sessionNote", "handedBack", "stoppedForUpdate", "idleSince", "idleBackground", "resume", "allowance", "loginHeld", "declarationUnread");
  const borrowed = entry.talk && entry.talkFrom?.review === undefined && (outcome.kind === "draft-pr" || outcome.kind === "ready-pr");
  const unborrowed = withoutKeys(kept, "review");
  const roundEnded = outcome.kind !== "reviewed" && (kept.standoff?.stage === "planner" || kept.standoff?.stage === "worker");
  const settled = roundEnded && kept.standoff !== undefined ? { ...kept, standoff: { ...kept.standoff, stage: "done" as const } } : kept;
  return borrowed ? { ...unborrowed, ...(settled.standoff === undefined ? {} : { standoff: settled.standoff }) } : settled;
}

/**
 * What the merged pull requests declared goes with the `partial` it decided: a pull request outcome or a `done` sets `partial` afresh, and any other keeps both.
 * @param outcome how the run ended
 * @param entry the run that ended
 */
function partialOf(outcome: Outcome, entry: Entry) {
  return outcome.kind === "draft-pr" || outcome.kind === "ready-pr" ? outcome.partial : outcome.kind === "done" ? undefined : entry.partial;
}

/**
 * The events of a run that ended on `outcome`, after the queue `finished` is made from `before`: each pull request the outcome names that the log has not seen opened, that it finished, and that it needs a person when it asked one.
 * A run already finished on this very outcome logs nothing, so a run parked and then finished on the same word is one ending. PURE.
 * @param given the queues before and after the run ended, and the run and how it ended
 * @param given.before the queue before the run ended
 * @param given.finished the queue with the run finished
 * @param given.key the ticket of the run
 * @param given.outcome how the run ended
 * @param given.now the time it ended
 */
function loggedEnd(given: Readonly<{ before: Queue; finished: Queue; key: string; outcome: Outcome; now: number }>): Queue {
  const { before, finished, key, outcome, now } = given;
  const was = find(before, key);
  const nothingToLog = was === undefined || (was.phase === "finished" && JSON.stringify(was.outcome) === JSON.stringify(outcome));
  if (nothingToLog) return finished;
  const opened = ("prs" in outcome ? outcome.prs : []).filter(({ url }) => !logHas(finished, key, (event) => event.kind === "pr-opened" && event.url === url));
  const withPulls = opened.reduce<Queue>((next, { url }) => logEvent(next, key, { at: now, body: { kind: "pr-opened", url } }), finished);
  const reason = "reason" in outcome ? shortReason(outcome.reason) : null;
  const ended = logEvent(withPulls, key, { at: now, body: { kind: "finished", outcome: outcome.kind, ...(reason === null ? {} : { reason }) } });
  return outcome.kind === "needs-human" ? logEvent(ended, key, { at: now, body: { kind: "needs-you", reason: reason ?? outcome.kind } }) : ended;
}

/**
 * The run has ended and keeps its workspace and pane, where a person can answer its agent. A talk session stays one while it waits there for the person, so the board
 * says Talking and not that the run needs them, and the run it replaced stays with it, so a session that ends again is judged as before: the mark goes when the run
 * ends for good, or its workspace is closed ({@link unpark}).
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given how the run ended, when it ended, and what the pool learned of it
 * @param given.outcome how the run ended
 * @param given.now the time it ended
 * @param given.record what the pool learned of the run as it ended
 */
export function park(queue: Queue, key: string, given: Readonly<{ outcome: Outcome; now: number; record?: RunRecord }>): Queue {
  const { outcome, now, record = {} } = given;
  const parked = replace(queue, key, (entry) => ({ ...ended({ entry, outcome, now, record }), ...(entry.talk === true ? { talk: true, ...(entry.talkFrom ? { talkFrom: entry.talkFrom } : {}) } : {}) }));
  return loggedEnd({ before: queue, finished: parked, key, outcome, now });
}
