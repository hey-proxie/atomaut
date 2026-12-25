/**
 * One repository of the in-memory git (`claim-git-memory.test.support.ts`): its data, and the answer to each command.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

type Commit = { sha: string; parents: string[]; files: Record<string, string> };

/** A worktree stands on a branch, or on a commit when it is detached. */
type Head = { branch: string } | { sha: string };

type State = { root: string; commits: Map<string, Commit>; branches: Map<string, string>; origin: Map<string, string>; tracking: Map<string, string>; trees: Map<string, Head> };

export type Repository = { holds: (folder: string) => boolean; answer: (folder: string, args: string[]) => string };

let commitsMade = 0;

const lines = (items: string[]) => items.map((item) => `${item}\n`).join("");

const failed = (status: number, message: string) => Object.assign(new Error(message), { status });

const flagless = (args: string[]) => args.filter((arg) => !arg.startsWith("-"));

type Command = (state: State, folder: string, args: string[]) => string;

const nothing: Command = () => "";

const COMMANDS: Record<string, Command> = {
  config: nothing, add: nothing, commit, push, fetch, checkout: switchTo, switch: switchTo, branch, worktree, status,
  "ls-remote": lsRemote, "rev-parse": revParse, "rev-list": revList, "merge-base": mergeBase, "symbolic-ref": symbolicRef, "for-each-ref": forEachRef,
};

export function gitRepository(root: string, files: Record<string, string>): Repository {
  const state: State = { root, commits: new Map(), branches: new Map(), origin: new Map(), tracking: new Map(), trees: new Map() };
  writeFiles(root, files);
  const sha = newCommit(state, [], files);
  state.branches.set("main", sha);
  state.origin.set("main", sha);
  state.tracking.set("main", sha);
  state.trees.set(root, { branch: "main" });
  return { holds: (folder) => state.trees.has(folder), answer: (folder, args) => answer(state, folder, args) };
}

function newCommit(state: State, parents: string[], files: Record<string, string>): string {
  commitsMade += 1;
  const sha = commitsMade.toString(16).padStart(40, "0");
  state.commits.set(sha, { sha, parents, files: { ...files } });
  return sha;
}

function answer(state: State, folder: string, args: string[]): string {
  const command = COMMANDS[args[0]!];
  if (command === undefined) throw new Error(`the in-memory git does not know \`git ${args.join(" ")}\``);
  return command(state, folder, args.slice(1));
}

function commit(state: State, folder: string): string {
  const sha = newCommit(state, [headSha(state, folder)], filesUnder(folder));
  const head = state.trees.get(folder)!;
  if ("sha" in head) state.trees.set(folder, { sha });
  else state.branches.set(head.branch, sha);
  return "";
}

/** The files `folder` holds, named from `root`, leaving out what git ignores in these repositories. */
function filesUnder(root: string, folder = root): Record<string, string> {
  if (!existsSync(folder)) return {};
  return Object.assign({}, ...readdirSync(folder, { withFileTypes: true }).map((entry) => {
    const path = join(folder, entry.name);
    if (entry.name === "node_modules" || entry.name === ".git") return {};
    return entry.isDirectory() ? filesUnder(root, path) : { [relative(root, path)]: readFileSync(path, "utf8") };
  }));
}

