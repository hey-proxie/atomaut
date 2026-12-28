/**
 * The cores break-check holds while its copies run (HEY-508). An elastic lease is asked for them again before a copy starts, so a check that began on few cores takes more when they come free. A copy keeps what it was
 * given until it ends. While the copies have more than the cores now held, each one that ends is told to the board at once, so the lease falls with it (HEY-526). A fixed lease is never asked, and every copy has the same part of it.
 */
import { SHARE_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import { shareVerb } from "../ticket-mode/jobserver/budget-share-verb.ts";
import type { CommandDependencies, ShareTold } from "../ticket-mode/jobserver/index.types.ts";
import type { AskShare, CopyPart, Freed, HeldCoresSetup, TakePart } from "./held-cores.types.ts";
import { copyShare, heldJobs, shareOfQuota } from "./share.ts";

const ASK_EVERY_MS = 5000;
/** An ask that took longer than this met a board that does not answer, and the next one waits for {@link AFTER_SLOW_MS}. */
const SLOW_MS = 5000;
const AFTER_SLOW_MS = 60_000;
/** One core, as percent. */
const CORE = 100;

/** What takes a copy's part of the cores held, as `setup` says. */
export function heldCoresOf(setup: HeldCoresSetup): TakePart {
  const { environment, copies } = setup;
  if (environment[SHARE_ENV] === undefined) {
    const share = copyShare(environment, copies);
    return async () => ({ ...share, release: () => {} });
  }
  const held = new HeldCores(setup);
  return () => held.take();
}

/** How the board is asked over `dependencies`, by the rules of `budget share`, which says one whole number. */
export const askerOver = (dependencies: CommandDependencies): AskShare => async (running, jobs) => {
  const said: string[] = [];
  await shareVerb({ ...dependencies, out: (line) => void said.push(line), err: () => {} }, { running, ...(jobs === undefined ? {} : { jobs }) });
  return Number(said[0]);
};

/** The most jobs a lease can use, where its `text` of {@link SHARE_ENV} names it. PURE. */
const mostOf = (text: string): number | undefined => (JSON.parse(text) as ShareTold).most;

/** The cores held by an elastic lease, and those of them that running copies have. */
class HeldCores {
  readonly #setup: HeldCoresSetup;
  readonly #ask: AskShare;
  /** The `--jobs` the lease names, which the board is told. A caller's lease with none is told nothing, since the board would keep it as that lease's most after break-check ended. */
  readonly #named: number | undefined;
  /** The most cores break-check takes: those named, else those it started with. */
  readonly #most: number;
  #held: number;
  /** What the running copies have, as percent of one core. */
  #under = 0;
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
    this.#ask = setup.ask ?? askerOver(liveDependencies(environment));
    this.#held = heldJobs(environment);
    this.#named = mostOf(environment[SHARE_ENV]!);
    this.#most = this.#named ?? this.#held;
  }

  take(): Promise<CopyPart> {
    const taken = this.#nextAfter(this.#turn);
    this.#turn = taken;
    return taken;
  }

  async #nextAfter(turn: Promise<unknown>): Promise<CopyPart> {
    await turn;
    return this.#next();
  }

  /** The next copy's part: an equal one of the cores held, at least a core, and no more than is free. With less than a core free, which only a lease that shrank leaves, it waits for a copy to end. */
  async #next(): Promise<CopyPart> {
    await this.#askWhenDue();
    while (CORE * this.#held - this.#under < CORE) {
      await new Promise<void>((freed) => (this.#freed = freed));
      await this.#askWhenDue();
    }
    const equal = Math.max(CORE, Math.floor((CORE * this.#held) / this.#setup.copies));
    return this.#partOf(Math.min(equal, CORE * this.#held - this.#under));
  }

  #partOf(quotaPercent: number): CopyPart {
    this.#under += quotaPercent;
    const release = (): void => {
      const wasOver = this.#under > CORE * this.#held;
      this.#under -= quotaPercent;
      this.#freed?.();
      if (wasOver) this.#isEndUntold = true;
      if (this.#under > 0) this.#turn = this.#askAfter(this.#turn);
    };
    return { ...shareOfQuota(this.#setup.environment, quotaPercent), release };
  }

  async #askAfter(turn: Promise<unknown>): Promise<void> {
    await turn;
    await this.#askWhenDue();
  }

  async #askWhenDue(): Promise<void> {
    const { now = Date.now, everyMs = ASK_EVERY_MS, say } = this.#setup;
    const since = now();
    if (!this.#isDue(since)) return;
    this.#isEndUntold = false;
    const told = this.#under;
    const jobs = Math.min(await this.#ask(Math.ceil(this.#under / CORE), this.#named), this.#most);
    this.#setNextAsk(since, everyMs);
    if (jobs !== this.#held) say(`break-check: holds ${jobs} core${jobs === 1 ? "" : "s"} now (${this.#held} before)`);
    this.#held = jobs;
    await this.#askAgainWhenStale(told);
  }

  /** Note when the board is asked next, after an ask made at `since` that may have been slow: else `everyMs` later. */
  #setNextAsk(since: number, everyMs: number): void {
    const { now = Date.now } = this.#setup;
    this.#isSlow = now() - since > SLOW_MS;
    this.#nextAskAt = this.#isSlow ? now() + AFTER_SLOW_MS : since + everyMs;
  }

  /** A copy that ended while the board was asked, when it was told of copies with `told` percent of a core and they had more than the cores it answered, is told at once too. */
  async #askAgainWhenStale(told: number): Promise<void> {
    if (this.#under >= told || told <= CORE * this.#held) return;
    this.#isEndUntold = true;
    await this.#askWhenDue();
  }

  /** Whether the board is asked at `since`: its time has come, or a copy ended over the cores held and the last answer was not slow. */
  #isDue(since: number): boolean {
    const isToldAtOnce = this.#isEndUntold && !this.#isSlow;
    return isToldAtOnce || since >= this.#nextAskAt;
  }
}
