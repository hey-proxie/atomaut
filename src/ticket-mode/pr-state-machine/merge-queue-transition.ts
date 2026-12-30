// @ts-check
/**
 * The entry point of the merge queue's transition, and the answers to the watch, release, hold and arm bot events. PURE: it reads no file, network or clock.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { removalAtHead } from "./merge-queue-removals.ts";
import { answer, hasStartedRound, sayingFirst } from "./merge-queue-removals/head-records.ts";
import { afterHold, holdStep } from "./merge-queue-removals/hold.ts";
import { removedNote } from "./merge-queue-removals/removal-reading.ts";
import { onFailure, onRerunJobs, onRuns } from "./merge-queue-reruns.ts";
import type { LaterEvent } from "./merge-queue-transition.types.ts";
import { MAX_REARMS } from "./merge-queue-types.ts";
import type { On, QueueEvent, QueuePull, QueueStep } from "./merge-queue-types.types.ts";

/**
 * The jobs of the newest removal's run, for the hold, or the ones already known when the code host cannot say. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the jobs event
 * @param event.known the record the entry holds for the head
 * @param event.count the removals for failed checks at the head
 * @param event.names the names of the newest removal's failed jobs, or null when the run could not be read
 */
const onJobs = (pull: QueuePull, { known, count, names }: On<"jobs">): QueueStep =>
  holdStep({ pull, record: { ...known, jobs: names ?? known.jobs ?? [] }, count, followUp: { repeated: known } });

/**
 * THE TRANSITION OF A PULL REQUEST'S REMOVALS FROM THE MERGE QUEUE (A11-264, A11-295, A11-371). `pull` is the pull request as the watch read it; `event` is the watch, with the record the entry holds, or the answer to the step before. The step says what to do next, and a step
 * that is not `answer` is answered by the next event. PURE: it reads no file, network or clock.
 * @param pull the pull request, as the watch read it
 * @param event the watch, or the answer to the step before
 */

export function queueStep(pull: QueuePull, event: QueueEvent): QueueStep {
  switch (event.on) {
    case "watch": { return onQueueWatch(pull, event.known); }
    case "released": { return onReleased(pull, event); }
    case "runs": { return onRuns(pull, event); }
    case "failure": { return onFailure(pull, event.seen); }
    case "jobs": { return onJobs(pull, event); }
    default: { return onLaterEvent(pull, event); }
  }
}

function onLaterEvent(pull: QueuePull, event: LaterEvent): QueueStep {
  switch (event.on) {
    case "rerun-jobs": { return onRerunJobs(pull, event); }
    case "flakes-written": { return event.followUp; }
    case "armed": { return onArmed(pull, event); }
    case "held": { return onHeld(pull, event); }
  }
}

/**
 * A watch of the pull request: a host that does not say (no head, or no timeline) keeps the record; a head the pull request moved off has its hold lifted first. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds, if any
 */
function onQueueWatch(pull: QueuePull, known: QueueHead | undefined): QueueStep {
  const { head, queue } = pull.read;
  if (head === null || queue === undefined) return answer(known);
  if (known === undefined || known.head === head) return removalAtHead(pull, known);
  return known.step === "held" ? { do: "release", record: known } : removalAtHead(pull, undefined);
}

/**
 * The hold of a head the pull request moved off: lifted, and the watch goes on as at a head never answered; or kept, with the card saying why, so the next watch asks again (the label must not stay on a head nobody removed from the queue). PURE.
 * @param pull the pull request, as the watch read it
 * @param event the released event
 * @param event.record the record the hold was put on
 * @param event.why why the hold could not be lifted, or null when it was
 */
