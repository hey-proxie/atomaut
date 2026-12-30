/**
 * Types of `herdr-restart-check.ts` and its test: how a started herdr is checked, and the test's fake machine.
 * @module
 */
import type { ExecOptions, ExecResult } from "../../plugins/manifest.ts";
import type { RestartCheckSeams } from "./herdr-restart-scratch.types.ts";
import type { ScratchResult } from "./herdr-scratch.types.ts";

/** The check of a started herdr: what it returns once it has run. */
export type ScratchCheck = () => Promise<ScratchResult>;

/** A call the test's fake machine received: the program, its arguments and the options it was run with. */
export type Call = Readonly<{ program: string; args: readonly string[]; options: ExecOptions }>;

/** One pane of the fake machine: its label, workspace, folder, variables, screen, whether an agent runs in it, and the resume command it reported. */
export type Pane = { label: string; workspace: string; folder: string; environment: Record<string, string>; screen: string; agent: boolean; resume: readonly string[] | null };

/** The fake machine as it is now: its panes, the unit's start number, whether herdr has detected a reporter, the stand-in script, and the faults set. */
export type State = { panes: Map<string, Pane>; unitStarted: number; detected: boolean; standIn: string; faults: Faults };

/** What a test makes go wrong. */
export type Faults = Readonly<{
  /** `systemd-run` fails with this on stderr. */
  refusedUnit?: string;
  /** herdr restores no pane after a restart. */
  restoresNothing?: boolean;
  /** herdr refuses every `agent prompt`. */
  refusesPrompts?: boolean;
  /** `systemctl stop` fails with this on stderr. */
  stopRefused?: string;
  /** `workspace create` answers something that is not JSON. */
  garbled?: boolean;
  /** herdr refuses every read of a screen. */
  unreadable?: boolean;
  /** No tailscale on the machine. */
  noTailscale?: boolean;
}>;

/** The options of `check`: the faults the machine has, and the seams that replace the command's own. */
export type CheckOptions = Readonly<{ faults?: Faults; replaced?: RestartCheckSeams }>;

/** A program of the fake machine: it answers one call with its arguments. */
export type ProgramCall = (arguments_: readonly string[]) => ExecResult;

/** A verb of a pane's calls: it answers one call on `state` for `pane`. */
export type PaneCall = (state: State, pane: Pane, arguments_: readonly string[]) => ExecResult;

/** A piece of work that answers later. */
export type AsyncWork<T> = () => Promise<T>;

/** A piece of work that answers now or later. */
export type MaybeAsyncWork<T> = () => T | Promise<T>;

/** What a run in a temporary directory of its own left behind: its result, what was left in the directory, and the directory. */
export type TemporaryRun<T> = { result: T; left: string[]; temporary: string };

/** What a run answered, and what it wrote to standard error while it ran. */
export type StderrCollection<T> = { result: T; written: string[] };
