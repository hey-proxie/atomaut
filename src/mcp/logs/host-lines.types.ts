import type { PressureRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { CompileCacheStatus } from "../../compile-cache/status.types.ts";

/** When the host lines are said: the time (ms) the ages in them are told from. */
export type HostLinesOptions = Readonly<{ now: number }>;

/** The pressure of a host that was read, as opposed to one the board could not read. */
export type ReadPressure = Extract<PressureRead, Readonly<{ state: string }>>;

/** A compile cache status in which a run has written its figures. */
export type FinishedRun = CompileCacheStatus & Required<Pick<CompileCacheStatus, "endedAt" | "removed" | "left" | "waiting">>;

/** The options of a compile cache test: whether clearing the cache is allowed. */
export type CacheStatusOptions = Readonly<{ clearingAllowed?: boolean }>;
