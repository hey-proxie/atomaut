import type { JobserverClient } from "./index.types.ts";
import type { Jobserver } from "./service.ts";

/** The jobserver of the host test, its client, and the slice its scopes are in. */
export type Rig = Readonly<{ jobserver: Jobserver; client: JobserverClient; slice: string }>;

/** `count` busy processes in the scope `unit` of `slice`, with its `properties`. */
export type BusyScope = Readonly<{ slice: string; unit: string; count: number; properties: readonly string[] }>;

/** Whether what the host test waits for has come about. */
export type IsMet = () => boolean;
