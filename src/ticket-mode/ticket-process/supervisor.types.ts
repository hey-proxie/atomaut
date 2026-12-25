import type { ProcessState } from "./record.types.ts";


/** One start of a supervised command: how long it lives, for ever when not said, and how it then ends. */
export type CommandStart = Readonly<{ ms?: number; exit?: Exit }>;

/** The times the supervisor works by. A test gives short ones. */
export type Timing = Readonly<{ retryAfterMs: readonly number[]; resetAfterMs: number; healthAfterMs: number; healthEveryMs: number; healthFailures: number }>;

/** How a command ended: `isClean` for an exit of 0, and what is said of it. */
export type Exit = Readonly<{ isClean: boolean; detail: string }>;

/** The command, once started. */
export type Child = Readonly<{
  /** How it ended, or null when it still runs after `ms`. */
  exitWithin: (ms: number) => Promise<Exit | null>;
  /** End it and everything it started, and wait until they have. */
  end: () => Promise<void>;
}>;

/** What the supervisor does on the machine. */
export type SupervisorSeams = Readonly<{
  now: () => number;
  wait: (ms: number) => Promise<void>;
  start: () => Child;
  portProblem: (port: number) => Promise<string | null>;
  isHealthy: (address: string) => Promise<boolean>;
  /** Keep how the process is now. */
  tell: (state: Pick<ProcessState, "status" | "failures" | "detail">) => void;
}>;

/** How one try came out. */
export type Try = Readonly<{ kind: "ended" | "failed" | "limit"; detail: string }>;
