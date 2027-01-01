import type { IsLoaded } from "./scope.types.ts";

/** A process of a fake host: its cgroup, its OOM score, and the pids of its children. */
export type FakeProcess = { cgroup: string; score: number; children: number[] };

/** The options of a fake host: `refuse` gives the reason a `busctl` call is refused, or nothing when it is not; `isLoaded` says whether a unit is still loaded. */
export type Refusing = Readonly<{ refuse?: (commandArguments: readonly string[]) => string | undefined; isLoaded?: IsLoaded; hasGroups?: boolean; refuseWrite?: RefuseWrite; hasKeepers?: boolean }>;

/** What a fake `busctl` works on. */
export type FakeManager = Readonly<{ calls: (readonly string[])[]; weights: Map<string, string>; processes: Record<number, FakeProcess>; refuse: Refusing["refuse"] }>;

/** The reason a write to a cgroup file is refused, or nothing when it is not. */
export type RefuseWrite = (path: string) => string | undefined;

/** The made-up control groups of a fake host: its processes, what was written to each file, and the groups that were made. */
export type MadeGroups = Readonly<{ processes: Record<number, FakeProcess>; files: Map<string, string>; groups: string[]; weights: Map<string, string>; refuseWrite: RefuseWrite | undefined }>;
