/**
 * THE IN-MEMORY GIT A CLAIM IS UNIT-TESTED OVER: commits, branches, `origin`'s branches and worktrees as plain data, answering the `git` commands a claim runs
 * (and the few a test seeds a case with), and refusing every other one by name. A worktree is a real folder holding its commit's files, because the claim
 * asks the file system whether it is there. `claim-git.e2e.test.ts` runs one list of cases against it and against real git, so it cannot drift.
 */
import { resolve } from "node:path";
import { gitRepository, type Repository } from "./claim-git-memory-commands.test.support.ts";

export type ClaimGit = {
  /** Makes a clone at `dir` with `files` committed on `main` and pushed to its `origin`. */
  clone: (dir: string, files: Record<string, string>) => void;
  /** What `git <args>` prints in `cwd`; it throws with git's exit status where git would fail. */
  git: (cwd: string, ...args: string[]) => string;
  /** `git` as a claim's `run` runs it, in `cwd` unless the arguments name a folder with `-C`. */
  run: (cwd: string) => (cmd: string, args: string[]) => string;
};

export function memoryClaimGit(): ClaimGit {
  const repositories: Repository[] = [];
  const git = gitOver(repositories);
  return {
    clone: (dir, files) => void repositories.push(gitRepository(dir, files)),
    git,
    run: (cwd) => (cmd, args) => {
      if (cmd !== "git") throw new Error(`the in-memory git was asked to run \`${cmd}\``);
      return git(cwd, ...args);
    },
  };
}

function gitOver(repositories: Repository[]): ClaimGit["git"] {
  return (cwd, ...args) => {
    const [folder, rest] = afterFolders(cwd, args);
    return repositoryOf(repositories, folder).answer(folder, rest);
  };
}

/** The folder a command runs in and the rest of its `args`: from `cwd`, each leading `-C <folder>` moves there and a relative one is read from where the one before left it, as git does. */
function afterFolders(cwd: string, args: string[]): [string, string[]] {
  return args[0] === "-C" ? afterFolders(resolve(cwd, args[1]!), args.slice(2)) : [cwd, args];
}

function repositoryOf(repositories: Repository[], folder: string): Repository {
  const found = repositories.find((repository) => repository.holds(folder));
  if (found === undefined) throw Object.assign(new Error(`fatal: not a git repository: ${folder}`), { status: 128 });
  return found;
}
