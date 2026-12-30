// @ts-check
/**
 * How gently the compile cache is read and cleared: pauses by count, a wait while the host's I/O is pressed, and a deadline (HEY-320).
 * @module
 */
import { readFileSync } from "node:fs";

import { parsePsi } from "../ticket-mode/host-pressure/host-readings/psi.ts";
import { IO_FULL_MARK } from "../ticket-mode/host-pressure/marks/io-full-mark.ts";
import type { ClockReader, PaceSeams, Pacing, PauseWait, PressureReader } from "./pace.types.ts";

export const REMOVALS_PER_PAUSE = 100;
export const REMOVAL_PAUSE_MS = 1000;
export const LOOKS_PER_PAUSE = 1000;
export const LOOK_PAUSE_MS = 250;
/** How long between two reads of the pressure while it stays at the mark. */
export const PRESSURE_WAIT_MS = 5000;

/** The pause after every {@link REMOVALS_PER_PAUSE} removals by age, and the `io full avg10` at which they wait. */
export const AGED_PACE: Pacing = { restMs: REMOVAL_PAUSE_MS, ioFullAtLeast: IO_FULL_MARK };
/** The same for a set-aside folder, which has millions of entries: it goes on while the disk is calm, at most 400 a second (HEY-509). */
export const SET_ASIDE_PACE: Pacing = { restMs: 250, ioFullAtLeast: 2 };

export class Pace {
  readonly #now: ClockReader;
  readonly #pause: PauseWait;
  readonly #pressure: PressureReader;
  readonly #deadline: number;
  #removals = 0;
  #looks = 0;
  #ranOutWaiting = false;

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
    if (this.#looks % LOOKS_PER_PAUSE === 0) this.#rest(LOOK_PAUSE_MS, AGED_PACE);
  }

  /** Counts one removal, and pauses as `pacing` says after every {@link REMOVALS_PER_PAUSE}. */
  removed(pacing: Pacing = AGED_PACE): void {
    this.#removals += 1;
    if (this.#removals % REMOVALS_PER_PAUSE === 0) this.#rest(pacing.restMs, pacing);
  }

  /** Pauses for `ms`, then for as long as the host stays at the mark of `pacing`. */
  #rest(ms: number, pacing: Pacing): void {
    this.#pause(ms);
    this.waitWhilePressed(pacing);
  }

  /** Waits for as long as the host's I/O is at the mark of `pacing`, or until the run's time is up. */
  waitWhilePressed(pacing: Pacing = AGED_PACE): void {
    while (this.inTime() && this.#isPressed(pacing.ioFullAtLeast)) {
      this.#pause(PRESSURE_WAIT_MS);
      this.#ranOutWaiting = !this.inTime();
    }
  }

  /** Whether the run's time ran out while it waited for the disk. */
  ranOutWaiting(): boolean {
    return this.#ranOutWaiting;
  }

  /** Whether the run may go on: false once its time is up. */
  inTime(): boolean {
    return this.#now() < this.#deadline;
  }

  #isPressed(mark: number): boolean {
    const text = this.#pressure();
    const psi = text === null ? null : parsePsi(text);
    return psi !== null && psi.full.avg10 >= mark;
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
