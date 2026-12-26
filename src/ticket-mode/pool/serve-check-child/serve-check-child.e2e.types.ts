import type { ServeCheck } from "../../../install/service.ts";

/** A serve check the measurement runs. */
export type MeasuredCheck = () => Promise<readonly ServeCheck[] | null>;

/** What one serve check answered, the holds of the loop of the process that ran it, and the calls the stand-ins noted. */
export type Measured = Readonly<{ checks: readonly ServeCheck[] | null; holds: readonly string[]; calls: readonly string[] }>;

/** The measurement's two readings: the check made in process, and the one made in the child. */
export type BeforeAndAfter = Readonly<{ before: Measured; after: Measured }>;

/** A temporary host whose serve can be checked: its folder, and the environment that points a process at it and at the stand-ins. */
export type StandInHost = Readonly<{ directory: string; environment: Record<string, string> }>;
