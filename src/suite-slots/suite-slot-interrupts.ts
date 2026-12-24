// @ts-check
/**
 * library: the signals that end a slot run (HEY-244), as the process that runs it is sent them. `src/suite-slots/suite-slots.ts` imports it.
 */

/** The signals that end a run: an interrupt, a termination and a hangup. */
export const SIGNALS = (["SIGINT", "SIGTERM", "SIGHUP"] as const);

/** What is done with a signal that arrives while a command runs. */
export type OnSignal = (signal: NodeJS.Signals) => void;

/**
 * The signals this process is sent while it runs a command in a slot: the first is remembered, so that a wait for a slot ends and no command starts, and is handed to the handler of a command that runs. It
 * listens from the moment it is made until `stop`.
 */
export class Interrupts {
  private first: NodeJS.Signals | null = null;
  private handler: OnSignal | null = null;
  private readonly listener: OnSignal = (signal) => {
    this.first ??= signal;
    this.handler?.(signal);
  };

  constructor() {
    for (const signal of SIGNALS) process.on(signal, this.listener);
  }

  /** The first signal received, or null. */
  received(): NodeJS.Signals | null {
    return this.first;
  }

  /** Hand each signal to `next` until the answer is called. */
  during(next: OnSignal): () => void {
    this.handler = next;
    return () => {
      if (this.handler === next) this.handler = null;
    };
  }

  /** Stop listening. */
  stop(): void {
    for (const signal of SIGNALS) process.off(signal, this.listener);
  }
}

