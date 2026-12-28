import { nextDelay } from "../../../src/ticket-mode/board-view/reconnect.ts";
import { failedToSend } from "./answer.ts";
import type { Answer } from "./answer.types.ts";
import type { InFlight, Poller, PollerOptions, PollRunOptions } from "./poller.types.ts";

const isHidden = (): boolean => document.visibilityState === "hidden";

/**
 * One read of the poller: its answer, or the failure to send as an answer, so a rejected read never stops the poller.
 * @param read the read to make
 * @param signal the signal that aborts the read
 */
async function readAnswer<T>(read: PollerOptions<T>["read"], signal: AbortSignal): Promise<Answer<T>> {
  const pending = read(signal);
  try {
    return await pending;
  } catch (error) {
    return failedToSend(error);
  }
}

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
  if (!isHidden()) void run.readNow();
  return {
    refresh: () => run.refresh(),
    stop: () => run.stop(),
  };
}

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
  private readonly onVisibility = (): void => (isHidden() ? this.cancelTimer() : this.wakeUp());

  constructor({ read, onAnswer, repeat, maxWaitMs }: PollRunOptions<T>) {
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
    if (isHidden()) return;
    const { maxWaitMs } = this;
    const wait = Math.min(nextDelay(this.failuresInARow), maxWaitMs?.() ?? Infinity);
    this.timer = setTimeout(() => this.readNow(), wait);
  }

  private async settle(controller: AbortController): Promise<Answer<T> | null> {
    const { read, onAnswer, repeat } = this;
    const answer = await readAnswer(read, controller.signal);
    if (controller.signal.aborted) return null;
    this.inFlight = undefined;
    this.failuresInARow = answer.ok ? 0 : this.failuresInARow + 1;
    this.settled = !repeat && answer.ok;
    onAnswer(answer);
    if (!this.settled) this.scheduleNext();
    return answer;
  }

  private readAfterWaking(): void {
    if (isHidden() || this.settled) return;
    this.failuresInARow = 0;
    void this.readNow();
  }
}
