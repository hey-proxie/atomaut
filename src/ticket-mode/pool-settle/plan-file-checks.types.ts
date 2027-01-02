import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { KeptClosedWork } from "../brief-text/closed-work-account.types.ts";
import type { Narrowing } from "../narrowed-lines/narrowed-lines.types.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import type { Move } from "../pool-ticket-text/after-merge-move.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/**
 * What a plan is checked against besides its files being plain markdown: the pull requests its brief listed and the addresses the stop hook's one automatic retry named for them (A11-207), and the paths other
 * tickets held when the brief was written, the sibling leftovers it listed (HEY-656), and whether the retry for a folder claim was made (A11-212), and the description the planner read, which the plan is held to follow the Decisions of (A11-250).
 */
export type PlanChecks = Readonly<{ key: string; given?: readonly string[]; retried?: readonly string[]; siblings?: readonly string[]; claims?: readonly HeldClaim[]; claimsProblem?: string; claimsRetried?: boolean; description?: string; screen?: Pick<Ticket, "description" | "labels">; closed?: readonly KeptClosedWork[]; allowsStatedConflict?: boolean }>;

/**
 * A refused plan: the board's words, and `planner` when its planner can fix it, with the plan's moves when the refusal is of its `## After-merge checks` section (A11-288). `contradicts` marks a plan that states a conflict
 * with a person's decision, which ends naming that item of the escalation list (A11-492).
 */
export type Refused = Readonly<{ refusal: string; planner?: Readonly<{ moves?: readonly Move[] }>; contradicts?: true }>;

/** What `checksFor` is given to check a plan against: the pull requests it was briefed with, the ticket's text as the planner read it, the ticket, and its closed work. */
export type ChecksOptions = Readonly<{ given: readonly string[] | undefined; read: TicketRead | undefined; ticket: Ticket; closed: readonly KeptClosedWork[] }>;

/** The files a plan attaches, the Before-merge lines the plan moves to After merge and the lines it narrows. */
export type PlannedFiles = { files: string[]; moves: Move[]; narrowings: Narrowing[] };

/** The Before-merge lines a plan moves to After merge and the lines it narrows, when it passes the checks. */
export type MovedPlan = { moves: Move[]; narrowings: Narrowing[] };

/** A plan that passes the checks moves `moves`; one that does not is refused, and the refusal says why. */
export type PlanRungs = Refused | MovedPlan;

/** The parts of a plan's checks that the text rungs read: the ticket's screen, and the pull requests and closed work the plan must account for. */
export type TextRungChecks = { screen: PlanChecks["screen"]; siblings: readonly string[]; given: readonly string[]; retried: readonly string[]; closed: readonly KeptClosedWork[]; };

/** The parts of a plan's checks that the moves rungs read: the ticket's text the planner read, and its screen. */
export type MovesRungChecks = { description: string | undefined; screen: PlanChecks["screen"]; allowsStatedConflict: boolean; };

/** The parts of a plan's checks that the folder-claim rung reads: the ticket, the paths other tickets held, and whether the claims could be read and retried. */
export type ClaimsRungChecks = { key: string; claims: readonly HeldClaim[]; claimsProblem: string | undefined; claimsRetried: boolean; };
