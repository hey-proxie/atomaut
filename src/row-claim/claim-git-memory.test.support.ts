/**
 * THE IN-MEMORY GIT: commits, branches, `origin`'s branches and worktrees as plain data, answering the `git` commands a claim, a ticket's worktree, a stacked
 * merge and a carry run (and the few a test seeds a case with), and refusing every other one by name. A worktree is a real folder holding its commit's files,
 * because the code asks the file system whether it is there. The `claim-git*.e2e.test.ts` files beside it each run a list of cases against it and against real
 * git, so it cannot drift. A command or an option none of them asks is refused: add the case first.
 */
import { resolve } from "node:path";

import { realLocation } from "../lib/git/real-location.ts";
import { present } from "../lib/present.ts";
import type { ClaimGit, OriginCommit, Remote, RemoteCommitOptions } from "./claim-git-memory.test.support.types.ts";
import { gitRepository, repositoryOver } from "./claim-git-memory-commands.test.support.ts";
import type { Repository } from "./claim-git-memory-commands.test.support.types.ts";
import { filesAt, FIXTURE, newCommit } from "./claim-git-memory-state.test.support.ts";
import type { State } from "./claim-git-memory-state.test.support.types.ts";

export function memoryClaimGit(): ClaimGit {
  const repositories: Repository[] = [];
  return claimGitOver(repositories, gitOver(repositories));
}

function claimGitOver(repositories: Repository[], git: ClaimGit["git"]): ClaimGit {
  return {
    clone: (directory, files) => void repositories.push(gitRepository(directory, files)),
    mirror: (source, directory, url) => void repositories.push(mirrorOf(repositoryOf(repositories, source).state, directory, url)),
    remote: (folder) => remoteOf(repositoryOf(repositories, folder).state),
    git,
    run: (cwd) => (command, commandArguments) => (command === "git" ? git(cwd, ...commandArguments) : refused(command)),
  };
}

function refused(command: string): never {
  throw new Error(`the in-memory git was asked to run \`${command}\``);
}

function mirrorOf(source: State, directory: string, url: string): Repository {
  const copy = { ...source, root: directory, url, branches: new Map(source.branches), refs: new Map(source.refs), trees: new Map([[realLocation(directory), { branch: "main" }]]) };
  return repositoryOver(copy);
}

function remoteOf(state: State): Remote {
  return {
    commit: (branch, files, options = {}) => commitOnOrigin(state, { branch, files }, options),
    head: (branch) => state.origin.get(branch),
    setDefault: (branch) => void Object.assign(state, { defaultBranch: branch }),
    refuse: (words) => void Object.assign(state, { refusal: words }),
    forgetIdentity: () => void Object.assign(state, { identity: null }),
  };
}

function commitOnOrigin(state: State, { branch, files }: OriginCommit, options: RemoteCommitOptions): string {
  const { message = "work", from = state.defaultBranch, by = FIXTURE } = options;
  const parent = state.origin.get(branch) ?? present(state.origin.get(from), "the origin commit of the starting branch");
  const sha = newCommit(state, { parents: [parent], files: { ...filesAt(state, parent), ...files }, message, by });
  state.origin.set(branch, sha);
  return sha;
}

function gitOver(repositories: Repository[]): ClaimGit["git"] {
  return (cwd, ...commandArguments) => {
    const [folder, rest] = afterFolders(cwd, commandArguments);
    return repositoryOf(repositories, folder).answer(folder, rest);
  };
}

/**
 * The folder a command runs in and the rest of its `commandArguments`: from `cwd`, each leading `-C <folder>` moves there and a relative one is read from where the one before left it, as git does.
 * @param cwd the folder the command is asked in
 * @param commandArguments the command's arguments
 */
function afterFolders(cwd: string, commandArguments: string[]): [string, string[]] {
  return commandArguments[0] === "-C" ? afterFolders(resolve(cwd, commandArguments[1]), commandArguments.slice(2)) : [cwd, commandArguments];
}

function repositoryOf(repositories: Repository[], folder: string): Repository {
  const found = repositories.find((repository) => repository.holds(folder));
  if (found === undefined) throw Object.assign(new Error(`fatal: not a git repository: ${folder}`), { status: 128 });
  return found;
}
