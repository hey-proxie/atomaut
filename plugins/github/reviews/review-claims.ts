import type { ReviewClaimRead, ReviewClaimWrite } from "../../../src/plugins/contracts/code-host/review.types.ts";
import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";

/** The commit status context a claim is written under, and the one the door writes the verdict to. The verdict script spells it the same way, and a test holds the two spellings to one. */
export const REVIEW_CLAIM_CONTEXT = "agent-org/review";

const firstLineOf = (text: string): string => text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "";

/**
 * The claim entries of `head` in `repository` under the claim's context. A read GitHub did not answer is `unreadable`, with its reason.
 *
 * The read is one tab-separated line per status, so no page is joined to the next.
 *
 * THE READ IS NEVER CACHED.The claim is written by another account than the one that reads it, and the `gh` wrapper's read cache is one
 * store per account, which a write by another account does not drop: a cached read straight after the write lists the head as it was before the claim. `-H` makes the wrapper class the call `neutral`,
 * which it neither serves from its store nor stores, and GitHub takes `Cache-Control: no-cache` as an ordinary request header.
 * @param repository the repository, as owner/name
 * @param head the commit whose statuses are read
 * @param gh runs `gh` and resolves with what it printed
 */
export async function readReviewClaims(repository: string, head: string, gh: AsyncGh): Promise<ReviewClaimRead> {
  try {
    const printed = await gh(["api", "--paginate", "-H", "Cache-Control: no-cache", `repos/${repository}/commits/${head}/statuses?per_page=100`, "--jq", `.[] | select(.context == "${REVIEW_CLAIM_CONTEXT}") | [.id, .created_at, .description] | @tsv`]);
    return { entries: printed.split("\n").filter((line) => line !== "").map(claimOf) };
  } catch (error) {
    return { unreadable: reasonOf(error) };
  }
}

function claimOf(line: string) {
  const [id, created, ...description] = line.split("\t");
  return { id: Number(id), description: description.join("\t"), created: Date.parse(created) };
}

/**
 * Why a `gh` call failed: the first line `gh` printed on stderr, which is GitHub's own reason (`gh: Resource not accessible by integration (HTTP 403)`), and only when it printed none the
 * first line of the error's message (`Command failed: gh api ...`, which names the command and tells a reader nothing of why).
 * @param error the error the `gh` call threw
 */
export function reasonOf(error: unknown): string {
  const printed = error instanceof GhFailureError ? firstLineOf(error.stderr) : "";
  return printed === "" ? firstLineOf(String((error as Error)?.message ?? error)) : printed;
}

/**
 * Writes a status under the claim's context on `head`, state `success`: the state says nothing, the description says whose and when. Answers why GitHub refused, or null once it is written.
 * @param args the claim to write: the repository, the commit and the description
 * @param args.repository the repository, as owner/name
 * @param args.head the commit the status is written on
 * @param args.description whose claim it is, and when
 * @param gh runs `gh` and resolves with what it printed
 */
export async function writeReviewClaim({ repository, head, description }: ReviewClaimWrite, gh: AsyncGh): Promise<string | null> {
  try {
    await gh(["api", "--method", "POST", `repos/${repository}/statuses/${head}`, "--silent", "-f", "state=success", "-f", `context=${REVIEW_CLAIM_CONTEXT}`, "-f", `description=${description}`]);
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}