function writeFiles(folder: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

function push(state: State, folder: string, args: string[]): string {
  const [, refspec] = flagless(args);
  const [from, to = from] = refspec!.split(":");
  const name = to!.replace(/^refs\/heads\//, "");
  const sha = commitAt(state, folder, from!);
  state.origin.set(name, sha);
  state.tracking.set(name, sha);
  return "";
}

function commitAt(state: State, folder: string, ref: string): string {
  const sha = lookUp(state, folder, ref);
  if (sha === undefined) throw failed(128, `fatal: Not a valid object name ${ref}`);
  return sha;
}

/** The commit `ref` stands for in `folder` of the repository `state`, or `undefined`: `HEAD`, `origin/<branch>`, `refs/heads/<branch>`, a branch or a commit. */
function lookUp(state: State, folder: string, ref: string): string | undefined {
  if (ref === "HEAD") return headSha(state, folder);
  if (ref.startsWith("origin/")) return state.tracking.get(ref.slice("origin/".length));
  return state.branches.get(ref.replace(/^refs\/heads\//, "")) ?? (state.commits.has(ref) ? ref : undefined);
}

function headSha(state: State, folder: string): string {
  const head = state.trees.get(folder)!;
  return "sha" in head ? head.sha : state.branches.get(head.branch)!;
}

function fetch(state: State): string {
  for (const [name, sha] of state.origin) state.tracking.set(name, sha);
  return "";
}

function switchTo(state: State, folder: string, args: string[]): string {
  const [name] = flagless(args);
  if (args.includes("--detach")) return detach(state, folder);
  if (args.includes("-b") || args.includes("-c")) state.branches.set(name!, headSha(state, folder));
  checkOut(state, folder, { branch: name! });
  return "";
}

function detach(state: State, folder: string): string {
  state.trees.set(folder, { sha: headSha(state, folder) });
  return "";
}

function checkOut(state: State, folder: string, head: Head): void {
  const before = state.trees.has(folder) ? state.commits.get(headSha(state, folder))!.files : {};
  state.trees.set(folder, head);
  for (const path of Object.keys(before)) rmSync(join(folder, path), { force: true });
  writeFiles(folder, state.commits.get(headSha(state, folder))!.files);
}

function branch(state: State, folder: string, args: string[]): string {
  const [name] = flagless(args);
  if (args.includes("--list")) return state.branches.has(name!) ? `  ${name}\n` : "";
  if (args.includes("-D")) state.branches.delete(name!);
  else state.branches.set(name!, headSha(state, folder));
  return "";
}

function worktree(state: State, folder: string, [action, ...args]: string[]): string {
  if (action === "list") return [...state.trees].map(([path, head]) => listed(state, path, head)).join("\n");
  if (action === "add") return addTree(state, folder, args);
  if (action === "remove") return removeTree(state, folder, args);
  if (action === "prune") return "";
  throw new Error(`the in-memory git does not know \`git worktree ${action}\``);
}

function listed(state: State, path: string, head: Head): string {
  const on = "sha" in head ? "detached" : `branch refs/heads/${head.branch}`;
  return `worktree ${path}\nHEAD ${headSha(state, path)}\n${on}\n`;
}

/** `worktree add [--quiet] [-b|-B <name>] <path> [<start>]`: `args`, asked in `folder` of the repository `state`. */
function addTree(state: State, folder: string, args: string[]): string {
  const at = args.findIndex((arg) => arg === "-b" || arg === "-B");
  const made = at === -1 ? undefined : args[at + 1]!;
  const [path, start] = flagless(args.filter((_arg, index) => at === -1 || index !== at + 1));
  const tree = resolve(folder, path!);
  if (existsSync(tree)) throw failed(128, `fatal: '${path}' already exists`);
  if (made !== undefined) makeBranch(state, { name: made, sha: commitAt(state, folder, start ?? "HEAD"), reset: args[at] === "-B" });
  const on = made ?? start!;
  assertFree(state, on);
  checkOut(state, tree, { branch: on });
  return "";
}

function makeBranch(state: State, { name, sha, reset }: { name: string; sha: string; reset: boolean }): void {
  if (!reset && state.branches.has(name)) throw failed(255, `fatal: a branch named '${name}' already exists`);
  state.branches.set(name, sha);
}

function assertFree(state: State, name: string): void {
  if (!state.branches.has(name)) throw failed(128, `fatal: invalid reference: ${name}`);
  if ([...state.trees.values()].some((head) => "branch" in head && head.branch === name)) throw failed(128, `fatal: '${name}' is already used by a worktree`);
}

function removeTree(state: State, folder: string, args: string[]): string {
  const [path] = flagless(args);
  const tree = resolve(folder, path!);
  if (!state.trees.has(tree)) throw failed(128, `fatal: '${path}' is not a working tree`);
  if (!args.includes("--force") && status(state, tree) !== "") throw failed(128, `fatal: '${path}' contains modified or untracked files, use --force to delete it`);
  rmSync(tree, { recursive: true, force: true });
  state.trees.delete(tree);
  return "";
}

function status(state: State, folder: string): string {
  const had = state.commits.get(headSha(state, folder))!.files;
  const now = filesUnder(folder);
  const changed = Object.keys(had).filter((path) => now[path] !== had[path]).map((path) => ` ${path in now ? "M" : "D"} ${path}`);
  const untracked = Object.keys(now).filter((path) => !(path in had)).map((path) => `?? ${path}`);
  return lines([...changed, ...untracked]);
}

function lsRemote(state: State, _folder: string, args: string[]): string {
  const [, wanted] = flagless(args);
  const found = [...state.origin].filter(([name]) => wanted === undefined || name === wanted);
  if (found.length === 0 && args.includes("--exit-code")) throw failed(2, "");
  return lines(found.map(([name, sha]) => `${sha}\trefs/heads/${name}`));
}

function revParse(state: State, folder: string, args: string[]): string {
  const [ref] = flagless(args);
  if (args.includes("--abbrev-ref")) return `${branchOf(state, folder) ?? "HEAD"}\n`;
  if (args.includes("--quiet") && lookUp(state, folder, ref!) === undefined) throw failed(1, "");
  return `${commitAt(state, folder, ref!)}\n`;
}

function branchOf(state: State, folder: string): string | undefined {
  const head = state.trees.get(folder)!;
  return "branch" in head ? head.branch : undefined;
}

function symbolicRef(state: State, folder: string): string {
  const name = branchOf(state, folder);
  if (name === undefined) throw failed(128, "fatal: ref HEAD is not a symbolic ref");
  return `${name}\n`;
}

function revList(state: State, folder: string, args: string[]): string {
  const [from, to] = flagless(args)[0]!.split("..");
  const had = history(state, commitAt(state, folder, from!));
  return `${[...history(state, commitAt(state, folder, to!))].filter((sha) => !had.has(sha)).length}\n`;
}

/** Every commit of `state` reachable from `sha`, itself included. */
function history(state: State, sha: string): Set<string> {
  const seen = new Set<string>();
  const visit = (at: string) => {
    if (seen.has(at)) return;
    seen.add(at);
    for (const parent of state.commits.get(at)!.parents) visit(parent);
  };
  visit(sha);
  return seen;
}

function mergeBase(state: State, folder: string, args: string[]): string {
  const [older, newer] = flagless(args);
  if (!history(state, commitAt(state, folder, newer!)).has(commitAt(state, folder, older!))) throw failed(1, "");
  return "";
}

/** `for-each-ref [--merged <ref>] --format=<f> refs/heads`, with `%(refname)`, `%(refname:short)` and `%(objectname)`: `args`, asked in `folder` of `state`. */
function forEachRef(state: State, folder: string, args: string[]): string {
  const format = args.find((arg) => arg.startsWith("--format="))!.slice("--format=".length);
  const merged = args.includes("--merged") ? history(state, commitAt(state, folder, args[args.indexOf("--merged") + 1]!)) : undefined;
  const names = [...state.branches.keys()].sort().filter((name) => merged === undefined || merged.has(state.branches.get(name)!));
  return lines(names.map((name) => format.replace("%(refname:short)", name).replace("%(refname)", `refs/heads/${name}`).replace("%(objectname)", state.branches.get(name)!)));
}
