import { openPulls, pullsOf, type CheckHead, type StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { earlierPullsOf } from "../board-view/plan-steps.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { overlapWait } from "../board-view/overlap-hold.ts";
import { reservedBy } from "../board-view/overlap-reserve.ts";
import { isParked, isPublishing, isWatched, publishable, resumesOnConflict, runActions } from "../board-view/pull-status-and-notes.ts";
import { DEFAULT_PUBLISH_WHEN, type PublishWhen } from "../board-view/publish-when.ts";
import { settledByPulls } from "../board-view/pull-settled.ts";
import type { Blocker, PullState } from "../source.ts";
import { conflictLine, conflictsIn } from "../worker-files.ts";
import { conflictingPulls } from "../board-view/pull-conflict.ts";
import type { RunWorker } from "./queue-run-detail.ts";
import { loggedPersonRound } from "./queue-person-round.ts";
import { respondRefusal } from "./queue-respond-refusal.ts";
import { capPlannerRound, type RoundOptions } from "./queue-cap.ts";
import { MAX_FEEDBACK_ROUNDS, roundsLeft } from "./queue-round-cap.ts";
import { conflictFields, conflictRoundFeedback, conflictRoundLeft, type ConflictOn } from "./queue-conflict-rounds.ts";
import { countedFindings, type Finding, spentFindingNote } from "./queue-finding-rounds.ts";
import { logEvent, markStateOnly, logHas, shortReason, type RoundCause } from "./run-log.ts";
import { pathsUnread } from "./start-reads.ts";
import { declaredMark, repeatOf, undeclaredMark } from "../wait-on/wait-note.ts";
import type { Judged } from "../wait-on/wait-verdict.ts";
import type { Wait } from "../wait-on/wait-types.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS, LIVE, SETTLED, find, isLive, replace, reviewRound, reviewable, type Background, type Entry, type Outcome, type PublishRun, type PullRequest, type Queue, type WorkingNote, writerLive } from "./queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { onStepBranches } from "./queue-step-branches.ts";
import { noteListedStops } from "./queue-blocker-wait.ts";

/**
 * A person asked the worker to answer the current feedback on a finished run's open pull requests, whatever its outcome ended on: Ready to merge, Published,
 * handed back after the board's own rounds, needs-human, crashed, or ready for review. The ticket goes back on the queue, at the end, as a review round that
 * resumes the same worker, and the count of the board's own rounds begins again, so watching carries on after it. A run handed back for a conflict carries the
 * conflict lines, and so does one whose open pull request the watch read as conflicting, so its round merges the base in first. A run whose pull requests are drafts is approved, which marks them ready and starts the
 * same round. Throws, naming why, for a run Respond cannot act on ({@link respondRefusal}), so the board says it. A parked run is the pool's: it closes the
 * run's workspace, then asks this. `foundOnHost` is the open pull requests the code host holds for the ticket that the run's record does not: a run whose record holds no
 * open pull request answers those instead of being refused, so a crash that emptied the record does not leave a pull request nobody can respond on.
 * A pull request found only on the code host is not approved in place of a run's recorded drafts, so a run that ended on drafts takes none of them.
 * @param queue the board's queue
 * @param key the ticket of the run to answer
 * @param now the time of the answer
 * @param foundOnHost the open pull requests the code host holds for the ticket, which the run's record does not
 */
export function respond(queue: Queue, key: string, now: number, foundOnHost: readonly PullRequest[] = []): Queue {
  const entry = find(queue, key);
  const found = entry?.outcome?.kind === "draft-pr" ? [] : foundOnHost;
  const refusal = respondRefusal(key, entry, found);
  if (refusal !== null) throw new Error(refusal);
  if (entry === undefined || isParked(entry)) throw new Error(`${key}'s workspace is open: it is closed before Respond acts`);
  const recorded = openPulls(entry);
  if (entry.outcome?.kind === "draft-pr") return approve(queue, key, now);
  const conflict = conflictToCarry(entry);
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== key), { ...reviewRound(withoutKeys(entry, "findingRounds"), recorded.length > 0 ? recorded : found, now), asked: true, ...(conflict === null ? {} : { conflict }) }] };
  return loggedPersonRound(queued, entry, "respond", now, conflict === null ? null : shortReason(conflict));
}

/**
 * A person reviewed a finished run's DRAFT pull requests and approved them: the ticket goes back on the queue, at the end, as a REVIEW RUN. It
 * resumes the worker that wrote the code (its `session`), marks the pull requests ready, waits for their checks and review, and fixes what they
 * find. Only its pull requests still open are reviewed. A run with none open, one parked or settled by its tracker, and one whose pull requests
 * are ready already ({@link respond} is theirs) are left alone.
 * @param queue the board's queue
 * @param key the ticket of the run approved
 * @param now the time of the approval
 */
export function approve(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.outcome?.kind !== "draft-pr" || !reviewable(entry)) return queue;
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== key), reviewRound(withoutKeys(entry, "findingRounds"), listedOpenPulls(entry), now)] };
  return loggedPersonRound(queued, entry, "approve", now, null);
}

/**
 * The conflict lines a Respond round carries, or null: those the run was handed back for and those of its open pull requests the last watch read as conflicting, each once. A run handed to a person is not woken for a conflict,
 * so the pull request's own record is where Respond finds it. PURE.
 * @param entry the run whose conflict lines are read
 */
function conflictToCarry(entry: Entry): string | null {
  const named = conflictsIn(entry.handedBack ?? "")?.split("\n") ?? [];
  const read = conflictingPulls(entry).map(({ url, base }) => conflictLine(url, base));
  const lines = [...new Set([...named, ...read])];
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * A person started a queued run anyway, past the overlap it is Blocked on: it starts beside the run that holds a path it shares, as a live
 * run would, and the overlap is recorded as overridden on the run. Refused, naming why, when the run is not queued or nothing overlaps it now, since it
 * starts on its own; and when it waits on a ticket or its plan, which this does not pass.
 * @param queue the board's queue
 * @param key the ticket of the queued run
 * @param now the time it is started past the overlap
 */
export function startAnyway(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "queued") throw new Error(`${key} is not queued, so there is no overlap to start past`);
  const held = heldOverlap(entry, queue.entries);
  if (held === null) throw new Error(`nothing overlaps ${key} now, so there is no overlap to start past`);
  if (!runActions(entry, undefined, queue.entries).includes("start-anyway")) throw new Error(`${key} waits on a ticket or its plan, which Start anyway does not pass`);
  return replace(queue, key, (e) => ({ ...e, overlapOverride: { ...held, at: now } }));
}

/**
 * What holds the queued run `entry` on files, as the override records it: the run it overlaps, else the run whose reservation holds it, with no pull request and the first file they share (null when they share a repository, not a
 * file). Null when neither holds it. PURE.
 * @param entry the queued run that is held
 * @param entries the runs of the queue
 */
