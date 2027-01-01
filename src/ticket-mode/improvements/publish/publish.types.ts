import type { PullState } from "../../../plugins/contracts/code-host-rows-facts.types.ts";
import type { Results } from "../../../ticket-eval/results.types.ts";
import type { Comparison } from "../../../ticket-eval/verdict.types.ts";
import type { ImprovementSettings } from "../../settings/index.types.ts";
import type { CandidateAsk, MadeCandidate } from "../candidate.types.ts";
import type { Attempt } from "../ledger.types.ts";
import type { Proposal } from "../propose.types.ts";
import type { Board } from "../sources.types.ts";

/** What `publish` is asked: the proposal's name, and the atomaut checkout whose `origin` the draft goes to, null for the installed tool's. */
export type PublishAsk = Readonly<{ id: string; repo: string | null }>;

/** The code host as `publish` uses it: which repository a checkout's `origin` is, the pull requests of a branch, and the program that writes one. */
export type CodeHost = Readonly<{
  repositoryOf: (checkout: string) => string | undefined;
  pullsOf: (repository: string, branch: string) => readonly PullState[];
  gh: (commandArguments: string[]) => void;
}>;

/** The git of a draft: the host's, or a test's stand-in. */
export type DraftTree = Readonly<{
  remake: (ask: CandidateAsk) => MadeCandidate;
  originOf: (source: string) => Pick<Target, "url" | "branch">;
  refuseStale: (made: MadeCandidate, target: Target, now: number) => void;
  branchesOf: (target: Target, prefix: string) => readonly string[];
  commit: (draft: Remade, added: readonly Added[]) => Promise<void>;
  push: (draft: Remade) => void;
}>;

/**
 * `accept` runs an Acceptance command in a checkout, and answers its exit code; `settings` reads `tickets.improvements` at each call, from the board's host file when not given; `tree` is the
 * host's git when not given.
 */
export type PublishDependencies = Readonly<{
  board: Board; now: () => number; toolRoot: string; environment: NodeJS.ProcessEnv; codeHost: CodeHost;
  accept: (command: string, checkout: string) => number; settings?: () => ImprovementSettings | undefined; tree?: DraftTree;
}>;

/** A proposal whose results, worked out again, qualify. */
export type Qualified = Readonly<{ folder: string; proposal: Proposal; attempt: Attempt; results: Results; comparison: Comparison }>;

/** Where a draft goes: the checkout read from, its `origin`, and the repository and default branch there. */
export type Target = Readonly<{ source: string; url: string; repository: string; branch: string }>;

/** The tried candidate made again, and the branch its draft is opened from. */
export type Remade = Qualified & Readonly<{ made: MadeCandidate; target: Target; head: string; work: string }>;

/** The files a draft's commit adds beside the passage. */
export type Added = Readonly<{ path: string; text: string }>;
