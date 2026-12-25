// @ts-check
/** What a write that must answer in time knows of the calls it is making (HEY-272). `createOutsideClient` notes each call made inside a {@link watched} scope, and the keeper asks: the answer "not yet" names Linear only from that, and whether a failed write is tried again is read from the last call's failure, never from the wording of an answer. */
import { AsyncLocalStorage } from "node:async_hooks";
import type { CallFailure, WatchedCall, Work } from "./scope.types.ts";
import type { CallService } from "../outside-calls/call-outcomes.types.ts";

/** One try of a write, as its calls go. */
export class Watch {
  /** When the write was first asked for, in ms, when this try repeats an earlier one that may have been applied; null on the first try. */
  readonly since: number | null;
  readonly #underway = new Map<CallService, number>();
  #last: CallFailure | null = null;
  #failedTries = 0;
  #retry = false;

  constructor(since: number | null) {
    this.since = since;
  }

  /** The failure the last call to end ended with, or null when it was answered. */
  get last(): CallFailure | null { return this.#last; }

  /** The attempts that failed. */
  get failedTries(): number { return this.#failedTries; }

  /** Whether a repeat could not tell whether it may act, so is tried again however it answered. */
  get undecided(): boolean { return this.since !== null && this.#retry; }

  /** Whether a call to `service` is under way. */
  isCalling(service: CallService): boolean {
    return (this.#underway.get(service) ?? 0) > 0;
  }

  retryLater(): void {
    this.#retry = true;
  }

  /** Note a call to `service` as under way. */
  call(service: CallService): WatchedCall {
    let failure: unknown = null;
    this.#count(service, 1);
    return {
      tried: (failed) => { failure = failed; this.#note(failed); },
      ended: () => { this.#end(service, failure); },
    };
  }

  #count(service: CallService, by: number): void {
    this.#underway.set(service, (this.#underway.get(service) ?? 0) + by);
  }

  #note(failure: unknown): void {
    if (failure !== null) this.#failedTries += 1;
  }

  #end(service: CallService, failure: unknown): void {
    this.#count(service, -1);
    this.#last = failure === null ? null : { service, failure };
  }
}

/** Made on first use: the pages' bundle loads this module with the outside client, and a browser has no `node:async_hooks`. */
let scope: AsyncLocalStorage<Watch | undefined> | undefined;

/** Run `run`, noting in `watch` the calls it makes. */
// eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- the pages' bundle loads this module in a browser, which has no node:async_hooks, so the store is made on first use
export const watched = <T>(watch: Watch, run: Work<T>): T => (scope ??= new AsyncLocalStorage()).run(watch, run);

/** Start `work` that outlives the write asking for it, noted nowhere. */
export const unwatched = (work: Work): void => (scope === undefined ? work() : scope.run(undefined, work));

/** When the write now being tried again was first asked for, or null when the code running is no repeat. */
export const repeatedSince = (): number | null => scope?.getStore()?.since ?? null;

/** Have the repeat now running tried again later: it could not tell whether it may act. */
export const retryLater = (): void => scope?.getStore()?.retryLater();

/** Note a call to `service` as under way, in the watch of the code running, if any. */
export const watchCall = (service: CallService): WatchedCall => scope?.getStore()?.call(service) ?? { tried: () => {}, ended: () => {} };
