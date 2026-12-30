/** Every branch that ever had a pull request, walked page by page to the end. */
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { GhDependencies, HeadPageRequest, HeadRefs, HeadWalk } from "../stranded-branches.types.ts";
import { codeHostRun } from "./code-host-run.ts";

/** REST's maximum page size. Fewer, larger calls is the whole point of paginating over `gh pr list`. */
export const PR_PAGE_SIZE = 100;

/**
 * A runaway bound on the page walk, not a population bound. Reaching it throws, because a walk that stops at a limit cannot say whether it reached the end.
 */
export const MAX_PR_PAGES = 100;

/**
 * Every branch name that has ever had a PR opened against it, in any state, paginated to the end. It throws on failure rather than returning an empty set, since a missing PR would make the tool report a branch as stranded when it is not. It uses REST, because `gh pr list` spends the scarce GraphQL budget. Pages are read in ascending creation order, so a PR opened mid-walk does not shift the pages. The walk ends at a short page, because a full page proves nothing and asking again costs one call. `prs` counts rows and `refs` counts distinct branches, since one branch can back two PRs.
 * @param deps the code host's runner; the real one when absent
 * @param deps.gh the code host's runner; the real one when absent
 */
export function fetchAllPRHeadRefs({ gh }: GhDependencies = {}): HeadRefs {
  let walk: HeadWalk = { refs: new Set<string>(), calls: 0, prs: 0, last: false };
  for (let page = 1; page <= MAX_PR_PAGES; page += 1) {
    walk = readNextHeadPage(walk, { gh, page });
    if (walk.last) return { refs: walk.refs, calls: walk.calls, prs: walk.prs };
  }
  throw new Error(`stranded-branches: still receiving full pages after ${MAX_PR_PAGES} of `
    + `${PR_PAGE_SIZE} -- refusing to guess whether that is the end. Either this repo has more than `
    + `${MAX_PR_PAGES * PR_PAGE_SIZE} PRs, in which case raise MAX_PR_PAGES deliberately, or the walk `
    + "is not advancing.");
}

function readNextHeadPage(walk: HeadWalk, request: HeadPageRequest): HeadWalk {
  const heads = fetchPRHeadRefPage(request);
  for (const ref of heads) walk.refs.add(ref);
  return { refs: walk.refs, calls: walk.calls + 1, prs: walk.prs + heads.length, last: heads.length < PR_PAGE_SIZE };
}

/**
 * A head ref that cannot be read is refused rather than read as the text `null`, which could pass for a real branch name.
 * @param options the page request
 * @param options.gh the code host's runner; the real one when absent
 * @param options.page the 1-based page to read
 */
function fetchPRHeadRefPage({ gh, page }: HeadPageRequest): string[] {
  const read = pullHeadRefsPage({ gh, page });
  if ("unreadable" in read) throw new Error(`stranded-branches: ${read.unreadable}`);
  return read.refs;
}

function pullHeadRefsPage({ gh, page }: HeadPageRequest) {
  try {
    return rows().pullHeadRefsPageOf({ repo: REPO, page, pageSize: PR_PAGE_SIZE, run: gh ?? codeHostRun() });
  } catch (error) {
    throw new Error(`stranded-branches: could not list PRs from ${REPO} (page ${page}) -- refusing to `
      + `guess. ${(error as Error).message}`, { cause: error });
  }
}
