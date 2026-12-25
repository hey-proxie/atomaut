/**
 * The shapes the prune passes between its modules: the report a run fills, what a tree is known to hold, and the context one run is made in.
 */
import type { OpenPullHeads } from "../ticket-port/open-pull-heads.ts";
import type { TicketHold } from "../ticket-mode/worktree-ready/worktree-hold.types.ts";
import { claimRefusal, recordRemoval, rowsClosed } from "../worktree/worktree-removal.ts";
import type { WorktreeGit } from "./worktree-git.ts";

export type WorktreeAssessment = { path: string, branch: string | null, merge: "merged" | "not-merged" | "unknown", workingTreeClean: boolean | "unknown", contentMerged: boolean, recentlyActive: boolean | "unknown", ignorable: string[], };

/** `recovery` is the line a removed DIRTY tree prints (#4620) and `salvaged` the refs it was pinned under; `reason` is why a DIRTY one stayed. */
export type ReportedWorktree = { path: string, branch: string | null, cleared?: string[], recovery?: string, salvaged?: string[], reason?: string };
export type PruneReport = { removed: ReportedWorktree[], records: (ReportedWorktree & { reason: string })[], held: (ReportedWorktree & { reason: string })[], dirty: ReportedWorktree[], cherryPicked: ReportedWorktree[], inconclusive: ReportedWorktree[], active: ReportedWorktree[], gone: ReportedWorktree[], goneKept: (ReportedWorktree & { reason: string })[], skippedPrimary: string | null, unexamined: number, };

export type StrandedWorktree = { path: string, branch: string | null, files: number, insertions: number, deletions: number, onMain: boolean | "unknown", commitsAhead: number | "unknown", retiredSession: boolean };

/** What a DIRTY tree needs before removal: `salvage` is whether tracked edits must be pinned first; `ignorable` is `cleanliness`'s. */
export type Recovery = { head: string, branch: string | null, salvage: boolean, ignorable: string[], intentToAdd: string[] };
export type RecoveryVerdict = { into: "recoverable", recovery: Recovery } | { into: "dirty", reason: string } | { into: "active" } | { into: "inconclusive" };

/** `read: false` carries the reason; a failed listing is never an empty list, because "could not read" is not "nobody has a PR open". */
export type OpenPulls = OpenPullHeads;

export type PruneContext = { git: WorktreeGit, now: number, dryRun: boolean, primaryPath: string | null, mainLine: Set<string> | null, report: PruneReport, hash?: (file: string) => string, rowsClosed: typeof rowsClosed, pause: () => void, remove: (path: string, deps: { git: WorktreeGit }) => void, claim?: typeof claimRefusal, record?: typeof recordRemoval, removeByRef: boolean, openPulls: OpenPulls | null, ticketHold: TicketHold, };
