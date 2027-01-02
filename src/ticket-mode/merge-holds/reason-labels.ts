/**
 * The reason label beside `hold:board` (HEY-694): `reason-labels.json` in the state directory's `tickets/` keeps the label the board last put on each pull request, and only a difference from it makes a call, so a steady board makes none.
 * A label the code host refuses is said and asked again on the next pass. Nothing here stops, delays or undoes a hold.
 *
 * @module
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { HoldReasonChange } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Holds } from "./decide.types.ts";
import { reasonsOf } from "./reason.ts";
import type { LabelDue, LabelledBoard, LabellingContext, MergeReads, PutLabel, PutLabels } from "./reason-labels.types.ts";
import { recordedHolds } from "./store.ts";

/** The record of each board, once read: its one writer is {@link labelReasons}, so it is not read again. */
const PUT = new WeakMap<PoolContext, PutLabels>();

/** Where the record is, in the board's state at `stateDirectory`. */
export const reasonLabelsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "reason-labels.json");

const canLabel = (context: PoolContext): context is LabellingContext => hasFeatures(context.codeHost, "labelHoldReason");

/** Whether {@link labelReasons} has something to do on `context`, by what is `held` and `merges`. A record not read yet counts, since only reading it says. */
export function hasLabelsDue(context: PoolContext, held: Holds, merges: MergeReads): boolean {
  if (!canLabel(context)) return false;
  const put = PUT.get(context);
  return put === undefined || labelsDue({ context, put, held, merges }).length > 0;
}

/** Bring the reason label of every pull request of `context` to what the queue and the record of holds say now. A merged pull request, by `merges`, is dropped from the record with no label call. */
export async function labelReasons(context: PoolContext, merges: MergeReads): Promise<void> {
  if (!canLabel(context)) return;
  const put = PUT.get(context) ?? await readPut(context.settings.stateDir);
  const held = recordedHolds(context.settings.stateDir);
  if (put === null || held === null) return;
  PUT.set(context, put);
  const dueNow = labelsDue({ context, put, held, merges });
  for (const due of dueNow) await applyDue(context, due, merges);
}

/** The pull requests of the board `context` whose label in `put` is not the reason they are `held` for, and those to drop from the record with no call: one `merges` knows to have merged. */
function labelsDue({ context, put, held, merges }: LabelledBoard): LabelDue[] {
  const wanted = reasonsOf(context.store.get(), held);
  const urls = new Set([...Object.keys(put), ...wanted.keys()]);
  return [...urls].flatMap((url): LabelDue[] => {
    if (merges.isKnownMerged(url)) return put[url] === undefined ? [] : [{ url, change: null }];
    const isAsPut = put[url] === wanted.get(url) || (!wanted.has(url) && isLeftHeld(context.store.get(), url, put[url]));
    return isAsPut ? [] : [{ url, change: changeFrom(put[url], wanted.get(url)) }];
  });
}

/** Whether the `known` label of the pull request at `url` is of a hold that stays: the one for three removals, once no run of the `queue` has the pull request, so nothing takes `hold:board` off it. */
function isLeftHeld(queue: Queue, url: string, known: PutLabel | undefined): boolean {
  return known === "kept failing in the queue" && queue.entries.every((entry) => openPulls(entry).every((pull) => pull.url !== url));
}

/** The change to the `wanted` label from what is `known` of a pull request: every other label that may be on comes off. */
function changeFrom(known: PutLabel | undefined, wanted: string | undefined): HoldReasonChange {
  return { put: wanted, takeOff: mayBeOn(known).filter((label) => label !== wanted) };
}

const mayBeOn = (known: PutLabel = []): readonly string[] => [known].flat();

/** Make the `change` to the pull request at `url` on the code host of `context`. One that takes a label off is not asked for a pull request `merges` reads as merged. */
async function applyDue(context: LabellingContext, { url, change }: LabelDue, merges: MergeReads): Promise<void> {
  const isDropped = change === null || (mayBeOn(change.takeOff).length > 0 && await merges.hasMerged(url));
  if (isDropped) await recordPut(context, url, undefined);
  else await changeLabel(context, url, change);
}

/** Make `change` to the pull request at `url` on `context`. Every label that may be on once it is asked is recorded first, so one half made is still taken off later; without that record nothing is asked. */
async function changeLabel(context: LabellingContext, url: string, change: HoldReasonChange): Promise<void> {
  const { put, takeOff = [] } = change;
  if (!await recordPut(context, url, put === undefined ? takeOff : [...takeOff, put])) return;
  const asked = await attemptAsync(() => context.codeHost.labelHoldReason(url, change));
  if (asked.ok && asked.value) await recordPut(context, url, put);
  else log(`${url}: the label that says why it is held could not be changed, so the next pass asks again: ${asked.ok ? "it is not so on the read back" : messageOf(asked.error)}`);
}

/** The record in `stateDirectory`: empty when there is none yet, or null, said on the log, when it cannot be read. */
async function readPut(stateDirectory: string): Promise<PutLabels | null> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(reasonLabelsPath(stateDirectory), "utf8")) as PutLabels);
  if (read.ok) return read.value;
  if ((read.error as NodeJS.ErrnoException).code === "ENOENT") return {};
  log(`the record of reason labels, ${reasonLabelsPath(stateDirectory)}, could not be read, so no reason label was changed: ${messageOf(read.error)}`);
  return null;
}

/** Record on `context` what is now known of the reason label of the pull request at `url` (`known`, or none), and answer whether it is on disk. A write that fails is said on the log. */
async function recordPut(context: PoolContext, url: string, known: PutLabel | undefined): Promise<boolean> {
  const put = PUT.get(context) ?? {};
  const next = known === undefined ? withoutKeys(put, url) : { ...put, [url]: known };
  PUT.set(context, next);
  const written = await attemptAsync(() => writeWhole(reasonLabelsPath(context.settings.stateDir), next));
  if (!written.ok) log(`the record of reason labels could not be written: ${messageOf(written.error)}`);
  return written.ok;
}

/** Write `put` to `path` whole, through a temporary file renamed over the last one. The state directory is not made: no pass waits for this write, so it must not bring back one that is gone. */
async function writeWhole(path: string, put: PutLabels): Promise<void> {
  const made = await attemptAsync(() => mkdir(dirname(path)));
  if (!made.ok && (made.error as NodeJS.ErrnoException).code !== "EEXIST") throw made.error;
  await writeFile(`${path}.tmp`, JSON.stringify(put, null, 1));
  await rename(`${path}.tmp`, path);
}
