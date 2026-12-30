/** The open row that holds the fix for one incident, who holds it, and what the org last said on it. */
import { isCommentAnswer, isIssueAnswer, isLabel } from "../stall.ts";
import { asArray } from "./as-array.ts";
import type { FixRowQuery, FixRowReading, OrgComment, RowCommentsQuery, RowRef } from "./fix-rows.types.ts";
import { ORG_LOGINS } from "./org-logins.ts";
import type { LabelledItem } from "./repository.types.ts";

/** The events a fix row can be named for: the keys `incidents.ts` emits, and the only ones whose message carries a `Doing` line. */
const FIX_ROW_KEY = /^incident:[a-z][a-z-]*$/;

const INCIDENT_LABEL = "incident";
const COMMENTS_PER_PAGE = 100;

/**
 * Returns the `Incident: <key>` line a fix row's body carries, on a line of its own.
 * @param key the incident key, such as `incident:trunk-red`
 */
const incidentLine = (key: string): RegExp => new RegExp(String.raw`^Incident:[ \t]*${key}[ \t]*$`, "m");

/**
 * The open row that holds the fix for one incident, and what the org last said on it: **a row labelled `incident` whose body carries an
 * `Incident: <key>` line** (`Incident: incident:trunk-red`). The listing filters on the label and returns bodies, so
 * the key is matched here and no search call is made. What is being done is the newest comment from an ORG account (`ORG_LOGINS`) on that row: a comment from
 * anyone else is not the org's word.
 *
 * **An open pull request carrying the same label and line counts.** The trunk-red order tells the fixer to open a PULL REQUEST, and the issues listing
 * returns both kinds, so skipping pull requests made the fix invisible exactly while it was open. `holder` is the `session:` label's name when one is on it.
 *
 * Returns `null` ONLY when GitHub answered and no open item names the key; a failed call, or a key that is not an incident key, THROWS, because "could
 * not ask" and "nobody has picked it up" are different readings and the message tells the chairman which. Several: the oldest, the one first opened for it. An item
 * with no org comment is `{ number }`.
 * @param options the GitHub reads, the repository and the incident key
 * @param options.github the GitHub reads
 * @param options.repo the repository the row is in
 * @param options.key the incident key
 */
export async function readFixRow({ github, repo, key }: FixRowQuery): Promise<FixRowReading | null> {
  if (!FIX_ROW_KEY.test(key)) throw new TypeError(`readFixRow: ${JSON.stringify(key)} is not an incident key`);
  const issues = asArray(await github.api(`repos/${repo}/issues?labels=${INCIDENT_LABEL}&state=open&per_page=100`), "issues").filter(isIssueAnswer);
  const named = incidentLine(key);
  const rows = issues.filter((issue) => Number.isSafeInteger(issue.number) && named.test(String(issue.body ?? "")));
  if (rows.length === 0) return null;
  const oldest = rows.toSorted((a, b) => a.number - b.number)[0];
  const count = Number.isSafeInteger(oldest.comments) ? Number(oldest.comments) : 0;
  const comment = count === 0 ? null : await newestOrgComment({ github, repo, number: oldest.number, count });
  const holder = await holderOf(oldest);
  return { number: oldest.number, ...(holder !== undefined && { holder }), ...(comment !== null && { comment }) };
}

/**
 * The session named by the item's `session:` label, if it carries one. The prefix is the
 * vocabulary's, imported when asked (as `answers/correct.ts` does) so this file still loads outside a configured host, and `project-vocabulary.test.ts` refuses a copy in code.
 * @param issue the item, with its labels
 * @param issue.labels the labels the item carries
 */
async function holderOf(issue: LabelledItem): Promise<string | undefined> {
  const { SESSION_PREFIX } = await import("../../../project/project-vocabulary.ts");
  const labels = Array.isArray(issue.labels) ? issue.labels : [];
  const names = labels.map((label) => String((isLabel(label) ? label.name : null) ?? "")).filter((name) => name.startsWith(SESSION_PREFIX) && name.length > SESSION_PREFIX.length);
  return names.length === 0 ? undefined : names[0].slice(SESSION_PREFIX.length);
}

/**
 * The newest comment an org account left on one row. Comments list oldest first, so the newest are on the LAST page, which the listing's own `comments` count
 * names; a page with no org comment sends the walk one page back. `null` when the row has none.
 * @param options the GitHub reads, the repository, the row and its comment count
 * @param options.github the GitHub reads
 * @param options.repo the repository the row is in
 * @param options.number the row's number
 * @param options.count how many comments the row has
 */
async function newestOrgComment({ github, repo, number, count }: RowCommentsQuery): Promise<OrgComment | null> {
  for (let page = Math.ceil(count / COMMENTS_PER_PAGE); page >= 1; page -= 1) {
    const newest = await newestOrgCommentOnPage({ github, repo, number }, page);
    if (newest !== null) return newest;
  }
  return null;
}

async function newestOrgCommentOnPage({ github, repo, number }: RowRef, page: number): Promise<OrgComment | null> {
  const comments = asArray(await github.api(`repos/${repo}/issues/${number}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`), "comments").filter(isCommentAnswer);
  const ours = comments.filter((comment) => ORG_LOGINS.includes(String(comment.user?.login)) && typeof comment.body === "string");
  if (ours.length === 0) return null;
  let newest = ours[0];
  for (const comment of ours) if (Date.parse(comment.created_at) > Date.parse(newest.created_at)) newest = comment;
  return { author: String(newest.user?.login), at: Date.parse(newest.created_at), text: String(newest.body) };
}
