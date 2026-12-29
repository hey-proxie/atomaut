/**
 * The reads `pr-open` makes of git, of the code host's rows and of the project's verify stamp, each injectable in tests and wired to the real program by default.
 */
import { execFileSync } from "node:child_process";

import type { DiffReading } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { baseFrom, ORIGIN_HEAD_ARGS } from "../lib/git/diff-base.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { APP_ROLE_LANE_OWNER } from "../ownership/lane-ownership.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { PullState } from "../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { readVerifyStamp } from "../specs/verify-stamp.ts";
import type { PrHead } from "./git-and-row-reads.types.ts";
import type { CommandRead } from "./index.types.ts";
import { flagAfter, messageOf } from "./invocation-arguments.ts";

/** What `execFileSync` let a program print before it cut it off (1 MiB), which every read here has been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;
/** The code host's program for a read whose stderr went through to this process's own, as `execFileSync` let it (A11-160: the process is the code host's). */
const readerRun = (): RowsRun => rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER });
/** The same for a read whose stderr was piped (`stdio` named): it is kept to the failure. */
const quietRun = (): RowsRun => rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, echo: false });
/** HEY-540: turns the `gh` wrapper's read cache off, for a head compared with this tree. A push moves a head and is not a `gh` call, so it drops no cached entry. A merge on the code host's page is not one either. */
const UNCACHED = { A11Y_GH_READ_CACHE: "off" };

/**
 * PR N's head, over REST (`gh api`, the core pool) rather than `gh pr view --json` (GraphQL, the pool that runs out).
 * @param repository the repository the pull request is in
 * @param number the pull request's number
 */
export const defaultPrHead = (repository: string, number: string): PrHead | null =>
  rows().pullHeadForOpening({ repo: repository, number, run: rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, env: UNCACHED }) });

/**
 * PR N's state, `OPEN`, `MERGED` or `CLOSED`, read fresh like its head; null when the answer names none.
 * @param repository the repository the pull request is in
 * @param number the pull request's number
 */
export const defaultPullState = (repository: string, number: string): string | null =>
  rows().pullStateOf({ repo: repository, number, run: rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, echo: false, env: UNCACHED }) });

/**
 * The pull requests whose head is `branch`, in any state, read fresh: the one a stacked run waits on may have merged a moment ago (HEY-567).
 * @param repository the repository the branch is in
 * @param branch the branch name
 */
export const defaultBranchPulls = (repository: string, branch: string): PullState[] =>
  rows().pullStatesOfBranchIn({ repo: repository, branch, run: rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, echo: false, env: UNCACHED }) });

/**
 * Row N's body, over REST like `defaultPrHead` (the core pool, not the GraphQL one that runs out), as the caller. It is
 * a sibling of `run` and not a use of it: `run` is `stdio: "inherit"` and returns nothing, so it cannot hand a body back.
 * #2617: from `repository` when the body's `Closes` named one, else the default tracker.
 * @param number the number value
 * @param [repository]
 */
export const defaultRowBody = (number: number, repository: string = REPO): string => rows().rowBodyForOpening({ repo: repository, number, run: readerRun() });

/**
 * #3639: a row's labels over REST like `defaultRowBody`. `repository` is always qualified by `rowOwnerLabel`'s caller.
 * @param number the row's number
 * @param repository the repository the row is in
 */
export const defaultRowLabels = (number: number, repository: string): string[] => rows().restLabelNamesOf({ repo: repository, number, run: readerRun() });

/**
 * #3215: the stamp of the tree `pr-open` runs from, read against the body being sent.
 * @param body the pull request body the stamp is read against
 */
export const defaultVerifyStamp = (body: string) => readVerifyStamp({ dir: defaultGit(["rev-parse", "--show-toplevel"]), body });

/**
 * `sandboxGitEnvironment()` CALLED: git exports GIT_DIR into every hook environment.
 * @param commandArguments the git arguments
 */
export const defaultGit = (commandArguments: string[]) =>
  execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() }).trim();

/**
 * agent-org#753: the commit `repository` holds `branch` at, over REST like `defaultRowBody`; null when the repository answers 404 (it holds no such
 * branch), a throw for any other failure -- which `otherRepositoryHeadRefusal` refuses on rather than read as absent.
 * @param repository the repository to ask
 * @param branch the branch name
 */
export const defaultBranchHead = (repository: string, branch: string): string | null =>
  rows().branchHeadForOpening({ repo: repository, branch, run: rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, echo: false, env: UNCACHED }) });

/** The login `gh` will author the pull request as -- `gh pr create` runs under the same account (or App) and `GH_CONFIG_DIR`. */
export const defaultLogin = () => loginThrough((commandArguments) => quietRun()(commandArguments), process.env.ATOMAUT_GH_ROLE);