export function heldOverlap(entry: Entry, entries: readonly Entry[]): Omit<NonNullable<Entry["overlapOverride"]>, "at"> | null {
  const wait = overlapWait(entry, entries);
  if (wait !== null) return { holder: wait.key, pull: wait.pull, path: wait.path };
  const reservation = reservedBy(entry, entries);
  return reservation === null ? null : { holder: reservation.key, pull: null, path: reservation.overlaps[0] ?? null };
}

export { MAX_FEEDBACK_ROUNDS, roundsLeft };

/**
 * New feedback reached a watched run's pull requests after its last round ended (`feedback` says what), a check is red at a head the board has not answered, or
 * a pull request conflicts with its base (`feedback` names it as a conflict): the ticket goes back on the queue, at
 * the end, as a review round that answers it, resuming the same worker. `heads` is what the board has answered the red checks at, which the round records. After {@link MAX_FEEDBACK_ROUNDS} such rounds since a person last
 * approved, the next trigger goes to the cap round's deciding agent, whether or not this machine configures a planner. A run the board does not watch
 * ({@link isWatched}) is left alone. A finding the round answers that has had its rounds hands the run to a person, before the cap on all the board's rounds and its deciding agent are looked at.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param feedback what the feedback says
 * @param now the time of the round
 * @param heads what the board has answered the red checks at, by URL
 * @param options the round's findings, and whether it only changes the state
 */
export function feedbackRound(queue: Queue, key: string, feedback: string, now: number, heads?: CheckHeads, options?: RoundOptions): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "finished" || !isWatched(entry)) return queue;
  const { findings = [], stateOnly = false } = options ?? {};
  const headed = withHeads(entry, heads);
  const spent = spentFindingNote(headed.findingRounds, findings);
  if (spent !== null) return handBack(queue, headed, { handedBack: spent, now });
  const queued = roundOrHandBack(queue, withFindings(headed, findings), feedback, now, "feedback", options);
  return stateOnly ? markStateOnly(queued, key, now) : queued;
}

/**
 * `entry` with a round counted for each of `findings`, or as it is when the round answers none. PURE.
 * @param entry the run the round is counted on
 * @param findings the findings the round answers
 */
const withFindings = (entry: Entry, findings: readonly Finding[]): Entry => (findings.length === 0 ? entry : { ...entry, findingRounds: countedFindings(entry.findingRounds, findings) });


/** What the board has answered the red checks of a run's pull requests at, by URL. */
type CheckHeads = Readonly<Record<string, CheckHead>>;

/**
 * `entry` with the heads its red checks were answered at, or as it is when there are none to record. PURE.
 * @param entry the run the heads are recorded on
 * @param heads the heads the red checks were answered at, by URL
 */
const withHeads = (entry: Entry, heads: CheckHeads | undefined): Entry => (heads === undefined ? entry : { ...entry, checkHeads: heads });

/**
 * A round for `entry` that answers `feedback`, for `cause`, or, once the board has started {@link MAX_FEEDBACK_ROUNDS} of its own, the run handed to a person with the latest feedback named, which logs that it needs them
 * when the words of the hand-back are new. A round that answers only a conflict answers no review: it is not one of the board's own rounds, unless the base has not moved since the last one. At the cap such a conflict goes where any other trigger goes.
 * The rounds are bounded: the board starts at most {@link MAX_FEEDBACK_ROUNDS} uncounted ones, so a check that is red for a reason of the worker's own cannot be asked for ever. The cap is not on the escalation list: a deciding agent reads the rounds and decides, on any machine, and a person is asked only by an item of the list.
 * @param queue the board's queue
 * @param entry the run the round is for
 * @param feedback the feedback the round answers
 * @param now the time of the round
 * @param cause why the round is started
 * @param options how the round is counted
 * @param options.uncounted whether the round counts toward no cap
 * @param options.conflictOnly the conflict the round resolves, when it answers only a conflict
 */
function roundOrHandBack(queue: Queue, entry: Entry, feedback: string, now: number, cause: RoundCause, { uncounted = false, conflictOnly }: RoundOptions = {}): Queue {
  const rounds = entry.rounds ?? 0;
  if (conflictOnly !== undefined && conflictRoundLeft(entry, conflictOnly)) return queueConflictRound(queue, entry, feedback, now, cause, conflictOnly);
  if (uncounted && (entry.freeRounds ?? 0) < MAX_FEEDBACK_ROUNDS) return queueUncountedRound(queue, entry, feedback, now, cause);
  if (rounds < MAX_FEEDBACK_ROUNDS) return queueRound(queue, entry, feedback, now, cause);
  if (isWatched(entry)) return capPlannerRound(queue, entry, feedback, now);
  return handBack(queue, entry, { handedBack: `The pull requests keep getting feedback: the board answered ${rounds} rounds on its own and stopped. Respond to review starts another. The latest: ${feedback}`, now });
}

/**
 * `queue` with the run of `entry` handed to a person with `handedBack`, which logs at `now` that it needs them when the words are new. PURE.
 * @param queue the board's queue
 * @param entry the run handed to a person
 * @param given the hand-back: its words and the time it is made
 * @param given.handedBack the words the run is handed back with
 * @param given.now the time of the hand-back
 */
function handBack(queue: Queue, entry: Entry, { handedBack, now }: Readonly<{ handedBack: string; now: number }>): Queue {
  const handed = replace(queue, entry.ticket.key, (e) => ({ ...e, handedBack, ...(entry.checkHeads === undefined ? {} : { checkHeads: entry.checkHeads }) }));
  return entry.handedBack === handedBack ? handed : logEvent(handed, entry.ticket.key, now, { kind: "needs-you", reason: shortReason(handedBack) ?? handedBack });
}

/**
 * Red checks at a head the board has not answered reached a run that {@link resumesOnConflict} names, watched or not: a run parked on a question, ended
 * with no outcome, crashed, or handed back. The ticket goes back on the queue as a review round that names the failing checks, resuming the same worker, as
 * {@link feedbackRound} does. At the cap on the board's own rounds a run the board watches goes to the cap round's deciding agent, and any other is handed to a person, who answers with Respond to review.
 * `heads` is recorded with the round, or with the hand-back, so the head is not answered twice.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param feedback the failing checks, as the round names them
 * @param now the time of the round
 * @param heads the heads the red checks were answered at, by URL
 * @param options the round's findings, and whether it only changes the state
 */
export function checkRound(queue: Queue, key: string, feedback: string, now: number, heads: CheckHeads, options?: RoundOptions): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "finished" || !resumesOnConflict(entry)) return queue;
  return roundOrHandBack(queue, withHeads(entry, heads), feedback, now, "checks", options);
}

