import type { ChildProcess } from "node:child_process";

import type { HealthView, RequestHealthView } from "../src/ticket-mode/health-route.types.ts";
import type { OutputTail } from "./loop-load-program.ts";

/** One read route's times and the statuses it answered with: the p50, p99 and max in ms. */
export type RouteTimes = Readonly<{ route: string; p50Ms: number; p99Ms: number; maxMs: number; statuses: readonly number[] }>;

/** What the instance's `/api/health` answers: the request thread's view, or the one thread's of an instance from before it. */
export type Health = RequestHealthView | HealthView;

/** The outcome of a run: every read route's times, the last health answer, the rounds made, the `gh` calls the sweeps made, and whether it passed. */
export type Result = Readonly<{ routes: readonly RouteTimes[]; health: Health | null; rounds: number; ghCalls: number; pass: boolean }>;

/**
 * A throwaway instance of this checkout, answering on `port` to `key`: its environment (whose `ATOMAUT_HOST` names its host file), the stand-in `gh`'s log, the log of the calls
 * that have returned (a gated `gh` only; empty file or none while every call is held), how to open the gate (a no-op for a `gh` that sleeps) and how to stop it.
 */
export type Throwaway = Readonly<{ port: number; key: string; dir: string; env: NodeJS.ProcessEnv; ghLog: string; herdrLog: string; ghDoneLog: string; releaseGh: () => void;
  /** Begins the held call of the board thread (`holdsBoardThread` only): it ends when `releaseGh()` opens the gate, or after a few seconds. */
  holdBoardThread: () => void;
  /** Asks for the board's one pass (`passes: "asked"` only, `loop-load-pass.ts`). */
  startPass: () => void;
  /** Whether every program such a board started has ended, with none following: before its pass (`started`) or after it (`passed`). */
  hasSettled: (when: "started" | "passed") => boolean;
  /** What the instance has written to stdout and stderr so far: the last of it (`OutputTail`). */
  output: () => string;
  /**
   * Stops the instance and resolves once it, and every process of its process group, has EXITED, so nothing it writes lands after the caller's cleanup (a test's private TMPDIR check): SIGTERM,
   * SIGKILL after STOP_GRACE_MS, then SIGKILL to what is left of the group (A11-449), which is said on stderr when it is still there. A plugin's checks run in groups of their own
   * (`check-child.ts`), which the instance kills as it exits.
   */
  stop: () => Promise<void> }>;

/** How many rounds `readRounds` makes, and for how long it starts them: ROUNDS and READS_FOR_MS unless a test asks for fewer. */
export type RoundLimits = Readonly<{ rounds: number; forMs: number }>;

/** Every read route's times, as the rounds fill them: each read's ms, and each status it answered with. */
export type ReadTimes = Map<string, { ms: number[]; statuses: number[] }>;

/** One timed read: how long it took in ms, its status (0 when no answer came), its body and the error that stopped it, if one did. */
export type ReadAnswer = Readonly<{ ms: number; status: number; body: string; error?: string }>;

/** One read that got an answer: how long it took in ms, its status and its body. */
export type AnsweredRead = Readonly<{ ms: number; status: number; body: string }>;

/** Every read route's times and statuses, the last health answer, and how many rounds were made. */
export type RoundsRead = Readonly<{ routes: readonly RouteTimes[]; health: Health | null; rounds: number }>;

/** How the instance is started: whether every `gh` call waits for its gate, whether the board thread is held, and whether it is quiet: no background checks, and a calm host. */
export type StartOptions = Readonly<{ gated?: boolean; holdsBoardThread?: boolean; quiet?: boolean; passes?: "asked" }>;

/** The two ports an instance is started on: the instance's own and the board's page. */
export type PortPair = { port: number; uiPort: number };

/** Ends a signal handler or a release of the gate: called once, with nothing to answer. */
export type Release = () => void;

/** Stops following the caller's signals, so that the instance is no longer ended with it. */
export type Unfollow = () => void;

/** A handler for one of the signals that end a caller. */
export type SignalHandler = () => void;

/** Stops an instance and resolves once it, and its process group, has exited. */
export type Stopper = () => Promise<void>;

/** What a stopper is made from: the instance, its environment, what releases its gate, and what stops following the caller. */
export type StopperInput = { instance: ChildProcess; env: NodeJS.ProcessEnv; releaseGh: Release; unfollow: Unfollow };

/** The instance and what a start waits on, with the `output` it kept and how to `stop` it. */
export type StartWait = Readonly<{ port: number; uiPort: number; instance: ChildProcess; output: OutputTail; stop: Stopper }>;

/** The instance a start spawned: the child process, the output it kept and how to stop following the caller. */
export type SpawnedInstance = { instance: ChildProcess; output: OutputTail; unfollow: Unfollow };

/** A check that is made again until it holds: true or false, or a promise of one. */
export type Condition = () => boolean | Promise<boolean>;

/** Starts an instance and answers what it gives once it has started. */
export type Starter<Started> = () => Promise<Started>;

/** Picks a free port, which is never the one it is asked to avoid. */
export type PortPicker = () => Promise<number>;

/** What a start that failed is said with: how long it waited, its last read of the queue, how it ended, its two ports and its output. */
export type StartFailureFacts = Readonly<{ waitedMs: number; lastRead: string; exit: string | null; port: number; uiPort: number; output: string }>;
