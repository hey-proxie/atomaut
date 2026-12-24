/**
 * module: test support. A repository as plain data, and git's answers about it, for exactly the argument lists the updater sends: the mirror's (`tool-install.ts`) and the checkout's (`update-tool.ts`,
 * `dependency-install.ts`). An argument list it does not know THROWS, as git refuses a flag it does not know. It is no git: a commit is its files and a date.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeTree } from "./release-server-memory.ts";

export type Commit = Readonly<{ sha: string; date: string; files: Readonly<Record<string, string>> }>;

/** One repository: a remote, a bare mirror of one, or a checkout of one. */
export type Repository = { tags: Map<string, Commit>; main: Commit | null; head: Commit | null; origin: string | null; trees: Map<string, Commit>; dir: string };

/** The repositories of one world, by their folder. */
export type Repositories = Map<string, Repository>;

/** What a call is answered from. */
type Call = Readonly<{ all: Repositories; repo: Repository; args: string[] }>;

export const emptyRepository = (dir: string, origin: string | null = null): Repository => ({ tags: new Map(), main: null, head: null, origin, trees: new Map(), dir });

const FIRST_COMMIT_AT = Date.parse("2026-10-01T00:00:00.000Z");
const MINUTE_MS = 60_000;

/**
 * A commit of `files`, the `count`-th of its world: its id depends on the files and the count, and its date on the count.
 * @param files what it holds
 * @param count how many commits came before it
 */
export function commitOf(files: Readonly<Record<string, string>>, count: number): Commit {
  const sha = createHash("sha1").update(JSON.stringify([count, files])).digest("hex");
  return { sha, date: new Date(FIRST_COMMIT_AT + count * MINUTE_MS).toISOString().replace(".000Z", "+00:00"), files };
}

const fatal = (why: string): Error => Object.assign(new Error(`Command failed: git\nfatal: ${why}`), { status: 128, stderr: `fatal: ${why}\n` });

const lines = (all: readonly string[]): string => all.map((line) => `${line}\n`).join("");

function tags({ repo, args }: Call): string | undefined {
  if (args.join(" ") === "tag --list") return lines([...repo.tags.keys()].sort());
  if (args.join(" ") === "tag --points-at HEAD") return lines([...repo.tags].filter(([, commit]) => commit === repo.head).map(([name]) => name).sort());
  return undefined;
}

function reads({ repo, args }: Call): string | undefined {
  const [verb, first = "", second = "", third = ""] = args;
  if (verb === "show" && args.length === 2) return fileAt(repo, first);
  if (args.length === 4 && `${verb} ${first} ${second}` === "log -1 --format=%cI") return `${resolve(repo, third).date}\n`;
  if (args.length === 3 && `${verb} ${first}` === "rev-parse --short=8") return `${resolve(repo, second).sha.slice(0, 8)}\n`;
  if (verb === "rev-parse" && args.length === 2) return `${resolve(repo, first).sha}\n`;
  if (args.join(" ") === "remote get-url origin") return lines([originOf(repo)]);
  return undefined;
}

/**
 * The text of a file of `repo` at a ref, asked as `spec`.
 * @param repo the repository read
 * @param spec `<ref>:<path>`, as `git show` takes it
 */
function fileAt(repo: Repository, spec: string): string {
  const [ref = "", path = ""] = spec.split(":");
  const text = resolve(repo, ref).files[path];
  if (text === undefined) throw fatal(`path '${path}' does not exist in '${ref}'`);
  return text;
}

