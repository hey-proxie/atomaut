/**
 * module: test support. A repository as plain data, and git's answers about it, for exactly the argument lists the updater sends: the mirror's (`tool-install.ts` and `tool-install/git-mirror.ts`) and the checkout's (`update-tool.ts`,
 * `dependency-install.ts`). An argument list it does not know THROWS, as git refuses a flag it does not know. It is no git: a commit is its files and a date.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { byText } from "../../lib/text/by-text.ts";
import type { Call, Commit, Repositories, Repository, WorktreeAdd } from "./release-repository-memory.types.ts";
import { writeTree } from "./release-server-memory.ts";

export const emptyRepository = (directory: string, origin: string | null = null): Repository => ({ tags: new Map(), main: null, head: null, origin, trees: new Map(), dir: directory });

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

function tags({ repository, commandArguments }: Call): string | undefined {
  if (commandArguments.join(" ") === "tag --list") return lines(repository.tags.keys().toArray().toSorted(byText));
  if (commandArguments.join(" ") === "tag --points-at HEAD") return lines([...repository.tags].filter(([, commit]) => commit === repository.head).map(([name]) => name).toSorted(byText));
  return undefined;
}

function reads({ repository, commandArguments }: Call): string | undefined {
  const [verb, first = "", second = "", third = ""] = commandArguments;
  if (verb === "show" && commandArguments.length === 2) return fileAt(repository, first);
  if (commandArguments.length === 4 && `${verb} ${first} ${second}` === "log -1 --format=%cI") return `${resolve(repository, third).date}\n`;
  if (commandArguments.length === 3 && `${verb} ${first}` === "rev-parse --short=8") return `${resolve(repository, second).sha.slice(0, 8)}\n`;
  if (verb === "rev-parse" && commandArguments.length === 2) return `${resolve(repository, first).sha}\n`;
  if (commandArguments.join(" ") === "remote get-url origin") return lines([originOf(repository)]);
  return undefined;
}

/**
 * The text of a file of `repository` at a ref, asked as `spec`.
 * @param repository the repository read
 * @param spec `<ref>:<path>`, as `git show` takes it
 */
function fileAt(repository: Repository, spec: string): string {
  const [ref = "", path = ""] = spec.split(":", 2);
  const text = resolve(repository, ref).files[path];
  if (text === undefined) throw fatal(`path '${path}' does not exist in '${ref}'`);
  return text;
}

