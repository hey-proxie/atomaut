/** module: test support. The {@link ReleaseWorld} that starts no program: repositories as plain data, and `curl` and `tar` over files. One world for each fixture. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryCurl, memoryTar, filesIn, publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import { answerGit, checkOut, commitOf, emptyRepository, type Repositories, type Repository } from "./release-repository-memory.ts";
import type { ReleaseWorld } from "./release-world.ts";

export function memoryWorld(): ReleaseWorld {
  const all: Repositories = new Map();
  return {
    exec: (file, args) => run(all, file, args),
    gitIn: (dir) => (args) => answerGit(all, dir, args),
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
    clone: (work, dir) => { cloneCheckout(all, { work, dir }); },
  };
}

function run(all: Repositories, file: string, args: string[]): string {
  if (file === "curl") return memoryCurl(args);
  if (file === "tar") return memoryTar(args);
  if (file !== "git") throw new Error(`the world in memory runs git, tar and curl, not ${file}`);
  if (args[0] === "-C") return answerGit(all, args[1] ?? "", args.slice(2));
  return cloneBare(all, args);
}

function repositoryIn(all: Repositories, dir: string): Repository {
  const found = all.get(dir);
  if (found === undefined) throw new Error(`fatal: not a git repository: ${dir}`);
  return found;
}

function commitAll(repo: Repository, count: number): void {
  const commit = commitOf(filesIn(repo.dir, [".git", "node_modules"]), count);
  Object.assign(repo, { main: commit, head: commit });
}

function tagHead(repo: Repository, name: string): void {
  if (repo.head === null) throw new Error("fatal: Failed to resolve 'HEAD' as a valid ref.");
  repo.tags.set(name, repo.head);
}

/**
 * `git clone --bare --quiet -- <remote> <dir>`: the mirror holds the remote's tags and main, and a `HEAD` file says it is there.
 * @param all the repositories of the world
 * @param args git's arguments
 */
function cloneBare(all: Repositories, args: string[]): string {
  const [, , , , remote = "", dir = ""] = args;
  if (args.join("\n") !== ["clone", "--bare", "--quiet", "--", remote, dir].join("\n")) throw new Error(`the git stand-in does not answer: git ${args.join(" ")}`);
  const from = repositoryIn(all, remote);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "HEAD"), "ref: refs/heads/main\n");
  all.set(dir, { ...emptyRepository(dir, remote), tags: new Map(from.tags), main: from.main, head: from.main });
  return "";
}

/**
 * A checkout: a real `.git` folder, which is how a primary checkout is told, and the files of the remote's HEAD.
 * @param all the repositories of the world
 * @param clone what is cloned where
 * @param clone.work the remote's folder
 * @param clone.dir the checkout's folder
 */
function cloneCheckout(all: Repositories, { work, dir }: { work: string; dir: string }): void {
  const from = repositoryIn(all, work);
  mkdirSync(join(dir, ".git"), { recursive: true });
  const repo = { ...emptyRepository(dir, work), tags: new Map(from.tags), main: from.main };
  if (from.head !== null) checkOut(repo, from.head);
  all.set(dir, repo);
}
