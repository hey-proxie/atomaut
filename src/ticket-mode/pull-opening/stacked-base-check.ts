// @ts-check
/**
 * A STACKED RUN OPENS NOTHING WHILE THE PULL REQUEST BELOW IT IS OPEN (HEY-567): its diff against the default branch would carry that unreviewed work. The brief says to
 * wait (HEY-529), and a merged pull request answers only for the commits its head holds (HEY-601); this holds `pr:open create` to it. A state that cannot be read is never taken for merged.
 */
import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { flagAfter, messageOf } from "../../pr-open/invocation-arguments.ts";
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import { BRING_IN_MERGED_WORK } from "../brief-text/plan-step/stacked-step-text.ts";
import { defaultBranchOf } from "./pr-base-rule.ts";
import type { StepVerdict } from "./pr-open-ticket.types.ts";
import type { BaseAsked, RecordedBaseInputs, StackedBase, StackedBaseInputs } from "./stacked-base-check.types.ts";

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

/** The verdict on the recorded base of `given`, or the refusal of one whose repository, pull requests or commits cannot be read. */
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

/** The verdict on the states of the pull requests of the branch `asked` names: any open one refuses, then a merged one is held to what the tree carries, then a closed one passes with a note. */
function verdictOf(asked: BaseAsked): StepVerdict {
  const { base: { branch, pulls }, repository } = asked;
  const found = pulls(repository, branch);
  const open = found.find((pull) => pull.state === "OPEN");
  if (open !== undefined) return stillOpen(asked, open.number);
  const merged = numbersOf(found, "MERGED");
  const closed = numbersOf(found, "CLOSED");
  if (merged.length > 0) return withMergedPull(asked, merged, closed);
  if (closed.length > 0) return closedUnmerged(branch, closed[0]);
  return withoutPull(asked);
}

/** The numbers of the pull requests of `found` in `state`, the newest first. */
const numbersOf = (found: PullState[], state: string): number[] => found.filter((pull) => pull.state === state).map((pull) => pull.number).toSorted((a, b) => b - a);

/** The pass for a `branch` whose pull request `number` was closed without merging: its work may have landed through a replacement. */
const closedUnmerged = (branch: string, number: number): StepVerdict =>
  passed(`pull request #${number} of \`${branch}\` was closed without merging, so check that your diff carries none of its unmerged work`);

/**
 * A merged pull request passes only when every commit of the branch the tree carries has merged too: one branch often has several pull requests, and a later step may be pushed with none yet (HEY-601).
 * A `closed` one newer than every `merged` one still passes with its note. `asked` is the recorded base and what it was read with.
 */
function withMergedPull(asked: BaseAsked, merged: number[], closed: number[]): StepVerdict {
  const { branch } = asked.base;
  const unmerged = unmergedCommit(asked, merged);
  if (unmerged === undefined) return passed(`pull request #${merged[0]} of \`${branch}\` has merged`);
  if (closed.length > 0 && closed[0] > merged[0]) return closedUnmerged(branch, closed[0]);
  return beyondMerged(asked, merged, unmerged);
}

/** The first commit `base` carries, as `git` reads it, that is neither on the default branch nor in the head of one of the `merged` pull requests of `repository`, or undefined for none. */
function unmergedCommit({ base, repository, git }: BaseAsked, merged: number[]): string | undefined {
  const target = defaultTargetOf(git);
  const isInMergedHead = (commit: string) => merged.some((number) => {
    const head = base.head(repository, String(number));
    return head !== null && isInHistory(git, commit, head.oid);
  });
  return carriedCommits(base, git).find((commit) => !isInHistory(git, commit, target) && !isInMergedHead(commit));
}

/**
 * The newest commits of `branch` that `HEAD` holds, as `git` reads it: its merge bases with the branch as last fetched, or `sha`, the recorded commit, once that ref is pruned, unless `HEAD` no longer holds it.
 * The record alone is not enough: the board merges a moved base into the run's branch and does not rewrite it.
 */
function carriedCommits({ branch, sha }: StackedBase, git: BaseAsked["git"]): string[] {
  const ref = `refs/remotes/origin/${branch}`;
  if (!isFetched(git, ref)) return isInHistory(git, sha, "HEAD") ? [sha] : [];
  return git(["merge-base", "--all", "HEAD", ref]).split("\n").filter(Boolean);
}

/** Whether `git` holds `ref` itself: `for-each-ref` also lists the refs under `ref/`, which are other branches. */
const isFetched = (git: BaseAsked["git"], ref: string): boolean => git(["for-each-ref", "--format=%(refname)", ref]).split("\n").includes(ref);

/** The default branch as `git` says `origin` had it at the last fetch. */
const defaultTargetOf = (git: BaseAsked["git"]): string => `origin/${defaultBranchOf(git)}`;

/** A branch with no pull request passes only when the commit `base` records and every one it carries are already on the default branch, as `git` reads it. */
function withoutPull({ base, git }: BaseAsked): StepVerdict {
  const { branch, sha } = base;
  const target = defaultTargetOf(git);
  const unmerged = [sha, ...carriedCommits(base, git)].find((commit) => !isInHistory(git, commit, target));
  if (unmerged === undefined) return passed(`\`${branch}\` has no pull request, and ${sha} is on ${target}`);
  return refused(`this tree was built on \`${branch}\`, which has no pull request, and ${unmerged} is not on ${target}, so your diff would carry that unreviewed work. `
    + `${pushAndWait("that branch's pull request")} If that work has already merged, run \`git fetch origin\` and then pr:open again.`);
}

/** The refusal of a tree that carries `commit` of the recorded `branch`, which none of its `merged` pull requests (the newest first) holds; `git` names the default branch. */
function beyondMerged({ base: { branch }, git }: BaseAsked, merged: number[], commit: string): StepVerdict {
  const target = defaultTargetOf(git);
  const heads = merged.map((number) => `pull/${number}/head`).join(" ");
  return refused(`this tree was built on \`${branch}\`, whose pull request #${merged[0]} has merged, but it also carries ${commit} of that branch, which is neither on ${target} `
    + "nor in the head of a merged pull request, so your diff would carry that unreviewed work. "
    + `If that work has merged, run \`git fetch origin\` and \`git fetch origin ${heads}\`, and then pr:open again, because this check reads only the commits this clone has. `
    + `If that commit was rewritten before it merged, no pull request will hold it: rebuild your branch from \`${target}\` with only your own commits. `
    + `Otherwise: ${pushAndWait("a pull request of that branch that holds the commit")}`);
}

/** How a run waits, for `awaited`, on work that has no pull request to name. */
const pushAndWait = (awaited: string): string =>
  `Push your branch (\`git push -u origin HEAD\`) and end the round with a \`working\` outcome whose \`waitingOn\` says you wait for ${awaited} and whose \`until\` is 30 minutes ahead.`;

/** Whether `sha` is in the history of `target`: `git` fails the ancestor test both for a commit that is not and for one it cannot read, and neither is proof. */
function isInHistory(git: BaseAsked["git"], sha: string, target: string): boolean {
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
  refused(`could not read what has merged of \`${branch}\`, which this tree was built on (${why}), so it cannot be known that its work has merged. Run pr:open again.`);

const refused = (why: string): StepVerdict => ({ refusal: `pr-open: REFUSED -- ${why} Nothing was sent to GitHub (HEY-567).`, note: null });

const passed = (note: string): StepVerdict => ({ refusal: null, note: `STACK BASE: ${note}` });
