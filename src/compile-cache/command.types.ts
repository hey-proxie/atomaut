import type { Environment } from "../install/paths.types.ts";
import type { BatchLister } from "./inode-order.types.ts";
import type { PaceSeams } from "./pace.types.ts";
import type { NodesInUse } from "./nodes-in-use.types.ts";
import type { EntryStream, SweepOptions } from "./pass.types.ts";

/** The seams the janitor's command runs over: the environment, the home, the host's facts, and the clock and pause */
export type CommandDependencies = PaceSeams & Readonly<{
  env?: Environment;
  home?: string;
  uid?: number;
  nodes?: () => NodesInUse;
  mountInfo?: () => string | null;
  openDir?: (path: string) => EntryStream;
  indexBytes?: (path: string) => number;
  listBatch?: BatchLister;
  say?: (line: string) => void;
}>;

/** The run the command makes, with the time it started and what it allowed at its start */
export type Run = Readonly<{ deps: CommandDependencies; env: Environment; home: string; mode: SweepOptions["mode"]; startedAt: number; firstRunAt: string; allowedAtStart: boolean }>;
