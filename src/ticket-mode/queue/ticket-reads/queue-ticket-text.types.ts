import type { ReplanMove } from "../../board-view/file-holds/moved-paths.types.ts";
import type { BlockerPullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import type { PlanStamp } from "../../plan-claims/plan-stamp.types.ts";
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import type { RunChoice } from "../queue-entries-and-outcomes.ts";

/** A change to a ticket's description the board noticed: when, the description before and the description after. */
export type TicketChange = Readonly<{ at: number; from: string; to: string }>;

/**
 * What a queued run's planner was given from a merged pull request of one of its blockers: the blocker's key, the pull request's number and title, and the file under the ticket's folder that holds
 * its title, body and the sections it added. Recorded by the pull request's address.
 */
export type Learned = Readonly<{ key: string; number: number; title: string; file: string }>;

/** What an attached plan says of the text it was planned against: its stamp, and the pull requests its `## What the blockers found` section names. */
export type PlannedAgainst = PlanStamp & Readonly<{ named: readonly string[] }>;

/** A change to a ticket's text, and the read it was made from. */
export type TicketChangeRead = { change: TicketChange; read: TicketRead };

/** A pull request whose learned text is recorded, and what was learned. */
export type LearnedPull = { url: string; learned: Learned };

/** A pull request a run declared as a blocker of its ticket. */
export type DeclaredPull = { url: string; declared: BlockerPullDeclared };

/** A ticket's replan: the choice it runs on, the paths it held before, and the change that caused it. */
export type Replan = { plan: RunChoice; previous: readonly string[]; change: TicketChange | undefined; now?: number; moved?: readonly ReplanMove[] };
