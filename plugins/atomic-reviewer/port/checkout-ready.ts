/**
 * When a seat's checkout was made ready for its review (HEY-535): one small file per seat in the plugin's state folder. ITS OWN MODIFIED TIME IS THE SIGNAL: the kernel stamps it and the checkout's files from one clock,
 * so a file written after it is newer with no margin, and no file git checked out is.
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ReadyCheckout, ReadyStore } from "./checkout-ready.types.ts";

const recordOf = (stateDirectory: string, label: string): string => join(stateDirectory, "review-checkouts", `${label}.json`);

/**
 * Records that the checkout of `label` is ready at `head`. A record that already names this head is left as it is: an earlier reviewer of the head wrote its files after it, and they are still looked for.
 * A write that fails is told to the store's log and stops no review.
 * @param store where the records are kept
 * @param checkout the seat and the commit
 */
export async function markReady({ stateDir, log }: ReadyStore, { label, head }: ReadyCheckout): Promise<void> {
  const path = recordOf(stateDir, label);
  if (await headIn(path) === head) return;
  try {
    await writeRecord(path, head);
  } catch (error) {
    log(`${path} could not be written, so the verdict search of ${label} has no time bound: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function writeRecord(path: string, head: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify({ head }));
  await rename(`${path}.tmp`, path);
}

async function headIn(path: string): Promise<string | null> {
  try {
    return (JSON.parse(await readFile(path, "utf8")) as { head?: string }).head ?? null;
  } catch {
    return null;
  }
}

/**
 * When the checkout of `label` was made ready, in milliseconds, or null when there is no record of it.
 * @param store where the records are kept
 * @param label the seat's label
 */
export async function readyAt({ stateDir }: ReadyStore, label: string): Promise<number | null> {
  try {
    return (await stat(recordOf(stateDir, label))).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Forgets the record of `label`, whose checkout is gone: one made again at the same head has newer files.
 * @param store where the records are kept
 * @param label the seat's label
 */
export async function forgetReady({ stateDir, log }: ReadyStore, label: string): Promise<void> {
  const path = recordOf(stateDir, label);
  try {
    await rm(path, { force: true });
  } catch (error) {
    log(`${path} could not be removed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
