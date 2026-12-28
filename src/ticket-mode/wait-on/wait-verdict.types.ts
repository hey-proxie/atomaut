import type { Reading, Wait } from "./index.types.ts";

/** Where a wait stands, with the words for the prompt: `lines` has one per item (the failures first, then the rest), `reason` is the first failure's, and `ended` the items that are over, which a repeat guard compares a new declaration to. */
export type Verdict =
  | Readonly<{ outcome: "pending"; lines: readonly string[]; ended: readonly Wait[] }>
  | Readonly<{ outcome: "finished"; lines: readonly string[]; ended: readonly Wait[] }>
  | Readonly<{ outcome: "failed"; reason: string; lines: readonly string[]; ended: readonly Wait[]; stuck?: readonly string[] }>;

/** The latest completed reading of a note's declared wait: what it judged, when the read STARTED (a reading must have started at or after a deadline to say what was pending then), the card's line for it, and the readings it came from. */
export type Judged = Readonly<{ verdict: Verdict; readAt: number; text: string; readings: readonly Reading[] }>;

/** The parts of a pull request reading a test overrides: its review and when it is wanted merged. */
export type PullOverrides = { review?: "APPROVED" | "CHANGES_REQUESTED"; until?: "merged" | "reviewed" };

/** A fleet job's reading: its facts, when it could be read. */
export type JobRead = { job: unknown };

/** A pull request's reading: its facts, when it could be read. */
export type PullRead = { pull: unknown };

/** The leases a wait holds, as they were read. */
export type HeldRead = { held: unknown };

/** An answer read from a session. */
export type ResultRead = { result: unknown };

/** A ticket's state as the tracker names it. */
export type StateRead = { stateType: string };
