import type { HostConfig } from "../../host/host-config.ts";
import type { HandedVariables } from "../../handed-environment.test.support.ts";

/** The part of a host fixture that a tick reads: its host configuration and its receiver's heartbeat file. */
export type TickFixture = { host: HostConfig; alive: string };

/** What one tick is handed: the variables it may set, the cache directory it reads, and how old the receiver's heartbeat is. */
export type TickOptions = { env: HandedVariables; configDir: string; heartbeatAgeSeconds?: number };

/** A host fixture's state directory, where its queue and index files sit. */
export type StateDirectoryFixture = { stateDir: string };
