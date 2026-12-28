import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AuthoringLogin, PullHead } from "../../../../src/plugins/contracts/code-host-rows-pullwork.types.ts";
import type { RepositoryRowArguments, RunCarrying, StderrCarrying } from "../index.types.ts";
import type { RepositoryBranchArguments } from "../misc-rows.types.ts";
import type { ArmAfterCreateArguments, LabelAfterCreateArguments, LabelCreateArguments, LabelPresenceArguments, LoginAnswer, LoginReadEntry, PullHeadArguments } from "./pr-open-calls.types.ts";

export const pullWriteArguments = (mode: string, rest: readonly string[]): string[] => ["pr", mode, ...rest];

/**
 * The wrapper may HOLD a rate-limited create, so the arm and the label that follow it are written down as argument lists, to be made after it.
 *
 * @param input the arguments of the arm
 * @param input.rest the arguments the author gave `gh pr create`
 * @param input.branch the tree's own branch, or null when none is known
 */
export function armArgumentsAfterCreate({ rest, branch }: ArmAfterCreateArguments): string[][] {
  const selector = selectorOf(rest, branch);
  return selector === null ? [] : [["pr", "merge", "--auto", "--merge", ...selector, ...repositoryFlagOf(rest)]];
}

/**
 * `--repo <repo>` when the call was made for one, else nothing: the arm and the label of a pull request opened in another repository are aimed there too.
 *
 * @param rest the arguments the author gave `gh pr create`
 */
function repositoryFlagOf(rest: readonly string[]): string[] {
  const repository = flagAfter(rest, "--repo");
  return repository === null ? [] : ["--repo", repository];
}

/**
 * The value after a `--flag` (or `--flag=value`) of the arguments the author gave `gh pr create`, or `null`.
 *
 * @param commandArguments the arguments the author gave `gh pr create`
 * @param flag the flag to look for, such as `--repo`
 */
function flagAfter(commandArguments: readonly string[], flag: string): string | null {
  const eq = commandArguments.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const flagIndex = commandArguments.indexOf(flag);
  return flagIndex !== -1 && flagIndex + 1 < commandArguments.length ? commandArguments[flagIndex + 1] : null;
}

/**
 * The selector the arm and the label name the pull request by, after a create: `--head` when it was passed. Otherwise the tree's own branch, but only with `--repo`: gh refuses `--repo` with no
 * selector ("argument required when using the --repo flag"), and without `--repo` gh reads the checkout's branch itself. `null` when `--repo` is given and no branch is known.
 *
 * @param rest the arguments the author gave `gh pr create`
 * @param branch the tree's own branch, or null when none is known
 */
function selectorOf(rest: readonly string[], branch: string | null): string[] | null {
  const head = flagAfter(rest, "--head");
  if (head) return [head];
  if (repositoryFlagOf(rest).length === 0) return [];
  return branch === null ? null : [branch];
}

export function labelArgumentsAfterCreate({ rest, branch, label }: LabelAfterCreateArguments): string[][] {
  const selector = selectorOf(rest, branch);
  return selector === null ? [] : [["pr", "edit", ...selector, ...repositoryFlagOf(rest), "--add-label", label]];
}

export const labelCreateArguments = ({ name, description, repo }: LabelCreateArguments): string[] =>
  ["label", "create", name, "--description", description, ...(repo === null ? [] : ["--repo", repo])];

/**
 * What `gh` printed on stderr, as the error carries it.
 *
 * @param error the error a failed `gh` call threw
 */
const stderrOf = (error: unknown): string => `${(error as StderrCarrying).stderr ?? ""}`;

const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

/** GitHub's own way to say a thing is not there. */
const NOT_FOUND = /HTTP 404|Not Found/i;

export function isLabelPresentForOpening({ name, repo: repository = "{owner}/{repo}", run }: LabelPresenceArguments): boolean {
  try {
    run(["api", `repos/${repository}/labels/${encodeURIComponent(name)}`, "--silent"]);
    return true;
  } catch (error) {
    if (NOT_FOUND.test(stderrOf(error))) return false;
    throw error;
  }
}

export const pullHeadForOpening = ({ repo, number, run }: PullHeadArguments): PullHead | null =>
  JSON.parse(run(["api", `repos/${repo}/pulls/${number}`, "--jq", "{ref: .head.ref, oid: .head.sha}"]));

export const rowBodyForOpening = ({ repo, number, run }: RepositoryRowArguments): string =>
  run(["api", `repos/${repo}/issues/${number}`, "--jq", ".body"]);

export function branchHeadForOpening({ repo, branch, run }: RepositoryBranchArguments): string | null {
  try {
    const path = branch.split("/").map(encodeURIComponent).join("/");
    return run(["api", `repos/${repo}/branches/${path}`, "--jq", ".commit.sha"]).trim() || null;
  } catch (error) {
    if (NOT_FOUND.test(`${stderrOf(error)}${messageOf(error)}`)) return null;
    throw error;
  }
}

/**
 * `gh`'s own failure line: its stderr when it said one, else the error's first line.
 *
 * @param error the error a failed `gh` call threw
 */
const failureLine = (error: unknown): string => stderrOf(error).trim().split("\n", 1)[0] || messageOf(error).split("\n", 1)[0];

/** The two reads that can say who a pull request is authored as, in the order they are tried: the second runs only after the first fails, so a user token pays one call. */
const LOGIN_READS: readonly (readonly [string, readonly string[]])[] = [
  ["`gh api user`", ["api", "user", "--jq", ".login"]],
  ["the GraphQL `viewer` read", ["api", "graphql", "-f", "query={ viewer { login } }", "--jq", ".data.viewer.login"]],
];

export function authoringLoginOf({ run }: RunCarrying): AuthoringLogin {
  const failures: string[] = [];
  for (const read of LOGIN_READS) {
    const answer = loginRead(read, run);
    if ("failure" in answer) failures.push(answer.failure);
    else return answer;
  }
  return { failures };
}

/**
 * What the read called `name` with the `arguments_` of its `gh` call, made by `run`, answers: the login, or the `failure` that says why it gave none.
 * @param read the name of the read and the arguments of its `gh` call
 * @param run the executor that runs `gh`
 */
function loginRead(read: LoginReadEntry, run: RowsRun): LoginAnswer {
  const [name, arguments_] = read;

  try {
    const login = run([...arguments_]).trim();
    return login ? { login } : { failure: `${name} answered no login` };
  } catch (error) {
    return { failure: `${name}: ${failureLine(error)}` };
  }
}
