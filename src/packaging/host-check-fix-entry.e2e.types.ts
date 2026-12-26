import type { SpawnSyncReturns } from "node:child_process";

/** A stopped-daemon host a check runs against: its temporary home, a runner for the entry point, and what `codex` was asked. */
export type Host = { home: string; run: (...commandArguments: string[]) => SpawnSyncReturns<string>; asked: () => string[] };

/** A check that runs against one stopped-daemon host. */
export type HostCheck = (host: Host) => void;
