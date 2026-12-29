/**
 * The files an edition is assembled from, and the refusal to publish when they are not origin/main's.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { changedFiles } from "../lib/changed-files.ts";
import { git, ROOT } from "./checkout-commands.ts";

/**
 * The report's own file and the folder of its sections are the tool's location, not the project's, and the list is a pathspec relative to ROOT.
 * Derived from import.meta.url rather than spelled, so it follows the files when they move. Installed beside
 * the project they are outside ROOT, so the list omits them: git refuses a pathspec outside the repository.
 */
const REPORT_SOURCES = ["../board/board-report.ts", "../board-report"].map((source) => path.relative(ROOT, fileURLToPath(new URL(source, import.meta.url))));

export const READ_SET_PATHS = ["docs/board/reported", ...REPORT_SOURCES.filter((source) => !source.startsWith(".."))];

/** Refuses to publish anything assembled from a read set that is not origin/main's, and says so in the log: a
 * wrong number is worse than a missing edition.
 *
 * Only the read set is checked, not the whole tree, because this checkout is shared and a guard that fires on a
 * peer's unrelated edit would be disabled within a day. Both checks are against main rather than HEAD, because the
 * scheduled job runs from whatever branch the checkout sits on.
 *
 * The diff uses --no-renames so a moved read-set file is seen, and it compares origin/main, because local main in
 * a shared checkout can be a thousand commits stale.
 *
 * @returns the reason, or null when it is safe
 */
export function readSetIsNotMain() {
  const uncommitted = git(["status", "--porcelain", "--", ...READ_SET_PATHS]);
  const offMain = changedFiles(["origin/main"], { repoRoot: ROOT, pathspec: [...READ_SET_PATHS] }).join("\n");
  if (!uncommitted && !offMain) return null;
  const lines = [];
  if (uncommitted) lines.push(`uncommitted changes:\n${uncommitted}`);
  if (offMain) lines.push(`differs from \`main\` (this checkout is on `
    + `\`${git(["rev-parse", "--abbrev-ref", "HEAD"])}\`):\n${offMain}`);
  return lines.join("\n");
}
