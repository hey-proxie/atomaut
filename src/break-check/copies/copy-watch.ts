/**
 * The looks at the running copies of a break check (HEY-533): while they only wait, more copies start on the same lease, and the cores they cannot use are given back. When they compute again no further one starts,
 * and none is stopped. It also notes how long each run of the tests waited, and which ran beside more copies than cores.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import type { Cover } from "../host-share/held-cores.types.ts";
import type { Team } from "../trials.types.ts";
import type { Ending, Look } from "./copy-use.types.ts";
import type { Crowding, Leave, RunWait, ScopeWatch, WatchSetup } from "./copy-watch.types.ts";
import { coresFor, coverOf, LOOKS_TO_WAIT, lowLooksAfter, mayRunOf, mostCopies } from "./more-copies.ts";

const NOT_CROWDED: Crowding = { isCrowded: false };

export class CopyWatch implements ScopeWatch {
  readonly #setup: WatchSetup;
  /** The test files of each running scope. */
  readonly #files = new Map<string, readonly string[]>();
  /** The scopes that ran beside more copies than cores held at some look. */
  readonly #beside = new Set<string>();
  readonly #waits = new Map<string, RunWait>();
  #team: Team | undefined;
  #lowLooks = 0;
  #mayRun = 0;
  #isSaid = false;
  #isLooking = false;
  #isLeft = false;
  /** No further copy can be made. */
  #isRefused = false;

  constructor(setup: WatchSetup) {
    this.#setup = setup;
  }

  /** Look at the copies of `team` from now on; the answer ends the looks. */
  join(team: Team): Leave {
    this.#team = team;
    const { every, everyMs } = this.#setup;
    const stop = every(everyMs, () => void this.#lookOrSay());
    return () => {
      this.#isLeft = true;
      stop();
    };
  }

  /** Note that no further copy can be made. */
  refuse(): void {
    this.#isRefused = true;
  }

  async #lookOrSay(): Promise<void> {
    const looked = await attemptAsync(() => this.look());
    if (!looked.ok) this.#setup.say(`break-check: the copies could not be looked at: ${messageOf(looked.error)}`);
  }

  /** Whether a further copy may go on: the copies wait, and no more run than may. */
  isWanted(): boolean {
    return this.#isWaiting() && present(this.#team, "the team whose copies are watched").live() <= this.#mayRun;
  }

  started(scope: string, files: readonly string[]): void {
    this.#files.set(scope, files);
    this.#setup.use.started(scope);
  }

  ended(scope: string, { isMemoryStopped }: Ending): Crowding {
    const { overMs, waitedMs, stalledMs } = this.#setup.use.ended(scope, { isMemoryStopped });
    const files = this.#files.get(scope) ?? [];
    this.#files.delete(scope);
    const wasBeside = this.#beside.delete(scope);
    return overMs === 0 ? NOT_CROWDED : this.#crowdingOf({ files, waitedMs, overMs }, wasBeside && stalledMs >= overMs / 2);
  }

  #crowdingOf(wait: RunWait, isCrowded: boolean): Crowding {
    this.#noteWait(wait);
    return { isCrowded };
  }

  /** The longest wait seen of the runs of each set of test files. */
  waits(): RunWait[] {
    return this.#waits.values().toArray();
  }

  #noteWait(wait: RunWait): void {
    const key = wait.files.join("\n");
    if ((this.#waits.get(key)?.waitedMs ?? -1) < wait.waitedMs) this.#waits.set(key, wait);
  }

  /** One look: what the copies use, and from that how many may run and what they take of the lease. A look while one is under way is left out. */
  async look(): Promise<void> {
    if (this.#isLooking) return;
    this.#isLooking = true;
    const seen = await this.#read();
    if (!this.#isLeft) await this.#judge(seen);
  }

  /** What the copies use. Only the reading holds off the next look: an ask of a slow board must not make that one late. */
  async #read(): Promise<Look | null> {
    try {
      return await this.#setup.use.look();
    } finally {
      this.#isLooking = false;
    }
  }

  #isWaiting(): boolean {
    return this.#lowLooks >= LOOKS_TO_WAIT;
  }

  /** What `seen`, one look, says of the copies. A look that says nothing takes the one before it with it, and leaves waiting copies waiting. */
  async #judge(seen: Look | null): Promise<void> {
    if (seen === null) {
      if (!this.#isWaiting()) this.#lowLooks = 0;
      return;
    }
    if (seen.scopes.length === 0) return;
    if (seen.scopes.length > this.#setup.held.cores()) for (const scope of seen.scopes) this.#beside.add(scope);
    const room = this.#setup.held.room();
    this.#lowLooks = lowLooksAfter(this.#lowLooks, seen.demand, room);
    await (this.#isWaiting() ? this.#whileWaiting(seen, room) : this.#whileComputing());
  }

  async #whileComputing(): Promise<void> {
    this.#mayRun = 0;
    if (this.#isSaid) this.#setup.say("break-check: the copies compute again: no more than the cores held");
    this.#isSaid = false;
    await this.#setup.held.look(null);
  }

  /** What the look `seen` leads to while the copies wait. `held` is the lease's room, not what is left after cores were given back: judged against that, the copies would compute and wait by turns. */
  async #whileWaiting(seen: Look, held: number): Promise<void> {
    const { use, bookedBytesPerCore, say } = this.#setup;
    const found = { running: seen.scopes.length, demand: seen.demand, held, mostBytes: use.mostBytes, bookedBytesPerCore };
    this.#mayRun = mayRunOf(found);
    if (!this.#isSaid && this.#mayRun > found.running) {
      say(`break-check: the copies mostly wait (${seen.demand.toFixed(1)} of ${held} cores): up to ${this.#mayRun} at once now`);
      this.#isSaid = true;
    }
    this.#addCopies();
    await this.#setup.held.look(this.#coverOf(seen, found));
  }

  /** Start as many further copies as may run and have a fault waiting. */
  #addCopies(): void {
    const team = this.#team;
    if (team === undefined || this.#isRefused) return;
    const more = Math.min(this.#mayRun - team.live(), team.waiting());
    for (let count = 0; count < more; count++) team.add();
  }

  /** What the copies take of the lease by the look `seen` and what was `found` in it: nothing more can be started when no fault waits, or no more copies fit. While faults wait, the cores that carry the running copies stay. */
  #coverOf(seen: Look, found: Parameters<typeof mayRunOf>[0]): Cover {
    const waiting = this.#team?.waiting() ?? 0;
    const isAllItCanUse = this.#isRefused || waiting === 0 || (this.#team?.live() ?? 0) >= mostCopies(found);
    const needed = coverOf({ demand: seen.demand, bytes: seen.bytes, bookedBytesPerCore: found.bookedBytesPerCore });
    return { cores: waiting > 0 ? Math.max(needed, coresFor(found)) : needed, isAllItCanUse };
  }
}