/**
 * Record what the board did about the red checks of a finished run's pull requests, when it started no round for it: a rerun, or checks named for a person.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param heads the heads the red checks were answered at, by URL
 */
export function recordCheckHeads(queue: Queue, key: string, heads: CheckHeads): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, checkHeads: heads } : entry));
}

/**
 * Keep what a watch pass did about a run's red checks (`made`, by URL) on the run `key` of `queue`, a run that was handed a round while the pass read. Merged into the record the entry holds, so a record the round or another writer set meanwhile stays.
 * Written to a finished run and to a review round, which carries `checkHeads` (`carriedFields`); any other entry, such as a fresh retry that starts over, is left as it is. PURE.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param made the heads the watch pass made, by URL
 */
export function keepCheckHeads(queue: Queue, key: string, made: CheckHeads): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" || entry.review !== undefined ? { ...entry, checkHeads: { ...entry.checkHeads, ...made } } : entry));
}

/**
 * `entry` goes back on the queue, at the end, as a review round that answers `feedback`, for `cause`, and counts as one of the board's own rounds.
 * @param queue the board's queue
 * @param entry the run that goes back on the queue
 * @param feedback the feedback the round answers
 * @param now the time of the round
 * @param cause why the round is started
 */
const queueRound = (queue: Queue, entry: Entry, feedback: string, now: number, cause: RoundCause): Queue =>
  queuedFor(queue, entry, { feedback, rounds: (entry.rounds ?? 0) + 1 }, now, cause);

/**
 * The round that resolves a conflict: the feedback is numbered and may name the pull requests it keeps colliding with, and it writes its conflict counts instead of a round of the board's own, except at an unmoved base.
 * @param queue the board's queue
 * @param entry the run that goes back on the queue
 * @param feedback the feedback the round answers
 * @param now the time of the round
 * @param cause why the round is started
 * @param on the conflict the round resolves
 */
const queueConflictRound = (queue: Queue, entry: Entry, feedback: string, now: number, cause: RoundCause, on: ConflictOn): Queue =>
  queuedFor(queue, entry, { feedback: conflictRoundFeedback(queue, entry, on, feedback), ...conflictFields(entry, on) }, now, cause);

/**
 * The same round, counted toward no cap: it answers only checks that count toward none, and the run's `freeRounds` counts it, so there are at most {@link MAX_FEEDBACK_ROUNDS} of them.
 * @param queue the board's queue
 * @param entry the run that goes back on the queue
 * @param feedback the feedback the round answers
 * @param now the time of the round
 * @param cause why the round is started
 */
const queueUncountedRound = (queue: Queue, entry: Entry, feedback: string, now: number, cause: RoundCause): Queue =>
  queuedFor(queue, entry, { feedback, rounds: entry.rounds ?? 0, freeRounds: (entry.freeRounds ?? 0) + 1 }, now, cause);

/**
 * `entry` goes back on the queue, at the end, as a review round with `fields`, and the log says why.
 * @param queue the board's queue
 * @param entry the run that goes back on the queue
 * @param fields the fields the round sets on the run
 * @param now the time of the round
 * @param cause why the round is started
 */
function queuedFor(queue: Queue, entry: Entry, fields: Pick<Entry, "feedback" | "rounds" | "freeRounds" | "conflictRounds" | "conflictBase">, now: number, cause: RoundCause): Queue {
  const round: Entry = { ...reviewRound(entry, openPulls(entry), now), ...fields };
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== entry.ticket.key), round] };
  return logEvent(queued, entry.ticket.key, now, { kind: "round", cause, reason: shortReason(fields.feedback ?? "") });
}

/**
 * A pull request of a run the board does not watch conflicts with its base: the run is parked, or ended with no outcome, or crashed, and
 * {@link resumesOnConflict} names it. Its ticket goes back on the queue as a review round that answers the conflict and resumes the same worker,
 * as {@link feedbackRound} does for a watched run. At the cap nothing is queued, and no `handedBack` is set: a parked run already reads Needs you.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param feedback the feedback the round answers
 * @param now the time of the round
 * @param on the conflict the round resolves
 */
export function conflictRound(queue: Queue, key: string, feedback: string, now: number, on: ConflictOn): Queue {
  const entry = find(queue, key);
  const cannotResume = entry === undefined || entry.phase !== "finished" || isWatched(entry) || !resumesOnConflict(entry) || !conflictRoundLeft(entry, on);
  if (cannotResume) return queue;
  return queueConflictRound(queue, entry, feedback, now, "conflict", on);
}

/** Why a run cannot be published, by the machine's `when`. */
const NOT_PUBLISHABLE: Readonly<Record<PublishWhen, string>> = {
  "ready-to-merge": "is not Ready to merge",
  "awaiting-review": "is not Ready to merge, nor awaiting only its review with its pull requests read and their checks green",
};

/**
 * A person ticked runs and pressed Publish: one publish run is queued for all of them, with their open pull requests. Refused, naming why, while another publish run is under way, and for a run that is not on
 * the queue or that the board would not offer for Publish (`publishable`, by the machine's `when`: Ready to merge by default).
 * @param queue the board's queue
 * @param keys the tickets of the runs ticked
 * @param now the time Publish is pressed
 * @param when the state a run must be in to be published
 */
export function queuePublish(queue: Queue, keys: readonly string[], now: number, when: PublishWhen = DEFAULT_PUBLISH_WHEN): Queue {
  if (isPublishing(queue.publish)) throw new Error("a publish run is under way: wait for it to finish");
  const ticked = [...new Set(keys)];
  if (ticked.length === 0) throw new Error("tick at least one run to publish");
  const entries = ticked.map((key) => {
    const entry = find(queue, key);
    if (entry === undefined || !publishable(entry, queue.publish, when)) {
      throw new Error(`${key} ${NOT_PUBLISHABLE[when]}, so it cannot be published`);
    }
    return entry;
  });
  return { ...queue, publish: { id: `p${now.toString(36)}`, keys: ticked, prs: entries.flatMap(openPulls), phase: "queued", queuedAt: now } };
}

/**
 * Change the publish run, if there is one.
 * @param queue the board's queue
 * @param change the change made to the publish run
 */
const replacePublish = (queue: Queue, change: (publish: PublishRun) => PublishRun): Queue =>
  (queue.publish === undefined ? queue : { ...queue, publish: change(queue.publish) });

export const markPublishStarting = (queue: Queue, now: number): Queue => replacePublish(queue, (p) => ({ ...p, phase: "starting", startedAt: now }));

export const markPublishRunning = (queue: Queue, workspace: string, pane: string): Queue =>
  replacePublish(queue, (p) => ({ ...p, phase: "running", workspace, pane }));

/**
 * What herdr says the publish run's agent is doing: `working` marks it seen, so a later `idle` is a finished turn.
 * @param queue the board's queue
 * @param status the status herdr reports for the agent
 */
