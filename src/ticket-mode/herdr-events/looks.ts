// @ts-check
// module: when the board takes a quick look at its runs, after herdr said something changed (HEY-281)
/**
 * A look follows the first event by {@link GATHER_MS}, so a burst makes one, and starts at most once in {@link BETWEEN_MS}. Two looks never overlap: an event during one causes one more after it.
 *
 * A LOOK RUNS IN TWO PLACES ONLY. Between passes it holds the pass's `busy`, as a pass does, and a pass asked for meanwhile runs when it ends. While a pass waits for runs to open it runs beside the starts, and the pass does not end
 * before it does. At any other point of a pass it waits for the next of these two moments, because the rest of a pass stops, moves and restarts runs.
 */
import { type HerdrEvents } from "./subscription.ts";

const GATHER_MS = 300;
const BETWEEN_MS = 1_000;

/** What a look runs against: the pass it fits around, what a look does, the pass asked for while it ran, and where a failed look is said. */
export type LookSeams = Readonly<{
  pass: { busy: boolean; again: boolean };
  look: () => Promise<void>;
  runPass: () => void;
  log: (line: string) => void;
}>;

/** One pool's quick looks. Nothing runs until {@link Looks.fit} gave it what to run. */
export class Looks {
  private seams: LookSeams | undefined;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private waiting = false;
  private starting = 0;
  private passed = false;
  private lastAt = -BETWEEN_MS;
  private unsubscribe: (() => void) | undefined;

  fit(seams: LookSeams): void {
    this.seams = seams;
  }

  /** Looks on each change `events` tells of, and asks `reconnected` for a pass when it is back after a drop. Does nothing when it listens already. */
  listen(events: HerdrEvents, reconnected: () => void): void {
    this.unsubscribe ??= events({
      changed: () => this.ask(),
      reconnected: () => {
        if (this.passed) reconnected();
      },
    });
  }

  stop(): void {
    this.unsubscribe?.();
    clearTimeout(this.timer);
    this.seams = undefined;
  }

  /** Something changed. Before the first pass has ended it is dropped, because that pass reads everything. */
  ask(): void {
    if (!this.passed) return;
    if (this.running !== undefined) this.again = true;
    else this.schedule();
  }

  /** A pass has ended: a look that waited for one runs now. */
  passEnded(): void {
    this.passed = true;
    this.resume();
  }

  /** Waits for `starts`, runs a pass is opening, while looks run beside them. */
  async beside<T>(starts: Promise<T>): Promise<T> {
    this.starting += 1;
    this.resume();
    try {
      return await starts;
    } finally {
      this.starting -= 1;
      if (this.starting === 0) await this.running;
    }
  }

  private resume(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== undefined || this.seams === undefined) return;
    const wait = Math.max(GATHER_MS, this.lastAt + BETWEEN_MS - performance.now());
    this.timer = setTimeout(() => this.fire(), wait);
    this.timer.unref();
  }

  private fire(): void {
    this.timer = undefined;
    const { seams } = this;
    if (seams === undefined) return;
    if (seams.pass.busy && this.starting === 0) {
      this.waiting = true;
      return;
    }
    this.lastAt = performance.now();
    this.running = this.run(seams).finally(() => {
      this.running = undefined;
      if (!this.again) return;
      this.again = false;
      this.schedule();
    });
  }

  private async run(seams: LookSeams): Promise<void> {
    const { pass, look, runPass, log } = seams;
    const between = !pass.busy;
    if (between) pass.busy = true;
    try {
      await look();
    } catch (err) {
      log(`the quick look after a herdr event failed: ${String((err as Error)?.message ?? err).split("\n")[0]}`);
    } finally {
      if (between) pass.busy = false;
    }
    if (between && pass.again) runPass();
  }
}
