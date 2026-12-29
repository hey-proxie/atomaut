// @ts-check
/**
 * A STACKED RUN OPENS NOTHING WHILE THE PULL REQUEST BELOW IT IS OPEN (HEY-567): its diff against the default branch would carry that unreviewed work. The brief says to
 * wait (HEY-529); this holds `pr:open create` to it. A state that cannot be read is never taken for merged.
 */
import { flagAfter, messageOf } from "../../pr-open/invocation-arguments.ts";
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import { BRING_IN_MERGED_WORK } from "../brief-text/stacked-step-text.ts";
import { defaultBranchOf } from "./pr-base-rule.ts";
import type { StepVerdict } from "./pr-open-ticket.types.ts";
import type { BaseAsked, RecordedBaseInputs, StackedBaseInputs } from "./stacked-base-check.types.ts";

/**
 * The verdict of the stacked base check. Only a `create` of a tree with a recorded base is checked: an `edit` opens nothing, so a stack that is already open can still be edited.
 * @param inputs the check's inputs
 * @param inputs.mode the `gh pr` subcommand
 * @param inputs.rest the args handed to `gh pr <mode>`, whose `--repo` names the repository over `origin`
 * @param inputs.base the branch the tree was built on, or undefined for none
 * @param inputs.git runs `git` in the tree
 */
export function stackedBaseCheck({ mode, rest, base, git }: StackedBaseInputs): StepVerdict {
  if (mode !== "create" || base === undefined) return { refusal: null, note: null };
  return verdictOrUnread({ rest, base, git });
}

/** The verdict on the recorded base of `given`, or the refusal of one whose repository or pull requests cannot be read. */
function verdictOrUnread(given: RecordedBaseInputs): StepVerdict {
  try {
    return verdictOf({ base: given.base, repository: repositoryOf(given), git: given.git });
  } catch (error) {
    return unread(given.base.branch, messageOf(error).split("\n", 1)[0]);
  }
}

/** The repository the pull request opens in: the one `--repo` in `rest` names, else the one `origin` is, as `git` reads it. Throws when neither names one. */
function repositoryOf({ rest, git }: RecordedBaseInputs): string {
  const repository = flagAfter(rest, "--repo") ?? flagAfter(rest, "-R") ?? repositoryOfRemoteUrl(git(["remote", "get-url", "origin"]));
  if (repository === undefined) throw new Error("`origin` names no GitHub repository");
  return repository;
}

/** The verdict on the states of the pull requests of the branch `asked` names: any open one refuses, then a merged one passes, then a closed one passes with a note. */
function verdictOf(asked: BaseAsked): StepVerdict {
  const { base: { branch, pulls }, repository } = asked;
  const found = pulls(repository, branch);
  const first = (state: string) => found.find((pull) => pull.state === state);
  const open = first("OPEN");
  if (open !== undefined) return stillOpen(asked, open.number);
  const merged = first("MERGED");
  if (merged !== undefined) return passed(`pull request #${merged.number} of \`${branch}\` has merged`);
  const closed = first("CLOSED");
  if (closed !== undefined) return passed(`pull request #${closed.number} of \`${branch}\` was closed without merging, so check that your diff carries none of its unmerged work`);
  return withoutPull(asked);
}

/** A branch with no pull request passes only when `sha`, the commit of `branch` the tree was built on, is already on the default branch, as `git` reads it. */
function withoutPull({ base: { branch, sha }, git }: BaseAsked): StepVerdict {
  const target = `origin/${defaultBranchOf(git)}`;
  if (isOnBranch(git, sha, target)) return passed(`\`${branch}\` has no pull request, and ${sha} is on ${target}`);
  return refused(`this tree was built on \`${branch}\`, which has no pull request, and ${sha} is not on ${target}, so your diff would carry that unreviewed work. `
    + "Push your branch (`git push -u origin HEAD`) and end the round with a `working` outcome whose `waitingOn` says you wait for that branch's pull request and whose `until` is 30 minutes ahead. "
    + "If that work has already merged, run `git fetch origin` and then pr:open again.");
}

/** Whether `sha` is in the history of `target`: `git` fails the ancestor test both for a commit that is not and for one it cannot read, and neither is proof. */
function isOnBranch(git: BaseAsked["git"], sha: string, target: string): boolean {
  try {
    git(["merge-base", "--is-ancestor", sha, target]);
    return true;
  } catch {
    return false;
  }
}

/** The refusal while pull request `number` of the recorded `branch` in `repository` is open, with how the run waits for it. */
function stillOpen({ base: { branch }, repository }: BaseAsked, number: number): StepVerdict {
  return refused(`this tree was built on \`${branch}\`, whose pull request #${number} is still open, so your diff would carry that unreviewed work, and an approval of yours would merge it. `
    + `Push your branch (\`git push -u origin HEAD\`) and end the round with a \`working\` outcome, \`"waitingOn": [{ "pullRequest": "https://github.com/${repository}/pull/${number}", "until": "merged" }]\`, `
    + `and an \`until\` time. Once it has merged, ${BRING_IN_MERGED_WORK} Then run pr:open again.`);
}

const unread = (branch: string, why: string): StepVerdict =>
  refused(`could not read the pull requests of \`${branch}\`, which this tree was built on (${why}), so it cannot be known that its work has merged. Run pr:open again.`);

const refused = (why: string): StepVerdict => ({ refusal: `pr-open: REFUSED -- ${why} Nothing was sent to GitHub (HEY-567).`, note: null });

const passed = (note: string): StepVerdict => ({ refusal: null, note: `STACK BASE: ${note}` });