export const observePublish = (queue: Queue, status: string): Queue =>
  replacePublish(queue, (p) => ({ ...p, seenWorking: p.seenWorking === true || status === "working" }));

/**
 * The publish run ended with its messages posted: each run it published is Published, linking the first message, a run that went back on the
 * queue for another round while it posted included.
 * @param queue the board's queue
 * @param links the links of the messages posted, the first one first
 * @param now the time the publish run ended
 */
export function publishDone(queue: Queue, links: readonly string[], now: number): Queue {
  const { publish } = queue;
  if (publish === undefined) return queue;
  const published = { link: links[0] ?? null, at: now };
  const ended: PublishRun = { ...withoutWorkspace(publish), ...lastTerminalOf(publish), phase: "finished", finishedAt: now };
  const done = { ...queue, publish: ended, entries: queue.entries.map((e) => (publish.keys.includes(e.ticket.key) ? { ...e, published } : e)) };
  return publish.keys.reduce<Queue>((next, key) => logEvent(next, key, now, { kind: "published", link: published.link }), done);
}

/**
 * The publish run failed: its runs stay as they were, and the board says why.
 * @param queue the board's queue
 * @param failure why the publish run failed
 * @param now the time it failed
 */
export const publishFailed = (queue: Queue, failure: string, now: number): Queue =>
  replacePublish(queue, (p) => ({ ...withoutWorkspace(p), ...lastTerminalOf(p), phase: "finished", finishedAt: now, failure }));

/**
 * A publish run that has ended holds no workspace: it is closed.
 * @param given the publish run to close
 * @param given.workspace the workspace the run held, which is closed
 * @param given.pane the pane the run held, which is closed
 */
const withoutWorkspace = ({ workspace: _closed, pane: _gone, ...publish }: PublishRun): PublishRun => publish;

/**
 * The terminal a run's agent was in, once the run has ended and its workspace and pane are cleared: a link to it then says the run ended, rather than
 * spinning. Empty when the run held no terminal.
 * @param given the run's workspace and pane
 * @param given.workspace the workspace the run's agent was in, when it was in one
 * @param given.pane the pane the run's agent was in, when it was in one
 */
const lastTerminalOf = ({ workspace, pane }: Readonly<{ workspace?: string; pane?: string }>): Readonly<{ lastTerminal?: { workspace: string; pane: string } }> =>
  workspace === undefined || pane === undefined ? {} : { lastTerminal: { workspace, pane } };

/**
 * The queue, paused: nothing starts until it is resumed.
 * @param queue the board's queue
 */
export function pauseQueue(queue: Queue): Queue {
  return { ...queue, paused: true };
}

/**
 * The queue, resumed: it starts what its slots allow.
 * @param queue the board's queue
 */
export function resumeQueue(queue: Queue): Queue {
  return { ...queue, paused: false };
}

export function setMax(queue: Queue, max: number): Queue {
  if (!Number.isInteger(max) || max < 1) throw new Error(`max must be a whole number of 1 or more, not ${max}`);
  return { ...queue, max };
}

/**
 * A start that follows a stop for an update, a wait on another ticket or the ticket's CI spend stops the board saying the run was stopped, and no longer holds it.
 * What a start records of the run's plan and machine is read again for this start, so the earlier one's is dropped. The run's CI is counted from its first start: a round after it keeps that time.
 * @param queue the board's queue
 * @param key the ticket of the run that starts
 * @param now the time it starts
 * @param worker the worker the run starts with, when it has one
 */
export function markStarting(queue: Queue, key: string, now: number, worker?: RunWorker): Queue {
  const held = find(queue, key)?.ciHold;
  const started = replace(queue, key, ({ sessionWait: _held, fitWait: _unfit, stoppedForUpdate: _stopped, stoppedForBlocker: _behind, stoppedForLogin: _login, ciHold: _ciHeld, ciTold: _ciTold, plannedSteps: _planned, currentStep: _step, approvedPulls: _approved, ...entry }) =>
    ({ ...entry, phase: "starting", startedAt: now, ciSince: entry.ciSince ?? now, ...(worker === undefined ? {} : { worker }) }));
  return held === undefined ? started : logEvent(started, key, now, { kind: "round", cause: "ci-budget", reason: shortReason(held.reason) });
}

/**
 * A queued review round or talk session is held back by the agent of an earlier session in another workspace (`wait` says which), or is not (`wait` undefined);
 * `note`, when given, says what the board closed of that earlier session first. A run that is not queued is left alone. PURE.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param wait the earlier session's workspace, which holds the run, or undefined when none does
 * @param note what the board closed of the earlier session first, when it closed anything
 */
export function holdForSession(queue: Queue, key: string, wait: string | undefined, note?: string): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "sessionWait");
    return { ...rest, ...(wait === undefined ? {} : { sessionWait: wait }), ...(note === undefined ? {} : { sessionNote: note }) };
  });
}

/**
 * The repositories the worker has made worktrees in so far.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param repos the repositories the worker has made worktrees in
 */
export function recordRepos(queue: Queue, key: string, repos: readonly string[]): Queue {
  return replace(queue, key, (entry) => ({ ...entry, repos }));
}

/**
 * The start is logged here, once its agent is open, at the time it began: a start that is put back on the queue (its plan reached the ticket, or it plans again) or refused never ran. A planning run starts on the
 * choice its plan was asked with, and any other on the entry's own.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param workspace the workspace the agent is open in
 * @param pane the pane the agent is open in
 */
export function markRunning(queue: Queue, key: string, workspace: string, pane: string): Queue {
  const before = find(queue, key);
  const running = replace(queue, key, (entry) => ({ ...entry, phase: "running", workspace, pane }));
  if (before?.phase !== "starting" || before.startedAt === undefined) return running;
  const { model, effort } = before.plan ?? before;
  return logEvent(running, key, before.startedAt, { kind: "started", model, effort, instance: before.worker?.instance ?? null });
}

/**
 * What herdr says the agent is doing: `working` marks it seen, and any status but the four ordinary ones means it is waiting on a person. `prompt` is the first line of
 * the dialog its pane shows, kept while it waits and dropped when it does not. A change of whether the run waits is the event: the pool observes it on every pass.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param status the status herdr reports for the agent
 * @param prompt the first line of the dialog the pane shows, when there is one
 * @param now the time of the observation
 */
export function observe(queue: Queue, key: string, status: string, prompt?: string, now?: number): Queue {
  const waiting = !["working", "idle", "done", "unknown"].includes(status);
  const before = find(queue, key);
  const was = before?.waiting === true;
  const observed = replace(queue, key, ({ prompt: _earlier, ...entry }) =>
    ({ ...entry, seenWorking: entry.seenWorking === true || status === "working", waiting, ...(waiting && prompt !== undefined ? { prompt } : {}) }));
  if (before === undefined) return observed;
  if (waiting && !was) return logEvent(observed, key, now, { kind: "needs-you", reason: shortReason(prompt ?? "") ?? status });
  return !waiting && was ? logEvent(observed, key, now, { kind: "answered", by: "terminal" }) : observed;
}

