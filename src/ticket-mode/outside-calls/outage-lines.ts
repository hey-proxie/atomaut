/**
 * The lines of an outage of GitHub (HEY-503): one warning when its breaker opens, one error when it has been away for {@link OUTAGE_ERROR_MS}, and one line when it answers again. A read the breaker refuses is no
 * error of its own ({@link quietRefusedRead}). The pages' bundle holds this module, so it imports no `node:` module and none of the pool's.
 * @module
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { Level } from "../../lib/text/level-line.types.ts";
import type { BreakerOutage, BreakerState, OutageLines, OutageSinks, OutageClock, RefusedCall } from "./outage-lines.types.ts";

/** How long an outage lasts, from its first failed attempt, before it is an error. */
export const OUTAGE_ERROR_MS = 10 * 60_000;

const MS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;

const HELD_OFF = "so it is not asked again until";
const WRITE_NOT_MADE = "so this write was not made";

/** What the breaker's refusal of a read says, which {@link quietRefusedRead} matches: the service's `name`, the `failures` in a row and when it is asked again (`until`, ms since the epoch). PURE. */
export const readRefusalWords = (name: string, failures: number, until: number): string => `${refusedFor(name, failures)}, ${HELD_OFF} ${new Date(until).toISOString()}`;

/** What the breaker's refusal of a write says, by the service's `name` and the `failures` in a row: nothing matches it, so a write that was not made stays an error. PURE. */
export const writeRefusalWords = (name: string, failures: number): string => `${refusedFor(name, failures)}, ${WRITE_NOT_MADE}`;

/** How both refusals begin, naming the service (`name`) and the `failures` in a row. PURE. */
const refusedFor = (name: string, failures: number): string => `${name} is unavailable: ${failures} calls in a row failed`;

const REFUSED_READ = new RegExp(String.raw`GitHub is unavailable: \d+ calls in a row failed, ${HELD_OFF} `);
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

  refused(service: string, { isWrite }: RefusedCall): void {
    if (service !== "github" || this.#outage === null) return;
    if (!isWrite) this.#outage.waited += 1;
    this.#sayErrorWhenDue();
  }

  isOn(service: string): boolean {
    return service === "github" && this.#sinks !== null && this.#outage?.isOpen === true;
  }

  isEndSaidSince(service: string, at: number): boolean {
    return service === "github" && this.#endSaidAt !== null && this.#endSaidAt >= at;
  }

  errorSaid(service: string): void {
    if (service === "github" && this.#outage !== null) this.#outage.isErrorSaid = true;
  }

  #failed(state: BreakerState): void {
    this.#outage ??= { since: this.#now(), isOpen: false, isErrorSaid: false, waited: 0 };
    if (state.isOpen && !this.#outage.isOpen) this.#open(state);
    this.#sayErrorWhenDue();
  }

  #open({ failures, retryMs }: BreakerState): void {
    if (this.#outage !== null) this.#outage.isOpen = true;
    this.#say(`GitHub is not answering: ${failures} calls in a row failed, so it is asked again every ${lasted(retryMs)} until it answers`, "warn");
  }

  #answered(): void {
    if (this.#outage?.isOpen === true && this.#sinks !== null) this.#sayEnd(this.#outage);
    this.#outage = null;
  }

  #sayEnd(outage: BreakerOutage): void {
    this.#endSaidAt = this.#now();
    this.#say(`GitHub answers again, after ${this.#away(outage)}; ${counted(outage.waited, "read")} waited`, "info");
  }

  #sayErrorWhenDue(): void {
    if (this.#outage?.isOpen === true && this.#now() - this.#outage.since >= OUTAGE_ERROR_MS) this.sayError();
  }

  sayError(): void {
    if (this.#outage === null || this.#sinks === null || this.#outage.isErrorSaid) return;
    this.#outage.isErrorSaid = true;
    const undone = this.#sinks.undone();
    const meanwhile = undone.length === 0 ? "what reads it or writes to it is not being done" : undone.join("; ");
    this.#say(`GitHub has not answered for ${this.#away(this.#outage)}, so meanwhile: ${meanwhile}`, "error");
  }

  #away({ since }: BreakerOutage): string {
    return lasted(this.#now() - since);
  }

  #say(words: string, level: Level): void {
    this.#sinks?.log(levelLine(words, level));
  }
}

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