/**
 * #811: THE LOGIN `gh` WILL AUTHOR THE PULL REQUEST AS, FROM `gh api user` AND, WHERE THAT IS REFUSED, FROM THE GRAPHQL VIEWER.
 *
 * Since #4910 a worker's `gh` runs on a GitHub App's installation token, and `GET /user` answers an installation token
 * `HTTP 403 Resource not accessible by integration`, so `gh api user` refused every worker's PR into a review-only lane.
 * GraphQL `viewer { login }` answers for the same token (`a11ign-workers[bot]`; measured 2026-10-11 from a worker session,
 * the 403 and the answer side by side). The second read runs only after the first fails, so a user token pays one call.
 *
 * #796: A THIRD READ, THE ROLE, WHEN BOTH FAIL AND THE CALLER KNOWS ONE. `role` is `ATOMAUT_GH_ROLE`, the value `plugins/github/wrapper/gh` routes the
 * call's token by and records as `app:<role>` in the ledger, so it names the same App `gh pr create` will author as. It answers
 * `app:<role>`, which `ownsReviewOnlyLane` resolves through `APP_ROLE_LANE_OWNER`: the lane check still decides, where it used to refuse
 * "could not say who is opening it" for every manager. A role the wrapper does not declare is no identity (the third read is skipped, and
 * `ATOMAUT_GH_ROLE` unset is the ordinary case, where the workspace decides and only the two reads above can say).
 *
 * AN IDENTITY NONE OF THE READS ANSWERS THROWS, naming the failures: `authorshipRefusal` refuses on it, because a login that
 * cannot be read is never read as "not the owner" (#3254). An empty answer is a failure too, not a login.
 *
 * @param gh runs `gh` with the args and returns its stdout, or throws
 * @param role the caller's declared App role; absent in a test unless it is the subject, so the environment cannot reach it
 */
export function loginThrough(gh: CommandRead, role?: string): string {
  const found = rows().authoringLoginOf({ run: gh });
  if ("login" in found) return found.login;
  if (role && Object.hasOwn(APP_ROLE_LANE_OWNER, role)) return `app:${role}`;
  throw new Error(found.failures.join("; "));
}

/**
 * #3209: THE DIFF `mutationRecordReport` READS, taken from the local tree the way CI takes it from the merge commit:
 * the files the PR adds or changes (`ACMR`, a deletion leaves no test to owe a mutant; `--no-renames`, so a moved test
 * reads as delete + add and the add is kept, #939). Not the Region's read, which keeps deletions: a deleted file is
 * still a path the row did not name. #1344/#1446 already require this tree to be the head being sent.
 *
 * UNREADABLE IS `ok: false`, NEVER AN EMPTY LIST: `mutationRecordReport` turns that into a loud `UNCHECKED` that does
 * not refuse, because a git hiccup is not the author's to fix, while an empty list would read as "no test, nothing owed".
 * @param rest the args handed to `gh pr <mode>`
 * @param git the function that runs one git command and returns its stdout
 */
export function localDiffReading(rest: string[], git: CommandRead = defaultGit): DiffReading {
  const base = diffBaseOf(rest, git);
  try {
    return changedFilesReading(base, git);
  } catch (error) {
    return { ok: false, why: `git said: ${messageOf(error).split("\n", 1)[0]}` };
  }
}

/**
 * The files the diff against `base` changes and the files it adds, each read by one `git diff`; a git failure throws to the caller.
 * @param base the ref the diff is taken against
 * @param git runs one git command and returns its stdout
 */
function changedFilesReading(base: string, git: CommandRead): DiffReading {
  const files = git(["diff", "--name-only", "--no-renames", "--diff-filter=ACMR", "-z", `${base}...HEAD`]);
  const added = git(["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", `${base}...HEAD`]);
  return { ok: true, files: files.split("\0").filter(Boolean), added: added.split("\0").filter(Boolean) };
}

/**
 * The ref a pull request's diff is taken against: `--base`, else the branch `origin/HEAD` names, else `main`. A repository whose default branch is
 * `develop` has no `origin/main`, so a diff against it read nothing and refused every create. A clone that never set `origin/HEAD` falls back to `main`.
 * @param rest the args handed to `gh pr <mode>`
 * @param git runs one git command and returns its stdout
 * @returns the ref the diff is taken against
 */
export function diffBaseOf(rest: string[], git: CommandRead): string {
  const named = flagAfter(rest, "--base");
  if (named !== null) return baseFrom(named, null);
  return originHeadBase(git);
}

/**
 * The base `origin/HEAD` names, or the default when git cannot say.
 * @param git runs one git command and returns its stdout
 */
function originHeadBase(git: CommandRead): string {
  try {
    return baseFrom(null, git(ORIGIN_HEAD_ARGS));
  } catch (error) {
    void error;
    return baseFrom(null, null);
  }
}

/**
 * #3639: whether THIS repository has the label, over REST. A 404 is "no"; anything else THROWS, because "could not ask" and
 * "absent" are different states and creating a label on the strength of the second would hide an auth or network fault.
 * @param name the label's name
 * @param repository the repository to ask, or the default
 */
export function defaultLabelExists(name: string, repository?: string): boolean {
  return rows().isLabelPresentForOpening({ name, repo: repository, run: quietRun() });
}
