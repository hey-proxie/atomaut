/**
 * What a session's NAME says about its subject: a spawned `worker-<n>` is row n, `reviewer-<n>` is pull request n. It imports nothing, so the Codex reader of ticket mode
 * (`codex-turns.ts`) names a reviewer's session without row mode's `wakes-per-row.ts`. `src/readings/wakes-per-row.ts` re-exports `reviewerTarget` and `src/trace/store.ts` re-exports `subjectOfSession`.
 */

import type { ReviewerTarget } from "./session-subject.types.ts";

/**
 * What a session's NAME says when the order's key says nothing: a spawned `worker-<n>` is row n and `reviewer-<n>` is pull request n.
 * @param session the session's name, such as `worker-4` or `reviewer-3402`
 * @param rowRepository the primary repository, as `owner/name`
 */
export function subjectOfSession(session: string, rowRepository: string) {
  const worker = /^worker-(\d+)$/.exec(session);
  if (worker) return { row: Number(worker[1]), pr: null, repo: null };
  const reviewer = reviewerTarget(session, rowRepository);
  if (reviewer) return { row: null, pr: reviewer.number, repo: reviewer.repo === rowRepository ? null : reviewer.repo.split("/", 2)[1] };
  return { row: null, pr: null, repo: null };
}

/**
 * `reviewer-3402` is pull request 3402 of the primary repository, `reviewer-agent-org-141` is agent-org#141.
 * A project key ending in -<digits> cannot be declared (project-config.ts), because the name would parse two ways: `reviewer-tool-2-9` is no reviewer.
 * @param session the session's name, such as `reviewer-3402` or `reviewer-agent-org-141`
 * @param rowRepository the primary repository; a keyed reviewer's repository is named in the same organisation
 */
export function reviewerTarget(session: string, rowRepository: string): ReviewerTarget | null {
  const named = /^reviewer-(?:([a-z0-9-]+?)-)?(\d+)$/.exec(session);
  const nameUnusable = !named || (named[1] && /-[0-9]+$/.test(named[1]));
  if (nameUnusable) return null;
  return { repo: named[1] ? `${rowRepository.split("/", 1)[0]}/${named[1]}` : rowRepository, number: Number(named[2]) };
}