function resolve(repository: Repository, ref: string): Commit {
  const name = ref.replace(/\^\{commit\}$/, "");
  const found = name === "HEAD" ? repository.head : (name === "refs/heads/main" ? repository.main : repository.tags.get(name.replace(/^refs\/tags\//, "")));
  if (!found) throw fatal(`bad revision '${ref}'`);
  return found;
}

function originOf(repository: Repository): string {
  if (repository.origin === null) throw fatal("No such remote 'origin'");
  return repository.origin;
}

function listings({ repository, commandArguments }: Call): string | undefined {
  const [verb, first = "", second = ""] = commandArguments;
  if (verb !== "ls-tree") return undefined;
  if (first === "-r" && second === "--name-only" && commandArguments.length === 4) return lines(Object.keys(resolve(repository, commandArguments[3] ?? "").files).toSorted(byText));
  if (first === "--name-only" && commandArguments.length === 5 && commandArguments[3] === "--") return lines(Object.keys(resolve(repository, second).files).filter((path) => path === commandArguments[4]));
  return undefined;
}

function archive({ repository, commandArguments }: Call): string | undefined {
  const [verb, format, output = "", ref = ""] = commandArguments;
  if (verb !== "archive" || format !== "--format=tar" || !output.startsWith("--output=")) return undefined;
  writeFileSync(output.slice("--output=".length), JSON.stringify(resolve(repository, ref).files));
  return "";
}

const MAIN_REFSPEC = "+refs/heads/main:refs/heads/main";

/**
 * `fetch --force [--tags] --quiet origin [<main>]`: tags come with `--tags` only, since a release commit is on no branch a fetch follows.
 * @param call the call answered
 * @param call.all the repositories, the origin among them
 * @param call.repository the mirror fetched into
 * @param call.commandArguments git's arguments
 */
function fetch({ all, repository, commandArguments }: Call): string | undefined {
  if (commandArguments[0] !== "fetch") return undefined;
  const flags = commandArguments.filter((argument) => argument !== "--tags" && argument !== MAIN_REFSPEC);
  if (flags.join(" ") !== "fetch --force --quiet origin") return undefined;
  const origin = all.get(originOf(repository));
  if (origin === undefined) throw fatal(`'${repository.origin}' does not appear to be a git repository`);
  if (commandArguments.includes("--tags")) for (const [name, commit] of origin.tags) repository.tags.set(name, commit);
  if (commandArguments.includes(MAIN_REFSPEC)) Object.assign(repository, { main: origin.main });
  return "";
}

function moves({ repository, commandArguments }: Call): string | undefined {
  if (commandArguments.join(" ") === "status --porcelain --untracked-files=no") return lines(changed(repository));
  const [verb, detach, ref = "", quiet] = commandArguments;
  if (verb !== "checkout" || detach !== "--detach" || quiet !== "--quiet") return undefined;
  checkOut(repository, resolve(repository, ref));
  return "";
}

/** The tracked files of `repository`'s checkout that differ from HEAD, as `status --porcelain` lists them. */
function changed(repository: Repository): string[] {
  const isDiffering = ([path, text]: [string, string]): boolean => !existsSync(join(repository.dir, path)) || readFileSync(join(repository.dir, path), "utf8") !== text;
  return Object.entries(repository.head?.files ?? {}).filter(isDiffering).map(([path]) => ` M ${path}`);
}

/**
 * Put the files of `commit` in `repository`'s folder, taking away those of the commit it was at that `commit` lacks.
 * @param repository the checkout moved
 * @param commit where it moves to
 */
export function checkOut(repository: Repository, commit: Commit): void {
  const paths = Object.keys(repository.head?.files ?? {});
  for (const path of paths) if (!Object.hasOwn(commit.files, path)) rmSync(join(repository.dir, path), { force: true });
  writeTree(repository.dir, commit.files);
  Object.assign(repository, { head: commit });
}

function worktrees(call: Call): string | undefined {
  const { repository, commandArguments } = call;
  if (commandArguments[0] !== "worktree") return undefined;
  if (commandArguments.join(" ") === "worktree prune") return "";
  if (commandArguments.join(" ") === "worktree list --porcelain") return lines([repository.dir, ...repository.trees.keys()].map((directory) => `worktree ${directory}`));
  if (commandArguments[1] === "add" && commandArguments[2] === "--detach") return addTree(call, { dir: commandArguments[3] ?? "", ref: commandArguments[4] ?? "" });
  if (commandArguments[1] === "remove" && commandArguments[2] === "--force") return removeTree(call, commandArguments[3] ?? "");
  return undefined;
}

function addTree({ all, repository }: Call, { dir: directory, ref }: WorktreeAdd): string {
  const commit = resolve(repository, ref);
  mkdirSync(directory, { recursive: true });
  const tree = emptyRepository(directory);
  checkOut(tree, commit);
  all.set(directory, tree);
  repository.trees.set(directory, commit);
  return "";
}

function removeTree({ all, repository }: Call, directory: string): string {
  if (!repository.trees.delete(directory)) throw fatal(`'${directory}' is not a working tree`);
  all.delete(directory);
  rmSync(directory, { recursive: true, force: true });
  return "";
}

const ANSWERS = [tags, reads, listings, archive, fetch, moves, worktrees];

/**
 * git's answer about the repository in `dir`.
 * @param all the repositories of the world
 * @param directory the folder asked about
 * @param commandArguments git's arguments
 */
export function answerGit(all: Repositories, directory: string, commandArguments: string[]): string {
  const repository = all.get(directory);
  if (repository === undefined) throw fatal(`not a git repository: ${directory}`);
  for (const answering of ANSWERS) {
    const said = answering({ all, repository, commandArguments });
    if (said !== undefined) return said;
  }
  throw new Error(`the git stand-in does not answer: git ${commandArguments.join(" ")}`);
}
