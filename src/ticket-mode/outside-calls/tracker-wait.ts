/**
 * How much of a piece of work was a wait on the tracker, and how much was the board's own time (HEY-402). A page read asks Linear while it is answered, and the doctor's `page reads` row is to judge only what
 * the board itself spent: the request thread is free while Linear is slow.
 *
 * OWN TIME = THE WHOLE DURATION − THE TIME A LINEAR CALL WAS OUT + THE HOLDS OF THE LOOP DURING THAT TIME. A thread held while a call is out delays the answer, so it is not excused as Linear's. Calls side
 * by side count once: a span starts when the count of calls out goes from 0 to 1 and ends when it returns to 0. Every hold counts, but a free loop on a long call still adds up many small delays, and those are
 * no holds.
 *
 * A hold is seen by a timer that runs only while a span is open, the method of `plugins/linear/loop-delay.ts`: the core imports no plugin, so it has its own copy. A timer more than HOLD_LATE_MS late was held, and
 * the whole time since it last ran is charged: the hold may have begun at any moment of it, so a hold is never read as shorter than it was.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { CallEnd, TimedWork, TimerRun, TimerStop, Timing, WaitSeams } from "./tracker-wait.types.ts";

/** How often the loop is looked at while a call is out, in ms. */
const SAMPLE_MS = 20;
/** A look at the loop later than this, in ms, saw a hold: a free loop's delays stay under it. So a hold shorter than this is never seen, and one under SAMPLE_MS more than it may not be. */
const HOLD_LATE_MS = 20;

const unrefInterval = (run: TimerRun, ms: number): TimerStop => {
  const timer = setInterval(run, ms);
  timer.unref();
  return () => clearInterval(timer);
};

/** The waits of one piece of work: the calls out, and of the stretch with one out, when it began, when the loop was last looked at and how long it was held. */
class Waits {
  readonly #seams: Required<WaitSeams>;
  #out = 0;
  #from = 0;
  #last = 0;
  #heldMs = 0;
  #stop: TimerStop | null = null;
  #waitedMs = 0;
  #over = false;

  constructor(seams: Required<WaitSeams>) {
    this.#seams = seams;
  }

  /** Notes a call as out, and answers how to note it as ended. Work that is over notes nothing more: what it started and did not await is no wait of its own. */
  call(): CallEnd {
    if (this.#over) return () => {};
    if (this.#stop === null) this.#openSpan();
    this.#out += 1;
    return () => {
      this.#out -= 1;
      if (this.#out === 0) this.#endSpan();
    };
  }

  /** What was waited in the stretches that have ended. */
  get waitedMs(): number { return this.#waitedMs; }

  /** Ends the work, a call still out included. */
  over(): void {
    this.#endSpan();
    this.#over = true;
  }

  #openSpan(): void {
    this.#from = this.#seams.now();
    this.#last = this.#from;
    this.#heldMs = 0;
    // eslint-disable-next-line unicorn/no-array-method-this-argument -- `every` is the timer seam, which takes a period, not Array#every
    this.#stop = this.#seams.every(() => this.#sample(), SAMPLE_MS);
  }

  /** Ends the stretch under way, if any: it was a wait for its length less the time the loop was held in it. */
  #endSpan(): void {
    if (this.#stop === null) return;
    this.#sample();
    this.#stop();
    this.#stop = null;
    this.#waitedMs += Math.max(0, this.#last - this.#from - this.#heldMs);
  }

  #sample(): void {
    const at = this.#seams.now();
    const sinceLast = at - this.#last;
    if (sinceLast - SAMPLE_MS > HOLD_LATE_MS) this.#heldMs += sinceLast;
    this.#last = at;
  }
}

/** Made on first use: the pages' bundle loads this module with the outside client, and a browser has no `node:async_hooks`. */
let scope: AsyncLocalStorage<Waits> | undefined;

/**
 * Runs `work`, and answers how long it took and how much of that was a wait on the tracker. What `work` throws is thrown on, with its timer stopped.
 *
 * @param work what is timed
 * @param seams the clock and the timer: the process's own unless a test drives them
 * @param seams.now the clock, in ms
 * @param seams.every the timer that looks at the loop while a call is out
 */
export async function timedApartFromTracker(work: TimedWork, { now = () => performance.now(), every = unrefInterval }: WaitSeams = {}): Promise<Timing> {
  const waits = new Waits({ now, every });
  const started = now();
  await runIn(waits, work);
  const ms = now() - started;
  const { waitedMs } = waits;
  return { ms, ownMs: ms - waitedMs, waitedMs };
}

/** Runs `work` in the scope of `waits`, so the tracker calls it makes are noted there, and ends `waits` when it is over, a throw included. */
async function runIn(waits: Waits, work: TimedWork): Promise<void> {
  try {
    // eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- the scope is made on first use, so a page's bundle that loads this module does not build it
    await (scope ??= new AsyncLocalStorage()).run(waits, work);
  } finally {
    waits.over();
  }
}

/** Notes a call to the tracker as out, in the timed work of the code running, if any, and answers how to note it as ended. */
export const trackerCall = (): CallEnd => scope?.getStore()?.call() ?? (() => {});

/** Waits for `reading`, a call to the tracker that other work began and this one joins, as a wait on the tracker of its own. */
export async function joinedReading<T>(reading: Promise<T>): Promise<T> {
  const ended = trackerCall();
  try {
    return await reading;
  } finally {
    ended();
  }
}
