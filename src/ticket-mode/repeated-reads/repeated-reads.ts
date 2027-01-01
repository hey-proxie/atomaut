/**
 * The level of a read that a sweep asks again by itself (HEY-448). One failure is no error. A read that has failed for {@link FAILING_FOR_AN_ERROR_MS} is one error, which says what is not being done, and one info line when it answers.
 * While a service's calls are all failing, one line stands for every read of it, and not one for each run and repository. The state is in memory: a restarted board starts its ten minutes again.
 * @module
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { CallService } from "../outside-calls/call-outcomes.types.ts";
import { quietRefusedRead } from "../outside-calls/outage-lines.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import type { Failing, Joined, Miss, Outage, ReadsDependencies } from "./repeated-reads.types.ts";

/** How long a read fails, with no answer between, before it is an error. */
export const FAILING_FOR_AN_ERROR_MS = 10 * 60_000;

/** How often a read is asked when its caller does not say: the feedback cadence. */
export const DEFAULT_CADENCE_MS = 180_000;

/** A read not asked for this many times its cadence starts afresh at its next failure. */
const CADENCES_UNTIL_FORGOTTEN = 3;

const SERVICE_NAMES: Readonly<Record<CallService, string>> = { github: "GitHub", linear: "Linear", herdr: "herdr" };

const minutes = (ms: number): string => `${Math.round(ms / 60_000)} minutes`;

export class RepeatedReads {
  readonly #dependencies: ReadsDependencies;
  readonly #failing = new Map<string, Failing>();
  readonly #outages = new Map<CallService, Outage>();

  constructor(dependencies: ReadsDependencies) {
    this.#dependencies = dependencies;
  }

  /** The read `miss` names failed. */
  missed(miss: Miss): void {
    if (isBoardStopping()) return;
    this.#endOutagesAnswered();
    const held = this.#stillAsked(miss.key);
    if (held === undefined) return this.#firstMiss(miss);
    const again = { ...held, miss, askedAt: this.#dependencies.now() };
    const { failing, isOpening } = this.#joinedOutage(again);
    this.#failing.set(miss.key, failing);
    this.#sayIfLong(failing);
    if (isOpening && !this.hasFailedLong(miss.key)) this.#info(miss.words);
  }

  /** The read counted under `key` answered. */
  answered(key: string): void {
    this.#endOutagesAnswered();
    const held = this.#failing.get(key);
    if (held === undefined) return;
    this.#failing.delete(key);
    if (held.isSaid) this.#info(`answers again after ${minutes(this.#dependencies.now() - held.firstAt)}: ${held.miss.words}`);
  }

  #endOutagesAnswered(): void {
    for (const [service, outage] of this.#outages) if (this.#hasAnsweredSince(service, outage.since)) this.#endOutage(service, outage);
  }

  #hasAnsweredSince(service: CallService, at: number): boolean {
    const { ok } = this.#dependencies.calls.lastCalls(service);
    return ok !== undefined && ok > at;
  }

  #endOutage(service: CallService, { since, isSaid }: Outage): void {
    this.#outages.delete(service);
    const joined = this.#inOutageOf(service);
    for (const each of joined) {
      if (isSaid) this.#failing.delete(each.miss.key);
      else this.#failing.set(each.miss.key, { ...each, isInOutage: false });
    }
    const isEndSaid = this.#dependencies.outages?.isEndSaidSince(service, since) === true;
    if (isSaid && !isEndSaid) this.#info(`${SERVICE_NAMES[service]} answers again, after ${minutes(this.#dependencies.now() - since)}`);
  }

  #inOutageOf(service: CallService): Failing[] {
    return this.#failing.values().filter(({ miss, isInOutage }) => miss.service === service && isInOutage).toArray();
  }

  #stillAsked(key: string): Failing | undefined {
    const held = this.#failing.get(key);
    if (held !== undefined && this.#isForgotten(held)) this.#failing.delete(key);
    return this.#failing.get(key);
  }

  #isForgotten({ askedAt, miss }: Failing): boolean {
    return this.#dependencies.now() - askedAt > CADENCES_UNTIL_FORGOTTEN * (miss.everyMs ?? DEFAULT_CADENCE_MS);
  }

  #firstMiss(miss: Miss): void {
    const at = this.#dependencies.now();
    const { failing, isOpening } = this.#joinedOutage({ miss, firstAt: at, askedAt: at, isSaid: false, isInOutage: false });
    this.#failing.set(miss.key, failing);
    if (isOpening || !failing.isInOutage) this.#info(miss.words);
  }

  /** `failing` as part of its service's outage when the service's last call failed, and whether it opens that outage. */
  #joinedOutage(failing: Failing): Joined {
    const { service } = failing.miss;
    if (service === undefined || !this.#isLastCallFailed(service)) return { failing, isOpening: false };
    const isOpening = !this.#outages.has(service);
    if (isOpening) this.#outages.set(service, { since: this.#dependencies.now(), isSaid: false });
    return { failing: { ...failing, isInOutage: true }, isOpening };
  }

  #isLastCallFailed(service: CallService): boolean {
    const { ok, failed } = this.#dependencies.calls.lastCalls(service);
    return failed !== undefined && (ok === undefined || failed > ok);
  }

  #sayIfLong(held: Failing): void {
    const { key, service } = held.miss;
    if (held.isSaid || !this.hasFailedLong(key)) return;
    const outage = service === undefined ? undefined : this.#outages.get(service);
    if (service !== undefined && outage !== undefined && !this.#hasAnsweredSince(service, held.firstAt)) return this.#sayOutage(service, outage);
    if (this.#isSaidByOutageLines(held)) return this.#sayHeld(held);
    this.#failing.set(key, { ...held, isSaid: true });
    this.#error(`${held.miss.words}; it has failed for ${minutes(this.#dependencies.now() - held.firstAt)}`);
  }

  /** Whether the read is refused by an outage the outage lines say themselves: its `words` quote the refusal, and their outage of its `service` is going on. */
  #isSaidByOutageLines({ miss: { service, words } }: Failing): boolean {
    return service !== undefined && this.#dependencies.outages?.isOn(service) === true && quietRefusedRead(words) !== words;
  }

  /** The error of a read that is `held` off is the outage lines' one, not its own. */
  #sayHeld(held: Failing): void {
    this.#failing.set(held.miss.key, { ...held, isSaid: true });
    this.#dependencies.outages?.sayError();
  }

  /** Whether the read counted under `key` has failed for long enough to be an error. */
  hasFailedLong(key: string): boolean {
    const held = this.#failing.get(key);
    return held !== undefined && this.#dependencies.now() - held.firstAt >= FAILING_FOR_AN_ERROR_MS;
  }

  #sayOutage(service: CallService, outage: Outage): void {
    if (outage.isSaid) return;
    const lines = this.#dependencies.outages;
    this.#outages.set(service, { ...outage, isSaid: true });
    if (lines?.isOn(service) === true) return lines.sayError();
    lines?.errorSaid(service);
    this.#error(`${SERVICE_NAMES[service]} has not answered for ${minutes(this.#dependencies.now() - outage.since)}, so meanwhile: ${this.undoneOf(service).join("; ")}`);
  }

  /** What is not being done while `service` is away, each thing once. */
  undoneOf(service: CallService): string[] {
    return [...new Set(this.#inOutageOf(service).filter((each) => !this.#isForgotten(each)).map(({ miss }) => miss.undone))];
  }

  #info(words: string): void {
    this.#dependencies.log(levelLine(words, "info"));
  }

  #error(words: string): void {
    this.#dependencies.log(levelLine(words, "error"));
  }
}
