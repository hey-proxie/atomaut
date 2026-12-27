/**
 * What holds one run to its share of memory (HEY-487): at each look of the board, a memory folder over {@link RUN_SHARE_BYTES} is marked full, so new folders go to the drive until it is back under, and one over
 * {@link RUN_CEILING_BYTES} has its largest entries removed until it is under its share. They are throwaway by definition, and one failed test costs less than a host out of memory.
 */
import { lstat, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import { removeRunRoot, requirePrivate } from "../../test-host/private-temporary.ts";
import { RUN_TMP_PREFIX } from "../../test-host/session-temporary.ts";
import type { EntrySize, LimitSeams } from "./limits.types.ts";

export const RUN_SHARE_BYTES = 1024 ** 3;
export const RUN_CEILING_BYTES = 2 * RUN_SHARE_BYTES;

/** The file that tells the preload its folder takes nothing new. */
export const FULL_MARKER = ".full";

/**
 * The bytes `path` holds in memory, itself and all below it; a symlink is measured as itself and never followed. What goes while it is read counts as nothing.
 * @param path the entry to measure
 */
export async function bytesUnder(path: string): Promise<number> {
  const info = await attemptAsync(() => lstat(path));
  if (!info.ok) return 0;
  let bytes = info.value.blocks * 512;
  if (!info.value.isDirectory()) return bytes;
  const listed = await attemptAsync(() => readdir(path));
  for (const name of listed.ok ? listed.value : []) bytes += await bytesUnder(join(path, name));
  return bytes;
}

/** This machine's sizes and log. */
export const liveLimitSeams = (say: (line: string) => void): LimitSeams => ({ bytesUnder, say });

export class MemoryLimits {
  readonly #base: string;
  readonly #seams: LimitSeams;
  #isLooking = false;

  /**
   * The limits of the memory folders under `base`.
   *
   * @param base the base of the memory folders
   * @param seams how sizes are read and lines said
   */
  constructor(base: string, seams: LimitSeams) {
    this.#base = base;
    this.#seams = seams;
  }

  /** Look at every run's folder once; a look that comes while one runs is skipped. Never rejects. */
  async onSample(): Promise<void> {
    if (this.#isLooking) return;
    this.#isLooking = true;
    const listed = await attemptAsync(() => readdir(this.#base, { withFileTypes: true }));
    for (const entry of listed.ok ? listed.value : []) {
      if (entry.isDirectory() && entry.name.startsWith(RUN_TMP_PREFIX)) await this.#hold(join(this.#base, entry.name));
    }
    this.#isLooking = false;
  }

  async #hold(folder: string): Promise<void> {
    const held = await attemptAsync(async () => {
      const entries = await this.#entriesOf(folder);
      let total = entries.reduce((sum, { bytes }) => sum + bytes, 0);
      if (total > RUN_CEILING_BYTES) total = await this.#removeLargest(folder, entries, total);
      await setFull(folder, total > RUN_SHARE_BYTES);
    });
    if (!held.ok) this.#seams.say(`the memory folder ${folder} could not be held to its limits: ${messageOf(held.error)}`);
  }

  async #entriesOf(folder: string): Promise<EntrySize[]> {
    const listed = await readdir(folder);
    const names = listed.filter((name) => name !== FULL_MARKER);
    const entries: EntrySize[] = [];
    for (const name of names) entries.push({ name, bytes: await this.#seams.bytesUnder(join(folder, name)) });
    return entries;
  }

  /** Remove the largest of `entries` until `total` is within the share, and answer what is left. An entry that will not go is said and counts still. */
  async #removeLargest(folder: string, entries: readonly EntrySize[], total: number): Promise<number> {
    this.#seams.say(`the memory folder ${folder} holds ${gigabytes(total)}, over its ceiling of ${gigabytes(RUN_CEILING_BYTES)}: its largest entries are removed`);
    let left = total;
    for (const { name, bytes } of entries.toSorted((a, b) => b.bytes - a.bytes)) {
      if (left <= RUN_SHARE_BYTES) break;
      const removed = await attemptAsync(() => this.#remove(join(folder, name)));
      if (removed.ok) left -= bytes;
      this.#seams.say(removed.ok ? `removed ${join(folder, name)} (${gigabytes(bytes)})` : `${join(folder, name)} could not be removed: ${messageOf(removed.error)}`);
    }
    return left;
  }

  async #remove(path: string): Promise<void> {
    const info = await lstat(path);
    if (info.isDirectory()) await removeRunRoot(path, this.#base);
    else await unlink(requirePrivate(path, this.#base));
  }
}

async function setFull(folder: string, isFull: boolean): Promise<void> {
  const marker = join(folder, FULL_MARKER);
  if (isFull) await writeFile(marker, "");
  else {
    const removed = await attemptAsync(() => unlink(marker));
    if (!removed.ok && (removed.error as NodeJS.ErrnoException).code !== "ENOENT") throw removed.error;
  }
}

const gigabytes = (bytes: number): string => `${(bytes / RUN_SHARE_BYTES).toFixed(1)} GB`;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message.split("\n", 1)[0]! : String(error));
