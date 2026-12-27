import type { IsLoaded } from "./scope.types.ts";

/** A process of a fake host: its cgroup, its OOM score, and the pids of its children. */
export type FakeProcess = { cgroup: string; score: number; children: number[] };

/** The options of a fake host: `refuse` gives the reason a `busctl` call is refused, or nothing when it is not; `isLoaded` says whether a unit is still loaded. */
export type Refusing = Readonly<{ refuse?: (commandArguments: readonly string[]) => string | undefined; isLoaded?: IsLoaded }>;
