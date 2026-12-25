import type { DeferredCall } from "./suite.types.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { CodeHostProbe } from "./code-host.ts";
export type Subject = Readonly<{ host: CodeHost; probe: CodeHostProbe }>;
/** Named deferred calls, one per operation of a section. */
export type DeferredCallTable = Record<string, DeferredCall>;
/** A subject whose code host has its rows present. */
export type SubjectWithRows = Subject & { rows: CodeHostRows };
