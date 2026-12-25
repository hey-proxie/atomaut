import type { Claim } from "../../pulls/pr-ownership.types.ts";
import type { ClaimRecord } from "../../claims/claim-record.types.ts";
import type { landedWork } from "./claim-dating.ts";
import type { HostReads } from "./git-reads.types.ts";
import type { ClaimFacts, ClaimInput, PullRequestLists } from "./claim-types.types.ts";

/** A claim whose facts are not evaluated this tick, with the reason said to the caller. */
export type SkippedClaim = { skip: string; };
/** The inputs of the facts of one claim: the row, the git and label reads, the claim record and the pull request lists. */
export type FactsArguments = { input: ClaimInput; io: HostReads; record: ClaimRecord; prs: PullRequestLists; };
/** The label time of a claim, read at most once: the time its session's label was added, or `null`. */
export type LabelledAt = { at: number | null; };
/** The inputs of the readers of one claim: its row, reads, record, worktree, claimant and merged pull request. */
export type ReadersArguments = { input: ClaimInput; io: HostReads; directory: string; worktree: string | null; record: ClaimRecord; claimant: Claim; merged: ReturnType<typeof landedWork>["merged"]; };
/** The inputs of a claim's identity facts: its row, record, worktree and claim time. */
export type IdentityArguments = { input: ClaimInput; record: ClaimRecord; worktree: string | null; claimedAt: number; };
/** The inputs of a claim's pull request facts. */
export type PullRequestArguments = { input: ClaimInput; record: ClaimRecord; claimant: Claim; prs: PullRequestLists; merged: ReturnType<typeof landedWork>["merged"]; held: string | null; clockHeld: string | null; };
/** The commit and push readers of one claim. */
export type MoveReaders = { commit: ClaimFacts["commit"]; push: ClaimFacts["push"]; };
/** A thunk whose answer is remembered once it has been given. */
export type OnceRead<T> = () => T;
/** The answer a {@link OnceRead} remembers. */
export type OnceHeld<T> = { value: T; };
