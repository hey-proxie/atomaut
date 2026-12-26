import type { readAgents } from "../agents/herdr-agents.ts";
import type { runBatch } from "./reads/read-memo-and-exit.ts";

/** The rows the tracker reads are made from: the open rows of the tracker, and the ready rows. */
export type TrackerReadingsGiven = { allOpen: any[]; rows: any[]; };

/** The seams of `readOpenRowFollowUps`: how commands run, the batch runner, herdr's listing and the ended sessions. */
export type OpenRowFollowUpsSeams = {
  /** How commands run; `defaultRun` by default. */
  run?: (commandArguments: string[], repository?: string) => string;
  /** The batch runner: `runBatch` for `gh` itself, none for a `run` handed in. */
  batch?: typeof runBatch | undefined;
  /** Herdr's listing of live sessions: none when a `run` is handed in. */
  listWorkspaces?: typeof readAgents | undefined;
  /** The labels of the sessions that have ended. */
  ended?: () => Map<string, number>;
};
