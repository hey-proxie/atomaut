import type { recordFailures } from "../failures/failure-ledger.ts";
import type { LogSink, ReadingOfClaim } from "./claim-stall.types.ts";

/** The inputs of recording this tick's stalled nudges: the claim readings, the time, the ledger's path, and the seams a test replaces. */
export type RecordStalledNudgesInput = { readings: ReadingOfClaim[] | undefined; now: number; logPath: string; record?: typeof recordFailures; report?: LogSink; };
