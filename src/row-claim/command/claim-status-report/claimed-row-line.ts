/**
 * The line printed for a claimed row: who holds it, what the claim recorded, and who filed it.
 */

import type { ClaimedObjects } from "../../claim-record-reading.types.ts";
import type { ClaimedRowPrint } from "./claimed-row-line.types.ts";

export function filedByText(body: string | null): string {
  return body === null ? "(could not read body)" : filedByLine(body) ?? "unrecorded";
}

/**
 * Prints a claimed row's state, its session, and the branch and worktree the claim recorded, so a session weighing whether to escalate can tell a portable claim from a held one before it tries `git worktree add` on the branch name, and can see from the board whether a local directory is holding the row open.
 * @param line the row's printed fields
 * @param line.subject what the line names
 * @param line.title the row's title
 * @param line.filedBy who filed the row
 * @param line.status the row's claim status
 * @param line.recorded the branch and worktree the claim recorded
 */
export function printClaimedRow({ subject, title, filedBy, status, recorded }: ClaimedRowPrint): void {
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label yet)";
  const state = status.started ? "STARTED" : "DISPATCHED (not started)";
  process.stdout.write(`${state} by ${by}${recordedSuffix(recorded)} -- ${subject} "${title}" `
    + `-- Filed-by: ${filedBy}\n`);
  process.exitCode = 1;
}

function recordedSuffix({ branch, worktree }: ClaimedObjects): string {
  const branchSuffix = branch ? `, branch ${branch}` : "";
  const worktreeSuffix = worktree ? `, worktree ${worktree}` : "";
  return `${branchSuffix}${worktreeSuffix}`;
}

/**
 * The `Filed-by: <session>` line `row-file.ts` writes, a literal line match only. Older prose ("Filed by `orchestrator`") is never inferred as this: such a row reads `unrecorded`.
 * @param body the row's raw body
 * @returns the session named, or `null` when absent
 */
export function filedByLine(body: string): string | null {
  const match = /^Filed-by:\s*(.+)$/m.exec(body);
  return match ? match[1].trim() : null;
}
