/** The shapes a claim's facts, its reading and the reading's context take, and the pull request and claim-input shapes the claim-stall readings consume. */

import type { DeclarationReading } from "../../agents/worker-state.ts";
import type { RowComment } from "../../claims/claim-record.types.ts";
import type { workAtRisk } from "./holder-work-at-risk.ts";

/**
 * Everything the reading knows about ONE claimed row. The four git facts (`commit`, `push`, `file`, `work`) are THUNKS that {@link claimFactsFrom} MEMOISES, so a row costs only the reads its reading asks for, each at most once per tick (agent-org#1083): a row an open pull request owns costs no git at all, a row that is plainly moving (a comment or a commit inside N) costs no `git status`, and a tick pays for a worktree only when the cheap signals already say it has been quiet. A thunk that throws {@link Unreadable} is not cached, and {@link readClaim} turns it into `holding`. `nothing` (#3407): the claim names no git object on purpose, so it can be nudged and never released
 */
export type ClaimFacts = { row: number, title?: string, session: string, claimedAt: number, branch: string | null, worktree: string | null, comment: number | null, commit: () => number | null, push: () => number | null, file: () => number | null, work: () => ReturnType<typeof workAtRisk>, openPrs: number, mergedPr: { number: number, mergedAt: number, repoKey?: string, head?: string } | null, waiting: string | null, blockedBy: number[], waitKind?: string | null, ownPrs?: import("../../claims/idle-claimant.types.ts").IdlePr[], nothing?: boolean, declared?: DeclarationReading, mergedHeld?: string, clockHeld?: string, };
export type Reading = { kind: "moving", lastMoveAt: number } | { kind: "pr-owned" } | { kind: "waiting", waiting: string } | { kind: "nudge", lastMoveAt: number, idleMs: number, idle?: boolean, count?: number, unanswered?: number } | { kind: "nudged", nudgedAt: number, deliveredAt: number | null, lastMoveAt: number, idle?: boolean, idleSince?: number, idleAgain?: true, count?: number } | { kind: "idle-watch", since: number } | { kind: "vacating", since: number } | { kind: "release", why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", lastMoveAt: number | null, idleMs: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], since?: number, idle?: boolean, interrupt?: boolean, count?: number, idleSince?: number } | { kind: "holding", why: string, expected?: boolean };

export type OpenPr = import("../../claims/idle-claimant.types.ts").IdlePr & { headRefName?: string, title?: string };
export type MergedPr = { number: number, headRefName?: string, mergedAt?: string, title?: string, labels?: ({ name?: string } | string)[] };
/**
 * the OTHER tracked code repositories' lists (#3075), each member tagged with the `repoKey` it came from. `open: null` is a read that was refused, and is never "none open".
 */
export type ElsewherePrs = { open: OpenPr[] | null, merged: MergedPr[] | null };
/**
 * `openPrs` and `mergedPrs` are the HOME repository's; `elsewhere` is absent for a project with one code repository; `trackerRepo` is the home repository's `owner/repo`, which a pull request title's reference names (`ownsPr`'s third rung); `sessionRows` is how many claimed rows the session holds, and its label (the fourth rung) counts only for a session holding one
 * `now` (#612) is the tick's time, and with `intervalMs` (the stall interval, as `readClaim`'s context has it) it decides whether the claim record is old enough that the session label's time could be
 * the later start: absent, the caller does not date the clock and `claimedAt` is the record's, as it was before.
 */
export type ClaimInput = { row: number, title?: string, session: string, waiting: string | null, blockedBy: number[], comments: RowComment[], openPrs: OpenPr[], mergedPrs: MergedPr[] | null, elsewhere?: ElsewherePrs, repo: string, trackerRepo?: string, sessionRows?: number, waitKind?: string | null, now?: number, intervalMs?: number };

/**
 * keyed by row number, one memory or the other per row: a nudge (`idle` when it was the idle-claimant's, #2999), the tick a session was first found gone, or the tick a holder was first found idle.
 */
export type StallState = Record<string, { session: string, nudgedAt?: number, goneSince?: number, idleSince?: number, idle?: boolean, nudges?: number }>;

export type ReadingContext = {
        now: number; restartAt: number | null; nudge: { nudgedAt: number; deliveredAt: number | null; idle?: boolean; count?: number; } | null;
        agents?: { label: string; status: string; }[] | null; goneSince?: number | null; idleSince?: number | null; intervalMs?: number;
    };

export type PullRequestLists = { open: OpenPr[]; merged: MergedPr[] | null; };
