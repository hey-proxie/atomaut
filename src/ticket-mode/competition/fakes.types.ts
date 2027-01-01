/**
 * Types of `fakes.ts`: what the builders and reviewers of a simulated competition do.
 */
import type { Built, Cost, Limits, Result, Reviewed, StageRecord, Used } from "./competition.types.ts";

export type Scenario = Readonly<{
  name: string;
  /** What the case is, as a reader is told it. */
  shows: string;
  builds: readonly [Built, Built];
  /** What a reviewer answers in a round. Without it every reviewer prefers candidate a. */
  reviews?: (round: number, reviewer: number) => Reviewed;
  limits?: Partial<Limits>;
  /** The starting tree fails its own check. */
  isStartBroken?: boolean;
  /** What a builder costs whatever share it was given, as a provider that ignores its cap would. */
  buildUsd?: number;
  buildMinutes?: number;
  /** The programs, counted from 1 as they start, that take the stage down with them. */
  lostAt?: readonly number[];
  /** The program at whose start the ticket is removed. */
  removedAt?: number;
  /** The program at whose start the strategy is turned off. */
  offAt?: number;
}>;

export type Played = Readonly<{ result: Result; cost: Cost; record: StageRecord; programs: readonly string[]; elapsedMs: number }>;

/** One made-up program: its name in the log, the minutes it takes and what it answers. */
export type Made<Answer> = Readonly<{ name: string; minutes: number; used: Used<Answer> }>;
