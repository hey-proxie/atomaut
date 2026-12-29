import type { HostLook } from "../../suite-slots/parked-lease.types.ts";
import type { Desk } from "../../ticket-mode/jobserver/desk.ts";

/** The variables that say which board a run asks, and under which lease. */
export type BoardEnvironment = Readonly<Record<"ATOMAUT_HOST" | "ATOMAUT_TICKET_HOST" | "ATOMAUT_BUDGET_RUN" | "ATOMAUT_BUDGET_JOBS", string | undefined>>;

/** Puts a made-up host under pressure with `block`, which holds every suite that asks, and lifts it with `open`. */
export type Pressure = Readonly<{ block: () => void; open: () => void }>;

/** A host file that names a state directory of its own, and that directory. */
export type HostFile = Readonly<{ file: string; state: string }>;

/** A served made-up board: the environment of a run that asks it, its desk, how to hold and let go the suites, and how to close it. */
export type ServedBoard = Pressure & Readonly<{ env: BoardEnvironment; desk: Desk; close: () => Promise<void> }>;

/** A host no board answers: the environment of a run on it, how it is looked at, and how to let the suites start. */
export type HeldHost = Readonly<{ env: BoardEnvironment; look: () => Promise<HostLook>; open: () => void }>;
