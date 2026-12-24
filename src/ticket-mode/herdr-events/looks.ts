// @ts-check
/**
 * When the board takes a quick look at its runs, after herdr said something changed (HEY-281). A look follows the first event by `gatherMs` of its {@link LookTiming}, so a burst makes one, and starts at most once in `betweenMs`. Two looks never overlap: an event during one causes one more after it.
 *
 * A LOOK RUNS IN TWO PLACES ONLY. Between passes it holds the pass's `busy`, as a pass does, and a pass asked for meanwhile runs when it ends. While a pass waits for runs to open it runs beside the starts, and the pass does not end
 * before it does. At any other point of a pass it waits for the next of these two moments, because the rest of a pass stops, moves and restarts runs.
 */
import { homedir } from "node:os";
import { herdrSocket } from "../../install/terminal.ts";
import { herdrEvents, type HerdrEvents } from "./subscription.ts";

/** How long after the first event a look starts, and how far apart two looks start at least. */
export type LookTiming = Readonly<{ gatherMs: number; betweenMs: number }>;

const TIMING: LookTiming = { gatherMs: 300, betweenMs: 1_000 };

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
  private lastAt: number;
  private unsubscribe: (() => void) | undefined;
  private readonly events: HerdrEvents | undefined;
  private readonly timing: LookTiming;
  /** When a look last declined a safety prompt, by herdr name: the same dialog, still on screen a moment later, is not declined and counted again. */
  readonly declined = new Map<string, number>();

  constructor(events: HerdrEvents | undefined, timing: LookTiming = TIMING) {
    this.events = events;
    this.timing = timing;
    this.lastAt = -timing.betweenMs;
  }

  fit(seams: LookSeams): void {
    this.seams = seams;
  }

  /** Looks on each change herdr's events tell of, and asks `reconnected` for a pass when they are back after a drop. Does nothing with no events, or when it listens already. */
  listen(reconnected: () => void): void {
    this.unsubscribe ??= this.events?.({
      changed: () => this.changed(),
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
  changed(): void {
    if (!this.passed) return;
    if (this.running !== undefined) this.again = true;
    else this.schedule();
  }

  /** A pass has ended: a look that waited for one runs now. */
  passEnded(): void {
    this.passed = true;
    this.resume();
  }

  /** Waits for `starts`, runs a pass is opening, while looks run beside them, from when `after` has settled if it is given. A pool that hears no events gets `starts` itself back, so its pass takes not one turn more. */
  beside<T>(starts: Promise<T>, after?: Promise<unknown>): Promise<T> {
    if (this.events === undefined) return starts;
    if (after !== undefined) return Promise.allSettled([after]).then(() => this.beside(starts));
    this.starting += 1;
    this.resume();
    return starts.finally(() => this.startsEnded());
  }

  private async startsEnded(): Promise<void> {
    this.starting -= 1;
    if (this.starting === 0) await this.running;
  }

  private resume(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== undefined || this.seams === undefined) return;
    const wait = Math.max(this.timing.gatherMs, this.lastAt + this.timing.betweenMs - performance.now());
    this.timer = setTimeout(() => this.fire(), wait);
    this.timer.unref();
  }

  private fire(): void {
    this.timer = undefined;
    const { seams } = this;
    if (seams === undefined) return;
    if (seams.pass.busy && this.starting === 0) return void (this.waiting = true);
    this.lastAt = performance.now();
    this.running = this.run(seams).finally(() => this.ran());
  }

  private ran(): void {
    this.running = undefined;
    if (!this.again) return;
    this.again = false;
    this.schedule();
  }

  private async run(seams: LookSeams): Promise<void> {
    const { pass, look, runPass, log } = seams;
    const isBetweenPasses = !pass.busy;
    pass.busy = true;
    await look().catch((err: unknown) => log(`the quick look after a herdr event failed: ${String((err as Error)?.message ?? err).split("\n")[0]}`));
    if (!isBetweenPasses) return;
    pass.busy = false;
    if (pass.again) runPass();
  }
}

/** What of a pool's dependencies says which events it hears. */
type Heard = Readonly<{ herdrEvents?: HerdrEvents; lookTiming?: LookTiming; herdr?: unknown; herdrAsync?: unknown; settings: Readonly<{ herdrSession: string }> }>;

/**
 * The quick looks of the pool given `deps`, saying a lost subscription to `log`. The events are the caller's, or those of the board's own herdr session on its socket. `HERDR_SOCKET_PATH` is not used, because it can name
 * another session. A pool given a herdr of its own hears none unless it is given events too.
 */
export function looksOf(deps: Heard, log: (line: string) => void): Looks {
  const isGiven = deps.herdrEvents !== undefined || deps.herdr !== undefined || deps.herdrAsync !== undefined;
  return new Looks(isGiven ? deps.herdrEvents : herdrEvents({ path: herdrSocket(process.env, homedir(), deps.settings.herdrSession), log }), deps.lookTiming);
}
