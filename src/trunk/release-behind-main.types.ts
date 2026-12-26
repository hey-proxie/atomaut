/** the latest release; `at` is epoch ms of its publish or release time */
export type Release = { name: string, version: string, at: number };

/**
 * a commit made after the release; `touches` is a non-test file under a releasable path; `declared` is the reason of a `no-release:` line in its pull request's body
 */
export type Commit = { sha: string, at: number, pr: number | null, touches: boolean, declared: string | null };

/** `release: null` is a repository that has never released, which is a reading and not a gap */
export type RepositoryFact = { repo: string, release: Release | null, commits: Commit[], unexamined: number, truncated: boolean } | { repo: string, unreadable: string };

/** The verdict on one repository: whether it is behind, clear, or unknown, with what it rests on. */
export type Verdict = { repo: string, verdict: "tripped" | "clear" | "unknown", detail: string, discriminator?: string, firstTrippedAt?: number };

/** a `dora` entry of `.agent-org/project.json` */
export type Repository = { repo: string, release: { kind: "npm", package: string } | { kind: "tag" }, releasablePaths: string[] };

/** Runs a `gh` command and returns its output. */
export type Gh = (commandArguments: string[]) => string;

/** Reads the npm registry for a package: the HTTP status it answered and its body. */
export type Registry = (npmPackage: string) => { status: string, body: string };

/** A repository whose release was read, so it has commits (it is not `unreadable`). */
export type ReadableFact = Extract<RepositoryFact, { release: unknown; }>;

/** What a repository with nothing behind it is judged from. */
export type NothingBehindInput = { fact: ReadableFact; declared: Commit[]; limits: string; };

/** What a repository behind its own `main` is judged from: its oldest unreleased commit, and the rest. */
export type BehindInput = { fact: ReadableFact; now: number; oldest: Commit; more: Commit[]; declared: Commit[]; limits: string; };

/** The declared repositories and the two ways they are read. */
export type ReleaseBehindInput = { gh: Gh; registry: Registry; repositories: Repository[]; };

/** The two ways a repository's release is read: `gh` and the npm registry. */
export type ReleaseReaders = { gh: Gh; registry: Registry; };

/** The pull request a commit came in by, and the first `no-release:` reason among them. */
export type PullFacts = { pr: number | null; declared: string | null; };

/** The commit and the paths whose files ship, which decide whether the commit touches a shipped file. */
export type TouchesInput = { gh: Gh; repo: string; sha: string; releasablePaths: string[]; };

/** A commit with the time it was made. */
export type StampedCommit = { sha: string; at: number; };

/** The path whose commits are listed, and the release's time they are listed since. */
export type PathCommitsInput = { gh: Gh; repo: string; path: string; since: number | null; };

/** The commits of one path, and whether the list was cut short. */
export type PathCommits = { commits: StampedCommit[]; truncated: boolean; };

/** The page to read and the list its commits are added to. */
export type AppendPageInput = { gh: Gh; repo: string; path: string; page: number; since: number | null; into: StampedCommit[]; };

/** The cache's state directory, the clock, and the reader of the facts when the cache is missing or stale. */
export type CachedReleaseInput = { stateDir: string; now: number; read: () => RepositoryFact[]; };

/** An attempt that may throw: it is called, and what it returns is the result. */
export type Attempt<T> = () => T;
