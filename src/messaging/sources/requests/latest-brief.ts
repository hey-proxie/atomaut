/** Which comment of a row is its brief. */
import type { RowComment } from "./latest-brief.types.ts";

const BRIEF_MARKER = /brief for the chairman/i;

/**
 * Only an org account's brief is quoted, because the repository is public and a commenter can write "BRIEF for the chairman" too. A commenter cannot claim OWNER, MEMBER or COLLABORATOR for themselves.
 */
const TRUSTED_ASSOCIATIONS =new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/**
 * Returns the newest brief an org account wrote, or null
 * @param comments the row's comments, which may be absent
 */
export function latestBrief(comments: RowComment[] = []): RowComment | null {
  const briefs = comments.filter((comment) =>
    typeof comment?.body === "string" && TRUSTED_ASSOCIATIONS.has(String(comment.authorAssociation)) && BRIEF_MARKER.test(comment.body));
  briefs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return briefs[0] ?? null;
}
