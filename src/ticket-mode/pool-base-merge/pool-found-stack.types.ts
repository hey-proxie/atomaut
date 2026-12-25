// @ts-check

// @ts-check

/** An open pull request of a stack: its address, the ticket of the member below it, and that ticket's pull requests in the same repository, one of which is the member it is stacked on. */
export type StackMember = Readonly<{ url: string; key: string; candidates: readonly string[] }>;

/** A {@link StackMember} the board found, with the branch of the member below. */
export type FoundMember = StackMember & Readonly<{ branch: string }>;

/** An open pull request that merges into a branch of no run on the queue, or, once `moved` to the default branch, merged into one. */
export type UnplacedPull = Readonly<{ url: string; branch: string; moved?: true }>;

/** The stacks a sweep found: the members it placed and the pull requests it left unplaced. */
export type FoundStacks = Readonly<{ members: readonly FoundMember[]; unplaced: readonly UnplacedPull[] }>;

/** The branch below a pull request, and whether it was `moved` off it to the default branch. */
export type Below = Readonly<{ branch: string; moved?: true }>;

/** The members and unplaced pull requests a sweep has placed so far. */
export type PlacedPulls = { members: FoundMember[]; unplaced: UnplacedPull[] };

/** A pull request's address and the default branch of its repository. */
export type LogBaseQuery = { url: string; defaultBranch: string };

/** A pull request, with the branch below it, to place on a run. */
export type PlacedPullInput = { url: string; repo: string; base: Below };

/** A pull request's address, repository and branch, to find the run it sits under. */
export type MemberBelowQuery = { url: string; repo: string; branch: string };

/** A pull request of a test run: its address and repository. */
export type RunPullSpec = { url: string; repo?: string };
