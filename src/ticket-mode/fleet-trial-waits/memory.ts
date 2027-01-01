// @ts-check
/**
 * What one board remembers of its trial waits between passes (HEY-558), in memory only: after a restart a wait that ended meanwhile lapses on its own.
 */
import { log } from "../pool/pool-state.ts";
import type { Registered } from "./index.types.ts";

/** How long a call is left alone after the client turned out not to know it, or not to be there. */
export const OFF_FOR_MS = 10 * 60_000;
/** The least time between two calls for the fleet's notices. */
export const NOTICES_EVERY_MS = 60_000;

export class TrialMemory {
  /** The waits the board asked the fleet to record, by ticket. */
  readonly registered = new Map<string, Registered>();
  /** The asks typed into a pane whose `told` has not succeeded. */
  readonly untold = new Set<string>();
  private readonly said = new Set<string>();
  private offUntil = 0;
  private noticesDueAt = 0;
  private readonly saidOff = new Set<string>();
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

  /** Calls nothing for {@link OFF_FOR_MS} from `at`. */
  turnOff(at: number): void {
    this.offUntil = at + OFF_FOR_MS;
  }

  areNoticesDue(at: number): boolean {
    return at >= this.noticesDueAt;
  }

  noticesCalled(at: number): void {
    this.noticesDueAt = at + NOTICES_EVERY_MS;
  }

  /** Asks for no notices for {@link OFF_FOR_MS} from `at`; the box waits are not touched. */
  turnNoticesOff(at: number): void {
    this.noticesDueAt = at + OFF_FOR_MS;
  }

  /** Logs `line`, which says why something is off, once since the board started. */
  sayOff(line: string): void {
    if (!this.saidOff.has(line)) log(`fleet trial waits: ${line}`);
    this.saidOff.add(line);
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
