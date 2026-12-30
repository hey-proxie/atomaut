/**
 * The types of `instance.ts`.
 */

import type { ChildProcess } from "node:child_process";

import type { Unfollow } from "./follow-caller.types.ts";
import type { OutputTail } from "./output-tail.ts";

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

/** How the instance is started: whether every `gh` call waits for its gate, whether the board thread is held, and whether it is quiet: no background checks, and a calm host. */
export type StartOptions = Readonly<{ gated?: boolean; holdsBoardThread?: boolean; quiet?: boolean; passes?: "asked" }>;

/** Ends a signal handler or a release of the gate: called once, with nothing to answer. */
export type Release = () => void;

/** Stops an instance and resolves once it, and its process group, has exited. */
export type Stopper = () => Promise<void>;

/** What a stopper is made from: the instance, its environment, what releases its gate, and what stops following the caller. */
export type StopperInput = { instance: ChildProcess; env: NodeJS.ProcessEnv; releaseGh: Release; unfollow: Unfollow };

/** The instance a start spawned: the child process, the output it kept and how to stop following the caller. */
export type SpawnedInstance = { instance: ChildProcess; output: OutputTail; unfollow: Unfollow };

/** Starts an instance and answers what it gives once it has started. */
export type Starter<Started> = () => Promise<Started>;
