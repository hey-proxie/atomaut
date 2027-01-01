/**
 * The lines of an outage of GitHub (HEY-503): one warning when its breaker opens, one error when it has been away for {@link OUTAGE_ERROR_MS}, and one line when it answers again. A read the breaker refuses is no
 * error of its own ({@link quietRefusedRead}). The pages' bundle holds this module, so it imports no `node:` module and none of the pool's.
 * @module
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { Level } from "../../lib/text/level-line.types.ts";
import type { BreakerOutage, BreakerState, LimitOutage, OutageClock, OutageLines, OutageSinks, RefusedCall } from "./outage-lines.types.ts";
import type { PoolHold } from "./outside-client.types.ts";
import { iso, lastSaid, limitFor, limitSaid, POOL_NAMES, usedUp } from "./outside-client/refusal-words.ts";

/** How long an outage lasts, from its first failed attempt, before it is an error. */
export const OUTAGE_ERROR_MS = 10 * 60_000;

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

const HELD_OFF = "so it is not asked again until";
const WRITE_NOT_MADE = "so this write was not made";

/** What the breaker's refusal of a read says, which {@link quietRefusedRead} matches: the service's `name`, the `failures` in a row and when it is asked again (`until`, ms since the epoch). PURE. */
export const readRefusalWords = (name: string, failures: number, until: number): string => `${refusedFor(name, failures)}, ${HELD_OFF} ${iso(until)}`;

/** What the breaker's refusal of a write says, by the service's `name` and the `failures` in a row: nothing matches it, so a write that was not made stays an error. PURE. */
export const writeRefusalWords = (name: string, failures: number): string => `${refusedFor(name, failures)}, ${WRITE_NOT_MADE}`;

/** What the refusal of a read of a spent allowance says, of the service `name` and its `hold`, which {@link quietRefusedRead} matches. PURE. */
export const limitReadWords = (name: string, hold: PoolHold): string => `${limitFor(name, hold)}, ${HELD_OFF} ${iso(hold.until)}: ${limitSaid(hold)}`;

/** What the refusal of a write of a spent allowance says, of the service `name` and its `hold`: nothing matches it. PURE. */
export const limitWriteWords = (name: string, hold: PoolHold): string => `${limitFor(name, hold)} until ${iso(hold.until)}, ${WRITE_NOT_MADE}: ${limitSaid(hold)}`;

/** How both refusals of an open breaker begin, naming the service (`name`) and the `failures` in a row. PURE. */
const refusedFor = (name: string, failures: number): string => `${name} is unavailable: ${failures} calls in a row failed`;

const POOLS = Object.values(POOL_NAMES).join("|");
const HELD_WORDS = String.raw`its (?:${POOLS}) limit is reached|GitHub's hourly allowance is used up until \S+ \(the (?:${POOLS}) one\)`;
const REFUSED_READ = new RegExp(String.raw`GitHub is unavailable: (?:\d+ calls in a row failed|${HELD_WORDS}), ${HELD_OFF} `);
const STATES_LEVEL = / level=(?:info|warn|warning|error)$/;

/** The tail of a run or a tracker write that failed (`failure-alerts/error-line.ts`): a failure of its own, whatever it quotes. */
const FAILED_WORK = / error=(?:run-crashed|new-ticket-run-failed|publish-run-failed|reviewer-start-failed|tracker-write-failed|tracker-comment-failed)(?: ticket=\S+)?(?: run=\S+)?$/;

/** `line`, stating that it is info when it quotes a read GitHub's breaker refused, states no level of its own and is not of work that failed. PURE. */
export function quietRefusedRead(line: string): string {
  const words = line.trimEnd();
  return REFUSED_READ.test(words) && !STATES_LEVEL.test(words) && !FAILED_WORK.test(words) ? levelLine(words, "info") : line;
}

/** `words` of work or a read that is not tried again, as the error it is even when it quotes a refused read (HEY-503's Decision): what was lost decides the level. PURE. */
export const lostLine = (words: string): string => levelLine(words, "error");

/** The writer of GitHub's outage lines, on the clock it is given. */
export class GitHubOutageLines implements OutageLines {
  readonly #now: Required<OutageClock>["now"];
  #sinks: OutageSinks | null = null;
  #outage: BreakerOutage | null = null;
  readonly #limits = new Map<string, LimitOutage>();
  #endSaidAt: number | null = null;

  constructor({ now = Date.now }: OutageClock = {}) {
    this.#now = now;
  }

  start(sinks: OutageSinks): void {
    this.#sinks = sinks;
  }

  noted(service: string, state: BreakerState): void {
    if (service !== "github") return;
    if (state.failures === 0) this.#answered();
    else this.#failed(state);
  }

