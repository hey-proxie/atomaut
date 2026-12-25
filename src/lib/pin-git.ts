/**
 * library: the questions the pin ratchet (`pin-ratchet.ts`) asks git, and the adapter that runs it. A question git cannot answer THROWS; none answers with an empty value.
 * `pin-git-memory.test.support.ts` answers the same questions from memory, and `pin-git.e2e.test.ts` holds the two to one list of cases.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv as sandboxGitEnvironment } from "./git-env.ts";
import type { ChangedPath, PinGit } from "./pin-git.types.ts";

export type { ChangedPath, PinGit } from "./pin-git.types.ts";

/** An archive of `src` is a few MB; node's 1 MiB default would truncate it into a tar error that names nothing. */
const ARCHIVE_BUFFER_BYTES = 256 * 1024 * 1024;

/**
 * @param repository the repository to run git in
 * @param commandArguments the git arguments
 */
function git(repository: string, commandArguments: string[]): string {
  return execFileSync("git", commandArguments, { cwd: repository, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const rowsOf = (text: string): string[] => text.split("\n").filter(Boolean);

function changedPathOf(row: string): ChangedPath {
  const [status, path] = row.split("\t", 2);
  return { status, path };
}

export const pinGitCli: PinGit = {
  topLevelOf: (directory) => git(directory, ["rev-parse", "--show-toplevel"]),
  mergeBaseWithOriginMain: (repository) => git(repository, ["merge-base", "HEAD", "origin/main"]),
  commitOf: (repository, ref) => git(repository, ["rev-parse", "--verify", `${ref}^{commit}`]),
  changedPaths: (repository, ref) => rowsOf(git(repository, ["diff", "--name-status", "--no-renames", ref])).map(changedPathOf),
  untracked: (repository) => rowsOf(git(repository, ["ls-files", "--others", "--exclude-standard"])),
  extract: (into, { repo, ref, paths }) => {
    const archive = execFileSync("git", ["archive", ref, ...paths], { cwd: repo, env: sandboxGitEnvironment(), maxBuffer: ARCHIVE_BUFFER_BYTES });
    execFileSync("tar", ["-x", "-C", into], { input: archive });
  },
};
