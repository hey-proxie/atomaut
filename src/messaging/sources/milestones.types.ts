import type { readFileSync } from "node:fs";

import type { CannotAsk, LineLogger } from "./stall.types.ts";

/** The reasons a declaration is refused, with the cause when there is one. */
export type RefusalDetails = { reason: string; source: string; options?: { cause?: unknown; } };

/** The condition a declared moment names: a row or a pull request by its number, or a release by its tag. */
export type When = { subject: "row" | "pull"; repo: string | null; number: number } | { subject: "release"; repo: string | null; tag: string };

/** One declared moment: its key, the sentence the chairman is told, and the condition that makes it true. */
export type Milestone = { key: string; what: string; when: When };

/** The options of `readMilestonesFile`: the reader for the file, `readFileSync` by default. */
export type ReadMilestonesOptions = { read?: typeof readFileSync; };

/** The number-and-confirmation condition of one row or pull request, as the file writes it. */
export type NumberedCondition = { when: Record<string, unknown>; subject: "row" | "pull"; entry: string; source: string };

/** A row or a pull request, by its number, in a repository. */
export type NumberQuery = { repo: string; number: number };

/** A repository, by its `owner/name`. */
export type RepositoryQuery = { repo: string };

/** The three GitHub reads the milestone conditions use. */
export type MilestoneReaders = {
  readIssue: (query: NumberQuery) => Promise<Record<string, any>> | Record<string, any>;
  readPull: (query: NumberQuery) => Promise<Record<string, any>> | Record<string, any>;
  readReleases: (query: RepositoryQuery) => Promise<unknown> | unknown;
};

/** Whether a declared moment has come true, and if so when, and the link to it. */
export type Condition = { met: false } | { met: true; at: number; link: string | null };

/** A condition that has come true. */
export type MetCondition = Extract<Condition, { met: true }>;

/** A ledger line the milestones source writes, so the moment is not told twice. */
export type MilestoneNote = { reason: string; key: string };

/** The options of `observeMilestones`: the declared moments and what the run needs to read them. */
export type MilestoneOptions = { milestones: readonly Milestone[]; readers: MilestoneReaders; seen: Set<string>; defaultRepo: string; log?: LineLogger; };

/** What `observeMilestones` reports: the events to send, the ledger lines to write, and the conditions that could not be read. */
export type MilestoneObservation = { events: Record<string, unknown>[]; notes: MilestoneNote[]; cannotAsk: CannotAsk[]; };

/** A declared moment, with the reading of its condition. */
export type MilestoneReading = { milestone: Milestone; condition: Condition };

/** A declared moment, by its key. */
export type KeyedMoment = { key: string; };

/** Whether the read of the declared moments was complete. */
export type BaselineOptions = { complete: boolean; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** The world a fake reader answers from: the issues by number, the pulls by number and the releases. */
export type ReadersWorld = { issues?: Record<number, Record<string, any>>; pulls?: Record<number, Record<string, any>>; releases?: Record<string, any>[]; };
