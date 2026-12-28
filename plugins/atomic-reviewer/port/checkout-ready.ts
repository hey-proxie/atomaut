/**
 * When a seat's checkout was made ready for its review (HEY-535): one small file per seat in the plugin's state folder. ITS OWN MODIFIED TIME IS THE SIGNAL: the kernel stamps it and the checkout's files from one clock,
 * so a file written after it is newer with no margin, and no file git checked out is.
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { ReadyCheckout, ReadyRecord, ReadyStore, Say } from "./checkout-ready.types.ts";

const recordOf = (stateDirectory: string, label: string): string => join(stateDirectory, "review-checkouts", `${label}.json`);

/**
 * Records that the checkout of `label` is ready at `head`, before its reviewer exists, so whatever that reviewer writes is newer. A record that already names this head is left as it is: an earlier reviewer of the head wrote its files after it,
 * and they are still looked for. So is a head with no record that had a reviewer before (`isReviewedBefore`): one written now would hide that reviewer's files. A write that fails is told to the store's log and stops no review.
 * @param store where the records are kept, and its `log`
 * @param checkout the seat's `label`, the commit `head`, and whether it `isReviewedBefore`
 */
export async function markReady(store: ReadyStore, checkout: ReadyCheckout): Promise<void> {
  const { label, head } = checkout;
  const path = recordOf(store.stateDir, label);
  const recorded = await headIn(path);
  if (isKept(recorded, checkout)) return;
  await didWrite(path, head, (reason) => store.log(`${path} could not be written, so the verdict search of ${label} has no time bound: ${reason}`));
}

/** Whether no record is to be written over `recorded`, the head one names now: it is this checkout's `head`, or there is none and it `isReviewedBefore`, so an earlier reviewer's files are in it. */
function isKept(recorded: string | null, { head, isReviewedBefore }: ReadyCheckout): boolean {
  if (recorded === null) return isReviewedBefore;
  return recorded === head;
}

/** Whether the record at `path` now names `head`; `say` is told why it does not. */
async function didWrite(path: string, head: string, say: Say): Promise<boolean> {
  try {
    await writeRecord(path, head);
    return true;
  } catch (error) {
    say(reasonOf(error));
    return false;
  }
}

const reasonOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

async function writeRecord(path: string, head: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify({ head }));
  await rename(`${path}.tmp`, path);
}

async function headIn(path: string): Promise<string | null> {
  try {
    const record = JSON.parse(await readFile(path, "utf8")) as ReadyRecord;
    return record.head ?? null;
  } catch {
    return null;
  }
}

/**
 * When the checkout of `label` was made ready, in milliseconds, or null when there is no record of it.
 * @param store where the records are kept
 * @param label the seat's label
 */
export async function readyAt(store: ReadyStore, label: string): Promise<number | null> {
  try {
    const record = await stat(recordOf(store.stateDir, label));
    return record.mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Forgets the record of `label`, whose checkout is gone: one made again at the same head has newer files. A record that cannot be removed is told to the store's log.
 * @param store where the records are kept, and its `log`
 * @param label the seat's label
 */
export async function forgetReady(store: ReadyStore, label: string): Promise<void> {
  const path = recordOf(store.stateDir, label);
  await didRemove(path, (reason) => store.log(`${path} could not be removed: ${reason}`));
}

/** Whether the record at `path` is gone; `say` is told why it is not. */
async function didRemove(path: string, say: Say): Promise<boolean> {
  try {
    await rm(path, { force: true });
    return true;
  } catch (error) {
    say(reasonOf(error));
    return false;
  }
}
