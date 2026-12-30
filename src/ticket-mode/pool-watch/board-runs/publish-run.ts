/** The publish run's watch: it ends on its outcome file, or as stopped with none, and it is held to its time limit. */
// @ts-check

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { missedAgain, missedByLook, publishPlace, update } from "../../pool/pool-state.ts";
import { publishResult } from "../../pool-settle/pool-outcome.ts";
import { publishLaunch } from "../../pool-start/writer-and-publish-starts.ts";
import { endPublish } from "../../pool-tracker/pool-board-runs.ts";
import type { PublishRun, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { markPublishRunning, observePublish } from "../../queue/queue-transitions.ts";
import { OUTCOME_FILE } from "../../worker-files/worker-files.ts";
import { isStoppedWorking } from "../run-state.ts";
import type { Listed } from "../run-state.types.ts";
import { wasDialogAnswered } from "../run-stops/run-dialogs.ts";
import { holdOnResumeMenu } from "./board-run-menu.ts";
import { holdOnBarePane, isLeftToItsStart, isSettling } from "./board-run-reseat.ts";
import type { BareRun } from "./board-run-reseat.types.ts";
import type { PublishEnd, PublishMissedRead, PublishSeams, TakeBack } from "./publish-run.types.ts";

/** The longest a publish run may take. Posting a few messages takes a minute or two. */
const PUBLISH_LIMIT_MS = 30 * 60_000;

/**
 * How a publish run ended, as the publisher plugin reads its outcome (A11-161). A run that was started before the publisher was switched off still ends, and is read by core's own protocol,
 * which every publisher shares: nothing of a chat service is in it.
 * @param context the pool's context
 * @param context.publisher the publisher plugin, when one is set
 * @param outcomeText the publish run's outcome file as text
 * @param directory the folder the publish run writes in
 */
const readPublishResult = ({ publisher }: PoolContext, outcomeText: string, directory: string) => (publisher === undefined ? publishResult(outcomeText, directory) : publisher.result(outcomeText, directory));

/** The publish run's status, from the same listing as the ticket runs': it ends once its outcome file is there and its agent is idle or done. A `quick` look enforces no time limit. A publish run holds a slot, and no other can start while it is under way, so one that never ends must not hold them for ever.
 * @param context the pool
 * @param read the pass's or the quick look's reading
 * @param read.status each running run's status, by its label, from the listing
 * @param read.quick whether a quick look took the listing, which leaves a run not seen up alone and ends none for something missing
 */
export async function watchPublish(context: PoolContext, { status, quick }: Listed): Promise<void> {
  const { now, store } = context;
  const publish = store.get().publish;
  if (publish?.phase !== "running") return;
  const place = publishPlace(context, publish);
  if (isLeftToItsStart(context, { name: place.name, quick })) return;
  if (!quick && now() - (publish.startedAt ?? now()) > PUBLISH_LIMIT_MS) return endPublish(context, publish, { failure: `it did not finish within ${PUBLISH_LIMIT_MS / 60_000} minutes` });
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfPublishMissed(context, publish, { seen, quick });
  if (await dealWithDialogs(context, publish, { place, seen, quick })) return;
  await settlePublishEnd(context, { publish, place, seen, quick });
}

/** The pool `context` deals with the start dialog, a bare pane and the resume menu of the run `publish` as `look` read it, in that order, and answers whether this look ends there. */
async function dealWithDialogs(context: PoolContext, publish: PublishRun, look: Omit<PublishEnd, "publish">): Promise<boolean> {
  if (await wasDialogAnswered(context, look.place, look.seen) || await holdOnBarePane(context, bareRunOf(context, publish, look))) return true;
  return holdOnResumeMenu(context, { ...look, waiting: false, isUnderWay: () => isPublishUnderWay(context) });
}

const isPublishUnderWay = (context: PoolContext): boolean => context.store.get().publish?.phase === "running";

/** The run `publish` of the pool `context` as `look` read it, with what starting it again needs. It is recorded as seen working before its workspace goes, so a start that fails is never tried again from scratch: it may have posted. */
const bareRunOf = (context: PoolContext, publish: PublishRun, look: Omit<PublishEnd, "publish">): BareRun => ({
  ...look,
  workspace: publish.workspace,
  waiting: false,
  stopsToAsk: false,
  ownsFolder: false,
  isUnderWay: () => isPublishUnderWay(context),
  launch: () => publishLaunch(context, publish).launch,
  beforeClose: () => recordSeenWorking(context, publish.seenWorking),
  record: ({ workspace, pane }) => update(context, (queue) => markPublishRunning(queue, workspace, pane)),
  fail: (failure) => endPublish(context, present(context.store.get().publish, "the publish run still under way"), { failure }),
});

/** Records the publish run of the pool `context` as seen working, and returns what puts back `before`, what its record held. */
function recordSeenWorking(context: PoolContext, before: boolean | undefined): TakeBack {
  update(context, (queue) => observePublish(queue, "working"));
  return () => update(context, (queue) => putBackSeenWorking(queue, before));
}

const putBackSeenWorking = (queue: Queue, before: boolean | undefined): Queue => ({ ...queue, publish: { ...present(queue.publish, "the publish run whose workspace stayed open"), seenWorking: before } });

/**
 * The publish run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended.
 * @param context the pool
 * @param publish the publish run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfPublishMissed(context: PoolContext, publish: PublishRun, { seen, quick }: PublishMissedRead): void {
  const { name } = publishPlace(context, publish);
  if ((quick ? missedByLook : missedAgain)(context, name)) endPublish(context, publish, { failure: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * The publish run's ending once its dialogs are answered: its work is observed, and it ends on its outcome file, or as stopped with none. The dialog was
 * answered without holding the loop (A11-282): the publish run may have ended meanwhile.
 * @param context the pool
 * @param end the publish run, where its files live, and its status
 * @param end.publish the publish run as the queue holds it
 * @param end.place where the publish run's files live
 * @param end.seen the pane's status as it was read
 * @param end.quick whether a quick look read it, which ends no run for a missing outcome
 */
async function settlePublishEnd(context: PoolContext, end: PublishEnd): Promise<void> {
  const { publish, place, seen, quick } = end;
  if (!isPublishUnderWay(context)) return;
  update(context, (queue) => observePublish(queue, seen));
  const outcomePath = join(place.dir, OUTCOME_FILE);
  const isSawWorking = context.store.get().publish?.seenWorking === true;
  if (isStoppedWorking(seen) && existsSync(outcomePath)) endPublish(context, publish, readPublishResult(context, readFileSync(outcomePath, "utf8"), place.dir));
  else if (!quick && !isSettling(context, place.name, seen) && hasPublishStopped({ seen, sawWorking: isSawWorking })) endPublish(context, publish, { failure: "it stopped without writing an outcome" });
}

/**
 * Whether the publish run has stopped with no outcome to read: it reads done, or it went idle after it was seen working. PURE.
 * @param seams the pane's status as it was read (`seen`), and whether the run was seen working (`sawWorking`)
 * @param seams.seen the pane's status as it was read
 * @param seams.sawWorking whether the publish run was seen working since it started
 * @returns whether the publish run stopped with no outcome
 */
function hasPublishStopped(seams: PublishSeams): boolean {
  return seams.seen === "done" || (seams.seen === "idle" && seams.sawWorking);
}
