import type { Spread } from "./measure.types.ts";
import type { Cell, Failing, Happening, ScenarioPull } from "./simulator.types.ts";

/** One change as the replay puts it in the queue: the minute it arrives, and the files it touches, or null when they were not read. */
export type Arrival = Readonly<{ at: number; files: readonly string[] | null; failing: "never" | "alone" | Readonly<{ with: number }> }>;

/** An arrival with the number it has in the replay. */
export type Numbered = Readonly<{ arrival: Arrival; number: number }>;

/** What one repository's history holds for a replay. `runMinutes` is what one run takes on the clock, and `measured` how long approval to merge took, in minutes. */
export type History = Readonly<{ merged: readonly Arrival[]; failed: readonly Arrival[]; unapproved: number; runMinutes: number; measured: Spread }>;

/** What a scenario is made of: the arrivals in the order they come. */
export type Replayed = Readonly<{ pulls: ScenarioPull[]; happenings: Happening[]; failing: Failing[]; required: Cell[] }>;

/** What one rule did with one history. Delays are in minutes, from a change's arrival to its landing. */
export type Outcomes = Readonly<{ landed: number; returned: number; runs: number; testingHours: number; landedPerTestingHour: number; delay: Readonly<{ median: number | null; p90: number | null }> }>;

/** Both rules on the same arrivals. */
export type Comparison = Readonly<{ oneAtATime: Outcomes; grouped: Outcomes }>;

/** The replay of one repository: with no two changes failing together, and with that at the measured rate of failed attempts. */
export type Shadow = Readonly<{ history: History; rate: number; noInteraction: Comparison; interaction: Comparison }>;
