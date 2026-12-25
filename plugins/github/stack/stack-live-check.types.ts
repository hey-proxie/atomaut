import type { AsyncGh } from "../index.types.ts";

/** The options of the fake GitHub that a live check test sets up. */
export type FakeGitHubOptions = { mergeRefused?: string; deleteOnMerge?: boolean; deleteFails?: boolean };

/** The arguments of `apiAnswer`. */
export type ApiAnswerArguments = { refs: Map<string, string>; commitTo: (arguments_: string[]) => string; deleteRef: (arguments_: string[]) => string; shaOfRef: (name: string) => string; };

/** The arguments of `prAnswer`. */
export type PrAnswerArguments = { pulls: Pull[]; refs: Map<string, string>; viewOf: (pull: Pull) => string; pullAt: (url: string) => Pull; createPull: (arguments_: string[]) => string; mergePull: (arguments_: string[]) => string; };

/** A pull request as the stack live check reads it in these tests. */
export type Pull = { number: number; base: string; head: string; state: string };

/** The arguments of `runLiveCheck`. */
export type RunLiveCheckArguments = { repo: string; runId: string; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `cleanUp`. */
export type CleanUpArguments = { repo: string; branches: string[]; pulls: string[]; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `closePulls`. */
export type ClosePullsArguments = { pulls: string[]; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `closePullOrSay`. */
export type ClosePullOrSayArguments = { url: string; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `closeOpenPull`. */
export type CloseOpenPullArguments = { url: string; gh: AsyncGh };

/** The arguments of `deleteBranch`. */
export type DeleteBranchArguments = { repo: string; branch: string; gh: AsyncGh; log: (line: string) => void };

/** What `viewOf` answers. */
export type ViewOfResult = { state: string; base: string; head: string; headOid: string };

export type ChainArguments = { repo: string; names: LiveCheckNames; gh: AsyncGh; log: (line: string) => void; branches: string[]; pulls: string[] };

/** The arguments of `openBase`. */
export type OpenBaseArguments = { repo: string; names: LiveCheckNames; mainSha: string; gh: AsyncGh; branches: string[]; pulls: string[] };

/** The arguments of `openStacked`. */
export type OpenStackedArguments = { repo: string; names: LiveCheckNames; gh: AsyncGh; branches: string[]; pulls: string[] };

/** The arguments of `mergeBase`. */
export type MergeBaseArguments = { repo: string; names: LiveCheckNames; baseUrl: string; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `retargetHeld`. */
export type RetargetHeldArguments = { repo: string; names: LiveCheckNames; stackedUrl: string; gh: AsyncGh; log: (line: string) => void };

/** The arguments of `requireBranchKept`. */
export type RequireBranchKeptArguments = { repo: string; branch: string; mergedUrl: string; gh: AsyncGh };

/** The arguments of `createBranch`. */
export type CreateBranchArguments = { repo: string; branch: string; sha: string; gh: AsyncGh };

/** The arguments of `openPull`. */
export type OpenPullArguments = { repo: string; base: string; head: string; gh: AsyncGh };

/** The names of the branches and pull request that one live check creates. */
export type LiveCheckNames = Readonly<{ scratch: string; base: string; stacked: string }>;
