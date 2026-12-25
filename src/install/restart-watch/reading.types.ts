import type { ServiceName, Unit } from "../service.ts";

/** `runs` counts the starts since the job was loaded; `lastExit` is the exit code of the last run, 0 when it never exited; `running` says that it runs now. */
export type Reading = Readonly<{ service: ServiceName; unit: Unit; runs: number; lastExit: number; running: boolean }>;

/** The figures of one job: its starts since it was loaded, its last exit code, and whether it runs now. */
export type Figures = Pick<Reading, "runs" | "lastExit" | "running">;

/** What the service manager printed of one job: a field it did not print is undefined. */
export type Printed = Readonly<{ runs: string | undefined; exit: string | undefined; stated: boolean; running: boolean }>;
