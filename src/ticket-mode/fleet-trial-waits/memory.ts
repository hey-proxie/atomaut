// @ts-check
/**
 * What one board remembers of its trial waits between passes (HEY-558), in memory only: after a restart a wait that ended meanwhile lapses on its own.
 */
import { log } from "../pool/pool-state.ts";
import type { Registered } from "./index.types.ts";

/** How long nothing is called after the client turned out not to know `trial`, or not to be there. */
export const OFF_FOR_MS = 10 * 60_000;

export class TrialMemory {
  /** The waits the board asked the fleet to record, by ticket. */
  readonly registered = new Map<string, Registered>();
  /** The asks typed into a pane whose `told` has not succeeded. */
  readonly untold = new Set<string>();
  private readonly said = new Set<string>();
  private offUntil = 0;
  private offSaid = false;
  private running = false;

  /** Whether a sync may start at `at`: none is under way and the feature is not off. */
  isIdleAt(at: number): boolean {
    return !this.running && at >= this.offUntil;
  }

  begin(): void {
    this.running = true;
  }

  end(): void {
    this.running = false;
  }

  /** Calls nothing for {@link OFF_FOR_MS} from `at`, and says `why` the first time since the board started. */
  turnOff(at: number, why: string): void {
    this.offUntil = at + OFF_FOR_MS;
    this.registered.clear();
    if (!this.offSaid) log(`fleet trial waits: ${why}, so no holder of an idle trial box is asked`);
    this.offSaid = true;
  }

  /** Logs `line` unless one was said of `about` since it last went well. */
  sayOnce(about: string, line: string): void {
    if (this.said.has(about)) return;
    this.said.add(about);
    log(`fleet trial waits: ${line}`);
  }

  /** `about` went well, so its next failure is said again. */
  wentWell(about: string): void {
    this.said.delete(about);
  }
}
