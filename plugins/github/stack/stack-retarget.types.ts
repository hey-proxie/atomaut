import type { Gh } from "../index.types.ts";

/**
 * What a pull request's base is, as GitHub and the repository say: `current` for the default branch or one an open pull request builds on, `merged` for one
 * whose pull request merged and whose branch has nothing since (or is deleted), `ahead` for one whose pull request merged but whose branch has moved on to work
 * that is not on the default branch, `gone` for a branch that is deleted with nothing merged on it, and `kept` for a branch that exists and no pull request came from.
 */
export type BaseKind = "current" | "merged" | "ahead" | "gone" | "kept";

/** A pull request whose head is the base branch: its state, and the commit its head was at. */
export type HeadPull = Readonly<{ state: string; oid: string }>;

/** The pull requests whose head is a base branch, and the commit that branch is at now (undefined once deleted). */
export type HeadsAtBranch = { heads: readonly HeadPull[]; branchHead: string | undefined };

/** A base, the repository's default branch, and the pull requests whose head is the base. */
export type BaseOfRepository = { base: string; defaultBranch: string; heads: readonly HeadPull[] };

/** A base's inputs for its kind: {@link BaseOfRepository} with the base's branch head, and whether that commit is on the default branch. */
export type BaseKindInput = BaseOfRepository & { branchHead: string | undefined; isHeadOnDefault: HeadOnDefaultCheck };

/** A pull request's base and state, as `gh pr view` gives them. */
export type PullBaseAndState = { base: string; state: string };

/** A row of `gh pr list` read for a base: the state of the pull request and the commit its head was at. */
export type PullHeadRow = { state: string; headRefOid: string };

/** A line the sweep writes to its log. */
export type Log = (line: string) => void;

/** A generator step of the sweep: it asks `gh` for a line of arguments and is answered with its printed text. */
export type Step<T> = Generator<string[], T, string>;

/** The sweep's inputs: the pull requests, their notes so far, the stacked bases, the default branches read so far and the log. */
export type RetargetSweep = Readonly<{
  urls: readonly string[];
  previous: Readonly<Record<string, string>>;
  /** The branches the run's blockers' pull requests are on: the only bases this run was stacked on, so the only ones a retarget may move. */
  stacked: ReadonlySet<string>;
  /** The default branch of each repository, read once for the sweep (by `owner/repo`). */
  defaults: Map<string, string>;
  log: Log;
  /** Told of a pull request the sweep could not read, in place of the line `log` would get (contract 5.10). */
  onUnread?: (url: string, why: string) => void;
}>;

/** A sweep to run against a synchronous `gh`. */
export type SyncRetargetSweep = RetargetSweep & Readonly<{ gh: Gh }>;

/** The words a move's log line says of a base that became something, and its note says why it moved. */
export type MoveWords = Readonly<{ became: string; why: string }>;

/** A move off a base: the pull request, its base, the default branch and the words for what became of the base. */
export type MoveOff = Readonly<{ url: string; base: string; defaultBranch: string } & MoveWords>;

/** What one `gh` call answered: its printed text, or the failure it threw. */
export type GhAnswer = { printed: string } | { failure: unknown };

/** The options of a test sweep: the notes the last sweep left, by pull request. */
export type RetargetSweepOptions = { previous?: Record<string, string> };

/** A base, the states of its pull requests, and whether its branch moved on, for the test that asserts when the branch is compared. */
export type ComparedBaseCase = { base: string; states: string[]; moved: boolean };

/** The fake GitHub that a retarget test answers from. */
export type RetargetWorld = {
  /** The stacked pull request's base, and its state. */
  base: string;
  state?: string;
  /** The default branch of the repository. */
  defaultBranch?: string;
  /** The states of the pull requests whose head is a branch, by name: `heads[branch]`. */
  heads?: Record<string, string[]>;
  /** The branches that exist. */
  branches?: string[];
  /** The commit a branch is at now, by name. A branch not named here is at the commit its merged pull request merged, so it has nothing since. */
  branchHeads?: Record<string, string>;
  /** The commits that are on the default branch, whatever pull request they came by. */
  onDefault?: string[];
  /** The message `gh pr edit` fails with, when it refuses the edit. */
  editRefused?: string;
  /** Pull requests whose view fails, by URL. */
  unreadable?: string[];
};

/** Whether a base's branch head is on the default branch. */
export type HeadOnDefaultCheck = () => boolean;
