/** The reads of comments on issues and of their labelled events. */

import type { LabeledEventRecord, OrgComment } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { CommentAuthorArguments, CommentBodiesOfIssueArguments, EditionCommentCountArguments, HeadedCommentIdsTextArguments, IssueCommentBody, LabeledEventsOfRowArguments, OrgCommentsSinceArguments } from "../board-rows.types.ts";
import { jsonLines } from "./json-lines.ts";

/**
 * How many comments of row `issue` since `since` open with the title `title`, summed over the pages. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.issue the row's number
 * @param input.since the time the comments are read from
 * @param input.title the title the comments open with
 * @param input.run the runner that asks gh for the answer
 */
export function editionCommentCountOf({ repo, issue, since, title, run }: EditionCommentCountArguments): number {
  const counts = run(["api", "--paginate", `repos/${repo}/issues/${issue}/comments?since=${since}&per_page=100`, "--jq", `[.[] | select(.body | startswith(${JSON.stringify(title)}))] | length`]);
  return counts.split("\n").reduce((sum, count) => sum + Math.max(0, Number(count) || 0), 0);
}

/**
 * The bodies of the comments on row `number` of `repo`. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function commentBodiesOfIssue({ repo, number, run }: CommentBodiesOfIssueArguments): string[] {
  return JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "comments"])).comments.map((comment: IssueCommentBody) => comment.body);
}

/**
 * The login that posted comment `id` of `repo`.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.id the comment's id
 * @param input.run the runner that asks gh for the answer
 */
export function commentAuthorOf({ repo, id, run }: CommentAuthorArguments): string {
  return run(["api", `repos/${repo}/issues/comments/${id}`, "--jq", ".user.login"]).trim();
}

/**
 * The ids of the comments of row `row` since `since` that open with `heading`, one per line. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.row the row's number
 * @param input.since the time the comments are read from
 * @param input.heading the text the comments open with
 * @param input.run the runner that asks gh for the answer
 */
export function headedCommentIdsText({ repo, row, since, heading, run }: HeadedCommentIdsTextArguments): string {
  return run(["api", "--paginate", `repos/${repo}/issues/${row}/comments?per_page=100&since=${since}`, "--jq", `.[] | select(.body | startswith("${heading}")) | .id`]);
}

/**
 * Every comment of `repo` since `since` by a login that starts with `loginPrefix`, as `{ number, author: { login }, body, createdAt, url }`: paged REST on the core pool.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the comments are read from
 * @param input.loginPrefix the start of the commenting login
 * @param input.run the runner that asks gh for the answer
 */
export function orgCommentsSinceOf({ repo, since, loginPrefix, run }: OrgCommentsSinceArguments): OrgComment[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues/comments?since=${since}&per_page=100`, "--jq", `.[] | select(.user.login | startswith(${JSON.stringify(loginPrefix)}))
      | {number: (.issue_url | split("/") | last | tonumber), author: {login: .user.login}, body: .body, createdAt: .created_at, url: .html_url}`]));
}

/**
 * The `labeled` events of row `number`, as `{ number, label, actor, createdAt }`.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function labeledEventsOfRow({ repo, number, run }: LabeledEventsOfRowArguments): LabeledEventRecord[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues/${number}/events?per_page=100`, "--jq", `.[] | select(.event == "labeled") | {number: ${number}, label: .label.name, actor: .actor.login, createdAt: .created_at}`]));
}
