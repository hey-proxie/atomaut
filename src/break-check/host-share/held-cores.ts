/**
 * The cores break-check holds while its copies run (HEY-508). An elastic lease is asked for them again before a copy starts, so a check that began on few cores takes more when they come free. A copy keeps what it was
 * given until it ends. While the copies have more than the cores now held, each one that ends is told to the board at once, so the lease falls with it (HEY-526). A fixed lease is never asked, and every copy has the same part of it.
 * While the copies only wait (HEY-533), each new one takes one core without waiting for a free one, and the board is told the cores that cover what they use, not their quotas.
 */
import { SHARE_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import type { CommandDependencies, ShareTold } from "../../ticket-mode/jobserver/index.types.ts";
import { liveDependencies } from "../../ticket-mode/jobserver/live-dependencies.ts";
import { shareVerb } from "../../ticket-mode/jobserver/share/budget-share-verb.ts";
import type { AskShare, CopyKind, CopyPart, Cover, Freed, Held, HeldCoresSetup } from "./held-cores.types.ts";
import { copyShare, heldJobs, shareOfQuota } from "./share.ts";

const ASK_EVERY_MS = 5000;
/** An ask that took longer than this met a board that does not answer, and the next one waits for {@link AFTER_SLOW_MS}. */
const SLOW_MS = 5000;
const AFTER_SLOW_MS = 60_000;
/** One core, as percent. */
const CORE = 100;

/** The cores held as `setup` says: what takes a copy's part of them, and what is told how the copies use them. */
export function heldBy(setup: HeldCoresSetup): Held {
  const held = new HeldCores(setup);
  return { take: (kind) => held.take(kind), cores: () => held.cores, room: () => held.room, look: (cover) => held.look(cover), shrink: () => held.shrink(), settle: () => held.settle() };
}

/** How the board is asked over `dependencies`, by the rules of `budget share`, which says one whole number. */
export const askerOver = (dependencies: CommandDependencies): AskShare => async (running, jobs) => {
  const said: string[] = [];
  await shareVerb({ ...dependencies, out: (line) => void said.push(line), err: () => {} }, { running, ...(jobs !== undefined && { jobs }) });
  return Number(said[0]);
};

/** The most jobs a lease can use, where its `text` of {@link SHARE_ENV} names it. PURE. */
const mostOf = (text: string): number | undefined => (JSON.parse(text) as ShareTold).most;

/** The cores held by a lease, and those of them that running copies have. */
class HeldCores {
  readonly #setup: HeldCoresSetup;
  /** Null for a fixed lease, which is never asked. */
  readonly #ask: AskShare | null;
  /** What the copies take of the lease while they only wait, or null while they do not. */
  #cover: Cover | null = null;
  /** The ask under way, which a second one joins. */
  #asking: Promise<void> | undefined;
  /** The `--jobs` the lease names, which the board is told. A caller's lease with none is told nothing, since the board would keep it as that lease's most after break-check ended. */
  readonly #named: number | undefined;
  /** The most cores break-check takes: those named, else those it started with. */
  readonly #most: number;
  #held: number;
  /** What the running copies have, as percent of one core, and of that what further ones have. */
  #under = 0;
  #furtherUnder = 0;
  /** The cores the board last gave when told the named `--jobs`: what the lease has room for, whatever was given back since. */
  #room: number;
  /** The `--jobs` last told. */
  #toldJobs: number | undefined;
  #nextAskAt = 0;
  /** The last ask was slow, so nothing is asked before its time. */
  #isSlow = false;
  /** A copy ended while the copies had more than the cores held, which the board is told at once (HEY-526). */
  #isEndUntold = false;
  /** Takes go one at a time, so two copies never take the same free core. */
  #turn: Promise<unknown> = Promise.resolve();
  #freed: Freed | undefined;

  constructor(setup: HeldCoresSetup) {
    const { environment } = setup;
    this.#setup = setup;
    const told = environment[SHARE_ENV];
    this.#ask = told === undefined ? null : (setup.ask ?? askerOver(liveDependencies(environment)));
    this.#held = heldJobs(environment);
    this.#named = told === undefined ? undefined : mostOf(told);
    this.#most = this.#named ?? this.#held;
    this.#room = this.#held;
    this.#toldJobs = this.#named;
  }

  get cores(): number {
    return this.#held;
  }

  get room(): number {
    return this.#room;
  }

  /** Wait for the ask under way, and tell the board the named `--jobs` again where it was last told fewer: it keeps that as the lease's most, which outlives break-check in a caller's lease. */
  async settle(): Promise<void> {
    await this.#asking;
    if (this.#ask !== null && this.#toldJobs !== this.#named) await this.#ask(0, this.#named);
  }

  /**
   * Ask the lease down to 1 core, before the check parks it to give way (HEY-575): the board books a parked lease again with what it had. The next ask names the whole `--jobs` again. A fixed lease, or one that named
   * no `--jobs`, is told nothing.
   */
  async shrink(): Promise<void> {
    await this.#asking;
    if (this.#ask === null || this.#named === undefined) return;
    this.#cover = null;
    this.#toldJobs = 1;
    this.#hold(Math.min(await this.#ask(0, 1), this.#most));
    this.#nextAskAt = 0;
    this.#isSlow = false;
  }

  take(kind: CopyKind = "first"): Promise<CopyPart> {
    const taken = this.#nextAfter(this.#turn, kind);
    this.#turn = taken;
    return taken;
  }

  /** Note that the copies only wait and what they take as `cover`, or that they do not, and ask the board when that is due. */
  async look(cover: Cover | null): Promise<void> {
    this.#cover = cover;
    if (cover !== null) this.#freed?.();
    if (this.#under > 0) await this.#askWhenDue();
  }

  async #nextAfter(turn: Promise<unknown>, kind: CopyKind): Promise<CopyPart> {
    await turn;
    return this.#next(kind);
  }

  /**
   * The next copy's part, for a copy of `kind`. While the copies only wait it is one core, free or not. Else it is an equal one of the cores held, at least a core, or one core for a further copy, and no more
   * than is free. With less than that free, which only a lease that shrank or further copies leave, it waits for a copy to end.
   */
  async #next(kind: CopyKind): Promise<CopyPart> {
    await this.#askWhenDue();
    while (this.#isShort(kind)) {
      await new Promise<void>((freed) => (this.#freed = freed));
      await this.#askWhenDue();
    }
    if (this.#cover !== null) return this.#partOf(CORE, kind);
    return this.#partOf(Math.min(kind === "further" ? CORE : this.#equalPart(), CORE * this.#held - this.#under), kind);
  }

  /** Whether a copy of `kind` has to wait for a core. An equal part of a fixed lease can be under a core, and then that is all a copy waits for. */
  #isShort(kind: CopyKind): boolean {
    const least = kind === "first" && this.#ask === null ? Math.min(CORE, this.#equalPart()) : CORE;
    return this.#cover === null && CORE * this.#held - this.#under < least;
  }

  #equalPart(): number {
    const equal = Math.floor((CORE * this.#held) / this.#setup.copies);
    return this.#ask === null ? copyShare(this.#setup.environment, this.#setup.copies).quotaPercent : Math.max(CORE, equal);
  }

  #partOf(quotaPercent: number, kind: CopyKind): CopyPart {
    const further = kind === "further" ? quotaPercent : 0;
    this.#under += quotaPercent;
    this.#furtherUnder += further;
    const release = (): void => this.#release(quotaPercent, further);
    return { ...shareOfQuota(this.#setup.environment, quotaPercent), release };
  }

  /** A copy of `quotaPercent` ended, `further` of which was a further one's. */
  #release(quotaPercent: number, further: number): void {
    const wasOver = this.#used() > CORE * this.#held;
    this.#under -= quotaPercent;
    this.#furtherUnder -= further;
    this.#freed?.();
    if (wasOver) this.#isEndUntold = true;
    if (this.#under > 0 && this.#ask !== null) this.#turn = this.#askAfter(this.#turn);
  }

  /** What counts against the cores held, as percent of one core: the cores that cover copies that only wait, else their quotas, of which further copies never count above the cores held. */
  #used(): number {
    if (this.#cover !== null) return CORE * this.#cover.cores;
    return Math.max(this.#under - this.#furtherUnder, Math.min(this.#under, CORE * this.#held));
  }

  async #askAfter(turn: Promise<unknown>): Promise<void> {
    await turn;
    await this.#askWhenDue();
  }

  async #askWhenDue(): Promise<void> {
    this.#asking ??= this.#askThenForget();
    await this.#asking;
  }

  async #askThenForget(): Promise<void> {
    try {
      await this.#askNowIfDue();
    } finally {
      this.#asking = undefined;
    }
  }

  async #askNowIfDue(): Promise<void> {
    const { now = Date.now, everyMs = ASK_EVERY_MS } = this.#setup;
    const since = now();
    if (this.#ask === null || !this.#isDue(since)) return;
    this.#isEndUntold = false;
    const told = this.#used();
    const jobs = await this.#askTelling(this.#ask);
    this.#setNextAsk(since, everyMs);
    this.#hold(jobs);
    await this.#askAgainWhenStale(told);
  }

  /** Tell the board by `ask` what the copies take and can use, and answer the cores it gives, which are the lease's room when it was told the whole `--jobs`. */
  async #askTelling(ask: AskShare): Promise<number> {
    this.#toldJobs = this.#jobsToTell();
    const isWhole = this.#toldJobs === this.#named;
    const jobs = Math.min(await ask(this.#runningToTell(), this.#toldJobs), this.#most);
    if (isWhole) this.#room = jobs;
    return jobs;
  }

  /** Hold `jobs` cores from now on, saying so when that is another number, and wake a copy that waits for one. */
  #hold(jobs: number): void {
    if (jobs === this.#held) return;
    this.#setup.say(`break-check: holds ${jobs} core${jobs === 1 ? "" : "s"} now (${this.#held} before)`);
    this.#held = jobs;
    this.#freed?.();
  }

  #runningToTell(): number {
    return Math.min(Math.ceil(this.#used() / CORE), this.#cover === null ? Infinity : this.#held);
  }

  /** The `--jobs` named, or the cores that cover the copies when nothing more can be started on the rest. A lease that named none is told none. */
  #jobsToTell(): number | undefined {
    if (this.#named === undefined || this.#cover?.isAllItCanUse !== true) return this.#named;
    return Math.min(this.#cover.cores, this.#room);
  }

  /** Note when the board is asked next, after an ask made at `since` that may have been slow: else `everyMs` later. */
  #setNextAsk(since: number, everyMs: number): void {
    const { now = Date.now } = this.#setup;
    this.#isSlow = now() - since > SLOW_MS;
    this.#nextAskAt = this.#isSlow ? now() + AFTER_SLOW_MS : since + everyMs;
  }

  /** A copy that ended while the board was asked, when it was told of copies with `told` percent of a core and they had more than the cores it answered, is told at once too. */
  async #askAgainWhenStale(told: number): Promise<void> {
    if (this.#used() >= told || told <= CORE * this.#held) return;
    this.#isEndUntold = true;
    await this.#askNowIfDue();
  }

  /** Whether the board is asked at `since`: its time has come, or a copy ended over the cores held and the last answer was not slow. */
  #isDue(since: number): boolean {
    const isToldAtOnce = this.#isEndUntold && !this.#isSlow;
    return isToldAtOnce || since >= this.#nextAskAt;
  }
}
