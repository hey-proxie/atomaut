import type { AsyncGh } from "../index.types.ts";
import { commentOnPullAsync } from "./close-pull.ts";
import type { PullComments, PullNotice } from "./pull-notice.types.ts";

const EDIT = "mutation($id:ID!,$body:String!){updateIssueComment(input:{id:$id,body:$body}){issueComment{id}}}";

/**
 * Writes the workers' account's one notice on the pull request at `url` (contract 5.21, HEY-679): the newest comment of its own that opens with the marker of `notice` is edited to read its body, and the body is posted when it has none. A comment that already reads `body` is left alone.
 * THROWS, in GitHub's own words, for an address that is no pull request and for a read or a write GitHub refuses.
 * @param url the address of the pull request
 * @param notice the marker the notice opens with, and what it is to read
 * @param gh the async `gh` runner the calls go through
 */
export async function setPullNoticeAsync(url: string, notice: PullNotice, gh: AsyncGh): Promise<void> {
  const { marker, body } = notice;
  const { comments } = JSON.parse(await gh(["pr", "view", url, "--json", "comments"])) as PullComments;
  const own = comments.findLast((comment) => comment.viewerDidAuthor && comment.body.startsWith(marker));
  if (own === undefined) await commentOnPullAsync(url, body, gh);
  else if (own.body !== body) await gh(["api", "graphql", "-f", `query=${EDIT}`, "-f", `id=${own.id}`, "-f", `body=${body}`]);
}
