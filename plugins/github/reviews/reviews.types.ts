import type { ReviewState } from "../../../src/plugins/contracts/code-host.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest.types.ts";
import type { PullNode, PullRead, PullSnapshots, RepositoryFlow } from "../pulls/pull-snapshot.types.ts";

/** The settings of the `gh` stand-in a review test reads from: whether its list query fails. */
export type GithubStubOptions = { listFails?: boolean };

/** The clock a review test moves: the time in ms the reads see. */
export type TestClock = { now: number };

/**
 * What the reviewer reads of a pull request, over the repository's snapshot. The reads are asynchronous: the instance's loop goes on while GitHub answers.
 */
export type ReviewReads = Readonly<{
  /**
   * The pull request's state as the reviewer sees it, or null when GitHub does not say: no reading, which the caller takes as no verdict. The policy judges it by the fields it names, through its trustOf and settledOf, and asking for the policy throws before anything is read where the gate does not load.
   * @param url the pull request's address
   * @param policy the reviewer's policy, which names the fields read and judges the pull request
   * @param options the read's switches: `fresh` drops what is held of its repository first, so the answer is read after the call
   */
  state(url: string, policy: CodeHostPolicy, options?: Readonly<{ fresh?: boolean }>): Promise<ReviewState | null>;
  /**
   * The pull request's state as GitHub names it, or null when it does not say. A merged or closed pull request is the one `retire` is for; an unreadable one is nothing to act on.
   * @param url the pull request's address
   */
  pullState(url: string): Promise<string | null>;
  /**
   * The state {@link ReviewReads.state} last answered for the pull request, if that was within {@link PEEK_MS}; null otherwise. Reads nothing.
   * @param url the pull request's address
   */
  peek(url: string): ReviewState | null;
}>;

export type Remembered = { state: ReviewState; at: number };

/** What the read of one pull request's state is given: its address, its snapshot, the policy's judge, the snapshots to read more from and how to remember the answer. */
export type StateAsk = {
  url: string; pull: { repository: string; number: number }; got: PullRead; judge: ReturnType<CodeHostPolicy["review"]>; snapshots: PullSnapshots; remember: (url: string, state: ReviewState) => void;
};

/** The author GraphQL names for a review or comment: its login and its type, or none. */
export type AuthorNode = { login?: unknown; __typename?: unknown } | null | undefined;

/** The identity of an author as the policy reads it: its login, and whether it is a bot. */
export type AuthorIdentity = { login: string; is_bot: boolean };

/** One event of a check of a head's rollup: its name, whether it started or completed, and when, in ms. */
export type CheckEvent = { name: string; event: "started" | "completed"; at: number };

/** The repository snapshots a review read comes from, and the clock it reads by. */
export type ReviewReadsOptions = { snapshots: PullSnapshots; now?: () => number };

/** The options of one read of a pull request's state: whether to read it fresh, past the sweep's snapshot. */
export type StateReadOptions = Readonly<{ fresh?: boolean }>;

/** What one read of a pull request's state is given: its address, the snapshots to read from, the policy and how to remember the answer. */
export type StateReadArguments = { snapshots: PullSnapshots; url: string; policy: CodeHostPolicy; options: StateReadOptions | undefined; remember: (url: string, state: ReviewState) => void };

/** The repository and number of a pull request whose state is read by its address. */
export type PullStateArguments = { snapshots: PullSnapshots; url: string };

/** What a peek is given: the remembered reads, the clock and the address of the pull request peeked at. */
export type PeekArguments = { read: Map<string, Remembered>; now: () => number; url: string };

/** The checks a pull request waits on, as its judgement reads them: the cut-short note, the required checks and the labels. */
export type JudgedPull = { checksCut?: string; requiredChecks?: readonly string[]; labels?: string[] };

/** A review of a pull request as the snapshot holds it, unchecked. */
export type PullReviewNode = { author?: { login?: string }; state?: string; body?: string; commit?: { oid?: string }; submittedAt?: string };

/** The repository and number a pull request URL names. */
export type RepositoryPull = { repository: string; number: number };

/** What the waited-on checks of a pull request are read from: its node, its flow, its repository and the snapshots. */
export type WaitedOnChecksArguments = { node: PullNode; flow: RepositoryFlow; repository: string; snapshots: PullSnapshots };

/** The page information of a pull request's labels: whether another page of them follows. */
export type LabelPageInfo = { hasNextPage: boolean };
