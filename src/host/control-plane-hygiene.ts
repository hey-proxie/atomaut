// @ts-check
/**
 * Read-only: it never deletes anything, and `runs/` is never touched by a script that does not answer to `orchestrator`.
 * The entry guard must compare with `pathToFileURL`: a string-concatenated `file://` URL does not percent-encode, so a path with a space never matches and `main` never runs.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { diskFreeKbOf, du, linkState } from "./control-plane-hygiene/disk-usage.ts";
import { distributionTrapReport } from "./control-plane-hygiene/distribution-trap.ts";
import { hygieneRows } from "./control-plane-hygiene/report-rows.ts";
import type { Measured } from "./control-plane-hygiene/report-rows.types.ts";

const REPO_ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"],
  { encoding: "utf8", env: sandboxGitEnvironment() }).trim();

export function main() {
  refuseUnknownFlags([], { entry: new URL("../commands/host/control-plane-hygiene-cli.ts", import.meta.url).href, command: "pnpm run hygiene:report" });

  const rows = hygieneRows(measureHygiene());
  printRows(rows);

  const refusal = undecidedRefusal(rows);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  process.exit(0);
}

function measureHygiene(): Measured {
  const trees = worktrees(REPO_ROOT);
  const nmStates = trees.map((t) => linkState(join(t, "node_modules")));
  const venvStates = trees.map((t) => linkState(join(t, ".venv")));
  const nmRealBytes = trees.reduce((sum, t, i) => sum + (nmStates[i] === "real" ? du(join(t, "node_modules")) : 0), 0);
  const venvRealBytes = trees.reduce((sum, t, i) => sum + (venvStates[i] === "real" ? du(join(t, ".venv")) : 0), 0);
  const runsBytes = du(join(REPO_ROOT, "runs"));
  const diskFreeKb = diskFreeKbOf();
  const trap = distributionTrapReport(REPO_ROOT);
  return { trees, nmStates, venvStates, nmRealBytes, venvRealBytes, runsBytes, diskFreeKb, trap };
}

function printRows(rows: Array<[string, string, string]>): void {
  const width = Math.max(...rows.map(([label]) => label.length));
  for (const [label, measured, rule] of rows) {
    console.log(`${label.padEnd(width)}  ${measured}`);
    console.log(`  ${rule}\n`);
  }
}

/**
 * The refusal MESSAGE, as a pure function of the rendered rows -- or `null` when every row has a real
 * decision. It names the undecided rows, so a reader does not have to re-scan the whole table above to find them.
 * @param rows the rendered rows: label, measurement and rule
 */
export function undecidedRefusal(rows: Array<[string, string, string]>): string | null {
  const undecided = rows.filter((row) => /we should clean|TODO|tidy/i.test(row[2]));
  if (undecided.length === 0) return null;
  return `REFUSING: ${undecided.length} row(s) have no recorded rule or decision, only an `
    + "intention -- that is a failed acceptance for this row by its own definition.\n"
    + `  ${undecided.map(([label]) => label).join(", ")}\n`
    + "Replace \"we should clean\"/\"TODO\"/\"tidy\" in the row(s) above with an actual rule: KEEP, DELETE, "
    + "or an explicit threshold -- the table's own job is to make that decision legible, not to defer it.";
}

/** Every registered worktree, real path and branch -- `git worktree list --porcelain`, not a glob, so a
 * worktree living outside the usual sibling-directory convention is still counted.
 * @param repositoryRoot the repository whose worktrees are listed
 */
export function worktrees(repositoryRoot = REPO_ROOT) {
  const out = execFileSync("git", ["worktree", "list", "--porcelain"],
    { cwd: repositoryRoot, encoding: "utf8", env: sandboxGitEnvironment() });
  const paths: string[] = [];
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) paths.push(line.slice("worktree ".length));
  }
  return paths;
}
