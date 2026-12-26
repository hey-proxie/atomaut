/**
 * Types of `herdr-restart-check.ts` and its test: what a stand-in run showed, what the restart observed, and what the check judged.
 * @module
 */
import type { ExecOptions, ExecResult } from "../../plugins/manifest.ts";
import type { ServedPorts } from "../../plugins/contracts/exposure.types.ts";
import type { Entry } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { RestartCheckSeams } from "./herdr-restart-scratch.types.ts";
import type { ScratchResult } from "./herdr-scratch.types.ts";

/** An agent as `agent list` gives it: only the workspace is read, the rest is written to the evidence as it came. */
export type AgentRow = Readonly<{ workspace_id?: string }>;

/** What one stand-in run showed at one moment. */
export type RunState = Readonly<{ agent: unknown; screen: string | null; entry: Entry; prompts: readonly string[] }>;

/** What the restart and the board's pass over it showed. */
export type Observation = Readonly<{
  herdrStartedAt: Readonly<{ before: string | null; after: string | null }>;
  runs: Readonly<Record<string, Readonly<{ before: RunState; after: RunState }>>>;
  log: readonly string[];
}>;

/** What the host's exposure says to expect of `tailscale serve status`: the ports it serves on, none when it serves on loopback only, or why it could not be read. */
export type Expected = Readonly<{ ports: ServedPorts | null } | { unreadable: string }>;

/** What the report says of the serves: the text of `serve-status.txt`, and the serve line of the summary. */
export type ServeReport = Readonly<{ status: string; line: string }>;

/** The check of a started herdr: what it returns once it has run. */
export type ScratchCheck = () => Promise<ScratchResult>;

/** The workspace a stand-in run was opened in: its root pane and its workspace id. */
export type StandInWorkspace = { pane: string; workspace: string };

/** A piece of work whose standard error is collected rather than written. */
export type CollectedWork = () => Promise<void>;

/** What the summary says of a check: its text, and the parts of the resume that are missing. */
export type Judgement = { summary: string; missing: string[] };

/** What the summary says of one stand-in run: its line, and the parts of the resume it lacks. */
export type JudgedRun = { line: string; missing: string[] };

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
