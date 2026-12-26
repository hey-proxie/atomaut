import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

/** What a call is run with: its time limit, and a test's environment and spawn, the machine's own when not given (HEY-373). */
export type Guarded = Readonly<{ timeoutMs: number; env?: NodeJS.ProcessEnv; spawn?: (file: string, arguments_: readonly string[], options: SpawnSyncOptionsWithStringEncoding) => SpawnSyncReturns<string> }>;
