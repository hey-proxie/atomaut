/** The types of snapshot-refresh.ts. */
import type { ProjectDeclaration } from "../project/project-config.types.ts";
import type { HostConfig } from "../host/host-config.ts";
import type { Scope } from "../events/event-queue.ts";
import type { refreshTickSnapshot } from "../ticks/tick-snapshot.ts";
import type { EventsTick } from "./tick-events.types.ts";

/** Where the tick hands variables down: the gate, wake and every child it starts inherit what is set here. */
export type HandedEnvironment = { set(name: string, value: string): void; unset(name: string): void; };

/** Reads the project's declaration. */
export type DeclarationReader = () => ProjectDeclaration;

/** The inputs of the snapshot refresh: the declaration, the account store, the refresh, the environment, the host, and the time. */
export type SnapshotRun = { declaration: DeclarationReader; configDir: string; refresh: typeof refreshTickSnapshot; env: HandedEnvironment; host: () => HostConfig | undefined; nowMs: number; };

/** The seams the snapshot refresh goes through, each optional: the real ones are the defaults. */
export type SnapshotRefreshOptions = { declaration?: DeclarationReader; configDir?: string; refresh?: typeof refreshTickSnapshot; env?: HandedEnvironment; host?: () => HostConfig | undefined; nowMs?: number; };

/** What the tick says once the refresh has run: the lines of the refresh, the event tick, the declared host, the repositories, and the environment. */
export type SnapshotSayInput = { lines: string[]; tick: EventsTick | null; declaredHost: HostConfig | undefined; repos: string[]; env: HandedEnvironment; nowMs: number; };

/** The inputs of handing the scopes over: the host, the scopes the gate reads, and the environment they are named in. */
export type HandOverScopesInput = { host: HostConfig; scopes: Scope[] | null; env: HandedEnvironment; };

/** The inputs of writing the scopes file: its path, and the scopes written to it. */
export type WriteScopesInput = { path: string; scopes: Scope[]; };

/** The inputs of recording the tick's time: the host whose state is written, and the time of this tick. */
export type RecordTickTimeInput = { host: HostConfig; nowMs: number; };
