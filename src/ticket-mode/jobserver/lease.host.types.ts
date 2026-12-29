import type { JobserverClient } from "./index.types.ts";
import type { Jobserver } from "./service.ts";

/** The jobserver of a host test, its client, the slice its scopes are in, and where it keeps its state. */
export type Rig = Readonly<{ jobserver: Jobserver; client: JobserverClient; slice: string; stateDirectory: string }>;

/** What the slice of a host test is named after, the run its scopes are of, and `isShell` when its holders are a person's shell and of no run. */
export type RigNames = Readonly<{ slice: string; unit: string; isShell?: true }>;

/** `count` processes busy for `seconds` in the scope `unit` of `slice`, with its `properties`. */
export type BusyScope = Readonly<{ slice: string; unit: string; count: number; seconds: number; properties: readonly string[] }>;

/** Whether what a host test waits for has come about. */
export type IsMet = () => boolean;

/** The cgroup directory of a scope of a host test, and the run it is of. */
export type ScopeOfRun = Readonly<{ directory: string; unit: string | null }>;

/** The names of the scopes of a made reading: its `slice`, the scope it makes itself (`pass`), and its lease's (`lease`) when it has one. */
export type ReadingScopes = Readonly<{ slice: string; pass: string; lease: string | undefined }>;
