import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A run's place, with the id of its run when it has one. */
export type StartPlace = RunPlace & Readonly<{ runId?: string }>;

/** What a start is made of: the environment of the workspace's shell, the arguments after the command, and the run's name. */
export type StartOptions = Readonly<{ env: Record<string, string>; tail: readonly string[]; what: string }>;

/** The shell a pane is opened with: its environment and the label the log calls the run. */
export type ShellSetup = Readonly<{ env: Record<string, string>; label: string }>;

/** A pane that opened: its pane id and the workspace it is in. */
export type OpenedPane = Readonly<{ pane: string; workspace: string }>;

/** What Claude is started with in an opened pane: the pool, the run's place, the pane, the tail arguments and the run's name. */
export type ClaudeLaunch = Readonly<{ context: PoolContext; place: RunPlace; opened: OpenedPane; tail: readonly string[]; what: string }>;

/** The part of a herdr failure that carries its standard error. */
export type HerdrFailure = { stderr?: unknown };
