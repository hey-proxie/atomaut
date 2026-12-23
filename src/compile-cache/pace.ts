// @ts-check
/**
 * How gently the compile cache is read and cleared: pauses by count, a wait while the host's I/O is pressed, and a deadline (HEY-320).
 * @module
 */
import { readFileSync } from "node:fs";
import { parsePsi } from "../ticket-mode/host-pressure/psi.ts";
import { IO_FULL_MARK } from "../ticket-mode/host-pressure/io-full-mark.ts";

export const REMOVALS_PER_PAUSE = 100;
export const REMOVAL_PAUSE_MS = 1_000;
export const LOOKS_PER_PAUSE = 1_000;
export const LOOK_PAUSE_MS = 250;
/** How long between two reads of the pressure while it stays at the mark. */
export const PRESSURE_WAIT_MS = 5_000;

export type PaceSeams = Readonly<{
  now?: () => number;
  pause?: (ms: number) => void;
  pressure?: () => string | null;
}>;

export class Pace {
  readonly #now: () => number;
  readonly #pause: (ms: number) => void;
  readonly #pressure: () => string | null;
  readonly #deadline: number;
  #removals = 0;
  #looks = 0;

  /** A run of at most `runMs`, on the clock, pause and pressure read of `seams`. */
  constructor(seams: PaceSeams, runMs: number) {
    const { now = Date.now, pause = sleep, pressure = readIoPressure } = seams;
    this.#now = now;
    this.#pause = pause;
    this.#pressure = pressure;
    this.#deadline = now() + runMs;
  }

  /** Counts one entry looked at, and pauses after every {@link LOOKS_PER_PAUSE}. */
  looked(): void {
    this.#looks += 1;
    if (this.#looks % LOOKS_PER_PAUSE === 0) this.#rest(LOOK_PAUSE_MS);
  }

  /** Counts one removal, and pauses after every {@link REMOVALS_PER_PAUSE}. */
  removed(): void {
    this.#removals += 1;
    if (this.#removals % REMOVALS_PER_PAUSE === 0) this.#rest(REMOVAL_PAUSE_MS);
  }

  /** Pauses for `ms`, then for as long as the host stays pressed. */
  #rest(ms: number): void {
    this.#pause(ms);
    this.waitWhilePressed();
  }

  /** Waits for as long as the host's I/O is at the mark, or until the run's time is up. */
  waitWhilePressed(): void {
    while (this.inTime() && this.#isPressed()) this.#pause(PRESSURE_WAIT_MS);
  }

  /** Whether the run may go on: false once its time is up. */
  inTime(): boolean {
    return this.#now() < this.#deadline;
  }

  #isPressed(): boolean {
    const text = this.#pressure();
    const psi = text === null ? null : parsePsi(text);
    return psi !== null && psi.full.avg10 >= IO_FULL_MARK;
  }
}

/** A synchronous sleep of `ms`: the whole program is synchronous and is its own process, so the pause holds nothing else. */
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** `/proc/pressure/io`, or null on a host without it. */
function readIoPressure(): string | null {
  try {
    return readFileSync("/proc/pressure/io", "utf8");
  } catch {
    return null;
  }
}