function onReleased(pull: QueuePull, { record, why }: On<"released">): QueueStep {
  if (why === null) return sayingFirst([`${pull.url} has a new head, so the hold from the merge queue is lifted`], removalAtHead(pull, undefined));
  const stuck: QueueHead = { ...record, note: removedNote(record.removals, record.jobs ?? [], `the hold could not be lifted after the push (${why})`) };
  return answer(stuck, [`${pull.url} has a new head, but the hold from the merge queue could not be lifted (${why}); the next watch asks again`]);
}

/**
 * The record of a pull request removed `count` times: the hold put on, or the card saying why it could not be, which the next watch asks again. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the held event
 * @param event.record the record the entry holds for the head
 * @param event.count the removals for failed checks at the head
 * @param event.followUp what follows the hold
 * @param event.why why the hold could not be put on, or null when it was
 */
function onHeld(pull: QueuePull, { record, count, followUp, why }: On<"held">): QueueStep {
  const removed = `${pull.url} was removed from the merge queue ${count} times with no push between`;
  const said = why === null ? (record.held === true ? [] : [levelLine(`${removed}: held from the arm bot until its head changes`, "error")])
    : [levelLine(`${removed}, and could not be held from the arm bot (${why}); the next watch asks again`, "error")];
  const held: QueueHead = { ...record, step: "held", removals: count, held: why === null, note: removedNote(count, record.jobs ?? [], why === null ? undefined : `could not be held from the queue (${why})`) };
  return sayingFirst(said, afterHold(pull, held, followUp));
}

/**
 * The answer to the `event` of an ask of the arm bot about `pull`, taken or refused: the first ask of a head nothing was removed at, or a re-arm after a removal. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the armed event
 */
function onArmed(pull: QueuePull, event: On<"armed">): QueueStep {
  return event.record.step === "asked" ? onFirstAsk(pull, event) : onRearmed(pull, event);
}

/**
 * The first ask of a head (HEY-56), for the pull request at `url`: the `record` keeps when it was made (`now`), which the wait on a person counts from, and the log says `because`. An ask `refused` by the code host is kept with no time, made again by the next
 * watch, and said again only when the reason changed. PURE.
 * @param pull the pull request
 * @param pull.url the pull request's address
 * @param event the armed event
 * @param event.record the record the ask is kept in
 * @param event.because what the log says the ask is for
 * @param event.refused why the code host refused the ask, or null
 * @param event.now the caller's clock
 */
function onFirstAsk({ url }: QueuePull, { record, because, refused, now }: On<"armed">): QueueStep {
  const { refused: earlier, ...rest } = record;
  if (refused === null) return answer({ ...rest, armAskedAt: now }, [`${url} was asked to be armed: ${because}`]);
  return answer({ ...rest, refused }, earlier === refused ? [] : [`${url} could not be asked to be armed (${refused}), asked again next watch`]);
}

/**
 * The `record` once the arm bot was asked to arm the removed `pull` again, for `because`, or the ask was `refused`: a refused ask is kept and made again by the next watch, and said again only when the reason changed. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the armed event
 * @param event.record the record the entry holds for the head
 * @param event.because what the ask is for
 * @param event.refused why the code host refused the ask, or null
 * @param event.now the caller's clock, kept as when the ask was made
 */
function onRearmed(pull: QueuePull, { record, because, refused, now }: On<"armed">): QueueStep {
  const { refused: earlier, ...rest } = record;
  if (refused !== null) {
    const note = `removed from the merge queue: ${because}; the arm bot could not be asked to arm it again (${refused}), asked again next watch`;
    return answer({ ...rest, step: "rearmed", refused, note }, earlier === refused ? [] : [`${pull.url} was ${note}`]);
  }
  const rearms = (record.rearms ?? 0) + 1;
  const note = `removed from the merge queue: ${because}; the arm bot was asked to arm it again (${rearms} of ${MAX_REARMS})`;
  return answer({ ...rest, step: "rearmed", rearms, rearmAskedAt: now, ...(hasStartedRound(record) && { roundEnded: true }), note }, [levelLine(`${pull.url} was ${note}`, "info")]);
}
