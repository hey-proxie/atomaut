/**
 * Split out of `src/stranded-branches.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: EXEC_FILE_BUFFER, PR_PAGE_SIZE, codeHostRun, fetchPRHeadRefPage. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "./project-identity.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";

/** What `execFileSync` let a program print before it cut it off (1 MiB), which this tool's `gh` has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this tool always ran `gh`: the git variables of a hook taken off (`sandboxGitEnv`), what it says on stderr kept to the failure, and the leak guard in the RUNNER, so every call
 * is covered (#1053). A11-160: the process is the code host's, and what is asked of it is a named operation of its rows.
 */
export const codeHostRun = (): RowsRun => rows().runnerWith({ withoutGitEnv: true, echo: false, maxBuffer: EXEC_FILE_BUFFER, guard: (args) => assertNoLeakInArgv(rows().command, [...args]) });

/** REST's maximum page size. Fewer, larger calls is the whole point of paginating over `gh pr list`. */
export const PR_PAGE_SIZE = 100;

/**
 * One page of PR head refs, PROJECTED IN THE REQUEST. `--jq` runs server-side of this process, so the
 * only thing crossing into node is the one field the check reads -- and it stays JSON rather than
 * newline-delimited text so that a MISSING ref arrives as `null` and can be refused. Projected to bare
 * lines, a PR whose head ref could not be read would arrive as the four characters `null` and be
 * indistinguishable from a branch actually named that.
 *
 * @returns
 */
export function fetchPRHeadRefPage({ gh, page }: { gh?: RowsRun; page: number; }): string[] {
  let read;
  try {
    read = rows().pullHeadRefsPageOf({ repo: REPO, page, pageSize: PR_PAGE_SIZE, run: gh ?? codeHostRun() });
  } catch (cause) {
    throw new Error(`stranded-branches: could not list PRs from ${REPO} (page ${page}) -- refusing to `
      + `guess. ${(cause as Error).message}`, { cause });
  }
  if ("unreadable" in read) throw new Error(`stranded-branches: ${read.unreadable}`);
  return read.refs;
}
