import type { HoldAsk, JobserverClient } from "../index.types.ts";
/** What says what a share holds, and the connection that holds it now, if any. */
export type Holding = Readonly<{ held: HoldAsk; client: JobserverClient | null }>;

/** Connects to the socket at `path`, for a share that keeps its hold on the board. */
export type Connect = (path: string) => Promise<JobserverClient>;

/** A function that does nothing and returns nothing. */
export type Quiet = () => void;
