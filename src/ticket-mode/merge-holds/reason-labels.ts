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
import { hasFeatures } from "../../plugins/has-features.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Holds } from "./decide.types.ts";
import { reasonsOf } from "./reason.ts";
import type { LabelDue, LabelledBoard, LabellingContext, MergeReads, PutLabels } from "./reason-labels.types.ts";
import { recordedHolds } from "./store.ts";

/** The record of each board, once read: its one writer is {@link labelReasons}, so what is held here is what is on disk. */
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
    return put[url] === wanted.get(url) ? [] : [{ url, change: { put: wanted.get(url), takeOff: put[url] } }];
  });
}

/** Make the change of `due` on the code host of `context`, and record it once the host has. A take-off alone is not asked for a pull request `merges` reads as merged. */
async function applyDue(context: LabellingContext, due: LabelDue, merges: MergeReads): Promise<void> {
  const { url, change } = due;
  const isDropped = change === null || (change.put === undefined && await merges.hasMerged(url));
  if (isDropped) return recordPut(context, url, undefined);
  const asked = await attemptAsync(() => context.codeHost.labelHoldReason(url, change));
  if (asked.ok && asked.value) return recordPut(context, url, change.put);
  log(`${url}: the label that says why it is held could not be changed, so the next pass asks again: ${asked.ok ? "it is not so on the read back" : messageOf(asked.error)}`);
}

/** The record in `stateDirectory`: empty when there is none yet, or null, said on the log, when it cannot be read. */
async function readPut(stateDirectory: string): Promise<PutLabels | null> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(reasonLabelsPath(stateDirectory), "utf8")) as PutLabels);
  if (read.ok) return read.value;
  if ((read.error as NodeJS.ErrnoException).code === "ENOENT") return {};
  log(`the record of reason labels, ${reasonLabelsPath(stateDirectory)}, could not be read, so no reason label was changed: ${messageOf(read.error)}`);
  return null;
}

/** Record on `context` that the pull request at `url` now has the reason label `label`, or none. A write that fails is said on the log: the board still knows what it put until it restarts. */
async function recordPut(context: PoolContext, url: string, label: string | undefined): Promise<void> {
  const put = PUT.get(context) ?? {};
  const next = label === undefined ? withoutKeys(put, url) : { ...put, [url]: label };
  PUT.set(context, next);
  const written = await attemptAsync(() => writeWhole(reasonLabelsPath(context.settings.stateDir), next));
  if (!written.ok) log(`the record of reason labels could not be written: ${messageOf(written.error)}`);
}

/** Write `put` to `path` whole, through a temporary file renamed over the last one. */
async function writeWhole(path: string, put: PutLabels): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify(put, null, 1));
  await rename(`${path}.tmp`, path);
}
