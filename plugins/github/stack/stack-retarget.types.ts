import type { Gh } from "../index.types.ts";
import type { Log } from "./stack-retarget/move-base.types.ts";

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