/**
 * A running run's worker wrote a `working` outcome at `at`: record its reason, and the job or declared events and the time it gave in `wait`, as the run's latest note, with its agent idle since `now`, and keep
 * the run running. A note no newer than the one recorded changes nothing, so the stall clock is not reset by reading the same file again. A run
 * that is not running is left alone: a `working` outcome never ends, parks or revives one. A declared wait that only repeats the one the worker was just woken from is marked a repeat (see {@link repeatOf}).
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param reason the worker's reason for working
 * @param at the time the outcome was written
 * @param now the time the note is read
 * @param wait what the run waits on: the job or events it names, the time it waits until
 */
export function noteWorking(queue: Queue, key: string, reason: string, at: number, now: number, wait: Readonly<{ waitingOn?: string; waits?: readonly Wait[]; until?: number }> = {}): Queue {
  return replace(queue, key, (entry) => {
    const nothingNoted = entry.phase !== "running" || (entry.working !== undefined && at <= entry.working.at);
    if (nothingNoted) return entry;
    const { waitingOn, waits, until } = wait;
    return {
      ...entry,
      working: {
        reason, at, idleSince: now,
        ...(waitingOn === undefined ? {} : { waitingOn }), ...(waits === undefined ? {} : { waits }), ...(until === undefined ? {} : { until }),
        ...(entry.working?.resumed === true ? { resumed: true } : {}),
        ...(entry.working?.fed === undefined ? {} : { fed: entry.working.fed }),
        ...(entry.working?.stuckTold === undefined ? {} : { stuckTold: entry.working.stuckTold }),
        ...repeatOf(entry.working, waits),
      },
    };
  });
}

/**
 * What herdr says a running run with a working note is doing, at `now`. Working clears the idle clock and the stall: its background work woke it.
 * Idle or done starts the clock when it is not running already, and marks the run stalled once it has run for `stallMs`. Any other status, and a
 * run with no note, changes nothing. `background` is what the board reads of the run's background work, which an idle run with no work to wake it
 * reaches within {@link BACKGROUND_GONE_MS} (see {@link backgroundMark}); the default, null, is a run whose transcript and pane cannot be read.
 *
 * A run that waits on background work (live, or a job named in its note) is not on that clock: see {@link undeclaredMark}. A run whose transcript
 * shows its background work `over` is the exception, even with a job named: once {@link BACKGROUND_GONE_MS} has passed it is stalled, not waiting,
 * because work that has ended wakes nobody. A job named with only a pane that counts none keeps waiting until its deadline, since the pane may be blind to an agent.
 * A run whose note declared the events it waits on is judged from `judged`, the latest reading of them, and ignores its pane: see {@link declaredMark}.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param status the status herdr reports for the agent
 * @param now the time of the reading
 * @param stallMs how long an idle run may run before it is marked stalled
 * @param background what the board reads of the run's background work, or null when neither its transcript nor its pane can be read
 * @param judged the latest reading of the events the run's note declared, or null
 */
export function watchWorking(queue: Queue, key: string, status: string, now: number, stallMs: number, background: Background = null, judged: Judged | null = null): Queue {
  return replace(queue, key, (entry) => {
    const note = entry.working;
    if (entry.phase !== "running" || note === undefined) return entry;
    if (status === "working") {
      const awake = withoutKeys(note, "idleSince", "stalled", "stallReason", "noBackgroundSince", "waiting");
      return { ...entry, working: awake };
    }
    if (status !== "idle" && status !== "done") return entry;
    const idleSince = note.idleSince ?? now;
    if (note.waits !== undefined) return { ...entry, working: declaredMark({ ...note, idleSince }, now, stallMs, judged) };
    const marked = backgroundMark({ ...note, idleSince }, background, now);
    if (background === "over" && marked.stallReason === BACKGROUND_GONE) return { ...entry, working: withoutKeys(marked, "waiting") };
    if (background === "live" || note.waitingOn !== undefined) return { ...entry, working: undeclaredMark(marked, now, stallMs) };
    const plain = withoutKeys(marked, "waiting");
    return { ...entry, working: { ...plain, ...(now - idleSince >= stallMs ? { stalled: true } : {}) } };
  });
}

/**
 * The background mark of an idle run's note, at `now`: `live` clears the mark, since work that runs wakes the worker; `none` and `over` start its clock, and once
 * the clock has run for {@link BACKGROUND_GONE_MS} mark the run stalled with {@link BACKGROUND_GONE} and say it has been resumed, at most once; null (neither the
 * transcript nor the pane can be read) changes nothing, so the idle clock alone decides, as it always did. PURE.
 * @param note the idle run's working note
 * @param background what the board reads of the run's background work, or null
 * @param now the time of the reading
 */
function backgroundMark(note: WorkingNote, background: Background, now: number): WorkingNote {
  if (background === null) return note;
  const rest = withoutKeys(note, "noBackgroundSince", "stallReason", "stalled", "resumed");
  if (background === "live") return rest;
  const since = note.noBackgroundSince ?? now;
  if (now - since < BACKGROUND_GONE_MS) return { ...note, noBackgroundSince: since };
  return { ...note, noBackgroundSince: since, stalled: true, stallReason: BACKGROUND_GONE, resumed: true };
}

/** What the pool learned of a run as it ended: the tokens it spent, the Claude session it ran in, and its outcome record with this round added. */
type RunRecord = Readonly<{ tokens?: Entry["tokens"]; session?: string; outcomeRun?: Entry["outcomeRun"] }>;

/**
 * The run has ended and its workspace is gone.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param outcome how the run ended
 * @param now the time it ended
 * @param record what the pool learned of the run as it ended
 */
export function finish(queue: Queue, key: string, outcome: Outcome, now: number, record: RunRecord = {}): Queue {
  const finished = replace(queue, key, (entry) => ({ ...ended(entry, outcome, now, record), ...lastTerminalOf(entry), workspace: undefined, pane: undefined }));
  return loggedEnd(queue, finished, key, outcome, now);
}

/**
 * A run that ended. Its session is the one it ran in. Where the pool did not learn it, a review run keeps the session it resumed, and any
 * other run has none, so an earlier worker's session is never taken for this one's.
 * @param entry the run that ended
 * @param outcome how the run ended
 * @param now the time it ended
 * @param record what the pool learned of the run as it ended
 * @param record.tokens the tokens the run spent
 * @param record.session the Claude session the run ran in, where the pool learned it
 * @param record.outcomeRun the run's outcome record, with this round added
 */
