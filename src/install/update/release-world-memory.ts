/** module: test support. The {@link ReleaseWorld} that starts no program: repositories as plain data, and `curl` and `tar` over files. One world for each fixture. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { answerGit, checkOut, commitOf, emptyRepository } from "./release-repository-memory.ts";
import type { Repositories, Repository } from "./release-repository-memory.types.ts";
import { filesIn, memoryCurl, memoryTar, publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import type { ReleaseWorld } from "./release-world.types.ts";
import type { CheckoutClone } from "./release-world-memory.types.ts";

export function memoryWorld(): ReleaseWorld {
  const all: Repositories = new Map();
  return {
    exec: (file, commandArguments) => run(all, file, commandArguments),
    gitIn: (directory) => (commandArguments) => answerGit(all, directory, commandArguments),
    ...repositoryActs(all),
    serve: startMemoryReleaseServer,
    publish: publishMemoryUiAsset,
  };
}

/** What a test does to the repositories of `all`; each commit of a world gets the next number. */
function repositoryActs(all: Repositories): Pick<ReleaseWorld, "init" | "commit" | "tag" | "clone"> {
  let commits = 0;
  return {
    init: (work) => { all.set(work, emptyRepository(work)); },
    commit: (work) => { commitAll(repositoryIn(all, work), commits++); },
    tag: (work, name) => { tagHead(repositoryIn(all, work), name); },
    clone: (work, directory) => { cloneCheckout(all, { work, directory }); },
  };
}

function run(all: Repositories, file: string, commandArguments: string[]): string {
  if (file === "curl") return memoryCurl(commandArguments);
  if (file === "tar") return memoryTar(commandArguments);
  if (file !== "git") throw new Error(`the world in memory runs git, tar and curl, not ${file}`);
  if (commandArguments[0] === "-C") return answerGit(all, commandArguments[1] ?? "", commandArguments.slice(2));
  return cloneBare(all, commandArguments);
}

function repositoryIn(all: Repositories, directory: string): Repository {
  const found = all.get(directory);
  if (found === undefined) throw new Error(`fatal: not a git repository: ${directory}`);
  return found;
}

function commitAll(repository: Repository, count: number): void {
  const commit = commitOf(filesIn(repository.dir, [".git", "node_modules"]), count);
  Object.assign(repository, { main: commit, head: commit });
}

function tagHead(repository: Repository, name: string): void {
  if (repository.head === null) throw new Error("fatal: Failed to resolve 'HEAD' as a valid ref.");
  repository.tags.set(name, repository.head);
}

/**
 * `git clone --bare --quiet -- <remote> <dir>`: the mirror holds the remote's tags and main, and a `HEAD` file says it is there.
 * @param all the repositories of the world
 * @param commandArguments git's arguments
 */
function cloneBare(all: Repositories, commandArguments: string[]): string {
  const remote = commandArguments[4] ?? "";
  const directory = commandArguments[5] ?? "";
  if (commandArguments.join("\n") !== ["clone", "--bare", "--quiet", "--", remote, directory].join("\n")) throw new Error(`the git stand-in does not answer: git ${commandArguments.join(" ")}`);
  const from = repositoryIn(all, remote);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "HEAD"), "ref: refs/heads/main\n");
  all.set(directory, { ...emptyRepository(directory, remote), tags: new Map(from.tags), main: from.main, head: from.main });
  return "";
}

/**
 * A checkout: a real `.git` folder, which is how a primary checkout is told, and the files of the remote's HEAD.
 * @param all the repositories of the world
 * @param clone what is cloned where
 * @param clone.work the remote's folder
 * @param clone.directory the checkout's folder
 */
function cloneCheckout(all: Repositories, { work, directory }: CheckoutClone): void {
  const from = repositoryIn(all, work);
  mkdirSync(join(directory, ".git"), { recursive: true });
  const repository = { ...emptyRepository(directory, work), tags: new Map(from.tags), main: from.main };
  if (from.head !== null) checkOut(repository, from.head);
  all.set(directory, repository);
}
