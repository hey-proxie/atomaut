import type { JobserverClient } from "./index.types.ts";
import type { Jobserver } from "./service.ts";

/** The jobserver of a host test, its client, and the slice its scopes are in. */
export type Rig = Readonly<{ jobserver: Jobserver; client: JobserverClient; slice: string }>;

/** What the slice of a host test is named after, and the run its scopes are of. */
export type RigNames = Readonly<{ slice: string; unit: string }>;

/** `count` processes busy for `seconds` in the scope `unit` of `slice`, with its `properties`. */
export type BusyScope = Readonly<{ slice: string; unit: string; count: number; seconds: number; properties: readonly string[] }>;

/** Whether what a host test waits for has come about. */
export type IsMet = () => boolean;

/** The cgroup directory of a scope of a host test, and the run it is of. */
export type ScopeOfRun = Readonly<{ directory: string; unit: string }>;
