import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { ReplanMove } from "../board-view/file-holds/moved-paths.types.ts";
import type { PlanHeld } from "../held-plans/held-plans.types.ts";

/** One merged pull request of a blocker, and the file that holds what it found (A11-167): the planner of a dependent, and its worker, are told to read it. */
export type Finding = Readonly<{ key: string; number: number; url: string; title: string; file: string }>;

/** One blocker as the planner's section lists it: its pull requests with their state and title, and for each the findings the board read, when it did. */
export type Listed = Readonly<{ key: string; status: string; pulls: readonly Readonly<{ url: string; state: PullState; title: string; finding?: Finding }>[] }>;

/**
 * A pull request the code host holds for the ticket (A11-240): its address, repository and state, and what the board could read of it. `head` and `failing` are read of an open one (null when they could not be), and `declared` is what its body says of the
 * ticket: the words of its `Partial:` line (`partial`), that it completes the ticket (`closes`), or nothing.
 */
export type OpenedPull = Readonly<{ url: string; repo: string; state: "open" | "merged" | "closed"; head: string | null; failing: readonly string[]; declared: Readonly<{ kind: "partial"; remains: string } | { kind: "closes" }> | null }>;

/** Why a planning run plans a ticket again (A11-167): the plan files the board copied, what changed in the description, and whether a blocker's findings reached it after the plan was written. */
export type Replan = Readonly<{ files: readonly string[]; change?: Readonly<{ from: string; to: string }>; findings: boolean; refused?: string; held?: PlanHeld; moved?: readonly ReplanMove[] }>;
