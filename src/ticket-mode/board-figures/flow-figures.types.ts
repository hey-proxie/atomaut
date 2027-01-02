// @ts-check
/** The types of the figures of "How work flows": what they are read from. */
import type { ReadWindows } from "../claude-limits/reading.types.ts";
import type { RetroAnswer, Window } from "../retro-figures/figures.types.ts";
import type { ReviewLimits } from "../review-limits/limit-words.types.ts";
import type { KeptSessions, SkillWeek } from "../skill-cost/weekly/week.types.ts";

/** A release's deploy: its version, and when `current` was pointed at it, in epoch ms. */
export type Deploy = Readonly<{ version: string; at: number }>;

/** An answer that says up to when it was read. */
export type Dated = Readonly<{ until: number }>;

/** What each skill cost the ticket sessions of the 7 days up to `until`. */
export type SkillsRead = Readonly<{ until: number; rows: readonly SkillWeek[] }>;

/**
 * What the figures are read from, all kept already: the retro's answer from the board's own files (`own`) and the one a check-in last had worked out (`github`), the repositories the board names, the reviewer's limits,
 * Claude's and the deploy, each null where there is none, and what the skills cost, left out until it was read.
 */
export type FlowReads = Readonly<{ own: RetroAnswer | null; github: RetroAnswer | null; repositories: readonly string[]; limits: ReviewLimits | null; claude: ReadWindows | null; deploy: Deploy | null; skills?: SkillsRead; now: number }>;

/** The parts that are read in the background, each on its own. */
export type FlowPart = "the stage times" | "Codex's limits" | "Claude's limits" | "the deploy time" | "the skill cost";

/** What is kept of the background reads of one board, and when each was last begun. `deploy` is null until the deploy time was read, and then holds what was found. */
export type FlowKept = {
  own: RetroAnswer | null; repositories: readonly string[]; limits: ReviewLimits | null; claude: ReadWindows | null; deploy: Readonly<{ found: Deploy | null }> | null;
  skills?: SkillsRead; measuredSessions: KeptSessions;
  readonly begun: Map<FlowPart, number>; readonly failing: Set<FlowPart>; readonly underWay: Set<Promise<void>>;
};

/** What the retro's answer is worked out from off the board's thread. */
export type StagesAsk = Readonly<{ stateDir: string; repositories: readonly string[]; period: Window }>;

/** The pull requests counted by repository, the answer they are counted from, and the repositories the board names. */
export type Counted = Readonly<{ counts: ReadonlyMap<string, number>; answer: RetroAnswer; repositories: readonly string[] }>;

/** When a part is read again. */
export type Due = Readonly<{ part: FlowPart; every: number }>;

/** One background read of a part. */
export type PartRead = () => Promise<void>;

/** The board's clock as a test moves it. */
export type TestClock = { now: number };

/** A test's read that moves the clock it is given. */
export type ClockedRead = (clock: TestClock) => Promise<void>;

/** The windows of one provider's allowance, and the time they are sent at. */
export type WindowsAt = Readonly<{ windows: ReadWindows; now: number }>;
