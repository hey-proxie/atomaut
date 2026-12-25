/**
 * library: the questions the pin ratchet (`pin-ratchet.ts`) asks git, and the adapter that runs it. A question git cannot answer THROWS; none answers with an empty value.
 * `pin-git-memory.test.support.ts` answers the same questions from memory, and `pin-git.e2e.test.ts` holds the two to one list of cases.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./git-env.ts";

/** An archive of `src` is a few MB; node's 1 MiB default would truncate it into a tar error that names nothing. */
const ARCHIVE_BUFFER_BYTES = 256 * 1024 * 1024;

/** A path the live tree differs from a commit in, and git's letter for how (`M`, `A`, `D`). */
export type ChangedPath = Readonly<{ status: string; path: string }>;

/** What the ratchet asks of the repository at `repo`. */
export interface PinGit {
  /** The top level of the repository `dir` is inside. */
  topLevelOf(dir: string): string;
  /** Where `HEAD` of `repo` left `origin/main`. */
  mergeBaseWithOriginMain(repo: string): string;
  /** The commit `ref` names in `repo`. */
  commitOf(repo: string, ref: string): string;
  /** The tracked paths of `repo` that differ between `ref` and the live tree, committed or not, with a rename as its two halves. */
  changedPaths(repo: string, ref: string): ChangedPath[];
  /** The files of `repo` that git does not track and does not ignore. */
  untracked(repo: string): string[];
  /** Write under the folder `into` what `what` names: the `paths` of its `repo` as they were at its `ref`. */
  extract(into: string, what: { repo: string; ref: string; paths: string[] }): void;
}

/**
 * @param repo the repository to run git in
 * @param args the git arguments
 */
function git(repo: string, args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const rowsOf = (text: string): string[] => text.split("\n").filter(Boolean);

function changedPathOf(row: string): ChangedPath {
  const [status, path] = row.split("\t");
  return { status, path };
}

export const pinGitCli: PinGit = {
  topLevelOf: (dir) => git(dir, ["rev-parse", "--show-toplevel"]),
  mergeBaseWithOriginMain: (repo) => git(repo, ["merge-base", "HEAD", "origin/main"]),
  commitOf: (repo, ref) => git(repo, ["rev-parse", "--verify", `${ref}^{commit}`]),
  changedPaths: (repo, ref) => rowsOf(git(repo, ["diff", "--name-status", "--no-renames", ref])).map(changedPathOf),
  untracked: (repo) => rowsOf(git(repo, ["ls-files", "--others", "--exclude-standard"])),
  extract: (into, { repo, ref, paths }) => {
    const archive = execFileSync("git", ["archive", ref, ...paths], { cwd: repo, env: sandboxGitEnv(), maxBuffer: ARCHIVE_BUFFER_BYTES });
    execFileSync("tar", ["-x", "-C", into], { input: archive });
  },
};
