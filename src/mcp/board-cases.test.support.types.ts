import type { HealthRead } from "./board-reads.types.ts";

/** The run figures a test sets on the health route, each of which is optional. */
export type RunFigures = Partial<NonNullable<NonNullable<HealthRead["figures"]>["runs"]>>;

/** The rest a test sets on the health route: the fill's held repositories, and the watchdog's restart count. */
export type HealthExtra = Readonly<{ held?: readonly Readonly<{ key: string; reason: string }>[]; restarts?: number }>;
