/**
 * THE IN-MEMORY GIT: commits, branches, `origin`'s branches and worktrees as plain data, answering the `git` commands a claim, a ticket's worktree, a stacked
 * merge and a carry run (and the few a test seeds a case with), and refusing every other one by name. A worktree is a real folder holding its commit's files,
 * because the code asks the file system whether it is there. The `claim-git*.e2e.test.ts` files beside it each run a list of cases against it and against real
 * git, so it cannot drift. A command or an option none of them asks is refused: add the case first.
 */
import { resolve } from "node:path";
import { gitRepository, repositoryOver, type Repository } from "./claim-git-memory-commands.test.support.ts";
import { FIXTURE, filesAt, newCommit, type Identity, type State } from "./claim-git-memory-state.test.support.ts";
import { realLocation } from "../lib/real-location.ts";

/** What happens to a clone's `origin` from somewhere else, and to the machine it is on. */
export type Remote = {
  /** Commits `files` on top of `origin`'s `branch`, as another clone pushes it; a branch not yet there starts at `from`. Returns the commit. */
  commit: (branch: string, files: Record<string, string>, options?: { message?: string; from?: string; by?: Identity }) => string;
  /** The commit `origin`'s `branch` is at, or `undefined`. */
  head: (branch: string) => string | undefined;
  /** Makes `branch` the one `origin`'s HEAD names. The clone's own `origin/HEAD` does not move. */
  setDefault: (branch: string) => void;
  /** Refuses every push from now on, saying `words`, as a hook of the remote does. */
  refuse: (words: string) => void;
  /** Leaves the machine with no git identity of its own. */
  forgetIdentity: () => void;
};

export type ClaimGit = {
  /** Makes a clone at `dir` with `files` committed on `main` and pushed to its `origin`. */
  clone: (dir: string, files: Record<string, string>) => void;
  /** Makes a bare copy at `dir` of the repository that holds `source`: its commits, branches and tags, with `url` as where it came from. */
  mirror: (source: string, dir: string, url: string) => void;
  /** The `origin` of the clone that holds `folder`. */
  remote: (folder: string) => Remote;
  /** What `git <args>` prints in `cwd`; it throws with git's exit status where git would fail. */
  git: (cwd: string, ...args: string[]) => string;
  /** `git` as a claim's `run` runs it, in `cwd` unless the arguments name a folder with `-C`. */
  run: (cwd: string) => (cmd: string, args: string[]) => string;
};

export function memoryClaimGit(): ClaimGit {
  const repositories: Repository[] = [];
  return claimGitOver(repositories, gitOver(repositories));
}

function claimGitOver(repositories: Repository[], git: ClaimGit["git"]): ClaimGit {
  return {
    clone: (dir, files) => void repositories.push(gitRepository(dir, files)),
    mirror: (source, dir, url) => void repositories.push(mirrorOf(repositoryOf(repositories, source).state, dir, url)),
    remote: (folder) => remoteOf(repositoryOf(repositories, folder).state),
    git,
    run: (cwd) => (cmd, args) => (cmd === "git" ? git(cwd, ...args) : refused(cmd)),
  };
}

function refused(cmd: string): never {
  throw new Error(`the in-memory git was asked to run \`${cmd}\``);
}

function mirrorOf(source: State, dir: string, url: string): Repository {
  const copy = { ...source, root: dir, url, branches: new Map(source.branches), refs: new Map(source.refs), trees: new Map(source.trees) };
  copy.trees = new Map([[realLocation(dir), { branch: "main" }]]);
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

function commitOnOrigin(state: State, { branch, files }: { branch: string; files: Record<string, string> }, options: { message?: string; from?: string; by?: Identity }): string {
  const { message = "work", from = state.defaultBranch, by = FIXTURE } = options;
  const parent = state.origin.get(branch) ?? state.origin.get(from)!;
  const sha = newCommit(state, { parents: [parent], files: { ...filesAt(state, parent), ...files }, message, by });
  state.origin.set(branch, sha);
  return sha;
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
