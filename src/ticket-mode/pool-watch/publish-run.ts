/** The publish run's watch: it ends on its outcome file, or as stopped with none, and it is held to its time limit. */
// @ts-check

import { missedAgain, missedByLook, publishPlace, update } from "../pool/pool-state.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { observePublish } from "../queue/queue-transitions.ts";
import { join } from "node:path";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { existsSync, readFileSync } from "node:fs";
import { publishResult } from "../pool-settle/pool-outcome.ts";
import { type PublishRun } from "../queue/queue-entries-and-outcomes.ts";
import { endPublish } from "../pool-tracker/pool-board-runs.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { dialogAnswered } from "./run-dialogs.ts";
import { type Listed, stoppedWorking } from "./run-state.ts";

/** The longest a publish run may take. Posting a few messages takes a minute or two. */
const PUBLISH_LIMIT_MS = 30 * 60_000;

/**
 * How a publish run ended, as the publisher plugin reads its outcome (A11-161). A run that was started before the publisher was switched off still ends, and is read by core's own protocol,
 * which every publisher shares: nothing of a chat service is in it.
 * @param ctx the pool's context
 * @param ctx.publisher the publisher plugin, when one is set
 * @param outcomeText the publish run's outcome file as text
 * @param dir the folder the publish run writes in
 */
const readPublishResult = ({ publisher }: PoolContext, outcomeText: string, dir: string) => (publisher === undefined ? publishResult(outcomeText, dir) : publisher.result(outcomeText, dir));

/** The publish run's status, from the same listing as the ticket runs': it ends once its outcome file is there and its agent is idle or done. A `quick` look enforces no time limit. A publish run holds a slot, and no other can start while it is under way, so one that never ends must not hold them for ever.
 * @param ctx the pool
 * @param read the pass's or the quick look's reading
 * @param read.status each running run's status, by its label, from the listing
 * @param read.quick whether a quick look took the listing, which leaves a run not seen up alone and ends none for something missing
 */
export async function watchPublish(ctx: PoolContext, { status, quick }: Listed): Promise<void> {
  const { now, store } = ctx;
  const publish = store.get().publish;
  if (publish?.phase !== "running") return;
  const place = publishPlace(ctx, publish);
  if (quick && ctx.startedHere.has(place.name)) return;
  if (!quick && now() - (publish.startedAt ?? now()) > PUBLISH_LIMIT_MS) return endPublish(ctx, publish, { failure: `it did not finish within ${PUBLISH_LIMIT_MS / 60_000} minutes` });
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfPublishMissed(ctx, publish, { seen, quick });
  if (await dialogAnswered(ctx, place, seen)) return;
  await settlePublishEnd(ctx, { publish, place, seen, quick });
}

/** The publish run's ending: the run as the queue holds it, where its files live, and its status. */
type PublishEnd = { publish: PublishRun; place: RunPlace; seen: string; quick: boolean };

/**
 * The publish run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended.
 * @param ctx the pool
 * @param publish the publish run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfPublishMissed(ctx: PoolContext, publish: PublishRun, { seen, quick }: Readonly<{ seen: string | undefined; quick: boolean }>): void {
  const { name } = publishPlace(ctx, publish);
  if ((quick ? missedByLook : missedAgain)(ctx, name)) endPublish(ctx, publish, { failure: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * The publish run's ending once its dialogs are answered: its work is observed, and it ends on its outcome file, or as stopped with none. The dialog was
 * answered without holding the loop (A11-282): the publish run may have ended meanwhile.
 * @param ctx the pool
 * @param end the publish run, where its files live, and its status
 * @param end.publish the publish run as the queue holds it
 * @param end.place where the publish run's files live
 * @param end.seen the pane's status as it was read
 * @param end.quick whether a quick look read it, which ends no run for a missing outcome
 */
async function settlePublishEnd(ctx: PoolContext, end: PublishEnd): Promise<void> {
  const { publish, place, seen, quick } = end;
  if (ctx.store.get().publish?.phase !== "running") return;
  update(ctx, (queue) => observePublish(queue, seen));
  const outcomePath = join(place.dir, OUTCOME_FILE);
  const sawWorking = ctx.store.get().publish?.seenWorking === true;
  if (stoppedWorking(seen) && existsSync(outcomePath)) endPublish(ctx, publish, readPublishResult(ctx, readFileSync(outcomePath, "utf8"), place.dir));
  else if (!quick && publishStopped({ seen, sawWorking })) endPublish(ctx, publish, { failure: "it stopped without writing an outcome" });
}

/**
 * Whether the publish run has stopped with no outcome to read: it reads done, or it went idle after it was seen working. PURE.
 * @param seams the pane's status as it was read (`seen`), and whether the run was seen working (`sawWorking`)
 * @param seams.seen the pane's status as it was read
 * @param seams.sawWorking whether the publish run was seen working since it started
 * @returns whether the publish run stopped with no outcome
 */
function publishStopped(seams: { seen: string, sawWorking: boolean }): boolean {
  return seams.seen === "done" || (seams.seen === "idle" && seams.sawWorking);
}
