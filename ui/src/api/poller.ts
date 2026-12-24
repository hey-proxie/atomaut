import { failedToSend, type Answer } from "./answer.ts";
import { nextDelay } from "./poll-schedule.ts";

/**
 * What a poll needs: a read that takes the signal to drop it by, and where each answer goes. `repeat: false` makes it a one-shot read: a success schedules no
 * further read (a failure still backs off and tries again), and only `refresh` reads again.
 */
export type PollerOptions<T> = Readonly<{
  read: (signal: AbortSignal) => Promise<Answer<T>>;
  onAnswer: (answer: Answer<T>) => void;
  repeat?: boolean;
  /** The longest wait before a read, asked each time one is scheduled: the backoff after failures never goes beyond it. None by default, so the wait is `nextDelay`'s alone. */
  maxWaitMs?: () => number;
}>;

/**
 * A running poll: `refresh` reads now ("Check now", "Retry"), forgets the failures in a row so a failure it meets waits 2s, and resolves to that answer, or to the answer of the read already in flight, or to null when the read is dropped,
 * and `stop` ends the poll, dropping a read still in flight.
 */
export type Poller<T> = Readonly<{ refresh: () => Promise<Answer<T> | null>; stop: () => void }>;

const hidden = (): boolean => document.visibilityState === "hidden";

/**
 * Read, then wait and read again: after a success the wait is 5s, after the n-th failure in a row it is 2s doubling to 60s (or to `maxWaitMs`, when it names less: the page waiting out an update tries every 5s), and a success starts over. The next
 * read is scheduled when an answer arrives, never on a fixed interval, so a slow answer cannot pile reads up. While the page is hidden nothing is scheduled; when
 * it is shown again, or its window gains focus, the failures in a row are forgotten and the read is made at once. A read still in flight then, or when `refresh` is
 * asked, is left to finish and its answer is the fresh one; a read still in flight when the poll stops is dropped.
 * A one-shot poll (`repeat: false`) that has read successfully waits for `refresh`: neither the clock, nor the page being shown again, nor the window's focus reads it.
 * @param options what to poll and how
 * @param options.read reads the instance and gives its answer
 * @param options.onAnswer called with each answer
 * @param options.repeat false for a one-shot poll
 * @param options.maxWaitMs a function giving the longest wait, when it names less than the backoff
 */
export function startPolling<T>({ read, onAnswer, repeat = true, maxWaitMs }: PollerOptions<T>): Poller<T> {
  const run = new PollRun({ read, onAnswer, repeat, maxWaitMs });
  run.listenForWake();
  if (!hidden()) void run.readNow();
  return {
    refresh: () => run.refresh(),
    stop: () => run.stop(),
  };
}

type InFlight<T> = Readonly<{ controller: AbortController; answer: Promise<Answer<T> | null> }>;

class PollRun<T> {
  private readonly read: PollerOptions<T>["read"];
  private readonly onAnswer: PollerOptions<T>["onAnswer"];
  private readonly repeat: boolean;
  private readonly maxWaitMs: PollerOptions<T>["maxWaitMs"];
  private failuresInARow = 0;
  private settled = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: InFlight<T> | undefined;
  private readonly wakeUp = (): void => this.readAfterWaking();
  private readonly onVisibility = (): void => (hidden() ? this.cancelTimer() : this.wakeUp());

  constructor({ read, onAnswer, repeat, maxWaitMs }: PollerOptions<T> & Readonly<{ repeat: boolean }>) {
    this.read = read;
    this.onAnswer = onAnswer;
    this.repeat = repeat;
    this.maxWaitMs = maxWaitMs;
  }

  listenForWake(): void {
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("focus", this.wakeUp);
  }

  stop(): void {
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("focus", this.wakeUp);
    this.cancelTimer();
    this.inFlight?.controller.abort();
  }

  refresh(): Promise<Answer<T> | null> {
    this.failuresInARow = 0;
    return this.readNow();
  }

  readNow(): Promise<Answer<T> | null> {
    this.cancelTimer();
    if (this.inFlight !== undefined) return this.inFlight.answer;
    const controller = new AbortController();
    const answer = this.settle(controller);
    this.inFlight = { controller, answer };
    return answer;
  }

  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private scheduleNext(): void {
    this.cancelTimer();
    if (hidden()) return;
    const { maxWaitMs } = this;
    const wait = Math.min(nextDelay(this.failuresInARow), maxWaitMs?.() ?? Infinity);
    this.timer = setTimeout(() => this.readNow(), wait);
  }

  private async settle(controller: AbortController): Promise<Answer<T> | null> {
    const { read, onAnswer, repeat } = this;
    const answer = await read(controller.signal).catch(failedToSend);
    if (controller.signal.aborted) return null;
    this.inFlight = undefined;
    this.failuresInARow = answer.ok ? 0 : this.failuresInARow + 1;
    this.settled = !repeat && answer.ok;
    onAnswer(answer);
    if (!this.settled) this.scheduleNext();
    return answer;
  }

  private readAfterWaking(): void {
    if (hidden() || this.settled) return;
    this.failuresInARow = 0;
    void this.readNow();
  }
}
