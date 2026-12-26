import type { BrokenDeadlock } from "./readings/b4-cycle.types.ts";
import type { DeadlockEpisode } from "./readings/b4-cycle.types.ts";
import type { Sample } from "./blocking-impact.types.ts";


/** A listed agent as the test fakes give it: its label and its status. */
export type LabelledAgent = { label: string; status: string };
/** The herdr command runner a delivery is given: it takes the command's arguments and returns what herdr printed. */
export type HerdrCommandRunner = (arguments_: string[]) => string;

/** A refused case of a delivery: its name, and the check it must pass on what was delivered and the herdr it ran on. */
export type DeliveryCheck<Delivered, Herdr> = { name: string; check: (got: Delivered, herdr: Herdr) => void };

/** A refused case of a delivery: its name, and the check it must pass on what was delivered. */
export type DeliveryOnlyCheck<Delivered> = { name: string; check: (got: Delivered) => void };

/** A tracker a declaration file names: its key, the repository it is in, and the board it reads from. */
export type TrackerDeclaration = { key: string; repo: string; board: { owner: string; number: number } };

/** Puts back what a test changed for its own run. */
export type Restore = () => void;

/** The declaration file: the trackers it declares. */
export type DeclarationFile = { tracker: TrackerDeclaration[] };

/**
 * One holder's shelving at one tick: the shelved rows, and the held rows that shelve them. `heldIn` is the keyed tracker the held rows are in (absent for the home tracker's), which is where a row
 * write goes; `null` when one holder's held rows are in two trackers, whose bare numbers a row write cannot tell apart, so none is made.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- heldIn is left out for the home tracker (blocking-impact.ts:331) and null when a holder's held rows are in two trackers (blocking-impact.ts:326), and both are kept in the saved state file
export type Holding = { rows: number[]; heldRows: number[]; heldIn?: string | null };

/** `escalated` is the episode's product-manager order (agent-org#1426), absent in a record written before it, which reads as `false`. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- heldIn is left out for the home tracker (blocking-impact.ts:331) and null when a holder's held rows are in two trackers (blocking-impact.ts:326), and both are kept in the saved state file
export type Episode = { since: number; rows: number[]; heldRows: number[]; fired: boolean; escalated?: boolean; heldIn?: string | null };

/**
 * `holdings` is the LAST tick's count for every holder, below the incident threshold too, so a wake can say what a claim blocks (#4605); absent in a record written before that.
 * `deadlocks` are the cycles the last tick read, and `brokenDeadlocks` the ones it stopped reading in the last 24 hours (agent-org#5009); both absent when there are none.
 */
export type BlockingRecord = {
  at: number; episodes: Record<string, Episode>; samples: Sample[]; holdings?: Record<string, Holding>;
  deadlocks?: Record<string, DeadlockEpisode>; brokenDeadlocks?: (BrokenDeadlock & { at: number })[];
};

export type TopBlocker = { holder: string; row: number | null; rows: number; minutes: number; rowMinutes: number };

/** What the daily pass counts: the cycles read in the window, and how long each stood. `minutes` of a standing one is its age at `now`. */
export type DeadlockSummary = { found: number; standing: { key: string; minutes: number }[]; broken: { key: string; minutes: number; escalated: boolean }[] };

/** A row a close reads: its number and its labels. */
export type LabelledRow = { number: number; labels: string[]; };

/** A session still owing an answer on a row. */
export type OwedAnswer = { number: number; session: string; };

/** A row a `Closes: none` names as its own, and the reason it is left open. */
export type LeftoverRow = { number: number; reason: string; };