function ended(entry: Entry, outcome: Outcome, now: number, { tokens, session, outcomeRun }: RunRecord): Entry {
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
  const kept = withoutKeys(entry, "session", "working", "declined", "prompt", "partial", "talk", "talkFrom", "outcomeHeads", "outcomeBlocks", "pullHeads", "sessionNote", "handedBack", "stoppedForUpdate", "idleSince", "idleBackground", "resume", "allowance", "loginHeld");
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
 * @param before the queue before the run ended
 * @param finished the queue with the run finished
 * @param key the ticket of the run
 * @param outcome how the run ended
 * @param now the time it ended
 */
function loggedEnd(before: Queue, finished: Queue, key: string, outcome: Outcome, now: number): Queue {
  const was = find(before, key);
  const nothingToLog = was === undefined || (was.phase === "finished" && JSON.stringify(was.outcome) === JSON.stringify(outcome));
  if (nothingToLog) return finished;
  const opened = ("prs" in outcome ? outcome.prs : []).filter(({ url }) => !logHas(finished, key, (event) => event.kind === "pr-opened" && event.url === url));
  const withPulls = opened.reduce<Queue>((next, { url }) => logEvent(next, key, now, { kind: "pr-opened", url }), finished);
  const reason = "reason" in outcome ? shortReason(outcome.reason) : null;
  const ended = logEvent(withPulls, key, now, { kind: "finished", outcome: outcome.kind, ...(reason === null ? {} : { reason }) });
  return outcome.kind === "needs-human" ? logEvent(ended, key, now, { kind: "needs-you", reason: reason ?? outcome.kind }) : ended;
}

/**
 * The run has ended and keeps its workspace and pane, where a person can answer its agent. A talk session stays one while it waits there for the person, so the board
 * says Talking and not that the run needs them, and the run it replaced stays with it, so a session that ends again is judged as before: the mark goes when the run
 * ends for good, or its workspace is closed ({@link unpark}).
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param outcome how the run ended
 * @param now the time it ended
 * @param record what the pool learned of the run as it ended
 */
export function park(queue: Queue, key: string, outcome: Outcome, now: number, record: RunRecord = {}): Queue {
  const parked = replace(queue, key, (entry) => ({ ...ended(entry, outcome, now, record), ...(entry.talk === true ? { talk: true, ...(entry.talkFrom ? { talkFrom: entry.talkFrom } : {}) } : {}) }));
  return loggedEnd(queue, parked, key, outcome, now);
}

/**
 * A ticket planned in a batch has its plan, as {@link planDone}, with the repository its planner said its work lands in, and the blockers its
 * planner said to wait on to merge (`waitMerged`, when there are any). Its blockers are read again before it starts, because the board has just
 * written its batch's order to the tracker.
 * @param queue the board's queue
 * @param key the ticket of the planned run
 * @param repo the repository the planner said its work lands in, or null
 * @param waitMerged the blockers the planner said to wait on to merge
 * @param now the time of the plan
 */
export function batchPlanDone(queue: Queue, key: string, repo: string | null, waitMerged: readonly string[] = [], now?: number): Queue {
  return replace(planDone(queue, key, { now }), key, ({ blockers: _stale, ...entry }) => ({ ...entry, plannedRepo: repo, ...(waitMerged.length > 0 ? { waitMerged } : {}) }));
}

/**
 * The ticket has its plan: it goes back on the queue, where it was, to be worked with its own model and effort. A planning run leaves nothing
 * behind but the mark that its plan was decided for the person.
 * The choice it was planned with and what its blockers gave its planner are kept: a plan that goes stale is written again on the same choice, and the findings are not read twice. What their pull requests declared is kept too, so a run does not wait a sweep for it again.
 * A stale plan written again leaves a run that had these before it: the record of the move it made, the plan steps merged and the overlap a person started it past. The fallbacks the board took are kept, so none is taken twice.
 * The plan is attached to the ticket's own page, so that is the link: the tracker contract does not return the attachment's address.
 * @param queue the board's queue
 * @param key the ticket of the planned run
 * @param options how the plan was made, and when
 * @param options.unattended whether the planning run made the plan; false for a plan that reached the ticket some other way
 * @param options.now the time the plan was done
 */
export function planDone(queue: Queue, key: string, { unattended = true, now }: { unattended?: boolean; now?: number } = {}): Queue {
  const planned = replace(queue, key, ({ ticket, repos, model, effort, queuedAt, blockers, plan, learned, blockersDeclared, plannedAgainst, movedFrom, steps, continues, stepBase, overlapOverride, brokenBlockers, fallbacks, refiled }) =>
    ({ ticket, repos, model, effort, ...(unattended ? { planned: true } : {}), ...(plan ? { plannedWith: plan } : {}), ...(learned ? { learned } : {}), ...(blockersDeclared ? { blockersDeclared } : {}), ...(plannedAgainst ? { plannedAgainst } : {}),
      ...(movedFrom ? { movedFrom } : {}), ...(refiled ? { refiled } : {}), ...(steps ? { steps } : {}), ...(continues ? { continues } : {}), ...(stepBase ? { stepBase } : {}), ...(overlapOverride ? { overlapOverride } : {}), ...(brokenBlockers ? { brokenBlockers } : {}), ...(fallbacks ? { fallbacks } : {}), phase: "queued", queuedAt, ...(blockers ? { blockers } : {}) }));
  const entry = find(queue, key);
  return entry === undefined ? planned : logEvent(planned, key, now, { kind: "planned", link: entry.ticket.url ?? null });
}

/**
 * A person answered a parked run's agent, which is working again: the run is live once more, and its old outcome and tracker state are dropped.
 * @param queue the board's queue
 * @param key the ticket of the run
 */
export function markResumed(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => (isParked(entry)
    ? { ...entry, phase: "running", outcome: undefined, finishedAt: undefined, trackerState: undefined, pullStates: undefined, outcomeHeads: undefined, outcomeBlocks: undefined, pullHeads: undefined,
      handedBack: undefined, waiting: false, seenWorking: true }
    : entry));
}

/**
 * A parked run's workspace is closed: the run keeps its outcome and holds no workspace, and a talk session it was is over.
 * @param queue the board's queue
 * @param key the ticket of the run
 */
export function unpark(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => {
    if (!isParked(entry)) return entry;
    const rest = withoutKeys(entry, "talk", "talkFrom");
    return { ...rest, ...lastTerminalOf(entry), workspace: undefined, pane: undefined };
  });
}

/**
 * The keys of finished runs that neither the tracker nor their pull requests have settled yet: the ones worth asking about again. A run declared partial whose pull
 * requests merged is not settled by them: its ticket stays open and the board may queue its next step, so the tracker is asked again, and a ticket finished
 * since the pull request was open is seen before a step is queued for it.
 * @param queue the board's queue
 */
