import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { CommentBodyRead, MarkedPost } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";

const POSTED_COMMENT_ID = /issuecomment-(\d+)/;
const SHOWN_CHARS = 200;

/**
 * Posts `text` under `marker` on row `issue` of `repo` ONCE for `day`: the comments of the row since the day that open with the marker are looked for first, and a post is made only when there is none.
 * @param post the marked post to make, and where
 * @param post.repo the tracker the row lives in
 * @param post.issue the row's number
 * @param post.marker the text a comment opens with to count as this post
 * @param post.day the day the post is made for, as `YYYY-MM-DD`
 * @param post.text the text posted after the marker
 * @param post.run the runner the command goes through
 */
export function postMarkedIssueComment({ repo, issue, marker, day, text, run }: { repo: string; issue: number; marker: string; day: string; text: string; run: RowsRun }): MarkedPost {
  const path = `repos/${repo}/issues/${issue}/comments?per_page=100&since=${day}T00:00:00Z`;
  const present = run(["api", "--paginate", path, "--jq", `.[] | select(.body | startswith("${marker}")) | .id`]).trim();
  if (present !== "") return { posted: false };
  const printed = run(["issue", "comment", String(issue), "--repo", repo, "--body", `${marker}\n${text}`]).trim();
  return { posted: true, ref: POSTED_COMMENT_ID.exec(printed)?.[1] ?? printed };
}

/**
 * The real endpoint: `issues/{issue}/comments/{id}` is not one, and asking for it returns a 404 DOCUMENT, which is the whole incident. Built here so no call site spells it again.
 * @param repo the tracker the comment belongs to
 * @param id the comment's id
 */
const commentPathOf = (repo: string, id: number): string => `repos/${repo}/issues/comments/${id}`;

/**
 * A comment carries `body`, possibly empty (a real state: an emptied comment still exists), so the check is for the KEY and its type, not for truthiness. GitHub's error documents carry `message` and no `body`.
 * `gh api` prints such an error document to stdout and exits non-zero, so a JSON answer is still no comment unless it carries a `body`.
 * @param read the comment to read, and the runner that makes the read
 * @param read.repo the tracker the comment belongs to
 * @param read.id the comment's id
 * @param read.run the runner the command goes through
 */
export function commentBodyOf({ repo, id, run }: { repo: string; id: number; run: RowsRun }): CommentBodyRead {
  const raw = run(["api", commentPathOf(repo, id)]);
  const read = parseJson(raw);
  if (read === undefined) return { kind: "not-json", head: raw.slice(0, SHOWN_CHARS) };
  return commentBodyRead(read.parsed);
}

/** What `raw` parses to, wrapped so a document that is the JSON `null` is told from text that is not JSON at all, for which there is nothing (`undefined`). */
function parseJson(raw: string): { parsed: any } | undefined {
  try {
    return { parsed: JSON.parse(raw) };
  } catch {
    return undefined;
  }
}

/** What the JSON document `parsed` is as a comment: its `body`, or what it is instead. */
function commentBodyRead(parsed: any): CommentBodyRead {
  const isBodyRecord = parsed && typeof parsed === "object" && !Array.isArray(parsed) && "body" in parsed && typeof parsed.body === "string";
  if (isBodyRecord) return { kind: "body", body: parsed.body };
  const looksLikeAnError = parsed && typeof parsed === "object" && typeof parsed.message === "string";
  return { kind: "not-a-comment", said: looksLikeAnError ? parsed.message : null, got: JSON.stringify(parsed).slice(0, SHOWN_CHARS) };
}

/**
 * Comments on row `number` of the repository the directory the program runs in belongs to, the body on standard input. THROWS with what the program printed, or why it could not start.
 * @param comment the comment to post, and where
 * @param comment.number the row's number
 * @param comment.body the comment's text, given on standard input
 * @param comment.run the runner that makes the call, with the text it is given
 */
export function commentOnCheckoutRowByInput({ number, body, run }: { number: string | number; body: string; run: AnsweringRun }): void {
  const ran = run(["issue", "comment", String(number), "--body-file", "-"], { input: body });
  if (ran.error !== undefined || ran.status !== 0) throw new Error(ran.error ?? (ran.stderr || `exit ${ran.status}`).trim());
}