  limited(service: string, pool: string, hold: PoolHold): void {
    if (service !== "github") return;
    const limit = this.#limits.get(pool);
    if (limit === undefined || this.#isOver(limit)) this.#openLimit(pool, hold);
    else limit.until = hold.until;
    this.#sayErrorWhenDue();
  }

  limitEnded(service: string, pool: string): void {
    const limit = this.#limits.get(pool);
    if (service !== "github" || limit === undefined) return;
    this.#limits.delete(pool);
    if (this.#sinks !== null) this.#sayEnd(limit, `${limit.name} calls`);
  }

  refused(service: string, { isWrite, pool = "" }: RefusedCall): void {
    const outage = this.#limits.get(pool) ?? this.#outage;
    if (service !== "github" || outage === null) return;
    if (!isWrite) outage.waited += 1;
    this.#sayErrorWhenDue();
  }

  isOn(service: string): boolean {
    return service === "github" && this.#sinks !== null && this.#goingOn().length > 0;
  }

  isEndSaidSince(service: string, at: number): boolean {
    return service === "github" && this.#endSaidAt !== null && this.#endSaidAt >= at;
  }

  errorSaid(service: string): void {
    if (service !== "github") return;
    for (const outage of [this.#outage, ...this.#limits.values()]) if (outage !== null) outage.isErrorSaid = true;
  }

  #failed(state: BreakerState): void {
    this.#outage ??= { since: this.#now(), isOpen: false, isErrorSaid: false, waited: 0 };
    if (state.isOpen && !this.#outage.isOpen) this.#open(state);
    this.#sayErrorWhenDue();
  }

  #open({ failures, retryMs, last }: BreakerState): void {
    if (this.#outage !== null) this.#outage.isOpen = true;
    const lastCall = last === undefined ? "" : `, ${lastSaid(last)}`;
    this.#say(`GitHub is not answering: ${failures} calls in a row failed${lastCall}, so it is asked again every ${lasted(retryMs)} until it answers`, "warn");
  }

  #openLimit(pool: string, hold: PoolHold): void {
    const name = POOL_NAMES[hold.refusal.pool];
    this.#limits.set(pool, { name, since: this.#now(), until: hold.until, isErrorSaid: false, waited: 0 });
    this.#say(`GitHub is not answering ${name} calls: ${limitSaid(hold)}${untilClause(hold)}`, "warn");
  }

  #answered(): void {
    if (this.#outage?.isOpen === true && this.#sinks !== null) this.#sayEnd(this.#outage);
    this.#outage = null;
  }

  /** Writes the end of `outage`, of all of GitHub's calls or of the `calls` of one allowance. */
  #sayEnd(outage: Pick<BreakerOutage, "since" | "waited">, calls?: string): void {
    this.#endSaidAt = this.#now();
    const what = calls === undefined ? "" : ` ${calls}`;
    this.#say(`GitHub answers${what} again, after ${this.#away(outage)}; ${counted(outage.waited, "read")} waited`, "info");
  }

  /** Whether a limit's hold passed (`until`) so long ago, with no call of it since, that a new one is another outage. */
  #isOver({ until }: LimitOutage): boolean {
    return this.#now() - until > OUTAGE_ERROR_MS;
  }

  #sayErrorWhenDue(): void {
    this.#sayErrors(this.#goingOn().filter(({ since }) => this.#now() - since >= OUTAGE_ERROR_MS));
  }

  sayError(): void {
    this.#sayErrors(this.#goingOn());
  }

  /** The open breaker's outage and each limit still held: one whose hold has passed, and that no call has met again, is not going on. */
  #goingOn(): (BreakerOutage | LimitOutage)[] {
    const held = this.#limits.values().filter(({ until }) => this.#now() < until);
    return this.#outage?.isOpen === true ? [this.#outage, ...held] : [...held];
  }

  #sayErrors(outages: readonly (BreakerOutage | LimitOutage)[]): void {
    if (this.#sinks === null) return;
    const unsaid = outages.filter(({ isErrorSaid }) => !isErrorSaid);
    for (const outage of unsaid) {
      outage.isErrorSaid = true;
      this.#sayUnanswered(outage);
    }
  }

  #sayUnanswered(outage: BreakerOutage | LimitOutage): void {
    const meanwhile = meanwhileOf(this.#sinks?.undone() ?? []);
    this.#say(`GitHub has not answered${callsOf(outage)} for ${this.#away(outage)}, so meanwhile: ${meanwhile}`, "error");
  }

  #away({ since }: Pick<BreakerOutage, "since">): string {
    return lasted(this.#now() - since);
  }

  #say(words: string, level: Level): void {
    this.#sinks?.log(levelLine(words, level));
  }
}

/** Until when the calls of the allowance of `hold` are not made, as the end of its line. PURE. */
const untilClause = (hold: PoolHold): string => (hold.isUsedUp ? `. ${usedUp(hold)}, so they are not made again before then` : `, so they are not made again until ${iso(hold.until)}`);

/** The calls an `outage` is of, as a clause: an allowance's limit names them, and an open breaker's is of them all. PURE. */
const callsOf = (outage: BreakerOutage | LimitOutage): string => ("name" in outage ? ` ${outage.name} calls` : "");

/** What is not being done, by the `undone` the board says. PURE. */
const meanwhileOf = (undone: readonly string[]): string => (undone.length === 0 ? "what reads it or writes to it is not being done" : undone.join("; "));

/** `ms` as seconds under a minute, else as minutes and seconds. PURE. */
function lasted(ms: number): string {
  const seconds = Math.round(ms / MS_PER_SECOND);
  if (seconds < SECONDS_PER_MINUTE) return counted(seconds, "second");
  return `${counted(Math.floor(seconds / SECONDS_PER_MINUTE), "minute")} ${counted(seconds % SECONDS_PER_MINUTE, "second")}`;
}

/** `count` of `unit`, in the singular for one. PURE. */
const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;

/** This thread's lines, which the board starts: the request thread's and a command's stay silent, so one outage is not said twice. */
export const githubOutages: OutageLines = new GitHubOutageLines();
