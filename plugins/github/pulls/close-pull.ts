import type { AsyncGh, FailedCall, Gh, PullAddressParts } from "../index.types.ts";
import type { CommentPost } from "./close-pull.types.ts";
import { pullOf } from "./pull-feedback/pull-address.ts";

/**
 * The `gh` arguments that close pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const closeArguments = (repository: string, number: number): string[] => ["api", "-X", "PATCH", `repos/${repository}/pulls/${number}`, "-f", "state=closed"];
/**
 * The `gh` arguments that post `comment` on pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param comment the text to post
 */
const commentArguments = (repository: string, number: number, comment: string): string[] => ["api", "-X", "POST", `repos/${repository}/issues/${number}/comments`, "-f", `body=${comment}`];

/**
 * Closes the pull request at `url`, then posts `comment` on it. THROWS, in GitHub's own first line, for an address that is no pull request and for a close GitHub refuses, so a caller never reads a refusal as a close.
 * The close comes first, because `gh pr close --comment` posts before it closes, and a refused close would leave a "closed by atomaut" comment on an open pull request, once per try.
 * @param url the address of the pull request to close
 * @param comment the text posted on it once it is closed
 * @param gh the `gh` runner the calls go through
 */
export function closePull(url: string, comment: string, gh: Gh): void {
  const pull = pullAt(url);
  const repository = `${pull.owner}/${pull.repo}`;
  closeOrThrow(repository, pull.number, gh);
  postComment(repository, pull.number, { comment, gh });
}

/**
 * Closes pull request `number` of `repository` through `gh`. THROWS, in GitHub's own first line, for a close GitHub refuses.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh the `gh` runner the call goes through
 */
function closeOrThrow(repository: string, number: number, gh: Gh): void {
  try {
    gh(closeArguments(repository, number));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/** The pull request at `url`. THROWS for an address that is no pull request. */
function pullAt(url: string): PullAddressParts {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return pull;
}

/**
 * The first line `gh` printed that says something, with the command `execFileSync`-style messages begin with left out.
 * @param error the error a failed `gh` call threw
 */
function firstLine(error: unknown): string {
  const { stderr } = error as FailedCall;
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((error as Error)?.message ?? error);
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
  const repository = `${pull.owner}/${pull.repo}`;
  await closeOrThrowAsync(repository, pull.number, gh);
  await postCommentAsync(commentArguments(repository, pull.number, comment), gh);
}

/**
 * {@link closeOrThrow} for pull request `number` of `repository` through `gh`, without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh the async `gh` runner the call goes through
 */
async function closeOrThrowAsync(repository: string, number: number, gh: AsyncGh): Promise<void> {
  try {
    await gh(closeArguments(repository, number));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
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
    gh(commentArguments(`${pull.owner}/${pull.repo}`, pull.number, comment));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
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
    await gh(commentArguments(`${pull.owner}/${pull.repo}`, pull.number, comment));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * Posts `comment` on the pull request that was just closed. A refusal is left unsaid: the pull request is closed, which is what was asked.
 * @param repository the repository as `owner/name`
 * @param number the number of the pull request that was just closed
 * @param options the text to post and the runner the call goes through, each named below
 * @param options.comment the text to post
 * @param options.gh the `gh` runner the call goes through
 */
function postComment(repository: string, number: number, { comment, gh }: CommentPost): void {
  try {
    gh(commentArguments(repository, number, comment));
  } catch (error) {
    void error;
  }
}

/**
 * {@link postComment} without holding the process still: runs `gh` with the arguments that post the comment, and a refusal leaves the pull request closed without its comment.
 * @param postArguments the arguments that post the comment
 * @param gh the async `gh` runner the call goes through
 */
async function postCommentAsync(postArguments: string[], gh: AsyncGh): Promise<void> {
  try {
    await gh(postArguments);
  } catch (error) {
    void error;
  }
}
