/**
 * Split out of `src/board-snapshot-scope.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: GitFs, LIVE_FS, PROJECT_NUMBER, commonGitDirOf, launchCheckoutOf, primaryMarkSet, snapshotDirFor, touchedIssues. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homeProjectDeclaration } from "./project-config.ts";

// THE PROJECT DOES NOT MOVE WITH THE REPOSITORY, so this is the ORG's board rather than the user-level
// Project 2 that stayed behind with the pre-transfer account.
//
// ORGANIZATION, NOT USER, SINCE 2026-09-18 -- #63's first silent breakage, and the one it warned about in
// its own opening line: "a user-level Project is not owned by the repository and stays behind". The
// repository moved to the `a11ign` ORG; its board is `a11ign/projects/1`, and the old user-level Project 2
// stayed with the pre-transfer account. `user(login: "a11ign")` does not merely miss the project, it
// cannot resolve the OWNER at all -- measured: `NOT_FOUND ... Could not resolve to a User with the login
// of 'a11ign'`, while `organization(login: "a11ign") { projectV2(number: 1) }` returns
// `PVT_kwDOExeOA84Bj5SX "a11ign"`. So both the accessor AND the number had to move; changing one without
// the other reads as an empty board rather than a refused one.
export const PROJECT_NUMBER = homeProjectDeclaration().boardNumber;

/**
 * #1352: the filesystem reads `commonGitDirOf` and `primaryLaunchRefusal` make, injectable so a test drives them with the shapes git writes. No spawn: git's worktree files are plain text, and reading them keeps this module free of every command, not only `gh`.
 */
export type GitFs = { exists: (path: string) => boolean, isDirectory: (path: string) => boolean, read: (path: string) => string };

export const LIVE_FS: GitFs = {
  exists: existsSync,
  isDirectory: (path) => lstatSync(path).isDirectory(),
  read: (path) => readFileSync(path, "utf8"),
};

/**
 * #1352: WHERE BOARD SNAPSHOTS LIVE -- the common dir's checkout, plus `runs/board-snapshots`. So a policy script run
 * from ANY worktree writes into ONE directory, the primary checkout's (gitignored, and the lifetime of the repository
 * rather than of whichever worktree ran the script). It was the cwd-relative literal `runs/board-snapshots`: 77 files
 * in the primary, 52 in wt-pm-rows, 4 in wt-1315, 2 in wt-orch-rows and one each in wt-tooling-rows and wt-1482 at
 * 00:41Z on 2026-09-14, and a removed worktree took its snapshots with it (#1373). A plain clone -- CI, the lab --
 * resolves to its own root, which is where it wrote before. With no `.git` found, the checkout root itself.
 * @param root @param {GitFs} [fs]
 * @returns
 */
export function snapshotDirFor(root: string, fs: GitFs = LIVE_FS): string {
  const common = commonGitDirOf(root, fs);
  return join(common === null ? root : dirname(common), "runs", "board-snapshots");
}

/**
 * #1352: THE REPOSITORY'S COMMON GIT DIRECTORY, as seen from the checkout at `root` -- the same answer from every
 * worktree of one repository. A `.git` DIRECTORY is the common dir itself: the primary checkout, or a plain clone.
 * A `.git` FILE is a linked worktree's `gitdir: <path>` line; that gitdir's `commondir` file names the common dir
 * relative to it (`../..` for `git worktree add`). Measured on this host: wt-1352's `.git` names
 * `…/<checkout>/.git/worktrees/wt-1352`, whose `commondir` is `../..` -- `<checkout>/.git`,
 * exactly what `git rev-parse --git-common-dir` answers from both trees. `null` when `root` holds no `.git` at all.
 * @param root @param {GitFs} [fs]
 * @returns
 */
export function commonGitDirOf(root: string, fs: GitFs = LIVE_FS): string | null {
  const dotGit = join(root, ".git");
  if (!fs.exists(dotGit)) return null;
  if (fs.isDirectory(dotGit)) return dotGit;
  const match = /^gitdir:\s*(.+)$/m.exec(fs.read(dotGit));
  if (!match) return null;
  const gitDir = resolve(root, match[1].trim());
  const commondir = join(gitDir, "commondir");
  return fs.exists(commondir) ? resolve(gitDir, fs.read(commondir).trim()) : gitDir;
}

/**
 * Pure: whether git config text sets `a11y.primaryCheckout` true -- section and key case-insensitive, as git reads them.
 * @returns
 */
export function primaryMarkSet(configText: string): boolean {
  let inA11y = false;
  for (const line of configText.split("\n")) {
    const section = /^\s*\[\s*([^\]\s]+)\s*\]\s*$/.exec(line);
    if (section) { inA11y = section[1].toLowerCase() === "a11y"; continue; }
    if (inA11y && /^\s*primarycheckout\s*=\s*true\s*$/i.test(line)) return true;
  }
  return false;
}

/**
 * The nearest directory at or above `cwd` holding a `.git`, or null outside any checkout.
 * @param cwd @param {GitFs} [fs]
 * @returns
 */
export function launchCheckoutOf(cwd: string, fs: GitFs = LIVE_FS): string | null {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (fs.exists(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * #1275: the issues a mutation names in `touches`, or `null` when it names none. Anything else REFUSES: a mutation
 * cannot touch nothing, and a reuse check over no issues is vacuously "every one held" -- a mutation with no
 * snapshot behind it.
 * @returns
 */
export function touchedIssues(touches: unknown): number[] | null {
  if (touches === undefined) return null;
  const issues = [touches].flat();
  if (issues.length === 0 || !issues.every((issue) => Number.isInteger(issue))) {
    throw new Error("board-snapshot: `touches` must name the issue(s) this mutation changes, got "
      + `${JSON.stringify(touches)} -- refusing to guess what it touches. Nothing was mutated.`);
  }
  return (issues as number[]);
}
