import type { IdleReading } from "../../claims/idle-claimant.types.ts";
import type { ClaimFacts, Reading, ReadingContext } from "./claim-types.types.ts";

/** A row's pull requests with their failing checks named, for the reads that need the red ones. */
export type WithRedChecks<T> = (T & { failingChecks: string[] })[];
/** The inputs of the reading of a nudged holder that is idle again: the nudged reading, the idle reading, the facts and the context. */
export type IdleAgainArguments = { held: Reading & { kind: "nudged"; }; idle: IdleReading; facts: ClaimFacts; context: ReadingContext; };
/** A pull request as far as its opening time is read. */
export type CreatedAtPr = { createdAt?: string };
/** The trees a pull request's work was read in, when any was. */
export type TreesRead = { trees?: string[]; };
