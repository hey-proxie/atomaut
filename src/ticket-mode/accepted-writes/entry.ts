// @ts-check
/** One write the keeper has under way or ended (HEY-272): where it stands, and the sentence that says so. */
import { deferred } from "./deferred.ts";
import { Watch } from "./scope.ts";
import type { Write } from "./writes.ts";

const MS_PER_SECOND = 1_000;

export type Body = Readonly<Record<string, unknown>>;
export type Answer = [number, unknown];

/** How a try ended: the route's answer or throw, and whether the tracker's failure is why. */
export type Tried = Readonly<{ answer: Answer; thrown: Readonly<{ error: unknown }> | null; transient: boolean }>;

/** What a write is made of when it is first asked for. */
export type Asked = Readonly<{ signature: string; path: string; body: Body; write: Write; startedAt: number }>;

/** A write under way or ended. */
export class Entry {
  readonly signature: string;
  readonly path: string;
  readonly write: Write;
  readonly startedAt: number;
  #body: Body;
  #acceptedAt: number | null = null;
  #finishedAt: number | null = null;
  #end: Tried | null = null;
  /** Whether an earlier try may have been applied. */
  #tried = false;
  #failedTries = 0;
  #watch = new Watch(null);
  /** The write on the same ticket it waits for, while it waits. */
  #behind: Entry | null = null;
  readonly #ended = deferred();
  readonly #putOff = deferred();

  constructor({ signature, path, body, write, startedAt }: Asked) {
    this.signature = signature;
    this.path = path;
    this.#body = body;
    this.write = write;
    this.startedAt = startedAt;
  }

  /** What is sent to the route, empty once the write has ended. */
  get body(): Body { return this.#body; }

  /** When it was first answered "not yet"; null while it has not been. */
  get acceptedAt(): number | null { return this.#acceptedAt; }

  get finishedAt(): number | null { return this.#finishedAt; }

  get end(): Tried | null { return this.#end; }

  /** Resolves when the write has ended. */
  get ended(): Promise<void> { return this.#ended.promise; }

  accept(at: number): void {
    this.#acceptedAt = at;
  }

  /** Take the acceptance back: the board could not keep it. */
  withdraw(): void {
    this.#acceptedAt = null;
  }

  /** Hold it as a stopped board accepted it `at`: it may have been applied. */
  restore(at: number): void {
    this.#acceptedAt = at;
    this.#tried = true;
  }

  /** The watch of the try about to be made, which knows whether an earlier one may have been applied. */
  nextTry(): Watch {
    this.#watch = new Watch(this.#tried ? this.startedAt : null);
    this.#tried = true;
    return this.#watch;
  }

  /** Count the failed attempts of the try `watch` saw. */
  count(watch: Watch): void {
    this.#failedTries += watch.failedTries;
  }

  /** Wait for `earlier`, a write on the same ticket, to end. */
  async waitFor(earlier: Entry): Promise<void> {
    this.#behind = earlier;
    await earlier.ended;
    this.#behind = null;
  }

  /** The tracker's failure has put it off: whoever waits for its answer need wait no longer. */
  putOff(): void {
    this.#putOff.resolve();
  }

  /** End the write with `end` at `finishedAt`, dropping what was to be sent again. */
  finish(end: Tried, finishedAt: number): void {
    this.#end = end;
    this.#finishedAt = finishedAt;
    this.#body = {};
    this.#ended.resolve();
  }

  /** Resolves when it has ended or been put off, or after `ms`. */
  async settledWithin(ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.#ended.promise, this.#putOff.promise, new Promise<void>((done) => { timer = setTimeout(done, ms); })]);
    clearTimeout(timer);
  }

  /** The sentence that says, at `now`, that it is accepted or under way and not done, and why. */
  notYet(now: number): string {
    const { label, kept } = this.write;
    const cause = (this.#behind ?? this).#cause(Math.round((now - this.startedAt) / MS_PER_SECOND));
    const why = this.#behind === null ? cause : `It waits for ${this.#behind.write.label}, which was asked for first. ${cause}`;
    return kept
      ? `not yet: ${label} is accepted, not done. ${why} The board keeps it and finishes it. Call again with the same arguments to see how it stands: that does not do it twice.`
      : `not yet: ${label} is under way, not done. ${why} The board goes on with it but does not keep it over a restart. Call again with the same arguments to see how it stands.`;
  }

  /** Why it is not done after `seconds`: Linear when one of its calls is under way or was the last to fail. */
  #cause(seconds: number): string {
    const calling = this.#watch.isCalling("linear");
    if (!calling && this.#watch.last?.service !== "linear") return `The board is still working on it after ${seconds} s.`;
    const tries = this.#failedTries + (calling ? this.#watch.failedTries : 0);
    return `Linear has not answered for ${seconds} s${tries === 0 ? "" : ` (${tries} ${tries === 1 ? "try" : "tries"} failed)`}.`;
  }
}
