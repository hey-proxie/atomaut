import type { UpdateBranchResult } from "../../../src/plugins/contracts/code-host/pull-writes.types.ts";
import type { AsyncGh, FailedCall, Gh, PullAddressParts } from "../index.types.ts";
import { pullOf } from "../pulls/pull-feedback/pull-address.ts";

/** What GitHub's 422 says when the branch and its base conflict. */
const CONFLICT = /merge conflict/i;
/** What GitHub's 422 says when the branch already has everything its base has. */
const UP_TO_DATE = /no new commits on the base branch|already up.to.date/i;

/**
 * What `gh` printed when it failed: its stderr and stdout, which hold GitHub's message and, for `gh api`, the body it answered.
 * @param error what the failed `gh` call threw
 */
const printedBy = (error: unknown): string => {
  const { stderr, stdout } = error as FailedCall;
  const printed = [stderr, stdout].filter((text): text is string => typeof text === "string" && text.trim() !== "").join("\n");
  return printed === "" ? String((error as Error)?.message ?? error) : printed;
};

/**
 * The first line of a message that says something, with the command `execFileSync`-style messages begin with left out.
 * @param text the printed text to take the line from
 */
const firstLine = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused the update";

/**
 * The `gh` arguments that update the branch of the pull request `pull`, provided its head is still `expectedHead`.
 * `expected_head_sha` makes GitHub refuse the update when the branch moved since the board read its head, so a worker's push is never raced.
 * @param pull the pull request whose branch is updated
 * @param pull.owner the organisation or user that owns the repository
 * @param pull.repo the repository's name
 * @param pull.number the pull request's number
 * @param expectedHead the head the board read, which the branch must still have
 */
const updateArguments = (pull: PullAddressParts, expectedHead: string): string[] =>
  ["api", "-X", "PUT", `repos/${pull.owner}/${pull.repo}/pulls/${pull.number}/update-branch`, "-f", `expected_head_sha=${expectedHead}`];

/**
 * What is answered for an address that is no pull request.
 * @param url the address that was asked for
 */
const notAPull = (url: string): UpdateBranchResult => ({ kind: "refused", reason: `${url} is not a GitHub pull request address` });

/**
 * Brings the branch of the pull request at `url` up to date with its base, provided its head is still `expectedHead`. NEVER THROWS: an address that is no pull request, a head that moved, and any other
 * refusal are `refused` with GitHub's first line; a merge conflict is `conflict`, and the branch is left as it was; a branch that already has its base is `up-to-date`.
 * @param url the address of the pull request
 * @param expectedHead the head the board read, which the branch must still have
 * @param gh the `gh` runner the update goes through
 */
export function updateBranch(url: string, expectedHead: string, gh: Gh): UpdateBranchResult {
  const pull = pullOf(url);
  if (pull === null) return notAPull(url);
  return askForUpdate(pull, expectedHead, gh);
}

/** Asks `gh` to update the branch of `pull` whose head is `expectedHead`, and answers what came of it. */
function askForUpdate(pull: Parameters<typeof updateArguments>[0], expectedHead: string, gh: Gh): UpdateBranchResult {
  try {
    gh(updateArguments(pull, expectedHead));
    return { kind: "updated" };
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * What the board does with a refusal of the update: GitHub's 422 told a conflict from a branch that has nothing to take, and anything else is a refusal in its first line.
 * @param error what the update threw
 */
function refusalOf(error: unknown): UpdateBranchResult {
  const printed = printedBy(error);
  if (CONFLICT.test(printed)) return { kind: "conflict" };
  if (UP_TO_DATE.test(printed)) return { kind: "up-to-date" };
  return { kind: "refused", reason: firstLine(printed) };
}

/**
 * {@link updateBranch} without holding the process still (A11-395).
 * @param url the address of the pull request
 * @param expectedHead the head the board read, which the branch must still have
 * @param gh the async `gh` runner the update goes through
 */
export async function updateBranchAsync(url: string, expectedHead: string, gh: AsyncGh): Promise<UpdateBranchResult> {
  const pull = pullOf(url);
  if (pull === null) return notAPull(url);
  return askForUpdateAsync(pull, expectedHead, gh);
}

/** {@link askForUpdate} of `pull` and `expectedHead` without holding the process still, asked of `gh`. */
async function askForUpdateAsync(pull: Parameters<typeof updateArguments>[0], expectedHead: string, gh: AsyncGh): Promise<UpdateBranchResult> {
  try {
    await gh(updateArguments(pull, expectedHead));
    return { kind: "updated" };
  } catch (error) {
    return refusalOf(error);
  }
}
