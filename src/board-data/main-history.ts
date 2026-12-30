/**
 * What local main says about a window: its merges, the commits not yet pushed, and the commits by another author.
 */

import { git } from "./checkout-commands.ts";

/**
 * Commits whose author is not the repository owner, printed as a known defect so the board reads them as one
 * rather than discovering them.
 *
 * @param since the window's start, as an ISO date/time
 */
export function misAuthored(since: string) {
  const log = git(["log", "main", `--since=${since}`, "--format=%h\t%ae"]);
  if (!log) return [];
  return log.split("\n").map((line) => line.split("\t"))
    .filter(([, email]) => !email.endsWith("@users.noreply.github.com") && email !== "")
    .map(([sha, email]) => ({ sha, email }));
}

/**
 * Merges are counted from local main, with the push state beside them, because a held push leaves origin/main
 * flat while work merges locally, and a flat origin/main looks the same from GitHub.
 *
 * A missing origin/main is reported as unknown, not zero, because "nothing is waiting to push" and "we could not
 * ask" must never print the same line.
 *
 * @param since the window's start, as an ISO date/time
 */
export function mergeState(since: string) {
  const log = git(["log", "main", "--merges", `--since=${since}`, "--format=%h\t%aI\t%s"]);
  return { merges: mergesIn(log), unpushed: unpushedCount() };
}

function mergesIn(log: string) {
  return log ? log.split("\n").map((line: string) => {
    const [sha, at, ...rest] = line.split("\t");
    return { sha, at, subject: rest.join("\t") };
  }) : [];
}

function unpushedCount(): number | null {
  try {
    return Number(git(["rev-list", "--count", "origin/main..main"]));
  } catch {
    return null;
  }
}
