/** Types of `filing.ts`. */
import type { TriageFiling } from "../../../queue-store/triage-runs.types.ts";
import type { Standing } from "../standing.types.ts";
import type { Part } from "../ticket-text.types.ts";

/** The part to file next, how many more the day takes, and its place in the turn. */
export type Next = Readonly<{ part: Part; allowance: number; at: number }>;

/** A filing the route did not answer with a ticket. */
export type Refusal = Readonly<{ filing: TriageFiling; part: Part; status: number; answer: unknown }>;

export type Turn = Readonly<{ parts: readonly Part[]; standing: readonly Standing[]; filings: readonly TriageFiling[]; left: number }>;
