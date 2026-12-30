import type { StartHow } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewerClaimAnswer } from "../../../src/plugins/manifest/reviewer.types.ts";

/** What claiming a head came to: the reviewer may start (`tookOver` names an expired claim it took over, `unclaimed` that it starts WITHOUT a claim and why), or the refusal that starts none (`unclaimed` when the claim is why). */
export type Claimed = Readonly<{ tookOver: string | null; unclaimed?: string }> | Readonly<{ refusal: string; unclaimed?: string }>;

/** What a claim is asked for: the pull request, its head, the checkout, whether the head was reviewed before and how the claim waits. */
export type ClaimRequest = { pr: string; head: string; tree: string; rereview: boolean; claimWaits: StartHow["claimWaits"] };

/** What the claim is asked of the code host: the repository, the head, the checkout and the rest of the request. */
export type ClaimAsk = { repository: string; head: string; tree: string; rereview: boolean; claimWaits: StartHow["claimWaits"] };

/** A claim's answer, with the pull request, head, checkout and answer it is about. */
export type ClaimAnswerOf = { pr: string; head: string; tree: string; answer: ReviewerClaimAnswer };

/** A claim entry a head's listing shows: its id, its description and when it was created. */
export type ClaimEntry = Readonly<{ id: number; description: string; created: number }>;

/** A repository and the head a claim is read or written on. */
export type ClaimRepositoryHead = { repo: string; sha: string };

/** A claim's target: the pull request, its head and the checkout the claim's token is minted in. */
export type ClaimTarget = { pr: string; head: string; tree: string };

/** A claim's write: the repository, the head and the checkout the token is minted in. */
export type ClaimWrite = { repo: string; sha: string; tree: string };

/** Writes one description under the claim's context on a head. */
export type ClaimWriter = (description: string) => Promise<void>;
