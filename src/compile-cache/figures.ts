// @ts-check
/**
 * How many entries the compile cache holds and what they take on disk (HEY-320).
 * @module
 */
import { statOrNull } from "./cache-root.ts";

/** Entries, and the blocks they hold on disk. */
export type Figure = Readonly<{ entries: number; bytes: number }>;

/** What `lstat` counts `blocks` in. */
const BLOCK_BYTES = 512;
/** In a folder that is counted whole, 1 entry in this many is sized. */
export const SIZE_SAMPLE = 200;

export const NOTHING: Figure = { entries: 0, bytes: 0 };

/** The sum of `one` and `other`. PURE. */
export const plus = (one: Figure, other: Figure): Figure => ({ entries: one.entries + other.entries, bytes: one.bytes + other.bytes });

/** One entry, by the `blocks` its `lstat` answered. PURE. */
export const oneEntry = ({ blocks }: Readonly<{ blocks: number }>): Figure => ({ entries: 1, bytes: blocks * BLOCK_BYTES });

/** The size of the entries of a folder that is counted or removed whole, read from a sample of them. */
export class SizeSample {
  #seen = 0;
  #sampled = 0;
  #sampledBytes = 0;

  /** Counts the entry at `path`, and sizes it when it falls in the sample. */
  see(path: string): void {
    const info = this.#seen % SIZE_SAMPLE === 0 ? statOrNull(path) : null;
    this.#seen += 1;
    if (info === null) return;
    this.#sampled += 1;
    this.#sampledBytes += oneEntry(info).bytes;
  }

  /** How many entries were seen. */
  seen(): number {
    return this.#seen;
  }

  /** What `entries` of them take, by the sample's mean. */
  figure(entries: number): Figure {
    return { entries, bytes: this.#sampled === 0 ? 0 : Math.round((this.#sampledBytes / this.#sampled) * entries) };
  }
}
