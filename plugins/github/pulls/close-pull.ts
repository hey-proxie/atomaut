import type { AsyncGh, Gh } from "../index.types.ts";
import { pullOf } from "./pull-feedback.ts";

/** The `gh` arguments that close pull request `number` of `repo`, and that post `comment` on it. */
const closeArgs = (repo: string, number: number): string[] => ["api", "-X", "PATCH", `repos/${repo}/pulls/${number}`, "-f", "state=closed"];
const commentArgs = (repo: string, number: number, comment: string): string[] => ["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "-f", `body=${comment}`];

/**
 * Closes the pull request at `url`, then posts `comment` on it. THROWS, in GitHub's own first line, for an address that is no pull request and for a close GitHub refuses, so a caller never reads a refusal as a close.
 * The close comes first, because `gh pr close --comment` posts before it closes, and a refused close would leave a "closed by atomaut" comment on an open pull request, once per try.
 * @param url the address of the pull request to close
 * @param comment the text posted on it once it is closed
 * @param gh the `gh` runner the calls go through
 */
export function closePull(url: string, comment: string, gh: Gh): void {
  const pull = pullAt(url);
  const repo = `${pull.owner}/${pull.repo}`;
  closeOrThrow(repo, pull.number, gh);
  postComment(repo, pull.number, { comment, gh });
}

/** Closes pull request `number` of `repo` through `gh`. THROWS, in GitHub's own first line, for a close GitHub refuses. */
function closeOrThrow(repo: string, number: number, gh: Gh): void {
  try {
    gh(closeArgs(repo, number));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/** The pull request at `url`. THROWS for an address that is no pull request. */
function pullAt(url: string): { owner: string; repo: string; number: number } {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return pull;
}

/**
 * The first line `gh` printed that says something, with the command `execFileSync`-style messages begin with left out.
 * @param err the error a failed `gh` call threw
 */
function firstLine(err: unknown): string {
  const { stderr } = err as { stderr?: unknown };
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((err as Error)?.message ?? err);
  return text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused to close the pull request";
}

/**
 * {@link closePull} without holding the process still (A11-395): the close first, and the comment after it.
 * @param url the address of the pull request to close
 * @param comment the text posted on it once it is closed
 * @param gh the async `gh` runner the calls go through
 */
export async function closePullAsync(url: string, comment: string, gh: AsyncGh): Promise<void> {
  const pull = pullAt(url);
  const repo = `${pull.owner}/${pull.repo}`;
  await closeOrThrowAsync(repo, pull.number, gh);
  await postCommentAsync(commentArgs(repo, pull.number, comment), gh);
}

/** {@link closeOrThrow} for pull request `number` of `repo` through `gh`, without holding the process still. */
async function closeOrThrowAsync(repo: string, number: number, gh: AsyncGh): Promise<void> {
  try {
    await gh(closeArgs(repo, number));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * Posts `comment` on the pull request at `url` (contract 1.26, A11-290), as the workers' account. THROWS, in GitHub's own first line, for an address that is no pull request and for a comment GitHub refuses.
 * @param url the address of the pull request to comment on
 * @param comment the text to post
 * @param gh the `gh` runner the call goes through
 */
export function commentOnPull(url: string, comment: string, gh: Gh): void {
  const pull = pullAt(url);
  try {
    gh(commentArgs(`${pull.owner}/${pull.repo}`, pull.number, comment));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * {@link commentOnPull} without holding the process still (A11-395).
 * @param url the address of the pull request to comment on
 * @param comment the text to post
 * @param gh the async `gh` runner the call goes through
 */
export async function commentOnPullAsync(url: string, comment: string, gh: AsyncGh): Promise<void> {
  const pull = pullAt(url);
  try {
    await gh(commentArgs(`${pull.owner}/${pull.repo}`, pull.number, comment));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * Posts `comment` on the pull request that was just closed. A refusal is left unsaid: the pull request is closed, which is what was asked.
 * @param repo the repository as `owner/name`
 * @param number the number of the pull request that was just closed
 * @param options the text to post and the runner the call goes through, each named below
 * @param options.comment the text to post
 * @param options.gh the `gh` runner the call goes through
 */
function postComment(repo: string, number: number, { comment, gh }: { comment: string; gh: Gh }): void {
  try {
    gh(commentArgs(repo, number, comment));
  } catch (err) {
    void err;
  }
}

/** {@link postComment} without holding the process still: runs `gh` with the `args` that post the comment, and a refusal leaves the pull request closed without its comment. */
async function postCommentAsync(args: string[], gh: AsyncGh): Promise<void> {
  try {
    await gh(args);
  } catch (err) {
    void err;
  }
}