export function unsettledKeys(queue: Queue): string[] {
  return queue.entries.filter((entry) => entry.phase === "finished" && (isUnsettled(entry) || completedBeforeMerge(entry))).map((entry) => entry.ticket.key);
}

/**
 * A finished run neither the tracker nor its pull requests have settled, or a partial one whose pull requests merged and whose ticket the tracker has not finished. PURE.
 * @param entry the finished run to check
 */
const isUnsettled = (entry: Entry): boolean => !SETTLED.has(entry.trackerState ?? "")
  && (settledByPulls(entry) === null || (entry.partial !== undefined && settledByPulls(entry) === "completed"));

/**
 * A partial run whose ticket the tracker read Completed before it read its pull requests merged: the tracker's integration completes a ticket as the merge lands, and a read between the two sees the
 * ticket done and the pull request open. The run's pull requests are asked again until they say, so the completion is found to be early and put back. A ticket a person completed is no longer asked about once
 * the board has found that out. PURE.
 * @param entry the finished run to check
 */
const completedBeforeMerge = (entry: Entry): boolean => entry.partial !== undefined && entry.trackerState === "completed" && entry.completedBy === undefined && settledByPulls(entry) === null;

/**
 * Record the state of each finished run's pull requests, for each run the tracker named. A pull request the run holds that has ended keeps its state when the tracker leaves it out ({@link endedAndUnread}), and a recorded merge stays recorded when
 * the tracker still reads the pull request open ({@link stillMerged}).
 * @param queue the board's queue
 * @param pulls the pull request states the tracker read, by ticket and then by URL
 * @param now the time of the reading
 */
export function recordPullStates(queue: Queue, pulls: ReadonlyMap<string, Readonly<Record<string, PullState>>>, now?: number): Queue {
  const recorded = { ...queue, entries: queue.entries.map((entry) => {
    const states = pulls.get(entry.ticket.key);
    return entry.phase === "finished" && states !== undefined ? { ...entry, pullStates: { ...endedAndUnread(entry, states), ...states, ...stillMerged(entry, states) } } : entry;
  }) };
  return queue.entries.reduce<Queue>((next, entry) => turnedMerged(next, entry, pulls.get(entry.ticket.key) ?? {})
    .reduce<Queue>((logged, url) => logEvent(logged, entry.ticket.key, now, { kind: "merged", url }), next), recorded);
}

/**
 * The pull requests of the finished `entry` that `states` turns merged, each to be logged once: it was not merged in the record before, and the log of `queue` has not seen it merge. One an earlier run of the ticket merged is not new, though a long
 * loop's log no longer holds its event. PURE.
 * @param queue the board's queue
 * @param entry the finished run
 * @param states the pull request states read, by URL
 */
function turnedMerged(queue: Queue, entry: Entry, states: Readonly<Record<string, PullState>>): string[] {
  if (entry.phase !== "finished") return [];
  const earlier = earlierPullsOf(entry);
  return Object.keys(states).filter((url) => states[url] === "merged" && entry.pullStates?.[url] !== "merged" && !earlier.has(url)
    && !logHas(queue, entry.ticket.key, (event) => event.kind === "merged" && event.url === url));
}

/**
 * The pull requests `entry` recorded as merged that the tracker's `read` still calls open: Linear's link lags a merge the board has read from the code host, and a merge is never taken back. A closed one can be reopened, so it follows the
 * tracker. PURE.
 * @param entry the run whose recorded merges are kept
 * @param read the pull request states the tracker read, by URL
 */
function stillMerged(entry: Entry, read: Readonly<Record<string, PullState>>): Readonly<Record<string, PullState>> {
  return Object.fromEntries(Object.entries(read).filter(([url, state]) => state === "open" && entry.pullStates?.[url] === "merged").map(([url]): [string, PullState] => [url, "merged"]));
}

/**
 * The states `entry` recorded for pull requests it holds that the tracker's `read` leaves out and that have ended: a pull request the tracker never links (one the board found by name, from a repository that was transferred) is
 * settled by what the board read of it, and the tracker's next answer must not unsettle it. An `open` state is not kept: it is read again. PURE.
 * @param entry the run whose ended pull requests are kept
 * @param read the pull request states the tracker read, by URL
 */
function endedAndUnread(entry: Entry, read: Readonly<Record<string, PullState>>): Readonly<Record<string, PullState>> {
  const held = pullsOf(entry).map(({ url }) => url);
  const unread = Object.entries(entry.pullStates ?? {}).filter(([url, state]) => (state === "merged" || state === "closed") && held.includes(url) && read[url] === undefined);
  return Object.fromEntries(unread);
}

/**
 * Record the paths each queued run's plan declares, for each run whose plan was read, and clear why it could not be (`pathsFailure`). A run that has
 * started keeps what it started with. `stepPaths` is the paths each step section of the plan lists, by step number, for a plan that has any; a plan read again that has none drops what was recorded.
 * @param queue the board's queue
 * @param paths the paths each run's plan declares, by ticket
 * @param stepPaths the paths each step section of the plan lists, by ticket and then by step number
 */
export function recordPaths(queue: Queue, paths: ReadonlyMap<string, readonly string[]>, stepPaths: ReadonlyMap<string, Readonly<Record<string, readonly string[]>>> = new Map()): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = paths.get(entry.ticket.key);
    if (entry.phase !== "queued" || found === undefined) return entry;
    const rest = withoutKeys(entry, "pathsFailure", "pathsRetryAt", "stepPaths");
    const ofSteps = stepPaths.get(entry.ticket.key);
    return { ...rest, paths: found, ...(ofSteps === undefined || Object.keys(ofSteps).length === 0 ? {} : { stepPaths: ofSteps }) };
  }) };
}

/**
 * Record why each queued run's plan could not be downloaded, and when the board asks again (`retryAt`), so the board says why it waits. A run whose plan is read keeps its paths, and
 * is not held by this; the run is asked again once `retryAt` has passed, as its paths are still unread.
 * @param queue the board's queue
 * @param failures why each run's plan could not be downloaded, by ticket
 * @param retryAt the time the board asks again
 */
export function recordPathsFailure(queue: Queue, failures: ReadonlyMap<string, string>, retryAt?: number): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const reason = failures.get(entry.ticket.key);
    return entry.phase === "queued" && reason !== undefined ? { ...entry, pathsFailure: reason, ...(retryAt === undefined ? {} : { pathsRetryAt: retryAt }) } : entry;
  }) };
}

export { pathsUnread };

/**
 * The queued runs whose plan paths have not been read yet.
 * @param queue the board's queue
 */
export const unreadPaths = (queue: Queue): Entry[] => queue.entries.filter(pathsUnread);

/**
 * Record the files a finished run's open pull requests change, by URL, as the watch read them.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param files the files each pull request changes, by URL
 */
