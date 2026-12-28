import type { CommentRead } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CommentsSinceArguments } from "./comments-since.types.ts";

/**
 * EVERY COMMENT of `repo` made at or after `since`, or `null` for "could not ask": a refused `run`, and an answer that is not a list of lists.
 * `null` is never "no comment": a caller that read a failed read as an empty list would report a day without stops that it never looked at.
 * One repository-wide list is read instead of a fetch per row, so a tracker costs one paginated call however many rows were commented on. It is a REST read, which spends the core pool and never the search allowance.
 * The spawn stays with the caller that owns the runner, as `gh-call-ratchet.test.ts` requires.
 *
 * @param ask the repository, the moment and the read every comment is asked of
 * @param ask.repo the repository whose issue comments are read
 * @param ask.since the moment, in milliseconds, at or after which a comment counts
 * @param ask.run returns what `gh api --paginate --slurp` printed, parsed (one array per page), or `null` when the read was refused
 */
export function commentsSince({ repo, since, run }: CommentsSinceArguments): CommentRead[] | null {
  const pages = run(["api", "--paginate", "--slurp", `repos/${repo}/issues/comments?since=${new Date(since).toISOString()}&per_page=100`]);
  if (pages === null || !pages.every(Array.isArray)) return null;
  return (pages as CommentRead[][]).flat();
}
