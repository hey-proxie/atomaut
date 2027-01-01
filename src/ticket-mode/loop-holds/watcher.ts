// @ts-check
/**
 * Names what holds this thread (HEY-490). A repeated look finds a hold by how long it has been since the last one, since Node's delay histogram gives no time for one, and Node's sampled CPU profile says how long the
 * thread was busy in that time and what ran. The line is said at most once a minute, and every hold is counted.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { levelLine } from "../../lib/text/level-line.ts";
import { busyTally } from "../board-use/busy-tally.ts";
import type { CpuProfile, HeldStretch, Hold, HoldWatcher, Look, StopTicks, Tick, Unsaid, WatcherDependencies, WatcherParts } from "./loop-holds.types.ts";
import { idleIn, runningIn } from "./naming.ts";
import { inspectorSampler } from "./sampler.ts";

/** How often the thread is looked at, in ms. */
export const TICK_MS = 100;
/** The thread busy for longer than this, in ms, is a hold. */
export const HELD_OVER_MS = 1000;
/** The least time between two lines, in ms. */
export const LINE_EVERY_MS = 60_000;
/** How often the profile starts again, so that it does not grow, in ms. */
export const RESTART_MS = 600_000;
const US_PER_MS = 1000;
const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const NO_PROFILE = "a task the profiler gave no profile of";
const NOTHING_UNSAID: Unsaid = { count: 0, longestMs: 0 };

/**
 * Watches this thread for holds over {@link HELD_OVER_MS}, counting each in the record and saying them.
 * @param dependencies the name the line starts with, the record, and what a test gives in place of Node's own
 */
export function startHoldWatcher(dependencies: WatcherDependencies): HoldWatcher {
  const watcher = new Watcher(partsOf(dependencies));
  dependencies.record.watch();
  const started = watcher.startProfile();
  const stopTicks = watcher.parts.repeat(() => watcher.tick(), TICK_MS);
  return { started, stop: stopTicks };
}

function partsOf(dependencies: WatcherDependencies): WatcherParts {
  const parts = { sampler: inspectorSampler(), now: () => performance.now(), wall: Date.now, cpu: () => process.threadCpuUsage(), repeat: unrefInterval,
    err: (line: string) => process.stderr.write(line), root: CHECKOUT, ...dependencies };
  return { tally: busyTally(parts), ...parts };
}

function unrefInterval(run: Tick, ms: number): StopTicks {
  const timer = setInterval(() => void run(), ms);
  timer.unref();
  return () => clearInterval(timer);
}

class Watcher {
  readonly parts: WatcherParts;
  #last: Look;
  #profileSince: number;
  #isBusy = false;
  #lineAt: number | null = null;
  #unsaid = NOTHING_UNSAID;

  constructor(parts: WatcherParts) {
    this.parts = parts;
    this.#last = this.#look();
    this.#profileSince = this.#last.at;
  }

  /** One look, unless the last is still being read. It never rejects: measuring is not worth ending the board for. */
  async tick(): Promise<void> {
    if (this.#isBusy) return;
    await this.#attendBusy();
  }

  async #attendBusy(): Promise<void> {
    try {
      this.#isBusy = true;
      await this.#attend();
    } catch {
      // This hold goes unsaid; the next look starts from this one.
    } finally {
      this.#isBusy = false;
    }
  }

  /** What one look does. What it takes itself, reading and restarting the profile, is not counted as a hold. */
  async #attend(): Promise<void> {
    const last = this.#last;
    const look = this.#look();
    this.#last = look;
    const isHeld = look.at - last.at > HELD_OVER_MS;
    const isStale = look.at - this.#profileSince >= RESTART_MS;
    if (isHeld) await this.#held(last, look);
    else if (isStale) await this.#restart();
    if (isHeld || isStale) this.#last = this.#look();
  }

  #look(): Look {
    return { at: this.parts.now(), cpu: this.parts.cpu() };
  }

  /** A `look` this long after the `last` may end a hold. The timer alone cannot tell how much of its own 100 ms the thread was busy for, so the profile says how much was idle. */
  async #held(last: Look, look: Look): Promise<void> {
    const cpuMs = (look.cpu.user + look.cpu.system - last.cpu.user - last.cpu.system) / US_PER_MS;
    const stretch = { since: last.at, until: look.at, askedAt: this.parts.now() };
    const profile = await this.#restart();
    const hold = this.#holdIn(profile, stretch);
    if (hold.ms <= HELD_OVER_MS) return;
    this.parts.record.add(hold);
    this.#say(hold, Math.round(cpuMs));
  }

  /** Ends the profile and starts the next one. */
  async #restart(): Promise<CpuProfile | null> {
    const profile = await this.#stopProfile();
    await this.startProfile();
    if (profile !== null) this.#tally(profile);
    return profile;
  }

  #tally(profile: CpuProfile): void {
    try {
      this.parts.tally(profile);
    } catch {
      // A profile that cannot be read is left out of the tally; its hold is still counted.
    }
  }

  async #stopProfile(): Promise<CpuProfile | null> {
    try {
      return await this.parts.sampler.stop();
    } catch {
      return null;
    }
  }

  async startProfile(): Promise<void> {
    this.#profileSince = this.parts.now();
    await this.#tryStart();
  }

  async #tryStart(): Promise<void> {
    try {
      await this.parts.sampler.start();
    } catch {
      // A hold is still counted; its line says the profiler gave nothing.
    }
  }

  /** How long the thread was busy in the `held` stretch, and what ran. The `profile` ends when it was asked for, so the stretch is placed by how long before that it was. */
  #holdIn(profile: CpuProfile | null, held: HeldStretch): Hold {
    const { since, until, askedAt } = held;
    if (profile === null) return { ms: Math.round(until - since - TICK_MS), running: NO_PROFILE };
    const inProfile = (at: number): number => profile.endTime - (askedAt - at) * US_PER_MS;
    const stretch = { from: inProfile(since), to: inProfile(until) };
    return { ms: Math.round(until - since - idleIn(profile, stretch) / US_PER_MS), running: runningIn(profile, stretch, this.parts.root) };
  }

  #say(hold: Hold, cpuMs: number): void {
    const at = this.parts.wall();
    if (this.#lineAt !== null && at - this.#lineAt < LINE_EVERY_MS) return this.#keepUnsaid(hold.ms);
    this.parts.err(this.#lineOf(hold, cpuMs));
    this.#lineAt = at;
    this.#unsaid = NOTHING_UNSAID;
  }

  #keepUnsaid(ms: number): void {
    const { count, longestMs } = this.#unsaid;
    this.#unsaid = { count: count + 1, longestMs: Math.max(longestMs, ms) };
  }

  #lineOf({ ms, running }: Hold, cpuMs: number): string {
    const { count, longestMs } = this.#unsaid;
    const more = count === 0 ? "" : `, and ${count} more since the last line, the longest ${longestMs} ms`;
    return `${levelLine(`${this.parts.name}: the board thread was held ${ms} ms (cpu ${cpuMs} ms), in ${running}${more}`, "info")}\n`;
  }
}