export function recordPullFiles(queue: Queue, key: string, files: Readonly<Record<string, readonly string[]>>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, pullFiles: files } : entry));
}

/**
 * Record why a finished run's reviewer verdict is not on its pull request, or clear it with `undefined` once one is. `retryAt` is when the pool next starts a fresh reviewer for it, absent when none is scheduled;
 * it is cleared with the reason.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param reason why the verdict is not on the pull request, or undefined once it is
 * @param retryAt the time the pool next starts a fresh reviewer for the run
 */
export function recordVerdictNotPosted(queue: Queue, key: string, reason: string | undefined, retryAt?: number): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "verdictNotPosted", "verdictRetryAt");
    if (reason === undefined) return rest;
    return { ...rest, verdictNotPosted: reason, ...(retryAt === undefined ? {} : { verdictRetryAt: retryAt }) };
  });
}

/**
 * Record what a finished run's stacked pull requests need said of their bases, or clear it with `undefined` once none does.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param notes what is said of each base, by URL, or undefined once none is
 */
export function recordRetargets(queue: Queue, key: string, notes: Readonly<Record<string, string>> | undefined): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "retargets");
    return notes === undefined ? rest : { ...rest, retargets: notes };
  });
}

/**
 * Record the tickets that block each queued run, for each run the tracker was asked about, and when they were read (`readAt`): the age of what a start is decided on. A read clears the failure
 * an earlier one left. A run that has started keeps what it started with.
 * @param queue the board's queue
 * @param blockers the tickets that block each run, by ticket
 * @param readAt the time the blockers were read
 */
export function recordBlockers(queue: Queue, blockers: ReadonlyMap<string, readonly Blocker[]>, readAt?: number): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = blockers.get(entry.ticket.key);
    if (entry.phase !== "queued" || found === undefined) return entry;
    const rest = withoutKeys(entry, "blockersFailure", "blockersReadAt");
    const stoppedForBlocker = entry.stoppedForBlocker === undefined ? {} : { stoppedForBlocker: noteListedStops(entry.stoppedForBlocker, { found: found.map(({ key }) => key), at: readAt ?? entry.stoppedForBlocker.at }) };
    return { ...rest, ...stoppedForBlocker, blockers: onStepBranches(found.map((blocker) => withKnownHead(blocker, entry.blockers)), queue.entries), ...(readAt === undefined ? {} : { blockersReadAt: readAt }) };
  }) };
}

/**
 * Record the repository each queued run's project names (`project-repo.ts`), by key. A key the map leaves out keeps what it had, so a source that
 * could not say does not clear a repository it named before.
 * @param queue the board's queue
 * @param repos the repository each run's project names, by ticket, or null when it names none
 */
export function recordProjectRepos(queue: Queue, repos: ReadonlyMap<string, string | null>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = repos.get(entry.ticket.key);
    return entry.phase === "queued" && found !== undefined ? { ...entry, projectRepo: found } : entry;
  }) };
}

/**
 * Record what a run was branched from (or clear it, for `undefined`), by key: the pool keeps it current as the blocker's branch moves.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param stackBase what the run was branched from, or undefined to clear it
 */
export function recordStackBase(queue: Queue, key: string, stackBase: StackBaseRecord | undefined): Queue {
  return replace(queue, key, (entry) => ({ ...entry, stackBase }));
}

/**
 * Record the commit each stacked blocker's branch is at, by run and then by blocker key, on the blockers of the queued runs as they are now: a
 * read that is slow to answer never writes back the blockers it read before the tracker answered again. A blocker with no head read has none.
 * @param queue the board's queue
 * @param heads the commit each blocker's branch is at, by ticket and then by blocker key
 */
export function recordHeads(queue: Queue, heads: ReadonlyMap<string, ReadonlyMap<string, string>>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = heads.get(entry.ticket.key);
    if (entry.phase !== "queued" || found === undefined || entry.blockers === undefined) return entry;
    return { ...entry, blockers: entry.blockers.map((blocker) => withHead(blocker, found.get(blocker.key))) };
  }) };
}

/**
 * The blocker read now, with the head last read for the same ticket on the same branch: a read of blockers does not drop what a start decides a stack on until the heads are read again. PURE.
 * @param blocker the blocker as it was read now
 * @param earlier the blockers read before, which hold the head last read
 */
const withKnownHead = (blocker: Blocker, earlier: readonly Blocker[] | undefined): Blocker => {
  const known = earlier?.find((each) => each.key === blocker.key && each.branch === blocker.branch)?.head;
  return known === undefined || blocker.head !== undefined ? blocker : { ...blocker, head: known };
};

/**
 * A blocker with the head given, or with none when `head` is undefined. PURE.
 * @param blocker the blocker whose head is set, or cleared when none is given
 * @param head the commit the blocker's branch is at, when it is known
 */
const withHead = (blocker: Blocker, head: string | undefined): Blocker => {
  const rest = withoutKeys(blocker, "head");
  return head === undefined ? rest : { ...rest, head };
};

/**
 * The keys of queued runs whose blockers have not been read yet.
 * @param queue the board's queue
 */
export const unreadBlockerKeys = (queue: Queue): string[] =>
  queue.entries.filter((entry) => entry.phase === "queued" && entry.blockers === undefined).map((entry) => entry.ticket.key);

/**
 * Record the tracker's state for each finished run it named.
 * @param queue the board's queue
 * @param states the tracker's state for each run, by ticket
 */
export function recordTrackerStates(queue: Queue, states: ReadonlyMap<string, string>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const state = states.get(entry.ticket.key);
    return entry.phase === "finished" && state !== undefined ? { ...entry, trackerState: state } : entry;
  }) };
}

/**
 * The finished runs whose ticket the board may complete itself: not declared partial, whose pull requests have all merged or closed with
 * one merged, whatever kind the run's outcome was, and whose ticket the tracker has not finished. PURE.
 * @param queue the board's queue
 */
export function completableRuns(queue: Queue): Entry[] {
  return queue.entries.filter((entry) => entry.phase === "finished" && entry.partial === undefined
    && entry.closedByBoard !== true && !SETTLED.has(entry.trackerState ?? "") && settledByPulls(entry) === "completed");
}

/**
 * The slots live runs hold: one per run, and one for a live publish run.
 * @param queue the board's queue
 */
export const slotsHeld = (queue: Queue): number =>
  new Set(queue.entries.filter(isLive).map(runOf)).size + (queue.publish !== undefined && LIVE.has(queue.publish.phase) ? 1 : 0) + (queue.writers ?? []).filter(writerLive).length;

/**
 * The run an entry starts in, for counting slots: its batch's, which every ticket in the batch shares, or else its own.
 * @param entry the entry whose run is named
 */
export const runOf = (entry: Entry): string => entry.batch ?? entry.ticket.key;
