import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A run's place, with the id of its run when it has one. */
export type StartPlace = RunPlace & Readonly<{ runId?: string }>;

/** What a start is made of: the environment of the workspace's shell, the arguments after the command, and the run's name. */
export type StartOptions = Readonly<{ env: Record<string, string>; tail: readonly string[]; what: string }>;

/** A pane that opened: its pane id and the workspace it is in. */
export type OpenedPane = Readonly<{ pane: string; workspace: string }>;

