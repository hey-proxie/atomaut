/**
 * What a session's NAME says about its subject: a spawned `worker-<n>` is row n, `reviewer-<n>` is pull request n. A LEAF: it imports nothing, so the Codex reader of ticket mode
 * (`codex-turns.ts`) names a reviewer's session without row mode's `wakes-per-row.ts` (ADR 0019 step 3). `src/wakes-per-row.ts` re-exports `reviewerTarget` and `src/trace/store.ts` re-exports `subjectOfSession`.
 */

/**
 * What a session's NAME says when the order's key says nothing: a spawned `worker-<n>` is row n and `reviewer-<n>` is pull request n.
 */
export function subjectOfSession(session: string, rowRepo: string) {
  const worker = /^worker-(\d+)$/.exec(session);
  if (worker) return { row: Number(worker[1]), pr: null, repo: null };
  const reviewer = reviewerTarget(session, rowRepo);
  if (reviewer) return { row: null, pr: reviewer.number, repo: reviewer.repo === rowRepo ? null : reviewer.repo.split("/")[1] };
  return { row: null, pr: null, repo: null };
}

/**
 * `reviewer-3402` is pull request 3402 of the primary repository, `reviewer-agent-org-141` is agent-org#141.
 * @param {string} session
 * @param {string} rowRepo the primary repository; a keyed reviewer's repository is named in the same organisation
 * @returns {{ repo: string, number: number } | null}
 */
export function reviewerTarget(session: string, rowRepo: string): { repo: string; number: number; } | null {
  const named = /^reviewer-(?:([a-z0-9-]+?)-)?(\d+)$/.exec(session);
  // A key ending in -<digits> cannot be declared (project-config.ts), because the name would parse two ways: `reviewer-tool-2-9` is no reviewer.
  const nameUnusable = !named || (named[1] && /-[0-9]+$/.test(named[1]));
  if (nameUnusable) return null;
  return { repo: named[1] ? `${rowRepo.split("/")[0]}/${named[1]}` : rowRepo, number: Number(named[2]) };
}