function resolve(repo: Repository, ref: string): Commit {
  const name = ref.replace(/\^\{commit\}$/, "");
  const found = name === "HEAD" ? repo.head : name === "refs/heads/main" ? repo.main : repo.tags.get(name.replace(/^refs\/tags\//, ""));
  if (!found) throw fatal(`bad revision '${ref}'`);
  return found;
}

function originOf(repo: Repository): string {
  if (repo.origin === null) throw fatal("No such remote 'origin'");
  return repo.origin;
}

function listings({ repo, args }: Call): string | undefined {
  const [verb, first = "", second = ""] = args;
  if (verb !== "ls-tree") return undefined;
  if (first === "-r" && second === "--name-only" && args.length === 4) return lines(Object.keys(resolve(repo, args[3] ?? "").files).sort());
  if (first === "--name-only" && args.length === 5 && args[3] === "--") return lines(Object.keys(resolve(repo, second).files).filter((path) => path === args[4]));
  return undefined;
}

function archive({ repo, args }: Call): string | undefined {
  const [verb, format, output = "", ref = ""] = args;
  if (verb !== "archive" || format !== "--format=tar" || !output.startsWith("--output=")) return undefined;
  writeFileSync(output.slice("--output=".length), JSON.stringify(resolve(repo, ref).files));
  return "";
}

const MAIN_REFSPEC = "+refs/heads/main:refs/heads/main";

/**
 * `fetch --force [--tags] --quiet origin [<main>]`: tags come with `--tags` only, since a release commit is on no branch a fetch follows.
 * @param call the call answered
 * @param call.all the repositories, the origin among them
 * @param call.repo the mirror fetched into
 * @param call.args git's arguments
 */
function fetch({ all, repo, args }: Call): string | undefined {
  if (args[0] !== "fetch") return undefined;
  const flags = args.filter((arg) => arg !== "--tags" && arg !== MAIN_REFSPEC);
  if (flags.join(" ") !== "fetch --force --quiet origin") return undefined;
  const origin = all.get(originOf(repo));
  if (origin === undefined) throw fatal(`'${repo.origin}' does not appear to be a git repository`);
  if (args.includes("--tags")) for (const [name, commit] of origin.tags) repo.tags.set(name, commit);
  if (args.includes(MAIN_REFSPEC)) Object.assign(repo, { main: origin.main });
  return "";
}

function moves({ repo, args }: Call): string | undefined {
  if (args.join(" ") === "status --porcelain --untracked-files=no") return lines(changed(repo));
  const [verb, detach, ref = "", quiet] = args;
  if (verb !== "checkout" || detach !== "--detach" || quiet !== "--quiet") return undefined;
  checkOut(repo, resolve(repo, ref));
  return "";
}

/** The tracked files of `repo`'s checkout that differ from HEAD, as `status --porcelain` lists them. */
function changed(repo: Repository): string[] {
  const differs = ([path, text]: [string, string]): boolean => !existsSync(join(repo.dir, path)) || readFileSync(join(repo.dir, path), "utf8") !== text;
  return Object.entries(repo.head?.files ?? {}).filter(differs).map(([path]) => ` M ${path}`);
}

/**
 * Put the files of `commit` in `repo`'s folder, taking away those of the commit it was at that `commit` lacks.
 * @param repo the checkout moved
 * @param commit where it moves to
 */
export function checkOut(repo: Repository, commit: Commit): void {
  for (const path of Object.keys(repo.head?.files ?? {})) if (!(path in commit.files)) rmSync(join(repo.dir, path), { force: true });
  writeTree(repo.dir, commit.files);
  Object.assign(repo, { head: commit });
}

function worktrees(call: Call): string | undefined {
  const { repo, args } = call;
  if (args[0] !== "worktree") return undefined;
  if (args.join(" ") === "worktree prune") return "";
  if (args.join(" ") === "worktree list --porcelain") return lines([repo.dir, ...repo.trees.keys()].map((dir) => `worktree ${dir}`));
  if (args[1] === "add" && args[2] === "--detach") return addTree(call, { dir: args[3] ?? "", ref: args[4] ?? "" });
  if (args[1] === "remove" && args[2] === "--force") return removeTree(call, args[3] ?? "");
  return undefined;
}

function addTree({ all, repo }: Call, { dir, ref }: { dir: string; ref: string }): string {
  const commit = resolve(repo, ref);
  mkdirSync(dir, { recursive: true });
  const tree = emptyRepository(dir);
  checkOut(tree, commit);
  all.set(dir, tree);
  repo.trees.set(dir, commit);
  return "";
}

function removeTree({ all, repo }: Call, dir: string): string {
  if (!repo.trees.delete(dir)) throw fatal(`'${dir}' is not a working tree`);
  all.delete(dir);
  rmSync(dir, { recursive: true, force: true });
  return "";
}

const ANSWERS = [tags, reads, listings, archive, fetch, moves, worktrees];

/**
 * git's answer about the repository in `dir`.
 * @param all the repositories of the world
 * @param dir the folder asked about
 * @param args git's arguments
 */
export function answerGit(all: Repositories, dir: string, args: string[]): string {
  const repo = all.get(dir);
  if (repo === undefined) throw fatal(`not a git repository: ${dir}`);
  for (const answering of ANSWERS) {
    const said = answering({ all, repo, args });
    if (said !== undefined) return said;
  }
  throw new Error(`the git stand-in does not answer: git ${args.join(" ")}`);
}
