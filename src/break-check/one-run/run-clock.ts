/** A clock for a run's time limit (HEY-575): time during which the run gives way to another one does not count. */
import type { Clock } from "../index.types.ts";
import type { After, Cancel, Countdown, OnTime, RunClock } from "./run-clock.types.ts";

/** A clock that reads `real`, less the time it was stopped, and whose signals are timed by `after`. */
export function runClock(real: Clock = Date.now, after: After = afterTimer): RunClock {
  const clock = new StoppableClock(real, after);
  return { now: () => clock.now(), stop: () => clock.stop(), go: () => clock.go(), signalAt: (deadline) => clock.signalAt(deadline) };
}

function afterTimer(ms: number, end: OnTime): Cancel {
  const timer = setTimeout(end, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

class StoppableClock {
  readonly #real: Clock;
  readonly #after: After;
  #stoppedFor = 0;
  #stoppedAt: number | null = null;
  /** The signals not yet aborted. */
  readonly #countdowns = new Set<Countdown>();

  constructor(real: Clock, after: After) {
    this.#real = real;
    this.#after = after;
  }

  stop(): void {
    if (this.#stoppedAt !== null) return;
    this.#stoppedAt = this.#real();
    for (const each of this.#countdowns) each.disarm();
  }

  go(): void {
    if (this.#stoppedAt === null) return;
    this.#stoppedFor += this.#real() - this.#stoppedAt;
    this.#stoppedAt = null;
    for (const each of this.#countdowns) each.arm();
  }

  signalAt(deadline: number): AbortSignal {
    const end = new AbortController();
    const countdown = this.#countdownTo(deadline, end);
    this.#countdowns.add(countdown);
    if (this.#stoppedAt === null) countdown.arm();
    return end.signal;
  }

  /** The timer that aborts `end` once this clock reaches `deadline`. */
  #countdownTo(deadline: number, end: AbortController): Countdown {
    let cancel: Cancel | undefined;
    const fire = (): void => {
      this.#countdowns.delete(countdown);
      end.abort();
    };
    const countdown: Countdown = { disarm: () => cancel?.(), arm: () => void (cancel = this.#after(Math.max(0, deadline - this.now()), fire)) };
    return countdown;
  }

  now(): number {
    return (this.#stoppedAt ?? this.#real()) - this.#stoppedFor;
  }
}
