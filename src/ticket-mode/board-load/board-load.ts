/**
 * module: the board's own load (HEY-274) -- what it writes in a minute, the longest its loop was held, and the stalls of the host it caused itself, for `GET /api/health`, `board_status` and the `board-load` item
 *
 * TWO CLOCKS FEED IT. The jobserver looks at the host every five seconds: each look reads the counters and answers what the board causes. The board thread's loop monitor ends a minute: the minute takes its longest delay, and the bytes from
 * the counters as last read. Everything is in memory, so a restarted board starts with no minute.
 */
import type { LoopReading } from "../instance-health/loop-delay.types.ts";
import type { SetAside } from "../host-pressure/state.ts";
import { type BoardShare, causedBy, type OwnResource, ShareWindow } from "./share.ts";
import { type Usage, type UsageSeams, readUsage } from "./usage.ts";

/** How many whole minutes are kept: those the limits are judged over (`signals.ts`). */
export const KEPT_MINUTES = 5;

/** A stall of the host the board was the main cause of, at the last look that saw it. */
export type OwnStall = Readonly<{ at: number; on: OwnResource; share: number }>;

/** One whole minute: when it ended, the bytes the board's threads wrote (null where they cannot be read), and the longest its loop was held, in ms. */
export type LoadMinute = Readonly<{ endedAt: number; writtenBytes: number | null; blockMs: number }>;

/** The board's load: the last whole minutes, newest last, its share of the host's disk and CPU over the last half minute, and the last stall of each kind that it caused. */
export type BoardLoadView = Readonly<{ minutes: readonly LoadMinute[]; share: BoardShare | null; ownStalls: readonly OwnStall[] }>;

export class BoardLoad {
  readonly #seams: UsageSeams;
  readonly #window = new ShareWindow();
  #usage: Usage | null = null;
  #share: BoardShare | null = null;
  #minutes: readonly LoadMinute[] = [];
  /** What the threads had written when the last minute ended: none at the start of the process, as the kernel counts. */
  #writtenBefore = 0;
  readonly #ownStalls = new Map<OwnResource, OwnStall>();

  /** @param seams what the counters are read through */
  constructor(seams: UsageSeams) {
    this.#seams = seams;
  }

  /** Read the counters, and answer what the board would be the main cause of if the host stalls on it now. Never rejects. */
  async look(): Promise<readonly OwnResource[]> {
    this.#usage = await readUsage(this.#seams);
    this.#share = this.#window.add(this.#usage);
    return causedBy(this.#share);
  }

  /**
   * Note at `at` what was set aside of the host's state because the board caused it: each stall is kept with the board's share.
   *
   * @param setAside what was set aside
   * @param at when the host was looked at
   */
  noteSetAside(setAside: readonly SetAside[], at: number): void {
    for (const on of setAside.filter((each) => each !== "load")) this.#ownStalls.set(on, { at, on, share: (on === "io" ? this.#share?.disk?.ofWrites : this.#share?.cpu) ?? 0 });
  }

  /**
   * End a minute.
   *
   * @param reading the loop's delays in it
   */
  endMinute(reading: Pick<LoopReading, "at" | "maxMs">): void {
    this.#minutes = [...this.#minutes, { endedAt: reading.at, writtenBytes: this.#takeWritten(), blockMs: reading.maxMs }].slice(-KEPT_MINUTES);
  }

  /** What the threads wrote since the last take. A thread that ended takes its count with it, which is never read as less than nothing. */
  #takeWritten(): number | null {
    const written = this.#usage?.threadsWritten ?? null;
    if (written === null) return null;
    const since = Math.max(0, written - this.#writtenBefore);
    this.#writtenBefore = written;
    return since;
  }

  view(): BoardLoadView {
    return { minutes: this.#minutes, share: this.#share, ownStalls: [...this.#ownStalls.values()] };
  }
}
