import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";

/** How the part that `budget run` starts went. */
export type Granted =
  | Readonly<{ kind: "ran"; code: number }>
  | Readonly<{ kind: "busy" }>
  | Readonly<{ kind: "refused" }>;

/** A look, now and then, for whether the host was too busy to give a share. */
export type ShareWait = Readonly<{ look: NodeJS.Timeout; isBusy: () => boolean }>;

/** What was seen of the part under `budget run`: how it exited, whether it was told to stop, given up on, or had its share. */
export type Waited = Readonly<{ code: number; isStopped: boolean; isBusy: boolean; isGranted: boolean }>;

/** Give a signal this process got to the part under `budget run`. */
export type SendSignal = (signal: NodeJS.Signals) => void;

/** How a part under `budget run` says it started, what it is run with, and how long it may wait for its share (no limit when not named). */
export type Marking = Readonly<{ markerEnv: string; env?: NodeJS.ProcessEnv; waitMs?: number }>;

/** Start the `budget run` of `argv` and say how it went. */
export type StartUnderBudget = (argv: readonly string[], marking: Marking) => Promise<Granted>;

/** A run that asks for its cores before it takes a suite slot: the `name` of its lease. The rest has a default, and is a test's. */
export type LeasedStart = Readonly<{
  name: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  write?: (text: string) => void;
  /** What a run that may not go on without a lease says and answers when the budget gives it none; left out, it goes on. */
  refusal?: Readonly<{ said: string; code: number }>;
  command?: readonly string[];
  cpus?: number;
  connect?: (path: string) => Promise<Pick<JobserverClient, "close">>;
  pause?: (ms: number) => Promise<unknown>;
  start?: StartUnderBudget;
}>;
