import type { CheckRecord } from "../check-record.types.ts";

/** A park as the route reads it: `until` is checked by the park itself, so it is whatever the body held. */
export type ParkRequest = Readonly<{ result: "later"; evidence: string; until: unknown; by: "person" | "agent"; who?: string }>;

/** The park a request asks, and when. */
export type ParkOptions = Readonly<{ request: ParkRequest; now: number }>;

/** A parked check: it has the reason it waits and the start of the day it comes back. */
export type ParkedRecord = CheckRecord & Readonly<{ dueAt: number; readAgain: NonNullable<CheckRecord["readAgain"]> }>;

/** Today, and the first and last day a check may be parked until, as `YYYY-MM-DD`. */
export type ParkDays = Readonly<{ today: string; first: string; last: string }>;
